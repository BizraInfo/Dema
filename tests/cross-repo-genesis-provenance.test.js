import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

import {
  CROSS_REPO_GENESIS_PROVENANCE_SCHEMA,
  REPO_CATALOG,
  classifyArtifact,
  dedupeArtifacts,
  deriveNextGate,
  isSecretPath,
  migrationDecision,
  scanLocalPaths,
  buildCrossRepoGenesisProvenanceReport,
} from "../scripts/review/cross-repo-genesis-provenance.mjs";

const execFileAsync = promisify(execFile);
const scriptPath = fileURLToPath(
  new URL(
    "../scripts/review/cross-repo-genesis-provenance.mjs",
    import.meta.url,
  ),
);

test("isSecretPath blocks key-like paths without reading content", () => {
  assert.equal(isSecretPath("runtime/keys/node0.pem"), true);
  assert.equal(isSecretPath("secrets/operator.key"), true);
  assert.equal(isSecretPath("id_ed25519"), true);
  assert.equal(isSecretPath("docs/GENESIS_100_GATE.md"), false);
});

test("isSecretPath does not flag private-pilot or operator-review doc paths", () => {
  // private-pilot is a beta program name, not a private key directory
  assert.equal(
    isSecretPath("artifacts/proofs/node0-private-pilot-foo.json"),
    false,
  );
  assert.equal(isSecretPath("node0-private-pilot-status.json"), false);
  // operator-review docs describe secret refs; they are not secret files
  assert.equal(
    isSecretPath(
      "docs/08-quality/SECRET_REFERENCE_OPERATOR_REVIEW_2026_06_05.md",
    ),
    false,
  );
  // real secrets still blocked
  assert.equal(isSecretPath("runtime/keys/node0.pem"), true);
  assert.equal(isSecretPath("private/key.json"), true);
});

test("classifyArtifact marks Dema genesis kernel as CURRENT_CANON", () => {
  assert.equal(
    classifyArtifact({
      repoName: "Dema",
      filePath: "packages/genesis/src/block0-live-readiness.js",
      archived: false,
      canonRole: "CURRENT_CANON",
    }),
    "CURRENT_CANON",
  );
});

test("classifyArtifact marks secret paths as SECRET_REFERENCE_DO_NOT_READ", () => {
  assert.equal(
    classifyArtifact({
      repoName: "bizra-data-lake",
      filePath: "runtime/secrets/genesis.key",
      archived: false,
      canonRole: "HISTORICAL_CANON",
    }),
    "SECRET_REFERENCE_DO_NOT_READ",
  );
});

test("classifyArtifact marks archived repo code as MIGRATION_CANDIDATE", () => {
  assert.equal(
    classifyArtifact({
      repoName: "bizra-node0-genesis",
      filePath: "rust/src/genesis.rs",
      archived: true,
      canonRole: "ARCHIVED_REFERENCE",
      artifactType: "code",
    }),
    "MIGRATION_CANDIDATE",
  );
});

test("migrationDecision maps status classes to honest actions", () => {
  assert.equal(migrationDecision("CURRENT_CANON"), "INHERIT_ACTIVE");
  assert.equal(
    migrationDecision("SECRET_REFERENCE_DO_NOT_READ"),
    "OPERATOR_REVIEW",
  );
  assert.equal(migrationDecision("REJECTED_OR_SUPERSEDED"), "IGNORE");
});

test("deriveNextGate recommends key ceremony when live home lacks pubkey", () => {
  const gate = deriveNextGate({
    artifacts: [],
    block0LiveReadiness: { ceremony_required: true },
    operatorPubkeyPresent: false,
  });
  assert.equal(gate.gate, "NODE0-GENESIS-KEY-CEREMONY-1A");
});

test("deriveNextGate recommends migrate review when archive code exists without live key", () => {
  const gate = deriveNextGate({
    artifacts: [
      {
        status_class: "MIGRATION_CANDIDATE",
        migration_decision: "OPERATOR_REVIEW_BEFORE_MIGRATE",
      },
    ],
    block0LiveReadiness: { ceremony_required: true },
    operatorPubkeyPresent: false,
  });
  assert.equal(gate.gate, "MIGRATE-HISTORICAL-GENESIS-PROOF-1A");
});

test("dedupeArtifacts collapses duplicate repo:path keys", () => {
  const rows = dedupeArtifacts([
    { repo: "BizraInfo/Dema", path: "a.js" },
    { repo: "BizraInfo/Dema", path: "a.js" },
    { repo: "BizraInfo/Dema", path: "b.js" },
  ]);
  assert.equal(rows.length, 2);
});

