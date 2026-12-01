// DEMA-GATE-SLO-1A — Pure deterministic SRE/DORA gate SLO and coverage
// error-budget margin evaluator over measured gate receipts with zero
// fabricated vendor thresholds.
//
// Pure kernel: no fs / network / process / clock / random.

import { CANONICAL_JSON_V1_ALGORITHM } from "../../canon/src/canonical-json-v1.js";
import { sha256CanonicalJsonV1 } from "../../canon/src/sha256-canonical-json-v1.js";

export const DEMA_GATE_SLO_SCHEMA = "bizra.dema.dema_gate_slo.v0.1";
export const DEMA_GATE_SLO_TRUTH_LABEL = "DEMA_GATE_SLO_MEASURED_REPO";
export const DEMA_GATE_SLO_GO_PHRASE = "GO: dema gate slo preview";

export const DEMA_GATE_SLO_COVERAGE_FLOORS = Object.freeze({
  lines_pct: 95,
  branches_pct: 84,
  functions_pct: 95,
});
export const DEMA_GATE_SLO_DEFAULT_MAX_STALE_HOURS = 24;

const BOUNDARY_KEYS = Object.freeze([
  "execution_allowed",
  "daemon_started",
  "network_used",
  "token_minted",
  "wallet_accessed",
  "live_execution_performed",
  "file_mutation_performed",
  "model_invocation_performed",
]);

export function demaGateSloBoundary() {
  return Object.freeze({
    execution_allowed: false,
    daemon_started: false,
    network_used: false,
    token_minted: false,
    wallet_accessed: false,
    live_execution_performed: false,
    file_mutation_performed: false,
    model_invocation_performed: false,
  });
}

