// DEMA-COMPANION-RETURN-1A — I/O edge for the companion (read-only, local-only).
// Every read has a short timeout and degrades to "missing" (→ UNKNOWN with guidance),
// never to a fake value. The only writes are the companion's own journal lines.
import { readFileSync, realpathSync, existsSync, mkdirSync, appendFileSync, openSync, readSync, fstatSync, closeSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { human0FromRealm } from "../../../packages/core/src/dema-companion-truth-gate.js";

const HOME = homedir();
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const PATHS = Object.freeze({
  launcher: process.env.DEMA_LAUNCHER_PATH || join(HOME, ".local/bin/dema"),
  closure: process.env.DEMA_CLOSURE_RECEIPT || "/data/bizra/logs/node0-first-return-1-preview/measurement-v3/NODE0_CLOSURE_RECEIPT.json",
  companionHome: process.env.DEMA_COMPANION_HOME || join(process.env.DEMA_HOME || join(HOME, ".dema"), "companion"),
  codexHistory: process.env.DEMA_CODEX_HISTORY || join(HOME, ".codex/history.jsonl"),
  llmBase: process.env.LLAMACPP_URL || "http://127.0.0.1:8080",
  genesisBase: process.env.DEMA_GENESIS_URL || "http://127.0.0.1:4301",
  llmKeyFile: process.env.DEMA_LLAMACPP_KEY_FILE || join(HOME, ".config/bizra/llama/gemma4-12b.api-key"),
});

const quiet = fn => { try { return fn(); } catch { return null; } };
const sh = (cmd, args, timeout = 1500) => quiet(() => execFileSync(cmd, args, { timeout, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));

export function isLoopback(url) {
  return quiet(() => ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)) === true;
}

function tailText(path, bytes = 262_144) {
  return quiet(() => {
    const fd = openSync(path, "r");
    try {
      const size = fstatSync(fd).size, start = Math.max(0, size - bytes), buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      return buf.toString("utf8");
    } finally { closeSync(fd); }
  });
}

export function readBuild() {
  const full = sh("git", ["-C", REPO, "rev-parse", "HEAD"])?.trim();
  if (!full) { // running from an installed release (git archive): the sha is in the release dir name
    const m = REPO.match(/releases\/[^/]*?-([0-9a-f]{8})(?:-|\/|$)/);
    return m ? { short: m[1], full: null, branch: "release" } : null;
  }
  return full ? { short: full.slice(0, 8), full, branch: sh("git", ["-C", REPO, "rev-parse", "--abbrev-ref", "HEAD"])?.trim() || null } : null;
}

export function readLauncher() {
  const real = quiet(() => realpathSync(PATHS.launcher));
  if (!real) return null;
  const m = real.match(/releases\/[^/]*?-([0-9a-f]{8})(?:-|\/)/);
  return { installedShort: m?.[1] ?? null, release: real, source: PATHS.launcher };
}

export function readClosure() {
  const r = quiet(() => JSON.parse(readFileSync(PATHS.closure, "utf8")));
  if (!r) return null;
  return {
    closed: r.NODE0_CLOSED === true, human_decision: r.authority?.human_decision ?? null,
    remote_write_expires_ms: Date.parse(r.remote_write?.expires_at_utc ?? ""),
    endurance: r.endurance ? { verdict: r.endurance.verdict, samples: r.endurance.samples, drift: r.endurance.drift_count } : null,
    installed_commit: r.installed_source?.commit ?? null, source: PATHS.closure,
    remote_write: r.remote_write ? { observed_at_utc: r.remote_write.observed_at_utc ?? null, expires_at_utc: r.remote_write.expires_at_utc ?? null, verdict: r.remote_write.verdict ?? null } : null,
  };
}

export function readJournal() {
  const text = tailText(join(PATHS.companionHome, "journal.jsonl"), 65_536);
  if (!text) return null;
  const rows = text.split("\n").map(l => quiet(() => JSON.parse(l))).filter(r => r && r.kind === "asked");
  const last = rows.at(-1);
  return last ? { last: { at_ms: last.at_ms, text: last.text }, count: rows.length, source: join(PATHS.companionHome, "journal.jsonl") } : null;
}

export function recordAsked(text) {
  return quiet(() => {
    mkdirSync(PATHS.companionHome, { recursive: true, mode: 0o700 });
    appendFileSync(join(PATHS.companionHome, "journal.jsonl"), JSON.stringify({ at_ms: Date.now(), kind: "asked", text: String(text).slice(0, 300) }) + "\n", { mode: 0o600 });
    return true;
  }) === true;
}

export function readCodexLast() {
  const text = tailText(PATHS.codexHistory);
  if (!text) return null;
  const rows = text.split("\n").map(l => quiet(() => JSON.parse(l))).filter(r => r && typeof r.text === "string");
  for (let i = rows.length - 1; i >= 0; i--) {
    const t = rows[i].text.trim();
    if (t.length >= 30 && t.length <= 600 && !/^(GO\b|\/)/.test(t)) return { at_ms: rows[i].ts * 1000, text: t, source: PATHS.codexHistory };
  }
  return null;
}

export function readGpu() {
  const out = sh("nvidia-smi", ["--query-gpu=name,temperature.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"]);
  if (!out) return { ok: false };
  const [name, temp, used, total] = out.trim().split("\n")[0].split(",").map(s => s.trim());
  return { ok: true, name, temp: Number(temp), usedMiB: Number(used), totalMiB: Number(total) };
}

// HUMAN-0 from the bridge's live realm (read-only GET on an allowed route). The boot banner in
// journalctl is NOT authoritative: on 2026-12-05 the bridge started at 23:13:09, before /data was
// mounted (23:14:30), and its banner said NOT ADMITTED while the journal held HUMAN-0 at seq 1.
export async function readHuman0() {
  const source = `GET ${PATHS.genesisBase}/api/realm`;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 1500);
    const r = await globalThis.fetch(`${PATHS.genesisBase}/api/realm`, { signal: ctl.signal, redirect: "error" });
    clearTimeout(t);
    return human0FromRealm(r.ok ? await r.json() : null, source, { dataMounted: dataMounted() });
  } catch { return human0FromRealm(null, source); }
}

