import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createComposer } from "../../../packages/core/src/shell.js";

const CLI = fileURLToPath(new URL("../../../bin/dema", import.meta.url));
const ACTIONS = [
  ["1", "Count a folder", "folder"],
  ["2", "Last census", "census"],
  ["3", "Workshop", "workshop"],
  ["4", "Doctor", "doctor"],
];
const ARROWS = {
  "\x1b[A": -1, "\x1bOA": -1, "\x1b[B": 1, "\x1bOB": 1,
  "\x1b[5~": -5, "\x1b[6~": 5,
};
const FAULT = "This check could not finish. Try it again from Navigation.";
const INITIAL = { view: "home", draft: "", active: null, cursor: 0, scroll: 0, count: null, result: null, notice: "" };

function show(state, view, updates = {}) {
  return { ...state, view, scroll: 0, notice: "", ...updates };
}

function open(state, view) {
  if (view === "census" && !state.count) {
    return { ...state, notice: "Count a folder first." };
  }
  if (view === "doctor" || view === "workshop") {
    return show(state, "running", { active: { view }, result: null });
  }
  return show(state, view, { draft: "", result: view === "census" ? state.count : null });
}

export function stepWorkspace(state, event) {
  if (event.type === "outcome") {
    if (event.job !== state.active) return state;
    if (!event.result) return show(state, "home", { active: null, notice: FAULT });
    const { view } = event.job;
    return show(state, view, {
      active: null, result: event.result, details: false, count: view === "census" ? event.result : state.count,
    });
  }
  if (event.type === "cancel") {
    if (state.view === "review") return show(state, "folder", { notice: "Review canceled. Nothing was counted." });
    if (state.view === "navigation") return show(state, state.previous, { scroll: state.previousScroll });
    return show(state, "home", {
      active: null, notice: state.active ? "Check canceled." : "",
    });
  }
  if (event.type === "key") {
    if (state.view === "running" || state.view === "folder") return state;
    if (event.key === "\t" || event.key === "\x1b[Z") {
      if (state.view === "review") return state;
      if (state.view === "navigation") return show(state, state.previous, { scroll: state.previousScroll });
      return show(state, "navigation", { previous: state.view, previousScroll: state.scroll, cursor: 0 });
    }
    const delta = ARROWS[event.key] ?? 0;
    if (state.view === "navigation") {
      return { ...state, cursor: (state.cursor + Math.sign(delta) + ACTIONS.length) % ACTIONS.length };
    }
    return { ...state, scroll: Math.max(0, Math.min(event.maxScroll, state.scroll + delta)) };
  }

  if (state.view === "running") return state;
  const { line, pasted } = event;
  const text = line.trim();
  if (state.view === "folder") {
    if (!line.startsWith("/") || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(line)) {
      return { ...state, notice: "Enter a single absolute folder path." };
    }
    return show(state, "review", { draft: line });
  }
  if (state.view === "review") {
    if (!pasted && line === "") return show(state, "running", { active: { view: "census", path: state.draft } });
    return { ...state, notice: "Press Enter on an empty review field to count, or Esc to edit." };
  }
  // Pasted text can supply a path, but it cannot select actions or approve a review.
  if (pasted) return { ...state, notice: "Paste a path in Count a folder. Use keys to navigate." };
  if (["q", "quit", "exit"].includes(text)) return show(state, "closed");
  if (["home", "back"].includes(text)) return show(state, "home");
  if (["?", "navigation"].includes(text)) {
    return stepWorkspace(state, { type: "key", key: "\t" });
  }
  const named = { doctor: "doctor", workshop: "workshop", return: "workshop", "last census": "census" };
  const selected = ACTIONS.find(([key]) => key === text)?.[2] ?? (Object.hasOwn(named, text) ? named[text] : null);
  if (selected) return open(state, selected);
  if (/^(?:explore|count (?:a )?folder|help me organize my research)[.!]?$/iu.test(text)) return open(state, "folder");
  if (state.view === "navigation" && !text) return open(state, ACTIONS[state.cursor][2]);
  if (state.view === "workshop" && (text === "d" || !text) && state.result?.saved_answer?.ok) {
    return show(state, "workshop", { details: !state.details });
  }
  if (!text && state.view !== "home") return show(state, "home");
  return { ...state, notice: "Try “count a folder”, “workshop”, or “doctor”." };
}

