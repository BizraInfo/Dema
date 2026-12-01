#!/usr/bin/env node
// DEMA-SNR-SCORER-1A — review gate. Runs the slice proof loop and emits the verdict.

import { pathToFileURL } from "node:url";

import {
  runDemaSnrScorer,
  DEMA_SNR_SCORER_SCHEMA,
  DEMA_SNR_SCORER_TRUTH_LABEL,
  DEMA_SNR_SCORER_GO_PHRASE,
} from "../../packages/core/src/dema-snr-scorer.js";

const JSON_MODE = process.argv.includes("--json");

export const DEMA_SNR_SCORER_CANONICAL_FIXTURE = Object.freeze({
  tau_hours: 24,
  candidates: Object.freeze([
    Object.freeze({
      id: "sp1_attributable_gate_truth",
      label: "Run clean-mirror gates at HEAD and bind fresh logs",
      snr: 5,
      evidence_confidence: 5,
      human_impact: 5,
      reusability: 4,
      risk: 2,
      age_hours: 0.5,
      evidence_refs: Object.freeze(["/data/bizra/logs/sp1-8f7e84f9-npm-test.log"]),
    }),
    Object.freeze({
      id: "stale_gate_alarm",
      label: "Stale 759h gate failure log",
      snr: 5,
      evidence_confidence: 5,
      human_impact: 5,
      reusability: 5,
      risk: 1,
      age_hours: 759,
      evidence_refs: Object.freeze(["/data/bizra/logs/sparc-tester-hermetic-npm-test.log"]),
    }),
  ]),
});

export function runDemaSnrScorerCheck() {
  return runDemaSnrScorer({
    consent: DEMA_SNR_SCORER_GO_PHRASE,
    input: DEMA_SNR_SCORER_CANONICAL_FIXTURE,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = runDemaSnrScorerCheck();

  if (JSON_MODE) {
    const { payload: _payload, ...json } = result;
    console.log(JSON.stringify(json, null, 2));
  } else {
    console.log("DEMA - DEMA-SNR-SCORER-1A");
    console.log(`  schema: ${DEMA_SNR_SCORER_SCHEMA}`);
    console.log(`  truth: ${DEMA_SNR_SCORER_TRUTH_LABEL}`);
    console.log(`  result: ${result.ok ? "PASS" : "FAIL"}`);
    if (!result.ok) {
      for (const code of result.blocked_by || []) console.log(`    ${code}`);
    }
  }

  if (!result.ok) process.exit(1);
}
