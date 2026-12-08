#!/usr/bin/env node
// Runs one focused Node test file at a time under a killable process-group owner.
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { runGuarded, HeatError } from "./heat-guard.mjs";

function ownerExists(pid, detached) {
  try { process.kill(detached ? -pid : pid, 0); return true; }
  catch (error) { return error.code !== "ESRCH"; }
}

export function createProcessGroupOwner(command, args, { cwd = process.cwd(), env = process.env, detached = true } = {}) {
  let child; let output = ""; let closePromise; let closed; let exitCode = null; let stopConfirmed = false;
  const owner = {
    cancellationVerified: true, starts: 0, cancels: 0,
    start() {
      if (child) throw new Error("process owner cannot be restarted");
      owner.starts++;
      child = spawn(command, args, { cwd, env, detached, stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.on("data", data => { output += data; });
      child.stderr.on("data", data => { output += data; });
      closePromise = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", code => { exitCode = code; closed = true; resolve({ code, output }); });
      });
      return closePromise;
    },
    cancel() {
      owner.cancels++;
      if (!child?.pid) throw new Error("workload process has no owner pid");
      try { process.kill(detached ? -child.pid : child.pid, "SIGKILL"); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    },
    async waitForStop() {
      if (!closePromise) return { stopped: false };
      await closePromise;
      const deadline = Date.now() + 1000;
      while (ownerExists(child.pid, detached) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
      stopConfirmed = !ownerExists(child.pid, detached);
      return { stopped: stopConfirmed, code: exitCode, output };
    },
    snapshot() { return { stdout: output, exitCode, closed: Boolean(closed) }; },
    get stopConfirmed() { return stopConfirmed; },
  };
  return owner;
}

export function planGroups(files, { forbidden = ["homebase-gather.test.js"] } = {}) {
  const refused = files.filter(file => forbidden.some(name => file.endsWith(name)));
  const allowed = files.filter(file => !refused.includes(file));
  return { groups: allowed.map(file => [file]), refused, concurrency: 1 };
}

async function main() {
  const files = process.argv.slice(2);
  if (!files.length) { console.error("usage: node scripts/companion/heat-safe-test.mjs tests/<focused>.test.js ..."); process.exitCode = 2; return; }
  const plan = planGroups(files);
  if (!plan.groups.length) { console.error(`refused tests: ${plan.refused.join(", ")}`); process.exitCode = 2; return; }
  if (plan.refused.length) console.error(`refused tests: ${plan.refused.join(", ")}`);
  for (const [index, group] of plan.groups.entries()) {
    const owner = createProcessGroupOwner(process.execPath, ["--test", "--test-concurrency=1", ...group]);
    try {
      const result = await runGuarded(owner);
      process.stdout.write(result.result.output);
      if (result.result.code !== 0) { process.exitCode = 1; return; }
      console.error(`group ${index + 1}/${plan.groups.length}: exit 0; peak ${result.peak_c} °C; process group stopped`);
    } catch (error) {
      if (error instanceof HeatError) {
        const partial = error.partialResult?.output ?? error.partialResult?.stdout ?? "";
        if (partial) process.stdout.write(partial);
        console.error(`STOP ${error.code}: ${error.message}; stop_confirmed=${error.stop_confirmed ?? false}; no retry`);
        process.exitCode = 3;
      } else {
        console.error(`FAILED: ${error.message}`); process.exitCode = 1;
      }
      return;
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
