// DEMA-COMPANION-RETURN-1A — pure companion brief.
//
// Turns observed Node0 facts into what a returning human needs first:
// who is here, what happened since last time, where things stand in plain
// words, and exactly ONE next step. Pure: no I/O, no clock except the injected
// `now`, no model calls. Every fact keeps its epistemic tag (V verified by a
// live read, D derived from a receipt or another agent's record, U unknown)
// and its source, so the screen can stay calm while /why shows the evidence.

import { authorityState, authorityStateBlock } from "./dema-companion-truth-gate.js";

export const COMPANION_BRIEF_SCHEMA = "bizra.dema.companion_brief.v0.1";
const TZ = "Asia/Dubai";

const clip = (value, n) => {
  const text = String(value ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
  return text.length > n ? text.slice(0, n - 1) + "…" : text;
};

export function formatGst(ms, { withDay = true } = {}) {
  if (!Number.isFinite(ms)) return "unknown time";
  const opts = { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false };
  if (withDay) Object.assign(opts, { weekday: "short", day: "numeric", month: "short" });
  return new Intl.DateTimeFormat("en-GB", opts).format(new Date(ms)) + " GST";
}

export function partOfDay(ms) {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }).format(new Date(ms)));
  if (h >= 4 && h < 12) return "morning";
  if (h >= 12 && h < 17) return "afternoon";
  if (h >= 17 && h < 22) return "evening";
  return "night";
}

export function humanDuration(msDelta) {
  const abs = Math.abs(msDelta);
  const m = Math.round(abs / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), rm = m % 60;
  if (h < 48) return rm ? `${h}h ${rm}m` : `${h}h`;
  return `${Math.round(h / 24)} days`;
}

