// Two MMO-derived UX patterns, implemented honestly (pure, no I/O). See docs/design/DEMA_MMO_WISDOM_1A.md.
//  - Minimap: Node0 at a glance; every dot comes from a record or a live probe, unknown stays unknown.
//  - Quest log: tracked objectives with their real status and exactly ONE next step (no XP, no fake progress).

export const LEVELS = Object.freeze({ ok: "ok", watch: "watch", alert: "alert", unknown: "unknown" });

// snapshot: stateSnapshot() from dema-presence.js; nowMs for proof freshness.
export function minimapCells(s = {}, { nowMs = null } = {}) {
  const cell = (key, label, level, note) => ({ key, label, level, note });
  const rwExp = s.remote_write_expires_at && s.remote_write_expires_at !== "unknown" ? Date.parse(s.remote_write_expires_at) : NaN;
  const rwLeft = Number.isFinite(rwExp) && Number.isFinite(nowMs) ? rwExp - nowMs : NaN;
  return [
    cell("data", "/data", s.data_mounted === true ? "ok" : s.data_mounted === false ? "alert" : "unknown", s.data_mounted === false ? "not mounted" : ""),
    cell("kernel", "kernel", s.bridge === "ready" ? "ok" : s.bridge === "not ready" ? "watch" : "unknown", s.urp_events !== undefined && s.urp_events !== "unknown" ? `${s.urp_events} events` : ""),
    cell("brain", "brain", s.model && s.model !== "unknown" ? "ok" : "unknown", ""),
    cell("human0", "HUMAN-0", s.human0 === "admitted" ? "ok" : s.human0 === "not admitted" ? "watch" : "unknown", ""),
    cell("seal", "seal", s.node0_closed === true ? "ok" : s.node0_closed === false ? "watch" : "unknown", ""),
    cell("rw", "rw-proof", !Number.isFinite(rwLeft) ? "unknown" : rwLeft <= 0 ? "alert" : rwLeft < 3 * 3600e3 ? "watch" : "ok",
      !Number.isFinite(rwLeft) ? "" : rwLeft <= 0 ? "expired" : `${Math.floor(rwLeft / 3600e3)}h${String(Math.floor((rwLeft % 3600e3) / 60e3)).padStart(2, "0")} left`),
  ];
}

const GLYPH = { ok: "●", watch: "◐", alert: "▲", unknown: "?" };
export function minimapLine(cells, { color = (lvl, t) => t } = {}) {
  return cells.map(c => color(c.level, `${GLYPH[c.level]} ${c.label}${c.note ? ` (${c.note})` : ""}`)).join("  ");
}

// objectives: [{ id, title, status: "done"|"blocked"|"open"|"unknown", evidence, owner, blockedBy? }]
// Exactly one next step: the first open objective with no blocker; otherwise the first blocked one,
// explained with the owner who can unblock it. Never invents progress or percentages.
export function questLog(objectives = []) {
  const tracked = objectives.map(o => ({ ...o, status: ["done", "blocked", "open", "unknown"].includes(o.status) ? o.status : "unknown" }));
  const nextOpen = tracked.find(o => o.status === "open" && !o.blockedBy);
  const nextBlocked = tracked.find(o => o.status === "blocked");
  const nextUnknown = tracked.find(o => o.status === "unknown");
  const next = nextOpen
    ? { id: nextOpen.id, text: nextOpen.title, why: "first open objective with nothing blocking it" }
    : nextBlocked
      ? { id: nextBlocked.id, text: `${nextBlocked.title} is waiting on ${nextBlocked.owner ?? "its owner"}${nextBlocked.blockedBy ? `: ${nextBlocked.blockedBy}` : ""}`, why: "everything open is blocked" }
      : nextUnknown
        ? { id: nextUnknown.id, text: `Find out the state of: ${nextUnknown.title}`, why: "its state is unknown" }
        : null;
  const done = tracked.filter(o => o.status === "done").length;
  return { tracked, next, summary: `${done} of ${tracked.length} tracked objectives have a receipt` };
}

// Minimap input from the companion's own observations (no extra probes, no boot banners).
export function snapshotFromObs(obs = {}) {
  const h = obs.human0;
  const realmSeen = h && h.state && h.state !== "unknown";
  return {
    data_mounted: obs.dataMounted === true ? true : obs.dataMounted === false ? false : "unknown",
    bridge: realmSeen ? "ready" : "unknown",
    urp_events: realmSeen && Number.isFinite(Number(h.events)) ? Number(h.events) : "unknown",
    human0: h?.admitted === true ? "admitted" : h?.admitted === false ? "not admitted" : "unknown",
    model: obs.llm?.ok === true ? (obs.llm.model || "local model") : "unknown",
    node0_closed: obs.closure && typeof obs.closure.closed === "boolean" ? obs.closure.closed : "unknown",
    remote_write_expires_at: obs.closure?.remote_write?.expires_at_utc ?? "unknown",
  };
}

// Tracked objectives for the quest log: receipts that exist are "done"; open decisions are
// "blocked" on Mumo (only he can unlock them); the companion's own next step stays first.
export function objectivesFromBrief(brief = {}, obs = {}) {
  const out = [];
  const c = obs.closure;
  out.push({ id: "seal", title: "Seal Node0", status: c?.closed === true ? "done" : c ? "open" : "unknown", evidence: c?.source ?? null, owner: "Mumo" });
  if (c?.endurance) out.push({ id: "soak", title: "72 h soak", status: c.endurance.verdict === "HEALTHY" ? "done" : "unknown", evidence: c.source, owner: "Node0" });
  for (const d of [brief.next_step, ...(brief.more_decisions ?? [])].filter(x => x && x.go)) {
    out.push({ id: d.id, title: d.title, status: "blocked", owner: "Mumo", blockedBy: d.needs ?? "your decision" });
  }
  return out;
}
