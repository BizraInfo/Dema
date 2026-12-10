// QUALIFICATION-THERMAL-ATTESTATION-1A — a receipt may not claim a pass it did
// not earn, and it may not earn one without saying what it cost the machine.
//
// WHY THIS EXISTS. Measured 2026-12-09 on this node, in one campaign:
//   * a shard was recorded complete with exit=1 and ZERO test results, because a
//     spawn bug made the child fail before running anything;
//   * 22 finished shards were invalidated because the result counter only matched
//     unindented lines, so a passing run looked empty;
//   * a single-shot coverage run ABORTED at 95 C after 2 seconds having logged
//     301 tests and flushing no lcov at all;
//   * 12 test files legitimately drive the package to 88-98 C, so the only way
//     to finish on this host was to assemble coverage from many invocations.
// Every one of those is a receipt that could have said "passed" while meaning
// something weaker. Three of them were the harness lying to itself.
//
// This kernel does not measure anything and touches nothing. It takes what a run
// reports and refuses the claim when the report cannot support it.
//
// Pure kernel: no imports, no clock, no randomness, no I/O. Deterministic.

export const THERMAL_ATTESTATION_SCHEMA = Object.freeze(
  "bizra.qualification.thermal_attestation.v0.1",
);

// The package ceiling where Intel parts begin to throttle. A peak at or above
// this is not a pass; it is a thermal event that happened to finish.
export const TJMAX_C = 100;

// At or above this, a run is running the machine at its limit. It may still
// pass, but the receipt must SAY so — an unflagged 98 C is the shape of a
// qualification that will not survive repetition.
export const AT_LIMIT_C = 92;

export const REFUSAL = Object.freeze({
  EMPTY_RESULTS: "empty_results",
  ABORT_CLAIMED_COMPLETE: "abort_claimed_complete",
  SINGLE_SHOT_MISREPRESENTED: "single_shot_misrepresented",
  RESULT_COUNT_CONTRADICTS: "result_count_contradicts",
  PEAK_AT_TJMAX: "peak_at_tjmax",
  PEAK_AT_LIMIT_UNFLAGGED: "peak_at_limit_unflagged",
  COVERAGE_OVERSTATED: "coverage_overstated",
  THRESHOLDS_SKIPPED: "thresholds_skipped",
  MALFORMED: "malformed_attestation",
});

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Build a frozen attestation. Validation is the verifier's job, not the
 * builder's: a builder that refuses would tempt the caller to construct the
 * object by hand instead, and then nothing checks it.
 */
export function buildThermalAttestation(input = {}) {
  const invocations = Array.isArray(input.invocations) ? input.invocations : [];
  return Object.freeze({
    schema: THERMAL_ATTESTATION_SCHEMA,
    commit: input.commit ?? null,
    at_utc: input.at_utc ?? null,
    unit: input.unit ?? null, // "single-shot" | "batch" | "file"
    method: input.method ?? null, // "single-shot" | "assembled"
    invocations: Object.freeze(
      invocations.map((i) =>
        Object.freeze({
          kind: i.kind ?? null,
          files: i.files ?? 0,
          ok: i.ok ?? 0,
          not_ok: i.not_ok ?? 0,
          aborted_at_c: i.aborted_at_c ?? null,
          has_summary: i.has_summary === true,
          // An assembled run legitimately aborts some invocations and completes
          // those same files later. The runner must SAY so; an unresolved abort
          // is still refused. This flag is a claim, like every other field — the
          // kernel checks consistency, not ground truth.
          resolved_by_later_run: i.resolved_by_later_run === true,
        }),
      ),
    ),
    coverage: Object.freeze({
      files_covered: input.coverage?.files_covered ?? 0,
      files_total: input.coverage?.files_total ?? 0,
      thresholds_run: input.coverage?.thresholds_run === true,
      lines: input.coverage?.lines ?? null,
      branches: input.coverage?.branches ?? null,
      functions: input.coverage?.functions ?? null,
    }),
    thermal: Object.freeze({
      peak_c: input.thermal?.peak_c ?? null,
      tjmax_c: input.thermal?.tjmax_c ?? TJMAX_C,
      start_below_c: input.thermal?.start_below_c ?? null,
      abort_at_c: input.thermal?.abort_at_c ?? null,
      at_limit_flagged: input.thermal?.at_limit_flagged === true,
    }),
    pass_claimed: input.pass_claimed === true,
  });
}

/**
 * Verify an attestation. Returns every refusal it can justify, not the first one:
 * a receipt that hides three problems should report three.
 */
