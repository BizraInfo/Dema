// CLAIMS-TO-CODE-CORRESPONDENCE-1A — the gate's own proof contract.
//
// Every control below is a way the gate could be wrong. The negatives are
// planted, not imagined: each one reproduces a shape that actually occurred in
// this estate (the `mission` row was `external_runtime` with no owning code, and
// `task` was the same shape until this slice corrected the row).

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import {
  CAPABILITY_CORRESPONDENCE_SCHEMA,
  EXOTIC_CAPABILITY_CLASSES,
  declaredExoticCapabilities,
  verifyCapabilityCorrespondence,
} from "../packages/core/src/capability-correspondence.js";
import {
  isRegularFileInRoot,
  loadLedger,
  runCapabilityCorrespondenceCheck,
} from "../scripts/review/capability-correspondence-check.mjs";

const FILES = new Map([
  ["apps/cli/src/commands/mission.js", "// no runtime contact in this module\n"],
  ["packages/node-adapter/src/gateway-http-adapter.js", "// gateway transport\nconst b = process.env.DEMA_GATEWAY_URL;\n"],
  ["tests/gateway-http-adapter.test.js", "// exercises the gateway adapter\n"],
]);

const disk = {
  fileExists: (rel) => FILES.has(rel),
  readFile: (rel) => FILES.get(rel) ?? "",
};

const matrix = (...rows) => rows.map(([command, classes]) => ({ command, risk_levels: classes }));

const GOOD_ENTRY = {
  command: "status",
  class: "external_runtime",
  owner: "packages/node-adapter/src/gateway-http-adapter.js",
  mechanism: "DEMA_GATEWAY_URL",
  evidence_test: "tests/gateway-http-adapter.test.js",
};

test("guarded classes are exactly the four that make a reach/authority/state claim", () => {
  assert.deepEqual([...EXOTIC_CAPABILITY_CLASSES], ["network", "external_runtime", "key_wallet", "activation"]);
  const declared = declaredExoticCapabilities(
    matrix(["a", ["read_only", "preview_only"]], ["b", ["local_write", "network"]]),
  );
  assert.deepEqual(declared, [{ command: "b", cls: "network" }]);
});

test("a row declaring an exotic class with no ledger entry fails closed", () => {
  const out = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["status", ["read_only", "external_runtime"]]),
    ledgerEntries: [],
    ...disk,
  });
  assert.equal(out.ok, false);
  assert.deepEqual(out.findings.map((f) => f.code), ["owner_entry_missing"]);
});

test("the historical defect shape: a bridged claim with no owner is refused", () => {
  // Reconstructs the `mission` row that shipped an ADR-042 bridge claim while
  // apps/cli/src/commands/mission.js referenced no runtime URL and no transport.
  const out = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["mission", ["read_only", "network", "external_runtime"]]),
    ledgerEntries: [GOOD_ENTRY],
    ...disk,
  });
  assert.equal(out.ok, false);
  const codes = out.findings.map((f) => `${f.command}:${f.cls}:${f.code}`);
  assert.ok(codes.includes("mission:network:owner_entry_missing"), codes.join(","));
  assert.ok(codes.includes("mission:external_runtime:owner_entry_missing"), codes.join(","));
});

test("an entry pointing at an absent owner file fails", () => {
  const out = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["status", ["external_runtime"]]),
    ledgerEntries: [{ ...GOOD_ENTRY, owner: "packages/core/src/not-here.js" }],
    ...disk,
  });
  assert.deepEqual(out.findings.map((f) => f.code), ["owner_file_absent"]);
  assert.match(out.findings[0].detail, /not-here\.js/);
});

test("an entry pointing at an absent evidence test fails", () => {
  const out = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["status", ["external_runtime"]]),
    ledgerEntries: [{ ...GOOD_ENTRY, evidence_test: "tests/mission-inventory-cli.test.js" }],
    ...disk,
  });
  assert.deepEqual(out.findings.map((f) => f.code), ["evidence_file_absent"]);
  assert.equal(out.findings[0].detail, "tests/mission-inventory-cli.test.js");
});

