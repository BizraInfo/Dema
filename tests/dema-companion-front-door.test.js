import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildFirstLookHome, renderFirstLookHome } from "../packages/core/src/dema-first-look-home.js";
import { runShell } from "../packages/core/src/shell.js";
import { buildMissionDraftPreview, formatMissionDraftPreview } from "../packages/mission/src/mission-draft.js";

function context(overrides = {}) {
  return {
    profile: { name: null, language_code: null, source_present: false },
    key_present: false,
    mission: null,
    checkpoint: null,
    now: new Date("2026-11-21T00:00:00Z"),
    ...overrides,
  };
}

test("fresh companion home leads with useful work and keeps technical details secondary", () => {
  const envelope = buildFirstLookHome(context());
  const text = renderFirstLookHome(envelope, { compact: true, noColor: true, width: 80 });
  assert.match(text, /What would help you today\?/);
  assert.match(text, /Help me organize my research/);
  assert.match(text, /explore \/absolute\/folder/);
  assert.match(text, /home --details/);
  assert.doesNotMatch(text, /BIZRA_NODE0_GOVERNED_RUNTIME_URL|authorship key|\x1b|1\. Check health/);
  assert.ok(text.split("\n").length <= 24, text);
  assert.match(envelope.recommended_next_step, /mission draft/);
  assert.equal(envelope.boundary.runtime_execution_performed, false);
});

test("narrow companion home wraps guidance without losing the tool commands", () => {
  const text = renderFirstLookHome(buildFirstLookHome(context()), { compact: true, noColor: true, width: 40 });
  assert.ok(text.split("\n").every(line => Array.from(line).length <= 40), text);
  assert.match(text, /home --details/);
  assert.match(text, /explore \/absolute\/folder/);
});

test("a returning journey leaves room for the prompt and runtime status on a 24-row terminal", () => {
  const envelope = buildFirstLookHome(context({ continuation: {
    status: "VERIFIED", season_id: "founder-terminal-season", mission_id: "FOUNDER-LOCAL-MISSION",
    next_safe_action: "VERIFY_LOCAL_RESULT", pending_consent_count: 1,
  } }));
  const text = renderFirstLookHome(envelope, { compact: true, noColor: true, width: 80 });
  assert.match(text, /Your journey/);
  assert.match(text, /Pending consent: 1 \(not granted\)/);
  assert.doesNotMatch(text, /Try:/);
  assert.ok(text.split("\n").length <= 21, text);
});

test("a stored name cannot inject terminal control sequences into the companion home", () => {
  const envelope = buildFirstLookHome(context({ profile: { source_present: true, name: "Mumu\x1b]0;spoof\x07\u202e", language_code: "en" } }));
  const text = renderFirstLookHome(envelope, { compact: true, noColor: true });
  assert.doesNotMatch(text, /[\x1b\x07\u202e]/);
  assert.match(text, /Mumu/);
});

test("companion keeps material runtime restrictions visible and full observation in details", () => {
  const envelope = buildFirstLookHome(context({ runtimeObservation: {
    status: "OBSERVED", checked_at: "2026-11-21T00:00:00Z", network_used: true,
    truth_label: "LOCAL_CANDIDATE", source: "http://127.0.0.1:4301/api/realm",
    policy_status: "UNBOUND", policy_hash: null,
    build: { source_sha256: `sha256:${"a".repeat(64)}`, disk_source_sha256: `sha256:${"b".repeat(64)}`, source_parity: "MISMATCH" },
    model_binding: { status: "SOURCE_DECLARED_NOT_PROVIDER_OBSERVED", model: "local-model", provider_observed: false, invocation_performed: false },
  } }));
  const compact = renderFirstLookHome(envelope, { compact: true, noColor: true });
  assert.match(compact, /UNBOUND/);
  assert.match(compact, /MISMATCH/);
  assert.match(compact, /model not checked/i);
  const details = renderFirstLookHome(envelope, { noColor: true });
  assert.match(details, /Node0 situation/);
  assert.match(details, /Runtime source parity: MISMATCH/);
  assert.equal(envelope.runtime_observation.build.source_parity, "MISMATCH");
});

async function shellHarness(registeredCommands) {
  const input = new PassThrough();
  const output = new PassThrough();
  let text = "";
  const calls = [];
  const homes = [];
  output.on("data", chunk => { text += chunk.toString(); });
  const done = runShell({ input, output, noBanner: true, registeredCommands,
    homeProvider: async options => { homes.push(options); return "Companion home"; },
    dispatchCommand: async argv => { calls.push(argv); },
  });
  const send = async line => { input.write(line + "\n"); await new Promise(resolve => setTimeout(resolve, 15)); };
  const submit = async () => {
    const token = [...text.matchAll(/Actions:.*submit ([0-9a-f]{32})/g)].at(-1)?.[1];
    assert.ok(token);
    await send(`submit ${token}`);
  };
  await new Promise(resolve => setTimeout(resolve, 15));
  return { calls, homes, send, submit, text: () => text, close: async () => { input.end(); await done; } };
}

test("a reviewed ordinary-language goal reaches the existing draft exactly once", async () => {
  const shell = await shellHarness();
  try {
    await shell.send("Help me organize my research");
    assert.deepEqual(shell.calls, []);
    await shell.submit();
    assert.deepEqual(shell.calls, [["mission", "draft", "Help me organize my research"]]);
    assert.match(shell.text(), /draft.*nothing has run/i);
  } finally { await shell.close(); }
});

