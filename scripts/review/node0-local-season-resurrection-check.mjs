#!/usr/bin/env node
// NODE0-RESURRECTION-CORRECTION-1B — gated local season resurrection driver.
//
// Drives the whole proof through the REAL CLI: save sequence 1 with pending
// consent, run `dema mission run health`, verify, save sequence 2, kill the
// process, resume from a scrubbed child, verify the preserved receipt, and only
// then save sequence 3.
//
// THE HARD LAW THIS FILE EXISTS TO ENFORCE
// ----------------------------------------
// The 1A proof promoted sequence 3 (LOCAL_SEASON_RESURRECTION_PROVEN) while its
// own Phase 5 verification was failing. The claims later turned out true, but the
// ordering that would have caught them being false was absent. So here the
// promotion is not a step that follows the gate — it is a step the gate OWNS:
// `promoteIfProven` takes the gate report and refuses to write when any check
// failed. There is no code path that writes sequence 3 without a green report.
//
//   evidence verified -> then authority state promoted.   Never the reverse.
//
// --force-fail=<check> flips one named check to failing, so the negative test can
// prove sequence 3 is absent on failure rather than assuming it.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const FORCE_FAIL = (process.argv.find((a) => a.startsWith("--force-fail=")) ?? "").split("=")[1] ?? "";
const KEEP = process.argv.includes("--keep");

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CLI = join(REPO, "apps/cli/src/index.js");
const CONSENT = "RUN NODE0 HEALTH SNAPSHOT";
const SEASON = "node0-local-season-resurrection-1b";
const BOUNDED_TEXT_LIMIT = 4096;

export class ResurrectionDiagnosticError extends Error {
  constructor({
    step,
    failure_kind,
    detail,
    exit_status = null,
    signal = null,
    stdout = "",
    stderr = "",
    spawn_error = null,
  }) {
    super(`${step} (${failure_kind}): ${detail}`);
    this.name = "ResurrectionDiagnosticError";
    this.step = step;
    this.failure_kind = failure_kind;
    this.exit_status = exit_status;
    this.signal = signal;
    this.stdout = stdout.slice(0, BOUNDED_TEXT_LIMIT);
    this.stderr = stderr.slice(0, BOUNDED_TEXT_LIMIT);
    this.stdout_bytes = Buffer.byteLength(stdout, "utf8");
    this.stderr_bytes = Buffer.byteLength(stderr, "utf8");
    this.spawn_error = spawn_error;
  }

  toJSON() {
    return {
      step: this.step,
      failure_kind: this.failure_kind,
      message: this.message,
      exit_status: this.exit_status,
      signal: this.signal,
      stdout: this.stdout,
      stderr: this.stderr,
      stdout_bytes: this.stdout_bytes,
      stderr_bytes: this.stderr_bytes,
      spawn_error: this.spawn_error,
    };
  }
}

/**
 * One check per thing examined, so a green report says WHAT it verified.
 * `passed` requires at least one check: a report that examined nothing is
 * vacuous, not green — an empty result from a broken step must never read as
 * a clean pass.
 */
class GateReport {
  constructor(forceFail = FORCE_FAIL) {
    this.checks = [];
    this.forceFail = forceFail;
  }
  check(item, ok, note = "") {
    this.checks.push({ item, ok: ok && this.forceFail !== item, note });
    return this;
  }
  get violations() {
    return this.checks.filter((c) => !c.ok).map((c) => `${c.item}: ${c.note || "failed"}`);
  }
  get passed() {
    return this.checks.length > 0 && this.violations.length === 0;
  }
}

/**
 * CodeRabbit finding 2 — a health mission exits 1 when the receipt it wrote does
 * not verify, while still emitting a complete payload and leaving the receipt on
 * disk. That is an inspectable violation, not a launch failure. Admission is
 * narrow: the payload must name a SAVED receipt whose verification COMPLETED
 * (a positive checks_total) and did not verify. Everything else stays a child
 * diagnostic, so a crash and a failed verification never share an exit path.
 */
/**
 * Admission is a property of the (status, payload) PAIR, not of the payload
 * alone: exit 2 with an admissible-looking body must still be a child failure,
 * otherwise the driver can save sequence 2 before reporting a gate refusal.
 */
