// DEMA-RETURN-RECEIPT-CORRESPONDENCE-1A — the six counterexamples from the
// campaign brief, encoded as fixtures BEFORE the fix.
//
// What was wrong when these were written:
//   1. return.js claimed VERIFIED from a non-empty `last_receipt_hash` without
//      opening the receipt it named.
//   2. it carried `attempt_id: state.mission_id` — a mission id standing in for
//      an attempt id, so a result could be attributed to the wrong attempt.
//   3. return-quest-screen.js turned EVERY stored `next_safe_action` into
//      `kind: "resume", requires_consent: false`, i.e. it classified arbitrary
//      stored text as read-only and dropped the consent gate.
//   4. return.js silently took the first season when several existed.
//
// The rule this file enforces: if the owner cannot establish a property, the
// screen says UNKNOWN and exposes the inspection route. It never upgrades an
// absent observation into a verdict.
import test from "node:test";
import assert from "node:assert/strict";

import {
  buildReturnQuestScreen,
  deriveConsentPhrase,
  renderReturnQuestScreen,
} from "../packages/core/src/return-quest-screen.js";
import { receiptFromStore } from "../apps/cli/src/commands/return.js";

const HASH = "sha256:af5cd6a97de98d02c446f3b1fa8ca922a23e59bc9b08a394bd35150da46eff69";

const VERIFIED_CONTINUATION = Object.freeze({
  status: "VERIFIED",
  season_id: "first-return-quest-1a",
  mission_id: "first-light-1a",
  mission_phase: "FIRST_LIGHT_SEALED",
  next_safe_action: "INSPECT_FIRST_LIGHT_PROOF_CARD",
  state_sequence: 1,
  consent_granted: false,
  authority_delta: 0,
});

function storeHarness({ receipts = [], verify, hashOf = () => "aaaa" } = {}) {
  return {
    list: async () => receipts,
    verify: verify ?? (async () => ({ verdict: "VERIFIED" })),
    hashFile: (p) => hashOf(p),
  };
}

// ── FIXTURE 1: nonempty hash, receipt absent ────────────────────────────────
test("C1 a nonempty last_receipt_hash with no matching receipt is UNKNOWN, never VERIFIED", async () => {
  const h = storeHarness({ receipts: [] });
  const r = await receiptFromStore({ demaHome: "/x", state: { last_receipt_hash: HASH }, ...h });
  assert.equal(r.verdict, "UNKNOWN");
  assert.equal(r.reason, "receipt_not_found");
  assert.equal(r.hash, null, "a declared hash that resolves to nothing is not a verified hash");
  assert.match(r.inspect_command, /dema receipts/);
});

test("receipt metadata cannot substitute for independently read bytes", async () => {
  const matching = { path: "/fixture/receipt.json", receipt_hash: HASH, attempt_id: "current" };
  const corruptCatalog = [null, { receipt_hash: HASH }, matching];
  const verify = async () => assert.fail("unmatched or unreadable bytes reached the verifier");
  const state = { last_receipt_hash: HASH };
  for (const list of [async () => corruptCatalog, async () => null, async () => { throw new Error("catalog unavailable"); }]) {
    const r = await receiptFromStore({ state, list, verify, hashFile: () => { throw new Error("missing fixture bytes"); } });
    assert.equal(r.reason, "receipt_not_found");
    assert.equal(r.hash, null);
  }
});

test("empty attempt identifiers and empty verifier replies never confer attribution", async () => {
  const h = storeHarness({ receipts: [{ path: "/fixture/receipt.json", attempt_id: "" }], hashOf: () => HASH.slice(7) });
  const state = { last_receipt_hash: HASH };
  assert.equal((await receiptFromStore({ state, ...h })).reason, "attempt_id_absent");
  const missingVerdict = await receiptFromStore({ state, ...h, verify: async () => null });
  assert.equal(missingVerdict.verification, "UNKNOWN");
  assert.equal(missingVerdict.reason, "receipt_verification_failed");
  assert.equal((await receiptFromStore({ state: null, listSeasons: async () => null })).reason, "mission_receipt_not_bound");
});

// ── FIXTURE 2: receipt exists but its attempt ≠ the mission attempt ─────────
test("C2 attempt_id comes from the receipt, never from the mission id", async () => {
  const h = storeHarness({
    receipts: [{ path: "/x/receipts/r1.json", receipt_id: "r1", attempt_id: "attempt-7f3" }],
    hashOf: () => HASH.replace(/^sha256:/, ""),
    verify: async () => ({ verdict: "VERIFIED" }),
  });
  const r = await receiptFromStore({
    demaHome: "/x",
    state: { last_receipt_hash: HASH, mission_id: "first-light-1a" },
    expectedAttemptId: "attempt-7f3",
    ...h,
  });
  assert.equal(r.verdict, "VERIFIED");
  assert.equal(r.attempt_id, "attempt-7f3");
  assert.notEqual(r.attempt_id, "first-light-1a", "mission id must never stand in for an attempt id");
});

test("a hash-matching and verified receipt for the wrong attempt stays UNKNOWN", async () => {
  const h = storeHarness({
    receipts: [{ path: "/x/receipts/r1.json", attempt_id: "attempt-other" }],
    hashOf: () => HASH.replace(/^sha256:/, ""),
  });
  const r = await receiptFromStore({
    state: { last_receipt_hash: HASH, mission_id: "first-light-1a" },
    expectedAttemptId: "attempt-selected",
    ...h,
  });
  assert.equal(r.verdict, "UNKNOWN");
  assert.equal(r.reason, "receipt_attempt_mismatch");
  assert.equal(r.hash, null);
});

