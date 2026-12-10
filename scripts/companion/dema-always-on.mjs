#!/usr/bin/env node
// DEMA presence daemon (I/O shell). Read-only, zero authority. Started at boot by the user unit
// dema-always-on.service (installed only after GO DEMA-ALWAYS-ON-1A <qualified sha>).
// 1) wait for /data (mount table), Genesis bridge /readyz and llama /health — never boot banners;
// 2) append one `presence_woke` entry with a measured snapshot (unknown where unreachable);
// 3) optionally speak a short greeting (off by default; quiet hours respected);
// 4) stay alive and refresh ~/.dema/companion/presence.json every minute so `dema` can say
//    "I'm awake since HH:MM, here is what changed".
import { readFileSync, appendFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { presencePhase, stateSnapshot, wokeEntry, shouldSpeak } from "../../packages/core/src/dema-always-on.js";
import { spawn } from "node:child_process";
import { dataMounted, readClosure, voiceAvailable, VOICE_PYTHON, VOICE_SERVER } from "../../apps/cli/src/companion-gather.js";

const env = process.env;
const HOME_DIR = env.DEMA_COMPANION_HOME || join(homedir(), ".dema", "companion");
const GENESIS = env.DEMA_GENESIS_URL || "http://127.0.0.1:4301";
const LLAMA = env.DEMA_LLM_URL || "http://127.0.0.1:8080";
const WAIT_S = Number(env.DEMA_PRESENCE_WAIT_SECONDS || 900);
const TICK_MS = Number(env.DEMA_PRESENCE_TICK_MS || 5000);
const ONCE = process.argv.includes("--once");

async function getJson(url, ms = 2500) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
    if (!r.ok) return { ok: false, status: r.status };
    return { ok: true, body: await r.json().catch(() => ({})) };
  } catch { return null; }
}

export async function probe() {
  const mounted = dataMounted();
  const ready = await getJson(`${GENESIS}/readyz`);
  const realm = ready?.ok ? await getJson(`${GENESIS}/api/realm`) : null;
  const health = await getJson(`${LLAMA}/health`);
  let closure = null;
  if (mounted === true) {
    const c = readClosure?.();
    if (c && typeof c === "object") closure = { closed: typeof c.closed === "boolean" ? c.closed : null, rwExpiresAt: c.remote_write?.expires_at_utc ?? null };
  }
  const h = realm?.ok ? realm.body?.human : undefined;
  return {
    at: Date.now(),
    dataMounted: mounted,
    bridge: ready == null ? null : {
      ready: ready.ok && ready.body?.ready === true,
      root: realm?.body?.urp?.state_root ?? ready.body?.state_root ?? null,
      events: realm?.body?.urp?.events_applied ?? ready.body?.events_applied ?? null,
      human0: realm?.ok ? (h?.human_id === "HUMAN-0" ? true : h === null ? false : null) : null,
    },
    llama: health == null ? null : { ok: health.ok === true, model: env.DEMA_LLM_MODEL || "gemma4-12b" },
    closure,
  };
}

function bootTime() {
  try { const up = Number(readFileSync("/proc/uptime", "utf8").split(" ")[0]); return Date.now() - up * 1000; } catch { return null; }
}

function writePresence(obj) {
  mkdirSync(HOME_DIR, { recursive: true });
  const p = join(HOME_DIR, "presence.json");
  writeFileSync(p + ".tmp", JSON.stringify(obj, null, 1)); renameSync(p + ".tmp", p);
}

async function main() {
  mkdirSync(HOME_DIR, { recursive: true });
  const started = Date.now();
  let p = await probe();
  while (!ONCE && presencePhase(p).phase !== "awake" && Date.now() - started < WAIT_S * 1000) {
    writePresence({ phase: "waiting", since: new Date(started).toISOString(), waiting_for: presencePhase(p).waitingFor, snapshot: stateSnapshot(p) });
    await new Promise(r => setTimeout(r, TICK_MS));
    p = await probe();
  }
  const timedOut = presencePhase(p).phase !== "awake";
  const woke = wokeEntry(p, { bootAt: bootTime(), timedOut });
  appendFileSync(join(HOME_DIR, "journal.jsonl"), JSON.stringify(woke) + "\n");
  writePresence({ ...woke, current: woke.snapshot, refreshed_at: woke.at });
  process.stdout.write(`presence: ${woke.phase}${woke.waiting_for.length ? " (waiting for " + woke.waiting_for.join(", ") + ")" : ""}\n`);
  const hour = new Date().getHours();
  if (shouldSpeak({ enabled: env.DEMA_PRESENCE_SPEAK === "1", audioAvailable: voiceAvailable() && Boolean(env.XDG_RUNTIME_DIR), hour })) {
    // Same local voice server as the companion (stdin/stdout JSON); one line, then it exits.
    const text = woke.phase === "awake" ? "Good to see you, Mumo. Node0 is up." : "Node0 is starting; some parts are still waiting.";
    await new Promise(done => {
      const v = spawn(VOICE_PYTHON, [VOICE_SERVER], { stdio: ["pipe", "pipe", "ignore"] });
      const t = setTimeout(() => { v.kill(); done(); }, 30000);
      v.stdout.once("data", () => { clearTimeout(t); v.kill(); done(); });
      v.on("error", () => { clearTimeout(t); done(); });
      v.stdin.write(JSON.stringify({ op: "speak", text, play: true }) + "\n");
    });
  }
  if (ONCE) return;
  for (;;) {
    await new Promise(r => setTimeout(r, 60000));
    const cur = await probe();
    writePresence({ ...woke, current: stateSnapshot(cur), refreshed_at: new Date(cur.at).toISOString() });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { process.stderr.write(`presence: ${e.message}\n`); process.exit(1); });
