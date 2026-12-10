import test from "node:test";
import assert from "node:assert/strict";
import { sha256, stableStringify } from "../packages/consent/src/consent-common.js";

import {
  planDemaStand,
  buildDemaStandPayload,
  verifyDemaStand,
  runDemaStand,
  evaluateAccmQuorum,
  evaluateAccmHysteresis,
  DEMA_STAND_SCHEMA,
  DEMA_STAND_TRUTH_LABEL,
  DEMA_STAND_GO_PHRASE,
} from "../packages/core/src/dema-stand.js";
import {
  runDemaStandCheck,
  DEMA_STAND_CANONICAL_FIXTURE,
} from "../scripts/review/dema-stand-check.mjs";

const FIXTURE = DEMA_STAND_CANONICAL_FIXTURE;

function fixtureWith(overrides = {}) {
  return { ...structuredClone(FIXTURE), ...overrides };
}

// ---------------------------------------------------------------------------
// Scaffold proof contract
// ---------------------------------------------------------------------------

test("plan is fail-closed without the exact consent phrase", () => {
  const plan = planDemaStand({ consent: "wrong", input: fixtureWith() });
  assert.equal(plan.eligible, false);
  assert.ok(plan.blocked_by.includes("consent_phrase_mismatch"));
});

test("plan is eligible with exact consent and well-formed input", () => {
  const plan = planDemaStand({ consent: DEMA_STAND_GO_PHRASE, input: fixtureWith() });
  assert.equal(plan.eligible, true, plan.blocked_by.join(", "));
});

test("payload is content-addressed and carries an all-false boundary", () => {
  const payload = buildDemaStandPayload(fixtureWith());
  assert.equal(payload.schema, DEMA_STAND_SCHEMA);
  assert.equal(payload.truth_label, DEMA_STAND_TRUTH_LABEL);
  assert.match(payload.content_hash, /^sha256:[0-9a-f]{64}$/);
  for (const [key, value] of Object.entries(payload.boundary)) {
    assert.equal(value, false, `boundary.${key} must be false`);
  }
});

test("verify accepts a freshly built payload", () => {
  const payload = buildDemaStandPayload(fixtureWith());
  assert.equal(verifyDemaStand(payload).ok, true);
});

test("verify rejects a tampered content_hash", () => {
  const payload = buildDemaStandPayload(fixtureWith());
  const tampered = { ...payload, content_hash: `sha256:${"0".repeat(64)}` };
  assert.equal(verifyDemaStand(tampered).ok, false);
});

test("verify rejects a field change that did not update the content_hash", () => {
  const payload = buildDemaStandPayload(fixtureWith());
  const forged = { ...payload, truth_label: "FORGED" };
  assert.equal(verifyDemaStand(forged).ok, false);
});

test("verify re-derives from raw input: forged derived field + recomputed hash still rejected", () => {
  // Harder launder: swap the derived next_action for a valid-shaped impostor AND
  // recompute the outer hash so the payload is internally consistent. The
  // verifier must rebuild from the embedded raw input and catch the mismatch.
  const payload = buildDemaStandPayload(fixtureWith());
  const { content_hash: _drop, ...body } = payload;
  body.next_action = { id: "impostor", label: "Do something else", command: null, lens: null };
  const laundered = {
    ...body,
    content_hash: `sha256:${sha256(stableStringify(body))}`,
  };
  const verdict = verifyDemaStand(laundered);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason_code, "derived_fields_mismatch");
});

test("review gate closes the loop: build -> verify -> tamper-reject", () => {
  const result = runDemaStandCheck();
  assert.equal(result.ok, true, result.blocked_by?.join(", "));
  assert.equal(result.schema, DEMA_STAND_SCHEMA);
  assert.equal(result.truth_label, DEMA_STAND_TRUTH_LABEL);
});

test("orchestrator boundary stays all-false (no execution authority)", () => {
  const result = runDemaStand({ consent: DEMA_STAND_GO_PHRASE, input: fixtureWith() });
  assert.equal(result.ok, true, result.blocked_by?.join(", "));
  assert.equal(result.boundary.execution_allowed, false);
  assert.equal(result.boundary.live_execution_performed, false);
});

// ---------------------------------------------------------------------------
// STAND domain: standing card, FDE lens, one next action, drain, stale, orbit
// ---------------------------------------------------------------------------

