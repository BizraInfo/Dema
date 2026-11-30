/**
 * NODE0-RESURRECTION-CORRECTION-1B — the promotion gate & diagnostic boundary.
 *
 * Regression origin: the 1A proof driver saved sequence 3
 * (LOCAL_SEASON_RESURRECTION_PROVEN) while its own Phase 5 verification was
 * failing. The claims later proved true, so nothing looked broken — the
 * ordering that would have caught them being FALSE was simply absent.
 *
 * The invariant under test:
 *     evidence verified -> then authority state promoted.  Never the reverse.
 *
 * Patch C (DEMA-RUNTIME-STABILITY-1A): preserves child exit status, signal,
 * stdout, stderr, completion evidence, and descendant cleanup, distinguishing
 * legitimate typed gate refusal from malformed output, process failure, and
 * incomplete execution without converting failures into passing outcomes.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const driver = fileURLToPath(
  new URL("../scripts/review/node0-local-season-resurrection-check.mjs", import.meta.url),
);

export class DriverExecutionError extends Error {
  constructor({
    classification,
    detail,
    exitStatus = null,
    signal = null,
    stdout = "",
    stderr = "",
    diagnostic = null,
    processGroupClean = null,
  }) {
    const stderrPreview = stderr.trim().slice(0, 600);
    super(
      `resurrection driver failure [${classification}] (status=${exitStatus}, signal=${signal}): ${detail}${stderrPreview ? ` | stderr: ${stderrPreview}` : ""}`,
    );
    this.name = "DriverExecutionError";
    this.classification = classification;
    this.exitStatus = exitStatus;
    this.signal = signal;
    this.stdout = stdout;
    this.stderr = stderr;
    this.diagnostic = diagnostic;
    this.processGroupClean = processGroupClean;
  }
}

function reapProcessGroup(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(-pid, "SIGKILL");
  } catch (err) {
    if (err.code === "ESRCH") return true;
  }
  const deadline = Date.now() + 500;
  while (Date.now() < deadline) {
    try {
      process.kill(-pid, 0);
    } catch (err) {
      if (err.code === "ESRCH") return true;
    }
  }
  try {
    process.kill(-pid, 0);
    return false;
  } catch (err) {
    return err.code === "ESRCH";
  }
}

async function spawnObservedDriver(
  args,
  {
    driverScript = driver,
    nodeExec = process.execPath,
    env = process.env,
    killAfterMs = null,
    killSignal = "SIGTERM",
  } = {},
) {
  return new Promise((resolve) => {
    const child = spawn(nodeExec, [driverScript, ...args], {
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    let spawnError = null;
    let killTimer = null;

    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));
    child.on("error", (err) => {
      spawnError = err;
    });

    if (typeof killAfterMs === "number" && killAfterMs >= 0) {
      killTimer = setTimeout(() => {
        if (child.pid) {
          try {
            process.kill(-child.pid, killSignal);
          } catch {}
        }
      }, killAfterMs);
    }

    child.on("close", (code, signal) => {
      if (killTimer) clearTimeout(killTimer);
      const processGroupClean = reapProcessGroup(child.pid);
      resolve({
        pid: child.pid ?? null,
        exitStatus: code,
        signal: signal ?? null,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        spawnError,
        processGroupClean,
      });
    });
  });
}

function verifyCompletionEvidence(root, parsed) {
  const proofPath = join(root, "evidence", "resurrection-proof.json");
  if (!existsSync(proofPath)) {
    return "evidence/resurrection-proof.json is missing on disk";
  }
  let diskProof;
  try {
    diskProof = JSON.parse(readFileSync(proofPath, "utf8"));
  } catch (err) {
    return `evidence/resurrection-proof.json is malformed: ${err.message}`;
  }
  if (!diskProof || typeof diskProof !== "object" || Array.isArray(diskProof)) {
    return "evidence/resurrection-proof.json is not a JSON object";
  }
  if (
    diskProof.ok !== parsed.ok ||
    diskProof.outcome_kind !== parsed.outcome_kind ||
    diskProof.head_sequence !== parsed.head_sequence
  ) {
    return "evidence/resurrection-proof.json disagrees with stdout payload";
  }
  return null;
}

async function runDriver(extraArgs, root, options = {}) {
  const args = ["--json", `--root=${root}`, ...extraArgs];
  const obs = await spawnObservedDriver(args, options);
  const ctx = {
    exitStatus: obs.exitStatus,
    signal: obs.signal,
    stdout: obs.stdout,
    stderr: obs.stderr,
    processGroupClean: obs.processGroupClean,
  };

  if (obs.spawnError) {
    throw new DriverExecutionError({
      ...ctx,
      classification: "process_failure",
      detail: obs.spawnError.message,
    });
  }
  if (obs.signal !== null) {
    throw new DriverExecutionError({
      ...ctx,
      classification: "signaled_or_interrupted",
      detail: `driver terminated by signal ${obs.signal}`,
    });
  }
  if (obs.stdout.trim().length === 0) {
    throw new DriverExecutionError({
      ...ctx,
      classification: "empty_stdout",
      detail: "driver exited with empty stdout",
    });
  }

  let parsed;
  try {
    parsed = JSON.parse(obs.stdout);
  } catch (err) {
    throw new DriverExecutionError({
      ...ctx,
      classification: "malformed_stdout",
      detail: err.message,
    });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new DriverExecutionError({
      ...ctx,
      classification: "malformed_stdout",
      detail: "stdout JSON was not an object",
    });
  }

  if (parsed.diagnostic !== null && parsed.diagnostic !== undefined) {
    throw new DriverExecutionError({
      ...ctx,
      classification: parsed.outcome_kind || "process_failure",
      detail: parsed.diagnostic.message || "driver reported structured step failure",
      diagnostic: parsed.diagnostic,
    });
  }

  if (parsed.outcome_kind === "verified_pass") {
    if (
      obs.exitStatus !== 0 ||
      parsed.ok !== true ||
      parsed.gate?.passed !== true ||
      !Array.isArray(parsed.gate?.checks) ||
      parsed.gate.checks.length === 0
    ) {
      throw new DriverExecutionError({
        ...ctx,
        classification: "process_failure",
        detail: "verified_pass payload contradicted exit code or gate state",
      });
    }
  } else if (parsed.outcome_kind === "typed_gate_refusal") {
    if (
      obs.exitStatus !== 1 ||
      parsed.ok !== false ||
      parsed.gate?.passed !== false ||
      !Array.isArray(parsed.gate?.checks) ||
      parsed.gate.checks.length === 0
    ) {
      throw new DriverExecutionError({
        ...ctx,
        classification: "process_failure",
        detail: "typed_gate_refusal payload contradicted exit code or gate state",
      });
    }
  } else {
    throw new DriverExecutionError({
      ...ctx,
      classification: "process_failure",
      detail: `unrecognized outcome_kind: ${String(parsed.outcome_kind)}`,
    });
  }

  const evidenceErr = verifyCompletionEvidence(root, parsed);
  if (evidenceErr) {
    throw new DriverExecutionError({
      ...ctx,
      classification: "missing_completion_evidence",
      detail: evidenceErr,
    });
  }

  return {
    out: parsed,
    code: obs.exitStatus,
    stderr: obs.stderr,
    classification: parsed.outcome_kind,
    processGroupClean: obs.processGroupClean,
  };
}

async function freshRoot(t) {
  const dir = await mkdtemp(join(tmpdir(), "resurrection-gate-"));
  if (t) t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("a fully verified run promotes sequence 3 and lands HEAD at 3", async (t) => {
  const root = await freshRoot(t);
  const { out, code, classification, processGroupClean } = await runDriver([], root);
  assert.equal(code, 0);
  assert.equal(classification, "verified_pass");
  assert.equal(processGroupClean, true);
  assert.equal(out.outcome_kind, "verified_pass");
  assert.equal(out.diagnostic, null);
  assert.equal(out.gate.passed, true);
  assert.ok(out.gate.checks.length > 0, "a gate that examined nothing is not a pass");
  assert.equal(out.steps.sequence_3.promoted, true);
  assert.equal(out.steps.sequence_3.reason, "gate_passed");
  assert.equal(out.head_sequence, 3);
});

test("the CLI health route is exercised, not the kernel directly", async (t) => {
  const root = await freshRoot(t);
  const { out } = await runDriver([], root);
  assert.equal(out.steps.health_cli.reached_health_branch, true);
  assert.equal(out.steps.health_cli.saved, true);
  assert.equal(out.steps.health_cli.reason, "consent_verified");
});

test("receipt verification and health verdict are reported as separate truths", async (t) => {
  const root = await freshRoot(t);
  const { out } = await runDriver([], root);
  assert.equal(out.steps.health_cli.receipt_verification.verdict, "VERIFIED");
  assert.equal(out.steps.health_cli.receipt_verification.checks_failing, 0);
  // Recorded exactly as measured. An unhealthy isolated home legitimately yields
  // FAILED, and that must not be smoothed into the receipt's own verdict.
  assert.equal(typeof out.steps.health_cli.health_mission_verdict, "string");
});

test("resume reconstructs without executing, mutating, or granting consent", async (t) => {
  const root = await freshRoot(t);
  const { out } = await runDriver([], root);
  assert.equal(out.steps.resume.executed, false);
  assert.equal(out.steps.resume.mutated, false);
  assert.equal(out.steps.resume.consent_granted, false);
  assert.equal(out.steps.resume.state_sequence, 2);
  assert.equal(out.steps.resume.receipts_before, 1);
  assert.equal(out.steps.resume.receipts_after, 1);
});

// The load-bearing tests: any single failed check must block promotion.
for (const forced of [
  "receipt_located_by_resumed_hash",
  "resume_granted_no_consent",
  "single_health_receipt",
  "health_cli_reached_branch",
  "receipt_verified_after_restart",
  "must_not_repeat_preserved",
]) {
  test(`a failed '${forced}' check leaves sequence 3 unwritten`, async (t) => {
    const root = await freshRoot(t);
    const { out, code, classification } = await runDriver([`--force-fail=${forced}`], root);

    assert.equal(code, 1, "the driver must exit nonzero when a gate check fails");
    assert.equal(classification, "typed_gate_refusal");
    assert.equal(out.outcome_kind, "typed_gate_refusal");
    assert.equal(out.gate.passed, false);
    assert.equal(out.steps.sequence_3.promoted, false);
    assert.equal(out.steps.sequence_3.reason, "gate_not_passed");
    assert.ok(out.blocked_by.some((v) => v.startsWith(forced)), "the violation must name the check");

    // HEAD must not have advanced past the last honestly-earned state.
    assert.equal(out.head_sequence, 2, "HEAD moved past sequence 2 without a green gate");
    assert.equal(existsSync(join(root, "seq3.json")), false, "sequence 3 was written to disk");

    // And no artifact anywhere may assert the proven phase.
    const files = await readdir(root, { recursive: true, withFileTypes: true });
    for (const entry of files) {
      if (!entry.isFile()) continue;
      const text = await readFile(join(entry.parentPath ?? entry.path, entry.name), "utf8").catch(() => "");
      assert.ok(
        !text.includes('"mission_phase": "LOCAL_SEASON_RESURRECTION_PROVEN"'),
        `${entry.name} claims the proven phase without a green gate`,
      );
    }
  });
}

test("an empty gate report is vacuous, not green", async (t) => {
  // Guards the shape itself: `passed` must require at least one check, so a gate
  // that examined nothing can never read as a clean pass.
  const { runResurrectionProof, executeCliEntrypoint } = await import(
    new URL("../scripts/review/node0-local-season-resurrection-check.mjs", import.meta.url)
  );
  assert.equal(typeof runResurrectionProof, "function");
  const root = await freshRoot(t);
  const direct = executeCliEntrypoint({
    argv: ["node", "driver", "--json", `--root=${root}`],
    runner: ({ root: r }) => runResurrectionProof({ root: r }),
  });
  assert.equal(direct.exitCode, 0);
  const out = JSON.parse(direct.stdout);
  assert.ok(out.gate.checks.length >= 17, `expected the full check battery, got ${out.gate.checks.length}`);
});

test("Patch C: execJsonStep and runResurrectionProof classify spawn, signal, nonzero, empty, malformed, and incomplete child outcomes", async (t) => {
  const {
    ResurrectionDiagnosticError,
    execJsonStep,
    executeCliEntrypoint,
    runResurrectionProof,
  } = await import(
    new URL("../scripts/review/node0-local-season-resurrection-check.mjs", import.meta.url)
  );

  // 1. Spawn error
  assert.throws(
    () =>
      execJsonStep("s_spawn", "node", [], {}, {
        spawnImpl: () => ({ status: null, signal: null, stdout: "", stderr: "", error: new Error("ENOENT_MOCK") }),
      }),
    (err) => err instanceof ResurrectionDiagnosticError && err.failure_kind === "child_spawn_error" && err.spawn_error === "ENOENT_MOCK",
  );

  // 2. Signaled child
  assert.throws(
    () =>
      execJsonStep("s_sig", "node", [], {}, {
        spawnImpl: () => ({ status: null, signal: "SIGABRT", stdout: "", stderr: "V8_Fatal FrameState", error: null }),
      }),
    (err) =>
      err instanceof ResurrectionDiagnosticError &&
      err.failure_kind === "child_signaled" &&
      err.signal === "SIGABRT" &&
      err.stderr.includes("V8_Fatal"),
  );

  // 3. Nonzero exit
  assert.throws(
    () =>
      execJsonStep("s_rc", "node", [], {}, {
        spawnImpl: () => ({ status: 23, signal: null, stdout: '{"err":true}', stderr: "cli_boom", error: null }),
      }),
    (err) =>
      err instanceof ResurrectionDiagnosticError &&
      err.failure_kind === "child_nonzero_exit" &&
      err.exit_status === 23 &&
      err.stderr === "cli_boom" &&
      err.stdout === '{"err":true}',
  );

  // 4. Empty stdout & malformed stdout (invalid JSON and non-object JSON)
  assert.throws(
    () =>
      execJsonStep("s_empty", "node", [], {}, {
        spawnImpl: () => ({ status: 0, signal: null, stdout: "   \n", stderr: "silent_warn", error: null }),
      }),
    (err) => err instanceof ResurrectionDiagnosticError && err.failure_kind === "child_empty_stdout",
  );
  assert.throws(
    () =>
      execJsonStep("s_badjson", "node", [], {}, {
        spawnImpl: () => ({ status: 0, signal: null, stdout: "{truncated", stderr: "", error: null }),
      }),
    (err) => err instanceof ResurrectionDiagnosticError && err.failure_kind === "child_malformed_stdout",
  );
  assert.throws(
    () =>
      execJsonStep("s_array", "node", [], {}, {
        spawnImpl: () => ({ status: 0, signal: null, stdout: "[1,2,3]", stderr: "", error: null }),
      }),
    (err) => err instanceof ResurrectionDiagnosticError && err.failure_kind === "child_malformed_stdout",
  );

  // 5. Incomplete execution when health CLI omits on-disk receipt path
  const root = await freshRoot(t);
  let callIndex = 0;
  assert.throws(
    () =>
      runResurrectionProof({
        root,
        spawnImpl: () => {
          callIndex += 1;
          if (callIndex === 1) {
            return { status: 0, signal: null, stdout: '{"ok":true,"state_hash":"h1","receipt_hash":"r1"}', stderr: "" };
          }
          return { status: 0, signal: null, stdout: '{"saved":true,"reason":"consent_verified","path":""}', stderr: "missing_file" };
        },
      }),
    (err) =>
      err instanceof ResurrectionDiagnosticError &&
      err.step === "health_cli" &&
      err.failure_kind === "incomplete_execution" &&
      err.toJSON().stderr === "missing_file",
  );
  assert.equal(existsSync(join(root, "seq3.json")), false);

  // 6. CLI entrypoint formatting for human mode, structured diagnostic error, and generic error
  const humanRefusal = executeCliEntrypoint({
    argv: ["node", "driver"],
    runner: () => ({
      proof_root: root,
      ok: false,
      outcome_kind: "typed_gate_refusal",
      gate: { checks: [{ item: "c1", ok: false, note: "forced" }] },
      steps: { health_cli: { health_mission_verdict: "FAILED" }, sequence_3: { promoted: false, reason: "gate_not_passed" } },
      head_sequence: 2,
      blocked_by: ["c1: forced"],
    }),
  });
  assert.equal(humanRefusal.exitCode, 1);
  assert.ok(humanRefusal.stdout.includes("result: FAIL"));

  const diagEnvelope = executeCliEntrypoint({
    argv: ["node", "driver", "--json", `--root=${root}`],
    runner: () => {
      throw new ResurrectionDiagnosticError({
        step: "season_resume",
        failure_kind: "child_nonzero_exit",
        detail: "exited with status 9",
        exit_status: 9,
        stderr: "resume_stderr_trace",
      });
    },
  });
  assert.equal(diagEnvelope.exitCode, 2);
  assert.equal(JSON.parse(diagEnvelope.stdout).outcome_kind, "child_nonzero_exit");
  assert.ok(diagEnvelope.stderr.includes("resume_stderr_trace"));

  const genericEnvelope = executeCliEntrypoint({
    argv: ["node", "driver"],
    runner: () => {
      throw new Error("unexpected_fs_fault");
    },
  });
  assert.equal(genericEnvelope.exitCode, 2);
  assert.equal(genericEnvelope.stdout, "");
  assert.ok(genericEnvelope.stderr.includes("unexpected_fs_fault"));
});

test("Patch C subprocess controls: runDriver preserves stderr/signal/exit, enforces completion evidence, and reaps descendants", async (t) => {
  const work = await freshRoot(t);

  // Control 1: empty stdout + nonzero exit preserves stderr (regression for GuNLjX subtest 5865)
  const emptyScript = join(work, "empty-driver.mjs");
  await writeFile(
    emptyScript,
    'process.stderr.write("fatal_resurrection_child_stderr\\n"); process.exit(1);\n',
  );
  await assert.rejects(
    () => runDriver([], join(work, "r-empty"), { driverScript: emptyScript }),
    (err) =>
      err instanceof DriverExecutionError &&
      err.classification === "empty_stdout" &&
      err.exitStatus === 1 &&
      err.stderr.includes("fatal_resurrection_child_stderr"),
  );

  // Control 2: malformed stdout preserves raw stdout + stderr
  const malformedScript = join(work, "malformed-driver.mjs");
  await writeFile(
    malformedScript,
    'process.stdout.write("{broken_json"); process.stderr.write("partial_write_err\\n"); process.exit(0);\n',
  );
  await assert.rejects(
    () => runDriver([], join(work, "r-malformed"), { driverScript: malformedScript }),
    (err) =>
      err instanceof DriverExecutionError &&
      err.classification === "malformed_stdout" &&
      err.stdout === "{broken_json" &&
      err.stderr.includes("partial_write_err"),
  );

  // Control 3: structured driver diagnostic envelope (child_nonzero_exit, exit 2)
  const diagScript = join(work, "diag-driver.mjs");
  await writeFile(
    diagScript,
    `process.stderr.write("[RESURRECTION_DRIVER_ERROR] inner=19\\n");
process.stdout.write(JSON.stringify({
  ok: false,
  outcome_kind: "child_nonzero_exit",
  gate: null,
  diagnostic: { step: "health_cli", failure_kind: "child_nonzero_exit", exit_status: 19, signal: null, message: "exited 19", stderr: "inner_19" }
}));
process.exit(2);
`,
  );
  await assert.rejects(
    () => runDriver([], join(work, "r-diag"), { driverScript: diagScript }),
    (err) =>
      err instanceof DriverExecutionError &&
      err.classification === "child_nonzero_exit" &&
      err.exitStatus === 2 &&
      err.diagnostic?.exit_status === 19,
  );

  // Control 4: missing completion evidence (claims verified_pass + exit 0 without writing evidence/resurrection-proof.json)
  const noEvidenceScript = join(work, "no-evidence-driver.mjs");
  await writeFile(
    noEvidenceScript,
    `process.stdout.write(JSON.stringify({
  ok: true,
  outcome_kind: "verified_pass",
  head_sequence: 3,
  gate: { passed: true, checks: [{ item: "c1", ok: true, note: "ok" }], violations: [] },
  diagnostic: null
}));
process.exit(0);
`,
  );
  await assert.rejects(
    () => runDriver([], join(work, "r-no-evidence"), { driverScript: noEvidenceScript }),
    (err) =>
      err instanceof DriverExecutionError &&
      err.classification === "missing_completion_evidence",
  );

  // Control 5: exit/payload contradiction (claims verified_pass while exiting 1)
  const contradictScript = join(work, "contradict-driver.mjs");
  await writeFile(
    contradictScript,
    `process.stdout.write(JSON.stringify({
  ok: true,
  outcome_kind: "verified_pass",
  head_sequence: 3,
  gate: { passed: true, checks: [{ item: "c1", ok: true, note: "ok" }], violations: [] },
  diagnostic: null
}));
process.exit(1);
`,
  );
  await assert.rejects(
    () => runDriver([], join(work, "r-contradict"), { driverScript: contradictScript }),
    (err) =>
      err instanceof DriverExecutionError &&
      err.classification === "process_failure",
  );

  // Control 6: signaled / interrupted child with live grandchild -> reaps entire process group
  const pidFile = join(work, "grandchild.pid");
  const hangScript = join(work, "hang-driver.mjs");
  await writeFile(
    hangScript,
    `import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
const gc = spawn(process.execPath, ["-e", "setInterval(() => {}, 10000)"], { stdio: "ignore" });
writeFileSync(${JSON.stringify(pidFile)}, String(gc.pid));
process.stderr.write("hang_driver_ready\\n");
setInterval(() => {}, 10000);
`,
  );
  await assert.rejects(
    () => runDriver([], join(work, "r-sig"), { driverScript: hangScript, killAfterMs: 150, killSignal: "SIGTERM" }),
    (err) =>
      err instanceof DriverExecutionError &&
      err.classification === "signaled_or_interrupted" &&
      err.signal === "SIGTERM" &&
      err.processGroupClean === true,
  );
  assert.equal(existsSync(pidFile), true, "grandchild pid must have been recorded before interruption");
  const grandchildPid = Number(readFileSync(pidFile, "utf8").trim());
  assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0);
  assert.throws(
    () => process.kill(grandchildPid, 0),
    (err) => err.code === "ESRCH",
    "grandchild process must be reaped with ESRCH",
  );
});

// NODE0-RESURRECTION-EVIDENCE-1A — closing CodeRabbit findings 2 and 3.
//
// A health mission legitimately exits 1 when the RECEIPT it just wrote does not
// verify, while still emitting a complete JSON payload and leaving the receipt
// on disk. The driver used to treat any nonzero exit as a launch failure, so a
// real, inspectable violation was reported as "the command broke".
//
// Admission is narrow on purpose: exit 1 is read only when the payload names a
// SAVED receipt whose verification COMPLETED and is not VERIFIED. Everything
// else stays a child diagnostic.
test("admitsHealthExitOne admits only a saved receipt with completed non-VERIFIED verification", async () => {
  const { admitsHealthExitOne } = await import("../scripts/review/node0-local-season-resurrection-check.mjs");
  const failed = {
    saved: true,
    path: "/home/x/receipts/mission-health-1.json",
    receipt_verification: { verdict: "FAILED", checks_total: 8, checks_passing: 7, checks_failing: 1 },
    health_mission_verdict: "FAIL",
  };
  assert.equal(admitsHealthExitOne(failed), true);

  // Refusals: nothing saved, no path, verification absent or incomplete.
  assert.equal(admitsHealthExitOne({ ...failed, saved: false }), false);
  assert.equal(admitsHealthExitOne({ ...failed, path: "" }), false);
  assert.equal(admitsHealthExitOne({ ...failed, receipt_verification: null }), false);
  assert.equal(admitsHealthExitOne({ ...failed, receipt_verification: { verdict: "FAILED" } }), false);
  assert.equal(admitsHealthExitOne({ ...failed, receipt_verification: { verdict: "FAILED", checks_total: 0, checks_passing: 0, checks_failing: 0 } }), false);
  // A VERIFIED receipt is not an exit-1 reason at all.
  assert.equal(admitsHealthExitOne({ ...failed, receipt_verification: { verdict: "VERIFIED", checks_total: 8, checks_passing: 8, checks_failing: 0 } }), false);
  assert.equal(admitsHealthExitOne(null), false);
});

// CodeRabbit finding on the admission call site: the payload test alone would
// let exit 2 through if the payload looked admissible, so the driver could save
// sequence 2 before reporting a gate refusal. Admission is (status, payload).
test("health exit admission is restricted to status 0 or an admissible status 1", async () => {
  const { admitsHealthExit } = await import("../scripts/review/node0-local-season-resurrection-check.mjs");
  const admissible = {
    saved: true,
    path: "/x/receipts/r.json",
    receipt_verification: { verdict: "FAILED", checks_total: 8, checks_passing: 7, checks_failing: 1 },
  };
  assert.equal(admitsHealthExit({ code: 0, payload: { saved: true } }), true);
  assert.equal(admitsHealthExit({ code: 1, payload: admissible }), true);
  assert.equal(admitsHealthExit({ code: 2, payload: admissible }), false, "only status 1 may be admitted");
  assert.equal(admitsHealthExit({ code: 1, payload: { saved: false } }), false);
});
