import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const cliPath = fileURLToPath(
  new URL("../apps/cli/src/index.js", import.meta.url),
);
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

export class CliExecutionError extends Error {
  constructor({
    classification,
    detail,
    exitCode = null,
    signal = null,
    stdout = "",
    stderr = "",
  }) {
    const stderrPreview = stderr.trim().slice(0, 600);
    const stdoutPreview = stdout.trim().slice(0, 300);
    super(
      `codebase CLI failure [${classification}] (exitCode=${exitCode}, signal=${signal}): ${detail}${stderrPreview ? ` | stderr: ${stderrPreview}` : ""}${stdoutPreview ? ` | stdout: ${stdoutPreview}` : ""}`,
    );
    this.name = "CliExecutionError";
    this.classification = classification;
    this.detail = detail;
    this.exitCode = exitCode;
    this.signal = signal;
    this.stdout = stdout;
    this.stderr = stderr;
  }
}

function runCli(
  args,
  {
    env = {},
    timeout = 30000,
    cliScript = cliPath,
    nodeExec = process.execPath,
  } = {},
) {
  return new Promise((resolve, reject) => {
    execFile(
      nodeExec,
      [cliScript, ...args],
      {
        env: {
          ...process.env,
          DEMA_BANNER_INTERACTIVE: "0",
          NODE_ENV: "test",
          ...env,
        },
        timeout,
        maxBuffer: 16 * 1024 * 1024,
      },
      (err, stdout = "", stderr = "") => {
        if (err && typeof err.code === "string") {
          reject(
            new CliExecutionError({
              classification: "spawn_error",
              detail: `${err.code}: ${err.message}`,
              stdout,
              stderr,
            }),
          );
          return;
        }
        if (err && err.killed) {
          reject(
            new CliExecutionError({
              classification: "timeout",
              detail: `process timed out after ${timeout}ms`,
              exitCode: typeof err.code === "number" ? err.code : null,
              signal: err.signal ?? null,
              stdout,
              stderr,
            }),
          );
          return;
        }
        if (err && err.signal) {
          reject(
            new CliExecutionError({
              classification: "signaled",
              detail: `terminated by signal ${err.signal}`,
              exitCode: null,
              signal: err.signal,
              stdout,
              stderr,
            }),
          );
          return;
        }
        const exitCode = err && typeof err.code === "number" ? err.code : 0;
        resolve({ stdout, stderr, exitCode, signal: null });
      },
    );
  });
}

async function runCliJson(args, { expectExit = 0, ...opts } = {}) {
  const res = await runCli(args, opts);
  if (res.exitCode !== expectExit) {
    throw new CliExecutionError({
      classification: "unexpected_exit",
      detail: `expected exitCode ${expectExit}, got ${res.exitCode}`,
      exitCode: res.exitCode,
      signal: res.signal,
      stdout: res.stdout,
      stderr: res.stderr,
    });
  }
  if (res.stdout.trim().length === 0) {
    throw new CliExecutionError({
      classification: "empty_stdout",
      detail: "stdout was empty",
      exitCode: res.exitCode,
      signal: res.signal,
      stdout: res.stdout,
      stderr: res.stderr,
    });
  }
  let envelope;
  try {
    envelope = JSON.parse(res.stdout);
  } catch (parseErr) {
    throw new CliExecutionError({
      classification: "malformed_stdout",
      detail: parseErr.message,
      exitCode: res.exitCode,
      signal: res.signal,
      stdout: res.stdout,
      stderr: res.stderr,
    });
  }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    throw new CliExecutionError({
      classification: "malformed_stdout",
      detail: "JSON output must be an object",
      exitCode: res.exitCode,
      signal: res.signal,
      stdout: res.stdout,
      stderr: res.stderr,
    });
  }
  return { ...res, envelope };
}

async function makeRepo(initial = {}, t = null) {
  const root = await mkdtemp(join(tmpdir(), "codebase-map-cli-"));
  if (t) t.after(() => rm(root, { recursive: true, force: true }));
  for (const [relPath, content] of Object.entries(initial)) {
    const abs = join(root, relPath);
    const dir = abs.slice(0, abs.lastIndexOf("/"));
    if (dir && dir !== root) await mkdir(dir, { recursive: true });
    await writeFile(abs, content);
  }
  return root;
}

// 1. Relative path → non-zero exit + "must be absolute"
test("relative path exits non-zero with 'must be absolute' stderr", async () => {
  const { stderr, exitCode, signal } = await runCli([
    "codebase",
    "map",
    "relative/path",
  ]);
  assert.equal(signal, null);
  assert.notEqual(exitCode, 0);
  assert.match(stderr, /must be absolute/);
});

// 2. Missing subcommand
test("missing 'map' subcommand prints Usage and exits non-zero", async () => {
  const { stderr, exitCode, signal } = await runCli(["codebase"]);
  assert.equal(signal, null);
  assert.notEqual(exitCode, 0);
  assert.match(stderr, /Usage: dema codebase map/);
});

