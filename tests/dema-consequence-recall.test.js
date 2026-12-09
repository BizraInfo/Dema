// CONSEQUENCE-LEDGER-1A — red-first measurement of the companion's defining claim:
// "recall a consequence without being told".
//
// Layer under test: the Season store's resume projection. This is exactly the
// surface an agent with no chat history receives — pure projection of a verified
// state, no inference, no model call, no question asked. Whether the CLI renders
// it conversationally is a separate layer and is deliberately not asserted here.
//
// Oracle shape, tightened after cross-audit: recall alone is scored separately
// from citation, and citation is earned only by OPENING the artefact. String
// presence — or a bare digest — is refused as proof:
//
//   "a non-empty last_receipt_hash was reported VERIFIED without opening
//    anything — a hash is a claim about bytes nobody read."
//
// So `target` resolves each producing receipt, re-hashes the bytes it read, and
// requires the opened artefact to name the consequence itself. Green cannot be
// earned by embedding the consequence text into the save receipt.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { resumeSeason, saveSeasonState } from "../packages/receipts/src/season-state-store.js";
import { sha256CanonicalJsonV1 } from "../packages/canon/src/sha256-canonical-json-v1.js";
import {
  SEASON_RECEIPT_SCHEMA,
  buildSeasonReceipt,
  verifyConsequenceRefs,
  verifySeasonReceipt,
} from "../packages/core/src/node0-minimum-season-save-resume.js";

const SEASON_ID = "season-consequence-recall";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const TREE = "89abcdef0123456789abcdef0123456789abcdef";

// Stated once, at the moment it happened. Never restated after this line.
const CONSEQUENCE =
  "refused a 60 s launch window while the remote_write observation was stale";

function refusingReceipt() {
  return {
    schema: "bizra.dema.refusal_receipt.v0.1",
    domain: "bizra.dema.refusal",
    consequence: CONSEQUENCE,
    reason: "remote_write_observation_expired",
    decided_at: "2026-12-08T02:59:00Z",
  };
}

function seasonState(over = {}) {
  return {
    season_id: SEASON_ID,
    mission_id: "CONSEQUENCE-LEDGER-1A",
    mission_contract_hash: null,
    mission_phase: "IMPLEMENTATION",
    completed_steps: [],
    next_safe_action: "AUTHOR_CONSEQUENCE_RECALL_TEST",
    must_not_repeat: [CONSEQUENCE],
    pending_consent: [],
    last_receipt_hash: null,
    repository_commit: COMMIT,
    repository_tree: TREE,
    saved_at: "2026-12-08T03:00:00Z",
    ...over,
  };
}

async function withHome(run) {
  const home = mkdtempSync(join(tmpdir(), "dema-consequence-recall-"));
  try {
    return await run(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** Write the artefact that PRODUCED the consequence and return its digest ref. */
function publishProducingReceipt(home, artifact = refusingReceipt()) {
  const ref = sha256CanonicalJsonV1(artifact);
  const dir = join(home, "receipts");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, `${ref.replace(":", "-")}.json`), JSON.stringify(artifact, null, 2) + "\n");
  return { ref, path: join(dir, `${ref.replace(":", "-")}.json`) };
}

/** The only resolver the store needs: open by digest, no path invention. */
function resolverFor(home) {
  return async (ref) => {
    const path = join(home, "receipts", `${String(ref).replace(":", "-")}.json`);
    return JSON.parse(readFileSync(path, "utf8"));
  };
}

function readSeasonReceipts(home) {
  const dir = join(home, "seasons", SEASON_ID, "receipts");
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")));
}

// ── control · recall across a cold reopen, plus v0.1 byte-identity ───────────

test("control: a consequence survives close and reopen without being restated", async () => {
  await withHome(async (home) => {
    const saved = await saveSeasonState({ demaHome: home, state: seasonState() });
    assert.equal(saved.ok, true, `fixture season must save: ${saved.reason ?? "unknown"}`);

    const resumed = await resumeSeason({
      demaHome: home,
      seasonId: SEASON_ID,
      repositoryCommit: COMMIT,
      repositoryTree: TREE,
    });
    assert.equal(resumed.ok, true, `resume must succeed: ${resumed.reason ?? "unknown"}`);
    assert.equal(resumed.consent_granted, false, "resume is reconstruction, never authority");
    assert.deepEqual(resumed.continuation.must_not_repeat, [CONSEQUENCE]);

    // A state without the isnad edge keeps the exact pre-slice shape: no
    // placeholder key in the projection, and a v0.1 receipt, not v0.3.
    assert.equal("consequence_refs" in resumed.continuation, false, "absent edge must not appear as null");
    const receipts = readSeasonReceipts(home);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].schema, SEASON_RECEIPT_SCHEMA, "unbound state must still write a v0.1 receipt");
  });
});

// ── target · the isnad edge must resolve, not merely exist ──────────────────