test("scanLocalPaths finds genesis filenames without reading secret files", async () => {
  const root = await mkdtemp(join(tmpdir(), "dema-cross-repo-scan-"));
  await mkdir(join(root, "docs"), { recursive: true });
  await mkdir(join(root, "runtime", "keys"), { recursive: true });
  await writeFile(
    join(root, "docs", "GENESIS_STATE.md"),
    "# genesis\n",
    "utf8",
  );
  await writeFile(join(root, "runtime", "keys", "node.pem"), "SECRET", "utf8");

  const hits = scanLocalPaths(root, "BizraInfo/bizra-data-lake", [
    "genesis",
    "keys",
  ]);
  const paths = hits.map((h) => h.path);
  assert.ok(paths.includes("docs/GENESIS_STATE.md"));
  assert.ok(paths.some((p) => p.includes("runtime/keys/")));
  for (const hit of hits) {
    assert.notEqual(hit.evidence, "SECRET");
    if (isSecretPath(hit.path)) {
      assert.equal(hit.evidence, "path-only (secret guard)");
    }
  }
});

test("buildCrossRepoGenesisProvenanceReport hermetic shape with overrides", async () => {
  const overrides = [
    {
      repo: "BizraInfo/Dema",
      path: "packages/genesis/src/block0-manifest.js",
      source: "fixture",
      query: "block0",
      evidence: "fixture",
    },
  ];
  const report = await buildCrossRepoGenesisProvenanceReport({
    skipGh: true,
    artifactOverrides: overrides,
    block0LiveReadiness: {
      operator_pubkey_present: false,
      ceremony_required: true,
    },
  });

  assert.equal(report.schema, CROSS_REPO_GENESIS_PROVENANCE_SCHEMA);
  assert.equal(report.ok, true);
  assert.equal(report.repos.length, REPO_CATALOG.length);
  assert.equal(report.boundary.read_only_audit, true);
  assert.equal(report.boundary.private_key_read, false);
  assert.equal(report.boundary.signing_performed, false);
  assert.ok(report.artifacts.length >= 1);
  assert.equal(report.next_gate.gate, "NODE0-GENESIS-KEY-CEREMONY-1A");
});

test("cross-repo provenance CLI emits schema-tagged JSON", async () => {
  const { stdout } = await execFileAsync("node", [scriptPath, "--no-block0"], {
    env: { ...process.env, CROSS_REPO_SKIP_GH: "1" },
    timeout: 30_000,
  });
  const report = JSON.parse(stdout);
  assert.equal(report.schema, CROSS_REPO_GENESIS_PROVENANCE_SCHEMA);
  assert.equal(report.boundary.mutation_performed, false);
});

test("deriveNextGate blocks on SECRET_REFERENCE_DO_NOT_READ artifact", () => {
  const gate = deriveNextGate({
    artifacts: [{ status_class: "SECRET_REFERENCE_DO_NOT_READ" }],
    block0LiveReadiness: { ceremony_required: true },
    operatorPubkeyPresent: false,
  });
  assert.equal(gate.gate, "BLOCKED_BY_UNRESOLVED_PROVENANCE");
  assert.ok(gate.reason.includes("SECRET_REFERENCE_DO_NOT_READ"));
});

test("deriveNextGate blocks on single LIVE_PROOF_CANDIDATE", () => {
  const gate = deriveNextGate({
    artifacts: [{ status_class: "LIVE_PROOF_CANDIDATE" }],
    block0LiveReadiness: { ceremony_required: true },
    operatorPubkeyPresent: false,
  });
  assert.equal(gate.gate, "BLOCKED_BY_UNRESOLVED_PROVENANCE");
});

test("buildCrossRepoGenesisProvenanceReport hermetic: network_used false with skipGh and overrides", async () => {
  const overrides = [
    {
      repo: "BizraInfo/Dema",
      path: "packages/genesis/src/block0-manifest.js",
      source: "fixture",
      query: "block0",
      evidence: "fixture",
    },
  ];
  const report = await buildCrossRepoGenesisProvenanceReport({
    skipGh: true,
    artifactOverrides: overrides,
    block0LiveReadiness: {
      operator_pubkey_present: false,
      ceremony_required: true,
    },
  });
  assert.equal(report.boundary.network_used, false);
  assert.equal(report.boundary.gh_api_used, false);
});

test("buildCrossRepoGenesisProvenanceReport blocks when SECRET_REFERENCE artifact present", async () => {
  const overrides = [
    {
      repo: "BizraInfo/bizra-data-lake",
      path: "runtime/secrets/genesis.key",
      source: "fixture",
      query: "keys",
      evidence: "path-only (secret guard)",
    },
  ];
  const report = await buildCrossRepoGenesisProvenanceReport({
    skipGh: true,
    artifactOverrides: overrides,
    block0LiveReadiness: {
      operator_pubkey_present: false,
      ceremony_required: true,
    },
  });
  assert.equal(report.next_gate.gate, "BLOCKED_BY_UNRESOLVED_PROVENANCE");
  assert.ok(report.decision_matrix.secret_reference_count >= 1);
});

