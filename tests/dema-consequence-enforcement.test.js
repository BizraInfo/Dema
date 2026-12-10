// The store boundary: a recalled consequence is CITED only if its producing
// receipt opened, re-hashed to the same digest, and named that consequence.
//
// Red-first by construction: each falsification below is a way the edge could
// claim provenance it does not have. Before the store called the verifier, every
// one of these resumed cleanly with the ref surfaced as if it were evidence.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { resumeSeason, saveSeasonState } from "../packages/receipts/src/season-state-store.js";
import { consequenceRefAddress, sameConsequenceRefs } from "../packages/core/src/node0-minimum-season-save-resume.js";

const SEASON = "season-enforce";
const COMMIT = "0".repeat(40);
const TREE = "1".repeat(40);
const C1 = "refused a 60 s launch window while the observation was stale";
const C2 = "raised the thermal ceiling for one benchmark run";
const C3 = "declined to admit a folder the founder did not name";

const state = (over = {}) => ({
  season_id: SEASON, mission_id: "CONSEQUENCE-ENFORCE-1A", mission_contract_hash: null,
  mission_phase: "IMPLEMENTATION", completed_steps: [], next_safe_action: "ENFORCE_LEDGER",
  must_not_repeat: [C1], pending_consent: [], last_receipt_hash: null,
  repository_commit: COMMIT, repository_tree: TREE, saved_at: "2026-12-08T09:00:00Z", ...over,
});

async function withHome(run) {
  const home = mkdtempSync(join(tmpdir(), "consequence-enforce-"));
  try { return await run(home); } finally { rmSync(home, { recursive: true, force: true }); }
}

/** Publish a producing artifact and return the ref that addresses its body. */
function publish(home, artifact) {
  const ref = consequenceRefAddress(artifact);
  mkdirSync(join(home, "receipts"), { recursive: true });
  writeFileSync(join(home, "receipts", `${ref.replace(":", "-")}.json`), JSON.stringify(artifact, null, 2));
  return { ref, path: join(home, "receipts", `${ref.replace(":", "-")}.json`) };
}

const resume = (home) => resumeSeason({ demaHome: home, seasonId: SEASON, repositoryCommit: COMMIT, repositoryTree: TREE });

test("RESOLVED: opened, re-hashed, and it names the consequence", async () => {
  await withHome(async (home) => {
    const { ref } = publish(home, { schema: "bizra.dema.refusal_receipt.v0.1", consequence: C1 });
    assert.equal((await saveSeasonState({ demaHome: home, state: state({ consequence_refs: [{ consequence: C1, producing_receipt_ref: ref }] }) })).ok, true);
    const r = await resume(home);
    assert.equal(r.ok, true);
    const [entry] = r.consequence_report.refs;
    assert.equal(entry.verification, "RESOLVED");
    assert.equal(entry.cited, true);
    assert.equal(r.consequence_report.counts.resolved, 1);
    assert.deepEqual([...r.consequence_report.uncited], []);
  });
});

test("DIGEST_MISMATCH: tampered bytes never surface as cited", async () => {
  await withHome(async (home) => {
    const { ref, path } = publish(home, { schema: "x", consequence: C1 });
    await saveSeasonState({ demaHome: home, state: state({ consequence_refs: [{ consequence: C1, producing_receipt_ref: ref }] }) });
    writeFileSync(path, JSON.stringify({ schema: "x", consequence: C1, rewritten: true }));
    const r = await resume(home);
    const [entry] = r.consequence_report.refs;
    assert.equal(entry.verification, "DIGEST_MISMATCH");
    assert.equal(entry.cited, false);
    assert.equal(r.consequence_report.all_resolved, false);
  });
});

test("UNRESOLVED: a missing file and a truncated file both refuse", async () => {
  await withHome(async (home) => {
    const { ref, path } = publish(home, { consequence: C1 });
    await saveSeasonState({ demaHome: home, state: state({ consequence_refs: [{ consequence: C1, producing_receipt_ref: ref }] }) });
    writeFileSync(path, '{"consequence": "trunc');
    const truncated = await resume(home);
    assert.equal(truncated.consequence_report.refs[0].verification, "UNRESOLVED");
    rmSync(path);
    const missing = await resume(home);
    assert.equal(missing.consequence_report.refs[0].verification, "UNRESOLVED");
    assert.equal(missing.consequence_report.refs[0].cited, false);
  });
});

