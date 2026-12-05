// Minimal interactive shell for `dema` (no-args invocation).
// TTY editing, completion, and session-only history; no command history file.
// One prompt per turn. Each typed line dispatches to the same CLI surface
// that `node apps/cli/src/index.js <args>` would handle.
//
// Why this shape:
//   - L0/L2 only. The shell does not run actions; it only invokes the
//     existing CLI subcommands which themselves carry the consent gates.
//   - Readline yields the terminal to foreground commands and restores it.
//   - Tests can drive it via injected stdin/stdout streams.

import { createHash, randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { EventEmitter } from "node:events";
import { routeChatInput, SHELL_REGISTERED_COMMANDS } from "./chat-router.js";
import { buildChatBanner } from "./chat-banner.js";
import { readOperatorPreferredName } from "./operator-profile.js";
import { createSpinner } from "./spinner.js";
import { wrapTerminalText } from "./tui-formatter.js";

const PROMPT = "dema> ";
const MAX_INTENTION_BYTES = 10_240;
const QUIET_GOODBYE = "DEMA: quiet it is. The estate is on disk; I keep nothing else.";

function shellWidth(output) {
  return Math.max(40, Math.min(100, Math.floor(Number(output?.columns)) || 78));
}

function wrapShellBlock(text, width) {
  return String(text)
    .split("\n")
    .flatMap((line) => {
      if (!line) return [""];
      const indent = line.match(/^(\s+)/)?.[1] ?? "";
      const body = line.slice(indent.length);
      const innerWidth = Math.max(16, width - indent.length);
      return wrapTerminalText(body, innerWidth).flatMap((row) => {
        const full = indent + row;
        const chars = Array.from(full);
        if (chars.length <= width) return [full];
        const parts = [];
        for (let i = 0; i < chars.length; i += width) {
          parts.push(chars.slice(i, i + width).join(""));
        }
        return parts;
      });
    })
    .join("\n");
}

function writeWrapped(output, text, width) {
  output.write(wrapShellBlock(text, width) + "\n");
}

function fuzzyScore(query, target) {
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (!q) return 1;
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  const idx = t.indexOf(q);
  if (idx >= 0) return 60 - Math.min(20, idx);
  let qi = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++;
  }
  return qi === q.length ? 30 : 0;
}

