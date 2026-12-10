// Red-first guard for the tool-call envelope logger.
//
// The logger persisted a resolved `Authorization: Bearer` header verbatim: the
// 80-char bound is not redaction, and a 12-byte key fits entirely inside it.
// These tests run the real hook with a temp log, so the assertion is about what
// lands on disk, not about what a helper returns.
//
// Hermetic by construction: HOME is a temp dir per run, so the hook's
// `~/.dema/lint` writes land in the fixture and never in the operator's home.
// The earlier version inherited the real HOME — a test that reads the
// operator's environment is not a test.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const HOOK = new URL("../scripts/hooks/tool-call-envelope.sh", import.meta.url).pathname;

function runHook(command, logPath, { home, pathPrefix, expectExit = 0 } = {}) {
  const payload = JSON.stringify({ session_id: "redaction-test", tool_name: "Bash", tool_input: { command } });
  const env = { ...process.env, TOOL_ENVELOPE_LOG: logPath };
  if (home) env.HOME = home;
  if (pathPrefix) env.PATH = `${pathPrefix}:${process.env.PATH}`;
  const res = spawnSync("bash", [HOOK], { input: payload, env, encoding: "utf8" });
  assert.equal(res.status, expectExit, `hook must always exit 0 (warning-only): ${res.stderr}`);
  const disk = readFileSync(logPath, "utf8");
  return { summary: JSON.parse(disk.trim().split("\n").at(-1)).args_summary, disk };
}

function withFixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), "envelope-redaction-"));
  try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("a Bearer header never reaches disk, at any key length", () => withFixture((dir) => {
  for (const token of ["local-dev-key", "a".repeat(64), "sk-live-0123456789abcdef"]) {
    const log = join(dir, `log-${token.length}.ndjson`);
    const { summary, disk } = runHook(`curl -s -H "Authorization: Bearer ${token}" http://127.0.0.1:8080/v1/models`, log);
    assert.equal(disk.includes(token), false, `token of length ${token.length} leaked`);
    assert.match(summary, /<REDACTED>/);
  }
}));

test("a bare --api-key and a sed substitution of one are both redacted", () => withFixture((dir) => {
  const log = join(dir, "log.ndjson");
  const bare = runHook("llama serve --api-key SUPERSECRETVALUE --port 8080", log);
  assert.equal(bare.disk.includes("SUPERSECRETVALUE"), false);
  assert.match(bare.summary, /<REDACTED>/);

  const sed = runHook("sed -i 's/--open_api_api_key old/--open_api_api_key NEWSECRETVALUE/' /data/x", log);
  assert.equal(sed.disk.includes("NEWSECRETVALUE"), false, "the replacement value is the usual leak");
  assert.equal(sed.disk.includes("old/"), false);
  assert.match(sed.summary, /<REDACTED>/);
}));

test("ordinary commands stay readable — redaction must not blind the log", () => withFixture((dir) => {
  const log = join(dir, "log.ndjson");
  const { summary } = runHook("git status --porcelain && npm test", log);
  assert.match(summary, /git status --porcelain/);
  assert.equal(summary.includes("<REDACTED>"), false);
}));

// ─── P1: quoted values were never matched, so the whole secret persisted ─────
test("a quoted key value is redacted, whatever the quoting or the case", () => withFixture((dir) => {
  const log = join(dir, "log.ndjson");
  const cases = [
    'llama serve --api-key "SUPERSECRETVALUE" --port 8080',
    'API_KEY="SUPERSECRETVALUE" node app.js',
    "api_key='SUPERSECRETVALUE' node app.js",
    '--token="SUPERSECRETVALUE" run',
    'PASSWORD="SUPERSECRETVALUE" ssh host',
    'run --api-key=SUPERSECRETVALUE',
    'curl -H "Bearer \\"SUPERSECRETVALUE\\"," http://x',
    'psql postgres://user:SUPERSECRETVALUE@localhost:5432/db',
    'git clone https://SUPERSECRETVALUE@github.com/org/repo.git',
  ];
  for (const command of cases) {
    const { disk, summary } = runHook(command, log);
    assert.equal(disk.includes("SUPERSECRETVALUE"), false, `leaked via: ${command}`);
    assert.match(summary, /<REDACTED>/, `not redacted: ${command}`);
  }
}));

// ─── P1b: the scheme match was case-sensitive on the word BEARER ─────────────
test("a case-shifted Authorization header is still a header", () => withFixture((dir) => {
  const log = join(dir, "log.ndjson");
  // Interpolated, never a literal beside the header: a literal in this shape is a
  // real credential to a secret scanner, and silencing the scanner to keep a test
  // readable would trade a real gate for a cosmetic one.
  const tok = "SUPERSECRETVALUE";
  const cases = [
    `curl -H "AUTHORIZATION: BEARER ${tok}" http://x`,
    `curl -H "Authorization: bEaReR ${tok}" http://x`,
    `curl -H "BEARER ${tok}" http://x`,
  ];
  for (const command of cases) {
    const { disk, summary } = runHook(command, log);
    assert.equal(disk.includes("SUPERSECRETVALUE"), false, `leaked via: ${command}`);
    assert.match(summary, /<REDACTED>/, `not redacted: ${command}`);
  }
}));

// ─── P1c: the space form `--api key VALUE` matched no rule at all ────────────
test("a flag whose name contains a space is still a flag", () => withFixture((dir) => {
  const log = join(dir, "log.ndjson");
  const { disk, summary } = runHook("llama serve --api key SUPERSECRETVALUE", log);
  assert.equal(disk.includes("SUPERSECRETVALUE"), false, "space-separated flag name leaked");
  assert.match(summary, /<REDACTED>/);
}));

// ─── P1d: fail-open. If redaction itself breaks, the raw value must not ship ──
test("redaction fails closed — a broken sed never writes the secret", () => withFixture((dir) => {
  const bin = join(dir, "bin");
  const log = join(dir, "log.ndjson");
  // a sed that refuses to work, which is what a missing/broken sed looks like
  spawnSync("mkdir", ["-p", bin]);
  writeFileSync(join(bin, "sed"), "#!/bin/sh\nexit 4\n");
  chmodSync(join(bin, "sed"), 0o755);

  const { disk, summary } = runHook("llama serve --api-key SUPERSECRETVALUE", log, { pathPrefix: bin });
  assert.equal(disk.includes("SUPERSECRETVALUE"), false, "redaction failed open and wrote the raw secret");
  assert.match(summary, /<REDACTION_FAILED>/, "a failed redaction must be marked, not silently skipped");
}));

// ─── P1e: the value-capture rule over-matched ordinary hyphenated prose ──────
test("hyphenated prose is not a credential", () => withFixture((dir) => {
  const log = join(dir, "log.ndjson");
  const { summary } = runHook("echo reminder: api-key rotation matters before the release", log);
  assert.match(summary, /rotation matters/, "prose was redacted into silence");
}));

// ─── hermeticity: the hook must honour HOME, not the operator's real one ────
test("the hook writes under the HOME it is given", () => withFixture((dir) => {
  const home = join(dir, "home");
  const log = join(dir, "log.ndjson");
  runHook("git status", log, { home });
  assert.equal(existsSync(join(home, ".dema", "lint")), true, "hook ignored the HOME it was given");
}));
