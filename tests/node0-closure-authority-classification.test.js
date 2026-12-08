// Red-first: the closure-authority scan must flag DERIVATION, not mention.
//
// Measured 2026-12-08: the merged candidate reported three producers when one
// exists — a UI label map and two boolean projections. A gate that counts a
// label as an authority is not protecting the ledger, it is protecting a regex.
import test from "node:test";
import assert from "node:assert/strict";

import { classifiesAsClosureProducer } from "../scripts/review/node0-closure-invariants-check.mjs";

test("RED-shape: a label map is not a closure producer", () => {
  assert.equal(classifiesAsClosureProducer('const labels = { node0_closed: "Node0 closed", remote_write: "x" };'), false);
});

test("RED-shape: projecting an existing boolean is not a producer", () => {
  assert.equal(classifiesAsClosureProducer("return { node0_closed: trustData && p.closure.closed ? p.closure.closed : U };"), false);
  assert.equal(classifiesAsClosureProducer('{ node0_closed: obs.closure ? obs.closure.closed : "unknown" }'), false);
});

test("GREEN-shape: a hardcoded verdict IS a producer", () => {
  assert.equal(classifiesAsClosureProducer("return { node0_closed: true };"), true);
  assert.equal(classifiesAsClosureProducer("const r = { node0_closed: false };"), true);
});

test("GREEN-shape: a computed verdict IS a producer", () => {
  assert.equal(classifiesAsClosureProducer('node0_closed: satisfied === 10, verdict: "CLOSED"'), true);
  assert.equal(classifiesAsClosureProducer("node0_closed: evaluate(readout).verdict === 'CLOSED'"), true);
});

test("the owner's own shape — a bare derived identifier — is a producer", () => {
  assert.equal(classifiesAsClosureProducer("const report = {\n  verdict: v,\n  node0_closed: closed,\n};"), true);
});

test("a read of report.node0_closed is neither producer nor label", () => {
  assert.equal(classifiesAsClosureProducer("if (report.node0_closed) console.log('closed');"), false);
});
