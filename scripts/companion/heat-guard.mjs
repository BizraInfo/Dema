// Thermal admission and cancellation for explicitly owned local workloads.
import { readFileSync, readdirSync } from "node:fs";
import { performance } from "node:perf_hooks";

export class HeatError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "HeatError";
    this.code = code;
    this.boundary = "RESOURCE";
    Object.assign(this, extra);
  }
}

const sensorValue = path => {
  const raw = readFileSync(path, "utf8").trim();
  if (!/^-?\d+$/.test(raw)) return null;
  const c = Number(raw) / 1000;
  return Number.isFinite(c) && c >= 0 && c <= 150 ? Math.round(c) : null;
};

// The live zone is read fresh on every invocation; coretemp corroboration is coarse and may lag.
export function readPackageC({ thermalRoot = "/sys/class/thermal", hwmonRoot = "/sys/class/hwmon", now = Date.now } = {}) {
  try {
    const zones = readdirSync(thermalRoot).filter(name => /^thermal_zone\d+$/.test(name) && readFileSync(`${thermalRoot}/${name}/type`, "utf8").trim() === "x86_pkg_temp");
    // The live x86_pkg_temp zone is the mandatory source: exactly one, or the reading is ambiguous.
    if (zones.length !== 1) return null;
    const zoneC = sensorValue(`${thermalRoot}/${zones[0]}/temp`);
    if (zoneC == null) return null;

    const packages = [];
    for (const name of readdirSync(hwmonRoot).filter(item => /^hwmon\d+$/.test(item))) {
      const root = `${hwmonRoot}/${name}`;
      if (readFileSync(`${root}/name`, "utf8").trim() !== "coretemp") continue;
      for (const label of readdirSync(root).filter(item => /^temp\d+_label$/.test(item))) {
        if (readFileSync(`${root}/${label}`, "utf8").trim() === "Package id 0") packages.push(`${root}/${label.replace("_label", "_input")}`);
      }
    }
    if (packages.length > 1) return null;
    let hwmonC = null;
    if (packages.length === 1) { try { hwmonC = sensorValue(packages[0]); } catch { hwmonC = null; } }

    // coretemp is coarse and cached (measured lagging up to ~1 s on Bizra-Node0), so it may only
    // RAISE the reading. Exact agreement with the live zone is not a safety property: it failed
    // 34 of 40 reads on a healthy host, and pairing a stale 73 C against a live 96 C excursion
    // would advertise a package that is already past abortAt as cool enough to run.
    return { c: hwmonC == null ? zoneC : Math.max(zoneC, hwmonC), zoneC, hwmonC, observedAtMs: now() };
  } catch {
    return null;
  }
}

export function isCancellableOwner(owner) {
  return Boolean(owner && typeof owner === "object" && owner.cancellationVerified === true &&
    typeof owner.start === "function" && typeof owner.cancel === "function" &&
    typeof owner.waitForStop === "function" && typeof owner.snapshot === "function");
}

const inRange = value => Number.isFinite(value) && value >= 0 && value <= 150;

// The live zone is mandatory; cached corroboration may only raise the reported temperature, never lower it.
function checkedSample(sample, now, maxAgeMs) {
  if (!sample || !inRange(sample.c) || !inRange(sample.zoneC) || !Number.isFinite(sample.observedAtMs)) return null;
  const corroborated = sample.hwmonC == null ? sample.zoneC : Math.max(sample.zoneC, sample.hwmonC);
  if (!inRange(corroborated) || sample.c !== corroborated) return null;
  if (now - sample.observedAtMs < 0 || now - sample.observedAtMs > maxAgeMs) return null;
  return sample;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("owner_stop_timeout")), ms);
    Promise.resolve(promise).then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}

async function stopOrCancel(owner, reason, timeoutMs) {
  try { if ((await withTimeout(owner.waitForStop(), timeoutMs))?.stopped === true) return { confirmed: true, cancelled: false }; } catch {}
  try {
    await owner.cancel(reason);
    return { confirmed: (await withTimeout(owner.waitForStop(), timeoutMs))?.stopped === true, cancelled: true };
  } catch { return { confirmed: false, cancelled: true }; }
}