function round4(v) {
  return Math.round(v * 1e4) / 1e4;
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function isPct(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;
}

function isNonNegativeFinite(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

function isPositiveFinite(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function validateRun(run, idx, blocked_by) {
  if (!run || typeof run !== "object") {
    blocked_by.push(`run_not_object:index_${idx}`);
    return;
  }
  const tag = isNonEmptyString(run.run_id) ? run.run_id.trim() : `index_${idx}`;
  if (!isNonEmptyString(run.run_id)) blocked_by.push(`run_id_required:${tag}`);
  if (!isNonEmptyString(run.git_head)) blocked_by.push(`git_head_required:${tag}`);
  if (run.status !== "pass" && run.status !== "fail") {
    blocked_by.push(`run_status_invalid:${tag}`);
  }
  if (!isPositiveFinite(run.duration_seconds)) {
    blocked_by.push(`run_duration_seconds_invalid:${tag}`);
  }
  if (!isNonNegativeFinite(run.age_hours)) {
    blocked_by.push(`run_age_hours_invalid:${tag}`);
  }
}

export function planDemaGateSlo({ consent, input } = {}) {
  const blocked_by = [];
  if (consent !== DEMA_GATE_SLO_GO_PHRASE) {
    blocked_by.push("consent_phrase_mismatch");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    blocked_by.push("input_not_object");
  } else {
    if (
      input.max_stale_hours !== undefined &&
      !isPositiveFinite(input.max_stale_hours)
    ) {
      blocked_by.push("max_stale_hours_invalid");
    }
    const cov = input.coverage;
    if (!cov || typeof cov !== "object") {
      blocked_by.push("coverage_object_required");
    } else {
      if (!isPct(cov.lines_pct)) blocked_by.push("coverage_lines_pct_invalid");
      if (!isPct(cov.branches_pct)) blocked_by.push("coverage_branches_pct_invalid");
      if (!isPct(cov.functions_pct)) blocked_by.push("coverage_functions_pct_invalid");
    }
    if (!Array.isArray(input.runs) || input.runs.length === 0) {
      blocked_by.push("runs_non_empty_array_required");
    } else {
      input.runs.forEach((r, idx) => validateRun(r, idx, blocked_by));
    }
  }
  return Object.freeze({
    schema: DEMA_GATE_SLO_SCHEMA,
    truth_label: DEMA_GATE_SLO_TRUTH_LABEL,
    eligible: blocked_by.length === 0,
    blocked_by: Object.freeze(blocked_by),
  });
}

export function buildDemaGateSloPayload(input) {
  const plan = planDemaGateSlo({ consent: DEMA_GATE_SLO_GO_PHRASE, input });
  if (!plan.eligible) {
    throw new Error(`invalid_gate_slo_input:${plan.blocked_by.join(",")}`);
  }
  const max_stale_hours = round4(
    input.max_stale_hours ?? DEMA_GATE_SLO_DEFAULT_MAX_STALE_HOURS,
  );
  const coverage = {
    lines_pct: round4(input.coverage.lines_pct),
    branches_pct: round4(input.coverage.branches_pct),
    functions_pct: round4(input.coverage.functions_pct),
  };
  const runs = input.runs.map((r) => ({
    run_id: r.run_id.trim(),
    git_head: r.git_head.trim(),
    status: r.status,
    duration_seconds: round4(r.duration_seconds),
    age_hours: round4(r.age_hours),
  }));

  const total_runs = runs.length;
  const failed_runs = runs.filter((r) => r.status === "fail").length;
  const fresh_runs = runs.filter((r) => r.age_hours <= max_stale_hours).length;
  const mean_lead_time_seconds = round4(
    runs.reduce((acc, r) => acc + r.duration_seconds, 0) / total_runs,
  );
  const change_failure_rate = round4(failed_runs / total_runs);
  const staleness_sla_compliance = round4(fresh_runs / total_runs);

  const lines_margin_pct = round4(
    coverage.lines_pct - DEMA_GATE_SLO_COVERAGE_FLOORS.lines_pct,
  );
  const branches_margin_pct = round4(
    coverage.branches_pct - DEMA_GATE_SLO_COVERAGE_FLOORS.branches_pct,
  );
  const functions_margin_pct = round4(
    coverage.functions_pct - DEMA_GATE_SLO_COVERAGE_FLOORS.functions_pct,
  );
  const coverage_floors_met =
    lines_margin_pct >= 0 &&
    branches_margin_pct >= 0 &&
    functions_margin_pct >= 0;

  const metrics = Object.freeze({
    total_runs,
    failed_runs,
    fresh_runs,
    mean_lead_time_seconds,
    change_failure_rate,
    staleness_sla_compliance,
    coverage_error_budget_margin: Object.freeze({
      lines_margin_pct,
      branches_margin_pct,
      functions_margin_pct,
      coverage_floors_met,
    }),
  });

  const body = {
    schema: DEMA_GATE_SLO_SCHEMA,
    truth_label: DEMA_GATE_SLO_TRUTH_LABEL,
    canonicalization_algorithm: CANONICAL_JSON_V1_ALGORITHM,
    hash_algorithm: "sha256",
    text_encoding: "utf-8",
    input: { max_stale_hours, coverage, runs },
    metrics,
    boundary: demaGateSloBoundary(),
  };
  const content_hash = sha256CanonicalJsonV1(body);
  return Object.freeze({ ...body, content_hash });
}

export function verifyDemaGateSlo(payload) {
  const blocked_by = [];
  if (!payload || typeof payload !== "object") {
    return Object.freeze({
      ok: false,
      blocked_by: Object.freeze(["payload_not_object"]),
    });
  }
  if (payload.schema !== DEMA_GATE_SLO_SCHEMA) blocked_by.push("schema_mismatch");
  if (payload.truth_label !== DEMA_GATE_SLO_TRUTH_LABEL) {
    blocked_by.push("truth_label_mismatch");
  }
  if (payload.canonicalization_algorithm !== CANONICAL_JSON_V1_ALGORITHM) {
    blocked_by.push("canonicalization_algorithm_mismatch");
  }
  if (payload.hash_algorithm !== "sha256") blocked_by.push("hash_algorithm_mismatch");
  if (payload.text_encoding !== "utf-8") blocked_by.push("text_encoding_mismatch");

  const boundary = payload.boundary;
  if (!boundary || typeof boundary !== "object") {
    blocked_by.push("boundary_not_object");
  } else {
    for (const k of BOUNDARY_KEYS) {
      if (boundary[k] !== false) blocked_by.push(`boundary_not_false:${k}`);
    }
  }

  const plan = planDemaGateSlo({
    consent: DEMA_GATE_SLO_GO_PHRASE,
    input: payload.input,
  });
  if (!plan.eligible) {
    blocked_by.push(...plan.blocked_by);
  } else {
    const { content_hash, ...bodyWithoutHash } = payload;
    const recomputed = sha256CanonicalJsonV1(bodyWithoutHash);
    if (recomputed !== content_hash) {
      blocked_by.push("content_hash_mismatch");
    }
    const rebuilt = buildDemaGateSloPayload(payload.input);
    if (rebuilt.content_hash !== content_hash) {
      blocked_by.push("body_rederivation_mismatch");
    }
  }
  return Object.freeze({
    ok: blocked_by.length === 0,
    blocked_by: Object.freeze([...new Set(blocked_by)]),
  });
}

export function runDemaGateSlo({ consent, input } = {}) {
  const plan = planDemaGateSlo({ consent, input });
  if (!plan.eligible) {
    return Object.freeze({
      ok: false,
      schema: DEMA_GATE_SLO_SCHEMA,
      truth_label: DEMA_GATE_SLO_TRUTH_LABEL,
      content_hash: null,
      metrics: null,
      boundary: demaGateSloBoundary(),
      blocked_by: plan.blocked_by,
    });
  }
  const payload = buildDemaGateSloPayload(input);
  const verified = verifyDemaGateSlo(payload);
  const tampered = verifyDemaGateSlo({
    ...payload,
    content_hash: `sha256:${"0".repeat(64)}`,
  });
  return Object.freeze({
    ok: verified.ok && !tampered.ok,
    schema: DEMA_GATE_SLO_SCHEMA,
    truth_label: DEMA_GATE_SLO_TRUTH_LABEL,
    content_hash: payload.content_hash,
    metrics: payload.metrics,
    payload,
    boundary: payload.boundary,
    blocked_by: verified.blocked_by,
  });
}