// 3. Missing <abs-path>
test("missing <abs-path> after 'map' exits non-zero", async () => {
  const { stderr, exitCode, signal } = await runCli(["codebase", "map"]);
  assert.equal(signal, null);
  assert.notEqual(exitCode, 0);
  assert.match(stderr, /<abs-path> is required/);
});

// 4. Nonexistent absolute path
test("nonexistent absolute path exits non-zero with 'path_not_found' stderr", async () => {
  const { stderr, exitCode, signal } = await runCli([
    "codebase",
    "map",
    "/tmp/dema-codebase-cli-nonexistent-zzz-12345",
  ]);
  assert.equal(signal, null);
  assert.notEqual(exitCode, 0);
  assert.match(stderr, /path_not_found/);
});

// 5. Valid absolute path emits parseable JSON with correct schema.
test("valid absolute path emits parseable JSON envelope with canonical schema", async (t) => {
  const repo = await makeRepo(
    {
      "a.js": "export const x = 1;\n",
      "README.md": "# t\n",
    },
    t,
  );
  const { envelope: env, exitCode } = await runCliJson(["codebase", "map", repo]);
  assert.equal(exitCode, 0);
  assert.equal(env.schema, "bizra.dema.codebase_architecture_map.v0.1");
  assert.equal(env.partial, false);
  assert.ok(env.totals.file_count >= 2);
  assert.ok(env.boundary.runtime === true);
  assert.ok(env.boundary.network_used === false);
});

// 6. --summary emits human-readable text (not JSON).
test("--summary emits compact human summary instead of JSON", async (t) => {
  const repo = await makeRepo({ "a.js": "" }, t);
  const { stdout, exitCode, signal } = await runCli([
    "codebase",
    "map",
    repo,
    "--summary",
  ]);
  assert.equal(signal, null);
  assert.equal(exitCode, 0);
  assert.match(stdout, /^Codebase map ·/m);
  assert.match(stdout, /Files: 1/);
  // Not JSON
  assert.throws(() => JSON.parse(stdout));
});

// 7. --max-files 1 on multi-file repo → partial=true + exit non-zero (1).
test("--max-files 1 on multi-file repo emits partial=true + exit non-zero", async (t) => {
  const repo = await makeRepo({ "a.js": "", "b.js": "", "c.js": "" }, t);
  const { envelope: env, exitCode } = await runCliJson(
    ["codebase", "map", repo, "--max-files", "1"],
    { expectExit: 1 },
  );
  assert.equal(exitCode, 1);
  assert.equal(env.partial, true);
  assert.equal(env.error_reason, "file_limit_exceeded");
});

// 8. --include-tests includes test files in files[].
test("--include-tests includes *.test.* files in the files[] array", async (t) => {
  const repo = await makeRepo(
    {
      "src/a.js": "",
      "src/a.test.js": "test('x', () => {});\n",
    },
    t,
  );
  const { envelope: wEnv } = await runCliJson(["codebase", "map", repo]);
  assert.ok(!wEnv.files.some((f) => f.path === "src/a.test.js"));
  const { envelope: wtEnv } = await runCliJson([
    "codebase",
    "map",
    repo,
    "--include-tests",
  ]);
  assert.ok(wtEnv.files.some((f) => f.path === "src/a.test.js"));
});

// 9. --hotspots on a 600-LOC fixture emits hotspot record.
test("--hotspots emits hotspots[] for a >500 LOC fixture", async (t) => {
  let big = "";
  for (let i = 0; i < 600; i++) big += `// line ${i}\n`;
  const repo = await makeRepo({ "big.js": big }, t);
  const { envelope: offEnv } = await runCliJson(["codebase", "map", repo]);
  assert.equal(offEnv.hotspots.length, 0);
  const { envelope: onEnv } = await runCliJson([
    "codebase",
    "map",
    repo,
    "--hotspots",
  ]);
  assert.ok(onEnv.hotspots.length >= 1);
  const bigHotspot = onEnv.hotspots.find((h) => h.path === "big.js");
  assert.ok(bigHotspot, "expected hotspot for big.js");
  assert.ok(bigHotspot.reasons.includes("file_exceeds_500_LOC"));
});

// 10. --exclude PAT respects custom directory exclusion.
test("--exclude PAT skips a directory not in the default exclusion set", async (t) => {
  const repo = await makeRepo(
    {
      "src/a.js": "",
      "experiments/draft.js": "",
    },
    t,
  );
  const { envelope: wEnv } = await runCliJson(["codebase", "map", repo]);
  assert.ok(wEnv.files.some((f) => f.path === "experiments/draft.js"));
  const { envelope: eEnv } = await runCliJson([
    "codebase",
    "map",
    repo,
    "--exclude",
    "experiments",
  ]);
  assert.ok(!eEnv.files.some((f) => f.path === "experiments/draft.js"));
});

