// Red-first suite for QUALIFICATION-THERMAL-ATTESTATION-1A.
//
// Each RED case below is a shape this campaign actually produced on 2026-12-09,
// not a hypothetical. A verifier that cannot refuse the receipts we really wrote
// is decoration.

import test from "node:test";
import assert from "node:assert/strict";

import {
  THERMAL_ATTESTATION_SCHEMA,
  TJMAX_C,
  AT_LIMIT_C,
  REFUSAL,
  buildThermalAttestation,
  verifyThermalAttestation,
} from "../packages/core/src/qualification-thermal-attestation.js";

const codes = (a) => verifyThermalAttestation(a).refusals.map((r) => r.code);

// An honest assembled receipt: many batches, every one with a summary, thresholds
// run, peak recorded and flagged because it sits at the limit.
const honest = buildThermalAttestation({
  commit: "95b29d73",
  at_utc: "2026-12-09T00:00:00Z",
  unit: "file",
  method: "assembled",
  invocations: [
    { kind: "batch", files: 10, ok: 120, not_ok: 0, has_summary: true },
    { kind: "file", files: 1, ok: 31, not_ok: 0, has_summary: true },
  ],
  coverage: {
    files_covered: 819,
    files_total: 819,
    thresholds_run: true,
    lines: 96.1,
    branches: 85.0,
    functions: 96.4,
  },
  thermal: { peak_c: 93, tjmax_c: TJMAX_C, start_below_c: 72, abort_at_c: 88, at_limit_flagged: true },
  pass_claimed: true,
});

test("GREEN — an assembled receipt that says what it is, with thresholds run, verifies", () => {
  const v = verifyThermalAttestation(honest);
  assert.deepEqual(v.refusals, []);
  assert.equal(v.ok, true);
  assert.equal(honest.schema, THERMAL_ATTESTATION_SCHEMA);
  assert.ok(Object.isFrozen(honest));
});

test("RED — empty is not pass: exit with zero results cannot be counted complete", () => {
  // The spawn bug: `node node …` exited 1 with ok=0 notOk=0 and was recorded done.
  const bad = buildThermalAttestation({
    unit: "batch",
    method: "assembled",
    invocations: [{ kind: "batch", files: 10, ok: 0, not_ok: 0, has_summary: false }],
    coverage: { files_covered: 10, files_total: 10, thresholds_run: true },
    thermal: { peak_c: 70 },
    pass_claimed: true,
  });
  assert.ok(codes(bad).includes(REFUSAL.EMPTY_RESULTS));
});

test("RED — an aborted invocation cannot be claimed as complete coverage", () => {
  const bad = buildThermalAttestation({
    unit: "batch",
    method: "assembled",
    invocations: [
      { kind: "batch", files: 10, ok: 22, not_ok: 0, aborted_at_c: 94, has_summary: false },
      { kind: "batch", files: 10, ok: 120, not_ok: 0, has_summary: true },
    ],
    coverage: { files_covered: 20, files_total: 20, thresholds_run: true },
    thermal: { peak_c: 94, at_limit_flagged: true },
    pass_claimed: true,
  });
  const c = codes(bad);
  assert.ok(c.includes(REFUSAL.ABORT_CLAIMED_COMPLETE));
  assert.ok(c.includes(REFUSAL.COVERAGE_OVERSTATED));
});