test("clean state with no blockers yields CLEAR lens and the all-clear single action", () => {
  const payload = buildDemaStandPayload(fixtureWith({ blockers: [] }));
  assert.equal(payload.fde.lens, "CLEAR");
  assert.equal(payload.standing.tree_clean, true);
  assert.equal(payload.standing.stale_proof, false);
  assert.equal(payload.next_action.id, "all_clear_pick_next_slice");
});

test("dirty tree wins over blockers: one next action is resolve_dirty_tree", () => {
  const fixture = fixtureWith();
  fixture.git.dirty_files = 3;
  const payload = buildDemaStandPayload(fixture);
  assert.equal(payload.standing.tree_clean, false);
  assert.equal(payload.next_action.id, "resolve_dirty_tree");
  assert.match(payload.next_action.label, /3 dirty file/);
});

test("failing gates outrank everything, including a dirty tree", () => {
  const fixture = fixtureWith();
  fixture.git.dirty_files = 2;
  fixture.gates.test.status = "fail";
  const payload = buildDemaStandPayload(fixture);
  assert.equal(payload.next_action.id, "fix_failing_gates");
  assert.equal(payload.next_action.command, "npm test && npm run check");
  assert.deepEqual(payload.standing.failing_gates, ["test"]);
});

test("stale proof detection: old or missing gate logs trigger rerun_gates", () => {
  const aged = fixtureWith();
  aged.gates.test.age_hours = 48;
  const agedPayload = buildDemaStandPayload(aged);
  assert.equal(agedPayload.standing.stale_proof, true);
  assert.ok(agedPayload.standing.stale_reasons.includes("test_gate_log_older_than_24h"));
  assert.equal(agedPayload.next_action.id, "rerun_gates");

  const missing = fixtureWith();
  missing.gates.check.status = "missing";
  const missingPayload = buildDemaStandPayload(missing);
  assert.ok(missingPayload.standing.stale_reasons.includes("check_gate_log_missing"));
  assert.equal(missingPayload.next_action.id, "rerun_gates");
});

test("OUTWARD billing blocker surfaces when it is the only open lens", () => {
  const payload = buildDemaStandPayload(
    fixtureWith({
      blockers: [
        { id: "github-billing", lens: "OUTWARD", label: "GitHub billing blocks the remote CI lane" },
      ],
    }),
  );
  assert.equal(payload.fde.lens, "OUTWARD");
  assert.equal(payload.next_action.id, "address_outward_blocker");
  assert.match(payload.next_action.label, /billing/);
});

test("AUTHORITY blocker outranks OUTWARD and ECONOMIC in the ladder", () => {
  const payload = buildDemaStandPayload(fixtureWith());
  assert.equal(payload.fde.lens, "MIXED");
  assert.equal(payload.next_action.id, "clear_authority_gate");
  assert.equal(payload.next_action.lens, "AUTHORITY");
  assert.match(payload.next_action.label, /operator-only/);
});

test("ECONOMIC lens never yields a mint action — economy stays blocked", () => {
  const payload = buildDemaStandPayload(
    fixtureWith({
      blockers: [
        { id: "mint-blocked", lens: "ECONOMIC", label: "Token mint stays blocked until verified impact" },
      ],
    }),
  );
  assert.equal(payload.next_action.id, "economy_stays_blocked");
  assert.equal(payload.next_action.command, null);
  assert.match(payload.next_action.label, /no mint/);
});

test("exactly one next action: a single object, never a list", () => {
  const payload = buildDemaStandPayload(fixtureWith());
  assert.equal(Array.isArray(payload.next_action), false);
  assert.equal(typeof payload.next_action, "object");
  assert.equal(typeof payload.next_action.id, "string");
  assert.equal(typeof payload.next_action.label, "string");
});

test("drain metric is declared, never inferred: less/same/more recorded verbatim", () => {
  for (const value of ["less", "same", "more"]) {
    const payload = buildDemaStandPayload(fixtureWith({ drain: value }));
    assert.equal(payload.drain.declared, value);
    assert.equal(payload.drain.status, "declared");
  }
  const undeclared = buildDemaStandPayload(fixtureWith({ drain: null }));
  assert.equal(undeclared.drain.declared, null);
  assert.equal(undeclared.drain.status, "not_declared");
  const plan = planDemaStand({
    consent: DEMA_STAND_GO_PHRASE,
    input: fixtureWith({ drain: "tired" }),
  });
  assert.equal(plan.eligible, false);
  assert.ok(plan.blocked_by.includes("drain_value_invalid"));
});

