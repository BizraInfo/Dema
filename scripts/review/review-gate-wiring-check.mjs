#!/usr/bin/env node
// SP-4 / REVIEW-GATE-WIRING-1A — Enforces zero silent orphans across scripts/review/*.mjs.
//
// Every .mjs script in scripts/review/ must belong to EITHER:
//   1. scripts/check.mjs (wired directly as an active repository qualification gate), OR
//   2. DOCUMENTED_NON_CHECK_MJS_REVIEW_SCRIPTS (explicitly classified as
//      WIRED_ELSEWHERE or INTENTIONAL_STANDALONE with exact owner_ref citation).

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REVIEW_GATE_WIRING_SCHEMA =
  "bizra.dema.review.review_gate_wiring.v0.1";

export const VALID_NON_CHECK_CLASSIFICATIONS = Object.freeze([
  "WIRED_ELSEWHERE",
  "INTENTIONAL_STANDALONE",
]);

export const DOCUMENTED_NON_CHECK_MJS_REVIEW_SCRIPTS = Object.freeze([
  Object.freeze({
    script: "first-encounter-p4-acceptance.mjs",
    classification: "INTENTIONAL_STANDALONE",
    owner_ref: "scripts/review/first-encounter-p4-acceptance.mjs:9",
    reason:
      "Live HTTP server acceptance probe requiring a running local UI endpoint (http://127.0.0.1:3123).",
  }),
  Object.freeze({
    script: "gitleaks-dual-eval.mjs",
    classification: "WIRED_ELSEWHERE",
    owner_ref: ".github/workflows/gitleaks.yml:145",
    reason:
      "Invoked by .github/workflows/gitleaks.yml:145, .github/workflows/bizra-review.yml:39, and scripts/review/scan-secrets.mjs:27 with a gitleaks report artifact.",
  }),
  Object.freeze({
    script: "local-model-pulse-binding-fixtures.mjs",
    classification: "INTENTIONAL_STANDALONE",
    owner_ref: "tests/local-model-pulse-binding-preview.test.js:20",
    reason: "Shared deterministic fixture library imported by unit tests.",
  }),
  Object.freeze({
    script: "materialization-pulse-e2e-fixtures.mjs",
    classification: "INTENTIONAL_STANDALONE",
    owner_ref: "tests/node0-materialization-pulse-e2e-preview.test.js:35",
    reason: "Shared deterministic fixture library imported by e2e preview tests.",
  }),
  Object.freeze({
    script: "node0-library-safe-plan-replay.mjs",
    classification: "INTENTIONAL_STANDALONE",
    owner_ref: "tests/node0-library-safe-plan.test.js:16",
    reason:
      "Parameterized replay CLI (--root <dir> --artifacts <dir>) spawned directly by tests/node0-library-safe-plan.test.js.",
  }),
  Object.freeze({
    script: "plan-branch-preview-fixtures.mjs",
    classification: "INTENTIONAL_STANDALONE",
    owner_ref: "tests/plan-branch-preview.test.js:17",
    reason: "Shared deterministic fixture library imported by plan-branch tests.",
  }),
  Object.freeze({
    script: "pr-class.mjs",
    classification: "WIRED_ELSEWHERE",
    owner_ref: ".github/workflows/bizra-review.yml:95",
    reason:
      "Invoked in CI by .github/workflows/bizra-review.yml:95 with --class $BIZRA_REVIEW_CLASS and tested in tests/review-gate.test.js:9.",
  }),
  Object.freeze({
    script: "receipt-integrity.mjs",
    classification: "WIRED_ELSEWHERE",
    owner_ref: ".github/workflows/bizra-review.yml:102",
    reason:
      "Invoked in CI by .github/workflows/bizra-review.yml:102 with --class $BIZRA_REVIEW_CLASS.",
  }),
  Object.freeze({
    script: "scan-secrets.mjs",
    classification: "WIRED_ELSEWHERE",
    owner_ref: "package.json:66",
    reason:
      "Invoked via npm run scan:secrets (package.json:66); downloads/verifies gitleaks binary and runs gitleaks-dual-eval.mjs.",
  }),
  Object.freeze({
    script: "sovereign-voice-turn-preview-fixtures.mjs",
    classification: "INTENTIONAL_STANDALONE",
    owner_ref: "tests/sovereign-voice-turn-preview.test.js:20",
    reason: "Shared deterministic fixture library imported by voice-turn tests.",
  }),
]);

function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