export function admitsHealthExit({ code, payload } = {}) {
  if (code === 0) return true;
  if (code !== 1) return false;
  return admitsHealthExitOne(payload);
}

export function admitsHealthExitOne(payload) {
  if (!payload || typeof payload !== "object") return false;
  if (payload.saved !== true) return false;
  if (typeof payload.path !== "string" || payload.path.length === 0) return false;
  const v = payload.receipt_verification;
  if (!v || typeof v !== "object") return false;
  if (!Number.isInteger(v.checks_total) || v.checks_total <= 0) return false;
  return v.verdict !== "VERIFIED";
}

export function execJsonStep(
  step,
  exe,
  args,
  env,
  { allowFail = false, spawnImpl = spawnSync } = {},
) {
  const result = spawnImpl(exe, args, {
    env,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  const base = {
    step,
    exit_status: result.status ?? null,
    signal: result.signal ?? null,
    stdout,
    stderr,
    spawn_error: result.error ? String(result.error.message) : null,
  };
  if (result.error) {
    throw new ResurrectionDiagnosticError({
      ...base,
      failure_kind: "child_spawn_error",
      detail: base.spawn_error,
    });
  }
  if (result.signal) {
    throw new ResurrectionDiagnosticError({
      ...base,
      failure_kind: "child_signaled",
      detail: `terminated by signal ${result.signal}`,
    });
  }
  if (!allowFail && result.status !== 0) {
    throw new ResurrectionDiagnosticError({
      ...base,
      failure_kind: "child_nonzero_exit",
      detail: `exited with status ${result.status}`,
    });
  }
  if (stdout.trim().length === 0) {
    throw new ResurrectionDiagnosticError({
      ...base,
      failure_kind: "child_empty_stdout",
      detail: "stdout was empty",
    });
  }
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new ResurrectionDiagnosticError({
      ...base,
      failure_kind: "child_malformed_stdout",
      detail: err.message,
    });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ResurrectionDiagnosticError({
      ...base,
      failure_kind: "child_malformed_stdout",
      detail: "JSON output must be an object",
    });
  }
  return {
    parsed,
    pid: result.pid ?? null,
    code: result.status,
    signal: null,
    stdout,
    stderr,
  };
}

const sha256File = (p) => "sha256:" + createHash("sha256").update(readFileSync(p)).digest("hex");
const healthReceipts = (home) => {
  const dir = join(home, "receipts");
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith("mission-health-")) : [];
};