// /data holds the Genesis journal; if it is not a mount point yet, its state is unknown.
export function dataMounted() {
  const mounts = quiet(() => readFileSync("/proc/self/mounts", "utf8"));
  if (mounts == null) return null;
  return mounts.split("\n").some(l => l.split(" ")[1] === "/data");
}

// Companion actions are logged as kind "action" in the journal. The companion has no action path,
// so this is expected to be empty; null means the log could not be read.
export function readActionLog() {
  const file = join(PATHS.companionHome, "journal.jsonl");
  if (!existsSync(file)) return [];
  const text = quiet(() => readFileSync(file, "utf8"));
  if (text == null) return null;
  return text.split("\n").map(l => quiet(() => JSON.parse(l))).filter(r => r && r.kind === "action");
}

// Every answer is journalled too (fixes the "replies not recorded" gap of 40118c89).
export function recordAnswered(entry) {
  return quiet(() => {
    mkdirSync(PATHS.companionHome, { recursive: true, mode: 0o700 });
    const row = { at_ms: Date.now(), kind: "answered", q: String(entry.q ?? "").slice(0, 300), a: String(entry.a ?? "").slice(0, 4000),
      cited: entry.cited ?? [], removed_claims: entry.removed ?? 0, model: entry.model ?? null, first_token_ms: entry.first_token_ms ?? null,
      total_ms: entry.total_ms ?? null, fallback: entry.fallback === true };
    appendFileSync(join(PATHS.companionHome, "journal.jsonl"), JSON.stringify(row) + "\n", { mode: 0o600 });
    return true;
  }) === true;
}

// All journal rows, normalized for /reflect: {kind, q, a, cited, at}.
export function readJournalEntries() {
  const text = tailText(join(PATHS.companionHome, "journal.jsonl"), 1_048_576);
  if (!text) return [];
  return text.split("\n").map(l => quiet(() => JSON.parse(l))).filter(Boolean).map(r => ({
    kind: r.kind, q: r.q ?? r.text ?? "", a: r.a ?? "", cited: r.cited ?? [], at: Number.isFinite(r.at_ms) ? new Date(r.at_ms).toISOString() : (r.at ?? null),
  }));
}

export const MEMORY_FILE = () => join(PATHS.companionHome, "memory.md");
export function readMemory() { return quiet(() => readFileSync(MEMORY_FILE(), "utf8")) ?? ""; }
// Called only after Mumo typed the exact `APPROVE <id>`; appends one line and journals it.
export function appendMemory(proposal) {
  return quiet(() => {
    mkdirSync(PATHS.companionHome, { recursive: true, mode: 0o700 });
    appendFileSync(MEMORY_FILE(), `- ${proposal.text} (proposal ${proposal.id})\n`, { mode: 0o600 });
    appendFileSync(join(PATHS.companionHome, "journal.jsonl"), JSON.stringify({ at_ms: Date.now(), kind: "memory_approved", id: proposal.id, typed: `APPROVE ${proposal.id}` }) + "\n", { mode: 0o600 });
    return true;
  }) === true;
}