test("a verified receipt without an independent expected attempt stays UNKNOWN", async () => {
  const r = await receiptFromStore({
    state: { last_receipt_hash: HASH, mission_id: "first-light-1a" },
    ...storeHarness({
      receipts: [{ path: "/x/receipts/r1.json", attempt_id: "attempt-7f3" }],
      hashOf: () => HASH.replace(/^sha256:/, ""),
    }),
  });
  assert.equal(r.reason, "expected_attempt_unbound");
  assert.equal(r.hash, null);
});

test("C2b a receipt with no attempt id is UNKNOWN — attribution is a property, not a guess", async () => {
  const h = storeHarness({
    receipts: [{ path: "/x/receipts/r1.json", receipt_id: "r1" }],
    hashOf: () => HASH.replace(/^sha256:/, ""),
    verify: async () => ({ verdict: "VERIFIED" }),
  });
  const r = await receiptFromStore({ demaHome: "/x", state: { last_receipt_hash: HASH }, ...h });
  assert.equal(r.verdict, "UNKNOWN");
  assert.equal(r.reason, "attempt_id_absent");
});

// ── FIXTURE 3: receipt exists, verification failed or unavailable ──────────
test("C3 a receipt whose verification is not VERIFIED stays UNKNOWN", async () => {
  for (const verdict of ["FAILED", "INVALID", "UNAVAILABLE"]) {
    const h = storeHarness({
      receipts: [{ path: "/x/receipts/r1.json", receipt_id: "r1", attempt_id: "a1" }],
      hashOf: () => HASH.replace(/^sha256:/, ""),
      verify: async () => ({ verdict }),
    });
    const r = await receiptFromStore({ demaHome: "/x", state: { last_receipt_hash: HASH }, ...h });
    assert.equal(r.verdict, "UNKNOWN", verdict);
    assert.equal(r.reason, "receipt_verification_failed");
    assert.match(r.inspect_command, /dema mission verify/);
  }
});

test("C3b a verifier that throws leaves the outcome UNKNOWN, not VERIFIED", async () => {
  const h = storeHarness({
    receipts: [{ path: "/x/receipts/r1.json", receipt_id: "r1", attempt_id: "a1" }],
    hashOf: () => HASH.replace(/^sha256:/, ""),
    verify: async () => {
      throw new Error("verifier unavailable");
    },
  });
  const r = await receiptFromStore({ demaHome: "/x", state: { last_receipt_hash: HASH }, ...h });
  assert.equal(r.verdict, "UNKNOWN");
  assert.equal(r.reason, "verification_owner_unavailable");
});

// ── FIXTURE 4: several seasons, no canonical selection ─────────────────────
test("C4 more than one season with no explicit selection is not silently resolved", async () => {
  const r = await receiptFromStore({ demaHome: "/x", state: null, listSeasons: async () => ["a", "b"] });
  assert.equal(r.verdict, "UNKNOWN");
  assert.equal(r.reason, "season_selection_required");
});

// ── FIXTURE 5: the next action is NOT automatically read-only ──────────────
test("C5 a stored action whose classification is unknown requires consent", () => {
  const m = buildReturnQuestScreen({ continuation: VERIFIED_CONTINUATION, receipt: null });
  assert.equal(m.primary_action.requires_consent, true, "an unclassified action is not read-only");
  assert.equal(m.primary_action.kind, "consent_required");
  assert.equal(m.primary_action.consent_phrase, null, "classification is required before offering a phrase");
  assert.match(m.primary_action.label, /permissions are unknown/);
});

test("C5b a classifier that says read_only keeps the consent gate closed and opens no phrase", () => {
  const m = buildReturnQuestScreen({
    continuation: VERIFIED_CONTINUATION,
    receipt: null,
    classify_action: () => ({ kind: "read_only", why: "fixture: inspect-only action" }),
  });
  assert.equal(m.primary_action.requires_consent, false);
  assert.equal(m.primary_action.kind, "resume");
  assert.equal(m.primary_action.consent_phrase, null);
  assert.match(m.primary_action.why, /inspect-only/);
});

test("C5c a classifier that says consequential still requires consent", () => {
  const m = buildReturnQuestScreen({
    continuation: VERIFIED_CONTINUATION,
    receipt: null,
    classify_action: () => ({ kind: "consequential", why: "fixture" }),
  });
  assert.equal(m.primary_action.requires_consent, true);
  assert.equal(m.primary_action.kind, "consent_required");
});

// ── FIXTURE 6: blocked continuation with a verified explanation ────────────
test("C6 a blocked continuation is explained and offers inspection, never continuation", () => {
  const m = buildReturnQuestScreen({
    continuation: {
      status: "BLOCKED",
      reason: "season_head_unverifiable",
      season_id: "first-return-quest-1a",
      authority_delta: 0,
    },
    receipt: null,
  });
  assert.equal(m.primary_action.kind, "inspect");
  assert.equal(m.primary_action.requires_consent, false);
  assert.equal(m.hold.code, "CONTINUATION_BLOCKED");
  assert.match(m.hold.why, /season_head_unverifiable/);
  assert.ok(m.hold.inspect.length > 0);
  const text = renderReturnQuestScreen(m, { noColor: true });
  assert.doesNotMatch(text, /Continue the canonical mission/);
});
