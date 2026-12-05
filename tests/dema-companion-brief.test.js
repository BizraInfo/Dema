import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  buildCompanionBrief, companionSystemPrompt, deterministicAnswer, groundingFacts, humanDuration, partOfDay,
  MISSION_LEASE_DRAFT, COMPANION_BRIEF_SCHEMA,
} from "../packages/core/src/dema-companion-brief.js";
import { renderHome, renderWhy, renderLease, renderDecisions, wrap } from "../apps/cli/src/terminal-companion.js";
import { isLoopback } from "../apps/cli/src/companion-gather.js";

const NOW = Date.parse("2026-12-05T19:40:00Z"); // 23:40 GST
const OBS = {
  build: { short: "aaaaaaaa", branch: "ux/dema-companion-voice-1a" },
  launcher: { installedShort: "9aeddf0f", source: "/x/.local/bin/dema" },
  closure: { closed: true, human_decision: "GO SEAL NODE0", remote_write_expires_ms: Date.parse("2026-12-05T23:50:46Z"),
    endurance: { verdict: "HEALTHY", samples: 865, drift: 0 }, source: "/r/NODE0_CLOSURE_RECEIPT.json" },
  journal: { last: { at_ms: NOW - 3 * 3600_000, text: "What is preventing me from continuing my research?" }, source: "/j" },
  llm: { ok: true, model: "Gemma4-12B", source: "http://127.0.0.1:8080/health" },
  gpu: { ok: true, name: "RTX", temp: 50, usedMiB: 10000, totalMiB: 16000 },
  human0: { admitted: false, consent: "GO: admit HUMAN-0 to NODE0 without founder bypass under sha256:6200ffda", source: "journal" },
  redirect: { open: true, source: "/g.js" },
};

test("brief greets by persona with memory continuity and exactly one next step", () => {
  const b = buildCompanionBrief(OBS, { now: NOW });
  assert.equal(b.schema, COMPANION_BRIEF_SCHEMA);
  assert.equal(b.greeting, "Good night, Mumo.");
  assert.match(b.continuity.line, /Last time .* you asked: “\u2068What is preventing.*\u2069”/u);
  assert.equal(b.continuity.gap, "3h");
  assert.equal(typeof b.next_step.title, "string");
  assert.equal(b.next_step.id, "rw", "time-critical expiry (<6h) outranks everything");
  assert.deepEqual(b.more_decisions.map(d => d.id), ["human0", "cutover", "redirect"]);
  assert.equal(b.authority.executes_actions, false);
  assert.deepEqual(b.situation_tones, ["ok", "watch", "ok", "ok"]);
});

test("brief never shows AMBIGUOUS, usage errors or receipt hashes on the first screen", () => {
  const screen = renderHome(buildCompanionBrief(OBS, { now: NOW }), OBS, { width: 100 });
  assert.doesNotMatch(screen, /AMBIGUOUS|usage:|Usage error|sha256:[0-9a-f]{16,}/i);
  assert.match(screen, /Your one next step/);
  assert.match(screen, /Good night, Mumo\./);
});

test("expired remote-write proof becomes an urgent decision, never silently green", () => {
  const b = buildCompanionBrief(OBS, { now: Date.parse("2026-12-06T01:00:00Z") });
  assert.match(b.facts.find(f => f.id === "rw").text, /expired/);
  assert.equal(b.situation_tones[1], "alert");
  assert.equal(b.next_step.id, "rw");
});

test("missing sources become UNKNOWN with guidance, not fake values", () => {
  const b = buildCompanionBrief({}, { now: NOW });
  assert.equal(b.continuity, null);
  assert.ok(b.unknowns.length >= 2);
  for (const u of b.unknowns) assert.ok(u.how.length > 10, "every unknown carries a how-to");
  assert.equal(b.next_step.id, "research");
});

test("installed companion does not propose its own cutover", () => {
  const b = buildCompanionBrief({ ...OBS, build: { short: "9aeddf0f" } }, { now: NOW });
  assert.ok(![b.next_step, ...b.more_decisions].some(d => d.id === "cutover"));
});

