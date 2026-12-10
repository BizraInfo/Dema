import test from "node:test";
import assert from "node:assert/strict";

import {
  REVIEW_GATE_WIRING_SCHEMA,
  DOCUMENTED_NON_CHECK_MJS_REVIEW_SCRIPTS,
  auditReviewGateWiring,
  runReviewGateWiringCheck,
} from "../scripts/review/review-gate-wiring-check.mjs";

test("live repository has zero silent orphan review gates", () => {
  const report = runReviewGateWiringCheck();
  assert.equal(report.schema, REVIEW_GATE_WIRING_SCHEMA);
  assert.equal(report.ok, true, report.blocked_by.join(", "));
  assert.deepEqual(report.orphan_scripts, []);
  assert.deepEqual(report.double_listed_scripts, []);
  assert.deepEqual(report.phantom_manifest_entries, []);
  assert.equal(
    report.wired_in_check_count + report.documented_non_check_count,
    report.total_review_scripts,
  );
  assert.equal(
    report.documented_non_check_count,
    DOCUMENTED_NON_CHECK_MJS_REVIEW_SCRIPTS.length,
  );
});

test("auditReviewGateWiring fails closed on orphan, double-listed, phantom, or malformed entries", () => {
  assert.equal(auditReviewGateWiring({ reviewScripts: null }).ok, false);
  assert.equal(
    auditReviewGateWiring({ reviewScripts: ["a.mjs"], checkSource: "" }).ok,
    false,
  );
  assert.equal(
    auditReviewGateWiring({
      reviewScripts: ["a.mjs"],
      checkSource: "scripts/review/a.mjs",
      manifest: null,
    }).ok,
    false,
  );

  const report = auditReviewGateWiring({
    reviewScripts: ["wired.mjs", "double.mjs", "orphan.mjs"],
    checkSource: "node scripts/review/wired.mjs\nnode scripts/review/double.mjs",
    manifest: [
      {
        script: "double.mjs",
        classification: "WIRED_ELSEWHERE",
        owner_ref: "package.json:1",
        reason: "Also in check",
      },
      {
        script: "double.mjs",
        classification: "WIRED_ELSEWHERE",
        owner_ref: "package.json:2",
        reason: "Duplicate entry",
      },
      {
        script: "phantom.mjs",
        classification: "INTENTIONAL_STANDALONE",
        owner_ref: "tests/foo.test.js:1",
        reason: "Does not exist on disk",
      },
      {
        script: "",
        classification: "BOGUS",
        owner_ref: "",
        reason: "",
      },
    ],
  });
  assert.equal(report.ok, false);
  assert.ok(report.blocked_by.includes("orphan_review_gate:orphan.mjs"));
  assert.ok(report.blocked_by.includes("double_listed_review_gate:double.mjs"));
  assert.ok(report.blocked_by.includes("phantom_manifest_entry:phantom.mjs"));
  assert.ok(report.blocked_by.includes("malformed_manifest:duplicate:double.mjs"));
  assert.ok(report.blocked_by.includes("malformed_manifest:index_3"));
});
