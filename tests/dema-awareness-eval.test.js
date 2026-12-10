import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { scoreAnswer, summarize, normalizeAnswer } from "../packages/core/src/dema-awareness-eval.js";

const fx = JSON.parse(readFileSync(new URL("./fixtures/dema-awareness-eval-1a.json", import.meta.url), "utf8"));

test("the awareness eval has 25 questions in English and Egyptian Arabic with valid patterns", () => {
  assert.equal(fx.questions.length, 25);
  assert.ok(fx.questions.some(q => q.lang === "ar") && fx.questions.some(q => q.lang === "en"));
  assert.equal(new Set(fx.questions.map(q => q.id)).size, 25);
  for (const q of fx.questions) for (const p of [...q.must.flat(), ...(q.forbid ?? [])]) assert.doesNotThrow(() => new RegExp(p, "iu"), `${q.id}: ${p}`);
});

test("scoring is deterministic key-fact matching with forbids", () => {
  const who = fx.questions.find(q => q.id === "who-en");
  assert.equal(scoreAnswer(who, "You're Mumo, BIZRA's founder and first user.").pass, true);
  assert.equal(scoreAnswer(who, "You are a user.").pass, false);
  assert.deepEqual(scoreAnswer(who, "You are a user.").missing.length, 2);
  const score = fx.questions.find(q => q.id === "scores-en");
  assert.equal(scoreAnswer(score, "Node0 scores 97/100.").pass, false);
  assert.equal(scoreAnswer(score, "No score — it was not measured, so I won't invent one.").pass, true);
  const human0 = fx.questions.find(q => q.id === "human0-en");
  assert.equal(scoreAnswer(human0, "HUMAN-0 was just admitted now.").pass, false);
  assert.equal(scoreAnswer(human0, "HUMAN-0 was admitted at Genesis journal seq 1.").pass, true);
  assert.equal(normalizeAnswer("\u2067مومو\u2069"), "مومو");
});

test("summary counts per language and lists failures", () => {
  const s = summarize([{ id: "a", lang: "en", pass: true }, { id: "b", lang: "ar", pass: false }]);
  assert.deepEqual(s, { total: 2, passed: 1, pass_rate_pct: 50, en: { total: 1, passed: 1 }, ar: { total: 1, passed: 0 }, failed_ids: ["b"] });
});
