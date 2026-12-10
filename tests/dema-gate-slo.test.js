import test from "node:test";
import assert from "node:assert/strict";

import {
  planDemaGateSlo,
  buildDemaGateSloPayload,
  verifyDemaGateSlo,
  runDemaGateSlo,
  DEMA_GATE_SLO_SCHEMA,
  DEMA_GATE_SLO_TRUTH_LABEL,
  DEMA_GATE_SLO_GO_PHRASE,
} from "../packages/core/src/dema-gate-slo.js";
import {
  runDemaGateSloCheck,
  DEMA_GATE_SLO_CANONICAL_FIXTURE,
} from "../scripts/review/dema-gate-slo-check.mjs";

test("plan is fail-closed without exact consent or on malformed input", () => {
  const plan = planDemaGateSlo();
  assert.equal(plan.eligible, false);
  assert.ok(plan.blocked_by.includes("consent_phrase_mismatch"));
  assert.ok(plan.blocked_by.includes("input_not_object"));

  const badFields = planDemaGateSlo({
    consent: DEMA_GATE_SLO_GO_PHRASE,
    input: {
      max_stale_hours: 0,
      coverage: null,
      runs: [],
    },
  });
  assert.equal(badFields.eligible, false);
  assert.ok(badFields.blocked_by.includes("max_stale_hours_invalid"));
  assert.ok(badFields.blocked_by.includes("coverage_object_required"));
  assert.ok(badFields.blocked_by.includes("runs_non_empty_array_required"));

  const badCovAndRuns = planDemaGateSlo({
    consent: DEMA_GATE_SLO_GO_PHRASE,
    input: {
      coverage: { lines_pct: -1, branches_pct: 120, functions_pct: Number.NaN },
      runs: [
        null,
        {
          run_id: "",
          git_head: "",
          status: "bogus",
          duration_seconds: 0,
          age_hours: -1,
        },
      ],
    },
  });
  assert.equal(badCovAndRuns.eligible, false);
  assert.ok(badCovAndRuns.blocked_by.includes("coverage_lines_pct_invalid"));
  assert.ok(badCovAndRuns.blocked_by.includes("coverage_branches_pct_invalid"));
  assert.ok(badCovAndRuns.blocked_by.includes("coverage_functions_pct_invalid"));
  assert.ok(badCovAndRuns.blocked_by.includes("run_not_object:index_0"));
  assert.ok(badCovAndRuns.blocked_by.includes("run_id_required:index_1"));
  assert.ok(badCovAndRuns.blocked_by.includes("git_head_required:index_1"));
  assert.ok(badCovAndRuns.blocked_by.includes("run_status_invalid:index_1"));
  assert.ok(badCovAndRuns.blocked_by.includes("run_duration_seconds_invalid:index_1"));
  assert.ok(badCovAndRuns.blocked_by.includes("run_age_hours_invalid:index_1"));
  assert.throws(
    () => buildDemaGateSloPayload({ coverage: null, runs: [] }),
    /invalid_gate_slo_input/,
  );
});

test("plan is eligible with exact consent and well-formed input", () => {
  const plan = planDemaGateSlo({
    consent: DEMA_GATE_SLO_GO_PHRASE,
    input: DEMA_GATE_SLO_CANONICAL_FIXTURE,
  });
  assert.equal(plan.eligible, true, plan.blocked_by.join(", "));
});

test("payload computes lead time, change-failure rate, staleness SLA, and coverage error-budget margins accurately", () => {
  const payload = buildDemaGateSloPayload({
    coverage: DEMA_GATE_SLO_CANONICAL_FIXTURE.coverage,
    runs: DEMA_GATE_SLO_CANONICAL_FIXTURE.runs,
  });
  assert.equal(payload.schema, DEMA_GATE_SLO_SCHEMA);
  assert.equal(payload.truth_label, DEMA_GATE_SLO_TRUTH_LABEL);
  assert.match(payload.content_hash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(payload.metrics.total_runs, 2);
  assert.equal(payload.metrics.failed_runs, 0);
  assert.equal(payload.metrics.change_failure_rate, 0);
  assert.equal(payload.metrics.staleness_sla_compliance, 1);
  assert.equal(
    payload.metrics.coverage_error_budget_margin.lines_margin_pct,
    0.47,
  );
  assert.equal(
    payload.metrics.coverage_error_budget_margin.branches_margin_pct,
    0.05,
  );
  assert.equal(
    payload.metrics.coverage_error_budget_margin.functions_margin_pct,
    2.54,
  );
  assert.equal(
    payload.metrics.coverage_error_budget_margin.coverage_floors_met,
    true,
  );
  assert.equal(payload.boundary.execution_allowed, false);
});

test("verify accepts a freshly built payload and rejects malformed or tampered payloads", async () => {
  const { sha256CanonicalJsonV1 } = await import(
    "../packages/canon/src/sha256-canonical-json-v1.js"
  );
  const payload = buildDemaGateSloPayload(DEMA_GATE_SLO_CANONICAL_FIXTURE);
  assert.equal(verifyDemaGateSlo(payload).ok, true);
  assert.equal(verifyDemaGateSlo(null).ok, false);
  const badMeta = verifyDemaGateSlo({
    schema: "bad",
    truth_label: "bad",
    canonicalization_algorithm: "bad",
    hash_algorithm: "bad",
    text_encoding: "bad",
    boundary: null,
    input: null,
  });
  assert.equal(badMeta.ok, false);

  const badBoundary = verifyDemaGateSlo({
    ...payload,
    boundary: { ...payload.boundary, execution_allowed: true },
  });
  assert.equal(badBoundary.ok, false);

  const tampered = { ...payload, content_hash: `sha256:${"0".repeat(64)}` };
  assert.equal(verifyDemaGateSlo(tampered).ok, false);

  const forged = { ...payload, truth_label: "FORGED" };
  assert.equal(verifyDemaGateSlo(forged).ok, false);

  const { content_hash: _old, ...body } = payload;
  const forgedBody = {
    ...body,
    metrics: { ...body.metrics, change_failure_rate: 0.99 },
  };
  const recomputed = {
    ...forgedBody,
    content_hash: sha256CanonicalJsonV1(forgedBody),
  };
  const res = verifyDemaGateSlo(recomputed);
  assert.equal(res.ok, false);
  assert.ok(res.blocked_by.includes("body_rederivation_mismatch"));
});

test("review gate and orchestrator preserve all-false boundary", () => {
  const refused = runDemaGateSlo();
  assert.equal(refused.ok, false);
  assert.equal(refused.boundary.execution_allowed, false);

  const result = runDemaGateSloCheck();
  assert.equal(result.ok, true, result.blocked_by?.join(", "));
  assert.equal(result.schema, DEMA_GATE_SLO_SCHEMA);
  assert.equal(result.truth_label, DEMA_GATE_SLO_TRUTH_LABEL);
  assert.equal(result.boundary.execution_allowed, false);
  assert.equal(result.boundary.live_execution_performed, false);
});