test("orbit warning fires on 3+ docs-only commits while blockers stay open", () => {
  const docsOnly = [
    { sha: "aaa", kind: "docs" },
    { sha: "bbb", kind: "docs" },
    { sha: "ccc", kind: "docs" },
  ];
  const orbiting = buildDemaStandPayload(fixtureWith({ recent_commits: docsOnly }));
  assert.equal(orbiting.orbit.warning, true);
  assert.match(orbiting.orbit.reason, /docs-only/);

  const noBlockers = buildDemaStandPayload(
    fixtureWith({ recent_commits: docsOnly, blockers: [] }),
  );
  assert.equal(noBlockers.orbit.warning, false);

  const mixedWork = buildDemaStandPayload(fixtureWith());
  assert.equal(mixedWork.orbit.warning, false);
});

test("malformed evidence fails closed with named blocks", () => {
  const badLens = planDemaStand({
    consent: DEMA_STAND_GO_PHRASE,
    input: fixtureWith({ blockers: [{ id: "x", lens: "SIDEWAYS", label: "y" }] }),
  });
  assert.equal(badLens.eligible, false);
  assert.ok(badLens.blocked_by.includes("blocker_0_lens_invalid"));

  const badGit = planDemaStand({
    consent: DEMA_STAND_GO_PHRASE,
    input: fixtureWith({ git: { head: "", branch: "b", dirty_files: -1 } }),
  });
  assert.equal(badGit.eligible, false);
  assert.ok(badGit.blocked_by.includes("git_head_required"));
  assert.ok(badGit.blocked_by.includes("git_dirty_files_invalid"));

  const rejected = buildDemaStandPayload({ nope: true });
  assert.equal(rejected.rejected, true);
  assert.equal(verifyDemaStand(rejected).ok, false);

  const deepInvalid = planDemaStand({
    consent: DEMA_STAND_GO_PHRASE,
    input: {
      observed_at_iso: "",
      git: null,
      gates: null,
      blockers: "not-array",
      recent_commits: "not-array",
    },
  });
  assert.equal(deepInvalid.eligible, false);

  const badGatesAndCommits = planDemaStand({
    consent: DEMA_STAND_GO_PHRASE,
    input: {
      observed_at_iso: "2026-07-03T08:00:00Z",
      git: { head: "abc", branch: "", dirty_files: 0, ahead: -1 },
      gates: {
        test: { status: "bogus", age_hours: -1, tests_total: -1 },
        check: null,
      },
      blockers: [null],
      recent_commits: [null, { sha: "abc", kind: "bogus" }],
    },
  });
  assert.equal(badGatesAndCommits.eligible, false);

  // INWARD blocker ladder branch
  const inwardOnly = buildDemaStandPayload(
    fixtureWith({
      blockers: [{ id: "inw-1", lens: "INWARD", label: "Fix inward unit" }],
    }),
  );
  assert.equal(inwardOnly.next_action.id, "close_inward_blocker");

  // verifyDemaStand edge branches
  assert.equal(verifyDemaStand(null).reason_code, "payload_not_object");
  assert.equal(
    verifyDemaStand({ schema: "wrong" }).reason_code,
    "schema_mismatch",
  );
  assert.equal(
    verifyDemaStand({
      schema: DEMA_STAND_SCHEMA,
      truth_label: "wrong",
    }).reason_code,
    "truth_label_mismatch",
  );
  assert.equal(
    verifyDemaStand({
      schema: DEMA_STAND_SCHEMA,
      truth_label: DEMA_STAND_TRUTH_LABEL,
      content_hash: null,
    }).reason_code,
    "content_hash_missing",
  );
  const validPayload = buildDemaStandPayload(fixtureWith());
  const badBound = {
    ...validPayload,
    boundary: { ...validPayload.boundary, execution_allowed: true },
  };
  const { content_hash: _h, ...badBoundBody } = badBound;
  badBound.content_hash = `sha256:${sha256(stableStringify(badBoundBody))}`;
  assert.equal(
    verifyDemaStand(badBound).reason_code,
    "boundary_not_false:execution_allowed",
  );
  const refusedRun = runDemaStand({ consent: "no", input: null });
  assert.equal(refusedRun.ok, false);
});

