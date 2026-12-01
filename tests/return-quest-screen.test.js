// DEMA-RETURN-QUEST-TUI-1A — the Workshop Return Quest screen.
//
// The screen answers four questions and nothing else:
//   where was I?            (season + mission identity)
//   what is actually true?  (last verified receipt, or UNKNOWN with an
//                            inspection route — never a blind retry)
//   what may I do now?      (exactly ONE primary action)
//   why am I seeing this?   (every hold/refusal carries its reason)
//
// Two invariants are load-bearing and are asserted here rather than described:
//   1. `Enter` opens REVIEW. It never grants consent. Consent is an exact
//      string, evaluated by a separate pure function.
//   2. An unknown outcome offers INSPECTION. It never offers a retry, because
//      re-running an effect whose outcome is unknown is how a duplicate
//      happens.
import test from "node:test";
import assert from "node:assert/strict";

import {
  RETURN_QUEST_SCREEN_SCHEMA,
  buildReturnQuestScreen,
  deriveConsentPhrase,
  evaluateConsent,
  explainWhyVisible,
  renderReturnQuestScreen,
} from "../packages/core/src/return-quest-screen.js";

const VERIFIED_CONTINUATION = Object.freeze({
  status: "VERIFIED",
  truth_label: "SEASON_HEAD_VERIFIED",
  season_id: "first-return-quest-1a",
  mission_id: "first-light-1a",
  mission_phase: "FIRST_LIGHT_SEALED",
  next_safe_action: "INSPECT_FIRST_LIGHT_PROOF_CARD",
  state_sequence: 1,
  state_hash: "sha256:720a098ff54429269c212a62710d916041c99b3e30edf7a2dc5ea312c1a20c31",
  receipt_verified: true,
  consent_granted: false,
  authority_delta: 0,
});

const VERIFIED_RECEIPT = Object.freeze({
  verdict: "VERIFIED",
  hash: "sha256:af5cd6a97de98d02c446f3b1fa8ca922a23e59bc9b08a394bd35150da46eff69",
  attempt_id: "attempt-first-light-1a",
});

function ctxWith(overrides = {}) {
  return {
    dema_home: "/nonexistent",
    continuation: VERIFIED_CONTINUATION,
    mission: null,
    receipt: VERIFIED_RECEIPT,
    pending_consent: [],
    now: new Date("2026-11-29T08:00:00Z"),
    ...overrides,
  };
}

test("RQ-01 verified return names the season, the mission and the state", () => {
  const m = buildReturnQuestScreen(ctxWith());
  assert.equal(m.schema, RETURN_QUEST_SCREEN_SCHEMA);
  assert.equal(m.season.id, "first-return-quest-1a");
  assert.equal(m.season.state_sequence, 1);
  assert.equal(m.mission.id, "first-light-1a");
  assert.equal(m.mission.phase, "FIRST_LIGHT_SEALED");
  assert.equal(m.continuity.status, "VERIFIED");
});

test("RQ-02 a verified receipt is shown by its exact hash", () => {
  const m = buildReturnQuestScreen(ctxWith());
  assert.equal(m.last_verified_receipt.state, "VERIFIED");
  assert.equal(m.last_verified_receipt.hash, VERIFIED_RECEIPT.hash);
});

test("RQ-03 an unverified receipt is UNKNOWN and offers inspection, never retry", () => {
  const m = buildReturnQuestScreen(
    ctxWith({ receipt: { verdict: "UNKNOWN", reason: "receipt_not_found" } }),
  );
  assert.equal(m.last_verified_receipt.state, "UNKNOWN");
  assert.equal(m.last_verified_receipt.reason, "receipt_not_found");
  assert.match(m.last_verified_receipt.inspect_command, /dema receipts/);
  assert.equal(m.last_verified_receipt.retry_command, undefined);
  assert.doesNotMatch(JSON.stringify(m), /retry/i);
});

test("RQ-04 exactly one primary action, and it is the admitted one", () => {
  const m = buildReturnQuestScreen(
    ctxWith({
      // Contract change (receipt correspondence): the store's next action is
      // DATA. It is read-only only when its owner says so.
      classify_action: () => ({ kind: "read_only", why: "fixture: inspect-only" }),
    }),
  );
  assert.equal(m.primary_action.kind, "resume");
  assert.equal(m.primary_action.requires_consent, false);
  assert.equal(m.primary_action.consent_phrase, null);
  assert.equal(m.secondary_actions.length, 0);
});

test("RQ-05 a contradictory continuation asks for inspection, not continuation", () => {
  const m = buildReturnQuestScreen(
    ctxWith({
      continuation: {
        status: "CONTRADICTION",
        reason: "season_ambiguous",
        contradictions: [{ reason: "season_ambiguous" }],
        season_id: "first-return-quest-1a",
        authority_delta: 0,
      },
      receipt: null,
    }),
  );
  assert.equal(m.primary_action.id, "INSPECT_SEASON");
  assert.equal(m.primary_action.kind, "inspect");
  assert.match(explainWhyVisible(m).join("\n"), /ambiguous/);
});

