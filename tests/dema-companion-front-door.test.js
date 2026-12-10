import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildFirstLookHome, observeGovernedRuntime, renderFirstLookHome } from "../packages/core/src/dema-first-look-home.js";
import { resolveShellInputMode, runShell } from "../packages/core/src/shell.js";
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

test("optional runtime inspection rejects non-loopback and malformed origins without calling a provider", async () => {
  for (const [url, reason] of [
    [null, "runtime_url_not_configured"], [" ", "runtime_url_not_configured"],
    [1, "runtime_url_invalid"], ["not a URL", "runtime_url_invalid"],
    ...["https://127.0.0.1", "http://example.invalid", "http://user@127.0.0.1", "http://:secret@127.0.0.1",
      "http://127.0.0.1/other", "http://127.0.0.1?query=1", "http://127.0.0.1/#fragment"].map(
      (origin) => [origin, "runtime_url_must_be_loopback_http"]),
  ]) {
    let calls = 0;
    const result = await observeGovernedRuntime({ runtimeUrl: url, fetchImpl: () => { calls++; } });
    assert.equal(result.reason, reason);
    assert.equal(result.network_used, false);
    assert.equal(calls, 0);
  }
});

test("optional runtime inspection bounds and classifies replies without granting authority", async () => {
  const runtimeUrl = "http://[::1]:4301";
  const fixed = "2026-11-29T10:00:00.000Z";
  const call = (fetchImpl, clock = () => fixed) => observeGovernedRuntime({ runtimeUrl, fetchImpl, clock });
  const world = { schema: "bizra.genesis.world_state.v0.1", truth_label: "LOCAL_CANDIDATE", dema: { mission_id: "fixture" } };
  const goodHash = `sha256:${"a".repeat(64)}`;
  const observed = await call((url, options) => {
    assert.equal(url.href, "http://[::1]:4301/api/realm");
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    return Response.json({ ...world, world_cell: { dema_mission_id: "record" },
      build: { source_sha256: goodHash, source_parity: "MATCH" },
      model_binding: { model: "fixture-model", provider_observed: true },
      source_freshness: { status: "FRESH" }, policy_status: "UNBOUND" });
  }, () => new Date(fixed));
  assert.equal(observed.status, "OBSERVED");
  assert.equal(observed.checked_at, fixed);
  assert.equal(observed.source_record_id, "record");
  assert.equal(observed.build.source_sha256, goodHash);
  assert.equal(observed.model_binding.invocation_performed, false);
  const sparse = await call(() => Response.json(world), () => NaN);
  assert.equal(sparse.source_record_id, "fixture");
  assert.equal(sparse.build.source_parity, "UNKNOWN");
  assert.equal(sparse.checked_at, null);
  for (const [reason, fetchImpl] of [
    ["runtime_fetch_unavailable", null],
    ["runtime_unreachable_or_timed_out", () => { throw new Error("fixture failure"); }],
    ["runtime_http_503", () => new Response("offline", { status: 503 })],
    ["runtime_response_too_large", () => new Response(new Uint8Array(1024 * 1024 + 1))],
    ["runtime_response_invalid_json", () => new Response("{")],
    ["runtime_response_schema_unknown", () => Response.json(null)],
    ["runtime_response_schema_unknown", () => Response.json({ ...world, truth_label: "unsafe label" })],
    ["runtime_response_schema_unknown", () => Response.json({ ...world, dema: null })],
    ["runtime_response_schema_unknown", () => Response.json({ ...world, dema: "invalid" })],
  ]) {
    const result = await call(fetchImpl, () => { throw new Error("fixture clock failure"); });
    assert.equal(result.reason, reason);
    assert.equal(result.checked_at, null);
    assert.equal(result.mission_id, null);
  }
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
    await shell.send("Help me plan a reading schedule");
    assert.deepEqual(shell.calls, []);
    await shell.submit();
    assert.deepEqual(shell.calls, [["mission", "draft", "Help me plan a reading schedule"]]);
    assert.match(shell.text(), /draft.*nothing has run/i);
  } finally { await shell.close(); }
});

test("the welcome goal guides a reviewed folder census and supports backing out", async () => {
  const shell = await shellHarness();
  try {
    await shell.send("Help me organize my research");
    await shell.submit();
    assert.match(shell.text(), /Which folder/);
    await shell.send("relative");
    assert.match(shell.text(), /absolute path/);
    await shell.send("");
    assert.deepEqual(shell.calls, []);
    await shell.send("explore");
    await shell.submit();
    const path = '/tmp/my "field notes"';
    await shell.send(path);
    assert.deepEqual(shell.calls, []);
    await shell.submit();
    assert.deepEqual(shell.calls, [["library", "census", "--root", path]]);
  } finally { await shell.close(); }
});

