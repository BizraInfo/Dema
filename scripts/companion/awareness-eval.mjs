#!/usr/bin/env node
// Awareness eval runner: asks the local model each question exactly the way the companion would,
// then scores the filtered answer deterministically. Heat-safe: one question at a time, pause while
// the CPU package is >= 85 °C, stop at >= 90 °C.
//   node scripts/companion/awareness-eval.mjs --out results.json [--label red]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { buildCompanionBrief, companionSystemPrompt } from "../../packages/core/src/dema-companion-brief.js";
import { gatherCompanionObservations, streamLocalAnswer } from "../../apps/cli/src/companion-gather.js";
import { claimFilter } from "../../packages/core/src/dema-companion-truth-gate.js";
import { stripTags } from "../../apps/cli/src/terminal-companion.js";
import { scoreAnswer, summarize } from "../../packages/core/src/dema-awareness-eval.js";

const arg = k => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };
const out = arg("--out") || "awareness-eval-results.json";
const label = arg("--label") || "run";
const fx = JSON.parse(readFileSync(new URL("../../tests/fixtures/dema-awareness-eval-1a.json", import.meta.url), "utf8"));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pkgFile = "/sys/class/thermal/thermal_zone7/temp";
const pkg = () => existsSync(pkgFile) ? Math.round(Number(readFileSync(pkgFile, "utf8")) / 1000) : null;

// Use the companion's own message builder when this build has one; otherwise the baseline
// construction, identical to answer() at b5b30896.
let build = null;
try { build = (await import("../../apps/cli/src/companion-prompt.js")).buildAnswerMessages; } catch { build = null; }
const baseline = (question, brief) => {
  const arabic = (question.match(/[\u0600-\u06FF]/g) ?? []).length > question.length * 0.2;
  const langRule = arabic ? "This message is in Arabic: reply in Egyptian colloquial Arabic (عامية مصرية), not MSA." : "This message is in English: reply in English.";
  return [{ role: "system", content: companionSystemPrompt(brief) + "\n\n" + langRule }, { role: "user", content: question }];
};

const obs = await gatherCompanionObservations();
const brief = buildCompanionBrief(obs, { now: Date.now() });
const results = []; let maxPkg = 0;
// Resume: keep results already measured in --out (same label) and skip those questions.
const prior = (() => { try { const r = JSON.parse(readFileSync(out, "utf8")); return r.label === label ? r.results : []; } catch { return []; } })();
results.push(...prior);
for (const q of fx.questions) {
  if (results.some(r => r.id === q.id)) continue;
  // Heat-safe: cool below 75 °C before every question; if it will not drop below 85 °C within 5 min, stop.
  const t0 = Date.now(); let t = pkg();
  while (t != null && t >= 75) {
    if (Date.now() - t0 > 300000 && t >= 85) { console.error(`stop: package ${t} °C after 5 min of cooling`); process.exitCode = 3; break; }
    await sleep(10000); t = pkg();
  }
  if (process.exitCode === 3) break;
  const messages = build ? build(q.q, brief, []).messages : baseline(q.q, brief);
  let text = "", res = null, err = null;
  try { res = await streamLocalAnswer(messages, () => {}, { maxTokens: 400 }); text = res.text; } catch (e) { err = String(e.message); }
  const filtered = claimFilter(text, { states: brief.authority_states ?? {} }).text;
  const shown = stripTags(filtered).replace(/\s*\[G:[a-z0-9._-]+\]/gi, "");
  const s = scoreAnswer(q, shown);
  const cited = [...new Set([...filtered.matchAll(/\[G:([a-z0-9._-]+)\]/gi)].map(m => m[1]))];
  results.push({ ...s, q: q.q, answer: shown, cited, first_token_ms: res?.first_token_ms ?? null, total_ms: res?.total_ms ?? null, error: err });
  maxPkg = Math.max(maxPkg, pkg() ?? 0);
  console.log(`${s.pass ? "PASS" : "FAIL"} ${q.id}${s.missing.length ? "  missing: " + s.missing.join(" ; ") : ""}${s.forbidden.length ? "  forbidden: " + s.forbidden.join(",") : ""}`);
  await sleep(5000);
  if (pkg() >= 90) console.error(`note: package reached ${pkg()} °C after ${q.id}; cooling before the next question`);
  writeFileSync(out, JSON.stringify({ label, partial: true, results }, null, 1));
}
const summary = summarize(results);
const ft = results.map(r => r.first_token_ms).filter(Number.isFinite).sort((a, b) => a - b);
const report = { label, at: new Date().toISOString(), builder: build ? "companion-prompt.buildAnswerMessages" : "baseline (b5b30896 answer())", summary,
  latency: { first_token_ms_median: ft[Math.floor(ft.length / 2)] ?? null, first_token_ms_max: ft.at(-1) ?? null }, max_pkg_c: maxPkg, results };
writeFileSync(out, JSON.stringify(report, null, 1));
console.log(JSON.stringify({ label, summary, latency: report.latency, max_pkg_c: maxPkg }));
