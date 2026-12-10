#!/usr/bin/env node
// DEMA-GATE-SLO-1A — review gate. Runs the slice proof loop and emits the verdict.

import { pathToFileURL } from "node:url";

import {
  runDemaGateSlo,
  DEMA_GATE_SLO_SCHEMA,
  DEMA_GATE_SLO_TRUTH_LABEL,
  DEMA_GATE_SLO_GO_PHRASE,
} from "../../packages/core/src/dema-gate-slo.js";

const JSON_MODE = process.argv.includes("--json");

export const DEMA_GATE_SLO_CANONICAL_FIXTURE = Object.freeze({
  max_stale_hours: 24,
  coverage: Object.freeze({
    lines_pct: 95.47,
    branches_pct: 84.05,
    functions_pct: 97.54,
  }),
  runs: Object.freeze([
    Object.freeze({
      run_id: "sp1-test-8f7e84f9",
      git_head: "8f7e84f9",
      status: "pass",
      duration_seconds: 76.22,
      age_hours: 0.53,
    }),
    Object.freeze({
      run_id: "sp2-test-fa2727fd",
      git_head: "fa2727fd",
      status: "pass",
      duration_seconds: 76.16,
      age_hours: 0.48,
    }),
  ]),
});

export function runDemaGateSloCheck() {
  return runDemaGateSlo({
    consent: DEMA_GATE_SLO_GO_PHRASE,
    input: DEMA_GATE_SLO_CANONICAL_FIXTURE,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = runDemaGateSloCheck();

  if (JSON_MODE) {
    const { payload: _payload, ...json } = result;
    console.log(JSON.stringify(json, null, 2));
  } else {
    console.log("DEMA - DEMA-GATE-SLO-1A");
    console.log(`  schema: ${DEMA_GATE_SLO_SCHEMA}`);
    console.log(`  truth: ${DEMA_GATE_SLO_TRUTH_LABEL}`);
    console.log(`  result: ${result.ok ? "PASS" : "FAIL"}`);
    if (!result.ok) {
      for (const code of result.blocked_by || []) console.log(`    ${code}`);
    }
  }

  if (!result.ok) process.exit(1);
}
