// DEMA-STAND-1A / SP-3 — Morning Standing Receipt & ACCM S3*->S3 Veto/Provenance/Quorum/Hysteresis.
//
// Composes injected local evidence (git state summary, gate-log metadata with
// provenance binding, declared blockers) into a daily first-user standing card
// with FDE lens buckets, SNR-backed S3* decay/veto, exactly ONE next action, an
// operator-declared drain metric, stale-proof detection, orbit warning, and
// pure ACCM quorum + hysteresis evaluators.
//
// Pure kernel: no fs / network / process / clock / random.

import { createHash } from "node:crypto";
import {
  scoreDemaSnrCandidate,
  DEMA_SNR_SCORER_DEFAULT_TAU_HOURS,
} from "./dema-snr-scorer.js";

export const DEMA_STAND_SCHEMA = "bizra.dema.dema_stand.v0.1";
export const DEMA_STAND_TRUTH_LABEL = "FIRST_USER_STANDING_LOCAL_ONLY";
export const DEMA_STAND_GO_PHRASE = "GO: write first-user standing receipt";

export const DEMA_STAND_LENSES = Object.freeze([
  "INWARD",
  "OUTWARD",
  "AUTHORITY",
  "ECONOMIC",
]);
export const DEMA_STAND_DRAIN_VALUES = Object.freeze(["less", "same", "more"]);
export const DEMA_STAND_GATE_STATUSES = Object.freeze(["pass", "fail", "missing"]);
export const DEMA_STAND_PROVENANCE_STATUSES = Object.freeze([
  "verified",
  "unattributed",
  "mismatch",
]);
export const DEMA_STAND_COMMIT_KINDS = Object.freeze([
  "docs",
  "feat",
  "fix",
  "adr",
  "other",
]);
export const DEMA_STAND_STALE_AGE_HOURS = DEMA_SNR_SCORER_DEFAULT_TAU_HOURS;
export const DEMA_STAND_ORBIT_DOCS_THRESHOLD = 3;

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

function isText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isCount(value) {
  return Number.isInteger(value) && value >= 0;
}

function isCountOrNull(value) {
  return value === null || value === undefined || isCount(value);
}

function isNonNegativeNumberOrNull(value) {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0)
  );
}

export function demaStandBoundary() {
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

function validateGate(gate, name, blocked_by) {
  if (!gate || typeof gate !== "object" || Array.isArray(gate)) {
    blocked_by.push(`${name}_gate_summary_required`);
    return;
  }
  if (!DEMA_STAND_GATE_STATUSES.includes(gate.status)) {
    blocked_by.push(`${name}_gate_status_invalid`);
  }
  if (!isNonNegativeNumberOrNull(gate.age_hours)) {
    blocked_by.push(`${name}_gate_age_hours_invalid`);
  }
  if (name === "test" && !isCountOrNull(gate.tests_total)) {
    blocked_by.push("test_gate_tests_total_invalid");
  }
  if (
    gate.provenance_status !== undefined &&
    gate.provenance_status !== null &&
    !DEMA_STAND_PROVENANCE_STATUSES.includes(gate.provenance_status)
  ) {
    blocked_by.push(`${name}_gate_provenance_status_invalid`);
  }
}

function validateInput(input, blocked_by) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    blocked_by.push("input_not_object");
    return;
  }
  if (!isText(input.observed_at_iso)) {
    blocked_by.push("observed_at_iso_required");
  }
  const git = input.git;
  if (!git || typeof git !== "object" || Array.isArray(git)) {
    blocked_by.push("git_summary_required");
  } else {
    if (!isText(git.head)) blocked_by.push("git_head_required");
    if (!isText(git.branch)) blocked_by.push("git_branch_required");
    if (!isCount(git.dirty_files)) blocked_by.push("git_dirty_files_invalid");
    if (!isCountOrNull(git.ahead)) blocked_by.push("git_ahead_invalid");
  }
  const gates = input.gates;
  if (!gates || typeof gates !== "object" || Array.isArray(gates)) {
    blocked_by.push("gates_summary_required");
  } else {
    validateGate(gates.test, "test", blocked_by);
    validateGate(gates.check, "check", blocked_by);
  }
  const blockers = input.blockers ?? [];
  if (!Array.isArray(blockers)) {
    blocked_by.push("blockers_must_be_array");
  } else {
    blockers.forEach((b, i) => {
      if (!b || typeof b !== "object" || !isText(b.id) || !isText(b.label)) {
        blocked_by.push(`blocker_${i}_malformed`);
      } else if (!DEMA_STAND_LENSES.includes(b.lens)) {
        blocked_by.push(`blocker_${i}_lens_invalid`);
      }
    });
  }
  if (
    input.drain !== undefined &&
    input.drain !== null &&
    !DEMA_STAND_DRAIN_VALUES.includes(input.drain)
  ) {
    blocked_by.push("drain_value_invalid");
  }
  const commits = input.recent_commits ?? [];
  if (!Array.isArray(commits)) {
    blocked_by.push("recent_commits_must_be_array");
  } else {
    commits.forEach((c, i) => {
      if (!c || typeof c !== "object" || !isText(c.sha)) {
        blocked_by.push(`recent_commit_${i}_malformed`);
      } else if (!DEMA_STAND_COMMIT_KINDS.includes(c.kind)) {
        blocked_by.push(`recent_commit_${i}_kind_invalid`);
      }
    });
  }
}