test("no live-autonomy claim anywhere in the payload prose", () => {
  const payload = buildDemaStandPayload(fixtureWith());
  const prose = JSON.stringify(payload.what_this_proves) + JSON.stringify(payload.what_this_does_not_prove);
  assert.match(prose, /does not prove live autonomy|no live autonomy|not.*live autonomy/i);
});

test("S3* decay and veto: stale gate failures are vetoed from failing_gates and cannot outrank fresh dirty-tree or rerun evidence", () => {
  const staleDirty = fixtureWith({ blockers: [] });
  staleDirty.git.dirty_files = 192;
  staleDirty.gates.test.status = "fail";
  staleDirty.gates.test.age_hours = 759;
  staleDirty.gates.check.status = "fail";
  staleDirty.gates.check.age_hours = 1291;
  const dirtyPayload = buildDemaStandPayload(staleDirty);
  assert.deepEqual(dirtyPayload.standing.failing_gates, []);
  assert.equal(dirtyPayload.standing.stale_proof, true);
  assert.ok(dirtyPayload.standing.stale_reasons.includes("test_gate_fail_stale_vetoed"));
  assert.ok(dirtyPayload.standing.stale_reasons.includes("check_gate_fail_stale_vetoed"));
  assert.equal(dirtyPayload.next_action.id, "resolve_dirty_tree");
  assert.equal(dirtyPayload.fde.lens, "INWARD");

  const staleClean = fixtureWith({ blockers: [] });
  staleClean.git.dirty_files = 0;
  staleClean.gates.test.status = "fail";
  staleClean.gates.test.age_hours = 759;
  const cleanPayload = buildDemaStandPayload(staleClean);
  assert.deepEqual(cleanPayload.standing.failing_gates, []);
  assert.equal(cleanPayload.next_action.id, "rerun_gates");
  assert.equal(cleanPayload.fde.lens, "INWARD");
});

test("provenance pin: gate log from different git head or clean worktree cannot qualify a dirty tree", () => {
  const headMismatch = fixtureWith({ blockers: [] });
  headMismatch.gates.test.git_head = "deadbeef";
  headMismatch.gates.test.provenance_status = "mismatch";
  const hmPayload = buildDemaStandPayload(headMismatch);
  assert.equal(hmPayload.standing.stale_proof, true);
  assert.ok(hmPayload.standing.stale_reasons.includes("test_gate_provenance_mismatch"));
  assert.equal(hmPayload.fde.lens, "INWARD");

  const cleanLogOnDirtyTree = fixtureWith({ blockers: [] });
  cleanLogOnDirtyTree.git.dirty_files = 5;
  cleanLogOnDirtyTree.gates.test.git_head = cleanLogOnDirtyTree.git.head;
  cleanLogOnDirtyTree.gates.test.tree_clean = true;
  cleanLogOnDirtyTree.gates.check.provenance_status = "unattributed";
  const dirtyPayload = buildDemaStandPayload(cleanLogOnDirtyTree);
  assert.equal(dirtyPayload.standing.stale_proof, true);
  assert.ok(dirtyPayload.standing.stale_reasons.includes("test_gate_provenance_mismatch"));
  assert.ok(
    dirtyPayload.standing.stale_reasons.includes(
      "check_gate_provenance_unattributed_on_dirty_tree",
    ),
  );

  const badProv = planDemaStand({
    consent: DEMA_STAND_GO_PHRASE,
    input: fixtureWith({
      gates: {
        ...FIXTURE.gates,
        test: { ...FIXTURE.gates.test, provenance_status: "BOGUS" },
      },
    }),
  });
  assert.equal(badProv.eligible, false);
  assert.ok(badProv.blocked_by.includes("test_gate_provenance_status_invalid"));
});