test("a save receipt cannot cite itself: the circularity is structural, and it lands as DOES_NOT_ATTEST", async () => {
  await withHome(async (home) => {
    const first = await saveSeasonState({ demaHome: home, state: state() });
    assert.equal(first.ok, true);

    // Point a new state at the PREVIOUS save receipt. A true self-citation is
    // unreachable through this store: the save receipt's hash is derived from the
    // state hash, which includes consequence_refs, which would have to contain
    // that same receipt hash. Circular by construction, so this is the closest
    // reachable case — the bytes open and hash right, and the artifact still names
    // no consequence.
    const second = await saveSeasonState({
      demaHome: home,
      state: state({ consequence_refs: [{ consequence: C1, producing_receipt_ref: first.receipt.receipt_hash }] }),
    });
    assert.equal(second.ok, true);
    const r = await resume(home);
    assert.equal(r.consequence_report.refs[0].verification, "DOES_NOT_ATTEST");
    assert.equal(r.consequence_report.refs[0].cited, false);
    // SELF_CITATION remains reachable at the verifier level with an externally
    // supplied saveReceiptHash; that case is covered in dema-consequence-recall.
    assert.equal(r.consequence_report.all_resolved, false);
  });
});

test("DOES_NOT_ATTEST: digest matches but the artifact names a different consequence", async () => {
  await withHome(async (home) => {
    const { ref } = publish(home, { consequence: "something else entirely" });
    await saveSeasonState({ demaHome: home, state: state({ consequence_refs: [{ consequence: C1, producing_receipt_ref: ref }] }) });
    const r = await resume(home);
    assert.equal(r.consequence_report.refs[0].verification, "DOES_NOT_ATTEST");
    assert.equal(r.consequence_report.refs[0].cited, false);
  });
});

test("DOES_NOT_ATTEST: a census-only row is never an absorbed consequence", async () => {
  await withHome(async (home) => {
    const { ref } = publish(home, { path: "/some/where.md", sha256: "sha256:" + "a".repeat(64), bytes: 42 });
    await saveSeasonState({ demaHome: home, state: state({ consequence_refs: [{ consequence: C1, producing_receipt_ref: ref }] }) });
    const r = await resume(home);
    assert.equal(r.consequence_report.refs[0].verification, "DOES_NOT_ATTEST", "INDEXED is never ABSORBED");
  });
});

test("UNCITED: recalled consequences with no ref are marked, not silently trusted", async () => {
  await withHome(async (home) => {
    const { ref } = publish(home, { consequence: C1 });
    await saveSeasonState({
      demaHome: home,
      state: state({ must_not_repeat: [C1, C2, C3], consequence_refs: [{ consequence: C1, producing_receipt_ref: ref }] }),
    });
    const r = await resume(home);
    assert.deepEqual([...r.consequence_report.uncited], [C2, C3]);
    assert.deepEqual([...r.continuation.uncited_consequences], [C2, C3]);
    assert.equal(r.consequence_report.counts.uncited, 2);
    assert.equal(r.consequence_report.counts.resolved, 1);
  });
});

test("v0.1 compatibility: a state with no edge keeps its exact previous shape", async () => {
  await withHome(async (home) => {
    await saveSeasonState({ demaHome: home, state: state({ must_not_repeat: [] }) });
    const r = await resume(home);
    assert.equal(r.ok, true);
    assert.equal("consequence_refs" in r.continuation, false);
    assert.equal("uncited_consequences" in r.continuation, false);
    assert.equal(r.consequence_report.counts.refs, 0);
  });
});

// ── review findings, 2026-12-09 ─────────────────────────────────────────────
// Both of these were measured by review on a slice whose own tests were green.
// That is the point: the suite pinned the shape of the edge, not the identity of
// the edge, and shape is not identity.

test("RED: a v0.3 receipt carrying an EMPTY edge beside a state with refs is refused", () => {
  const state = {
    state_hash: "sha256:" + "a".repeat(64),
    state_sequence: 3,
    previous_state_hash: null,
    season_id: "season-1a",
    consequence_refs: [{ consequence: "raised the ceiling", producing_receipt_ref: "sha256:" + "b".repeat(64) }],
  };
  // Shape-valid: an array of refs. Wrong edge: it binds nothing.
  assert.equal(sameConsequenceRefs([], state.consequence_refs), false);
  assert.equal(sameConsequenceRefs(undefined, state.consequence_refs), false);
  assert.equal(sameConsequenceRefs(state.consequence_refs, state.consequence_refs), true);
});

test("RED: absent and empty are different claims, not the same absence", () => {
  // undefined (v0.1, opted out) vs [] (v0.3, opted in and bound nothing)
  assert.equal(sameConsequenceRefs(undefined, []), false);
  assert.equal(sameConsequenceRefs(undefined, undefined), true);
  assert.equal(sameConsequenceRefs([], []), true);
});