export function planDemaStand({ consent, input } = {}) {
  const blocked_by = [];
  if (consent !== DEMA_STAND_GO_PHRASE) {
    blocked_by.push("consent_phrase_mismatch");
  }
  validateInput(input, blocked_by);
  return Object.freeze({
    schema: DEMA_STAND_SCHEMA,
    truth_label: DEMA_STAND_TRUTH_LABEL,
    eligible: blocked_by.length === 0,
    blocked_by: Object.freeze(blocked_by),
  });
}

function normalizeGate(gate, isTest) {
  const out = {
    status: gate.status,
    ...(isTest ? { tests_total: gate.tests_total ?? null } : {}),
    age_hours: gate.age_hours ?? null,
    log_path: gate.log_path ?? null,
  };
  if (gate.provenance_status !== undefined && gate.provenance_status !== null) {
    out.provenance_status = gate.provenance_status;
  }
  if (gate.git_head !== undefined && gate.git_head !== null) {
    out.git_head = gate.git_head;
  }
  if (gate.tree_clean !== undefined && gate.tree_clean !== null) {
    out.tree_clean = Boolean(gate.tree_clean);
  }
  return out;
}

function normalizeInput(input) {
  return {
    observed_at_iso: input.observed_at_iso,
    git: {
      head: input.git.head,
      branch: input.git.branch,
      dirty_files: input.git.dirty_files,
      ahead: input.git.ahead ?? null,
    },
    gates: {
      test: normalizeGate(input.gates.test, true),
      check: normalizeGate(input.gates.check, false),
    },
    blockers: (input.blockers ?? []).map((b) => ({
      id: b.id,
      lens: b.lens,
      label: b.label,
    })),
    drain: input.drain ?? null,
    recent_commits: (input.recent_commits ?? []).map((c) => ({
      sha: c.sha,
      kind: c.kind,
    })),
  };
}

function isGateProvenanceMismatched(gate, git) {
  if (gate.provenance_status === "mismatch") return true;
  if (
    isText(gate.git_head) &&
    !git.head.startsWith(gate.git_head) &&
    !gate.git_head.startsWith(git.head)
  ) {
    return true;
  }
  if (gate.tree_clean === true && git.dirty_files > 0) {
    return true;
  }
  return false;
}

function deriveStanding(input) {
  const stale_reasons = [];
  const failing_gates = [];
  for (const name of ["test", "check"]) {
    const gate = input.gates[name];
    const isStaleAge =
      gate.age_hours !== null && gate.age_hours > DEMA_STAND_STALE_AGE_HOURS;
    const isMismatch = isGateProvenanceMismatched(gate, input.git);

    if (gate.status === "missing") {
      stale_reasons.push(`${name}_gate_log_missing`);
    }
    if (isStaleAge) {
      stale_reasons.push(
        `${name}_gate_log_older_than_${DEMA_STAND_STALE_AGE_HOURS}h`,
      );
    }
    if (isMismatch) {
      stale_reasons.push(`${name}_gate_provenance_mismatch`);
    } else if (
      gate.provenance_status === "unattributed" &&
      input.git.dirty_files > 0
    ) {
      stale_reasons.push(`${name}_gate_provenance_unattributed_on_dirty_tree`);
    }

    // S3* -> S3 Veto law: a gate failure from a stale (>24h) or provenance-mismatched
    // log is decayed/unattributed evidence. It triggers stale_proof (re-verify) and
    // is vetoed from masquerading as a current verified gate failure.
    if (gate.status === "fail") {
      const scored = scoreDemaSnrCandidate(
        {
          id: `gate_${name}`,
          label: `Gate ${name}`,
          snr: 5,
          evidence_confidence: isMismatch ? 1 : 5,
          human_impact: 5,
          reusability: 4,
          risk: 1,
          age_hours: gate.age_hours ?? 0,
          evidence_refs: [gate.log_path ?? `gate:${name}`],
        },
        { tau_hours: DEMA_STAND_STALE_AGE_HOURS },
      );
      if (!scored.stale && !isMismatch) {
        failing_gates.push(name);
      } else {
        stale_reasons.push(`${name}_gate_fail_stale_vetoed`);
      }
    }
  }
  return {
    tree_clean: input.git.dirty_files === 0,
    stale_proof: stale_reasons.length > 0,
    stale_reasons,
    failing_gates,
  };
}

