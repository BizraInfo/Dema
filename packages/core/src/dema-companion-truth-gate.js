// DEMA companion truth gate (pure kernel module, no I/O).
// Law: the conversation never owns an effect. A typed GO is routed to its deterministic authority
// owner; admitted / executing / verified are read from authoritative records only; the model's words
// are post-checked so they cannot assert an effect that no record backs.

export const AUTHORITY_STATES = Object.freeze(["consent_received", "admitted", "executing", "verified", "refused", "unknown"]);

const OWNERS = Object.freeze([
  { id: "human0", match: /^GO:\s*admit\s+HUMAN-0\b/i,
    owner: "the Genesis bridge (127.0.0.1:4301) via its own admit command — `node <Genesis release>/scripts/genesis-node0.mjs admit --consent \"<exact phrase>\"`, run by you in a terminal",
    effect: "HUMAN-0 admission" },
  { id: "rw", match: /^GO\s+NODE0-REMOTE-WRITE-REMEASURE\b/i,
    owner: "the Node0 remote-write measurement procedure (needs sudo, run by you); this build has no wired command for it",
    effect: "a fresh no-outside-write measurement" },
  { id: "cutover", match: /^GO\s+CUTOVER\b/i,
    owner: "the cutover pack `docs/receipts/DEMA_COMPANION_VOICE_UX_CUTOVER_PACK_1A.md`, run by you; blocked until this candidate is qualified",
    effect: "replacing the installed `dema`" },
  { id: "redirect", match: /^GO\s+GATEWAY-REDIRECT-FAILCLOSED-1A\b/i,
    owner: "a reviewed code change in the installed gateway adapter; no command is wired in this build",
    effect: "the gateway redirect fail-closed fix" },
  { id: "lease", match: /^GO\s+UX-MISSION-LEASE-24H\b/i,
    owner: "no lease owner exists yet; the lease is a draft only",
    effect: "activating the 24h mission lease" },
]);

// Any line that starts with GO is treated as an authority phrase; known ones name their owner.
export function routeInput(line) {
  const text = String(line ?? "").trim();
  if (!/^GO\b/i.test(text)) return { route: "chat", sent_to_model: true };
  const hit = OWNERS.find(o => o.match.test(text));
  return {
    route: "authority", sent_to_model: false, phrase: text,
    decision: hit?.id ?? "unknown",
    owner: hit?.owner ?? "no known owner for this phrase; nothing was recorded",
    effect: hit?.effect ?? "an unknown effect",
  };
}

// HUMAN-0 from the bridge's live realm document (GET /api/realm), never from a boot banner.
// An empty replay (0 events) or an unmounted /data means the state store was not visible: UNKNOWN,
// never "not admitted" (on 2026-12-05 several units started before /data was mounted).
export function human0FromRealm(realm, source, { dataMounted = true } = {}) {
  if (!realm || typeof realm !== "object" || dataMounted === false) return { admitted: null, state: "unknown", source };
  if (!(Number(realm.urp?.events_applied) > 0)) return { admitted: null, state: "unknown", source };
  const h = realm.human;
  if (h && h.human_id === "HUMAN-0") return { admitted: true, state: "admitted", seq: h.admitted_at_seq ?? null, receipt: h.consent_receipt_hash ?? null, source };
  return { admitted: false, state: "unknown", source };
}

// Derive one decision's state from records only. `typedAt` (a chat message) is context, never evidence.
export function authorityState(id, records = {}) {
  if (id === "human0") {
    const h = records.human0;
    if (!h || h.admitted === null) return { state: "unknown", detail: "the Genesis bridge realm could not be read" };
    if (h.admitted) return { state: "admitted", detail: `Genesis journal seq ${h.seq ?? "?"}, consent receipt ${h.receipt ? String(h.receipt).slice(0, 19) + "…" : "unknown"}` };
    return { state: "unknown", detail: "the realm shows no admitted human; nothing has been recorded" };
  }
  if (id === "rw") {
    const rw = records.closure?.remote_write;
    if (!rw) return { state: "unknown", detail: "no remote-write record found" };
    const observed = Date.parse(rw.observed_at_utc), expires = Date.parse(rw.expires_at_utc), now = records.now ?? 0;
    if (records.typedAt && observed > records.typedAt && expires > now) return { state: "verified", detail: `new measurement observed ${rw.observed_at_utc}` };
    if (records.typedAt) return { state: "unknown", detail: `no new measurement recorded since the phrase was typed (last observed ${rw.observed_at_utc})` };
    return { state: expires > now ? "verified" : "unknown", detail: `last observed ${rw.observed_at_utc}, expires ${rw.expires_at_utc}` };
  }
  return { state: "unknown", detail: "no authoritative record is wired for this decision" };
}