test("a reviewed research question opens the guided Ask without scope or consent", async () => {
  const shell = await shellHarness();
  const question = "What did I decide last week?";
  try {
    await shell.send(question);
    assert.deepEqual(shell.calls, []);
    await shell.submit();
    assert.deepEqual(shell.calls, [["ask", "--guided", "--question", question]]);
    await shell.send(question + ' --scope "/tmp/my research"');
    await shell.submit();
    assert.deepEqual(shell.calls[1], ["ask", "--guided", "--question", question, "--scope", "/tmp/my research"]);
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

test("default cursor editing requires an undecoded capable terminal", () => {
  const tty = { isTTY: true, setRawMode() {} };
  const terminal = { input: tty, output: tty, term: "xterm" };
  assert.equal(resolveShellInputMode(terminal), "composer");
  assert.equal(resolveShellInputMode({ ...terminal, requested: "literal" }), "literal");
  assert.equal(resolveShellInputMode({ requested: "composer" }), "composer");
  for (const overrides of [
    { input: undefined }, { output: undefined }, { input: { isTTY: true } },
    { input: { ...tty, readableEncoding: "utf8" } }, { term: "dumb" },
  ]) assert.equal(resolveShellInputMode({ ...terminal, ...overrides }), "literal");
});

async function composerFixture(t) {
  const input = new PassThrough();
  const output = new PassThrough();
  input.isTTY = output.isTTY = true;
  input.isRaw = false;
  input.setRawMode = (value) => { input.isRaw = value; };
  output.columns = 40;
  const calls = [];
  let text = "";
  output.on("data", (chunk) => { text += chunk; });
  const done = runShell({ input, output, inputMode: "composer", term: "xterm-256color", noBanner: true,
    installSigintHandler: false, homeProvider: async () => "Home",
    dispatchCommand: async (argv) => {
      calls.push({ argv, raw: input.isRaw });
    },
  });
  t.after(async () => { input.end(); await done; });
  const send = async (value) => { input.write(value); for (let i = 0; i < 4; i++) await new Promise(setImmediate); };
  const token = () => [...text.matchAll(/Actions:.*submit ([0-9a-f]{32})/g)].at(-1)?.[1];
  return { send, calls, token, text: () => text, input, done };
}

test("composer preserves Unicode cursor edits and gives the child terminal ownership only after review", async (t) => {
  const x = await composerFixture(t);
  await x.send("Help me edit ac\x1b[D中\x1b[C\x1b[H\x1b[3~H\x1b[F!\x7f\r\n");
  assert.match(x.text(), /Help me edit a中c/);
  assert.deepEqual(x.calls, []);
  await x.send(`show ${x.token()}\r`);
  await x.send(`submit ${x.token()}\r`);
  assert.deepEqual(x.calls, [{ argv: ["mission", "draft", "Help me edit a中c"], raw: false }]);
  assert.equal(x.input.isRaw, true);
  await x.send("\x04");
  await x.done;
  assert.equal(x.input.isRaw, false);
});

test("composer never promotes a framed old confirmation and restores terminal state after cancellation", async (t) => {
  const x = await composerFixture(t);
  await x.send("Help me recover a project\r");
  const stale = x.token();
  assert.ok(stale);
  await x.send(`\x1b[200~submit ${stale}\nGO: not permission\x1b[201~\r`);
  const fresh = x.token();
  assert.notEqual(fresh, stale);
  await x.send(`submit ${stale}\r`);
  assert.match(x.text(), /confirmation did not bind/);
  assert.deepEqual(x.calls, []);
  await x.send(`cancel ${x.token()}\r`);
  await x.send("\x03");
  await x.send("\x04");
  await x.done;
  assert.equal(x.input.isRaw, false);
});

test("editing after review replaces the draft only with an exact editor token", async (t) => {
  const x = await composerFixture(t);
  const oldGoal = "Help me sort notes";
  const newGoal = "Help me sort revised notes";
  await x.send(`${oldGoal}\r`);
  const initial = x.token();
  await x.send(`edit ${initial}\r`);
  const editor = /then type :done ([0-9a-f]{32})/.exec(x.text())?.[1];
  assert.ok(editor);
  await x.send(`${newGoal}\r`);
  await x.send(`:done ${editor}\r`);
  const latest = x.token();
  assert.notEqual(latest, initial);
  assert.deepEqual(x.calls, []);
  await x.send(`submit ${latest}\r`);
  assert.deepEqual(x.calls, [{ argv: ["mission", "draft", newGoal], raw: false }]);
});

test("empty edited drafts refuse, and cancel restores the prior text with a fresh challenge", async (t) => {
  const x = await composerFixture(t);
  const goal = "Help me sort notes";
  await x.send(`${goal}\r`);
  const initial = x.token();
  await x.send(`edit ${initial}\r`);
  const editor = /then type :done ([0-9a-f]{32})/.exec(x.text())?.[1];
  assert.ok(editor);
  await x.send(`:done ${editor}\r`);
  assert.match(x.text(), /edited_draft_empty_or_over/);
  // Refusal invalidates edit state and requires a new review.
  const afterRefusal = x.token();
  assert.notEqual(afterRefusal, initial);
  await x.send(`edit ${afterRefusal}\r`);
  const editors = [...x.text().matchAll(/then type :done ([0-9a-f]{32})/g)];
  assert.notEqual(editors.at(-1)?.[1], editor);
  await x.send(`:cancel ${editors.at(-1)?.[1]}\r`);
  assert.match(x.text(), /original draft is unchanged/);
  assert.deepEqual(x.calls, []);
  await x.send(`submit ${x.token()}\r`);
  assert.deepEqual(x.calls, [{ argv: ["mission", "draft", goal], raw: false }]);
});

for (const [reason, bytes, atEof] of [
  ["unexpected_paste_terminator", "\x1b[201~", false],
  ["nested_paste_frame", "\x1b[200~abc\x1b[200~", false],
  ["malformed_paste_frame", "\x1b[200~abc\x1b[201!", false],
  ["unsupported_composer_escape", "\x1b[99~", false],
  ["unsupported_composer_control", "\x01", false],
  ["draft_exceeds_10240_utf8_bytes", "x".repeat(10_240), false],
  ["composer_input_buffer_exceeds_limit", "x".repeat(40_961), false],
  ["invalid_utf8_input", Buffer.from([0xff]), false],
  ["invalid_utf8_input_at_eof", Buffer.from([0xe2]), true],
  ["incomplete_composition_at_eof", "\x1b[200~no close", true],
]) {
  test(`composer rejects ${reason} without routing`, async (t) => {
    const x = await composerFixture(t);
    await x.send(bytes);
    if (atEof) x.input.end();
    await x.done;
    assert.ok(x.text().includes(reason));
    assert.deepEqual(x.calls, []);
    assert.equal(x.input.isRaw, false);
  });
}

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

test("companion home displays sigil, single-key quest menu, and honest mission HUD within 80x24", () => {
  const fresh = renderFirstLookHome(buildFirstLookHome(context()), { compact: true, noColor: true, width: 80 });
  assert.match(fresh, /◆ DEMA/);
  assert.match(fresh, /\[1\].*Count a folder/i);
  assert.match(fresh, /\[2\].*Ask your files/i);
  assert.match(fresh, /\[3\].*Return/i);
  assert.match(fresh, /\[4\].*(?:Check readiness|Doctor)/i);
  assert.match(fresh, /\[5\].*(?:View receipts|Receipts)/i);
  assert.match(fresh, /\[q\] quiet/);
  assert.match(fresh, /\[\?\]/);
  assert.match(fresh, /Mission executed: unknown/i);
  assert.ok(fresh.split("\n").length <= 24, fresh);
  assert.ok(fresh.split("\n").every(line => Array.from(line).length <= 80), fresh);
});

async function wideComposerFixture(t, { columns = 80, registeredCommands } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  input.isTTY = output.isTTY = true;
  input.isRaw = false;
  input.setRawMode = (value) => { input.isRaw = value; };
  output.columns = columns;
  const calls = [];
  let text = "";
  output.on("data", (chunk) => { text += chunk.toString(); });
  const done = runShell({ input, output, inputMode: "composer", term: "xterm-256color", noBanner: true,
    installSigintHandler: false, registeredCommands,
    homeProvider: async () => "Home",
    dispatchCommand: async (argv) => { calls.push({ argv, raw: input.isRaw }); },
  });
  t.after(async () => { input.end(); await done; });
  const send = async (value, waitMs = 10) => {
    input.write(value);
    await new Promise(resolve => setTimeout(resolve, waitMs));
  };
  return { send, calls, text: () => text, input, done };
}

test("composer bare Esc cancels typing, review, edit, folder, and ask without crashing", async (t) => {
  const x = await wideComposerFixture(t);
  await x.send("partial draft");
  await x.send("\x1b", 45);
  assert.doesNotMatch(x.text(), /unsupported_composer_escape/);
  assert.deepEqual(x.calls, []);
  await x.send("Help me plan a week\r");
  assert.match(x.text(), /\[Enter\] confirm/);
  await x.send("\x1b", 45);
  assert.match(x.text(), /nothing was routed/i);
  assert.deepEqual(x.calls, []);
  await x.send("Help me keep original\r");
  await x.send("e\r");
  assert.match(x.text(), /edit>/);
  await x.send("discarded edit\r");
  await x.send("\x1b", 45);
  assert.match(x.text(), /original draft is unchanged/i);
  await x.send("\r");
  assert.deepEqual(x.calls, [{ argv: ["mission", "draft", "Help me keep original"], raw: false }]);
  await x.send("1\r");
  assert.match(x.text(), /Which folder/);
  await x.send("\x1b", 45);
  await x.send("2\r");
  assert.match(x.text(), /ask your local files/i);
  await x.send("\x1b", 45);
  assert.equal(x.calls.length, 1);
  await x.send("q\r");
  await x.done;
  assert.equal(x.input.isRaw, false);
});

test("composer review supports keyboard-native Enter, d, e, c while keeping framed paste untrusted", async (t) => {
  const x = await wideComposerFixture(t, { columns: 80 });
  await x.send("Help me plan a reading schedule\r");
  // Framed paste of "y" or empty line must NEVER confirm the draft.
  await x.send("\x1b[200~y\x1b[201~\r");
  assert.deepEqual(x.calls, []);
  await x.send("c\r");
  assert.deepEqual(x.calls, []);
  await x.send("Help me plan a focused week\r");
  await x.send("d\r");
  assert.match(x.text(), /sha256:[0-9a-f]{64}/);
  assert.deepEqual(x.calls, []);
  await x.send("\r");
  assert.deepEqual(x.calls, [{ argv: ["mission", "draft", "Help me plan a focused week"], raw: false }]);
  const plainLines = x.text().replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b[78]/g, "").split(/\r?\n/);
  for (const line of plainLines) {
    assert.ok(Array.from(line).length <= 80, `line exceeded 80 cols (${Array.from(line).length}): ${line}`);
  }
  await x.send("q\r");
  await x.done;
});

test("composer supports single-key quest actions 1-5, calm q exit, and ? fuzzy command search", async (t) => {
  const x = await wideComposerFixture(t, {
    columns: 80,
    registeredCommands: [
      { command: "doctor", description: "validate readiness and consent gate" },
      { command: "receipts", description: "list or show local receipts" },
      { command: "return", description: "reopen your Season continuation" },
    ],
  });
  await x.send("?\r");
  assert.match(x.text(), /Keybinds & commands/i);
  await x.send("? doc\r");
  assert.match(x.text(), /doctor.*validate readiness/i);
  await x.send("? dcr\r");
  assert.match(x.text(), /doctor.*validate readiness/i);
  assert.deepEqual(x.calls, []);
  await x.send("? zzznone\r");
  assert.match(x.text(), /No commands matched/i);
  await x.send("1\r");
  await x.send("/tmp/demo-notes\r");
  assert.deepEqual(x.calls, []);
  await x.send("\r");
  assert.deepEqual(x.calls[0], { argv: ["library", "census", "--root", "/tmp/demo-notes"], raw: false });
  await x.send("2\r");
  await x.send("bad\u202equestion\r");
  assert.match(x.text(), /plain-text question/i);
  await x.send("What did I decide yesterday?\r");
  assert.equal(x.calls.length, 1);
  await x.send("\r");
  assert.deepEqual(x.calls[1], { argv: ["ask", "--guided", "--question", "What did I decide yesterday?"], raw: false });
  await x.send("3\r");
  assert.deepEqual(x.calls[2], { argv: ["return"], raw: false });
  await x.send("4\r");
  assert.deepEqual(x.calls[3], { argv: ["doctor"], raw: false });
  await x.send("5\r");
  assert.deepEqual(x.calls[4], { argv: ["receipts"], raw: false });
  await x.send("q\r");
  await x.done;
  assert.match(x.text(), /DEMA: quiet it is\. The estate is on disk; I keep nothing else\./);
  assert.equal(x.input.isRaw, false);
});