test("target: a recalled consequence resolves to the receipt that produced it", async () => {
  await withHome(async (home) => {
    const producing = publishProducingReceipt(home);

    const saved = await saveSeasonState({
      demaHome: home,
      state: seasonState({
        consequence_refs: [{ consequence: CONSEQUENCE, producing_receipt_ref: producing.ref }],
      }),
    });
    assert.equal(saved.ok, true, `bound season must save: ${saved.reason ?? "unknown"}`);

    const resumed = await resumeSeason({
      demaHome: home,
      seasonId: SEASON_ID,
      repositoryCommit: COMMIT,
      repositoryTree: TREE,
    });
    assert.equal(resumed.ok, true, `resume must succeed: ${resumed.reason ?? "unknown"}`);

    const recalled = resumed.continuation.must_not_repeat;
    assert.ok(recalled.includes(CONSEQUENCE), "the consequence must be recalled");

    const refs = resumed.continuation.consequence_refs;
    assert.ok(Array.isArray(refs) && refs.length === 1, "the projection must carry the isnad edge");
    assert.equal(refs[0].consequence, CONSEQUENCE);

    // The edge must be inside the hashed receipt body, not a side-channel.
    const saveReceipt = readSeasonReceipts(home)[0];
    assert.equal(saveReceipt.schema, "bizra.dema.node0_season_save_receipt.v0.3");
    assert.equal(verifySeasonReceipt(saveReceipt).ok, true, "the v0.3 receipt must verify on its own bytes");

    // And it must OPEN. Read the artefact, re-hash what was read, require the
    // opened bytes to name the consequence, and refuse self-citation.
    const verified = await verifyConsequenceRefs(refs, {
      readReceipt: resolverFor(home),
      saveReceiptHash: saveReceipt.receipt_hash,
    });
    assert.equal(verified.ok, true, `isnad must resolve: ${verified.reason ?? "unknown"}`);
    assert.equal(verified.resolved_count, 1);
    assert.notEqual(refs[0].producing_receipt_ref, saveReceipt.receipt_hash, "forward self-citation is not proof");
  });
});

// ── the fences the lease named ─────────────────────────────────────────────

test("fence: a v0.1 receipt carrying consequence_refs is refused as a smuggled field", () => {
  const smuggled = {
    ...buildSeasonReceipt({
      season_id: SEASON_ID,
      state_hash: `sha256:${"a".repeat(64)}`,
      state_sequence: 1,
      previous_state_hash: null,
      saved_at: "2026-12-08T03:00:00Z",
    }),
    consequence_refs: [{ consequence: CONSEQUENCE, producing_receipt_ref: `sha256:${"b".repeat(64)}` }],
  };
  const verdict = verifySeasonReceipt(smuggled);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, "receipt_fields_unexpected", "widening v0.1 must stay a refusal");
});

test("fence: tampered producing bytes fail the digest match even though the ref still names them", async () => {
  await withHome(async (home) => {
    const producing = publishProducingReceipt(home);
    const refs = [{ consequence: CONSEQUENCE, producing_receipt_ref: producing.ref }];

    writeFileSync(producing.path, JSON.stringify({ ...refusingReceipt(), reason: "rewritten_after_the_fact" }, null, 2) + "\n");
    const verdict = await verifyConsequenceRefs(refs, { readReceipt: resolverFor(home) });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reason, "producing_receipt_digest_mismatch");
  });
});

test("fence: an unresolved producing receipt is never success", async () => {
  await withHome(async (home) => {
    const refs = [{ consequence: CONSEQUENCE, producing_receipt_ref: `sha256:${"c".repeat(64)}` }];
    const verdict = await verifyConsequenceRefs(refs, { readReceipt: resolverFor(home) });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reason, "producing_receipt_unresolved", "zero evidence is not proof");
  });
});

test("fence: the season refuses an isnad edge to a consequence it does not recall", async () => {
  await withHome(async (home) => {
    const producing = publishProducingReceipt(home);
    const saved = await saveSeasonState({
      demaHome: home,
      state: seasonState({
        consequence_refs: [{ consequence: "a consequence this season never carried", producing_receipt_ref: producing.ref }],
      }),
    });
    assert.equal(saved.ok, false);
    assert.equal(saved.reason, "state_contract_violated");
    assert.deepEqual([...saved.blocked_by], ["consequence_ref_unrecalled"]);
  });
});

test("fence: a consequence citing its own save receipt is self-citation, not isnad", async () => {
  await withHome(async (home) => {
    const saveHash = `sha256:${"d".repeat(64)}`;
    const refs = [{ consequence: CONSEQUENCE, producing_receipt_ref: saveHash }];
    const verdict = await verifyConsequenceRefs(refs, {
      readReceipt: resolverFor(home),
      saveReceiptHash: saveHash,
    });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reason, "consequence_ref_self_citation");
  });
});

// ── review finding, 2026-12-09 ──────────────────────────────────────────────
// The store surfaced `uncited_consequences` only when the edge was non-empty, so a
// state that opted into the edge and bound NOTHING reported nothing — hiding exactly
// the gap the field exists to expose. Presence, not length.
test("RED: an explicit empty edge still reports the consequences it left uncited", async () => {
  const home = mkdtempSync(join(tmpdir(), "dema-uncited-"));
  try {
    const saved = await saveSeasonState({
      demaHome: home,
      state: seasonState({ consequence_refs: [] }),
    });
    assert.equal(saved.ok, true, `empty-edge season must save: ${saved.reason ?? "unknown"}`);

    const resumed = await resumeSeason({
      demaHome: home,
      seasonId: SEASON_ID,
      repositoryCommit: COMMIT,
      repositoryTree: TREE,
    });
    assert.equal(resumed.ok, true, `resume must succeed: ${resumed.reason ?? "unknown"}`);
    // The consequence is recalled but nothing attests it, so it must be visible.
    assert.deepEqual(resumed.continuation.must_not_repeat, [CONSEQUENCE]);
    assert.ok(
      Array.isArray(resumed.continuation.uncited_consequences),
      "an opted-in edge with no refs must still surface its uncited consequences",
    );
    assert.ok(resumed.continuation.uncited_consequences.includes(CONSEQUENCE));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
