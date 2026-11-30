// NODE0-RECOVERY-OBSERVATION-1A — reader + real supervised recovery.
//
// Each test uses its own temp DEMA_HOME; nothing touches ~/.dema. The join test
// costs a real process death and a real autonomous replacement.

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

import {
  RECOVERY_ARTEFACT_RELPATH,
  recoveryAfterWorkerExitObservation,
  recoveryDiagnostic,
  RECOVERY_INVARIANT_ID,
} from "../packages/core/src/node0-recovery-adapter.js";
import { NODE0_RUNTIME_KILL_RESUME_SCOPE } from "../packages/core/src/node0-recovery-observation.js";
import { CLOSURE_INVARIANTS } from "../packages/core/src/node0-closure-invariants.js";

const PROOF = join(import.meta.dirname, "..", "scripts", "proof", "node0-recovery-proof.mjs");
const RECOVERY_PUBLISHERS = [
  join(import.meta.dirname, "..", "scripts", "proof", "node0-recovery-supervisor.mjs"),
  join(import.meta.dirname, "..", "scripts", "proof", "node0-recovery-worker.mjs"),
];

function produce(overrides = {}) {
  const home = mkdtempSync(join(tmpdir(), "rec-ad-"));
  const out = execFileSync(process.execPath, [PROOF, "--dema-home", home, "--json"], {
    encoding: "utf8", timeout: 300_000, env: { ...process.env, ...overrides },
  });
  return { home, report: JSON.parse(out), artefactPath: join(home, RECOVERY_ARTEFACT_RELPATH) };
}