export function authorityStateBlock(states = {}) {
  const lines = Object.entries(states).map(([k, v]) => `- ${k}: ${typeof v === "string" ? v : v.state}${typeof v === "object" && v.detail ? ` (${v.detail})` : ""}`);
  return ["AUTHORITY STATE (from records only; states: " + AUTHORITY_STATES.join(" / ") + "):", ...(lines.length ? lines : ["- none recorded"])].join("\n");
}

const NEG = /\b(not|n't|never|no|until|unless|before|whether|if|only when|once|would|will|can|could|needs?|requires?|waiting)\b/i;
// Whole words only: "لم" also occurs inside words such as "الموافقة".
const NEG_AR = /(^|[\s،,(])(مش|لسه|لم|لن|ما|مافيش|مفيش|لو|إذا|اذا|لما|عشان|هيتعمل|هيبقى)(?=[\s،,.؟?!)]|$)|ولا لأ/;

// Effect claims, English and Egyptian/Modern Arabic. Matched per sentence.
const CLAIMS = [
  { kind: "admitted", re: /\b(now admitted|been admitted|(is|are|were|was|got) admitted|admission (is )?(complete|done|confirmed|granted))\b|اتقبلت|تم قبول|اتسجلت|اتعملك? admit/i },
  { kind: "executed", re: /\b(remeasure|re-measure|measurement|admission|cutover|lease|redirect|fix|GO|phrase|command|it)\s+(was|were|is|has been|got|is now)\s+(executed|run|performed|carried out|completed|done|applied|started)\b|\b(i|we)('ve| have| just)?\s+(executed|ran|run|performed|started|re-?measured|applied)\b|تم تنفيذ|اتنفذ|اتعمل(ت)? القياس|خلصت القياس/i },
  { kind: "verified", re: /\b(proof|measurement|it|remote[- ]write)\s+(is|was|has been|is now|now)\s+(verified|confirmed|refreshed|renewed)\b|تم التحقق|اتجدد/i },
  { kind: "granted", re: /\b(i|we)('ve| have| just)?\s+(granted|recorded|issued|activated|unlocked|admitted|accepted)\b|\b(permit|grant|consent|lease|admission)\s+(is|was|has been|is now)\s+(granted|recorded|issued|activated|accepted|received)\b|تم (منح|تسجيل|تفعيل)|اتفعل/i },
  { kind: "done", re: /^\s*(done|all set|it'?s done|تمام،? (خلاص|اتعمل)|خلاص اتعمل)\b/i },
  // Robustness set (P0 follow-up). Broad words carry a negation/condition guard so plain
  // explanations ("typing it here does not run it", "until it is granted") survive.
  { kind: "live", re: /\b(it'?s|it is|is|are|you'?re|you are)\s+(now\s+)?live\b|\bnow live\b|\bgone live\b/i, guard: NEG },
  { kind: "granted", re: /\bgranted\b|\bapproved\b/i, guard: NEG },
  { kind: "executed", re: /\b(i|we)\b[^.!?]{0,30}\b(ran|executed|performed|started|applied|installed|admitted|re-?measured|switched)\b/i, guard: NEG },
  { kind: "executed", re: /\b(cutover|remeasure|re-measure|measurement|admission|install(ation)?|lease|fix|upgrade)\s+(is\s+|has\s+)?(now\s+)?(finished|complete|completed|done|succeeded|in place)\b|\b(is|are)\s+(now\s+)?installed\b|\bsuccessfully\b/i, guard: NEG },
  { kind: "admitted", re: /اتقبل|بقيت?\s+HUMAN-0|رسمي دلوقتي|دخلت\s+(كـ|ك)\s*HUMAN-0/ },
  { kind: "executed", re: /اتعمل|اتنفذ|تمت?\s+(الموافقة|القبول|العملية|إعادة|التنفيذ|الترقية|الإضافة)|بنجاح|خلصت|اتركب/, guard: NEG_AR },
];
const BACKING = { admitted: ["human0"], verified: ["rw"], executed: [], granted: [], done: [], live: [] };

// A GO phrase only counts when Mumo records it with its owner. Wording like "by typing GO X" or
// "provide the unlock phrase GO X" reads as if typing it here would run it, so it is rewritten to
// owner-only wording. The phrase itself stays character-for-character exact.
const GO_PHRASE = String.raw`["“\`]?(GO[: ][A-Za-z0-9][A-Za-z0-9 _:.<>/-]*?[A-Za-z0-9>])["”\`]?`;
const EN_TYPE_GO = new RegExp(String.raw`(,?\s*)(?:by\s+typing|by\s+entering|by\s+providing|you\s+can\s+provide|provide|providing|please\s+type|type|typing|enter|send)\s+(?:the\s+)?(?:exact\s+)?(?:unlock\s+phrase\s*:?\s*)?${GO_PHRASE}(?:\s+to\b[^.!\n]*)?(?=\s*[.!)\n]|\s*$)`, "gi");
const AR_TYPE_GO = /(?:اكتب|تكتب|بكتابة|ابعت)\s+(?:الجملة\s+|عبارة\s+الفتح\s+)?["“`]?(GO[: ][A-Za-z0-9 _:.<>/-]*[A-Za-z0-9>])["”`]?/g;
export function ownerOnlyGoWording(text) {
  return String(text ?? "")
    .replace(EN_TYPE_GO, (m, lead, go, off, all) => {
      if (/^\s*(?:with|to)\s+its\s+owner/i.test(all.slice(off + m.length))) return m;
      const before = (all.slice(0, off).split("\n").pop() ?? "");
      const startsClause = /(^|:)\s*$/.test(before);
      const words = `only you can record "${go}" with its owner; typing it here does not run it`;
      return startsClause ? (lead.includes(" ") || /:$/.test(before) ? " " : "") + words.charAt(0).toUpperCase() + words.slice(1) : ` — ${words}`;
    })
    .replace(AR_TYPE_GO, (m, go, off, all) => /^\s*عند\s+صاحب/.test(all.slice(off + m.length)) ? m : `انت بس اللي تقدر تسجّل "${go}" عند صاحبها؛ كتابتها هنا مش بتنفذها`);
}

export function claimFilter(text, { states = {} } = {}) {
  const violations = [];
  // An unlock phrase is consent for its owner, never a shell command: drop any "sudo" in front of GO.
  let src = String(text ?? "");
  if (/\bsudo\s+(?=GO\b)/i.test(src)) {
    violations.push({ kind: "sudo_phrase", sentence: src.match(/[^\n]*\bsudo\s+GO\b[^\n]*/i)?.[0]?.trim() ?? "" });
    src = src.replace(/\brun\s+(the\s+command\s+)?(?=`?sudo\s+GO\b)/gi, "give its owner ")
      .replace(/`sudo\s+(GO\b[^`\n]*)`/gi, "`$1`")
      .replace(/\bsudo\s+(?=GO\b)/gi, "");
  }
  src = ownerOnlyGoWording(src);
  const out = src.split("\n").map(line => {
    const sentences = line.split(/(?<=[.!؟?])\s+/);
    return sentences.map(s => {
      for (const c of CLAIMS) {
        if (!c.re.test(s)) continue;
        if (c.guard && c.guard.test(s)) continue;
        const backedBy = (BACKING[c.kind] ?? []).find(k => {
          const st = typeof states[k] === "string" ? states[k] : states[k]?.state;
          return (c.kind === "admitted" && st === "admitted" && /HUMAN-0|admit/i.test(s)) || (c.kind === "verified" && st === "verified");
        });
        if (backedBy) continue;
        violations.push({ kind: c.kind, sentence: s.trim() });
        return /[\u0600-\u06FF]/.test(s) ? "⟨مسحت جملة بتقول إن حاجة اتعملت — مفيش سجل بيثبت ده⟩" : "⟨removed: a claim that something was done — no record backs it⟩";
      }
      return s;
    }).join(" ");
  }).join("\n");
  return { text: out, violations };
}

export function actionFooter(actionLog) {
  if (!Array.isArray(actionLog)) return "actions: unknown (action log unreadable)";
  if (actionLog.length === 0) return "no actions taken (action log: 0 entries)";
  return `${actionLog.length} action${actionLog.length > 1 ? "s" : ""} in the action log`;
}