// Written by the (not yet installed) presence daemon; absent means "not running in the background".
export function readPresence() {
  return quiet(() => JSON.parse(readFileSync(join(PATHS.companionHome, "presence.json"), "utf8")));
}

export function recordRouted(route) {
  return quiet(() => {
    mkdirSync(PATHS.companionHome, { recursive: true, mode: 0o700 });
    appendFileSync(join(PATHS.companionHome, "journal.jsonl"), JSON.stringify({ at_ms: Date.now(), kind: "go_routed_not_executed", decision: route.decision, owner: route.owner }) + "\n", { mode: 0o600 });
    return true;
  }) === true;
}

export function readRedirect(launcher) {
  const base = launcher?.release ? launcher.release.replace(/\/(bin\/dema|apps\/cli\/.*)$/, "") : null;
  const candidates = base ? [join(base, "Dema/packages/node-adapter/src/gateway-http-adapter.js"), join(base, "packages/node-adapter/src/gateway-http-adapter.js")] : [];
  for (const p of candidates) {
    const src = quiet(() => readFileSync(p, "utf8"));
    if (src) return { open: /fetch\(url,\s*\{\s*signal\s*\}\)/.test(src) && !/redirect:\s*["'](manual|error)["']/.test(src), source: p };
  }
  return null;
}

export async function probeLlm() {
  if (!isLoopback(PATHS.llmBase)) return { ok: false, reason: "non_loopback_refused" };
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 900);
  try {
    const r = await globalThis.fetch(`${PATHS.llmBase}/health`, { signal: ctl.signal, redirect: "error" });
    return { ok: r.ok, model: "Gemma4-12B (llama.cpp, GPU)", source: `${PATHS.llmBase}/health` };
  } catch { return { ok: false }; } finally { clearTimeout(t); }
}

function llmKey() {
  if (process.env.LLAMACPP_KEY) return process.env.LLAMACPP_KEY;
  return quiet(() => readFileSync(PATHS.llmKeyFile, "utf8").trim()) || null;
}

// Streams tokens from the local model. Loopback only; redirects refused; key never echoed.
export async function streamLocalAnswer(messages, onToken, { maxTokens = 600, timeoutMs = 90_000 } = {}) {
  if (!isLoopback(PATHS.llmBase)) throw new Error("non_loopback_refused");
  const key = llmKey();
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = performance.now(); let first = null, text = "", usage = null;
  try {
    const res = await globalThis.fetch(`${PATHS.llmBase}/v1/chat/completions`, {
      method: "POST", signal: ctl.signal, redirect: "error",
      headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model: "gemma4-12b", messages, stream: true, max_tokens: maxTokens, temperature: 0.4,
        chat_template_kwargs: { enable_thinking: false }, stream_options: { include_usage: true } }),
    });
    if (!res.ok) throw new Error(`local model HTTP ${res.status}`);
    const dec = new TextDecoder(); let buf = "";
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim(); if (data === "[DONE]") continue;
        const j = quiet(() => JSON.parse(data)); if (!j) continue;
        if (j.usage) usage = j.usage;
        const tok = j.choices?.[0]?.delta?.content;
        if (tok) { if (first === null) first = performance.now() - t0; text += tok; onToken(tok); }
      }
    }
    return { text, first_token_ms: first === null ? null : Math.round(first), total_ms: Math.round(performance.now() - t0), usage };
  } finally { clearTimeout(t); }
}

export async function gatherCompanionObservations() {
  const launcher = readLauncher();
  const [llm, human0] = await Promise.all([probeLlm(), readHuman0()]);
  return {
    build: readBuild(), launcher, closure: readClosure(), journal: readJournal(), codexLast: readCodexLast(),
    llm, gpu: readGpu(), human0, redirect: readRedirect(launcher), dataMounted: dataMounted(),
  };
}

export const VOICE_SERVER = join(REPO, "scripts/voice/dema-voice-server.py");
export const VOICE_PYTHON = process.env.DEMA_VOICE_PYTHON || join(HOME, ".local/share/dema-voice/venv-core/bin/python");
export const voiceAvailable = () => existsSync(VOICE_PYTHON) && existsSync(VOICE_SERVER);
