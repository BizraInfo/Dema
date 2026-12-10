// DEMA always-on presence: pure logic (no I/O). Zero authority: this module never executes,
// admits, grants or measures anything. It only turns read-only probe results into a phase,
// a "woke up" journal entry, and the resume line shown when Mumo opens `dema`.
//
// Probe input (all from read-only checks done by the I/O shell):
//   { at, dataMounted: true|false|null, bridge: { ready, root, events, human0 } | null,
//     llama: { ok, model } | null, closure: { closed, rwExpiresAt } | null }
// Unreachable or unreadable sources are null and become "unknown", never a guessed state.

export const PRESENCE_PHASES = Object.freeze(["waiting", "awake"]);

const U = "unknown";

// Phase: "awake" only when /data is mounted, the bridge says ready and llama answers.
// Anything else is "waiting", with the exact reasons listed.
export function presencePhase(p = {}) {
  const waitingFor = [];
  if (p.dataMounted !== true) waitingFor.push(p.dataMounted === false ? "/data not mounted" : "/data mount state unknown");
  if (!p.bridge || p.bridge.ready !== true) waitingFor.push(p.bridge ? "Genesis bridge not ready" : "Genesis bridge unreachable");
  if (!p.llama || p.llama.ok !== true) waitingFor.push(p.llama ? "local model not healthy" : "local model unreachable");
  return { phase: waitingFor.length ? "waiting" : "awake", waitingFor };
}

// HUMAN-0 is trusted only from a ready bridge over a mounted /data with a non-empty journal.
function human0State(p) {
  if (p.dataMounted !== true || !p.bridge || p.bridge.ready !== true) return U;
  if (!(Number(p.bridge.events) > 0)) return U;
  if (p.bridge.human0 === true) return "admitted";
  if (p.bridge.human0 === false) return "not admitted";
  return U;
}

export function stateSnapshot(p = {}) {
  const trustData = p.dataMounted === true;
  return {
    data_mounted: p.dataMounted === true ? true : p.dataMounted === false ? false : U,
    bridge: !p.bridge ? U : p.bridge.ready === true ? "ready" : "not ready",
    urp_root: trustData && p.bridge?.ready === true && p.bridge.root ? p.bridge.root : U,
    urp_events: trustData && p.bridge?.ready === true && Number.isFinite(Number(p.bridge.events)) ? Number(p.bridge.events) : U,
    human0: human0State(p),
    model: p.llama?.ok === true ? (p.llama.model || "healthy, name unknown") : U,
    node0_closed: trustData && p.closure && typeof p.closure.closed === "boolean" ? p.closure.closed : U,
    remote_write_expires_at: trustData && p.closure?.rwExpiresAt ? p.closure.rwExpiresAt : U,
  };
}

// The journal entry written once, when the phase first turns "awake" (or when the wait times out).
export function wokeEntry(p = {}, { bootAt = null, timedOut = false } = {}) {
  const { phase, waitingFor } = presencePhase(p);
  return {
    kind: "presence_woke",
    at: Number.isFinite(p.at) ? new Date(p.at).toISOString() : "unknown",
    boot_at: bootAt ? new Date(bootAt).toISOString() : U,
    phase: timedOut && phase !== "awake" ? "woke_degraded" : phase,
    waiting_for: waitingFor,
    snapshot: stateSnapshot(p),
    authority: "none (read-only presence; no GO is executed)",
  };
}

const LABEL = {
  data_mounted: "/data mounted", bridge: "Genesis bridge", urp_root: "URP root", urp_events: "URP events",
  human0: "HUMAN-0", model: "model", node0_closed: "Node0 closed", remote_write_expires_at: "remote-write proof expires",
};

export function snapshotDiff(before = {}, after = {}) {
  const out = [];
  for (const k of Object.keys(LABEL)) {
    const a = before[k], b = after[k];
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ key: k, label: LABEL[k], from: a === undefined ? U : a, to: b === undefined ? U : b });
  }
  return out;
}

// Resume line for `dema`: "I'm awake since HH:MM. Since then: …" (or "nothing changed").
export function resumeLine(woke, current, { fmt = (iso) => iso } = {}) {
  if (!woke || woke.kind !== "presence_woke") return { text: "I was not running in the background; starting fresh.", changes: [] };
  const changes = snapshotDiff(woke.snapshot, current);
  const since = fmt(woke.at);
  const head = woke.phase === "awake" ? `I'm awake since ${since}.` : `I've been up since ${since}, but still waiting for: ${woke.waiting_for.join(", ")}.`;
  const tail = changes.length ? ` Since then: ${changes.map(c => `${c.label} ${String(c.from)} → ${String(c.to)}`).join("; ")}.` : " Nothing has changed since.";
  return { text: head + tail, changes };
}

// Greeting is opt-in (off by default, for quiet nights) and only spoken when audio is available.
export function shouldSpeak({ enabled = false, audioAvailable = false, quietHours = [23, 7], hour = null } = {}) {
  if (!enabled || !audioAvailable) return false;
  if (hour == null) return false;
  const [from, to] = quietHours;
  const quiet = from > to ? hour >= from || hour < to : hour >= from && hour < to;
  return !quiet;
}
