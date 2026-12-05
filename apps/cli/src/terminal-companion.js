// DEMA-COMPANION-RETURN-1A — the `dema` return experience.
// Opens like returning to your own character: greeting, memory, plain status,
// ONE next step. Then you just talk; answers come from the local model, grounded
// in Node0's own facts, honest about what is unknown. Optional local voice.
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import {
  buildCompanionBrief, companionSystemPrompt, deterministicAnswer, MISSION_LEASE_DRAFT, formatGst,
} from "../../../packages/core/src/dema-companion-brief.js";
import {
  gatherCompanionObservations, streamLocalAnswer, recordAsked, voiceAvailable, VOICE_PYTHON, VOICE_SERVER,
  readActionLog, recordRouted, readHuman0, readClosure,
  recordAnswered, readJournalEntries, readMemory, appendMemory, readPresence,
} from "./companion-gather.js";
import { buildAnswerMessages } from "./companion-prompt.js";
import { loadPack } from "./companion-pack.js";
import { citedIds } from "../../../packages/core/src/dema-grounding.js";
import { proposeReflection, memoryDiff, parseApproval } from "../../../packages/core/src/dema-reflect.js";
import { minimapCells, minimapLine, questLog, snapshotFromObs, objectivesFromBrief } from "../../../packages/core/src/dema-world.js";
import { resumeLine } from "../../../packages/core/src/dema-always-on.js";
import { routeInput, claimFilter, actionFooter, authorityState } from "../../../packages/core/src/dema-companion-truth-gate.js";