function renderKeyOverlay(registeredCommands, query, width) {
  const list = Array.isArray(registeredCommands) ? registeredCommands : [];
  if (!query) {
    return [
      "Keybinds & commands (type ? <query> to search)",
      "  [1] Count a folder   [2] Ask your files   [3] Return",
      "  [4] Check readiness  [5] View receipts    [q] Quiet (exit)",
      "  [Enter] Confirm      [e] Edit  [d] Details  [Esc] Cancel",
      "  [Ctrl+C] Cancel line [Ctrl+D] Leave       [?] Keys & search",
      `Commands indexed: ${list.length} · try: ? doctor · ? mission · ? season`,
    ].join("\n");
  }
  const safeQuery = escapeTerminalText(query);
  const scored = list
    .map((entry) => {
      const cmd = String(entry?.command ?? "");
      const desc = String(entry?.description ?? "");
      const score = Math.max(fuzzyScore(query, cmd) * 2, fuzzyScore(query, desc));
      return { cmd, desc, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.cmd.localeCompare(b.cmd))
    .slice(0, 10);
  if (scored.length === 0) {
    return `No commands matched "${safeQuery}". Type ? for keys or help for the full list.`;
  }
  const pad = Math.min(18, Math.max(8, ...scored.map((s) => s.cmd.length)) + 2);
  const rows = scored.map(({ cmd, desc }) => {
    const prefix = `  ${cmd.padEnd(pad)}`;
    const avail = Math.max(12, width - prefix.length);
    const trimmed = desc.length > avail ? desc.slice(0, avail - 1) + "…" : desc;
    return `${prefix}${trimmed}`;
  });
  return [`Command search: "${safeQuery}" (${scored.length} shown)`, ...rows].join("\n");
}

export function resolveShellInputMode({ requested, input, output, term } = {}) {
  if (requested === "literal" || requested === "composer") return requested;
  return input?.isTTY && output?.isTTY && typeof input.setRawMode === "function" &&
    !input.readableEncoding && term !== "dumb" ? "composer" : "literal";
}

const HELP = [
  "Interactive Dema shell — same commands as the dema CLI.",
  "",
  "Start:",
  "  onboard              guided first-run path",
  "  welcome              first-run orientation",
  "",
  "Readiness:",
  "  status               show Node0 status",
  "  status:json          machine-readable status",
  "  today                continuity tick + memory summary",
  "  doctor               readiness check",
  "",
  "Preview planning:",
  "  ambient              show ambient execution boundary",
  "  ambient --manifest   preview zero-trust capability manifest",
  "  ambient audit        preview ambient sovereign execution audit",
  "  journey TEXT         preview the sovereign journey OS path",
  "  diagnostics plan     preview self-diagnostics harness",
  "  consent plan TEXT    preview a micro-consent scope",
  "  mission draft [TEXT] preview mission draft + consent plan",
  "                       TTY prompts when TEXT is omitted; blank cancels",
  "",
  "Local evidence:",
  "  receipts             list local receipts",
  "  memory               list memory entries",
  "  memory show NAME     show one memory entry",
  "  models               show local model inventory",
  "  report safety        preview safety report, proof gaps, and boundaries",
  "  network blueprint    preview Node1/Node2 and phase-gated readiness",
  "  network fixture preview",
  "                       preview offline 5-slot fixture without sockets",
  "  network refusal preview",
  "                       preview partition/rejoin refusal matrix without sockets",
  "  amana contracts preview",
  "                       preview Amana contracts without importing external code",
  "",
  "Spine preview surfaces (canonical 16-key boundary · NODE0_LOCAL_SEED):",
  "  state                Node0 state preview; runtime/federation/mint=false",
  "  profiles             User/PAT/SAT/Mission/ContextCapsule (--summary supported)",
  "  consent-card         allowed/blocked effects + decision options",
  "  mission-loop         lifecycle preview; preview_lifecycle_status pinned HOLD",
  "  evidence-event       EvidenceChain event preview; chain_advance=false",
  "  llm-router           local LLM router; routing_allowed=false; abstain default",
  "  process-mining       operator-pattern mirror; surfaces ring_advancement_status",
  "  key-maker-check      audits reasoning against 5 Key Maker invariants",
  "  llm-invoke           C1 local LLM adapter; preview by default · --invoke gated",
  "  node-registry        Node ordinal registry (v0.1e+f); counts + URP inventory",
  "  onboarding-lifecycle 7-stage flow: language→tech-level→...→first-mission",
  "  skill-growth-governor proof-governed growth · 5 gates + 8 refusals",
  "  project-status       PMBOK 7th-edition aligned · stakeholders + risks + value",
  "  craftsmanship-witness master craftsmanship creation · proactive self-harness +",
  "                       micro-consent + RSI process-mining-of-self + 10 invariants",
  "",
  "Tasks:",
  "  mission inventory --root FOLDER",
  "                       review a real local inventory and its exact consent",
  "  mission inventory status --mission ID",
  "                       reopen the runtime-owned mission result",
  "  task NAME            run a registered task (read-only in this release)",
  "  help                 this list",
  "  exit | quit          leave the shell",
  "",
].join("\n");

export async function runShell({
  input = process.stdin,
  output = process.stdout,
  dispatchCommand,
  greeting = "(no greeting)",
  installSigintHandler,
  noBanner = false,
  statusProvider = null,
  councilPatDispatchFormatter = null,
  homeProvider = null,
  registeredCommands = SHELL_REGISTERED_COMMANDS,
  inputMode = "literal",
  term = process.env.TERM,
} = {}) {
  if (typeof dispatchCommand !== "function") {
    throw new Error("runShell requires a dispatchCommand(argv) function.");
  }
  // Default: install the SIGINT handler only when reading from the real
  // process.stdin (i.e. an interactive operator). Tests inject a stream
  // and should not have process-level signal handlers interfering.
  const shouldInstallSigint = installSigintHandler ?? input === process.stdin;

  // Banner suppressed under non-TTY, --no-banner flag, or DEMA_BANNER_INTERACTIVE=0.
  const isTTY = Boolean(input?.isTTY && output?.isTTY);
  const suppressBanner =
    noBanner ||
    !isTTY ||
    process.argv.includes("--no-banner") ||
    process.env.DEMA_BANNER_INTERACTIVE === "0";

  let chatBannerShown = false;
  async function showHome({ details = false } = {}) {
    const spinner = createSpinner({ stdout: output, label: "Opening your local workspace",
      suppressed: !isTTY || Boolean(process.env.NO_COLOR) || Boolean(process.env.CI) || term === "dumb",
    });
    let text;
    spinner.start();
    try {
      text = await homeProvider({ details });
    } finally {
      spinner.stop();
    }
    output.write(text + "\n\n");
  }
  if (homeProvider) {
    await showHome();
  } else if (!suppressBanner) {
    const human = await readOperatorPreferredName();
    const banner = buildChatBanner({ human, suppressed: false });
    if (banner) {
      output.write(banner + "\n\n");
      chatBannerShown = true;
    }
  }

  // The chat banner is a strict superset of the legacy `greeting`
  // (formatBanner) block — operator name, node, gateway state, etc. all
  // already appear in the bordered chat banner. Skip the greeting when
  // the chat banner was rendered to avoid the stacked-banner duplication.
  if (!homeProvider && !chatBannerShown) {
    output.write(`${greeting}\n\n`);
  }
  if (!homeProvider) output.write(HELP);
  if (isTTY) output.write("Write a goal or command. Review before sending. Ctrl+D leaves Dema.\n");

  const composing = inputMode === "composer" && isTTY && typeof input.setRawMode === "function" &&
    !input.readableEncoding && term !== "dumb";
  const currentWidth = () => shellWidth(output);
  if (inputMode === "composer") {
    writeWrapped(
      output,
      composing
        ? "Composer: Enter reviews · Esc cancels · Ctrl+D leaves.\nArrows edit. Pasted text stays in your draft."
        : "Composer unavailable; using the literal input review.",
      currentWidth(),
    );
  }
  const rl = composing ? createComposer(input, output) : createInterface({ input, output, prompt: PROMPT, terminal: false });
  const utf8Validator = new TextDecoder("utf-8", { fatal: true });
  let invalidUtf8Input = false;
  const onInputData = (chunk) => {
    if (invalidUtf8Input) return;
    try {
      utf8Validator.decode(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk, { stream: true });
    } catch {
      invalidUtf8Input = true;
    }
  };
  if (!composing) input.on("data", onInputData);
  let sigintCount = 0;
  let sigintTimer = null;
  let commandRunning = false;
  const onSigint = () => {
    if (commandRunning) return;
    sigintCount++;
    if (sigintCount >= 2) {
      output.write("\nGoodbye.\n");
      rl.close();
      return;
    }
    output.write("\n(Ctrl+C again to exit cleanly, or type `exit`.)\n");
    rl.prompt();
    if (sigintTimer) clearTimeout(sigintTimer);
    sigintTimer = setTimeout(() => {
      sigintCount = 0;
    }, 2000);
  };
  if (shouldInstallSigint) {
    process.on("SIGINT", onSigint);
    rl.on("SIGINT", onSigint);
  }

  return await new Promise((resolve) => {
    let closed = false;
    let resolved = false;
    let intentState = "READY";
    let intentionDraft = "";
    let reviewedDigest = "";
    let confirmationToken = "";
    let editToken = "";
    let editLines = [];
    let editing = false;
    let processing = Promise.resolve();

    const cleanupAndResolve = () => {
      if (resolved) return;
      resolved = true;
      if (shouldInstallSigint) {
        process.removeListener("SIGINT", onSigint);
        rl.removeListener("SIGINT", onSigint);
      }
      input.removeListener("data", onInputData);
      if (sigintTimer) clearTimeout(sigintTimer);
      resolve({ exited: true });
    };

    const maybeResolve = () => {
      if (!closed || resolved) return;
      processing.then(cleanupAndResolve, (err) => {
        output.write(`error: ${err?.message ?? String(err)}\n`);
        cleanupAndResolve();
      });
    };

    const promptIfOpen = () => {
      if (!closed) rl.prompt();
    };

    const draftDigest = (text) => createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
    const clearDraft = () => {
      intentionDraft = "";
      reviewedDigest = "";
      confirmationToken = "";
      editToken = "";
      editLines = [];
      editing = false;
    };
    const refuseDraft = (reason, keepDraft = false) => {
      intentState = "REFUSED";
      output.write(`\nREFUSED · ${reason}; nothing was routed.\n`);
      if (keepDraft && intentionDraft) {
        editing = false;
        editToken = "";
        editLines = [];
        showDraft("Prior confirmation refused; review this draft again.");
      } else {
        clearDraft();
        rl.setPrompt(PROMPT);
        promptIfOpen();
      }
    };
    const cancelDraft = (reason = "operator_cancel") => {
      clearDraft();
      intentState = "CANCEL";
      output.write(`\nCANCEL · ${reason}; nothing was routed.\n`);
      rl.setPrompt(PROMPT);
      promptIfOpen();
    };
    const appendDraftLine = (line, message = "Additional unframed input changed the draft; the previous confirmation is invalid.") => {
      const separator = intentionDraft && !intentionDraft.endsWith("\n") ? "\n" : "";
      const next = intentionDraft + separator + line;
      if (Buffer.byteLength(next, "utf8") > MAX_INTENTION_BYTES) {
        refuseDraft("draft_exceeds_10240_utf8_bytes");
        return;
      }
      intentionDraft = next;
      intentState = "CAPTURE";
      showDraft(message);
    };

    const showDraft = (message) => {
      intentState = "REVIEW";
      reviewedDigest = draftDigest(intentionDraft);
      confirmationToken = randomBytes(16).toString("hex");
      const width = currentWidth();
      if (composing) {
        const boxWidth = Math.min(width, 76);
        const inner = Math.max(16, boxWidth - 4);
        const headerLabel = "─ Review intention ";
        const topFill = Math.max(1, boxWidth - 2 - headerLabel.length);
        const top = `┌${headerLabel}${"─".repeat(topFill)}┐`;
        const bottom = `└${"─".repeat(Math.max(1, boxWidth - 2))}┘`;
        const draftBody = escapeTerminalText(intentionDraft).replace(/\n$/, "");
        const bodyLines = wrapShellBlock(draftBody, inner).split("\n").map((row) => {
          const pad = Math.max(0, inner - Array.from(row).length);
          return `│ ${row}${" ".repeat(pad)} │`;
        });
        output.write("\n");
        writeWrapped(output, message, width);
        output.write([top, ...bodyLines, bottom].join("\n") + "\n");
        writeWrapped(output, "[Enter] confirm · [e] edit · [d] details · [Esc] cancel", width);
        output.write(`Actions: submit ${confirmationToken}\n`);
        writeWrapped(output, "This sends your request only. Action consent stays separate.", width);
      } else {
        output.write("\n" + message + "\n--- intention draft ---\n");
        output.write(escapeTerminalText(intentionDraft) + "\n");
        output.write("--- end draft ---\n");
        output.write(`Draft binding: sha256:${reviewedDigest}\n`);
        output.write(`Actions: submit ${confirmationToken}\n`);
        output.write(`Edit: edit ${confirmationToken}\nCancel: cancel ${confirmationToken}\nDetails: show ${confirmationToken}\n`);
        output.write("This sends your request only. Action consent stays separate.\n");
      }
      rl.setPrompt("review> ");
      promptIfOpen();
    };

    const showDraftDetails = () => {
      const width = currentWidth();
      writeWrapped(output, "Draft binding (SHA-256):", width);
      writeWrapped(output, `  sha256:${reviewedDigest}`, width);
      writeWrapped(output, `Scripted: submit/edit/cancel/show ${confirmationToken}`, width);
    };

    async function runCommand(argv) {
      commandRunning = true;
      try {
        rl.pause();
        const result = await dispatchCommand(argv);
        if (result?.signal) {
          output.write(`Command interrupted (${result.signal}).\n`);
        }
      } catch (err) {
        output.write(`error: ${err?.message ?? String(err)}\n`);
      } finally {
        commandRunning = false;
        if (!closed) rl.resume();
      }
    }

    async function routeIntention(rawText) {
      const line = rawText.trim() === "dema" ? "home" : rawText.replace(/^dema\s+/, "");
      if (!line.trim()) return;
      if (["exit", "quit"].includes(line.trim())) {
        output.write("Goodbye.\n");
        rl.close();
        return;
      }
      if (homeProvider && line.trim() === "q") {
        output.write(QUIET_GOODBYE + "\n");
        rl.close();
        return;
      }
      if (homeProvider && (line.trim() === "?" || /^\?\s+/.test(line.trim()))) {
        const query = line.trim().slice(1).trim();
        writeWrapped(output, renderKeyOverlay(registeredCommands, query, currentWidth()), currentWidth());
        return;
      }
      if (line.trim() === "help") {
        if (homeProvider) {
          output.write('Terminal shortcut: explore "/absolute/folder" — folder metadata only.\n');
          await runCommand(["help"]);
        } else output.write(HELP);
        return;
      }
      if (homeProvider && ["home", "home --details", "active", "chat"].includes(line.trim())) {
        await showHome({ details: line.trim() === "home --details" });
        return;
      }

      if (homeProvider && /^(?:explore|help me organize my research[.!]?)$/i.test(line.trim())) {
        intentState = "FOLDER";
        output.write("Which folder should I count? File contents stay unread.\nEnter its absolute path, or press Esc/Enter to go back.\n");
        return;
      }

      if (homeProvider) {
        let quickArgv = null;
        try { quickArgv = tokenize(line); } catch { quickArgv = null; }
        if (quickArgv && quickArgv[0] === "ask" && quickArgv[1] === "--guided" && quickArgv[2] === "--question" && quickArgv.length === 4) {
          await runCommand(quickArgv);
          return;
        }
      }

      const chatResult = routeChatInput(line, { registeredCommands });
      // A close command name inside an explicit request (e.g. recover →
      // recovery) must not turn the whole request into an unknown command.
      const goalText = line.trim();
      const isGoal = chatResult.intent === "unknown" ||
        (chatResult.intent === "command-suggestion" && /^help\s+me\s+/i.test(goalText));
      if (homeProvider && chatResult.intent === "unknown" && /^(?:what|why|when|where|which|who|whose|whom|how)\b/i.test(goalText)) {
        const query = goalText.match(/^([^\r\n]+?\?)(?:\s+--scope\s+(?:"([^"\r\n]+)"|(\/\S+)))?$/u);
        if (query) {
          const scope = query[2] ?? query[3];
          await runCommand(["ask", "--guided", "--question", query[1], ...(scope ? ["--scope", scope] : [])]);
          return;
        }
      }
      if (homeProvider && isGoal && /\s/.test(goalText) && !/^(?:GO:|explore(?:\s|$))/i.test(goalText)) {
        output.write("I'll turn this into a mission draft; nothing has run.\n");
        await runCommand(["mission", "draft", rawText.trim()]);
        return;
      }

      let argv;
      try {
        argv = tokenize(line);
      } catch (err) {
        output.write(`REFUSED · ${err?.message ?? String(err)}\n`);
        return;
      }

      if (homeProvider && argv[0] === "explore") {
        if (argv.length !== 2 || !argv[1].startsWith("/")) {
          output.write('Choose an absolute folder: explore "/absolute/folder"\n');
          return;
        }
        output.write("Reading folder metadata only; file contents stay unread.\n");
        await runCommand(["library", "census", "--root", argv[1]]);
        return;
      }
      const PASS_THROUGH_INTENTS = new Set(["empty", "registered-command"]);

      if (chatResult.intent === "next-action") {
        const text = homeProvider
          ? await homeProvider()
          : routeChatInput(line, {
              registeredCommands,
              status: statusProvider ? await statusProvider() : null,
            }).response;
        if (homeProvider) output.write("Next safe action · review the current local state\n");
        output.write(text + "\n");
        return;
      }

      if (chatResult.intent === "council-seat-pat-routing") {
        output.write(chatResult.response + "\n");
        return;
      }

      if (chatResult.intent === "council-seat-pat-dispatch") {
        const text = typeof councilPatDispatchFormatter === "function"
          ? councilPatDispatchFormatter(chatResult)
          : [
              "> Council seat → PAT dispatch (CLI required)",
              "",
              `  Seat: ${chatResult.council_seat ?? "?"}`,
              "  Run:  dema realm council-dispatch --seat <Seat> [--consent \"GO: ...\"]",
            ].join("\n");
        output.write(text + "\n");
        return;
      }

      if (chatResult.intent === "dispatch-intent") {
        const cmd = chatResult.dispatchCommand ?? [];
        output.write(`Routing your request to: dema ${cmd.join(" ")}\n`);
        await runCommand(cmd);
        return;
      }

      if (!PASS_THROUGH_INTENTS.has(chatResult.intent)) {
        output.write(chatResult.response + "\n");
        return;
      }

      await runCommand(argv);
    }

    async function confirmReviewedDraft(rawLine) {
      intentState = "CONFIRM";
      if (draftDigest(intentionDraft) !== reviewedDigest || rawLine !== `submit ${confirmationToken}`) {
        appendDraftLine(rawLine + "\n", "REFUSED · confirmation did not bind to the current reviewed draft.");
        return;
      }
      const submitted = intentionDraft;
      clearDraft();
      intentState = "ROUTE";
      writeWrapped(output, "Confirmation accepted. Routing one reviewed intention through the existing local path.", currentWidth());
      try {
        await routeIntention(submitted);
      } finally {
        if (!closed) {
          if (intentState !== "FOLDER" && intentState !== "ASK") intentState = "READY";
          rl.setPrompt(intentState === "FOLDER" ? "folder> " : intentState === "ASK" ? "ask> " : PROMPT);
          promptIfOpen();
        }
      }
    }

    async function handleLine(rawLine, payload = false) {
      if (composing && closed) return;
      if (invalidUtf8Input) {
        refuseDraft("invalid_utf8_input; nothing was routed");
        return;
      }
      sigintCount = 0;
      if (intentState === "CANCEL" || intentState === "REFUSED") intentState = "READY";
      if (intentState === "ROUTE" || intentState === "CONFIRM") return;

      if (intentState === "FOLDER") {
        if (!rawLine && !payload) return cancelDraft("folder_selection_cancelled");
        if (!rawLine.startsWith("/") || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(rawLine)) {
          output.write("Enter one absolute path, or press Esc/Enter to go back.\n");
          promptIfOpen();
          return;
        }
        appendDraftLine("explore " + JSON.stringify(rawLine) + "\n", "Review this folder before counting its files.");
        return;
      }

      if (intentState === "ASK") {
        if (!rawLine.trim() && !payload) return cancelDraft("ask_cancelled");
        if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(rawLine)) {
          output.write("Enter a plain-text question, or press Esc/Enter to go back.\n");
          promptIfOpen();
          return;
        }
        appendDraftLine("ask --guided --question " + JSON.stringify(rawLine.trim()) + "\n", "Review this question before searching local files.");
        return;
      }

      if (editing) {
        if (!payload && rawLine === `:done ${editToken}`) {
          const replacement = editLines.join("\n");
          if (!replacement || Buffer.byteLength(replacement + "\n", "utf8") > MAX_INTENTION_BYTES) {
            refuseDraft("edited_draft_empty_or_over_10240_utf8_bytes", true);
            return;
          }
          intentionDraft = replacement + "\n";
          editing = false;
          editToken = "";
          editLines = [];
          showDraft("Draft edited. Nothing was routed.");
          return;
        }
        if (!payload && rawLine === `:cancel ${editToken}`) {
          editing = false;
          editToken = "";
          editLines = [];
          showDraft("Edit canceled.\nThe original draft is unchanged.\nPrior confirmation invalidated.");
          return;
        }
        editLines.push(rawLine);
        if (Buffer.byteLength(editLines.join("\n") + "\n", "utf8") > MAX_INTENTION_BYTES) {
          editLines = [];
          refuseDraft("edited_draft_exceeds_10240_utf8_bytes", true);
          return;
        }
        promptIfOpen();
        return;
      }

      if (intentState === "REVIEW") {
        if (payload) {
          appendDraftLine(rawLine + "\n");
          return;
        }
        if (composing) {
          const shortcut = rawLine.trim();
          if (shortcut === "" || shortcut === "y" || shortcut === "Y") {
            await confirmReviewedDraft(`submit ${confirmationToken}`);
            return;
          }
          if (shortcut === "c" || shortcut === "C" || shortcut === "n" || shortcut === "N") {
            cancelDraft("operator_cancelled_review");
            return;
          }
          if (shortcut === "d" || shortcut === "D") {
            showDraftDetails();
            promptIfOpen();
            return;
          }
          if ((shortcut === "e" || shortcut === "E") && draftDigest(intentionDraft) === reviewedDigest) {
            editing = true;
            editLines = [];
            editToken = randomBytes(16).toString("hex");
            intentState = "CAPTURE";
            output.write(`Edit the draft, then type :done ${editToken}\n`);
            writeWrapped(output, `Type :cancel ${editToken} or press Esc to keep the original.`, currentWidth());
            rl.setPrompt("edit> ");
            promptIfOpen();
            return;
          }
        }
        if (rawLine === `show ${confirmationToken}`) {
          showDraft("Draft review.");
          return;
        }
        if (rawLine === `cancel ${confirmationToken}`) {
          cancelDraft("operator_cancelled_review");
          return;
        }
        if (rawLine === `edit ${confirmationToken}` && draftDigest(intentionDraft) === reviewedDigest) {
          editing = true;
          editLines = [];
          editToken = randomBytes(16).toString("hex");
          intentState = "CAPTURE";
          output.write(`Edit the draft, then type :done ${editToken}\n`);
          writeWrapped(output, `Type :cancel ${editToken} or press Esc to keep the original.`, currentWidth());
          rl.setPrompt("edit> ");
          promptIfOpen();
          return;
        }
        if (/^submit(?:\s|$)/.test(rawLine)) {
          await confirmReviewedDraft(rawLine);
          return;
        }
        appendDraftLine(rawLine + "\n");
        return;
      }

      if (intentState === "CAPTURE") {
        if (editing) return;
        refuseDraft("capture_framing_invalid; no route was attempted");
        return;
      }

      if (composing && homeProvider && !payload && intentState === "READY") {
        const trimmed = rawLine.trim();
        if (trimmed === "q") {
          output.write(QUIET_GOODBYE + "\n");
          rl.close();
          return;
        }
        if (trimmed === "?" || /^\?\s+/.test(trimmed)) {
          writeWrapped(output, renderKeyOverlay(registeredCommands, trimmed.slice(1).trim(), currentWidth()), currentWidth());
          promptIfOpen();
          return;
        }
        if (trimmed === "1") {
          intentState = "FOLDER";
          output.write("Which folder should I count? File contents stay unread.\nEnter its absolute path, or press Esc/Enter to go back.\n");
          rl.setPrompt("folder> ");
          promptIfOpen();
          return;
        }
        if (trimmed === "2") {
          intentState = "ASK";
          output.write("What would you like to ask your local files?\nType your question, or press Esc/Enter to go back.\n");
          rl.setPrompt("ask> ");
          promptIfOpen();
          return;
        }
        if (trimmed === "3" || trimmed === "4" || trimmed === "5") {
          const map = {
            "3": { argv: ["return"], voice: "DEMA: opening your Season continuation..." },
            "4": { argv: ["doctor"], voice: "DEMA: checking Node0 readiness..." },
            "5": { argv: ["receipts"], voice: "DEMA: reading local receipt chain..." },
          };
          const chosen = map[trimmed];
          output.write(chosen.voice + "\n");
          await runCommand(chosen.argv);
          promptIfOpen();
          return;
        }
      }

      if (Buffer.byteLength(rawLine + "\n", "utf8") > MAX_INTENTION_BYTES) {
        refuseDraft("draft_exceeds_10240_utf8_bytes");
        return;
      }
      intentionDraft = rawLine + "\n";
      intentState = "CAPTURE";
      showDraft(composing ? "Composed request ready for review. Nothing was routed."
        : "Unframed line received and held as a draft. No terminal paste framing was assumed.");
    }

    rl.on("line", (rawLine, payload = false) => {
      if (/^submit [0-9a-f]{32}$/.test(rawLine) && rl.history?.[0] === rawLine) rl.history.shift();
      processing = processing
        .then(() => handleLine(rawLine, payload))
        .catch((err) => {
          output.write(`error: ${err?.message ?? String(err)}\n`);
          promptIfOpen();
        });
      maybeResolve();
    });

    rl.on("close", () => {
      closed = true;
      if (["CAPTURE", "REVIEW", "CONFIRM"].includes(intentState)) {
        clearDraft();
        intentState = "REFUSED";
        output.write("\nREFUSED · input closed before a confirmed route; the draft was discarded.\n");
      }
      maybeResolve();
    });
    rl.on("input-refused", reason => refuseDraft(reason));
    rl.on("input-cancel", (reason = "operator_cancelled_composition") => {
      processing = processing.then(() => {
        if (closed) return;
        if (editing) {
          editing = false;
          editToken = "";
          editLines = [];
          showDraft("Edit canceled.\nThe original draft is unchanged.\nPrior confirmation invalidated.");
          return;
        }
        cancelDraft(reason);
      });
      maybeResolve();
    });
    rl.prompt();
  });
}

// Explicit composer only: framing is a mode contract, never proof of paste origin.
export function createComposer(input, output, { paint, navigation = false } = {}) {
  const reader = new EventEmitter();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const start = "\x1b[200~", end = "\x1b[201~";
  const navigationKeys = ["\x1b[A", "\x1b[B", "\x1bOA", "\x1bOB", "\x1b[5~", "\x1b[6~", "\x1b[Z"];
  const controls = [start, end, "\x1b[D", "\x1b[C", "\x1b[H", "\x1b[F", "\x1b[1~", "\x1b[4~", "\x1bOH", "\x1bOF", "\x1b[3~", ...(navigation ? navigationKeys : [])];
  const priorRaw = Boolean(input.isRaw);
  let text = "", pending = "", prompt = PROMPT, cursor = 0;
  let paste = false, payload = false, stopped = false, suspended = false, active = false, scheduled = false, skipLF = false;
  let escTimer = null;
  const clearEscTimer = () => {
    if (escTimer) { clearTimeout(escTimer); escTimer = null; }
  };
  const parts = () => [...segmenter.segment(text)].map(item => item.segment);
  const reset = () => { text = ""; cursor = 0; payload = false; };
  const display = value => escapeTerminalText(value).replaceAll("\n", "\\n");
  function release() {
    if (!active) return;
    active = false;
    try { output.write("\x1b[?2004l"); }
    finally { input.setRawMode(priorRaw); }
  }
  function take() {
    if (active) return;
    input.setRawMode(true);
    active = true;
    try { output.write("\x1b[?2004h"); }
    catch (error) { release(); throw error; }
  }
  function render() {
    if (stopped || suspended) return;
    take();
    const all = parts();
    // UTF-8 byte bounds are conservative viewport limits, not glyph widths.
    // The terminal saves the actual cursor position, including wide glyphs.
    const budget = Math.max(0, (output.columns || 80) - prompt.length - 4);
    let left = "", right = "", first = cursor, last = cursor;
    while (first > 0 && Buffer.byteLength(display(all[first - 1]) + left) <= Math.floor(budget / 2)) left = display(all[--first]) + left;
    while (last < all.length && Buffer.byteLength(right + display(all[last])) <= budget - Buffer.byteLength(left)) right += display(all[last++]);
    const row = `\r\x1b[2K${prompt}${first ? "<" : ""}${left}\x1b7${right}${last < all.length ? ">" : ""}\x1b8`;
    if (paint) paint(row);
    else output.write(row);
  }
  function insert(value) {
    const all = parts();
    const before = all.slice(0, cursor).join("");
    const next = before + value + all.slice(cursor).join("");
    if (Buffer.byteLength(next + "\n") > MAX_INTENTION_BYTES) throw new Error("draft_exceeds_10240_utf8_bytes");
    text = next;
    cursor = [...segmenter.segment(text)].filter(item => item.index < before.length + value.length).length;
  }
  function fail(reason) {
    if (stopped) return;
    clearEscTimer();
    try { reader.emit("input-refused", reason); }
    finally { reader.close(); }
  }
  function pump() {
    scheduled = false;
    if (stopped || suspended || !pending) return;
    try {
      while (pending) {
        if (paste) {
          if (pending.startsWith(start)) throw new Error("nested_paste_frame");
          if (pending.startsWith(end)) { paste = false; pending = pending.slice(end.length); continue; }
          if (start.startsWith(pending) || end.startsWith(pending)) break;
          if (/^\x1b\[20[01]/u.test(pending)) throw new Error("malformed_paste_frame");
          const at = pending.indexOf("\x1b");
          const length = at < 0 ? pending.length : at || 1;
          insert(pending.slice(0, length));
          pending = pending.slice(length);
          continue;
        }
        if (pending[0] === "\x1b") {
          skipLF = false;
          const key = controls.find(value => pending.startsWith(value));
          if (!key) {
            if (controls.some(value => value.startsWith(pending))) {
              if (pending === "\x1b" && !escTimer) {
                escTimer = setTimeout(() => {
                  escTimer = null;
                  if (stopped || suspended || paste || pending !== "\x1b") return;
                  pending = "";
                  reset();
                  if (!paint) output.write("\n");
                  reader.emit("input-cancel", "operator_pressed_escape");
                }, 25);
              }
              break;
            }
            throw new Error("unsupported_composer_escape");
          }
          pending = pending.slice(key.length);
          if (key === end) throw new Error("unexpected_paste_terminator");
          if (key === start) { paste = true; payload = true; continue; }
          if (navigation && navigationKeys.includes(key)) {
            if (key === "\x1b[Z") reset();
            reader.emit("navigation", key);
            continue;
          }
          const all = parts();
          if (key === "\x1b[D") cursor = Math.max(0, cursor - 1);
          else if (key === "\x1b[C") cursor = Math.min(all.length, cursor + 1);
          else if (["\x1b[H", "\x1b[1~", "\x1bOH"].includes(key)) cursor = 0;
          else if (["\x1b[F", "\x1b[4~", "\x1bOF"].includes(key)) cursor = all.length;
          else { all.splice(cursor, 1); text = all.join(""); }
          continue;
        }
        const character = pending[0];
        if (skipLF && character === "\n") { skipLF = false; pending = pending.slice(1); continue; }
        skipLF = false;
        if (character === "\r" || character === "\n") {
          pending = pending.slice(1);
          skipLF = character === "\r";
          const line = text, framed = payload;
          reset();
          if (!paint) output.write("\n");
          // Bytes queued with a submit cannot approve the screen it opens.
          if (navigation) pending = "";
          reader.emit("line", line, framed);
          scheduled = true;
          setImmediate(pump);
          return;
        }
        if (character === "\x04") { reader.close(); return; }
        if (character === "\x03") { reset(); pending = ""; reader.emit("input-cancel", "operator_cancelled_composition"); break; }
        if (navigation && character === "\t") {
          reset();
          pending = pending.slice(1);
          reader.emit("navigation", character);
          continue;
        }
        if (character === "\x7f" || character === "\b") {
          const all = parts();
          if (cursor) all.splice(--cursor, 1);
          text = all.join(""); pending = pending.slice(1); continue;
        }
        if (character < " " && character !== "\t") throw new Error("unsupported_composer_control");
        const plain = pending.match(/^[^\x00-\x1f\x7f]+/u)?.[0] || character;
        insert(plain); pending = pending.slice(plain.length);
      }
      render();
    } catch (error) { fail(error.message); }
  }
  const onData = chunk => {
    if (stopped || suspended) return;
    clearEscTimer();
    if (chunk.length + Buffer.byteLength(pending) > MAX_INTENTION_BYTES * 4) {
      fail("composer_input_buffer_exceeds_limit"); return;
    }
    try {
      if (typeof chunk === "string") throw new Error("composer_requires_raw_utf8_bytes");
      pending += decoder.decode(chunk, { stream: true });
    } catch { fail("invalid_utf8_input"); return; }
    if (!scheduled) pump();
  };
  const onEnd = () => {
    clearEscTimer();
    try { decoder.decode(); }
    catch { fail("invalid_utf8_input_at_eof"); return; }
    if (paste || pending || text) fail("incomplete_composition_at_eof");
    else reader.close();
  };
  const onError = () => fail("composer_input_error");
  reader.setPrompt = value => { prompt = value; };
  if (navigation) reader.setDraft = value => {
    text = value;
    cursor = parts().length;
  };
  reader.prompt = render;
  reader.pause = () => {
    clearEscTimer();
    suspended = true; pending = ""; paste = false; skipLF = false; reset(); input.pause();
    input.removeListener("data", onData);
    try { decoder.decode(); }
    catch {
      fail("invalid_utf8_input_at_handoff");
      throw new Error("invalid_utf8_input_at_handoff");
    } finally { release(); }
  };
  reader.resume = () => {
    if (stopped) return;
    if (input.readableEnded) { reader.close(); return; }
    suspended = false; take(); input.on("data", onData); input.resume();
  };
  reader.close = () => {
    if (stopped) return;
    clearEscTimer();
    stopped = true; pending = ""; reset();
    input.pause();
    input.removeListener("data", onData);
    input.removeListener("end", onEnd);
    input.removeListener("close", onEnd);
    input.removeListener("error", onError);
    output.removeListener("resize", render);
    try { release(); }
    finally { reader.emit("close"); }
  };
  input.on("data", onData); input.on("end", onEnd); input.on("close", onEnd); input.on("error", onError);
  output.on("resize", render);
  return reader;
}

function escapeTerminalText(value) {
  return Array.from(value, (character) => {
    if (character === "\n") return "\n";
    if (character === "\t") return "\\t";
    if (character === "\r") return "\\r";
    const code = character.codePointAt(0);
    const invisible = /[\p{Cf}\p{Zl}\p{Zp}]/u.test(character) || (code !== 0x20 && /\p{Zs}/u.test(character));
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f) || invisible) {
      return code <= 0xff
        ? `\\x${code.toString(16).padStart(2, "0")}`
        : `\\u{${code.toString(16)}}`;
    }
    return character;
  }).join("");
}

// Minimal shell-style tokenizer — supports double-quoted strings and
// backslash escapes inside quotes. Keeps the same shape as the existing
// node-adapter parseCommandLine() but inlined here to avoid import cycles.
export function tokenize(line) {
  const tokens = [];
  let current = "";
  let quote = null;
  let escaping = false;
  for (const ch of line) {
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === "\\") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (escaping) current += "\\";
  if (quote) throw new Error("Unclosed quote");
  if (current) tokens.push(current);
  return tokens;
}