test("GREEN — an assembled run may carry aborts IF each is resolved by a later run", () => {
  const ok = buildThermalAttestation({
    unit: "file",
    method: "assembled",
    invocations: [
      { kind: "batch", files: 10, ok: 22, not_ok: 0, aborted_at_c: 94, has_summary: false, resolved_by_later_run: true },
      { kind: "file", files: 10, ok: 134, not_ok: 0, has_summary: true },
    ],
    coverage: { files_covered: 10, files_total: 10, thresholds_run: true },
    thermal: { peak_c: 94, at_limit_flagged: true },
    pass_claimed: true,
  });
  // The resolved abort is NOT itself a refusal — that is the point of the flag.
  // But the truncated stream still is, and so is claiming 100% coverage beside it:
  // a killed invocation covered nothing, whatever its file count says.
  const c = codes(ok);
  assert.ok(c.includes(REFUSAL.RESULT_COUNT_CONTRADICTS), "a truncated stream did not finish");
  assert.ok(
    !c.includes(REFUSAL.ABORT_CLAIMED_COMPLETE),
    "a resolved abort must not be reported as an unresolved one",
  );
  assert.ok(
    !c.includes(REFUSAL.COVERAGE_OVERSTATED),
    "files covered by a later run are covered, whatever killed the earlier one",
  );
});

test("RED — an UNRESOLVED abort beside a claimed pass is refused", () => {
  const bad = buildThermalAttestation({
    unit: "batch",
    method: "assembled",
    invocations: [
      { kind: "batch", files: 10, ok: 22, not_ok: 0, aborted_at_c: 94, has_summary: false, resolved_by_later_run: false },
    ],
    coverage: { files_covered: 9, files_total: 10, thresholds_run: true },
    thermal: { peak_c: 94, at_limit_flagged: true },
    pass_claimed: true,
  });
  assert.ok(codes(bad).includes(REFUSAL.ABORT_CLAIMED_COMPLETE));
});

test("RED — 100% coverage beside an UNRESOLVED truncation is a contradiction", () => {
  const bad = buildThermalAttestation({
    unit: "file", method: "assembled",
    invocations: [{ kind: "file", files: 5, ok: 13, not_ok: 0, aborted_at_c: 95, has_summary: false }],
    coverage: { files_covered: 5, files_total: 5, thresholds_run: true },
    thermal: { peak_c: 95, at_limit_flagged: true },
    pass_claimed: false,
  });
  assert.ok(codes(bad).includes(REFUSAL.COVERAGE_OVERSTATED));
});

test("RED — a truncated stream (no TAP summary) did not finish", () => {
  const bad = buildThermalAttestation({
    unit: "file",
    method: "assembled",
    invocations: [{ kind: "file", files: 1, ok: 13, not_ok: 0, has_summary: false }],
    coverage: { files_covered: 1, files_total: 1, thresholds_run: true },
    thermal: { peak_c: 75 },
    pass_claimed: true,
  });
  assert.ok(codes(bad).includes(REFUSAL.RESULT_COUNT_CONTRADICTS));
});

test("RED — 'single-shot' is a stronger claim and cannot be borrowed", () => {
  const bad = buildThermalAttestation({
    unit: "batch",
    method: "single-shot",
    invocations: [
      { kind: "batch", files: 10, ok: 10, not_ok: 0, has_summary: true },
      { kind: "batch", files: 10, ok: 10, not_ok: 0, has_summary: true },
    ],
    coverage: { files_covered: 20, files_total: 20, thresholds_run: true },
    thermal: { peak_c: 70 },
    pass_claimed: true,
  });
  const c = codes(bad);
  assert.ok(c.includes(REFUSAL.SINGLE_SHOT_MISREPRESENTED));
  assert.ok(c.length >= 2, "both the invocation count and the unit are misrepresented");
});

test("RED — a peak at TjMax is a thermal event that finished, not a pass", () => {
  const bad = buildThermalAttestation({
    unit: "file",
    method: "assembled",
    invocations: [{ kind: "file", files: 1, ok: 16, not_ok: 0, has_summary: true }],
    coverage: { files_covered: 1, files_total: 1, thresholds_run: true },
    thermal: { peak_c: TJMAX_C, at_limit_flagged: true },
    pass_claimed: true,
  });
  assert.ok(codes(bad).includes(REFUSAL.PEAK_AT_TJMAX));
});