const TITLES = {
  home: "Home", folder: "Count a folder", review: "Review", census: "Census result",
  doctor: "Doctor", workshop: "Workshop", navigation: "Navigation", running: "Working",
};
const PROMPTS = { folder: "Folder › ", review: "Review › ", navigation: "Navigate › " };

function body(state) {
  const result = state.result;
  switch (state.view) {
    case "home":
      return ["What would you like to do?", "", ...ACTIONS.map(([key, label]) => `  ${key}  ${label}`),
        "", 'Try “count a folder” or “workshop”.', "For the full command shell, run dema chat."];
    case "folder":
      return ["Count the files in one folder.", "", "Type or paste its absolute path, then press Enter."];
    case "review":
      return ["Count files in this folder?", "", state.draft, "", "DEMA will read file metadata only.",
        "File contents stay unread. Nothing is saved or moved.", "", "Press Enter to count. Esc returns to the folder."];
    case "running":
      return [state.active.view === "census" ? "Counting folder metadata…" :
        state.active.view === "workshop" ? "Checking your saved answer…" : "Checking readiness…", "",
        "Esc cancels this check."];
    case "census":
      return [`${result.totals.files.toLocaleString()} files · ${result.totals.bytes.toLocaleString()} bytes`,
        result.provenance.roots[0], "",
        ...(result.skipped.unreadable ? [`Partial count · ${result.skipped.unreadable} unreadable locations`] : ["Metadata only · no file contents read"]),
        "",
        ...Object.entries(result.shelves).filter(([, shelf]) => shelf.files > 0)
          .map(([name, shelf]) => `  ${shelf.files.toLocaleString()}  ${name.replaceAll("_", " ")}`),
        "", "Measured " + result.provenance.measured_at];
    case "doctor":
      return [result.verdict, "", ...result.predicates.map(predicate =>
        `  ${predicate.label} · ${predicate.status}`)];
    case "workshop": {
      const answer = result.saved_answer;
      if (answer?.ok && result.continuity.status === "VERIFIED") {
        if (state.details) return ["Answer evidence", "", ...answer.source_refs.flatMap((ref, i) =>
          [ref, answer.source_hashes[i]]), "", "Receipt " + answer.content_hash, "Enter returns to the answer."];
        return ["Saved research answer · receipt verified", "", ...answer.answer.split("\n"), "", "Enter shows source hashes and receipt."];
      }
      return [result.continuity.status === "ABSENT" ? "No saved Season yet." : "No verified saved answer is available.",
        ...(result.hold?.why ? ["", result.hold.why] : [])];
    }
    case "navigation":
      return ["Choose where to go.", "", ...ACTIONS.map(([, label, view], i) =>
        `  ${i === state.cursor ? "›" : " "} ${label}${view === "census" && !state.count ? " · after a count" : ""}`)];
    default: return [];
  }
}

