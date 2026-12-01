import test from "node:test";
import assert from "node:assert/strict";

import {
  planDemaSnrScorer,
  scoreDemaSnrCandidate,
  buildDemaSnrScorerPayload,
  verifyDemaSnrScorer,
  runDemaSnrScorer,
  DEMA_SNR_SCORER_SCHEMA,
  DEMA_SNR_SCORER_TRUTH_LABEL,
  DEMA_SNR_SCORER_GO_PHRASE,
} from "../packages/core/src/dema-snr-scorer.js";
import {
  runDemaSnrScorerCheck,
  DEMA_SNR_SCORER_CANONICAL_FIXTURE,
} from "../scripts/review/dema-snr-scorer-check.mjs";

test("plan is fail-closed without the exact consent phrase or non-object input", () => {
  const plan = planDemaSnrScorer();
  assert.equal(plan.eligible, false);
  assert.ok(plan.blocked_by.includes("consent_phrase_mismatch"));
  assert.ok(plan.blocked_by.includes("input_not_object"));

  const emptyCandidates = planDemaSnrScorer({
    consent: DEMA_SNR_SCORER_GO_PHRASE,
    input: { tau_hours: -1, candidates: [] },
  });
  assert.equal(emptyCandidates.eligible, false);
  assert.ok(emptyCandidates.blocked_by.includes("tau_hours_invalid"));
  assert.ok(emptyCandidates.blocked_by.includes("candidates_non_empty_array_required"));
});

test("plan is eligible with exact consent and well-formed input", () => {
  const plan = planDemaSnrScorer({
    consent: DEMA_SNR_SCORER_GO_PHRASE,
    input: DEMA_SNR_SCORER_CANONICAL_FIXTURE,
  });
  assert.equal(plan.eligible, true, plan.blocked_by.join(", "));
});

test("plan refuses invalid candidates, missing evidence_refs, duplicate ids, or zero risk fail-closed", () => {
  const plan = planDemaSnrScorer({
    consent: DEMA_SNR_SCORER_GO_PHRASE,
    input: {
      candidates: [
        null,
        {
          id: "",
          label: "",
          snr: 0,
          evidence_confidence: 6,
          human_impact: -1,
          reusability: Number.NaN,
          risk: 0,
          age_hours: -2,
          evidence_refs: [],
        },
        {
          id: "dup",
          label: "First dup",
          snr: 4,
          evidence_confidence: 4,
          human_impact: 4,
          reusability: 4,
          risk: 1,
          age_hours: 1,
          evidence_refs: ["ref-1"],
        },
        {
          id: "dup",
          label: "Second dup",
          snr: 4,
          evidence_confidence: 4,
          human_impact: 4,
          reusability: 4,
          risk: 1,
          age_hours: 1,
          evidence_refs: ["ref-2"],
        },
      ],
    },
  });
  assert.equal(plan.eligible, false);
  assert.ok(plan.blocked_by.includes("candidate_not_object:index_0"));
  assert.ok(plan.blocked_by.includes("candidate_id_required:index_1"));
  assert.ok(plan.blocked_by.includes("candidate_label_required:index_1"));
  assert.ok(plan.blocked_by.includes("candidate_snr_out_of_range:index_1"));
  assert.ok(plan.blocked_by.includes("candidate_risk_out_of_range:index_1"));
  assert.ok(plan.blocked_by.includes("candidate_age_hours_invalid:index_1"));
  assert.ok(plan.blocked_by.includes("candidate_evidence_refs_required:index_1"));
  assert.ok(plan.blocked_by.includes("candidate_id_duplicate:dup"));
  assert.throws(
    () => buildDemaSnrScorerPayload({ candidates: [] }),
    /invalid_snr_scorer_input/,
  );
});