test("buildCrossRepoGenesisProvenanceReport redacts local paths by default", async () => {
  const report = await buildCrossRepoGenesisProvenanceReport({
    skipGh: true,
    artifactOverrides: [],
    block0LiveReadiness: null,
    rawPaths: false,
  });
  for (const repo of report.repos) {
    if (repo.localRoot !== null) {
      assert.notEqual(
        repo.localRoot,
        "/home/bizra-operating-system/Downloads/Dema",
      );
      assert.notEqual(repo.localRoot, "/data/bizra/repos/bizra-data-lake");
    }
  }
  // dema_root should be redacted if it was an absolute path
  if (report.dema_root !== null && report.dema_root !== "") {
    assert.ok(
      !report.dema_root.startsWith("/home/"),
      `dema_root should be redacted, got: ${report.dema_root}`,
    );
  }
});

// ── NODE0-PROVENANCE-ADMISSION-1A ──────────────────────────────────────────
// A path hit is a LEAD, not an admission verdict.
//
// The 1A classifier mapped every unmatched Dema path to CURRENT_CANON, which
// maps to INHERIT_ACTIVE. The local scan matches FILENAMES against terms like
// "receipt" and "genesis", so a temporary stylesheet named
// receipt-print-stylesheet.css was admitted as active canon on a name match
// alone. Same defect class as a receipt count standing in for mission
// execution: a weak observation promoted into a decisive verdict.
//
// The correction keeps the hit DISCOVERABLE — it stays in artifacts[] with its
// query and evidence — and removes the ADMISSION: path_match never inherits.

test("a path_match alone cannot admit an unmatched Dema artifact as current canon", () => {
  assert.equal(
    classifyArtifact({
      repoName: "Dema",
      filePath: "tmp/receipt-print-stylesheet.css",
      archived: false,
      canonRole: "CURRENT_CANON",
      evidence: "path_match",
    }),
    "PATH_MATCH_LEAD",
  );
});

test("explicit canon path rules outrank path_match evidence (policy, not accident)", () => {
  const cases = [
    ["packages/genesis/src/block0-live-readiness.js", "CURRENT_CANON"],
    ["docs/block0/README.md", "CURRENT_CANON"],
    ["docs/_absorbed/legacy-genesis.md", "HISTORICAL_CANON"],
    ["docs/08-quality/receipt-audit.md", "HISTORICAL_CANON"],
  ];
  for (const [filePath, expected] of cases) {
    assert.equal(
      classifyArtifact({
        repoName: "Dema",
        filePath,
        archived: false,
        canonRole: "CURRENT_CANON",
        evidence: "path_match",
      }),
      expected,
      `${filePath} is governed by an explicit rule, not by a term hit`,
    );
  }
});

test("content-matched evidence still admits an unmatched Dema path as canon", () => {
  assert.equal(
    classifyArtifact({
      repoName: "Dema",
      filePath: "packages/core/src/genesis-key-derivation.js",
      archived: false,
      canonRole: "CURRENT_CANON",
      evidence: "func deriveGenesisKey(seed Ed25519 fragment",
    }),
    "CURRENT_CANON",
    "a substring of the file body is stronger evidence than its filename",
  );
});

test("PATH_MATCH_LEAD asks the operator to verify, never to inherit", () => {
  assert.equal(migrationDecision("PATH_MATCH_LEAD"), "OPERATOR_VERIFY_ON_DISK");
});

test("the report keeps a path_match lead discoverable while removing it from inherit", async () => {
  const report = await buildCrossRepoGenesisProvenanceReport({
    skipGh: true,
    artifactOverrides: [
      {
        repo: "BizraInfo/Dema",
        path: "tmp/receipt-print-stylesheet.css",
        source: "local_path_scan",
        query: "receipt",
        evidence: "path_match",
      },
      {
        repo: "BizraInfo/Dema",
        path: "packages/genesis/src/block0-manifest.js",
        source: "local_path_scan",
        query: "block0",
        evidence: "path_match",
      },
    ],
    block0LiveReadiness: { operator_pubkey_present: false, ceremony_required: true },
  });

  const lead = report.artifacts.find(
    (a) => a.path === "tmp/receipt-print-stylesheet.css",
  );
  assert.equal(lead.status_class, "PATH_MATCH_LEAD");
  assert.equal(lead.migration_decision, "OPERATOR_VERIFY_ON_DISK");
  assert.equal(lead.query, "receipt", "the hit stays discoverable");
  assert.equal(lead.evidence, "path_match");

  assert.ok(
    !report.decision_matrix.inherit.includes(
      "BizraInfo/Dema:tmp/receipt-print-stylesheet.css",
    ),
    "a filename hit must not occupy the inherit list",
  );
  assert.ok(
    report.decision_matrix.inherit.includes(
      "BizraInfo/Dema:packages/genesis/src/block0-manifest.js",
    ),
    "the explicit genesis rule still inherits",
  );
  assert.ok(report.decision_matrix.operator_review_count >= 1);
});

test("a path_match lead does not block the key-ceremony gate", () => {
  const gate = deriveNextGate({
    artifacts: [
      { status_class: "PATH_MATCH_LEAD", migration_decision: "OPERATOR_VERIFY_ON_DISK" },
    ],
    block0LiveReadiness: { ceremony_required: true },
    operatorPubkeyPresent: false,
  });
  assert.equal(gate.gate, "NODE0-GENESIS-KEY-CEREMONY-1A");
});
