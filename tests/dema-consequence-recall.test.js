// CONSEQUENCE-LEDGER-1A — red-first measurement of the companion's defining claim:
// "recall a consequence without being told".
//
// Layer under test: the Season store's resume projection. This is exactly the
// surface an agent with no chat history receives — pure projection of a verified
// state, no inference, no model call, no question asked. Whether the CLI renders
// it conversationally is a separate layer and is deliberately not asserted here.
//
// The oracle is split so the result is diagnosable rather than binary:
//
//   control — recall (green or red): the consequence, stated once at save time,
//             is still there after close and reopen with nothing restated.
//   target  — citation (RED today): a recalled consequence must be bound to the
//             receipt that attests it. A ledger that recalls without citing is
//             testimony; it asks to be believed.
//
// The target is expected to fail until the season receipt carries a
// per-consequence reference. RECEIPT_FIELDS is a closed list
// (schema, domain, season_id, state_hash, state_sequence, previous_state_hash,
// saved_at, receipt_hash): it attests that a state was published at a time, and
// nothing in it can name a consequence. That is the gap, measured.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { resumeSeason, saveSeasonState } from "../packages/receipts/src/season-state-store.js";

const SEASON_ID = "season-consequence-recall";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const TREE = "89abcdef0123456789abcdef0123456789abcdef";

// Stated once, at the moment it happened. Never restated after this line.
const CONSEQUENCE =
  "refused a 60 s launch window while the remote_write observation was stale";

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

function readReceipts(home) {
  const dir = join(home, "seasons", SEASON_ID, "receipts");
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")));
}

// ── control · recall across a cold reopen ────────────────────────────────────

test("control: a consequence survives close and reopen without being restated", async () => {
  await withHome(async (home) => {
    const saved = await saveSeasonState({ demaHome: home, state: seasonState() });
    assert.equal(saved.ok, true, `fixture season must save: ${saved.reason ?? "unknown"}`);

    // Close and reopen. No chat history, no question, no model.
    const resumed = await resumeSeason({
      demaHome: home,
      seasonId: SEASON_ID,
      repositoryCommit: COMMIT,
      repositoryTree: TREE,
    });
    assert.equal(resumed.ok, true, `resume must succeed: ${resumed.reason ?? "unknown"}`);
    assert.equal(resumed.consent_granted, false, "resume is reconstruction, never authority");
    assert.deepEqual(resumed.continuation.must_not_repeat, [CONSEQUENCE]);
  });
});

// ── target · the citation edge (expected RED) ────────────────────────────────

test("target: a recalled consequence is bound to a receipt that attests it", async () => {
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

    const recalled = resumed.continuation.must_not_repeat;
    assert.ok(recalled.includes(CONSEQUENCE), "the consequence must be recalled");

    // Recall without citation is testimony. Require a receipt on disk that
    // attests this specific consequence, and exactly one: one consequence,
    // one attesting receipt, no ambiguity about provenance.
    const receipts = readReceipts(home);
    assert.ok(receipts.length > 0, "the season must have written at least one receipt");

    const attesting = receipts.filter((receipt) => JSON.stringify(receipt).includes(CONSEQUENCE));
    assert.equal(
      attesting.length,
      1,
      `no receipt attests the recalled consequence; ${receipts.length} receipt(s) attest only the state hash ` +
        `(fields: ${Object.keys(receipts[0]).join(", ")})`,
    );
  });
});