export function verifyThermalAttestation(a) {
  const refusals = [];
  const add = (code, detail) => refusals.push(Object.freeze({ code, detail }));

  if (!isObj(a) || a.schema !== THERMAL_ATTESTATION_SCHEMA) {
    return Object.freeze({
      ok: false,
      refusals: Object.freeze([
        Object.freeze({ code: REFUSAL.MALFORMED, detail: `schema must be ${THERMAL_ATTESTATION_SCHEMA}` }),
      ]),
    });
  }

  const inv = Array.isArray(a.invocations) ? a.invocations : [];
  const cov = isObj(a.coverage) ? a.coverage : {};
  const th = isObj(a.thermal) ? a.thermal : {};

  const okTotal = inv.reduce((n, i) => n + (isNum(i.ok) ? i.ok : 0), 0);
  const notOkTotal = inv.reduce((n, i) => n + (isNum(i.not_ok) ? i.not_ok : 0), 0);
  const aborted = inv.filter((i) => isNum(i.aborted_at_c));
  const unresolvedAborts = aborted.filter((i) => i.resolved_by_later_run !== true);
  const noSummary = inv.filter((i) => i.has_summary !== true);

  // 1. EMPTY IS NOT PASS. The exact shape of the spawn bug: exit=1, zero results.
  if (a.pass_claimed && okTotal + notOkTotal === 0) {
    add(REFUSAL.EMPTY_RESULTS, "a pass is claimed with zero test results recorded");
  }

  // 2. An aborted invocation cannot be counted as covered work UNLESS a later run
  //    covered the same files — and then the runner has to say so explicitly.
  if (a.pass_claimed && unresolvedAborts.length > 0) {
    add(
      REFUSAL.ABORT_CLAIMED_COMPLETE,
      `${unresolvedAborts.length} unresolved abort(s) at ${unresolvedAborts.map((i) => i.aborted_at_c).join(", ")} C while a pass is claimed`,
    );
  }

  // 3. A truncated stream did not finish. No summary means the child was killed.
  if (a.pass_claimed && noSummary.length > 0) {
    add(
      REFUSAL.RESULT_COUNT_CONTRADICTS,
      `${noSummary.length} invocation(s) produced no TAP summary — the stream ended before the run did`,
    );
  }

  // 4. "single-shot" is a stronger claim than "assembled" and must not be borrowed.
  if (a.method === "single-shot" && inv.length > 1) {
    add(REFUSAL.SINGLE_SHOT_MISREPRESENTED, `${inv.length} invocations cannot be described as single-shot`);
  }
  if (a.method === "single-shot" && a.unit !== "single-shot") {
    add(REFUSAL.SINGLE_SHOT_MISREPRESENTED, `unit is "${a.unit}", which is not a single-shot unit`);
  }

  // 5. Thermal reality.
  if (isNum(th.peak_c)) {
    const tj = isNum(th.tjmax_c) ? th.tjmax_c : TJMAX_C;
    if (th.peak_c >= tj) {
      add(REFUSAL.PEAK_AT_TJMAX, `peak ${th.peak_c} C is at or above TjMax ${tj} C`);
    } else if (th.peak_c >= AT_LIMIT_C && th.at_limit_flagged !== true) {
      add(
        REFUSAL.PEAK_AT_LIMIT_UNFLAGGED,
        `peak ${th.peak_c} C is at the thermal limit but the receipt does not flag it`,
      );
    }
  } else if (a.pass_claimed) {
    add(REFUSAL.MALFORMED, "a pass is claimed with no thermal peak recorded");
  }

  // 6. Coverage arithmetic. 100% with refusals listed is a contradiction.
  const covered = isNum(cov.files_covered) ? cov.files_covered : -1;
  const total = isNum(cov.files_total) ? cov.files_total : -1;
  if (covered < 0 || total <= 0) {
    if (a.pass_claimed) add(REFUSAL.MALFORMED, "file coverage is missing or non-numeric");
  } else if (covered > total) {
    add(REFUSAL.COVERAGE_OVERSTATED, `files_covered ${covered} exceeds files_total ${total}`);
  } else if (
    covered === total &&
    (unresolvedAborts.length > 0 ||
      noSummary.filter((i) => i.resolved_by_later_run !== true).length > 0)
  ) {
    // A truncated invocation is not by itself a coverage contradiction: an
    // assembled run routinely kills one and covers those files in a later one.
    // It IS a contradiction when nothing declares that later run happened.
    add(
      REFUSAL.COVERAGE_OVERSTATED,
      "complete coverage is claimed while an invocation was truncated and not resolved by a later run",
    );
  }

  // 7. A qualification pass with the coverage thresholds never run is a different
  //    claim than one that passed them. Say which.
  if (a.pass_claimed && cov.thresholds_run !== true) {
    add(REFUSAL.THRESHOLDS_SKIPPED, "pass claimed without the coverage thresholds having run");
  }

  return Object.freeze({ ok: refusals.length === 0, refusals: Object.freeze(refusals) });
}
