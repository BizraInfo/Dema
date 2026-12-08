import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readPackageC, runGuarded, HeatError, isCancellableOwner } from "../scripts/companion/heat-guard.mjs";
import { createProcessGroupOwner } from "../scripts/companion/heat-safe-test.mjs";

const sample = (c, observedAtMs = Date.now(), zoneC = c, hwmonC = c) => ({ c, observedAtMs, zoneC, hwmonC });
const noSleep = async () => {};

function withSysfs(write, run) {
  const root = mkdtempSync(join(process.cwd(), ".tmp-heat-guard-"));
  const thermalRoot = join(root, "thermal"); const hwmonRoot = join(root, "hwmon");
  mkdirSync(thermalRoot); mkdirSync(hwmonRoot);
  try { write({ thermalRoot, hwmonRoot }); return run({ thermalRoot, hwmonRoot }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}

function writePackageSensors({ thermalRoot, hwmonRoot }, { zone = "61000", hwmon = "61000" } = {}) {
  const zoneDir = join(thermalRoot, "thermal_zone3"); mkdirSync(zoneDir);
  writeFileSync(join(zoneDir, "type"), "x86_pkg_temp\n");
  writeFileSync(join(zoneDir, "temp"), `${zone}\n`);
  const hwDir = join(hwmonRoot, "hwmon7"); mkdirSync(hwDir);
  writeFileSync(join(hwDir, "name"), "coretemp\n");
  writeFileSync(join(hwDir, "temp1_label"), "Package id 0\n");
  writeFileSync(join(hwDir, "temp1_input"), `${hwmon}\n`);
}

function fakeOwner() {
  const state = { starts: 0, cancels: 0, stopped: false, output: "partial answer" };
  let finish;
  return {
    cancellationVerified: true,
    start(signal) {
      state.starts++;
      return new Promise(resolve => {
        finish = () => { state.stopped = true; resolve({ answer: state.output }); };
        signal.addEventListener("abort", finish, { once: true });
      });
    },
    cancel() { state.cancels++; finish?.(); },
    async waitForStop() { return { stopped: state.stopped }; },
    snapshot() { return { text: state.output }; },
    state,
  };
}

test("discovers the live zone and lets cached corroboration only raise the reading", () => {
  const valid = withSysfs(writePackageSensors, roots => readPackageC({ ...roots, now: () => 1000 }));
  assert.deepEqual(valid, { c: 61, observedAtMs: 1000, zoneC: 61, hwmonC: 61 });
  const malformed = withSysfs(roots => writePackageSensors(roots, { zone: "not-a-number" }), roots => readPackageC(roots));
  assert.equal(malformed, null);
  const negative = withSysfs(roots => writePackageSensors(roots, { zone: "-1000", hwmon: "-1000" }), roots => readPackageC(roots));
  assert.equal(negative, null);
  // A cached sensor lagging BELOW the live zone must never lower the reported temperature.
  const lagging = withSysfs(roots => writePackageSensors(roots, { zone: "96000", hwmon: "73000" }), roots => readPackageC(roots));
  assert.equal(lagging.c, 96); assert.equal(lagging.zoneC, 96); assert.equal(lagging.hwmonC, 73);
  // A corroborating sensor reading above the zone is the conservative value.
  const corroborated = withSysfs(roots => writePackageSensors(roots, { zone: "61000", hwmon: "92000" }), roots => readPackageC(roots));
  assert.equal(corroborated.c, 92); assert.equal(corroborated.zoneC, 61); assert.equal(corroborated.hwmonC, 92);
  // Missing corroboration still yields a usable live reading.
  const zoneOnly = withSysfs(roots => {
    const zoneDir = join(roots.thermalRoot, "thermal_zone3"); mkdirSync(zoneDir);
    writeFileSync(join(zoneDir, "type"), "x86_pkg_temp\n"); writeFileSync(join(zoneDir, "temp"), "61000\n");
  }, roots => readPackageC(roots));
  assert.equal(zoneOnly.c, 61); assert.equal(zoneOnly.zoneC, 61); assert.equal(zoneOnly.hwmonC, null);
  // Missing the live zone is not recoverable from a cached sensor alone.
  const corroborationOnly = withSysfs(roots => {
    const hwDir = join(roots.hwmonRoot, "hwmon7"); mkdirSync(hwDir);
    writeFileSync(join(hwDir, "name"), "coretemp\n");
    writeFileSync(join(hwDir, "temp1_label"), "Package id 0\n");
    writeFileSync(join(hwDir, "temp1_input"), "61000\n");
  }, roots => readPackageC(roots));
  assert.equal(corroborationOnly, null);
});

test("unknown, malformed, stale, future, and mismatched observations refuse before workload start", async () => {
  for (const read of [
    () => null,
    () => sample(Number.NaN),
    () => sample(60, Date.now() - 5000),
    () => sample(60, Date.now() + 5000),
    () => sample(60, Date.now(), 60, 82),
  ]) {
    const owner = fakeOwner();
    await assert.rejects(runGuarded(owner, { read, now: Date.now, sleep: noSleep }), HeatError);
    assert.equal(owner.state.starts, 0);
  }
});

test("a package temperature at the resume boundary refuses before workload start", async () => {
  const owner = fakeOwner();
  await assert.rejects(runGuarded(owner, { read: () => sample(75), now: Date.now, sleep: noSleep }),
    error => error instanceof HeatError && error.code === "cooling_required");
  assert.equal(owner.state.starts, 0);
});

test("telemetry becoming stale during a run cancels the owner and preserves partial output", async () => {
  let reads = 0; const owner = fakeOwner();
  await assert.rejects(runGuarded(owner, {
    read: () => reads++ === 0 ? sample(70) : sample(70, Date.now() - 5000), now: Date.now, sleep: noSleep, pollMs: 1,
  }), error => error instanceof HeatError && error.code === "sensor_unavailable_during_run" && error.stop_confirmed === true && error.partialResult.text === "partial answer");
  assert.equal(owner.state.starts, 1);
  assert.equal(owner.state.cancels, 1);
});

test("a negative package reading cancels the active owner and preserves partial output", async () => {
  let reads = 0;
  const owner = fakeOwner();
  await assert.rejects(runGuarded(owner, {
    read: () => sample(reads++ === 0 ? 65 : -1), sleep: noSleep,
  }), error => error instanceof HeatError && error.code === "sensor_unavailable_during_run" &&
    error.stop_confirmed === true && error.partialResult.text === "partial answer");
  assert.equal(owner.state.starts, 1);
  assert.equal(owner.state.cancels, 1);
});

test("an unconfirmed cancellation is nonzero and never retried", async () => {
  let reads = 0; const owner = fakeOwner();
  owner.waitForStop = async () => ({ stopped: false });
  await assert.rejects(runGuarded(owner, {
    read: () => sample(reads++ === 0 ? 70 : 90), now: Date.now, sleep: noSleep, pollMs: 1,
  }), error => error instanceof HeatError && error.code === "cancellation_unconfirmed" && error.stop_confirmed === false);
  assert.equal(owner.state.starts, 1);
  assert.equal(owner.state.cancels, 1);
});

test("a workload deadline cancels the owner and returns nonzero with no retry", async () => {
  const owner = fakeOwner();
  await assert.rejects(runGuarded(owner, {
    read: () => sample(70), now: Date.now, sleep: noSleep, maxRuntimeMs: 0,
  }), error => error instanceof HeatError && error.code === "workload_timeout" && error.stop_confirmed === true);
  assert.equal(owner.state.starts, 1);
  assert.equal(owner.state.cancels, 1);
});

test("a hot trace cancels the owned task once, preserves partial output, and never retries", async () => {
  let reads = 0; const owner = fakeOwner();
  await assert.rejects(runGuarded(owner, {
    read: () => sample(reads++ === 0 ? 70 : 90), now: Date.now, sleep: noSleep, pollMs: 1,
  }), error => error instanceof HeatError && error.code === "thermal_abort" && error.stop_confirmed === true && error.partialResult.text === "partial answer");
  assert.equal(owner.state.starts, 1);
  assert.equal(owner.state.cancels, 1);
  assert.equal(owner.state.stopped, true);
});

test("a quick task that finishes at the abort threshold is a nonzero overshoot, not success", async () => {
  let reads = 0; const owner = { ...fakeOwner(), start: async () => ({ answer: "finished" }), async waitForStop() { return { stopped: true }; } };
  await assert.rejects(runGuarded(owner, { read: () => sample(reads++ === 0 ? 70 : 90), now: Date.now, sleep: noSleep }),
    error => error instanceof HeatError && error.code === "thermal_overshoot" && error.partialResult.answer === "finished");
});

test("telemetry lost after completion cancels an owner that has not stopped", async () => {
  let reads = 0; let stopped = false; let cancels = 0;
  const owner = {
    cancellationVerified: true, start: async () => ({ text: "partial result" }),
    async waitForStop() { return { stopped }; }, async cancel() { cancels++; stopped = true; },
    snapshot() { return { text: "partial result" }; },
  };
  await assert.rejects(runGuarded(owner, {
    // Admission reads live telemetry; the post-run probe is the first read to fail.
    // A workload that settles before the first poll performs no in-run reads, so the
    // fixture must key on read ordinal, not on a loop-iteration count.
    read: () => reads++ === 0 ? sample(70) : null, now: Date.now, sleep: noSleep,
  }), error => error instanceof HeatError && error.code === "sensor_unavailable_after_run" && error.stop_confirmed === true && error.partialResult.text === "partial result");
  assert.equal(cancels, 1);
});

test("completion without owner stop is cancelled and the result is rejected", async () => {
  let stopped = false; let cancels = 0; let reads = 0;
  const owner = {
    cancellationVerified: true, start: async () => ({ text: "unaccepted" }),
    async waitForStop() { return { stopped }; }, async cancel() { cancels++; stopped = true; },
    snapshot() { return { text: "unaccepted" }; },
  };
  await assert.rejects(runGuarded(owner, { read: () => sample(reads++ === 1 ? 71 : 70), now: Date.now, sleep: noSleep }),
    error => error instanceof HeatError && error.code === "workload_cleanup_cancelled" && error.stop_confirmed === true && error.partialResult.text === "unaccepted");
  assert.equal(cancels, 1);
});

test("a live excursion above abortAt is not lowered by a lagging corroborating sensor", async () => {
  let reads = 0; const owner = fakeOwner();
  await assert.rejects(runGuarded(owner, {
    read: () => reads++ === 0 ? sample(70) : sample(96, Date.now(), 96, 73), now: Date.now, sleep: noSleep, pollMs: 1,
  }), error => error instanceof HeatError && error.code === "thermal_abort" && error.peak_c === 96 &&
    error.stop_confirmed === true && error.partialResult.text === "partial answer");
  assert.equal(owner.state.cancels, 1);
});

test("a sample whose reported value is not the conservative maximum is refused", async () => {
  const owner = fakeOwner();
  await assert.rejects(runGuarded(owner, { read: () => sample(73, Date.now(), 73, 96), now: Date.now, sleep: noSleep }),
    error => error instanceof HeatError && error.code === "sensor_unavailable");
  assert.equal(owner.state.starts, 0);
});

test("an unverified provider adapter is rejected before start", async () => {
  let invoked = false;
  assert.equal(isCancellableOwner(async () => { invoked = true; }), false);
  await assert.rejects(runGuarded(async () => { invoked = true; }, { read: () => sample(60) }),
    error => error instanceof HeatError && error.code === "workload_owner_unverified");
  assert.equal(invoked, false);
});

test("the process-group owner kills and reaps its workload while retaining partial output", async () => {
  let reads = 0;
  const owner = createProcessGroupOwner(process.execPath, ["-e", "process.stdout.write('partial-output\\n'); setInterval(()=>{},1000);"], { detached: false });
  await assert.rejects(runGuarded(owner, {
    read: () => reads++ === 0 ? sample(70) : owner.snapshot().stdout.includes("partial-output") ? sample(90) : sample(70), now: Date.now,
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)), pollMs: 20,
  }), error => error instanceof HeatError && error.code === "thermal_abort" && error.stop_confirmed === true && /partial-output/.test(error.partialResult.stdout));
  assert.equal(owner.starts, 1);
  assert.equal(owner.cancels, 1);
  assert.equal(owner.stopConfirmed, true);
});