test("a named mechanism that is not in the named file fails", () => {
  const out = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["status", ["external_runtime"]]),
    ledgerEntries: [{ ...GOOD_ENTRY, mechanism: "BIZRA_NODE0_GOVERNED_RUNTIME_URL" }],
    ...disk,
  });
  assert.deepEqual(out.findings.map((f) => f.code), ["mechanism_token_absent"]);
});

test("an orphan entry — authority text for a declaration that no longer exists — fails", () => {
  const out = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["status", ["external_runtime"]]),
    ledgerEntries: [GOOD_ENTRY, { ...GOOD_ENTRY, command: "task" }],
    ...disk,
  });
  assert.deepEqual(out.findings.map((f) => f.code), ["orphan_entry"]);
  assert.equal(out.findings[0].command, "task");
});

test("a duplicate entry is a contradiction, not a merge", () => {
  const out = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["status", ["external_runtime"]]),
    ledgerEntries: [GOOD_ENTRY, { ...GOOD_ENTRY, owner: "apps/cli/src/commands/mission.js" }],
    ...disk,
  });
  assert.deepEqual(out.findings.map((f) => f.code), ["duplicate_entry"]);
});

test("an alias row must alias a declaration that exists", () => {
  const ok = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["status", ["external_runtime"]], ["status:json", ["external_runtime"]]),
    ledgerEntries: [GOOD_ENTRY, { command: "status:json", class: "external_runtime", alias_of: "status" }],
    ...disk,
  });
  assert.equal(ok.ok, true, JSON.stringify(ok.findings));

  const bad = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["status:json", ["external_runtime"]]),
    ledgerEntries: [{ command: "status:json", class: "external_runtime", alias_of: "status" }],
    ...disk,
  });
  assert.deepEqual(bad.findings.map((f) => f.code), ["alias_target_missing"]);
});

test("the live tree passes: every exotic declaration has a real owner and evidence", () => {
  const out = runCapabilityCorrespondenceCheck();
  assert.equal(
    out.ok,
    true,
    JSON.stringify({ ledger: out.ledger, findings: out.result.findings }, null, 2),
  );
  assert.ok(out.result.summary.declared >= 1, "matrix must declare at least one guarded class");
  assert.ok(out.result.summary.entries >= 1, "ledger must carry at least one entry");
});

test("an absent or schema-mismatched ledger is refused, never treated as empty-and-fine", () => {
  const dir = mkdtempSync(join(tmpdir(), "dema-ledger-"));
  try {
    assert.deepEqual(loadLedger({ root: dir }).reason, "ledger_absent");

    mkdirSync(join(dir, "docs/correspondence"), { recursive: true });
    writeFileSync(join(dir, "docs/correspondence/capability-owners.v1.json"), "{ not json");
    assert.match(loadLedger({ root: dir }).reason, /^ledger_unparseable/);

    writeFileSync(
      join(dir, "docs/correspondence/capability-owners.v1.json"),
      JSON.stringify({ schema: "bizra.dema.something_else.v1", entries: [] }),
    );
    assert.match(loadLedger({ root: dir }).reason, /^ledger_schema_mismatch/);

    writeFileSync(
      join(dir, "docs/correspondence/capability-owners.v1.json"),
      JSON.stringify({ schema: CAPABILITY_CORRESPONDENCE_SCHEMA, entries: [] }),
    );
    const loaded = loadLedger({ root: dir });
    assert.equal(loaded.ok, true);
    assert.deepEqual(loaded.entries, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ── PR #524 review findings (Greptile + Codex + CodeRabbit), RED first ───────
// Each of these was a way to satisfy the gate without naming any code.

test("a self-alias cannot satisfy the gate", () => {
  const out = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["status", ["external_runtime"]]),
    ledgerEntries: [{ command: "status", class: "external_runtime", alias_of: "status" }],
    ...disk,
  });
  assert.deepEqual(out.findings.map((f) => f.code), ["alias_cycle"]);
});

test("mutually-aliasing entries cannot satisfy the gate", () => {
  const out = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["a", ["network"]], ["b", ["network"]]),
    ledgerEntries: [
      { command: "a", class: "network", alias_of: "b" },
      { command: "b", class: "network", alias_of: "a" },
    ],
    ...disk,
  });
  assert.deepEqual(out.findings.map((f) => f.code).sort(), ["alias_cycle", "alias_cycle"]);
});

