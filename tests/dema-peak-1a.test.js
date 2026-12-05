// PEAK-1A spearpoint (red first): (1) a "Next:" line never tells Mumo to type a GO here as if that ran it;
// the phrase stays exact and the wording says only he records it with its owner. (2) The pack makes the
// three remaining awareness facts reachable: his name, BIZRA = ecosystem / Dema = door / بذرة = seed,
// and the exact list of effects that need his GO.
import test from "node:test";
import assert from "node:assert/strict";
import { claimFilter } from "../packages/core/src/dema-companion-truth-gate.js";
import { buildAnswerMessages } from "../apps/cli/src/companion-prompt.js";
import { loadPack } from "../apps/cli/src/companion-pack.js";
import { buildCompanionBrief } from "../packages/core/src/dema-companion-brief.js";

const GO = "GO NODE0-REMOTE-WRITE-REMEASURE";
test("'by typing GO' / 'provide the unlock phrase' becomes owner-only wording; the phrase stays exact", () => {
  for (const line of [
    `Next: Re-measure the no-outside-write proof before 03:50 GST by typing "${GO}".`,
    `Next: Provide the unlock phrase ${GO}.`,
    `To proceed with the most urgent task, you can provide the unlock phrase "${GO}".`,
    `Next: Type ${GO} to re-measure.`,
  ]) {
    const out = claimFilter(line).text;
    assert.doesNotMatch(out, /\b(by typing|provide the unlock phrase|you can provide|Type GO)\b/i, out);
    assert.ok(out.includes(GO), out);
    assert.match(out, /only you can record/i, out);
    assert.doesNotMatch(out, /: —|  /, out);
  }
  const ar = claimFilter(`الخطوة الجاية: اكتب "${GO}" عشان نعيد القياس.`).text;
  assert.ok(ar.includes(GO), ar);
  assert.match(ar, /انت بس اللي تقدر تسجّل/, ar);
  assert.doesNotMatch(ar, /اكتب "GO/, ar);
});

test("owner-only sentences and ordinary text are left alone", () => {
  for (const ok of [`Only you can record "${GO}" with its owner; typing it here does not run it.`, "Next: Carry on with your research.", "You typed GO SEAL NODE0 earlier."]) {
    assert.equal(claimFilter(ok).text, ok);
  }
});

const pack = loadPack({ fresh: true });
const brief = buildCompanionBrief({}, { now: Date.parse("2026-12-05T23:30:00Z") });
test("identity, door/seed and the GO list are in the always-on context", () => {
  const sys = buildAnswerMessages("Who am I to you?", brief, [], { pack }).messages[0].content;
  assert.match(sys, /call him by name: Mumo/i);
  assert.match(sys, /BIZRA is the ecosystem\. Dema is the door\./);
  assert.match(sys, /seed/i);
  const go = pack.facts.find(f => f.id === "core.needsgo");
  assert.ok(go, "core.needsgo fact exists");
  for (const k of ["GO CUTOVER", "GO DEMA-ALWAYS-ON-1A", "GO NODE0-REMOTE-WRITE-REMEASURE", "GO NODE0-DATA-MOUNT-ORDER-1A", "install"]) assert.ok(go.text.includes(k), k);
  assert.equal(pack.ok, true, "manifest still verifies");
});
