import { pathToFileURL } from "node:url";
import { basename } from "node:path";
import { runJob } from "./terminal-workspace.js";
import { OPEN_REQUIREMENT, PREREQUISITE, rankExtractivePassages, sanitizeAskCorpus } from "../../../packages/core/src/dema-ask-h3h4.js";

const VIEWS = ["Conversation", "Library", "Workshop", "Observatory", "Journey", "Council", "Evidence"];
const COL = { ink: "F3EEE2", quiet: "AAB8BF", line: "718992", jade: "87E6BE", gold: "F1CA81", rose: "FFB4A8" };
const clean = value => String(value ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
const count = n => new Intl.NumberFormat("en").format(n);
const MAX_INPUT = 4_096;

export function companionIntent(line, awaitingFolder = false) {
  if (Buffer.byteLength(line) > MAX_INPUT || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(line)) return { type: "invalid" };
  const text = line.trim();
  const verb = text.toLowerCase().replace(/^\//, "").replace(/[.?!]+$/, "");
  const path = (awaitingFolder && text.startsWith("/") ? text :
    text.match(/^(?:\/count|count(?: the)? folder|count files in|count)\s+(\/.*)$/iu)?.[1]);
  if (path) return { type: "preview", path };
  if (/^(?:count|count (?:a |the )?folder|count my files|explore)$/.test(verb)) return { type: "folder" };
  if (/^(?:workshop|return|(?:show |open )?(?:my |the )?saved answer)$/.test(verb)) return { type: "workshop" };
  if (/^(?:doctor|readiness|observatory|check (?:readiness|my node))$/.test(verb)) return { type: "doctor" };
  if (verb === "council" || verb === "evidence") return { type: verb };
  if (/^(?:library|(?:show )?(?:my |the )?last count)$/.test(verb)) return { type: "library" };
  if (/^(?:home|conversation)$/.test(verb)) return { type: "home" };
  if (/^(?:my )?journey$/.test(verb)) return { type: "journey" };
  if (/^(?:help|actions|\?)$/.test(text)) return { type: "help" };
  if (awaitingFolder) return { type: "invalid" };
  if (/^(?:go:|ask(?:\s|$)|count\b|(?:delete|remove|write|edit|move|run|execute|install|send|publish|invent|generate)\b)/i.test(text)) {
    return { type: "unknown" };
  }
  return { type: "information", question: text };
}

const INTENT_NOISE = new Set(
  "about action after and anything are back before can could did does do doing first for forward from had has have holding how i into is it its leave left me move moving my need needs next of on or part prerequisite should still step than that the their them then there these they this those was were what when where which who why will with would checks check remain remains open unfinished incomplete unresolved issue problem blocker blocking prevent preventing continue continuing proceeding proceed come comes stopping".split(" "),
);
// shortcut: link only research to evidence; broaden through an admitted semantic provider.
const TOPIC_EQUIVALENTS = Object.freeze({ research: "evidence" });

function topicTerms(value) {
  return new Set((String(value ?? "").toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) ?? [])
    .filter(word => !INTENT_NOISE.has(word))
    .map(word => TOPIC_EQUIVALENTS[word] ?? word));
}

export function decomposeInformationIntent(question) {
  return String(question ?? "")
    .replace(/[?;]+/g, "\n")
    .replace(/(?:,\s*(?:and\s+)?|\s+(?:and|also|then)\s+)(?=(?:what|how|why|where|when|which|who)\b)/gi, "\n")
    .split(/\n+/)
    .map(clause => clause.trim().replace(/^[,;]+|[,;]+$/g, ""))
    .filter(Boolean)
    .map((clause, index) => {
      const lower = clause.toLowerCase().replace(/[’‘]/g, "'");
      const blocker = /\b(?:prevent\w*|block\w*|stop\w*|stall\w*|imped\w*|hold\w*(?:\s+\w+){0,2}\s+(?:back|up)|keep\w*\s+.+\s+from)\b/.test(lower) ||
        /\bwhy\b.*\b(?:can't|cannot|unable)\b/.test(lower) ||
        /\b(?:remain|still)\b.*\b(?:open|unfinished|incomplete|unresolved|missing)\b/.test(lower) ||
        /\b(?:unfinished|incomplete|unresolved|missing)\b/.test(lower);
      const nextStep = /\b(?:proceed\w*|move\s+forward|continue\w*|next(?:\s+(?:step|move|action))?|first\s+(?:step|move))\b/.test(lower);
      return {
        id: `objective-${index + 1}`,
        type: blocker ? "blocker" : nextStep ? "next_step" : "question",
        question: clause,
      };
    });
}

function availableSavedAnswer(context) {
  const saved = context?.saved_answer;
  return saved?.ok && (context.continuity?.status === "VERIFIED" || saved.historical_repository === true)
    ? saved : null;
}

export function answerFromVerifiedSavedContext(question, context, options = {}) {
  const objectives = decomposeInformationIntent(question);
  const unresolvedObjectives = () => objectives.map(objective => ({
    ...objective, status: "UNRESOLVED", evidence: null,
  }));
  const saved = availableSavedAnswer(context);
  const refuse = (reason, text = "I don’t have enough relevant, verified saved evidence to answer that. No action was taken.") =>
    ({ ok: false, reason, text, freshness: "UNKNOWN", model_invoked: false, action_executed: false,
      objectives: unresolvedObjectives(), coverage: { total: objectives.length, supported: 0, unresolved: objectives.length } });
  if (!saved?.ok || typeof saved.answer !== "string") return refuse("missing_verified_context");
  if (Buffer.byteLength(saved.answer) > 100_000) return refuse("saved_context_too_large");
  if (!/^sha256:[0-9a-f]{64}$/.test(saved.content_hash ?? "") ||
      !Array.isArray(saved.source_refs) || !saved.source_refs.length ||
      saved.source_refs.length !== saved.source_hashes?.length ||
      saved.source_refs.some((ref, i) => typeof ref !== "string" || !ref || ref.startsWith("/") ||
        ref.split("/").includes("..") || /[\p{Cc}\p{Cf}]/u.test(ref) ||
        !/^sha256:[0-9a-f]{64}$/.test(saved.source_hashes[i] ?? ""))) {
    return refuse("saved_context_binding_invalid", "The saved answer could not be verified for display. No action was taken.");
  }
  const corpus = sanitizeAskCorpus([{ path: "saved-answer.txt", text: saved.answer }]);
  if (corpus.allowed_count !== 1) {
    return refuse("saved_context_not_allowed", "The saved answer needs review before I can use it. No action was taken.");
  }
  const cited = new Map(saved.source_refs.map((ref, i) => [ref, saved.source_hashes[i]]));
  const passages = new Map(saved.source_refs.map(ref => [ref, []]));
  for (const line of saved.answer.split(/\r?\n/)) {
    const match = line.match(/^From ([^:]+):\s*(.+)$/);
    if (match && passages.has(match[1])) passages.get(match[1]).push(match[2]);
  }
  const sources = [...passages].flatMap(([path, lines]) => lines.length
    ? [{ path, content_hash: cited.get(path), text: lines.join("\n") }] : []);
  const savedQuestion = saved.answer.match(/^Question:\s*(.+)$/m)?.[1];
  const requestTerms = topicTerms(question);
  const answerTerms = topicTerms(`${savedQuestion ?? ""} ${saved.answer}`);
  const hasUnmatchedTopic = [...requestTerms].some(word => !answerTerms.has(word));
  const hasTopicLink = requestTerms.size > 0 && !hasUnmatchedTopic;
  const previousTerms = topicTerms(options.previousQuestion);
  const previousTopicLink = requestTerms.size === 0 && [...previousTerms].some(word => answerTerms.has(word));
  const vagueContinuation = requestTerms.size === 0 && !options.previousQuestion &&
    objectives.some(({ type }) => type !== "question");
  const contextRelated = hasTopicLink || previousTopicLink || vagueContinuation;
  const contextual = contextRelated && savedQuestion
    ? rankExtractivePassages(savedQuestion, sources, 5)
    : [];
  const contextualFacts = contextRelated ? sources.flatMap(doc => doc.text.split(/\r?\n/)
    .map(text => text.trim())
    .filter(text => text.length > 0 && text.length <= 240)
    .map(text => ({ path: doc.path, content_hash: doc.content_hash, text }))) : [];
  const objectivesWithEvidence = objectives.map(objective => {
    const direct = hasUnmatchedTopic ? [] : rankExtractivePassages(objective.question, sources, 5);
    const evidence = [
      ...direct.flatMap(doc => doc.passages.map(text => ({ path: doc.path, content_hash: doc.content_hash, text }))),
      ...contextual.flatMap(doc => doc.passages.map(text => ({ path: doc.path, content_hash: doc.content_hash, text }))),
      ...contextualFacts,
    ];
    const match = evidence.find(item => objective.type === "blocker"
      ? OPEN_REQUIREMENT.test(item.text.replaceAll("_", " "))
      : objective.type === "next_step" ? PREREQUISITE.test(item.text) : direct.some(doc => doc.path === item.path && doc.passages.includes(item.text)));
    return {
      ...objective,
      status: match ? "SUPPORTED" : "UNRESOLVED",
      evidence: match ?? null,
    };
  });
  const supported = objectivesWithEvidence.filter(objective => objective.status === "SUPPORTED");
  const unresolved = objectivesWithEvidence.filter(objective => objective.status === "UNRESOLVED");
  const sourceRefs = [...new Map(supported.map(({ evidence }) => [evidence.path, evidence.content_hash]))];
  const answerLines = [
    ...(supported.length ? [] : ["I couldn’t find relevant verified saved evidence for this request."]),
    ...objectivesWithEvidence.map(objective => objective.status === "UNRESOLVED"
      ? `Unresolved objective: ${objective.question}`
      : `${objective.type === "blocker" ? "Still open" : objective.type === "next_step" ? "Next step" : "Saved evidence"} (historical): ${objective.evidence.text}`),
    ...(supported.length ? ["Based on saved research. Current status not refreshed."] : ["Current status not refreshed."]),
    ...(sourceRefs.length ? [`Sources: ${sourceRefs.map(([path, hash]) => `${path} (${hash})`).join(", ")}`] : []),
    "No action taken.",
  ];
  return {
    ok: supported.length > 0,
    ...(supported.length ? {} : { reason: "insufficient_relevant_evidence" }),
    text: answerLines.join(" "),
    freshness: supported.length ? "HISTORICAL" : "UNKNOWN",
    model_invoked: false,
    action_executed: false,
    objectives: objectivesWithEvidence,
    coverage: { total: objectives.length, supported: supported.length, unresolved: unresolved.length },
  };
}

function answerParts(answer) {
  const [lead, ...rest] = answer.answer.split("\n");
  const hasQuestion = lead.startsWith("Question: ");
  return {
    question: hasQuestion ? lead.slice(10) : "Saved research answer",
    body: (hasQuestion ? rest : [lead, ...rest]).filter(line => !/^Cited sources \(\d+\):/.test(line)),
  };
}

export async function runCompanionStudio(libraryPath) {
  const config = process.env.DEMA_HABITAT_DEMO;
  const habitat = config ? await (await import("./terminal-habitat.js")).openHabitat(config) : null;
  const {
    TuiAltScreen, ProcessTerminal, VStack, HStack, ScrollView, Text, Input, SelectList, Box,
    matchesKey, visibleWidth, truncateToWidth, fuzzyFilter,
  } = await import(pathToFileURL(libraryPath).href);
  const terminal = new ProcessTerminal();
  const tui = new TuiAltScreen(terminal, true, undefined, { mouse: false, copyOnSelect: false });
  const color = (tone, value, bold = false) => process.env.NO_COLOR ? value :
    `\x1b[${bold ? "1;" : ""}38;2;${COL[tone].match(/../g).map(c => parseInt(c, 16)).join(";")}m${value}\x1b[0m`;
  const ink = s => color("ink", s);
  const quiet = s => color("quiet", s);
  const jade = s => color("jade", s, true);
  const gold = s => color("gold", s, true);
  const rose = s => color("rose", s, true);
  const surface = (rgb, text) => {
    if (process.env.NO_COLOR) return text;
    const fill = `\x1b[48;2;${rgb}m`;
    return fill + text.replaceAll("\x1b[0m", "\x1b[0m" + fill) + "\x1b[49m";
  };
  const wide = () => terminal.columns >= 105 && terminal.rows >= 25;
  const rule = (width, label, tone = jade) => {
    const prefix = `─  ${label}  `;
    return color("line", "─  ") + tone(label) + color("line", "  " + "─".repeat(Math.max(0, width - visibleWidth(prefix))));
  };
  const fit = (line, width) => visibleWidth(line) <= width ? line : truncateToWidth(line, width);
  const pad = (line, width) => line + " ".repeat(Math.max(0, width - visibleWidth(line)));
  const asText = (lines, width) => new Text(lines.join("\n"), 0, 0).render(width);
  const inset = (lines, width) => asText(lines, Math.max(1, width - 4)).map(line => "  " + line);
  const card = (lines, width, rgb = "32;48;52") => {
    const inner = Math.max(1, Math.min(72, width - 5));
    return asText(["", ...lines, ""], inner).map(line =>
      surface(rgb, jade(" ▏") + " " + pad(line, inner) + " "));
  };

  const state = { view: 0, focus: "composer", selected: 0, turns: [], continuity: null, census: null,
    doctor: null, phase: "opening", target: "", active: null, issue: null, detail: false };
  let prepared;
  let governed = habitat?.recover();
  if (habitat && (governed.status === "RECOVERED" || !governed.ok)) state.view = 1;
  let initialRead;
  let overlay;
  let stopped = false;

  const input = new Input({
    prompt: jade("  ❯  "),
    placeholder: "Tell DEMA what you want to do…",
    placeholderStyle: quiet,
  });
  // Pi owns line editing. The workspace validates a complete paste before it reaches the editor.
  const edit = input.handleInput.bind(input);
  const restoreDraft = text => {
    input.setValue(text);
    edit("\x05");
  };
  input.handleInput = data => {
    const paste = data.match(/^\x1b\[200~([\s\S]*)\x1b\[201~$/);
    if (paste && (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(paste[1]) ||
        Buffer.byteLength(input.getValue() + paste[1]) > MAX_INPUT)) {
      state.issue = { title: "Paste needs one line", detail: "Paste a single folder path or a short request. Your draft is still here." };
      render();
      return;
    }
    if (paste || Buffer.byteLength(input.getValue()) < MAX_INPUT || /^[\x00-\x1f\x7f]/.test(data)) edit(data);
  };

  const answer = () => availableSavedAnswer(state.continuity);
  const season = () => state.continuity?.continuity.status === "VERIFIED" ? state.continuity.season.id : "";
  const turn = (who, text) => {
    state.turns = [...state.turns, { who, text }].slice(-12);
  };
  const component = render => ({ invalidate() {}, render });
  const header = component(width => {
    const brand = jade("  ◈  DEMA") + quiet("   /   Your local workspace");
    const mode = quiet(habitat ? "ISOLATED  ·  GOVERNED DEMO  " : "LOCAL  ·  READ ONLY  ");
    const top = width >= 64 ? pad(brand, width - visibleWidth(mode)) + mode : jade("  ◈  DEMA");
    const tabs = VIEWS.map((label, i) => {
      const selecting = state.focus === "tabs" && state.selected === i;
      return selecting ? gold("› " + label) : i === state.view ? jade("● " + label) : quiet("  " + label);
    }).join(width > 60 ? "    " : " ");
    const current = VIEWS[state.focus === "tabs" ? state.selected : state.view];
    const navigation = visibleWidth(tabs) + 2 <= width ? tabs : current;
    return [surface("28;44;48", pad(fit(top, width), width)), "", fit("  " + navigation, width), color("line", "─".repeat(width))];
  });

  function savedCard(width, full = false, evidenceOnly = false) {
    const saved = answer();
    if (!saved) {
      const reason = state.continuity?.hold?.why;
      const messages = {
        repository_commit_mismatch: "This Season belongs to another release. Open it with its matching DEMA release.",
        season_selection_invalid: "The Season selection could not be read. Use the existing Season selection command.",
        ask_receipt_verification_failed: "The saved answer could not be verified. Check its original Ask receipt.",
      };
      return [rule(width, evidenceOnly ? "Source evidence" : "Workshop"), "", quiet(state.phase === "opening" ?
        "Checking for a saved answer…" : messages[reason] || "No verified answer is available in this workspace.")];
    }
    const { question, body } = answerParts(saved);
    const sources = saved.source_refs.map(clean).join(", ");
    const paragraphs = saved.source_refs.length === 1
      ? body.map(line => line.startsWith("From " + saved.source_refs[0] + ": ") ?
        line.slice(("From " + saved.source_refs[0] + ": ").length) : line)
      : body;
    if (evidenceOnly || (full && state.detail)) return [
      rule(width - 4, "Source evidence", gold), "", ink(clean(question)), "",
      ...saved.source_refs.flatMap((name, i) => [jade(clean(name)), quiet(clean(saved.source_hashes[i]))]),
      "", quiet("ANSWER RECEIPT"), quiet(clean(saved.content_hash)),
    ];
    return [
      ...card([jade(full ? "SAVED ANSWER" : "CONTINUE FROM YOUR LAST ANSWER"), "",
        ink(clean(question)), "", jade("✓ Receipt verified") + quiet(`   ·   ${sources}`),
        ...(saved.historical_repository ? [quiet("Previous release · view only")] : [])], width - 4),
      ...(full ? ["", ...paragraphs.flatMap(line => [ink(clean(line)), ""])] : []),
    ];
  }

  const content = component(width => {
    let lines;
    if (state.view === 0) {
      lines = ["", jade(answer() ? "Welcome back." : "Make yourself at home."),
        ink(answer() ? "Pick up the last verified answer, or tell me what you need." :
          "Tell me what you want to do with your local work."), "",
        ...(!wide() && season() ? [quiet(`Season  /  ${clean(season())}`), ""] : []),
        ...(answer() ? [...savedCard(width), "", gold("Ctrl+R") + ink("  Open saved answer"), ""] : []),
        ...state.turns.flatMap(({ who, text }) => [`${who === "You" ? gold("You") : jade("Dema")}  ${ink(clean(text))}`, ""])];
    } else if (state.view === 1) {
      lines = ["", rule(Math.max(4, width - 4), "Library"), ""];
      if (habitat && governed?.status === "RECOVERED") {
        const { result, receiptHash } = governed;
        lines.push(...card([jade(`${count(result.counts.files)} files`) + quiet(`   /   ${count(result.total_file_bytes)} bytes`),
          ink(clean(basename(result.canonical_root))),
          jade("✓ Receipt verified")], width - 4), "",
          quiet("Metadata only · one inventory permit"), "",
          ...Object.entries(result.type_histogram).filter(([, n]) => n > 0).map(([kind, n]) =>
            ink(`${kind.replaceAll("_", " ")}  ${count(n)}`)),
          ...(result.counts.skipped ? ["", gold(`${count(result.counts.skipped)} entries skipped`)] : []),
          "", quiet("RECEIPT"), quiet(receiptHash));
      } else if (habitat && governed?.ok === false) lines.push(gold("Outcome needs review"), ink(habitatProblem(governed.reason)));
      else if (!state.census) lines.push(ink("Count a folder to see what’s in it."), quiet("The count uses file metadata."));
      else {
        const { totals, shelves, provenance, skipped } = state.census;
        const kinds = Object.entries(shelves).filter(([, shelf]) => shelf.files > 0).sort((a, b) => b[1].files - a[1].files);
        const columns = Math.max(4, Math.min(24, width - 34));
        const maximum = kinds[0]?.[1].files || 1;
        lines.push(...card([jade(clean(basename(provenance.roots[0]) || "/")),
          jade(`${count(totals.files)} files`) + quiet(`   /   ${count(totals.bytes)} bytes`)], width - 4),
          "", quiet("FILES BY CATEGORY"), "",
          ...kinds.map(([name, shelf]) => {
            const n = Math.max(1, Math.round(shelf.files / maximum * columns));
            return pad(ink(name.replaceAll("_", " ")), 19) +
              color("jade", "━".repeat(n)) + color("line", "─".repeat(columns - n)) + quiet("  " + count(shelf.files));
          }), "", quiet("Metadata only  ·  " + clean(provenance.measured_at)),
          ...(skipped.unreadable ? [gold(`Partial count  ·  ${count(skipped.unreadable)} unreadable locations`)] : []));
      }
    } else if (state.view === 2) lines = ["", ...savedCard(width, true)];
    else if (state.view === 4) {
      const saved = answer();
      const recovered = governed?.status === "RECOVERED";
      lines = ["", rule(Math.max(4, width - 4), "Your journey"), "",
        ...(saved ? [jade("Continue your research"), ink(clean(answerParts(saved).question)),
          ...(saved.historical_repository ? [quiet("Saved during a previous release")] : [])] :
          [ink(state.phase === "opening" ? "Checking your saved research…" : "No verified research answer is available.")]),
        ...(recovered ? ["", jade("Inventory verified"),
          ink(`${count(governed.result.counts.files)} ${governed.result.counts.files === 1 ? "file" : "files"} in the approved folder. Open Library for the receipt.`)] : []),
        "", ...(saved ? [gold("Ctrl+R") + ink("  Review the saved answer")] :
          state.phase === "opening" ? [] : [ink("Ask “check readiness” to see what’s available.")])];
    } else if (state.view === 5) {
      lines = ["", rule(Math.max(4, width - 4), "Council"), "",
        ink("Model analysis requires separate approval."), "",
        ...(governed?.status === "RECOVERED"
          ? [jade("Inventory verified on this node"), ink("Open Evidence for its receipt.")]
          : [ink("There is no verified inventory outcome in this workspace.")])];
    } else if (state.view === 6) {
      lines = ["", ...savedCard(width, true, true),
        ...(governed?.status === "RECOVERED" ? ["", quiet("INVENTORY RECEIPT"), quiet(governed.receiptHash)] : [])];
    } else {
      lines = ["", rule(Math.max(4, width - 4), "Observatory"), "", ...(state.doctor ? [
        ink(clean(state.doctor.verdict)), "",
        ...state.doctor.predicates.flatMap(p => [
          (p.status === "ok" ? jade("✓ ") : gold("· ")) + ink(clean(p.label)) + quiet(`  ${clean(p.status)}`),
          ...(state.detail ? [quiet(clean(p.fix ?? p.note ?? p.reason ?? p.detail)), ""] : []),
        ]),
        "", quiet("Ctrl+E  Toggle check details"),
      ] : [ink("Ask “check readiness” to see what this local workspace can do.")])];
    }
    if (state.phase === "review") lines.push("", ...reviewLines(width));
    else if (state.phase === "consent") lines.push("", ...card([
      gold("AUTHORIZE ONE INVENTORY"), ink(clean(state.target)),
      quiet("Metadata only. The isolated journal will retain the receipt."),
      quiet(`Up to ${prepared.limits.max_entries} entries · ${prepared.limits.wall_clock_seconds}s · no model calls`),
      quiet(`Depth ${prepared.limits.max_depth} · journal limit ${count(prepared.limits.storage_write_bytes)} bytes`),
      quiet(`Expires ${prepared.preview.body.expires_at.slice(11, 19)} UTC`), "",
      ink(prepared.preview.required_phrase),
    ], width - 4, "49;45;34"));
    else if (state.phase === "submitting") lines.push("", gold("Waiting for the mission runtime"),
      quiet("The outcome is checked against the journal and receipt."));
    else if (state.phase === "running") {
      lines.push("", gold("◆  Working"), ink(`${state.active?.view === "census" ? "Counting file metadata" :
        state.active?.view === "doctor" ? "Checking readiness" : "Opening the saved answer"}…   Esc cancels`));
    }
    if (state.issue) lines.push("", ...card([rose(clean(state.issue.title)), ink(clean(state.issue.detail))], width - 4, "53;41;39"));
    return inset(lines, width);
  });

  function reviewLines(width) {
    return card([gold("REVIEW FOLDER COUNT"), "", ink(clean(state.target)),
      quiet("File metadata only. Contents stay unread."), "",
      gold(habitat ? "Ctrl+Y  Prepare scope and limits" : "Ctrl+Y  Count this folder") +
        quiet("    Esc  Edit path")], width - 4, "49;45;34");
  }

  const context = component(width => asText([
    rule(width, "Continuity"), "", quiet("SEASON"),
    ink(clean(season() || (state.phase === "opening" ? "Checking…" : "No verified Season"))), "",
    quiet("LAST VERIFIED RESULT"), answer() ? jade("Saved research answer") : quiet("No saved answer"),
    ...(answer() ? [quiet("Source  /  " + answer().source_refs.map(clean).join(", "))] : []),
    ...(answer() && state.continuity.mission?.next_safe_action === "REVIEW_SAVED_ANSWER"
      ? ["", quiet("NEXT FROM THIS CHECKPOINT"), ink("Review the saved answer")] : []),
    "", rule(width, "In this session"), "",
    ink(governed?.status === "RECOVERED" ? `${count(governed.result.counts.files)} files in verified inventory` :
      state.census ? `${count(state.census.totals.files)} files counted` :
        governed?.ok === false ? "Inventory needs reconciliation" : "No folder counted yet"),
    quiet("Conversation stays in this session."),
  ], width));

  const composer = component(width => {
    const mode = state.focus === "tabs" ? "Navigation" : state.phase === "review" ? "Review" :
      state.phase === "consent" ? "Exact approval" :
      state.focus === "actions" ? "Actions" : "Conversation";
    const next = state.focus === "tabs" ? "← →  choose   Enter  open   Esc  composer" :
      state.focus === "actions" ? "↑ ↓  choose    Enter  open    Esc  composer" :
      state.phase === "review" ? (habitat ? "Ctrl+Y  prepare approval    Esc  edit" : "Ctrl+Y  count    Esc  edit") :
      state.phase === "consent" ? "Type the exact phrase, then Enter    Esc  cancel" :
      state.phase === "submitting" ? "Waiting for the runtime to report" :
      state.phase === "running" ? "Esc  cancel" :
      state.view === 2 && answer() ? `Ctrl+E  ${state.detail ? "answer" : "evidence"}    Tab  navigate    Ctrl+K  actions    Ctrl+D  close` :
      "Enter  send    Tab  navigate    Ctrl+K  actions    Ctrl+D  close";
    const prompt = state.phase === "review" ? "Awaiting your approval." :
      state.phase === "submitting" ? "Checking the journal and receipt." :
      state.phase === "running" ? "Checking your request." :
      state.focus === "tabs" || state.focus === "actions" ? "Your draft stays in the composer." : null;
    const result = [rule(width, mode, ["tabs", "actions"].includes(state.focus) || state.phase === "review" ? gold : jade),
      ...(prompt ? [fit(quiet("  " + prompt), width)] : input.render(width)),
      fit(quiet("  " + next), width)];
    return result;
  });

  const transcript = new ScrollView(content, { primary: true, follow: "end", overscroll: "chain" });
  const body = new HStack([
    { component: transcript, basis: 0, grow: 1, minSize: 1 },
    { component: new Text(" "), basis: 3, visible: wide },
    { component: context, basis: 32, visible: wide },
    { component: new Text(" "), basis: 2, visible: wide },
  ]);
  tui.setLayoutRoot(new VStack([
    { component: header, basis: "auto" },
    { component: body, basis: 0, grow: 1, minSize: 1 },
    { component: composer, basis: "auto" },
  ]));

  function render() { if (!stopped) tui.requestRender(); }
  function focus(next = "composer") {
    state.focus = next;
    tui.setFocus(next === "composer" ? input : null);
    render();
  }
  function changeView(index) {
    state.view = index;
    state.detail = false;
    state.issue = null;
    tui.scrollToTop();
    focus();
  }

  function issue(title, detail) { state.issue = { title, detail }; }
  function habitatProblem(reason) {
    if (reason === "outside_demo_scope") return "This demo can only count its demo library. No inventory ran.";
    if (reason === "inventory_already_recorded") return "The inventory is already recorded. Open Library to see it.";
    if (reason === "OUTCOME_UNCERTAIN" || reason === "INCOMPLETE") {
      return "The journal needs reconciliation. Reopen Library to inspect the recorded state. A count will not be retried.";
    }
    if (/receipt|result|journal_unverifiable/.test(reason)) {
      return "The stored inventory evidence could not be verified. Review the original mission artifacts before relying on it.";
    }
    if (/expired|stale/.test(reason)) return "Approval is stale. Review the current scope before making a fresh request.";
    return "The runtime could not verify this step. Check Library before trying again.";
  }
  async function prepareHabitat() {
    state.phase = "submitting";
    render();
    try { prepared = await habitat.prepare(state.target); }
    catch { prepared = { ok: false, reason: "preview_unavailable" }; }
    state.phase = prepared.ok ? "consent" : "ready";
    if (!prepared.ok) issue("Couldn’t prepare this inventory", habitatProblem(prepared.reason));
    render();
  }
  async function acceptHabitat(phrase) {
    if (phrase !== prepared.preview.required_phrase) {
      issue("Approval phrase did not match", "Type the exact phrase shown above, or press Esc to cancel.");
      render();
      return;
    }
    input.setValue("");
    state.phase = "submitting";
    state.issue = null;
    render();
    let outcome;
    try { outcome = await habitat.execute(prepared, phrase); }
    catch { outcome = { ok: false, reason: "OUTCOME_UNCERTAIN" }; }
    prepared = undefined;
    governed = habitat.recover();
    state.phase = "ready";
    changeView(1);
    if (!outcome.ok) issue("Inventory needs review", habitatProblem(outcome.reason));
    render();
  }
  function start(view, path) {
    if (state.active) return;
    const job = { view, path };
    state.phase = "running";
    state.active = job;
    state.issue = null;
    job.child = runJob(job, (result, reason) => {
      if (state.active !== job || stopped) return;
      state.active = null;
      state.phase = "ready";
      if (result && view === "census" && result.skipped.unreadable && result.totals.files === 0) {
        restoreDraft("count " + path);
        issue("Couldn’t read that folder", "Check the path and your access. Edit the draft below, then press Enter to review again.");
      } else if (!result) {
        if (path) restoreDraft("count " + path);
        issue(reason === "time_limit" ? "This check exceeded 15 seconds" : "This check returned no usable result",
          path ? "Try a smaller folder or correct the path in your draft." : "Open Ctrl+K Actions to retry. Your saved state is unchanged.");
      } else if (view === "census") {
        state.census = result;
        turn("Dema", `${count(result.totals.files)} files counted. ${result.skipped.unreadable ? "Some locations were unreadable." : "File contents stayed unread."}`);
        changeView(1);
      } else if (view === "workshop") {
        state.continuity = result;
        turn("Dema", answer() ? "The saved answer is open in Workshop." : "Workshop has no verified answer to reopen.");
        changeView(2);
      } else {
        state.doctor = result;
        turn("Dema", result.verdict);
        changeView(3);
      }
      render();
    }, { summaryOnly: true });
    render();
  }

  function act(type, target, previousQuestion) {
    if (state.active || ["review", "consent", "submitting"].includes(state.phase)) return;
    state.issue = null;
    if (state.phase !== "opening") state.phase = "ready";
    if (type === "preview") {
      state.phase = "review";
      state.view = 0;
      state.target = target;
    } else if (type === "folder") {
      state.view = 0;
      if (habitat) {
        state.target = habitat.folder;
        state.phase = "review";
      } else {
        state.phase = "folder";
        turn("Dema", "Which folder should I count? Type or paste its absolute path.");
      }
    } else if (type === "information") {
      state.view = 0;
      turn("Dema", answerFromVerifiedSavedContext(target, state.continuity, { previousQuestion }).text);
    } else if (type === "library") changeView(1);
    else if (type === "journey") changeView(4);
    else if (type === "council") changeView(5);
    else if (type === "evidence") changeView(6);
    else if (type === "home") changeView(0);
    else if (type === "workshop" || type === "doctor") start(type);
    else if (type === "help") showActions();
    else issue(type === "invalid" ? "I need one absolute folder path" : "I can help with local work here",
      "Try “count a folder”, “show saved answer”, or “check readiness”.");
    render();
  }
  input.onSubmit = text => {
    if (state.phase === "consent") { void acceptHabitat(text); return; }
    if (state.phase === "submitting") return;
    if (state.active || state.phase === "review" || !text.trim()) return;
    const instruction = companionIntent(text, state.phase === "folder");
    if (instruction.type === "invalid" || instruction.type === "unknown") {
      issue(instruction.type === "invalid" ? "I need one absolute folder path" : "I can help with local work here",
        "Try “count a folder”, “show saved answer”, or “check readiness”.");
      render();
      return;
    }
    if (instruction.type === "information" && state.phase === "opening") {
      issue("Still opening", "I’m checking your saved Season. Press Enter to ask again.");
      render();
      return;
    }
    const previousQuestion = state.turns.at(-1)?.who === "Dema" && state.turns.at(-2)?.who === "You"
      ? state.turns.at(-2).text
      : undefined;
    input.setValue("");
    turn("You", text);
    act(instruction.type, instruction.path ?? instruction.question, previousQuestion);
  };

  function showActions() {
    if (overlay || state.active || ["review", "consent", "submitting"].includes(state.phase)) return;
    const actions = [
      { value: "workshop", label: "Open saved answer", description: "Workshop" },
      { value: "journey", label: "Resume my work", description: "Journey" },
      { value: "folder", label: "Count a folder", description: "Metadata only" },
      { value: "library", label: "Open last count", description: "Library" },
      { value: "doctor", label: "Check readiness", description: "Observatory" },
      { value: "council", label: "Open Council", description: "Analysis and verification" },
      { value: "evidence", label: "View evidence", description: "Sources and receipts" },
      { value: "home", label: "Back to conversation" },
    ];
    const oldFocus = state.focus;
    state.focus = "actions";
    const close = () => { overlay?.hide(); overlay = null; focus(oldFocus); };
    const search = new Input({ prompt: "Search actions › " });
    let list;
    function filterActions(query) {
      list = new SelectList(fuzzyFilter(actions, query, item => `${item.label} ${item.description ?? ""}`),
        5, { selectedPrefix: jade, selectedText: jade, description: quiet, scrollInfo: quiet, noMatch: quiet });
      list.onCancel = close;
      list.onSelect = item => { close(); focus(); act(item.value); };
    }
    filterActions("");
    const editSearch = search.handleInput.bind(search);
    search.handleInput = data => {
      if (["up", "down", "enter", "escape", "ctrl+c"].some(key => matchesKey(data, key))) {
        list.handleInput(data);
      } else {
        const before = search.getValue();
        if (Buffer.byteLength(before + data) <= MAX_INPUT || /^[\x00-\x1f\x7f]/.test(data)) editSearch(data);
        if (search.getValue() !== before) filterActions(search.getValue());
      }
      render();
    };
    const panel = new Box(2, 1, text => surface("38;53;58", text));
    panel.addChild(new Text(gold("QUICK ACTIONS"), 0, 0));
    panel.addChild(search);
    panel.addChild(component(width => list.render(width)));
    panel.addChild(new Text(quiet("↑ ↓ Choose   Enter Open   Esc Back"), 0, 0));
    overlay = tui.showOverlay(panel, { width: "73%", maxHeight: 12, anchor: "center" });
    tui.setFocus(search);
  }

  await new Promise(resolve => {
    function finish() {
      if (stopped) return;
      stopped = true;
      initialRead?.kill();
      state.active?.child.kill();
      for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.removeListener(signal, finish);
      tui.stop();
      resolve();
    }
    function cancel() {
      if (state.focus === "tabs") focus();
      else if (state.phase === "consent") {
        prepared = undefined;
        input.setValue("");
        state.phase = "ready";
        issue("Approval canceled", "No permit was issued.");
        focus();
      }
      else if (state.phase === "review") {
        restoreDraft("count " + state.target);
        state.target = "";
        state.phase = "ready";
        focus();
      } else if (state.active) {
        const job = state.active;
        state.active = null;
        state.phase = "ready";
        job.child.kill();
        if (job.path) restoreDraft("count " + job.path);
        issue("Canceled", "You can edit your draft or choose another action.");
        render();
      } else if (state.issue) {
        state.issue = null;
        render();
      }
    }
    tui.addInputListener(data => {
      if (state.phase === "submitting") return { consume: true };
      if (state.phase === "consent" && data.startsWith("\x1b[200~")) {
        issue("Type the exact approval phrase", "Pasted text stays outside the approval field.");
        render();
        return { consume: true };
      }
      if (data.startsWith("\x1b[200~")) return state.focus === "composer" && state.phase !== "review" && !state.active
        ? undefined : { consume: true };
      if (matchesKey(data, "ctrl+d")) finish();
      else if (overlay) return;
      else if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) cancel();
      else if (matchesKey(data, "ctrl+k")) showActions();
      else if (matchesKey(data, "ctrl+r") && answer() && !["review", "consent"].includes(state.phase) && !state.active) changeView(2);
      else if (matchesKey(data, "ctrl+y") && state.phase === "review") {
        if (habitat) void prepareHabitat();
        else start("census", state.target);
      }
      else if (matchesKey(data, "ctrl+e") && [2, 3].includes(state.view)) {
        state.detail = !state.detail; tui.scrollToTop(); render();
      } else if (matchesKey(data, "tab") && !state.active && !["review", "consent"].includes(state.phase)) {
        state.selected = state.view;
        focus(state.focus === "tabs" ? "composer" : "tabs");
      } else if (state.focus === "tabs") {
        if (matchesKey(data, "left") || matchesKey(data, "right")) {
          state.selected = (state.selected + (matchesKey(data, "left") ? -1 : 1) + VIEWS.length) % VIEWS.length;
          render();
        } else if (matchesKey(data, "enter")) {
          const destination = state.selected;
          changeView(destination);
          if (destination === 3 && !state.doctor) start("doctor");
        }
      } else if (state.phase === "review" || state.active) {
        return ["pageUp", "pageDown"].some(key => matchesKey(data, key)) ? undefined : { consume: true };
      } else return;
      return { consume: true };
    });
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, finish);
    try {
      tui.setFocus(input);
      tui.start();
      initialRead = runJob({ view: "workshop" }, result => {
        if (stopped) return;
        if (!state.continuity) state.continuity = result;
        if (state.phase === "opening") state.phase = "ready";
        render();
      });
    } catch (error) {
      finish();
      throw error;
    }
  });
}