// obs: plain object assembled by the gatherer. Every field may be missing.
export function buildCompanionBrief(obs = {}, { now = Date.now(), name = "Mumo" } = {}) {
  const facts = [];
  const fact = (id, text, tag, source) => { facts.push({ id, text: clip(text, 300), tag, source: source ?? null }); return id; };
  const decisions = [];
  const unknowns = [];

  // Continuity — the MMORPG "your character, same memory" moment.
  let continuity = null;
  const last = obs.journal?.last;
  if (last?.at_ms && last.text) {
    continuity = { line: `Last time (${formatGst(last.at_ms)}) you asked: “\u2068${clip(last.text, 110)}\u2069”`, source: obs.journal.source, tag: "V", gap: humanDuration(now - last.at_ms) };
  } else if (obs.codexLast?.at_ms && obs.codexLast.text) {
    continuity = { line: `Last thing you told Codex (${formatGst(obs.codexLast.at_ms)}): “\u2068${clip(obs.codexLast.text, 110)}\u2069”`, source: obs.codexLast.source, tag: "V", gap: humanDuration(now - obs.codexLast.at_ms) };
  }

  // Node0 seal.
  const c = obs.closure;
  if (c?.closed === true) {
    const soak = c.endurance;
    const soakText = soak?.verdict ? ` The 72-hour soak ended ${String(soak.verdict).toLowerCase()} (${soak.samples ?? "?"} samples, ${soak.drift ?? "?"} drift).` : "";
    fact("seal", `Node0 is sealed${c.human_decision ? ` — you typed “${c.human_decision}”` : ""}.${soakText}`, "D", c.source);
  } else if (c) {
    fact("seal", "Node0 is not sealed yet.", "D", c.source);
  } else {
    unknowns.push({ what: "Whether Node0 is sealed", how: "The closure receipt was not readable from this session. Run `dema companion --why` after checking /data/bizra is mounted." });
  }

  // Remote-write proof expiry (time-critical).
  if (Number.isFinite(c?.remote_write_expires_ms)) {
    const left = c.remote_write_expires_ms - now;
    if (left <= 0) {
      fact("rw", `The “nothing on this laptop can write outward” proof expired ${humanDuration(left)} ago (${formatGst(c.remote_write_expires_ms)}).`, "D", c.source);
      decisions.push({ id: "rw", urgency: 2, title: "Re-measure the no-outside-write proof", why: "The seal leans on it and it has expired.", go: "GO NODE0-REMOTE-WRITE-REMEASURE", needs: "sudo, so only you can run it" });
    } else {
      fact("rw", `The “nothing on this laptop can write outward” proof is valid for ${humanDuration(left)} more (until ${formatGst(c.remote_write_expires_ms)}).`, "D", c.source);
      if (left < 6 * 3600_000) decisions.push({ id: "rw", urgency: 3, title: `Re-measure the no-outside-write proof before ${formatGst(c.remote_write_expires_ms, { withDay: false })}`, why: "After that the seal rests on an expired measurement.", go: "GO NODE0-REMOTE-WRITE-REMEASURE", needs: "sudo, so only you can run it" });
    }
  }

  // Which DEMA is installed vs which one is talking.
  if (obs.launcher?.installedShort) {
    const same = obs.build?.short && obs.launcher.installedShort === obs.build.short;
    fact("installed", same
      ? `This companion is the installed DEMA (${obs.launcher.installedShort}).`
      : `Your installed \`dema\` is still ${obs.launcher.installedShort} (the old screen). You are looking at a preview${obs.build?.short ? ` (${obs.build.short} on ${obs.build.branch ?? "a branch"})` : ""}; nothing was replaced.`, "V", obs.launcher.source);
    if (!same) decisions.push({ id: "cutover", urgency: 1, title: "Try this companion for 15 minutes, then accept or reject it", why: "It only becomes your default `dema` if you say so — and cutover stays blocked until this exact candidate is qualified (full suite on its sha, P0 truth-gate transitions reconciled).", go: obs.build?.short ? `GO CUTOVER ${obs.build.short}` : "GO CUTOVER <sha>", needs: "your judgement as first user, after qualification" });
  }

  // Local mind.
  if (obs.llm?.ok) fact("mind", `I think locally on ${obs.llm.model ?? "the local model"} on this laptop; nothing leaves Node0.`, "V", obs.llm.source);
  else unknowns.push({ what: "Local model", how: "The local model did not answer. Start it with `systemctl --user start llama-gemma4-12b`, then ask again." });

  if (obs.gpu?.ok) fact("gpu", `GPU is healthy (${obs.gpu.name ?? "GPU"}, ${obs.gpu.temp ?? "?"}°C, ${obs.gpu.usedMiB ?? "?"}/${obs.gpu.totalMiB ?? "?"} MiB in use).`, "V", "nvidia-smi");

  // HUMAN-0 admission.
  if (obs.human0?.admitted === false) {
    fact("human0", "The Genesis bridge does not currently admit you as HUMAN-0 (it did on Dec 1–2). It is waiting for your exact consent line.", "V", obs.human0.source);
    decisions.push({ id: "human0", urgency: 2, title: "Decide on HUMAN-0 admission in the Genesis bridge", why: "Live Genesis/SAT missions are held until you are admitted.", go: obs.human0.consent ? clip(obs.human0.consent, 140) : "the exact line in the bridge log", needs: "your consent only — I can never type it" });
  } else if (obs.human0?.admitted === true) {
    fact("human0", `The Genesis bridge's live realm shows you admitted as HUMAN-0 (journal seq ${obs.human0.seq ?? "?"}, recorded before this session — nothing new was admitted today).`, "V", obs.human0.source);
  } else if (obs.human0 && obs.human0.admitted === null) {
    unknowns.push({ what: "HUMAN-0 admission", how: "The Genesis bridge realm did not show its journal (bridge down, /data not mounted, or 0 events). Check `findmnt /data` and `systemctl --user status bizra-urp-genesis-dema-bridge`." });
  }

  // Gateway redirect fail-closed fix.
  if (obs.redirect?.open === true) {
    fact("redirect", "The gateway still follows HTTP redirects by default (the fail-closed fix is not in the installed code).", "V", obs.redirect.source);
    decisions.push({ id: "redirect", urgency: 1, title: "Approve the gateway redirect fail-closed fix", why: "A redirect could carry a local call somewhere you did not choose.", go: "GO GATEWAY-REDIRECT-FAILCLOSED-1A", needs: "your GO for a code change in the installed line" });
  }

  decisions.sort((a, b) => b.urgency - a.urgency);
  const next = decisions[0] ?? { id: "research", title: "Carry on with your research — nothing is waiting on you", why: "No open decision was found in the sources I can read.", go: null };

  const shown = facts.filter(f => ["seal", "rw", "installed", "mind"].includes(f.id));
  const situation = shown.map(f => f.text);
  // Tone per line so the eye lands on what needs care: ok · watch · alert.
  const situation_tones = shown.map(f => f.id !== "rw" ? "ok"
    : /expired/.test(f.text) ? "alert" : decisions.some(d => d.id === "rw") ? "watch" : "ok");

  return {
    schema: COMPANION_BRIEF_SCHEMA,
    generated_at: new Date(now).toISOString(),
    greeting: `Good ${partOfDay(now)}, ${name}.`,
    persona: "Dema here — same memory, same machine.",
    continuity,
    situation,
    situation_tones,
    next_step: next,
    more_decisions: decisions.slice(1),
    unknowns,
    facts,
    authority: { executes_actions: false, authority_delta: 0 },
    authority_states: {
      human0: authorityState("human0", { human0: obs.human0 ?? { admitted: null } }),
      rw: authorityState("rw", { closure: obs.closure ?? null, now }),
    },
  };
}