test("no fde.lens CLEAR moral hazard when failing_gates > 0 or stale_proof is true", () => {
  const failingNoBlockers = fixtureWith({ blockers: [] });
  failingNoBlockers.gates.test.status = "fail";
  const p1 = buildDemaStandPayload(failingNoBlockers);
  assert.equal(p1.fde.lens, "INWARD");

  const failingWithOutward = fixtureWith({
    blockers: [
      { id: "github-billing", lens: "OUTWARD", label: "GitHub billing blocks CI" },
    ],
  });
  failingWithOutward.gates.test.status = "fail";
  const p2 = buildDemaStandPayload(failingWithOutward);
  assert.equal(p2.fde.lens, "MIXED");
});

test("ACCM quorum gate requires >= N valid distinct receipts agreeing on action and git head", () => {
  const r1 = buildDemaStandPayload(
    fixtureWith({ observed_at_iso: "2026-07-03T08:00:00Z" }),
  );
  const r2 = buildDemaStandPayload(
    fixtureWith({ observed_at_iso: "2026-07-03T09:00:00Z" }),
  );
  const quorumOk = evaluateAccmQuorum({ receipts: [r1, r2], min_quorum: 2 });
  assert.equal(quorumOk.promoted, true);
  assert.equal(quorumOk.quorum_count, 2);
  assert.equal(quorumOk.consensus_action_id, r1.next_action.id);

  // Duplicate receipt does not satisfy min_quorum=2
  const dupOnly = evaluateAccmQuorum({ receipts: [r1, r1], min_quorum: 2 });
  assert.equal(dupOnly.promoted, false);
  assert.ok(dupOnly.blocked_by.includes("quorum_not_met"));

  // Disagreement on action or head fails closed
  const rDifferentHead = buildDemaStandPayload(
    fixtureWith({
      observed_at_iso: "2026-07-03T10:00:00Z",
      git: { ...FIXTURE.git, head: "cafebabe", dirty_files: 3 },
    }),
  );
  const disagree = evaluateAccmQuorum({
    receipts: [r1, rDifferentHead],
    min_quorum: 2,
  });
  assert.equal(disagree.promoted, false);
  assert.ok(disagree.blocked_by.includes("quorum_action_disagreement"));
  assert.ok(disagree.blocked_by.includes("quorum_git_head_disagreement"));

  const invalidCall = evaluateAccmQuorum({ receipts: [], min_quorum: 0 });
  assert.equal(invalidCall.promoted, false);
  assert.ok(invalidCall.blocked_by.includes("min_quorum_invalid"));
  assert.ok(invalidCall.blocked_by.includes("receipts_non_empty_array_required"));

  const badReceipt = evaluateAccmQuorum({
    receipts: [{ nope: true }],
    min_quorum: 1,
  });
  assert.equal(badReceipt.promoted, false);
  assert.ok(badReceipt.blocked_by.some((c) => c.startsWith("receipt_0_invalid:")));
});

test("ACCM hysteresis gate suppresses repeating identical next_action when evidence state has not changed", () => {
  const r1 = buildDemaStandPayload(
    fixtureWith({ observed_at_iso: "2026-07-03T08:00:00Z" }),
  );
  const r2SameState = buildDemaStandPayload(
    fixtureWith({ observed_at_iso: "2026-07-03T08:30:00Z" }),
  );
  const suppressed = evaluateAccmHysteresis({
    previous_receipt: r1,
    current_payload: r2SameState,
  });
  assert.equal(suppressed.ok, true);
  assert.equal(suppressed.state_changed, false);
  assert.equal(suppressed.repeat_suppressed, true);
  assert.equal(suppressed.reason, "identical_next_action_without_new_evidence");

  const r3NewState = buildDemaStandPayload(
    fixtureWith({
      observed_at_iso: "2026-07-03T09:00:00Z",
      git: { ...FIXTURE.git, dirty_files: 2 },
    }),
  );
  const allowed = evaluateAccmHysteresis({
    previous_receipt: r1,
    current_payload: r3NewState,
  });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.state_changed, true);
  assert.equal(allowed.repeat_suppressed, false);

  const invalid = evaluateAccmHysteresis({
    previous_receipt: null,
    current_payload: r1,
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, "invalid_receipt_or_payload");
});

test("kernel stays pure: no fs/network/process/clock/random imports or calls", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../packages/core/src/dema-stand.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /node:fs|node:net|node:http|node:https|child_process/);
  assert.doesNotMatch(src, /\bfetch\s*\(/);
  assert.doesNotMatch(src, /Date\.now|new Date\s*\(|Math\.random/);
});