const segmenter = new Intl.Segmenter();
function rows(text, width) {
  // A conservative two cells for non-ASCII avoids wrapping wide glyphs at the screen edge.
  const clean = String(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
  const output = [];
  const cellWidth = segment => /^[\x20-\x7e]$/.test(segment) ? 1 : 2;
  let line = "", used = 0;
  for (const { segment } of segmenter.segment(clean)) {
    const cells = cellWidth(segment);
    if (used + cells > width) {
      const lastSpace = line.trimEnd().lastIndexOf(" ");
      if (lastSpace > 0) {
        output.push(line.slice(0, lastSpace));
        line = line.slice(lastSpace + 1);
        used = [...segmenter.segment(line)].reduce((sum, part) => sum + cellWidth(part.segment), 0);
      }
      if (used + cells > width) { output.push(line); line = ""; used = 0; }
    }
    line += segment;
    used += cells;
  }
  return [...output, line];
}

function layout(state, output) {
  const cols = output.columns || 80;
  const height = output.rows || 24;
  const width = Math.max(2, Math.min(cols - 3, 100));
  const room = Math.max(1, height - 7);
  const content = body(state).flatMap(text => rows(text, width));
  const maxScroll = Math.max(0, content.length - room);
  return { content, height, width, room, maxScroll, scroll: Math.min(state.scroll, maxScroll) };
}

export function runJob(job, callback, { summaryOnly = false } = {}) {
  const args = job.view === "census"
    ? ["library", "census", "--root", job.path, "--json", ...(summaryOnly ? ["--summary-only"] : [])]
    : [job.view === "workshop" ? "return" : "doctor", "--json"];
  const child = execFile(process.execPath, [CLI, ...args], { timeout: 15_000, maxBuffer: 512 * 1024 }, (error, stdout) => {
    if (error && error.code !== 1) return callback(null, error.killed ? "time_limit" : "command_unavailable");
    try {
      const parsed = JSON.parse(stdout);
      const ok = job.view === "census" ? parsed.totals && parsed.skipped && parsed.shelves && parsed.provenance :
        job.view === "doctor" ? typeof parsed.verdict === "string" && Array.isArray(parsed.predicates) : parsed.continuity;
      callback(ok ? parsed : null, ok ? undefined : "result_unreadable");
    } catch {
      callback(null, "result_unreadable");
    }
  });
  return child;
}

export async function runTerminalWorkspace(input = process.stdin, output = process.stdout) {
  let state = INITIAL;
  let child = null;
  const color = !process.env.NO_COLOR;
  const bright = text => color ? `\x1b[1;36m${text}\x1b[0m` : text;
  const reader = createComposer(input, output, { navigation: true, paint: composer => {
    const { content, height, width, room, maxScroll, scroll } = layout(state, output);
    const footer = state.view === "navigation" ? "↑↓ Choose · Enter Open · Esc Back" :
      state.view === "review" ? "Enter Count · Esc Back" :
      state.view === "folder" ? "Enter Review · Esc Back" :
      state.view === "running" ? "Esc Cancel" : "Tab Navigation · Esc Home · Ctrl+D Quit";
    const hint = maxScroll ? `${footer} · ↑↓ Scroll` : footer;
    const notice = rows(state.notice, width)[0];
    const top = height >= 7 ? [
      bright(rows("DEMA  /  " + TITLES[state.view], width)[0]),
      "─".repeat(width),
      ...content.slice(scroll, scroll + room),
    ].join("\r\n") : bright(rows(TITLES[state.view], width)[0]);
    output.write(`\x1b[H\x1b[2J${top}`);
    if (height >= 7 && notice) output.write(`\x1b[${height - 3};1H${rows(notice, width)[0]}`);
    if (height >= 7) {
      const help = rows(hint, width);
      for (const [i, line] of help.slice(0, 2).entries()) output.write(`\x1b[${height - 2 + i};1H${line}`);
    }
    output.write(`\x1b[${Math.max(1, height)};1H${composer}`);
  } });

  await new Promise(resolve => {
    const closed = () => reader.close();
    const move = event => {
      const previous = state;
      state = stepWorkspace(state, event);
      if (state === previous) return;
      if (state.view === "closed") return reader.close();
      if (previous.view === "review" && state.view === "folder") reader.setDraft(state.draft);
      if (previous.active && !state.active && event.type !== "outcome") child?.kill();
      if (state.active && state.active !== previous.active) {
        const job = state.active;
        child = runJob(job, result => move({ type: "outcome", job, result }));
      }
      reader.setPrompt(PROMPTS[state.view] ?? "DEMA › ");
      reader.prompt();
    };
    const stop = () => {
      state = { ...state, active: null };
      child?.kill();
      for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.removeListener(name, closed);
      output.write("\x1b[?1049l");
      resolve();
    };
    reader.once("close", stop);
    reader.on("navigation", key => move({ type: "key", key, maxScroll: layout(state, output).maxScroll }));
    reader.on("line", (line, pasted) => move({ type: "line", line, pasted }));
    reader.on("input-cancel", () => move({ type: "cancel" }));
    for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, closed);
    output.write("\x1b[?1049h");
    reader.setPrompt("DEMA › ");
    try { reader.prompt(); } catch { reader.close(); }
  });
}