test("RCA-01: an absent artefact is silence, and a clean machine is not suspicious", () => {
  const home = mkdtempSync(join(tmpdir(), "rec-absent-"));
  try {
    assert.equal(recoveryAfterWorkerExitObservation({ demaHome: home }), null);
    const d = recoveryDiagnostic({ demaHome: home });
    assert.equal(d.state, "NOT_RECORDED");
    assert.equal(d.integrity_suspect, false);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("RCA-02: a real supervised recovery settles the row, and every control discriminated", () => {
  const { home, report } = produce();
  try {
    assert.equal(report.recovery_verdict, "RECOVERY_AFTER_EXIT_PROVEN");
    // The load-bearing facts: nobody told the supervisor, and the harness did NOT start B.
    assert.equal(report.supervisor_told_about_kill, false);
    assert.equal(report.supervisor_detected_death, true);
    assert.equal(report.successor_started_by, "supervisor");
    assert.notEqual(report.predecessor_pid, report.successor_pid);
    assert.equal(report.stale_token_result, "STALE_OWNER_FENCED");
    assert.equal(report.certified_by, "independent_observer", "the supervisor must not certify its own recovery");
    // All three negative controls must have come out the discriminating way.
    assert.deepEqual(report.controls, { no_supervisor_recovered: false, harness_started_b_accepted: false, alive_a_triggered_b: false });

    const o = recoveryAfterWorkerExitObservation({ demaHome: home });
    const row = CLOSURE_INVARIANTS.find((r) => r.id === RECOVERY_INVARIANT_ID);
    assert.equal(o.scope, row.required_scope);
    assert.equal(o.scope, NODE0_RUNTIME_KILL_RESUME_SCOPE);
    assert.ok(o.source.includes(report.observation_hash));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("RCA-03: the governed Node0 boundary was exercised, not asserted", () => {
  // An inherited gateway would take the wrong path; the invalid URL ensures
  // that even a regressed producer cannot contact a gateway in this control.
  const { home, report } = produce({
    DEMA_NODE0_ADAPTER: "gateway-http",
    DEMA_GATEWAY_URL: "not-a-url",
    DEMA_NODE0_STATUS_COMMAND: "/nonexistent-test-fixture",
  });
  try {
    // The proof reached the supervisor through the REAL shipped createNode0Adapter,
    // whose whole contract is three read/propose verbs.
    assert.equal(report.governed_boundary.adapter, "packages/node-adapter/src/node0-adapter.js createNode0Adapter");
    assert.equal(report.governed_boundary.mode, "legacy-shellout");
    assert.equal(report.governed_boundary.status_schema, "bizra.dema.status.v0.1");
    assert.equal(report.governed_boundary.mission_executed, true);
    assert.deepEqual(report.governed_boundary.reachable_verbs, ["status", "listReceipts", "proposeBoundedDiagnostic"]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("RCA-04: one edited byte silences the row and flags integrity", () => {
  const { home, artefactPath } = produce();
  try {
    const o = JSON.parse(readFileSync(artefactPath, "utf8"));
    o.successor_started_by = "supervisor"; // unchanged value; the hash is the point
    o.supervisor_told_about_kill = true;   // ...while removing the fact that earned it
    writeFileSync(artefactPath, JSON.stringify(o, null, 2));
    assert.equal(recoveryAfterWorkerExitObservation({ demaHome: home }), null);
    const d = recoveryDiagnostic({ demaHome: home });
    assert.equal(d.state, "HASH_UNVERIFIED");
    assert.equal(d.integrity_suspect, true);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("RCA-05: the diagnostic carries neither `observed` nor `source` and leaks no path", () => {
  const home = mkdtempSync(join(tmpdir(), "rec-diag-"));
  try {
    const d = recoveryDiagnostic({ demaHome: home });
    assert.equal("observed" in d, false);
    assert.equal("source" in d, false);
    assert.equal(d.settles_nothing, true);
    assert.equal(JSON.stringify(d).includes(home), false);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("RCA-06: concurrent recovery publishers atomically replace JSON reports", () => {
  for (const publisher of RECOVERY_PUBLISHERS) {
    const source = readFileSync(publisher, "utf8");
    assert.match(source, /writeFileSync\(tmp, JSON\.stringify\(o, null, 2\)\)/);
    assert.match(source, /renameSync\(tmp, target\)/);
  }
});

// NODE0-BOUNDED-TIMEOUT-EVIDENCE-1A — the timeout branch of the shellout
// lifecycle needs a fixture, and the fixture needs a bounded wait. A child that
// sleeps past a short injected timeout must be recorded as STARTED and killed,
// not as a launch failure and not as a completed run.
test("a child that outlives an injected timeout is recorded as started and killed", async () => {
  const { createNode0Adapter } = await import("../packages/node-adapter/src/node0-adapter.js");
  const adapter = createNode0Adapter({
    adapterMode: "legacy-shellout",
    command: `${JSON.stringify(process.execPath)} -e 'setTimeout(()=>{}, 5000)'`,
    timeoutMs: 120,
  });
  let thrown = null;
  try {
    await adapter.status();
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown, "a timed-out child must throw rather than return a status");
  assert.equal(thrown.shellout_started, true, "the process existed — the timeout is not a start failure");
  assert.equal(thrown.killed, true, "the timeout must be observed as a kill, not inferred from an exit code");
});

test("the shellout deadline terminates a SIGTERM-resistant direct child", {
  skip: process.platform === "win32" && "requires POSIX signal handlers",
}, async (t) => {
  const { createNode0Adapter } = await import("../packages/node-adapter/src/node0-adapter.js");
  const dir = mkdtempSync(join(tmpdir(), "dema-timeout-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pidPath = join(dir, "ready.pid");
  const fixture = join(dir, "resistant.cjs");
  writeFileSync(fixture, `
    process.on("SIGTERM", () => {});
    require("node:fs").writeFileSync(${JSON.stringify(pidPath)}, String(process.pid));
    // Independent fallback: the RED run must end even with the broken adapter.
    setTimeout(() => console.log("{}"), 20000);
  `);
  // Greptile (tests/node0-recovery-adapter.test.js:164) — the deadline must not
  // race the child's own startup. With a 900 ms budget a loaded runner can take
  // longer than that to exec node, the kill lands BEFORE the fixture writes
  // ready.pid, and the readFileSync below throws ENOENT while the adapter is
  // correct (control run: timeoutMs=5 -> ETIMEDOUT, started=true, pidFile=ENOENT).
  // Measured startup here is ~30-80 ms, so 3000 ms keeps >30x headroom and keeps
  // a MISSING ready.pid meaningful instead of racy.
  const DEADLINE_MS = 3000;
  const adapter = createNode0Adapter({
    adapterMode: "legacy-shellout",
    command: [process.execPath, fixture].map((arg) => JSON.stringify(arg)).join(" "),
    timeoutMs: DEADLINE_MS,
  });
  const start = performance.now();
  const error = await adapter.status().then(() => null, (failure) => failure);
  const elapsed = performance.now() - start;
  const pid = Number(readFileSync(pidPath, "utf8"));
  assert.ok(Number.isInteger(pid) && pid > 0, "the fixture installed its SIGTERM handler");
  assert.ok(elapsed < DEADLINE_MS + 3000, `waited ${Math.round(elapsed)} ms for a ${DEADLINE_MS} ms deadline`);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "the direct child has exited");
  assert.equal(error?.code, "ETIMEDOUT");
  assert.equal(error.shellout_started, true);
  assert.equal(error.signal, "SIGKILL");
});

test("SIGKILL observed before the shellout deadline is not a timeout", {
  skip: process.platform === "win32" && "requires POSIX signal reporting",
}, async () => {
  const { createNode0Adapter } = await import("../packages/node-adapter/src/node0-adapter.js");
  const adapter = createNode0Adapter({
    adapterMode: "legacy-shellout",
    command: `${JSON.stringify(process.execPath)} -e 'process.kill(process.pid, "SIGKILL")'`,
    timeoutMs: 3000,
  });
  await assert.rejects(adapter.status(), (error) => {
    assert.equal(error.shellout_started, true);
    assert.equal(error.signal, "SIGKILL");
    assert.notEqual(error.code, "ETIMEDOUT");
    return true;
  });
});

// CodeRabbit (node0-adapter.js:225) — when a started child fails, the caller
// must still receive what the child printed. Tested with a spawnImpl that does
// NOT populate error.stdout/stderr (a real shape for wrappers and for buffer
// overflows), which is the case the adapter has to cover itself.
test("a started-then-failed child keeps its stdout and stderr on the thrown error", async () => {
  const { createNode0Adapter } = await import("../packages/node-adapter/src/node0-adapter.js");
  const adapter = createNode0Adapter({
    adapterMode: "legacy-shellout",
    command: "/fixture/only-shellout",
    spawnImpl: (bin, args, opts, cb) => {
      const handlers = new Map();
      queueMicrotask(() => {
        handlers.get("spawn")?.(); // the process existed
        const error = new Error("Command failed: fixture");
        error.code = 4; // nonzero exit, and NO stdout/stderr on the error itself
        cb(error, '{"partial":true}', "fixture noise on stderr");
      });
      return { on(event, handler) { handlers.set(event, handler); } };
    },
  });
  let thrown = null;
  try {
    await adapter.status();
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown, "a started-then-failed child must throw");
  assert.equal(thrown.shellout_started, true);
  assert.equal(thrown.stdout, '{"partial":true}', "stdout must survive to the caller");
  assert.equal(thrown.stderr, "fixture noise on stderr", "stderr must survive to the caller");
});
