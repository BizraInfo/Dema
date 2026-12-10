import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SEASONS_RELDIR, saveSeasonState } from "../packages/receipts/src/season-state-store.js";

const cli = fileURLToPath(new URL("../bin/dema", import.meta.url));

async function isolatedHome(t) {
  const home = await mkdtemp(join(tmpdir(), "dema-workshop-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
}

// A commit that is guaranteed to differ from HEAD without assuming the clone has
// a parent. CI checks out at depth 1, so `HEAD^` does not exist there: a test
// that needs "some other commit" must manufacture one, not borrow the repo's
// history. Same rule as "a test that reads the operator's environment is not a
// test" — a test that reads the repository's shape is not a test either.
function foreignCommit() {
  const dir = execFileSync("mktemp", ["-d", "-t", "dema-foreign-commit-XXXXXX"], { encoding: "utf8" }).trim();
  const run = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  try {
    run("init", "-q");
    run("-c", "user.email=fixture@example.invalid", "-c", "user.name=fixture", "commit", "-q", "--allow-empty", "-m", "legacy");
    return { sha: run("rev-parse", "HEAD"), tree: run("rev-parse", "HEAD^{tree}") };
  } finally {
    execFileSync("rm", ["-rf", dir]);
  }
}

function cliResult(home, ...argv) {
  const r = spawnSync(process.execPath, [cli, ...argv], {
    env: { ...process.env, DEMA_HOME: home, NO_COLOR: "1" },
    encoding: "utf8",
    timeout: 10_000,
  });
  assert.ifError(r.error);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout;
}

test("Workshop shows an honest empty return without advertising dead keys on a pipe", async (t) => {
  const home = await isolatedHome(t);
  const output = cliResult(home, "return");
  assert.match(output, /DEMA · Workshop/);
  assert.match(output, /No saved season/);
  assert.doesNotMatch(output, /Enter review|q quit/);
  const report = JSON.parse(cliResult(home, "return", "--json"));
  assert.equal(report.continuity.status, "ABSENT");
  assert.equal(report.boundary.executed, false);
  assert.equal(report.boundary.writes, false);
  const explicit = JSON.parse(cliResult(home, "return", "--json", "--season", "not-saved"));
  assert.equal(explicit.continuity.status, "ABSENT");
  assert.equal(explicit.season.id, null);
});

test("Workshop does not silently select a history when the Season owner reports multiple", async (t) => {
  const home = await isolatedHome(t);
  for (const id of ["season-a", "season-b"]) {
    await mkdir(join(home, SEASONS_RELDIR, id), { recursive: true });
  }
  const report = JSON.parse(cliResult(home, "return", "--json"));
  assert.equal(report.season.id, null);
  assert.equal(report.continuity.status, "CONTRADICTION");
  assert.equal(report.last_verified_receipt.state, "UNKNOWN");
  assert.equal(report.primary_action.kind, "inspect");
  const text = cliResult(home, "return");
  assert.match(text, /return --season season-a/);
  assert.match(text, /return --season season-b/);
  assert.doesNotMatch(text, /No saved season/);
});

test("explicit Season selection survives process restart without changing either history", async (t) => {
  const home = await isolatedHome(t);
  const root = fileURLToPath(new URL("../", import.meta.url));
  const ref = (name) => execFileSync("git", ["rev-parse", name], { cwd: root, encoding: "utf8" }).trim();
  const ids = ["season-first", "season-second"];
  for (const season_id of ids) {
    const saved = await saveSeasonState({ demaHome: home, state: {
      season_id, mission_id: `mission-${season_id}`, mission_contract_hash: null, mission_phase: "IMPLEMENTATION",
      last_receipt_hash: null, saved_at: "2026-09-16T00:00:00Z",
      completed_steps: [], next_safe_action: "INSPECT_PROJECT", must_not_repeat: [],
      pending_consent: [{ phrase: "GO: fixture only", scope: "local" }],
      repository_commit: ref("HEAD"), repository_tree: ref("HEAD^{tree}"),
    } });
    assert.equal(saved.ok, true, JSON.stringify(saved));
  }
  const heads = () => Promise.all(ids.map((id) => readFile(join(home, SEASONS_RELDIR, id, "HEAD.json"), "utf8")));
  const before = await heads();
  const result = JSON.parse(cliResult(home, "season", "select", "--season", ids[1], "--json"));
  assert.equal(result.selection_written, true);
  assert.equal(result.consent_granted, false);
  const reopened = JSON.parse(cliResult(home, "return", "--json"));
  assert.equal(reopened.season.id, ids[1]);
  assert.equal(reopened.boundary.consent_granted, false);
  const selection = join(home, SEASONS_RELDIR, "CURRENT.json");
  await writeFile(selection, "{invalid");
  const blocked = JSON.parse(cliResult(home, "return", "--json"));
  assert.equal(blocked.continuity.status, "BLOCKED");
  assert.match(blocked.hold.why, /season_selection_invalid/);
  assert.deepEqual(await heads(), before);
});

test("Workshop refuses a missing explicit Season argument instead of falling back", async (t) => {
  const home = await isolatedHome(t);
  const report = JSON.parse(cliResult(home, "return", "--json", "--season"));
  assert.equal(report.continuity.status, "BLOCKED");
  assert.match(report.hold.why, /season_id_required/);
  assert.equal(report.boundary.consent_granted, false);
});

test("a selected Season reopens only its own verified Ask answer", async (t) => {
  const home = await isolatedHome(t);
  const scope = join(home, "sources");
  await mkdir(scope);
  await writeFile(join(scope, "decision.md"), "Before inviting another node, prove daily value for one human.");
  const { runAskCommand } = await import("../apps/cli/src/commands/ask.js");
  const { DEMA_ASK_H3H4_GO_PHRASE } = await import("../packages/core/src/dema-ask-h3h4.js");
  const { receipt, receiptPath } = await runAskCommand({
    demaHome: home, scope, question: "What comes before another node?", consent: DEMA_ASK_H3H4_GO_PHRASE,
  });
  const foreign = foreignCommit();
  const git = (ref) => execFileSync("git", ["rev-parse", ref], {
    cwd: fileURLToPath(new URL("../", import.meta.url)), encoding: "utf8",
  }).trim();
  for (const id of ["alpha", "beta"]) {
    const saved = await saveSeasonState({ demaHome: home, state: {
      season_id: id, mission_id: id, mission_phase: "IMPLEMENTATION", next_safe_action: "INSPECT",
      saved_at: "2026-12-01T12:00:00Z",
      repository_commit: git("HEAD"), repository_tree: git("HEAD^{tree}"),
      completed_steps: [], must_not_repeat: [], pending_consent: [],
    } });
    assert.equal(saved.ok, true, JSON.stringify(saved));
  }
  const select = (id) => cliResult(home, "season", "select", "--season", id, "--json");
  const open = () => JSON.parse(cliResult(home, "return", "--json"));
  const pin = (...extra) => spawnSync(process.execPath, [cli, "ask", "pin", receipt.content_hash,
    "--scope", scope, "--season", "alpha", ...extra], {
    env: { ...process.env, DEMA_HOME: home }, encoding: "utf8", timeout: 10000,
  });
  const consent = ["--consent", `PIN ASK ${receipt.content_hash} TO SEASON alpha`];
  select("beta");
  assert.notEqual(pin(...consent).status, 0);
  select("alpha");
  assert.notEqual(pin().status, 0);
  assert.equal(open().saved_answer, undefined);
  const sourceFile = join(scope, "decision.md");
  const original = await readFile(sourceFile);
  await writeFile(sourceFile, "The citation bytes changed.");
  assert.notEqual(pin(...consent).status, 0);
  assert.equal(open().saved_answer, undefined);
  await writeFile(sourceFile, original);

  const result = pin(...consent);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const sequence = JSON.parse(result.stdout).state_sequence;
  assert.equal(JSON.parse(pin(...consent).stdout).state_sequence, sequence);
  cliResult(home, "season", "continue", "--season", "alpha", "--json");
  assert.equal(open().saved_answer.answer, receipt.answer);
  assert.deepEqual(open().saved_answer.source_hashes, receipt.source_hashes);
  assert.equal(open().last_verified_receipt.state, "UNKNOWN");
  assert.match(cliResult(home, "return").replace(/\s+/g, " "), /prove daily value for one human/);
  const legacy = await saveSeasonState({ demaHome: home, verifiedAskHash: receipt.content_hash, state: {
    season_id: "legacy", mission_id: "legacy-mission", mission_phase: "IMPLEMENTATION", next_safe_action: "INSPECT",
    saved_at: "2026-12-01T12:00:00Z", repository_commit: foreign.sha, repository_tree: foreign.tree,
    completed_steps: [], must_not_repeat: [], pending_consent: [{ phrase: "GO: retired fixture approval", scope: "local" }],
  } });
  assert.equal(legacy.ok, true, JSON.stringify(legacy));
  select("legacy");
  const old = open();
  assert.equal(old.saved_answer.answer, receipt.answer);
  assert.equal(old.saved_answer.historical_repository, true);
  assert.deepEqual(old.saved_answer.source_hashes, receipt.source_hashes);
  assert.equal(old.continuity.status, "BLOCKED");
  assert.equal(old.mission.next_safe_action, null);
  assert.equal(old.boundary.consent_granted, false);
  assert.equal(old.boundary.writes, false);
  assert.doesNotMatch(JSON.stringify(old), /retired fixture approval/);
  assert.match(cliResult(home, "return"), /Historical research answer/);
  select("beta");
  assert.equal(open().saved_answer, undefined);
  select("alpha");
  await writeFile(join(home, "profile.json"), JSON.stringify({ memory_consent: "none" }));
  assert.equal(open().saved_answer.answer, undefined);
  await writeFile(join(home, "profile.json"), JSON.stringify({ memory_consent: "local" }));
  await writeFile(receiptPath, "{}");
  assert.equal(open().saved_answer.answer, undefined);
  select("legacy");
  const tampered = open();
  assert.equal(tampered.saved_answer.ok, false);
  assert.equal(tampered.saved_answer.historical_repository, undefined);
});
