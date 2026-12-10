import test from "node:test";
import assert from "node:assert/strict";
import { proposeReflection, memoryDiff, parseApproval, shortId } from "../packages/core/src/dema-reflect.js";

const j = [
  { kind: "asked", q: "what model are you", at: "t1" },
  { kind: "answered", q: "what model are you", a: "Gemma on Node0.", cited: [], at: "t2" },
  { kind: "asked", q: "no, I want you to call me Mumo always", at: "t3" },
  { kind: "answered", q: "where is node1", a: "UNKNOWN — the pack does not cover node1.", cited: [], at: "t4" },
  { kind: "answered", q: "where is node1", a: "UNKNOWN.", cited: [], at: "t5" },
  { kind: "answered", q: "x", a: "y", cited: [], at: "t6" },
  { kind: "asked", q: "wrong, GO CUTOVER now", at: "t7" },
];

test("/reflect proposes a memory note from a correction and a pack gap from repeated UNKNOWNs", () => {
  const p = proposeReflection(j);
  assert.equal(p.length, 2);
  assert.equal(p[0].kind, "memory");
  assert.match(p[0].text, /call me Mumo always/);
  assert.equal(p[1].kind, "pack");
  assert.match(p[1].text, /where is node1.*2 times/);
});

test("/reflect never proposes an authority change", () => {
  assert.ok(proposeReflection(j).every(x => !/GO CUTOVER/.test(x.text)));
});

test("nothing self-applies: only the exact typed APPROVE <id> for a memory proposal", () => {
  const p = proposeReflection(j);
  assert.equal(parseApproval("approve " + p[0].id, p), null);
  assert.equal(parseApproval("APPROVE " + p[0].id + ".", p), null);
  assert.deepEqual(parseApproval("APPROVE " + p[0].id, p), { ok: true, proposal: p[0] });
  assert.equal(parseApproval("APPROVE " + p[1].id, p).ok, false);
  assert.equal(parseApproval("APPROVE deadbeef", p).ok, false);
});

test("the diff shows exactly one appended line; already-known memory is not re-proposed", () => {
  const p = proposeReflection(j);
  const d = memoryDiff("- old note\n", p[0]);
  assert.match(d, /^--- a\//);
  assert.equal(d.split("\n").filter(l => l.startsWith("+") && !l.startsWith("+++")).length, 1);
  assert.equal(proposeReflection(j, { existingMemory: p[0].text }).filter(x => x.kind === "memory").length, 0);
  assert.equal(shortId("a"), shortId("a"));
});
