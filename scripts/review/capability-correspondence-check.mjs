#!/usr/bin/env node
// CLAIMS-TO-CODE-CORRESPONDENCE-1A review gate (read-only).
//
// Reads the live consent matrix and the committed capability ledger, and fails
// closed when a declaration has no owner/evidence pair on disk, when a pair
// points at something that is not there, or when the ledger has gone stale.
// It deliberately does NOT infer capability from source text — see the kernel
// header for the three measured attempts that produced more false accusations
// than findings.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CLI_CONSENT_MATRIX_ENTRIES } from "../../packages/core/src/cli-consent-matrix-entries.js";
import {
  CAPABILITY_CORRESPONDENCE_SCHEMA,
  verifyCapabilityCorrespondence,
} from "../../packages/core/src/capability-correspondence.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const LEDGER_REL = "docs/correspondence/capability-owners.v1.json";
const JSON_MODE = process.argv.includes("--json");

/**
 * A ledger entry may only point at a REGULAR FILE inside the repository root.
 * `existsSync` alone accepted a directory (`owner: "packages"`), an absolute
 * path, and `../` escapes — all three would have satisfied the gate without
 * naming any code. Reported by Greptile and Codex on PR #524.
 */
export function isRegularFileInRoot(root, relPath) {
  if (typeof relPath !== "string" || relPath.length === 0) return false;
  if (isAbsolute(relPath)) return false;
  const target = resolve(root, relPath);
  const within = relative(root, target);
  if (within === "" || within.startsWith(`..${sep}`) || within === ".." || isAbsolute(within)) return false;
  try {
    return statSync(target).isFile();
  } catch {
    return false;
  }
}

export function loadLedger({ root = REPO_ROOT } = {}) {
  const path = join(root, LEDGER_REL);
  if (!existsSync(path)) {
    return { ok: false, reason: "ledger_absent", path: LEDGER_REL, entries: [] };
  }
  const raw = readFileSync(path, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { ok: false, reason: `ledger_unparseable: ${error.message}`, path: LEDGER_REL, entries: [] };
  }
  if (parsed?.schema !== CAPABILITY_CORRESPONDENCE_SCHEMA) {
    return { ok: false, reason: `ledger_schema_mismatch: ${parsed?.schema ?? "absent"}`, path: LEDGER_REL, entries: [] };
  }
  if (!Array.isArray(parsed.entries)) {
    return { ok: false, reason: "ledger_entries_not_an_array", path: LEDGER_REL, entries: [] };
  }
  return { ok: true, reason: null, path: LEDGER_REL, entries: parsed.entries };
}

export function runCapabilityCorrespondenceCheck({ root = REPO_ROOT } = {}) {
  const ledger = loadLedger({ root });
  const result = verifyCapabilityCorrespondence({
    matrixEntries: CLI_CONSENT_MATRIX_ENTRIES,
    ledgerEntries: ledger.entries,
    fileExists: (rel) => isRegularFileInRoot(root, rel),
    readFile: (rel) => {
      try {
        return readFileSync(join(root, rel), "utf8");
      } catch {
        return "";
      }
    },
  });
  return Object.freeze({
    ok: ledger.ok && result.ok,
    ledger,
    result,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = runCapabilityCorrespondenceCheck();
  if (JSON_MODE) {
    console.log(JSON.stringify(out, null, 2));
  } else {
    console.log("DEMA · capability correspondence (read-only)");
    console.log(`  ledger: ${out.ledger.ok ? out.ledger.path : `FAILED (${out.ledger.reason})`}`);
    console.log(`  declared exotic: ${out.result.summary.declared}`);
    console.log(`  ledger entries: ${out.result.summary.entries}`);
    console.log(`  result: ${out.ok ? "PASS" : "FAIL"}`);
    for (const finding of out.result.findings) {
      console.log(
        `    ${finding.command || "(bare)"} [${finding.cls}]: ${finding.code}${finding.detail ? ` (${finding.detail})` : ""}`,
      );
    }
  }
  process.exit(out.ok ? 0 : 1);
}