test("a three-row alias cycle cannot satisfy the gate", () => {
  const out = verifyCapabilityCorrespondence({
    matrixEntries: matrix(["a", ["network"]], ["b", ["network"]], ["c", ["network"]]),
    ledgerEntries: [
      { command: "a", class: "network", alias_of: "b" },
      { command: "b", class: "network", alias_of: "c" },
      { command: "c", class: "network", alias_of: "a" },
    ],
    ...disk,
  });
  assert.ok(out.findings.every((f) => f.code === "alias_cycle"), JSON.stringify(out.findings));
});

test("a directory is not a file, and a path outside the root is not evidence", () => {
  const dir = mkdtempSync(join(tmpdir(), "dema-dirs-"));
  // A sibling of `dir`, so the traversal below provably points at an existing
  // file OUTSIDE the root regardless of how deep tmpdir() is. An earlier version
  // hardcoded "../../etc/passwd" and silently passed under an isolated TMPDIR,
  // where that path resolves inside the temp tree and does not exist — a vacuous
  // pass of exactly the kind this slice exists to prevent.
  const outside = join(dirname(dir), `outside-proof-${process.pid}.txt`);
  try {
    mkdirSync(join(dir, "packages/core/src"), { recursive: true });
    mkdirSync(join(dir, "tests"), { recursive: true });
    writeFileSync(join(dir, "tests/real.test.js"), "// real\n");
    writeFileSync(outside, "outside the root\n");

    assert.equal(isRegularFileInRoot(dir, "packages/core/src"), false, "a directory is not an owner file");
    assert.equal(isRegularFileInRoot(dir, "tests"), false, "a directory is not an evidence file");
    assert.equal(isRegularFileInRoot(dir, "tests/real.test.js"), true, "a real file inside the root is accepted");
    assert.equal(isRegularFileInRoot(dir, "/etc/passwd"), false, "an absolute path is never inside the root");
    assert.equal(existsSync(outside), true, "the traversal target must exist for this assertion to mean anything");
    assert.equal(
      isRegularFileInRoot(dir, `../${basename(outside)}`),
      false,
      "a traversal to an existing file outside the root is refused",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { force: true });
  }
});

test("a traversal path in the ledger is refused by the live wrapper", () => {
  const dir = mkdtempSync(join(tmpdir(), "dema-traversal-"));
  const outside = join(dirname(dir), `outside-ledger-${process.pid}.txt`);
  try {
    writeFileSync(outside, "outside\n");
    mkdirSync(join(dir, "docs/correspondence"), { recursive: true });
    const rel = `../${basename(outside)}`;
    writeFileSync(
      join(dir, "docs/correspondence/capability-owners.v1.json"),
      JSON.stringify({
        schema: CAPABILITY_CORRESPONDENCE_SCHEMA,
        // The path EXISTS on disk — only the containment rule refuses it.
        entries: [{ command: "status", class: "external_runtime", owner: rel, evidence_test: rel }],
      }),
    );
    const out = runCapabilityCorrespondenceCheck({ root: dir });
    assert.equal(out.ok, false);
    const codes = out.result.findings.map((f) => f.code);
    assert.ok(codes.includes("owner_file_absent"), codes.join(","));
    assert.ok(codes.includes("evidence_file_absent"), codes.join(","));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { force: true });
  }
});