test("an explicitly phrased goal is not mistaken for a near-match command", async () => {
  const shell = await shellHarness([{ command: "recovery", description: "preview recovery" }]);
  const goal = "Help me recover an unfinished project";
  try {
    await shell.send(goal);
    assert.deepEqual(shell.calls, []);
    await shell.submit();
    assert.deepEqual(shell.calls, [["mission", "draft", goal]]);
    await shell.send("recover");
    await shell.submit();
    assert.equal(shell.calls.length, 1, "a bare typo is still only a suggestion");
  } finally { await shell.close(); }
});

test("a goal keeps ordinary apostrophes as literal text rather than shell quotes", async () => {
  const shell = await shellHarness();
  const goal = "Help organize my daughter's research";
  try {
    await shell.send(goal);
    await shell.submit();
    assert.deepEqual(shell.calls, [["mission", "draft", goal]]);
  } finally { await shell.close(); }
});

test("home details stays navigation and cannot run the pending request", async () => {
  const shell = await shellHarness();
  try {
    await shell.send("home --details");
    assert.equal(shell.homes.length, 1);
    await shell.submit();
    assert.deepEqual(shell.homes.at(-1), { details: true });
    assert.deepEqual(shell.calls, []);
  } finally { await shell.close(); }
});

test("explore passes one exact absolute folder to the existing metadata scanner", async () => {
  const shell = await shellHarness();
  try {
    await shell.send('explore "/tmp/my research"');
    assert.deepEqual(shell.calls, []);
    await shell.submit();
    assert.deepEqual(shell.calls, [["library", "census", "--root", "/tmp/my research"]]);
    await shell.send("explore /tmp/research --out /tmp/other");
    await shell.submit();
    assert.equal(shell.calls.length, 1, "an alias cannot inject scanner options or write paths");
  } finally { await shell.close(); }
});

test("terminal help reveals its folder shortcut while retaining the canonical help command", async () => {
  const shell = await shellHarness();
  try {
    await shell.send("help");
    await shell.submit();
    assert.match(shell.text(), /explore \"\/absolute\/folder\"/);
    assert.deepEqual(shell.calls, [["help"]]);
  } finally { await shell.close(); }
});

test("unconfirmed and consent-like input cannot start a draft or consume authority", async () => {
  const shell = await shellHarness();
  await shell.send("Help me organize my research");
  await shell.send("GO: execute everything");
  assert.deepEqual(shell.calls, []);
  await shell.close();
  assert.match(shell.text(), /discarded/);
});

test("the first goal result asks for scope instead of inventing a working capability", () => {
  const draft = buildMissionDraftPreview({ intent: "Help me organize my research" });
  const text = formatMissionDraftPreview(draft, { compact: true });
  assert.match(text, /Name the folder and the outcome/);
  assert.match(text, /Nothing has run or changed/);
  assert.match(text, /mission inventory --root/);
  assert.doesNotMatch(text, /commitment_hash|execution_enabled: true/);
  assert.equal(draft.boundary.execution_enabled, false);
});

test("goal output escapes terminal commands and directional controls without changing the bound intent", () => {
  const intent = "Organize \x1b]0;spoof\x07 research\u202e";
  const draft = buildMissionDraftPreview({ intent });
  const text = formatMissionDraftPreview(draft, { compact: true });
  assert.doesNotMatch(text, /[\x1b\x07\u202e]/);
  assert.equal(draft.mission.natural_language, intent);
});

test("a real folder census shows small assets accurately and leaves them unchanged", () => {
  const folder = mkdtempSync(join(tmpdir(), "dema-first-folder-"));
  try {
    const files = { "research.md": "My research", "notes.txt": "My notes" };
    for (const [name, contents] of Object.entries(files)) writeFileSync(join(folder, name), contents);
    const output = execFileSync(process.execPath, ["apps/cli/src/index.js", "library", "census", "--root", folder], {
      cwd: new URL("..", import.meta.url), encoding: "utf8", timeout: 10_000,
      env: { ...process.env, DEMA_HOME: join(folder, "unused-home"), NO_COLOR: "1", BIZRA_NODE0_GOVERNED_RUNTIME_URL: "" },
    });
    assert.match(output, /files\s+2/);
    assert.match(output, /total\s+19 B/);
    assert.doesNotMatch(output, /0\.0 GB/);
    assert.deepEqual(readdirSync(folder).sort(), Object.keys(files).sort());
    for (const [name, contents] of Object.entries(files)) assert.equal(readFileSync(join(folder, name), "utf8"), contents);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test("an unreadable folder is explained as incomplete and cannot report command success", () => {
  const fixture = mkdtempSync(join(tmpdir(), "dema-missing-folder-"));
  try {
    assert.throws(() => execFileSync(process.execPath, ["apps/cli/src/index.js", "library", "census", "--root", join(fixture, "missing")], {
      cwd: new URL("..", import.meta.url), encoding: "utf8", timeout: 10_000,
      env: { ...process.env, DEMA_HOME: join(fixture, "unused-home"), NO_COLOR: "1", BIZRA_NODE0_GOVERNED_RUNTIME_URL: "" },
    }), error => {
      assert.equal(error.status, 1);
      assert.match(error.stdout, /Scan incomplete/);
      assert.match(error.stdout, /Check the folder path and read permissions/);
      assert.match(error.stdout, /Counts cover readable files only/);
      return true;
    });
    assert.deepEqual(readdirSync(fixture), []);
  } finally { rmSync(fixture, { recursive: true, force: true }); }
});
