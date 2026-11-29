import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SEASONS_RELDIR } from "../packages/receipts/src/season-state-store.js";

const cli = fileURLToPath(new URL("../bin/dema", import.meta.url));

async function isolatedHome(t) {
  const home = await mkdtemp(join(tmpdir(), "dema-workshop-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  return home;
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

test("Workshop refuses a missing explicit Season argument instead of falling back", async (t) => {
  const home = await isolatedHome(t);
  const report = JSON.parse(cliResult(home, "return", "--json", "--season"));
  assert.equal(report.continuity.status, "BLOCKED");
  assert.match(report.hold.why, /season_id_required/);
  assert.equal(report.boundary.consent_granted, false);
});