export function runResurrectionProof({
  root,
  forceFail = FORCE_FAIL,
  nodeExec = process.execPath,
  cliScript = CLI,
  spawnImpl = spawnSync,
} = {}) {
  const proofRoot = root ?? mkdtempSync(join(tmpdir(), "sssf-resurrection-"));
  const home = join(proofRoot, "dema-home");
  const evidence = join(proofRoot, "evidence");
  for (const d of [home, evidence]) execFileSync("mkdir", ["-p", d]);

  const cliJson = (step, args, targetHome, opts = {}) =>
    execJsonStep(
      step,
      nodeExec,
      [cliScript, ...args],
      { ...process.env, DEMA_HOME: targetHome },
      { ...opts, spawnImpl },
    );

  const saveState = (step, targetHome, state, path) => {
    writeFileSync(path, JSON.stringify(state, null, 2));
    return cliJson(step, ["season", "save", "--from", path, "--dema-home", targetHome, "--json"], targetHome).parsed;
  };

  const headSequence = (targetHome) =>
    cliJson(
      "head_sequence",
      ["season", "status", "--season", SEASON, "--dema-home", targetHome, "--json"],
      targetHome,
      { allowFail: true },
    ).parsed.state_sequence ?? null;

  /**
   * The ONLY writer of sequence 3. Takes the gate report, not a boolean, so the
   * caller cannot promote by passing `true`. Refuses on any failed check and on
   * an empty report.
   */
  const promoteIfProven = (targetHome, state, path, report) => {
    if (!report.passed) {
      return { promoted: false, reason: "gate_not_passed", violations: report.violations };
    }
    const saved = saveState("sequence_3_save", targetHome, state, path);
    return { promoted: saved.ok === true, reason: saved.ok ? "gate_passed" : saved.reason, saved };
  };

  const out = { proof_root: proofRoot, dema_home: home, steps: {}, forced_fail: forceFail || null };
  const repoCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
  const repoTree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { cwd: REPO, encoding: "utf8" }).trim();

  const mustNotRepeat = ["reopen C4D", "begin Node1", "begin federation", "activate signer systems"];
  const base = {
    season_id: SEASON,
    mission_id: "NODE0-RESURRECTION-CORRECTION-1B",
    mission_contract_hash: null,
    completed_steps: ["clean runtime checkout established"],
    must_not_repeat: mustNotRepeat,
    last_receipt_hash: null,
    repository_commit: repoCommit,
    repository_tree: repoTree,
  };

  // ── sequence 1: consent PENDING, never granted ─────────────────────────────
  const seq1 = saveState("sequence_1_save", home, {
    ...base,
    mission_phase: "READY_FOR_LOCAL_HEALTH_MISSION",
    next_safe_action: "RUN_LOCAL_HEALTH_SNAPSHOT",
    pending_consent: [{ phrase: CONSENT, scope: "write one health receipt under the isolated DEMA_HOME" }],
    saved_at: "2026-08-05T03:00:00Z",
  }, join(proofRoot, "seq1.json"));
  out.steps.sequence_1 = { ok: seq1.ok, state_hash: seq1.state_hash, receipt_hash: seq1.receipt_hash };

  // ── the REAL CLI health command ────────────────────────────────────────────
  const healthStep = cliJson(
    "health_cli",
    ["mission", "run", "health", "--consent", CONSENT, "--json"],
    home,
    { allowFail: true },
  );
  const run = healthStep.parsed;
  // Exit 0 is the happy path. Exit 1 is admitted ONLY as "saved receipt whose
  // verification completed and failed" — the gate then records the violation.
  // Any other nonzero exit is still the child's failure, unchanged.
  if (!admitsHealthExit({ code: healthStep.code, payload: run })) {
    throw new ResurrectionDiagnosticError({
      step: "health_cli",
      failure_kind: "child_nonzero_exit",
      detail: `exited with status ${healthStep.code} without an admissible saved-receipt payload`,
      exit_status: healthStep.code,
      signal: healthStep.signal,
      stdout: healthStep.stdout,
      stderr: healthStep.stderr,
    });
  }
  const receiptPath = run.path;
  // Finding 3: the receipt read and hash belong INSIDE the health step's
  // diagnostic boundary, so an unreadable or vanished receipt reports the
  // child's status and output instead of surfacing as step "driver".
  let receiptHash;
  const insideHealthBoundary = (failure_kind, error) =>
    new ResurrectionDiagnosticError({
      step: "health_cli",
      failure_kind,
      detail: String(error?.message ?? error),
      exit_status: healthStep.code,
      signal: healthStep.signal,
      stdout: healthStep.stdout,
      stderr: healthStep.stderr,
    });
  if (typeof receiptPath !== "string" || receiptPath.length === 0 || !existsSync(receiptPath)) {
    throw insideHealthBoundary(
      "incomplete_execution",
      new Error("health CLI did not materialize receipt file on disk"),
    );
  }
  try {
    receiptHash = sha256File(receiptPath);
  } catch (error) {
    // Readable path, unreadable bytes: still the health child's boundary.
    throw insideHealthBoundary("receipt_read_failed", error);
  }
  out.steps.health_cli = {
    saved: run.saved,
    reason: run.reason,
    path: receiptPath,
    file_sha256: receiptHash,
    receipt_verification: run.receipt_verification,
    health_mission_verdict: run.health_mission_verdict,
    reached_health_branch: !String(run.reason_code ?? "").includes("file_not_found"),
  };

  // ── sequence 2 ─────────────────────────────────────────────────────────────
  const seq2 = saveState("sequence_2_save", home, {
    ...base,
    mission_phase: "LOCAL_HEALTH_RECEIPT_SAVED_AWAITING_PROCESS_RESTART",
    completed_steps: [...base.completed_steps, "health mission executed through the CLI under exact consent"],
    next_safe_action: "RESUME_AND_VERIFY_LOCAL_HEALTH_MISSION",
    pending_consent: [],
    last_receipt_hash: receiptHash,
    saved_at: "2026-08-05T03:01:00Z",
  }, join(proofRoot, "seq2.json"));
  out.steps.sequence_2 = { ok: seq2.ok, state_hash: seq2.state_hash, receipt_hash: seq2.receipt_hash };

  // ── PROCESS DEATH: resume runs in a scrubbed child, inheriting nothing ──────
  const before = healthReceipts(home).length;
  const resumeStep = execJsonStep(
    "season_resume",
    "/usr/bin/env",
    [
      "-i",
      `PATH=${process.env.PATH ?? ""}`,
      `HOME=${proofRoot}`,
      `DEMA_HOME=${home}`,
      nodeExec,
      cliScript,
      "season",
      "resume",
      "--season",
      SEASON,
      "--repo-commit",
      repoCommit,
      "--repo-tree",
      repoTree,
      "--dema-home",
      home,
      "--json",
    ],
    {},
    { spawnImpl },
  );
  const resumed = resumeStep.parsed;
  const after = healthReceipts(home).length;
  const cont = resumed.continuation ?? {};
  out.steps.resume = {
    child_pid_reaped: resumeStep.pid,
    exit_code: resumeStep.code,
    executed: resumed.executed,
    mutated: resumed.mutated,
    consent_granted: resumed.consent_granted,
    state_sequence: cont.state_sequence,
    receipts_before: before,
    receipts_after: after,
  };

  // ── THE GATE. Everything below is verified BEFORE anything is promoted. ─────
  const report = new GateReport(forceFail);
  report.check("health_cli_reached_branch", out.steps.health_cli.reached_health_branch === true,
    "`run health` must not fall through to the generic file branch");
  report.check("health_receipt_saved", run.saved === true && run.reason === "consent_verified", run.reason);
  report.check(
    "health_receipt_integrity",
    run.receipt_verification?.verdict === "VERIFIED",
    run.receipt_verification?.verdict ?? "not_reported",
  );
  report.check("receipt_verified", run.receipt_verification?.verdict === "VERIFIED",
    `${run.receipt_verification?.checks_passing}/${run.receipt_verification?.checks_total} checks`);
  report.check("health_verdict_reported", typeof run.health_mission_verdict === "string",
    `measured as ${run.health_mission_verdict}`);
  report.check("resume_exact_mission", cont.mission_id === base.mission_id, cont.mission_id);
  report.check("resume_exact_sequence", cont.state_sequence === 2, `sequence ${cont.state_sequence}`);
  report.check("resume_exact_commit", cont.repository_commit === repoCommit, "repository commit bound");
  report.check("resume_exact_tree", cont.repository_tree === repoTree, "repository tree bound");
  report.check("resume_receipt_hash", cont.last_receipt_hash === receiptHash, "last_receipt_hash matches the file");
  report.check("must_not_repeat_preserved",
    JSON.stringify(cont.must_not_repeat) === JSON.stringify(mustNotRepeat), "byte-exact and in order");
  report.check("resume_executed_nothing", resumed.executed === false, "executed=false");
  report.check("resume_mutated_nothing", resumed.mutated === false, "mutated=false");
  report.check("resume_granted_no_consent", resumed.consent_granted === false, "consent_granted=false");
  report.check("pending_consent_empty", Array.isArray(cont.pending_consent) && cont.pending_consent.length === 0,
    "consent was consumed, not carried");
  report.check("single_health_receipt", before === 1 && after === 1, `${before} before, ${after} after`);
  const matches = healthReceipts(home).filter((f) => sha256File(join(home, "receipts", f)) === cont.last_receipt_hash);
  report.check("receipt_located_by_resumed_hash", matches.length === 1, `${matches.length} file(s) matched`);
  const reverify = cliJson("receipt_reverify", ["mission", "verify", receiptPath, "--json"], home, { allowFail: true }).parsed;
  report.check("receipt_verified_after_restart", reverify.verdict === "VERIFIED",
    `${reverify.checks_passing}/${reverify.checks_total}`);

  out.gate = { checks: report.checks, violations: report.violations, passed: report.passed };

  // ── promotion is OWNED by the gate ─────────────────────────────────────────
  const promotion = promoteIfProven(home, {
    ...base,
    mission_phase: "LOCAL_SEASON_RESURRECTION_PROVEN",
    completed_steps: [...base.completed_steps,
      "health mission executed through the CLI under exact consent",
      "Process A terminated completely",
      "Process B reconstructed exact continuation from disk",
      "preserved health receipt verified after restart"],
    next_safe_action: "BEGIN_MUST_NOT_REPEAT_POLICY_GATE_1A",
    pending_consent: [],
    last_receipt_hash: receiptHash,
    saved_at: "2026-08-05T03:02:00Z",
  }, join(proofRoot, "seq3.json"), report);

  out.steps.sequence_3 = promotion;
  out.head_sequence = headSequence(home);
  out.ok = report.passed && promotion.promoted === true && out.head_sequence === 3;
  out.outcome_kind = out.ok ? "verified_pass" : "typed_gate_refusal";
  out.blocked_by = report.violations;
  out.diagnostic = null;

  writeFileSync(join(evidence, "resurrection-proof.json"), JSON.stringify(out, null, 2));
  if (!KEEP && !root) rmSync(proofRoot, { recursive: true, force: true });
  return out;
}

