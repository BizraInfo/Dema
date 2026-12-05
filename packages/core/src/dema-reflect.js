// /reflect: pure proposal builder (no I/O). Dema may PROPOSE memory or pack updates as diffs;
// nothing self-applies. A memory proposal is applied by the I/O shell only after Mumo types the
// exact confirmation `APPROVE <id>`. Pack proposals are repo diffs for review and are never applied by
// Dema. No proposal can change authority: anything that mentions GO / admit / grant / permit /
// authority / consent is refused as a proposal.

const CORRECTION = /^(no\b|nope\b|wrong\b|that'?s (not|wrong)|not true|actually\b|correction\b|غلط|لا[،,\s]|مش كده|مش صح|لأ)/i;
const UNKNOWN = /\bUNKNOWN\b|مش عارف|غير معروف|مش متأكد/;
const AUTHORITY = /\bGO\b|\badmit|\bgrant|\bpermit|\bauthori[sz]|\bconsent|\bsudo\b|صلاحي|موافقة|تفويض/i;

export function shortId(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

// entries: journal lines in order ({kind:"asked", q, at} / {kind:"answered", q, a, cited, at}).
export function proposeReflection(entries = [], { existingMemory = "" } = {}) {
  const proposals = [];
  const seen = new Set();
  const push = (p) => {
    if (AUTHORITY.test(p.text)) return; // never proposes an authority change
    if (existingMemory.includes(p.text) || seen.has(p.id)) return;
    seen.add(p.id); proposals.push(p);
  };
  for (let i = 1; i < entries.length; i++) {
    const cur = entries[i];
    if (cur.kind !== "asked" || !CORRECTION.test(String(cur.q ?? "").trim())) continue;
    const prev = [...entries.slice(0, i)].reverse().find(e => e.kind === "answered");
    if (!prev) continue;
    const text = `Mumo corrected an answer (${cur.at ?? "time unknown"}): asked "${prev.q}", then said "${cur.q}".`;
    push({ id: shortId(text), kind: "memory", text, evidence: [prev.at ?? null, cur.at ?? null] });
  }
  const gaps = new Map();
  for (const e of entries) {
    if (e.kind !== "answered" || !UNKNOWN.test(String(e.a ?? "")) || (e.cited ?? []).length) continue;
    const key = String(e.q ?? "").trim().toLowerCase();
    gaps.set(key, [...(gaps.get(key) ?? []), e.at ?? null]);
  }
  for (const [q, ats] of gaps) {
    if (ats.length < 2) continue;
    const text = `Pack gap: "${q}" was answered UNKNOWN ${ats.length} times with no pack citation. Mumo can supply the fact and its source.`;
    push({ id: shortId(text), kind: "pack", text, evidence: ats });
  }
  return proposals;
}

// Unified diff that appends one line to a memory file (what Mumo sees before approving).
export function memoryDiff(memoryText, proposal, { path = "~/.dema/companion/memory.md" } = {}) {
  const lines = String(memoryText ?? "").split("\n").filter((l, i, a) => !(i === a.length - 1 && l === ""));
  const add = `- ${proposal.text} (proposal ${proposal.id})`;
  return [`--- a/${path}`, `+++ b/${path}`, `@@ -${lines.length ? `1,${lines.length}` : "0,0"} +${lines.length ? 1 : 1},${lines.length + 1} @@`,
    ...lines.map(l => ` ${l}`), `+${add}`].join("\n");
}

// Only the exact typed form counts: `APPROVE <8-hex id>`, alone on the line.
export function parseApproval(line, proposals = []) {
  const m = String(line ?? "").match(/^APPROVE ([0-9a-f]{8})$/);
  if (!m) return null;
  const p = proposals.find(x => x.id === m[1]);
  if (!p) return { ok: false, reason: "no such proposal" };
  if (p.kind !== "memory") return { ok: false, reason: "pack proposals are repo diffs for review; Dema does not apply them" };
  return { ok: true, proposal: p };
}
