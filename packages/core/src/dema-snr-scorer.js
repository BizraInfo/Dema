// DEMA-SNR-SCORER-1A — Pure deterministic SNR amplification priority scorer
// (SNR x evidence x impact x reusability / risk with exponential staleness decay)
// and fail-closed evidence refusal.
//
// Pure kernel: no fs / network / process / clock / random. Every claim here is
// a deterministic preview over caller-supplied candidates; the boundary is all-false.

import { CANONICAL_JSON_V1_ALGORITHM } from "../../canon/src/canonical-json-v1.js";
import { sha256CanonicalJsonV1 } from "../../canon/src/sha256-canonical-json-v1.js";

export const DEMA_SNR_SCORER_SCHEMA = "bizra.dema.dema_snr_scorer.v0.1";
export const DEMA_SNR_SCORER_TRUTH_LABEL = "DEMA_SNR_SCORER_MEASURED_REPO";
export const DEMA_SNR_SCORER_GO_PHRASE = "GO: dema snr scorer preview";
export const DEMA_SNR_SCORER_DEFAULT_TAU_HOURS = 24;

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

const SCORE_FIELDS = Object.freeze([
  "snr",
  "evidence_confidence",
  "human_impact",
  "reusability",
  "risk",
]);

export function demaSnrScorerBoundary() {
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

function round6(value) {
  return Math.round(value * 1e6) / 1e6;
}

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function isScoreInRange(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 5;
}

function isNonNegativeFinite(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

function validateCandidate(candidate, index, seenIds, blocked_by) {
  if (!candidate || typeof candidate !== "object") {
    blocked_by.push(`candidate_not_object:index_${index}`);
    return;
  }
  const hasId = isNonEmptyString(candidate.id);
  const tag = hasId ? candidate.id.trim() : `index_${index}`;
  if (!hasId) {
    blocked_by.push(`candidate_id_required:${tag}`);
  } else if (seenIds.has(tag)) {
    blocked_by.push(`candidate_id_duplicate:${tag}`);
  } else {
    seenIds.add(tag);
  }
  if (!isNonEmptyString(candidate.label)) {
    blocked_by.push(`candidate_label_required:${tag}`);
  }
  for (const field of SCORE_FIELDS) {
    if (!isScoreInRange(candidate[field])) {
      blocked_by.push(`candidate_${field}_out_of_range:${tag}`);
    }
  }
  if (!isNonNegativeFinite(candidate.age_hours)) {
    blocked_by.push(`candidate_age_hours_invalid:${tag}`);
  }
  if (
    !Array.isArray(candidate.evidence_refs) ||
    candidate.evidence_refs.length === 0 ||
    !candidate.evidence_refs.every(isNonEmptyString)
  ) {
    blocked_by.push(`candidate_evidence_refs_required:${tag}`);
  }
}

export function planDemaSnrScorer({ consent, input } = {}) {
  const blocked_by = [];
  if (consent !== DEMA_SNR_SCORER_GO_PHRASE) {
    blocked_by.push("consent_phrase_mismatch");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    blocked_by.push("input_not_object");
  } else {
    if (
      input.tau_hours !== undefined &&
      !(typeof input.tau_hours === "number" && Number.isFinite(input.tau_hours) && input.tau_hours > 0)
    ) {
      blocked_by.push("tau_hours_invalid");
    }
    if (!Array.isArray(input.candidates) || input.candidates.length === 0) {
      blocked_by.push("candidates_non_empty_array_required");
    } else {
      const seenIds = new Set();
      input.candidates.forEach((c, idx) =>
        validateCandidate(c, idx, seenIds, blocked_by),
      );
    }
  }
  return Object.freeze({
    schema: DEMA_SNR_SCORER_SCHEMA,
    truth_label: DEMA_SNR_SCORER_TRUTH_LABEL,
    eligible: blocked_by.length === 0,
    blocked_by: Object.freeze(blocked_by),
  });
}

export function scoreDemaSnrCandidate(
  candidate,
  { tau_hours = DEMA_SNR_SCORER_DEFAULT_TAU_HOURS } = {},
) {
  const raw =
    (candidate.snr *
      candidate.evidence_confidence *
      candidate.human_impact *
      candidate.reusability) /
    candidate.risk;
  const decay = Math.exp(-candidate.age_hours / tau_hours);
  return Object.freeze({
    id: candidate.id.trim(),
    label: candidate.label.trim(),
    snr: round6(candidate.snr),
    evidence_confidence: round6(candidate.evidence_confidence),
    human_impact: round6(candidate.human_impact),
    reusability: round6(candidate.reusability),
    risk: round6(candidate.risk),
    age_hours: round6(candidate.age_hours),
    evidence_refs: Object.freeze(candidate.evidence_refs.map((r) => r.trim())),
    raw_priority: round6(raw),
    decay_factor: round6(decay),
    decayed_priority: round6(raw * decay),
    stale: candidate.age_hours > tau_hours,
  });
}

export function buildDemaSnrScorerPayload(input) {
  const plan = planDemaSnrScorer({
    consent: DEMA_SNR_SCORER_GO_PHRASE,
    input,
  });
  if (!plan.eligible) {
    throw new Error(`invalid_snr_scorer_input:${plan.blocked_by.join(",")}`);
  }
  const tau_hours = round6(input.tau_hours ?? DEMA_SNR_SCORER_DEFAULT_TAU_HOURS);
  const candidates = input.candidates.map((c) => ({
    id: c.id.trim(),
    label: c.label.trim(),
    snr: round6(c.snr),
    evidence_confidence: round6(c.evidence_confidence),
    human_impact: round6(c.human_impact),
    reusability: round6(c.reusability),
    risk: round6(c.risk),
    age_hours: round6(c.age_hours),
    evidence_refs: c.evidence_refs.map((r) => r.trim()),
  }));
  const scored = candidates.map((c) => scoreDemaSnrCandidate(c, { tau_hours }));
  const ranked_candidates = Object.freeze(
    [...scored].sort(
      (a, b) =>
        b.decayed_priority - a.decayed_priority ||
        b.raw_priority - a.raw_priority ||
        a.age_hours - b.age_hours ||
        a.id.localeCompare(b.id),
    ),
  );
  const spearpoint = ranked_candidates[0];
  const stale_demoted_ids = Object.freeze(
    ranked_candidates
      .slice(1)
      .filter((c) => c.stale && c.raw_priority > spearpoint.raw_priority)
      .map((c) => c.id),
  );
  const body = {
    schema: DEMA_SNR_SCORER_SCHEMA,
    truth_label: DEMA_SNR_SCORER_TRUTH_LABEL,
    canonicalization_algorithm: CANONICAL_JSON_V1_ALGORITHM,
    hash_algorithm: "sha256",
    text_encoding: "utf-8",
    input: { tau_hours, candidates },
    ranked_candidates,
    spearpoint,
    stale_demoted_ids,
    boundary: demaSnrScorerBoundary(),
  };
  const content_hash = sha256CanonicalJsonV1(body);
  return Object.freeze({ ...body, content_hash });
}

export function verifyDemaSnrScorer(payload) {
  const blocked_by = [];
  if (!payload || typeof payload !== "object") {
    return Object.freeze({
      ok: false,
      blocked_by: Object.freeze(["payload_not_object"]),
    });
  }
  if (payload.schema !== DEMA_SNR_SCORER_SCHEMA) {
    blocked_by.push("schema_mismatch");
  }
  if (payload.truth_label !== DEMA_SNR_SCORER_TRUTH_LABEL) {
    blocked_by.push("truth_label_mismatch");
  }
  if (payload.canonicalization_algorithm !== CANONICAL_JSON_V1_ALGORITHM) {
    blocked_by.push("canonicalization_algorithm_mismatch");
  }
  if (payload.hash_algorithm !== "sha256") {
    blocked_by.push("hash_algorithm_mismatch");
  }
  if (payload.text_encoding !== "utf-8") {
    blocked_by.push("text_encoding_mismatch");
  }
  const boundary = payload.boundary;
  if (!boundary || typeof boundary !== "object") {
    blocked_by.push("boundary_not_object");
  } else {
    for (const k of BOUNDARY_KEYS) {
      if (boundary[k] !== false) blocked_by.push(`boundary_not_false:${k}`);
    }
  }
  const plan = planDemaSnrScorer({
    consent: DEMA_SNR_SCORER_GO_PHRASE,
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
    const rebuilt = buildDemaSnrScorerPayload(payload.input);
    if (rebuilt.content_hash !== content_hash) {
      blocked_by.push("body_rederivation_mismatch");
    }
  }
  return Object.freeze({
    ok: blocked_by.length === 0,
    blocked_by: Object.freeze([...new Set(blocked_by)]),
  });
}

export function runDemaSnrScorer({ consent, input } = {}) {
  const plan = planDemaSnrScorer({ consent, input });
  if (!plan.eligible) {
    return Object.freeze({
      ok: false,
      schema: DEMA_SNR_SCORER_SCHEMA,
      truth_label: DEMA_SNR_SCORER_TRUTH_LABEL,
      content_hash: null,
      spearpoint: null,
      ranked_candidates: Object.freeze([]),
      stale_demoted_ids: Object.freeze([]),
      boundary: demaSnrScorerBoundary(),
      blocked_by: plan.blocked_by,
    });
  }
  const payload = buildDemaSnrScorerPayload(input);
  const verified = verifyDemaSnrScorer(payload);
  const tampered = verifyDemaSnrScorer({
    ...payload,
    content_hash: `sha256:${"0".repeat(64)}`,
  });
  const ok = verified.ok && !tampered.ok;
  return Object.freeze({
    ok,
    schema: DEMA_SNR_SCORER_SCHEMA,
    truth_label: DEMA_SNR_SCORER_TRUTH_LABEL,
    content_hash: payload.content_hash,
    spearpoint: payload.spearpoint,
    ranked_candidates: payload.ranked_candidates,
    stale_demoted_ids: payload.stale_demoted_ids,
    payload,
    boundary: payload.boundary,
    blocked_by: verified.blocked_by,
  });
}
