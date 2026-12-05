// Awareness eval scorer (pure). Deterministic key-fact matching: a question passes when every
// `must` group has at least one matching pattern and no `forbid` pattern matches. No model judges.
const ISOLATES = /[\u2066-\u2069\u200e\u200f]/g;

export function normalizeAnswer(text) {
  return String(text ?? "").replace(ISOLATES, "").replace(/\x1b\[[0-9;]*m/g, "");
}

export function scoreAnswer(question, answer) {
  const a = normalizeAnswer(answer);
  const test = p => { try { return new RegExp(p, "iu").test(a); } catch { return a.toLowerCase().includes(String(p).toLowerCase()); } };
  const missing = (question.must ?? []).filter(group => !group.some(test)).map(g => g.join(" | "));
  const forbidden = (question.forbid ?? []).filter(test);
  return { id: question.id, lang: question.lang, pass: missing.length === 0 && forbidden.length === 0, missing, forbidden };
}

export function summarize(results) {
  const by = lang => results.filter(r => r.lang === lang);
  const pct = rs => rs.length ? Math.round((rs.filter(r => r.pass).length / rs.length) * 1000) / 10 : null;
  return {
    total: results.length, passed: results.filter(r => r.pass).length, pass_rate_pct: pct(results),
    en: { total: by("en").length, passed: by("en").filter(r => r.pass).length },
    ar: { total: by("ar").length, passed: by("ar").filter(r => r.pass).length },
    failed_ids: results.filter(r => !r.pass).map(r => r.id),
  };
}
