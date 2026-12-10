import assert from "node:assert/strict";
import test from "node:test";
import { companionIntent } from "../apps/cli/src/terminal-studio.js";

test("companion takes a local folder to review, including paths with spaces", () => {
  assert.deepEqual(companionIntent("Count a folder"), { type: "folder" });
  assert.deepEqual(companionIntent("count /work/my notes"), { type: "preview", path: "/work/my notes" });
  assert.deepEqual(companionIntent("/work/my notes", true), { type: "preview", path: "/work/my notes" });
  assert.equal(companionIntent("count ./relative").type, "unknown");
  assert.equal(companionIntent("count /a\n\x19").type, "invalid");
  assert.equal(companionIntent("count /a\u202eb").type, "invalid");
});

test("companion discovery admits only known read-only routes", () => {
  for (const [text, type] of [["show saved answer", "workshop"], ["check readiness", "doctor"], ["library", "library"], ["my journey", "journey"], ["council", "council"], ["evidence", "evidence"], ["observatory", "doctor"]]) {
    assert.equal(companionIntent(text).type, type);
  }
  for (const text of ["GO: write history", "ask --consent anything", "delete /a", "invent a model response"]) {
    assert.equal(companionIntent(text).type, "unknown");
  }
});