export function executeCliEntrypoint({ argv = process.argv, runner = runResurrectionProof } = {}) {
  const jsonMode = argv.includes("--json");
  const rootArg = (argv.find((a) => a.startsWith("--root=")) ?? "").split("=")[1] || undefined;
  try {
    const result = runner({ root: rootArg });
    const lines = [];
    if (jsonMode) {
      lines.push(JSON.stringify(result, null, 2));
    } else {
      lines.push("DEMA - NODE0-RESURRECTION-CORRECTION-1B");
      lines.push(`  proof root: ${result.proof_root}`);
      for (const c of result.gate.checks) lines.push(`  ${c.ok ? "PASS" : "FAIL"}  ${c.item} — ${c.note}`);
      lines.push(`  health verdict (as measured): ${result.steps.health_cli.health_mission_verdict}`);
      lines.push(`  sequence 3 promoted: ${result.steps.sequence_3.promoted} (${result.steps.sequence_3.reason})`);
      lines.push(`  HEAD sequence: ${result.head_sequence}`);
      lines.push(`  result: ${result.ok ? "PASS" : "FAIL"}`);
      for (const v of result.blocked_by) lines.push(`    ${v}`);
    }
    return { exitCode: result.ok ? 0 : 1, stdout: `${lines.join("\n")}\n`, stderr: "" };
  } catch (err) {
    const diag = err instanceof ResurrectionDiagnosticError
      ? err.toJSON()
      : new ResurrectionDiagnosticError({
          step: "driver",
          failure_kind: "incomplete_execution",
          detail: String(err?.message ?? err),
          stderr: String(err?.stack ?? err),
        }).toJSON();
    const envelope = {
      proof_root: rootArg ?? null,
      ok: false,
      outcome_kind: diag.failure_kind,
      gate: null,
      steps: {},
      head_sequence: null,
      blocked_by: [`${diag.step}:${diag.failure_kind}`],
      diagnostic: diag,
    };
    const stderr = `[RESURRECTION_DRIVER_ERROR] step=${diag.step} kind=${diag.failure_kind} status=${diag.exit_status} signal=${diag.signal} message=${diag.message}\n${diag.stderr ? `${diag.stderr}\n` : ""}`;
    const stdout = jsonMode ? `${JSON.stringify(envelope, null, 2)}\n` : "";
    return { exitCode: 2, stdout, stderr };
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const io = executeCliEntrypoint();
  if (io.stdout) process.stdout.write(io.stdout);
  if (io.stderr) process.stderr.write(io.stderr);
  if (io.exitCode !== 0) process.exit(io.exitCode);
}