export function auditReviewGateWiring({
  reviewScripts,
  checkSource,
  manifest = DOCUMENTED_NON_CHECK_MJS_REVIEW_SCRIPTS,
} = {}) {
  const blocked_by = [];
  if (!Array.isArray(reviewScripts) || !reviewScripts.every(isNonEmptyString)) {
    return Object.freeze({
      schema: REVIEW_GATE_WIRING_SCHEMA,
      ok: false,
      blocked_by: Object.freeze(["review_scripts_array_required"]),
    });
  }
  if (!isNonEmptyString(checkSource)) {
    return Object.freeze({
      schema: REVIEW_GATE_WIRING_SCHEMA,
      ok: false,
      blocked_by: Object.freeze(["check_source_string_required"]),
    });
  }
  if (!Array.isArray(manifest)) {
    return Object.freeze({
      schema: REVIEW_GATE_WIRING_SCHEMA,
      ok: false,
      blocked_by: Object.freeze(["manifest_array_required"]),
    });
  }

  const malformed_manifest_entries = [];
  const manifestMap = new Map();
  manifest.forEach((entry, idx) => {
    if (
      !entry ||
      typeof entry !== "object" ||
      !isNonEmptyString(entry.script) ||
      !VALID_NON_CHECK_CLASSIFICATIONS.includes(entry.classification) ||
      !isNonEmptyString(entry.owner_ref) ||
      !isNonEmptyString(entry.reason)
    ) {
      malformed_manifest_entries.push(`index_${idx}`);
      return;
    }
    if (manifestMap.has(entry.script)) {
      malformed_manifest_entries.push(`duplicate:${entry.script}`);
      return;
    }
    manifestMap.set(entry.script, entry);
  });

  const sortedScripts = [...new Set(reviewScripts)].sort();
  const scriptSet = new Set(sortedScripts);
  const wired_in_check = [];
  const documented_non_check = [];
  const orphan_scripts = [];
  const double_listed_scripts = [];

  for (const script of sortedScripts) {
    const inCheck = checkSource.includes(`scripts/review/${script}`);
    const inManifest = manifestMap.has(script);
    if (inCheck && inManifest) {
      double_listed_scripts.push(script);
    } else if (inCheck) {
      wired_in_check.push(script);
    } else if (inManifest) {
      documented_non_check.push(script);
    } else {
      orphan_scripts.push(script);
    }
  }

  const phantom_manifest_entries = [...manifestMap.keys()].filter(
    (s) => !scriptSet.has(s),
  );

  if (malformed_manifest_entries.length > 0) {
    blocked_by.push(
      ...malformed_manifest_entries.map((m) => `malformed_manifest:${m}`),
    );
  }
  if (orphan_scripts.length > 0) {
    blocked_by.push(...orphan_scripts.map((s) => `orphan_review_gate:${s}`));
  }
  if (double_listed_scripts.length > 0) {
    blocked_by.push(
      ...double_listed_scripts.map((s) => `double_listed_review_gate:${s}`),
    );
  }
  if (phantom_manifest_entries.length > 0) {
    blocked_by.push(
      ...phantom_manifest_entries.map((s) => `phantom_manifest_entry:${s}`),
    );
  }

  return Object.freeze({
    schema: REVIEW_GATE_WIRING_SCHEMA,
    ok: blocked_by.length === 0,
    total_review_scripts: sortedScripts.length,
    wired_in_check_count: wired_in_check.length,
    documented_non_check_count: documented_non_check.length,
    orphan_scripts: Object.freeze(orphan_scripts),
    double_listed_scripts: Object.freeze(double_listed_scripts),
    phantom_manifest_entries: Object.freeze(phantom_manifest_entries),
    malformed_manifest_entries: Object.freeze(malformed_manifest_entries),
    blocked_by: Object.freeze(blocked_by),
  });
}

export function runReviewGateWiringCheck({
  repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../.."),
} = {}) {
  const reviewDir = join(repoRoot, "scripts", "review");
  const checkPath = join(repoRoot, "scripts", "check.mjs");
  const reviewScripts = readdirSync(reviewDir)
    .filter((f) => f.endsWith(".mjs"))
    .sort();
  const checkSource = readFileSync(checkPath, "utf8");
  return auditReviewGateWiring({
    reviewScripts,
    checkSource,
    manifest: DOCUMENTED_NON_CHECK_MJS_REVIEW_SCRIPTS,
  });
}

/* c8 ignore start */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = runReviewGateWiringCheck();
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("DEMA - REVIEW-GATE-WIRING-1A");
    console.log(`  schema: ${report.schema}`);
    console.log(`  total_review_scripts: ${report.total_review_scripts}`);
    console.log(`  wired_in_check: ${report.wired_in_check_count}`);
    console.log(`  documented_non_check: ${report.documented_non_check_count}`);
    console.log(`  result: ${report.ok ? "PASS" : "FAIL"}`);
    for (const b of report.blocked_by) console.log(`    ${b}`);
  }
  if (!report.ok) process.exit(1);
}
/* c8 ignore stop */