const NO_COLOR = Boolean(process.env.NO_COLOR) || process.env.TERM === "dumb";
const hex = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).join(";");
const C = { ink: "F3EEE2", quiet: "8FA3AB", line: "4E626A", jade: "87E6BE", gold: "F1CA81", rose: "FFB4A8", sky: "9CC9FF" };
const paint = (h, s, bold = false) => NO_COLOR ? String(s) : `\x1b[${bold ? "1;" : ""}38;2;${hex(h)}m${s}\x1b[0m`;
const dim = s => paint(C.quiet, s);
const visible = s => String(s).replace(/\x1b\[[0-9;]*m/g, "");
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function wrap(text, width, indent = "") {
  const out = [];
  for (const para of String(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      if (visible(line).length + word.length + 1 > width - indent.length && line) { out.push(indent + line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    out.push(indent + line);
  }
  return out.join("\n");
}

function box(title, lines, width, color) {
  const inner = Math.min(width - 4, Math.max(visible(title).length + 4, ...lines.map(l => visible(l).length + 2)));
  lines = lines.map(l => visible(l).length + 2 > inner ? visible(l).slice(0, inner - 3) + "…" : l);
  const top = paint(color, "╭─ ") + paint(color, title, true) + paint(color, " " + "─".repeat(Math.max(0, inner - visible(title).length - 3)) + "╮");
  const body = lines.map(l => paint(color, "│ ") + l + " ".repeat(Math.max(0, inner - visible(l).length - 1)) + paint(color, "│"));
  return ["  " + top, ...body.map(b => "  " + b), "  " + paint(color, "╰" + "─".repeat(inner) + "╯")].join("\n");
}

const LEVEL_COLOR = { ok: C.jade, watch: C.gold, alert: C.rose, unknown: C.quiet };
export function renderMinimap(obs, { nowMs = Date.now() } = {}) {
  return minimapLine(minimapCells(snapshotFromObs(obs), { nowMs }), { color: (lvl, t) => paint(LEVEL_COLOR[lvl] ?? C.ink, t) });
}

export function renderQuests(brief, obs, width = 96) {
  const q = questLog(objectivesFromBrief(brief, obs));
  const mark = { done: paint(C.jade, "✓"), blocked: paint(C.gold, "◐"), open: paint(C.sky, "○"), unknown: paint(C.quiet, "?") };
  return ["", "  " + paint(C.ink, "Quest log", true) + dim(`  ·  ${q.summary}`),
    ...q.tracked.map(o => wrap(`${mark[o.status]} ${o.title}${o.status === "done" && o.evidence ? dim("  receipt: " + o.evidence) : ""}${o.status === "blocked" ? dim("  waiting on " + o.owner + (o.blockedBy ? ": " + o.blockedBy : "")) : ""}`, width, "    ").replace(/^ {4}/, "  ")),
    q.next ? "  " + paint(C.gold, "Next: ", true) + paint(C.ink, q.next.text) : "  " + dim("No tracked objective is open.")].join("\n");
}

export function renderHome(brief, obs, { width = 88 } = {}) {
  const w = Math.max(60, Math.min(width, 110));
  const out = [];
  const sha = obs?.build?.short ?? obs?.launcher?.installedShort ?? "unknown";
  const preview = obs?.build && obs?.launcher?.installedShort !== obs.build.short ? `preview ${sha}` : `installed ${sha}`;
  const left = `${paint(C.jade, "◉", true)} ${paint(C.ink, "DEMA", true)}  ${dim("·  Node0  ·  " + formatGst(Date.parse(brief.generated_at)))}`;
  out.push("", "  " + left + " ".repeat(Math.max(2, w - visible(left).length - preview.length - 4)) + dim(preview), "");
  out.push("  " + renderMinimap(obs), "");
  out.push("  " + paint(C.ink, brief.greeting, true));
  if (obs?.presence) out.push(wrap(dim(resumeLine(obs.presence, obs.presence.current ?? {}, { fmt: iso => formatGst(Date.parse(iso), { withDay: false }) }).text), w, "  "));
  out.push("  " + paint(C.jade, brief.persona));
  if (brief.continuity) out.push(wrap(dim(brief.continuity.line + ` · ${brief.continuity.gap} ago`), w, "  "));
  out.push("", "  " + paint(C.line, "── ") + paint(C.ink, "Where things stand", true) + " " + paint(C.line, "─".repeat(Math.max(4, w - 26))));
  const toneColor = { ok: C.jade, watch: C.gold, alert: C.rose };
  brief.situation.forEach((s, i) => out.push(wrap(s, w - 2, "    ").replace(/^ {4}/, "  " + paint(toneColor[brief.situation_tones?.[i]] ?? C.jade, "● "))));
  for (const u of brief.unknowns) out.push(wrap(`${u.what}: I don't know yet. ${u.how}`, w - 2, "    ").replace(/^ {4}/, "  " + paint(C.gold, "◌ ")));
  out.push("");
  const n = brief.next_step;
  const nb = [paint(C.ink, n.title, true), ...wrap(n.why, w - 10).split("\n").map(dim)];
  if (n.go) nb.push(`${dim("Unlock:")} ${paint(C.gold, n.go, true)}${n.needs ? dim("  (" + n.needs + ")") : ""}`);
  out.push(box("Your one next step", nb, w, C.gold));
  if (brief.more_decisions.length) out.push("  " + dim(`+ ${brief.more_decisions.length} more decision${brief.more_decisions.length > 1 ? "s" : ""} waiting · type `) + paint(C.ink, "decisions"));
  out.push("  " + dim(questLog(objectivesFromBrief(brief, obs)).summary + " · type ") + paint(C.ink, "/quests"));
  out.push("", "  " + dim("Just talk to me — English or عربي.  ") + paint(C.sky, "/why") + dim(" evidence · ") + paint(C.sky, "/voice") + dim(" · ") + paint(C.sky, "/listen") + dim(" · ") + paint(C.sky, "/lease") + dim(" · ") + paint(C.sky, "/quit"));
  return out.join("\n");
}

// Break a long path at "/" so it stays inside the terminal width (paths have no spaces to wrap on).
function wrapPath(path, width, indent) {
  const room = Math.max(20, width - indent.length), out = [];
  let line = "";
  for (const part of String(path).split(/(?<=\/)/)) {
    if (line && line.length + part.length > room) { out.push(line); line = ""; }
    line += part;
  }
  if (line) out.push(line);
  return out.map(l => indent + dim(l)).join("\n");
}

export function renderWhy(brief, width = 96, { pack = null, last = null } = {}) {
  const tagColor = { V: C.jade, D: C.sky, U: C.gold };
  const lines = ["", "  " + paint(C.ink, "Evidence behind this screen", true), wrap(dim("V verified live · D from a receipt/record · U unknown"), width, "  ")];
  brief.facts.forEach((f, i) => {
    const head = `  ${paint(tagColor[f.tag] ?? C.ink, f.tag, true)} ${paint(C.ink, `F${i + 1}`)} `;
    const body = wrap(f.text, width, "       ").replace(/^ {7}/, "");
    lines.push(head + body + "\n" + wrapPath(f.source ?? "—", width, "       "));
  });
  brief.unknowns.forEach(u => lines.push(wrap(`${paint(C.gold, "U", true)} ${u.what} — ${dim(u.how)}`, width, "  ")));
  if (pack) {
    lines.push("", "  " + paint(C.ink, "Grounding pack", true) + " " + (pack.ok ? dim(`${pack.version} · ${pack.files.length} files · sha256 checked against MANIFEST.json`) : paint(C.rose, `not used: ${pack.reason}`)));
    for (const f of pack.files) lines.push(wrapPath(`${f.section}: ${f.path} sha256 ${String(f.sha256).slice(0, 16)}…`, width, "     "));
    if (last?.cited?.length) {
      lines.push("  " + paint(C.ink, "Cited in my last answer", true));
      for (const id of last.cited) {
        const f = pack.facts.find(x => x.id === id);
        lines.push(f ? wrap(`${paint(C.sky, "G", true)} ${f.text}`, width, "     ").replace(/^ {5}/, "  ") + "\n" + wrapPath(f.source, width, "     ")
          : wrap(`${paint(C.rose, "?", true)} [G:${id}] is not in the pack — treat that sentence as unsupported.`, width, "  "));
      }
    } else if (last) lines.push("  " + dim("My last answer cited no pack facts."));
  }
  return lines.join("\n");
}

export function renderDecisions(brief, width = 96) {
  const all = [brief.next_step, ...brief.more_decisions].filter(d => d?.go);
  if (!all.length) return "\n  " + paint(C.jade, "Nothing is waiting on you.");
  return ["", "  " + paint(C.ink, "Waiting on you (only you can unlock these)", true),
    ...all.map((d, i) => `  ${paint(C.gold, String(i + 1), true)}  ${paint(C.ink, d.title)}\n${wrap(dim(d.why), width, "     ")}\n${wrap(`${dim("Unlock:")} ${paint(C.gold, d.go)}`, width, "     ")}${d.needs ? "\n" + wrap(dim("· " + d.needs), width, "     ") : ""}`)].join("\n");
}

export function renderLease(width = 100) {
  const L = MISSION_LEASE_DRAFT;
  return box(`Mission lease · ${L.state}`, [
    `${dim("Mission")}   ${paint(C.ink, L.mission)}`,
    `${dim("Replaces")}  ${L.replaces}`,
    paint(C.jade, "Allows"), ...L.allows.map(a => "  • " + a),
    paint(C.rose, "Never"), ...L.never.map(a => "  • " + a),
    `${dim("Duration")}  ${L.duration}`,
    `${dim("Activate")}  ${paint(C.gold, L.activate_with, true)} ${dim("— typed by you, as its own message")}`,
  ], width, C.sky);
}

const LRI = "\u2066", RLI = "\u2067", PDI = "\u2069";
const AR = /[\u0600-\u06FF]/g;
export const isArabicLine = s => (String(s).match(AR) ?? []).length > visible(s).replace(/\s/g, "").length * 0.3;
// Raw grounding tags stay out of the chat body; /why keeps the evidence.
export const stripTags = s => String(s).replace(/\s*\[\s*G:[\w.-]+(?:\s*[,;]\s*(?:G:)?[\w.-]+)*\s*\]/gi, "").replace(/\s*\[(?:F\d+|D:[\w-]+|G:[\w.-]+|C|U)\]/g, "").replace(/\s+([.,،:؛])/g, "$1");
// Arabic lines: LTR runs (Latin, digits, times, GO phrases) are isolated with LRI…PDI,
// each visual line is an RTL isolate, right-aligned to the answer column.
export function formatAnswerLine(line, width) {
  const text = stripTags(line).trim();
  if (!text) return [""];
  if (!isArabicLine(text)) return wrap(text, width).split("\n");
  const iso = t => t.replace(/["'`(]?[A-Za-z0-9][A-Za-z0-9 :._\-/"'`()+]*[A-Za-z0-9)"'`]|[A-Za-z0-9]/g, m => LRI + m + PDI);
  return wrap(text.replace(/^Next:\s*/, "الخطوة الجاية: "), width).split("\n").map(l => " ".repeat(Math.max(0, width - [...l].length)) + RLI + iso(l) + PDI);
}

const speakable = s => s.replace(/\[(?:F\d+|D:[\w-]+|C|U)\]/g, "").replace(/[`*_#>]/g, "").replace(/\s+/g, " ").trim();

class Voice {
  constructor() { this.proc = null; this.queue = []; this.buf = ""; }
  start() {
    if (this.proc) return true;
    if (!voiceAvailable()) return false;
    this.proc = spawn(VOICE_PYTHON, [VOICE_SERVER], { stdio: ["pipe", "pipe", "ignore"] });
    this.proc.stdout.on("data", d => {
      this.buf += d; let nl;
      while ((nl = this.buf.indexOf("\n")) >= 0) { const line = this.buf.slice(0, nl); this.buf = this.buf.slice(nl + 1); this.queue.shift()?.(JSON.parse(line)); }
    });
    this.proc.on("exit", () => { this.proc = null; this.queue.splice(0).forEach(r => r({ ok: false, error: "voice server exited" })); });
    return true;
  }
  call(req) { if (!this.start()) return Promise.resolve({ ok: false, error: "voice not installed" }); return new Promise(r => { this.queue.push(r); this.proc.stdin.write(JSON.stringify(req) + "\n"); }); }
  stop() { this.proc?.kill(); }
}

// A typed GO never reaches the model. Re-read the owner's records now and show only what they say.
export async function routeAuthority(route, ui) {
  const typedAt = Date.now();
  recordRouted(route);
  let st = { state: "unknown", detail: "no authoritative record is wired for this decision" };
  if (route.decision === "human0") st = authorityState("human0", { human0: await readHuman0() });
  else if (route.decision === "rw") st = authorityState("rw", { closure: readClosure(), now: Date.now(), typedAt });
  const ladder = ["consent_received", "admitted", "executing", "verified", "refused", "unknown"]
    .map(k => (k === st.state ? paint(C.gold, `[${k}]`, true) : dim(k))).join(dim(" · "));
  ui.write("  " + paint(C.gold, "Dema ›", true) + "\n");
  for (const l of [
    `That's an unlock phrase for ${route.effect}. I did not run it, send it or record it as consent.`,
    `Its owner is ${route.owner}.`,
    `What the owner's records say right now: ${st.state} — ${st.detail}.`,
  ]) ui.write(wrap(l, ui.width - 12, "         ") + "\n");
  ui.write("         " + ladder + "\n");
  ui.write(wrap(dim(`authority router · not sent to the model · ${actionFooter(readActionLog())}`), ui.width - 2, "  ") + "\n");
  return { routed: true, state: st.state };
}

async function answer(question, brief, history, ui, voice, voiceOn) {
  recordAsked(question);
  const { messages, grounding } = buildAnswerMessages(question, brief, history);
  const frames = ["◐", "◓", "◑", "◒"]; let f = 0, started = false;
  const spin = ui.tty ? setInterval(() => { if (!started) ui.write(`\r  ${paint(C.jade, frames[f++ % 4])} ${dim("thinking locally on Gemma4-12B…")}`); }, 90) : null;
  const width = ui.width - 12; let pending = ""; const violations = [];
  const states = brief.authority_states ?? {};
  const emit = raw0 => {
    const checked = claimFilter(raw0, { states }); violations.push(...checked.violations);
    const raw = checked.text;
    const isNext = /^\s*(Next:|الخطوة الجاية|التالي)/.test(raw);
    for (const l of formatAnswerLine(raw, width)) ui.write("         " + (isNext ? paint(C.gold, l, true) : paint(C.ink, l)) + "\n");
  };
  const onToken = tok => {
    if (!started) { started = true; if (ui.tty) ui.write("\r\x1b[2K"); ui.write("  " + paint(C.jade, "Dema ›", true) + "\n"); }
    pending += tok; let nl;
    while ((nl = pending.indexOf("\n")) >= 0) { emit(pending.slice(0, nl)); pending = pending.slice(nl + 1); }
  };
  let res;
  try { res = await streamLocalAnswer(messages, onToken); }
  catch (e) {
    res = null;
    if (spin) clearInterval(spin);
    if (ui.tty) ui.write("\r\x1b[2K");
    const text = deterministicAnswer(question, brief);
    ui.write("  " + paint(C.gold, "Dema ›", true) + "\n");
    for (const raw of text.split("\n")) for (const l of formatAnswerLine(raw, ui.width - 12)) ui.write("         " + l + "\n");
    ui.write("  " + dim(`local model unavailable (${String(e.message).slice(0, 60)}) · answered from verified facts only`) + "\n");
    recordAnswered({ q: question, a: text, cited: [], fallback: true });
    return { text, fallback: true, cited: [] };
  }
  if (spin) clearInterval(spin);
  if (pending.trim()) emit(pending);
  const removed = violations.length ? ` · ${violations.length} unbacked claim${violations.length > 1 ? "s" : ""} removed` : "";
  ui.write(wrap(dim(`local · Gemma4-12B · first word ${(res.first_token_ms / 1000).toFixed(2)}s · ${(res.total_ms / 1000).toFixed(1)}s · grounded in ${brief.facts.length} facts + ${grounding.core.length + grounding.retrieved.length} pack facts${removed} · ${actionFooter(readActionLog())}`), ui.width - 2, "  ") + "\n");
  res.text = claimFilter(res.text, { states }).text; res.violations = violations;
  res.cited = citedIds(res.text);
  recordAnswered({ q: question, a: res.text, cited: res.cited, removed: violations.length, model: "gemma4-12b", first_token_ms: res.first_token_ms, total_ms: res.total_ms });
  history.push({ role: "user", content: question }, { role: "assistant", content: res.text });
  if (voiceOn()) {
    const r = await voice.call({ op: "speak", text: speakable(res.text).slice(0, 700), play: true });
    ui.write("  " + dim(r.ok ? `🔊 ${r.engine} · ${r.audio_seconds}s audio in ${(r.synth_ms / 1000).toFixed(2)}s` : `voice: ${r.error}`) + "\n");
  }
  return res;
}

async function opening(ui) {
  if (!ui.tty || process.env.DEMA_REDUCED_MOTION) return;
  const frames = ["·", "∘", "○", "◎", "◉"];
  ui.write("\x1b[?25l");
  for (const fr of frames) { ui.write(`\r  ${paint(C.jade, fr, true)} ${dim("waking up")}`); await sleep(70); }
  ui.write("\r\x1b[2K\x1b[?25h");
}

export async function runCompanion(argv = []) {
  const ui = { tty: Boolean(process.stdout.isTTY), width: process.stdout.columns || 88, write: s => process.stdout.write(s) };
  const onceIdx = argv.indexOf("--once");
  await opening(ui);
  const obs = await gatherCompanionObservations();
  obs.presence = readPresence();
  const brief = buildCompanionBrief(obs, { now: Date.now() });
  const pack = loadPack(); let last = null; let proposals = [];
  if (argv.includes("--json")) { ui.write(JSON.stringify(brief, null, 2) + "\n"); return; }
  if (argv.includes("--why")) { ui.write(renderWhy(brief, ui.width, { pack }) + "\n"); return; }
  if (argv.includes("--quests")) { ui.write(renderQuests(brief, obs, ui.width - 2) + "\n"); return; }
  if (argv.includes("--lease")) { ui.write(renderLease(ui.width) + "\n"); return; }
  ui.write(renderHome(brief, obs, { width: ui.width }) + "\n\n");
  const voice = new Voice(); let voiceOn = argv.includes("--voice");
  const history = [];
  if (onceIdx >= 0) {
    const q = argv.slice(onceIdx + 1).join(" ");
    ui.write("  " + paint(C.sky, "Mumo ›", true) + " " + q + "\n");
    const route = routeInput(q);
    if (route.route === "authority") await routeAuthority(route, ui);
    else last = await answer(q, brief, history, ui, voice, () => voiceOn);
    if (argv.includes("--then-why")) ui.write(renderWhy(brief, ui.width, { pack, last }) + "\n");
    voice.stop(); return;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "  " + paint(C.sky, "›") + " " });
  rl.prompt();
  for await (const raw of rl) {
    const line = raw.trim();
    if (!line) { rl.prompt(); continue; }
    if (/^\/?(quit|exit|bye)$/i.test(line)) break;
    if (/^\/why$/i.test(line)) ui.write(renderWhy(brief, ui.width, { pack, last }) + "\n");
    else if (/^\/quests?$/i.test(line)) ui.write(renderQuests(brief, obs, ui.width - 2) + "\n");
    else if (/^\/map$/i.test(line)) ui.write("  " + renderMinimap(obs) + "\n");
    else if (/^\/reflect$/i.test(line)) {
      proposals = proposeReflection(readJournalEntries(), { existingMemory: readMemory() });
      if (!proposals.length) ui.write("  " + dim("Nothing to propose: no corrections and no repeated unknowns in my journal.") + "\n");
      for (const p of proposals) {
        ui.write("\n  " + paint(C.ink, `Proposal ${p.id}`, true) + dim(` · ${p.kind === "memory" ? "memory (you approve)" : "pack gap (repo diff for review; I never apply it)"}`) + "\n");
        ui.write(wrap(p.text, ui.width - 4, "    ") + "\n");
        if (p.kind === "memory") ui.write(memoryDiff(readMemory(), p).split("\n").map(l => "    " + (l.startsWith("+") ? paint(C.jade, l) : dim(l))).join("\n") + "\n" + "    " + dim("To keep it, type exactly: ") + paint(C.gold, `APPROVE ${p.id}`) + "\n");
      }
    } else if (/^APPROVE [0-9a-f]{8}$/.test(line)) {
      const a = parseApproval(line, proposals);
      if (!a?.ok) ui.write("  " + paint(C.gold, `Not applied: ${a?.reason ?? "unknown proposal"}. Run /reflect first.`) + "\n");
      else if (appendMemory(a.proposal)) { ui.write("  " + paint(C.jade, `Remembered (proposal ${a.proposal.id}).`) + dim(" Only my memory file changed; no authority changed.") + "\n"); proposals = proposals.filter(p => p.id !== a.proposal.id); loadPack({ fresh: true }); }
      else ui.write("  " + paint(C.rose, "I could not write my memory file; nothing changed.") + "\n");
    }
    else if (/^\/?decisions$/i.test(line)) ui.write(renderDecisions(brief, ui.width - 4) + "\n");
    else if (/^\/lease$/i.test(line)) ui.write(renderLease(ui.width) + "\n");
    else if (/^\/home$/i.test(line)) ui.write(renderHome(brief, obs, { width: ui.width }) + "\n");
    else if (/^\/voice(\s+(on|off))?$/i.test(line)) {
      voiceOn = /off$/i.test(line) ? false : (/on$/i.test(line) ? true : !voiceOn);
      if (voiceOn && !voice.start()) { voiceOn = false; ui.write("  " + paint(C.gold, "Voice isn't installed on this machine yet.") + "\n"); }
      else ui.write("  " + dim(`voice ${voiceOn ? "on — I'll speak my answers (local Kokoro / Egyptian Arabic TTS)" : "off"}`) + "\n");
    } else if (/^\/listen(\s+\d+)?$/i.test(line)) {
      const secs = Number(line.split(/\s+/)[1] ?? 6);
      ui.write("  " + paint(C.rose, "● listening") + dim(` for ${secs}s — speak now`) + "\n");
      const r = await voice.call({ op: "listen", seconds: secs });
      if (!r.ok || !r.text) ui.write("  " + paint(C.gold, `I didn't catch that${r.error ? ` (${r.error})` : ""}.`) + "\n");
      else {
        ui.write("  " + paint(C.sky, "Mumo ›", true) + " " + r.text + dim(`  (heard · ${r.lang} · ${(r.stt_ms / 1000).toFixed(2)}s)`) + "\n");
        const heard = routeInput(r.text);
        if (heard.route === "authority") await routeAuthority(heard, ui);
        else last = await answer(r.text, brief, history, ui, voice, () => voiceOn);
      }
    } else if (/^\/help$|^\?$/.test(line)) ui.write(dim("  Just type what you want. /why evidence · /quests · /map · /reflect · decisions · /voice on|off · /listen [secs] · /lease · /home · /quit") + "\n");
    else if (routeInput(line).route === "authority") await routeAuthority(routeInput(line), ui);
    else last = await answer(line, brief, history, ui, voice, () => voiceOn);
    ui.write("\n"); rl.prompt();
  }
  voice.stop(); rl.close();
  ui.write("  " + dim("I'll remember where we left off. ") + paint(C.jade, "◉") + "\n");
}