// 11. Self-scan against the Dema repo root: exits 0 + non-empty files[] + parseable.
test("self-scan against the Dema repo root exits 0 with non-empty files[]", async () => {
  const { envelope: env, exitCode } = await runCliJson([
    "codebase",
    "map",
    repoRoot,
  ]);
  assert.equal(exitCode, 0);
  assert.equal(env.schema, "bizra.dema.codebase_architecture_map.v0.1");
  assert.ok(
    env.totals.file_count > 100,
    `expected >100 files in self-scan; got ${env.totals.file_count}`,
  );
  assert.ok(
    env.packages.some(
      (p) => p.path === "." || p.manifests.some((m) => m === "package.json"),
    ),
  );
  // Domain boundary intact
  assert.equal(env.boundary.network_used, false);
  assert.equal(env.boundary.mutation, false);
  assert.equal(env.boundary.secret_files_skipped, true);
});

// 12. Patch D focused controls: signal, nonzero exit, empty/malformed stdout, timeout, and spawn error.
test("Patch D: runCli and runCliJson preserve signal, exitCode, stdout, and stderr without null-to-zero coercion", async (t) => {
  const work = await makeRepo({}, t);

  // 1. Signaled child (SIGABRT) must reject as 'signaled' with exitCode=null, never coerce null -> 0
  const sigScript = join(work, "sigabrt-cli.mjs");
  await writeFile(
    sigScript,
    'process.stderr.write("v8_fatal_abort_stderr\\n"); process.kill(process.pid, "SIGABRT");\n',
  );
  await assert.rejects(
    () => runCliJson([], { cliScript: sigScript }),
    (err) =>
      err instanceof CliExecutionError &&
      err.classification === "signaled" &&
      err.exitCode === null &&
      err.signal === "SIGABRT" &&
      err.stderr.includes("v8_fatal_abort_stderr") &&
      err.message.includes("v8_fatal_abort_stderr"),
  );

  // 2. Unexpected nonzero exit preserves exitCode and stderr before JSON.parse
  const exit19Script = join(work, "exit19-cli.mjs");
  await writeFile(
    exit19Script,
    'process.stderr.write("cli_nonzero_boom_19\\n"); process.exit(19);\n',
  );
  await assert.rejects(
    () => runCliJson([], { cliScript: exit19Script }),
    (err) =>
      err instanceof CliExecutionError &&
      err.classification === "unexpected_exit" &&
      err.exitCode === 19 &&
      err.signal === null &&
      err.stderr.includes("cli_nonzero_boom_19"),
  );

  // 3. Empty stdout on exit 0
  const emptyScript = join(work, "empty-cli.mjs");
  await writeFile(
    emptyScript,
    'process.stderr.write("silent_empty_warn\\n"); process.exit(0);\n',
  );
  await assert.rejects(
    () => runCliJson([], { cliScript: emptyScript }),
    (err) =>
      err instanceof CliExecutionError &&
      err.classification === "empty_stdout" &&
      err.exitCode === 0 &&
      err.stderr.includes("silent_empty_warn"),
  );

  // 4. Malformed JSON and non-object JSON on exit 0
  const badJsonScript = join(work, "badjson-cli.mjs");
  await writeFile(
    badJsonScript,
    'process.stdout.write("{truncated_json"); process.stderr.write("partial_err\\n"); process.exit(0);\n',
  );
  await assert.rejects(
    () => runCliJson([], { cliScript: badJsonScript }),
    (err) =>
      err instanceof CliExecutionError &&
      err.classification === "malformed_stdout" &&
      err.stdout === "{truncated_json" &&
      err.stderr.includes("partial_err") &&
      err.message.includes("{truncated_json"),
  );

  const arrayJsonScript = join(work, "arrayjson-cli.mjs");
  await writeFile(arrayJsonScript, 'process.stdout.write("[1,2]"); process.exit(0);\n');
  await assert.rejects(
    () => runCliJson([], { cliScript: arrayJsonScript }),
    (err) =>
      err instanceof CliExecutionError &&
      err.classification === "malformed_stdout" &&
      err.detail === "JSON output must be an object",
  );

  // 5. Timeout rejects with 'timeout'
  const hangScript = join(work, "hang-cli.mjs");
  await writeFile(
    hangScript,
    'process.stderr.write("hang_before_timeout\\n"); setInterval(() => {}, 10000);\n',
  );
  await assert.rejects(
    () => runCliJson([], { cliScript: hangScript, timeout: 120 }),
    (err) =>
      err instanceof CliExecutionError &&
      err.classification === "timeout" &&
      err.stderr.includes("hang_before_timeout"),
  );

  // 6. Spawn error (ENOENT) rejects with 'spawn_error'
  await assert.rejects(
    () =>
      runCliJson([], {
        nodeExec: join(work, "nonexistent-node-binary"),
        cliScript: emptyScript,
      }),
    (err) =>
      err instanceof CliExecutionError &&
      err.classification === "spawn_error" &&
      err.detail.includes("ENOENT"),
  );
});