export async function runGuarded(owner, {
  read = readPackageC, now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  pollMs = 100, maxAgeMs = 1000, resumeBelow = 75, abortAt = 90, cancelTimeoutMs = 1500, maxRuntimeMs = 5 * 60_000,
} = {}) {
  if (!isCancellableOwner(owner)) throw new HeatError("workload_owner_unverified", "refusing to start: workload has no verified owner-bound stop contract");
  const events = []; let peak = null;
  const observe = () => {
    const raw = read(); const sample = checkedSample(raw, now(), maxAgeMs);
    if (sample) peak = peak == null ? sample.c : Math.max(peak, sample.c);
    return sample;
  };
  const initial = observe();
  if (!initial) throw new HeatError("sensor_unavailable", "package telemetry is missing, malformed, stale, future-dated, or disagrees; refusing to start", { events });
  if (initial.c >= resumeBelow) throw new HeatError("cooling_required", `both package sensors must agree below ${resumeBelow} °C before start`, { events, peak_c: peak });
  events.push({ type: "start", c: initial.c, observed_at_ms: initial.observedAtMs });

  const controller = new AbortController();
  let settled = false; let outcome;
  const startedAt = performance.now();
  let completion;
  try {
    completion = Promise.resolve(owner.start(controller.signal));
    completion.then(value => { settled = true; outcome = { value }; }, error => { settled = true; outcome = { error }; });
  } catch (error) {
    throw error;
  }

  while (!settled) {
    await sleep(pollMs);
    if (settled) break;
    const sample = observe();
    const timedOut = performance.now() - startedAt >= maxRuntimeMs;
    if (!sample || sample.c >= abortAt || timedOut) {
      const reason = !sample ? "sensor_unavailable_during_run" : sample.c >= abortAt ? "thermal_abort" : "workload_timeout";
      const c = sample?.c ?? null;
      events.push({ type: reason, c });
      controller.abort(reason);
      let stop;
      try {
        await owner.cancel(reason);
        stop = await withTimeout(owner.waitForStop(), cancelTimeoutMs);
      } catch (error) {
        throw new HeatError("cancellation_unconfirmed", "workload owner did not confirm stop; no retry permitted", {
          events, stop_confirmed: false, cancel_error: String(error?.message ?? error), partialResult: owner.snapshot(), peak_c: peak,
        });
      }
      if (stop?.stopped !== true) throw new HeatError("cancellation_unconfirmed", "workload owner did not confirm stop; no retry permitted", {
        events, stop_confirmed: false, partialResult: owner.snapshot(), peak_c: peak,
      });
      const message = reason === "thermal_abort" ? `package reached ${c} °C; workload stopped` : reason === "workload_timeout" ? `workload exceeded ${maxRuntimeMs} ms; workload stopped` : "package telemetry failed; workload stopped";
      throw new HeatError(reason, message, {
        events, stop_confirmed: true, partialResult: owner.snapshot(), peak_c: peak,
      });
    }
  }

  const final = observe();
  if (!final) {
    const stop = await stopOrCancel(owner, "sensor_unavailable_after_run", cancelTimeoutMs);
    throw new HeatError("sensor_unavailable_after_run", "package telemetry became invalid after workload completion", {
      events, stop_confirmed: stop.confirmed, partialResult: outcome?.value ?? owner.snapshot(), peak_c: peak,
    });
  }
  if (final.c >= abortAt) {
    const stop = await stopOrCancel(owner, "thermal_overshoot", cancelTimeoutMs);
    throw new HeatError("thermal_overshoot", `workload finished at ${final.c} °C; result is not accepted`, {
      events: [...events, { type: "overshoot", c: final.c }], stop_confirmed: stop.confirmed,
      partialResult: outcome?.value ?? owner.snapshot(), peak_c: peak,
    });
  }
  const stop = await stopOrCancel(owner, "workload_stop_unconfirmed", cancelTimeoutMs);
  if (!stop.confirmed || stop.cancelled) {
    throw new HeatError(stop.confirmed ? "workload_cleanup_cancelled" : "workload_stop_unconfirmed",
      stop.confirmed ? "completed owner required cancellation; result is not accepted" : "completed workload owner did not confirm exit",
      { events, stop_confirmed: stop.confirmed, partialResult: outcome?.value ?? owner.snapshot(), peak_c: peak });
  }
  if (outcome?.error) throw outcome.error;
  return { result: outcome?.value, peak_c: peak, events, stop_confirmed: true };
}