// No fde.lens: "CLEAR" moral hazard when failing_gates > 0 or stale_proof === true.
function deriveFde(blockers, standing) {
  const buckets = { INWARD: [], OUTWARD: [], AUTHORITY: [], ECONOMIC: [] };
  for (const b of blockers) buckets[b.lens].push({ id: b.id, label: b.label });
  const present = DEMA_STAND_LENSES.filter((l) => buckets[l].length > 0);
  const hasInwardProofDefect =
    Boolean(standing) &&
    (standing.failing_gates.length > 0 || standing.stale_proof === true);
  let lens;
  if (present.length === 0) {
    lens = hasInwardProofDefect ? "INWARD" : "CLEAR";
  } else if (present.length === 1) {
    lens =
      hasInwardProofDefect && present[0] !== "INWARD" ? "MIXED" : present[0];
  } else {
    lens = "MIXED";
  }
  return {
    lens,
    inward: buckets.INWARD,
    outward: buckets.OUTWARD,
    authority: buckets.AUTHORITY,
    economic: buckets.ECONOMIC,
  };
}

function deriveNextAction(input, standing, fde) {
  if (standing.failing_gates.length > 0) {
    return {
      id: "fix_failing_gates",
      label: `Fix the failing local gate(s): ${standing.failing_gates.join(", ")}`,
      command: "npm test && npm run check",
      lens: "INWARD",
    };
  }
  if (!standing.tree_clean) {
    return {
      id: "resolve_dirty_tree",
      label: `Decide the ${input.git.dirty_files} dirty file(s): commit, stash, or drop`,
      command: "git status --short",
      lens: "INWARD",
    };
  }
  if (standing.stale_proof) {
    return {
      id: "rerun_gates",
      label: "Re-run the local gate set so proof binds to current HEAD",
      command: "npm test && npm run check",
      lens: "INWARD",
    };
  }
  if (fde.authority.length > 0) {
    return {
      id: "clear_authority_gate",
      label: `${fde.authority[0].label} (operator-only action)`,
      command: null,
      lens: "AUTHORITY",
    };
  }
  if (fde.outward.length > 0) {
    return {
      id: "address_outward_blocker",
      label: fde.outward[0].label,
      command: null,
      lens: "OUTWARD",
    };
  }
  if (fde.inward.length > 0) {
    return {
      id: "close_inward_blocker",
      label: fde.inward[0].label,
      command: null,
      lens: "INWARD",
    };
  }
  if (fde.economic.length > 0) {
    return {
      id: "economy_stays_blocked",
      label:
        "Economic lane stays blocked by design — continue the steward loop; no mint",
      command: null,
      lens: "ECONOMIC",
    };
  }
  return {
    id: "all_clear_pick_next_slice",
    label: "All clear — pick the next single slice (WIP = 1)",
    command: null,
    lens: null,
  };
}

function deriveOrbit(input, fde) {
  const commits = input.recent_commits;
  const docs = commits.filter((c) => c.kind === "docs").length;
  const others = commits.length - docs;
  const blockersOpen =
    fde.inward.length + fde.outward.length + fde.authority.length + fde.economic.length >
    0;
  const warning =
    docs >= DEMA_STAND_ORBIT_DOCS_THRESHOLD && others === 0 && blockersOpen;
  return {
    warning,
    reason: warning
      ? `${docs} docs-only commit(s) in the window while declared blockers stay open`
      : null,
  };
}