test("payload is content-addressed, demotes stale candidates via exponential decay, breaks ties deterministically, and carries an all-false boundary", () => {
  const scoredDefault = scoreDemaSnrCandidate(
    DEMA_SNR_SCORER_CANONICAL_FIXTURE.candidates[0],
  );
  assert.equal(scoredDefault.id, "sp1_attributable_gate_truth");

  const payload = buildDemaSnrScorerPayload(DEMA_SNR_SCORER_CANONICAL_FIXTURE);
  assert.equal(payload.schema, DEMA_SNR_SCORER_SCHEMA);
  assert.equal(payload.truth_label, DEMA_SNR_SCORER_TRUTH_LABEL);
  assert.match(payload.content_hash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(payload.spearpoint.id, "sp1_attributable_gate_truth");
  assert.deepEqual(payload.stale_demoted_ids, ["stale_gate_alarm"]);
  assert.equal(payload.boundary.execution_allowed, false);
  assert.equal(payload.boundary.live_execution_performed, false);

  const tiePayload = buildDemaSnrScorerPayload({
    candidates: [
      {
        id: "b_tie",
        label: "Tie B",
        snr: 4,
        evidence_confidence: 4,
        human_impact: 4,
        reusability: 4,
        risk: 1,
        age_hours: 1,
        evidence_refs: ["ref-b"],
      },
      {
        id: "a_tie",
        label: "Tie A",
        snr: 4,
        evidence_confidence: 4,
        human_impact: 4,
        reusability: 4,
        risk: 1,
        age_hours: 1,
        evidence_refs: ["ref-a"],
      },
    ],
  });
  assert.equal(tiePayload.spearpoint.id, "a_tie");
});

test("verify accepts a freshly built payload and rejects non-object or malformed metadata", () => {
  const payload = buildDemaSnrScorerPayload(DEMA_SNR_SCORER_CANONICAL_FIXTURE);
  assert.equal(verifyDemaSnrScorer(payload).ok, true);
  assert.equal(verifyDemaSnrScorer(null).ok, false);
  const badMeta = verifyDemaSnrScorer({
    schema: "bad",
    truth_label: "bad",
    canonicalization_algorithm: "bad",
    hash_algorithm: "bad",
    text_encoding: "bad",
    boundary: null,
    input: null,
  });
  assert.equal(badMeta.ok, false);
  assert.ok(badMeta.blocked_by.includes("schema_mismatch"));
  assert.ok(badMeta.blocked_by.includes("boundary_not_object"));
  const badBoundary = verifyDemaSnrScorer({
    ...payload,
    boundary: { ...payload.boundary, execution_allowed: true },
  });
  assert.equal(badBoundary.ok, false);
  assert.ok(badBoundary.blocked_by.includes("boundary_not_false:execution_allowed"));
});

test("verify rejects a tampered content_hash", () => {
  const payload = buildDemaSnrScorerPayload(DEMA_SNR_SCORER_CANONICAL_FIXTURE);
  const tampered = { ...payload, content_hash: `sha256:${"0".repeat(64)}` };
  assert.equal(verifyDemaSnrScorer(tampered).ok, false);
});

test("verify rejects a field change that did not update the content_hash", () => {
  const payload = buildDemaSnrScorerPayload(DEMA_SNR_SCORER_CANONICAL_FIXTURE);
  const forged = { ...payload, truth_label: "FORGED" };
  assert.equal(verifyDemaSnrScorer(forged).ok, false);
});

test("verify rejects a derived-field forge even when content_hash is recomputed", async () => {
  const { sha256CanonicalJsonV1 } = await import(
    "../packages/canon/src/sha256-canonical-json-v1.js"
  );
  const payload = buildDemaSnrScorerPayload(DEMA_SNR_SCORER_CANONICAL_FIXTURE);
  const { content_hash: _old, ...body } = payload;
  const forgedBody = {
    ...body,
    spearpoint: payload.ranked_candidates[1],
  };
  const recomputed = {
    ...forgedBody,
    content_hash: sha256CanonicalJsonV1(forgedBody),
  };
  const res = verifyDemaSnrScorer(recomputed);
  assert.equal(res.ok, false);
  assert.ok(res.blocked_by.includes("body_rederivation_mismatch"));
});

test("review gate closes the loop: build -> verify -> tamper-reject", () => {
  const result = runDemaSnrScorerCheck();
  assert.equal(result.ok, true, result.blocked_by?.join(", "));
  assert.equal(result.schema, DEMA_SNR_SCORER_SCHEMA);
  assert.equal(result.truth_label, DEMA_SNR_SCORER_TRUTH_LABEL);
});

test("orchestrator boundary stays all-false on both refusal and success", () => {
  const refused = runDemaSnrScorer();
  assert.equal(refused.ok, false);
  assert.equal(refused.boundary.execution_allowed, false);

  const result = runDemaSnrScorer({
    consent: DEMA_SNR_SCORER_GO_PHRASE,
    input: DEMA_SNR_SCORER_CANONICAL_FIXTURE,
  });
  assert.equal(result.ok, true, result.blocked_by?.join(", "));
  assert.equal(result.boundary.execution_allowed, false);
  assert.equal(result.boundary.live_execution_performed, false);
});