test("RED — 98 C unflagged is the shape of a qualification that will not repeat", () => {
  const unflagged = buildThermalAttestation({
    unit: "file",
    method: "assembled",
    invocations: [{ kind: "file", files: 1, ok: 16, not_ok: 0, has_summary: true }],
    coverage: { files_covered: 1, files_total: 1, thresholds_run: true },
    thermal: { peak_c: 98, at_limit_flagged: false },
    pass_claimed: true,
  });
  assert.ok(codes(unflagged).includes(REFUSAL.PEAK_AT_LIMIT_UNFLAGGED));

  const flagged = buildThermalAttestation({
    unit: "file",
    method: "assembled",
    invocations: [{ kind: "file", files: 1, ok: 16, not_ok: 0, has_summary: true }],
    coverage: { files_covered: 1, files_total: 1, thresholds_run: true },
    thermal: { peak_c: 98, at_limit_flagged: true },
    pass_claimed: true,
  });
  assert.equal(verifyThermalAttestation(flagged).ok, true, "flagged at-limit is honest, not refused");
});

test("RED — coverage cannot exceed the tree, nor be 100% with a refusal beside it", () => {
  const over = buildThermalAttestation({
    unit: "batch",
    method: "assembled",
    invocations: [{ kind: "batch", files: 10, ok: 5, not_ok: 0, has_summary: true }],
    coverage: { files_covered: 900, files_total: 819, thresholds_run: true },
    thermal: { peak_c: 70 },
    pass_claimed: true,
  });
  assert.ok(codes(over).includes(REFUSAL.COVERAGE_OVERSTATED));
});

test("RED — a pass claimed without running the thresholds is a different claim", () => {
  const bad = buildThermalAttestation({
    unit: "batch",
    method: "assembled",
    invocations: [{ kind: "batch", files: 10, ok: 100, not_ok: 0, has_summary: true }],
    coverage: { files_covered: 10, files_total: 819, thresholds_run: false },
    thermal: { peak_c: 70 },
    pass_claimed: true,
  });
  assert.ok(codes(bad).includes(REFUSAL.THRESHOLDS_SKIPPED));
});

test("REGRESSION PIN — the 2026-12-09 single-shot coverage attempt is refused", () => {
  // Measured: aborted at 95 C after 2 s, 301 tests logged, no lcov flushed, and
  // it covered 0 of 819 files before the governor killed the process group.
  const attempt = buildThermalAttestation({
    commit: "95b29d73",
    at_utc: "2026-12-09T00:00:00Z",
    unit: "single-shot",
    method: "single-shot",
    invocations: [{ kind: "batch", files: 819, ok: 301, not_ok: 0, aborted_at_c: 95, has_summary: false }],
    coverage: { files_covered: 0, files_total: 819, thresholds_run: false },
    thermal: { peak_c: 95, tjmax_c: TJMAX_C, at_limit_flagged: false },
    pass_claimed: true,
  });
  const c = codes(attempt);
  for (const code of [
    REFUSAL.ABORT_CLAIMED_COMPLETE,
    REFUSAL.RESULT_COUNT_CONTRADICTS,
    REFUSAL.PEAK_AT_LIMIT_UNFLAGGED,
    REFUSAL.THRESHOLDS_SKIPPED,
  ]) {
    assert.ok(c.includes(code), `expected ${code}, got ${JSON.stringify(c)}`);
  }
});

test("MALFORMED — wrong schema is refused, never treated as empty-but-fine", () => {
  assert.deepEqual(codes({ schema: "not.it" }), [REFUSAL.MALFORMED]);
  assert.deepEqual(codes(null), [REFUSAL.MALFORMED]);
});

test("the thresholds are constants, not per-call arguments", () => {
  assert.equal(TJMAX_C, 100);
  assert.equal(AT_LIMIT_C, 92);
  assert.ok(AT_LIMIT_C < TJMAX_C, "the at-limit warning must fire before TjMax");
});