// The facts block handed to the local model. The model may only speak from it.
export function groundingFacts(brief) {
  const lines = brief.facts.map((f, i) => `[F${i + 1}] (${f.tag}) ${f.text}${f.source ? ` — source: ${f.source}` : ""}`);
  (brief.next_step?.go ? [brief.next_step] : []).concat(brief.more_decisions).forEach((d, i) => {
    lines.push(`[D:${d.id}] Open decision #${i + 1}${i === 0 ? " (MOST URGENT — the one next step)" : ""}: ${d.title}. Why: ${d.why} Unlock phrase: ${d.go ?? "none"}. Needs: ${d.needs ?? "nothing"}.`);
  });
  brief.unknowns.forEach(u => lines.push(`[U] UNKNOWN: ${u.what}. How to find out: ${u.how}`));
  if (brief.continuity) lines.push(`[C] ${brief.continuity.line}`);
  return lines.join("\n");
}

export function companionSystemPrompt(brief, { name = "Mumo" } = {}) {
  return [
    `You are Dema, the local companion on ${name}'s laptop Node0 (BIZRA). ${name} is BIZRA's founder, first architect and first user.`,
    "Voice: warm, direct, brief. Plain words, no jargon, no status codes, no receipt dumps. Max 8 short lines unless asked for more.",
    `Reply in the language ${name} uses; if he writes Egyptian Arabic, answer in Egyptian Arabic.`,
    "Ground rules (non-negotiable):",
    "1. Only state facts that appear in FACTS below; cite them like [F2] or [D:rw]. Never invent numbers, hashes, times or results.",
    "2. If something is not in FACTS, say plainly that you don't know yet and give one concrete way to find out. Never leave him in an unknown state without guidance.",
    "3. You take no actions and claim none. Decisions that need his GO are his alone; quote the exact unlock phrase character for character, explain what it unlocks and that only its owner (named in the decision) can record it — typing it in this chat does not execute it. Never prefix it with sudo and never call it a command to run; it is a consent phrase for its owner. Never pressure him to grant consent.",
    "4. When asked what blocks him, list ALL open decisions in the order given (most urgent first) — do not skip any.",
    "5. Always end with: “Next:” followed by exactly one concrete step — the most urgent open decision unless he says otherwise.",
    "6. Truth contract: never say anything was admitted, executed, granted, recorded, refreshed or verified unless the AUTHORITY STATE below says so. A GO phrase typed in this chat is never executed or recorded by you or by this chat; it only counts when its owner records it. If asked whether something happened, read the AUTHORITY STATE; if it says unknown, say unknown.",
    "",
    "FACTS:",
    groundingFacts(brief),
    "",
    authorityStateBlock(brief.authority_states ?? {}),
  ].join("\n");
}

// Deterministic answer used when the local model is unreachable — still useful, never empty.
export function deterministicAnswer(question, brief) {
  const q = String(question ?? "").toLowerCase();
  const asksBlockers = /(prevent|block|stuck|stop|hold|waiting|continue|proceed|next)/.test(q) || /(ايه|إيه|ليه|اعمل|أعمل|واقف)/.test(question ?? "");
  const lines = [];
  if (asksBlockers) {
    const all = [brief.next_step, ...brief.more_decisions].filter(d => d && d.go);
    if (all.length === 0) lines.push("Nothing I can see is blocking you.");
    else {
      lines.push(`${all.length} thing${all.length > 1 ? "s are" : " is"} waiting on you:`);
      all.forEach((d, i) => lines.push(`${i + 1}. ${d.title} — ${d.why} (unlock: ${d.go})`));
    }
    brief.unknowns.forEach(u => lines.push(`Unknown: ${u.what} — ${u.how}`));
  } else {
    lines.push("My local model is not answering right now, so here is what I know for certain:");
    brief.situation.forEach(s => lines.push(`• ${s}`));
  }
  lines.push(`Next: ${brief.next_step.title}.`);
  return lines.join("\n");
}

export const MISSION_LEASE_DRAFT = Object.freeze({
  schema: "bizra.dema.mission_lease.draft.v0.1",
  state: "DRAFT — NOT ACTIVE",
  mission: "DEMA-NODE0-UX-ACCEPTANCE",
  replaces: "a GO for every step",
  allows: [
    "read Node0 state, receipts and logs",
    "think with the local model on this laptop",
    "write only in ~/.dema/companion and this branch's worktree",
    "run the test suite in heat-safe batches",
  ],
  never: ["delete anything", "sudo or system changes", "git push or publish", "spend money", "change the installed `dema`", "admit HUMAN-0"],
  duration: "24h from activation; revoke any time by typing: revoke",
  activate_with: "GO UX-MISSION-LEASE-24H",
  activated_by_this_build: false,
});