test("grounding prompt carries tagged facts, decisions and the no-invention rules", () => {
  const b = buildCompanionBrief(OBS, { now: NOW });
  const g = groundingFacts(b);
  assert.match(g, /\[F1\] \(D\) Node0 is sealed/);
  assert.match(g, /\[D:human0\]/);
  const p = companionSystemPrompt(b);
  assert.match(p, /Never invent/);
  assert.match(p, /Egyptian Arabic/);
  assert.match(p, /Next:/);
});

test("deterministic answer to Mumo's acceptance question lists real blockers and one next step", () => {
  const b = buildCompanionBrief(OBS, { now: NOW });
  const a = deterministicAnswer("What is preventing me from continuing my research, and how should I proceed?", b);
  assert.match(a, /4 things are waiting on you/);
  assert.match(a, /GO GATEWAY-REDIRECT-FAILCLOSED-1A/);
  assert.match(a, /^Next: /m);
});

test("mission lease is a draft and is not activated by this build", () => {
  assert.equal(MISSION_LEASE_DRAFT.activated_by_this_build, false);
  assert.match(MISSION_LEASE_DRAFT.state, /NOT ACTIVE/);
  assert.ok(MISSION_LEASE_DRAFT.never.includes("admit HUMAN-0"));
  assert.match(renderLease(), /NOT ACTIVE/);
});

test("evidence and decisions views render sources and unlock phrases", () => {
  const b = buildCompanionBrief(OBS, { now: NOW });
  assert.match(renderWhy(b), /NODE0_CLOSURE_RECEIPT\.json/);
  assert.match(renderDecisions(b), /GO CUTOVER aaaaaaaa/);
});

test("helpers: duration, part of day, wrap, loopback guard", () => {
  assert.equal(humanDuration(5 * 60000), "5 min");
  assert.equal(humanDuration(26 * 3600_000 + 5 * 60000), "26h 5m");
  assert.equal(humanDuration(72 * 3600_000), "3 days");
  assert.equal(partOfDay(Date.parse("2026-12-05T05:00:00Z")), "morning");
  assert.ok(wrap("a ".repeat(100), 20).split("\n").every(l => l.length <= 20));
  assert.equal(isLoopback("http://127.0.0.1:8080"), true);
  assert.equal(isLoopback("http://example.com"), false);
  assert.equal(isLoopback("not a url"), false);
});

test("companion core stays kernel-pure (no I/O tokens)", () => {
  const src = readFileSync(new URL("../packages/core/src/dema-companion-brief.js", import.meta.url), "utf8");
  for (const t of ["node:fs", "node:net", "node:http", "node:child_process", "fetch"]) assert.equal(src.includes(t), false, t);
});

test("chat body hides raw grounding tags and isolates LTR runs inside Arabic lines", async () => {
  const { formatAnswerLine, stripTags, isArabicLine } = await import("../apps/cli/src/terminal-companion.js");
  assert.equal(stripTags("Re-measure the proof before 03:50 GST [D:rw]."), "Re-measure the proof before 03:50 GST.");
  assert.equal(stripTags("sealed [F1] and healthy [F2]"), "sealed and healthy");
  const en = formatAnswerLine("1. Approve the fix [D:redirect].", 80);
  assert.deepEqual(en, ["1. Approve the fix."]);
  const ar = formatAnswerLine("1. لازم تعيد القياس قبل الساعة 03:50 GST [D:rw].", 60);
  assert.equal(ar.length, 1);
  assert.ok(isArabicLine("لازم تعيد القياس قبل الساعة 03:50 GST"));
  assert.ok(ar[0].includes("\u2067") && ar[0].endsWith("\u2069"), "RTL isolate wraps the line");
  assert.ok(ar[0].includes("\u206603:50 GST\u2069"), "time + zone stay one LTR run");
  assert.ok(!ar[0].includes("[D:rw]"));
  assert.ok(ar[0].startsWith(" "), "Arabic block is right-aligned with leading pad");
});