test("RQ-06 a blocked continuation carries its own explanation", () => {
  const m = buildReturnQuestScreen(
    ctxWith({
      continuation: {
        status: "BLOCKED",
        reason: "season_head_unreadable",
        season_id: "first-return-quest-1a",
        authority_delta: 0,
      },
      receipt: null,
    }),
  );
  assert.equal(m.hold.code, "CONTINUATION_BLOCKED");
  assert.match(m.hold.why, /season_head_unreadable/);
  assert.ok(m.hold.inspect.length > 0);
});

test("RQ-07 nothing in the screen grants consent or claims an effect", () => {
  const m = buildReturnQuestScreen(ctxWith());
  assert.equal(m.boundary.consent_granted, false);
  assert.equal(m.boundary.executed, false);
  assert.equal(m.boundary.authority_delta, 0);
  assert.equal(m.boundary.model_invocation, false);
  assert.equal(m.boundary.network, false);
  assert.equal(m.boundary.writes, false);
});

test("RQ-08 render is deterministic and width-stable", () => {
  const m = buildReturnQuestScreen(ctxWith());
  const a = renderReturnQuestScreen(m, { noColor: true, width: 72 });
  const b = renderReturnQuestScreen(m, { noColor: true, width: 72 });
  assert.equal(a, b);
  for (const line of a.split("\n")) assert.ok(line.length <= 72, line);
  assert.match(a, /first-return-quest-1a/);
  assert.match(a, /Mission executed|Continue|Enter/);
});

test("RQ-09 no-color render contains no ANSI escape", () => {
  const m = buildReturnQuestScreen(ctxWith());
  assert.doesNotMatch(renderReturnQuestScreen(m, { noColor: true }), /\u001b\[/);
});

test("RQ-10 consent is exact: a near miss is refused", () => {
  const phrase = deriveConsentPhrase({
    action_id: "INSPECT_FIRST_LIGHT_PROOF_CARD",
    season_id: "first-return-quest-1a",
  });
  assert.equal(
    phrase,
    "GO: run INSPECT_FIRST_LIGHT_PROOF_CARD for season first-return-quest-1a",
  );
  assert.equal(evaluateConsent({ phrase, expected: phrase }).admitted, true);
  for (const near of [phrase.toLowerCase(), `${phrase} `, phrase.replace("GO:", "go:"), "yes"]) {
    const v = evaluateConsent({ phrase: near, expected: phrase });
    assert.equal(v.admitted, false, `near miss admitted: ${JSON.stringify(near)}`);
    assert.equal(v.reason, "phrase_mismatch");
  }
  assert.equal(evaluateConsent({ phrase: null, expected: phrase }).reason, "phrase_absent");
});

test("RQ-11 a pending consent is surfaced as a hold with its phrase, not as an action", () => {
  const m = buildReturnQuestScreen(
    ctxWith({
      pending_consent: [{ phrase: "GO: do the thing", scope: "bounded" }],
      classify_action: () => ({ kind: "read_only", why: "fixture: inspect-only" }),
    }),
  );
  assert.equal(m.primary_action.kind, "resume", "a hold never becomes the primary action");
  assert.equal(m.hold.code, "PENDING_CONSENT");
  assert.match(m.hold.why, /GO: do the thing/);
});

test("RQ-12 the screen is pure: no clock, no fs, no network in the kernel", async () => {
  const src = await import("node:fs/promises").then((fs) =>
    fs.readFile(new URL("../packages/core/src/return-quest-screen.js", import.meta.url), "utf8"),
  );
  for (const forbidden of ["node:fs", "node:net", "node:http", "node:child_process", "Date.now()", "process.env"]) {
    assert.ok(!src.includes(forbidden), `kernel must not use ${forbidden}`);
  }
});

test("Workshop wraps saved citations and shows historical source hashes as immutable data", () => {
  const hashes = ["sha256:" + "a".repeat(64)];
  const model = buildReturnQuestScreen({ savedAnswer: {
    ok: true, answer: "first\x1b[31m red\x1b[0m\u2028 result " + "abc ".repeat(40),
    source_refs: ["source.md"], source_hashes: hashes,
  } });
  hashes[0] = "changed";
  assert.ok(Object.isFrozen(model.saved_answer));
  assert.ok(Object.isFrozen(model.saved_answer.source_refs));
  const text = renderReturnQuestScreen(model, { width: 30 });
  assert.match(text, /first red result/);
  assert.doesNotMatch(text, /changed|\[31m|\u2028/);
  assert.ok(text.split("\n").every(line => line.length <= 30));
});