export function buildDemaStandPayload(rawInput) {
  const blocked_by = [];
  validateInput(rawInput, blocked_by);
  if (blocked_by.length > 0) {
    return Object.freeze({
      schema: DEMA_STAND_SCHEMA,
      truth_label: DEMA_STAND_TRUTH_LABEL,
      rejected: true,
      blocked_by: Object.freeze(blocked_by),
      boundary: demaStandBoundary(),
    });
  }
  const input = normalizeInput(rawInput);
  const standing = deriveStanding(input);
  const fde = deriveFde(input.blockers, standing);
  const next_action = deriveNextAction(input, standing, fde);
  const orbit = deriveOrbit(input, fde);
  const body = {
    schema: DEMA_STAND_SCHEMA,
    truth_label: DEMA_STAND_TRUTH_LABEL,
    observed_at_iso: input.observed_at_iso,
    input,
    standing,
    fde,
    next_action,
    drain: {
      declared: input.drain,
      status: input.drain === null ? "not_declared" : "declared",
    },
    orbit,
    what_this_proves: [
      "A deterministic standing card can be derived from injected local evidence and re-derived by any verifier.",
      "Exactly one next action is selected by a fixed priority ladder — never a menu, never a queue.",
      "The drain metric is operator-declared input, recorded verbatim; nothing is inferred about the operator.",
    ],
    what_this_does_not_prove: [
      "It does not prove the injected evidence is itself fresh or truthful — the gatherer's reads are trusted inputs.",
      "It does not prove live autonomy, scheduling, or any daily loop — each card is one bounded composition.",
      "It performs no runtime, network, model, mint, URP, or federation action.",
    ],
    boundary: demaStandBoundary(),
  };
  const content_hash = `sha256:${sha256(stableStringify(body))}`;
  return Object.freeze({ ...body, content_hash });
}

export function verifyDemaStand(payload) {
  const reject = (reason_code) =>
    Object.freeze({ ok: false, reason_code, schema: DEMA_STAND_SCHEMA });
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return reject("payload_not_object");
  }
  if (payload.rejected === true) return reject("payload_was_rejected");
  if (payload.schema !== DEMA_STAND_SCHEMA) return reject("schema_mismatch");
  if (payload.truth_label !== DEMA_STAND_TRUTH_LABEL) {
    return reject("truth_label_mismatch");
  }
  if (typeof payload.content_hash !== "string") {
    return reject("content_hash_missing");
  }
  const { content_hash, ...body } = payload;
  const recomputed = `sha256:${sha256(stableStringify(body))}`;
  if (recomputed !== content_hash) return reject("content_hash_mismatch");
  const boundary = payload.boundary ?? {};
  for (const [key, value] of Object.entries(boundary)) {
    if (value !== false) return reject(`boundary_not_false:${key}`);
  }
  const rebuilt = buildDemaStandPayload(payload.input);
  if (rebuilt.rejected === true) return reject("embedded_input_invalid");
  if (rebuilt.content_hash !== content_hash) {
    return reject("derived_fields_mismatch");
  }
  const na = payload.next_action;
  if (!na || typeof na !== "object" || Array.isArray(na) || !isText(na.id) || !isText(na.label)) {
    return reject("next_action_must_be_exactly_one");
  }
  return Object.freeze({
    ok: true,
    reason_code: "dema_stand_valid",
    schema: DEMA_STAND_SCHEMA,
    truth_label: DEMA_STAND_TRUTH_LABEL,
    content_hash,
  });
}

// ACCM Bee-Hive Quorum Gate: requires >= min_quorum valid, distinct standing
// receipts agreeing on (git.head, next_action.id) before promoting a consensus action.
export function evaluateAccmQuorum({ receipts, min_quorum = 2 } = {}) {
  const blocked_by = [];
  if (!Number.isInteger(min_quorum) || min_quorum < 1) {
    blocked_by.push("min_quorum_invalid");
  }
  if (!Array.isArray(receipts) || receipts.length === 0) {
    blocked_by.push("receipts_non_empty_array_required");
    return Object.freeze({
      promoted: false,
      quorum_count: 0,
      min_quorum,
      consensus_action_id: null,
      consensus_git_head: null,
      blocked_by: Object.freeze(blocked_by),
    });
  }
  const distinctValid = new Map();
  receipts.forEach((r, idx) => {
    const v = verifyDemaStand(r);
    if (!v.ok) {
      blocked_by.push(`receipt_${idx}_invalid:${v.reason_code}`);
      return;
    }
    if (!distinctValid.has(r.content_hash)) {
      distinctValid.set(r.content_hash, r);
    }
  });
  const validList = [...distinctValid.values()];
  if (validList.length < min_quorum) {
    blocked_by.push("quorum_not_met");
  }
  const actionIds = new Set(validList.map((r) => r.next_action.id));
  const heads = new Set(validList.map((r) => r.input.git.head));
  if (actionIds.size > 1) {
    blocked_by.push("quorum_action_disagreement");
  }
  if (heads.size > 1) {
    blocked_by.push("quorum_git_head_disagreement");
  }
  const promoted = blocked_by.length === 0;
  return Object.freeze({
    promoted,
    quorum_count: validList.length,
    min_quorum,
    consensus_action_id: promoted ? validList[0].next_action.id : null,
    consensus_git_head: promoted ? validList[0].input.git.head : null,
    blocked_by: Object.freeze(blocked_by),
  });
}

function evidenceStateFingerprint(payload) {
  const inp = payload.input;
  return sha256(
    stableStringify({
      git: inp.git,
      gates: {
        test: {
          status: inp.gates.test.status,
          tests_total: inp.gates.test.tests_total,
          log_path: inp.gates.test.log_path,
          provenance_status: inp.gates.test.provenance_status ?? null,
        },
        check: {
          status: inp.gates.check.status,
          log_path: inp.gates.check.log_path,
          provenance_status: inp.gates.check.provenance_status ?? null,
        },
      },
      blockers: inp.blockers,
      standing: payload.standing,
    }),
  );
}

// ACCM Hysteresis Gate: suppresses repeating the identical next_action across
// consecutive cycles when the underlying evidence state fingerprint has not changed.
export function evaluateAccmHysteresis({ previous_receipt, current_payload } = {}) {
  const prevVerdict = verifyDemaStand(previous_receipt);
  const currVerdict = verifyDemaStand(current_payload);
  if (!prevVerdict.ok || !currVerdict.ok) {
    return Object.freeze({
      ok: false,
      repeat_suppressed: false,
      state_changed: null,
      reason: "invalid_receipt_or_payload",
    });
  }
  const prevFp = evidenceStateFingerprint(previous_receipt);
  const currFp = evidenceStateFingerprint(current_payload);
  const state_changed = prevFp !== currFp;
  const sameAction =
    previous_receipt.next_action.id === current_payload.next_action.id;
  const repeat_suppressed = sameAction && !state_changed;
  return Object.freeze({
    ok: true,
    repeat_suppressed,
    state_changed,
    previous_state_fingerprint: `sha256:${prevFp}`,
    current_state_fingerprint: `sha256:${currFp}`,
    next_action_id: current_payload.next_action.id,
    reason: repeat_suppressed
      ? "identical_next_action_without_new_evidence"
      : "admissible_transition",
  });
}

export function runDemaStand({ consent, input } = {}) {
  const boundary = demaStandBoundary();
  const plan = planDemaStand({ consent, input });
  if (!plan.eligible) {
    return Object.freeze({
      ok: false,
      schema: DEMA_STAND_SCHEMA,
      truth_label: DEMA_STAND_TRUTH_LABEL,
      blocked_by: plan.blocked_by,
      boundary,
    });
  }
  const payload = buildDemaStandPayload(input);
  const verdict = verifyDemaStand(payload);
  const blocked_by = [];
  if (verdict.ok !== true) blocked_by.push(`verify_failed:${verdict.reason_code}`);
  const tampered = verifyDemaStand({ ...payload, truth_label: "FORGED" });
  if (tampered.ok !== false) blocked_by.push("tamper_check_failed");
  if (blocked_by.length > 0) {
    return Object.freeze({
      ok: false,
      schema: DEMA_STAND_SCHEMA,
      truth_label: DEMA_STAND_TRUTH_LABEL,
      blocked_by: Object.freeze(blocked_by),
      boundary,
    });
  }
  return Object.freeze({
    ok: true,
    schema: DEMA_STAND_SCHEMA,
    truth_label: DEMA_STAND_TRUTH_LABEL,
    content_hash: payload.content_hash,
    boundary,
    blocked_by: Object.freeze([]),
    payload,
  });
}
