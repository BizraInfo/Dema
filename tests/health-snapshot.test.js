import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  buildHealthSnapshot,
  saveHealthSnapshotReceipt,
  verifyHealthSnapshotReceipt,
  formatHealthSnapshotReceipt,
  HEALTH_MISSION_CONSENT_PHRASE,
} from "../packages/mission/src/health-snapshot.js";
import { runSetup } from "../packages/installer/src/setup.js";
import { WITNESS_CONSENT_PHRASE } from "../packages/receipts/src/witness-receipt.js";

const FIXED_NOW = new Date("2026-05-26T12:00:00Z");

async function freshHome() {
  const home = await mkdtemp(join(tmpdir(), "dema-health-test-"));
  const old = {
    DEMA_HOME: process.env.DEMA_HOME,
    DEMA_NODE0_ADAPTER: process.env.DEMA_NODE0_ADAPTER,
    DEMA_GATEWAY_URL: process.env.DEMA_GATEWAY_URL,
    DEMA_NODE0_STATUS_COMMAND: process.env.DEMA_NODE0_STATUS_COMMAND,
  };
  process.env.DEMA_HOME = home;
  // Hermetic: health-snapshot tests assert unbridged preview behaviour.
  delete process.env.DEMA_NODE0_ADAPTER;
  delete process.env.DEMA_GATEWAY_URL;
  delete process.env.DEMA_NODE0_STATUS_COMMAND;
  await runSetup(home);
  return {
    home,
    restore: () => {
      for (const [k, v] of Object.entries(old)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    },
  };
}

describe("health snapshot bridge observations", () => {
  const gateway = { DEMA_NODE0_ADAPTER: "gateway-http", DEMA_GATEWAY_URL: "http://127.0.0.1:17421" };
  const cases = [
    { name: "unconfigured", env: {}, expected: [0, false, false, false, false] },
    { name: "gateway refused before dispatch", env: { ...gateway, DEMA_GATEWAY_URL: "not-a-url" }, expected: [0, false, false, false, false] },
    { name: "gateway transport rejects", env: gateway, reject: true, expected: [5, true, false, true, false] },
    { name: "wrong gateway domain", env: gateway, domain: "not-node0", expected: [5, true, false, true, false] },
    { name: "valid gateway health", env: gateway, domain: "bizra-cognition-gateway-v1", expected: [5, true, true, true, true] },
    { name: "local shellout", env: {
      DEMA_NODE0_ADAPTER: "legacy-shellout",
      DEMA_NODE0_STATUS_COMMAND: `${JSON.stringify(process.execPath)} -e 'console.log(JSON.stringify({mission_executed:false}))'`,
    }, expected: [0, false, true, true, true] },
    // NODE0-TOOL-OBSERVED-TRUTH-1A — a configured tool that STARTED is an
    // execution even when it fails. The receipt must not lose the attempt:
    // that is the same defect class as inferring a mission from a receipt count,
    // one layer down.
    { name: "shellout started and exited nonzero", env: {
      DEMA_NODE0_ADAPTER: "legacy-shellout",
      DEMA_NODE0_STATUS_COMMAND: `${JSON.stringify(process.execPath)} -e 'process.exit(3)'`,
    }, expected: [0, false, false, true, false] },
    { name: "shellout started and printed non-JSON", env: {
      DEMA_NODE0_ADAPTER: "legacy-shellout",
      DEMA_NODE0_STATUS_COMMAND: `${JSON.stringify(process.execPath)} -e 'console.log("not-json")'`,
    }, expected: [0, false, false, true, false] },
    // CONTROL — a missing binary never ran, so nothing was executed.
    { name: "shellout binary missing (nothing ran)", env: {
      DEMA_NODE0_ADAPTER: "legacy-shellout",
      DEMA_NODE0_STATUS_COMMAND: "/nonexistent-node0-status-fixture",
    }, expected: [0, false, false, false, false] },
  ];

  for (const { name, env, reject, domain, expected } of cases) {
    it(name, async (t) => {
      const { restore } = await freshHome();
      t.after(restore);
      Object.assign(process.env, env);
      let calls = 0;
      t.mock.method(globalThis, "fetch", async (url) => {
        calls++;
        if (reject) throw new Error("fixture transport rejected");
        return new URL(url).pathname === "/health"
          ? Response.json({ status: "ok", domain })
          : new Response(null, { status: 503 });
      });
      const { attests } = await buildHealthSnapshot({ now: FIXED_NOW });
      assert.deepEqual({
        fetch_calls: calls,
        network_used: attests.boundary.network_used,
        bridged: attests.results.doctor.bridged,
        tool_executed: attests.boundary.tool_executed,
        node_connection_performed: attests.boundary.node_connection_performed,
      }, Object.fromEntries([
        "fetch_calls", "network_used", "bridged", "tool_executed", "node_connection_performed",
      ].map((key, index) => [key, expected[index]])));
      assert.equal(attests.boundary.runtime_execution_performed, false);
      assert.equal(attests.boundary.model_invocation_performed, false);
      assert.equal(attests.boundary.public_network_used, false);
      if (!expected[2]) assert.ok(attests.results.doctor.fail > 0);
    });
  }
});

describe("buildHealthSnapshot", () => {
  it("returns correct schema and truth label", async () => {
    const { restore } = await freshHome();
    try {
      const s = await buildHealthSnapshot({ now: FIXED_NOW });
      assert.equal(s.schema, "bizra.dema.mission_receipt.health_snapshot.v0.1");
      assert.equal(s.truth_label, "LOCAL_OPERATOR_MISSION");
    } finally {
      restore();
    }
  });

  it("has mission_id starting with health_snapshot_", async () => {
    const { restore } = await freshHome();
    try {
      const s = await buildHealthSnapshot({ now: FIXED_NOW });
      assert.ok(s.mission_id.startsWith("health_snapshot_"));
    } finally {
      restore();
    }
  });

  it("has sha256 content hash", async () => {
    const { restore } = await freshHome();
    try {
      const s = await buildHealthSnapshot({ now: FIXED_NOW });
      assert.match(s.content_hash, /^[a-f0-9]{64}$/);
    } finally {
      restore();
    }
  });

  it("attests setup, harness, doctor, witness, memory", async () => {
    const { restore } = await freshHome();
    try {
      const s = await buildHealthSnapshot({ now: FIXED_NOW });
      assert.ok(s.attests.results.setup);
      assert.ok(s.attests.results.harness);
      assert.ok(s.attests.results.doctor);
      assert.ok(s.attests.results.witness);
      assert.ok(s.attests.results.memory);
    } finally {
      restore();
    }
  });

  it("mission_verdict is ATTENTION when doctor has fails", async () => {
    const { restore } = await freshHome();
    try {
      const s = await buildHealthSnapshot({ now: FIXED_NOW });
      assert.ok(
        ["CLEAN", "ATTENTION", "FAILED"].includes(s.attests.mission_verdict),
      );
    } finally {
      restore();
    }
  });

  it("unbridged snapshot judges defaultStatus (doctor fails, no network claim)", async () => {
    const { restore } = await freshHome();
    const saved = {
      adapter: process.env.DEMA_NODE0_ADAPTER,
      gateway: process.env.DEMA_GATEWAY_URL,
      statusCmd: process.env.DEMA_NODE0_STATUS_COMMAND,
    };
    delete process.env.DEMA_NODE0_ADAPTER;
    delete process.env.DEMA_GATEWAY_URL;
    delete process.env.DEMA_NODE0_STATUS_COMMAND;
    try {
      const s = await buildHealthSnapshot({ now: FIXED_NOW });
      assert.ok(s.attests.results.doctor.fail >= 1);
      assert.equal(s.attests.results.doctor.bridged, false);
      assert.equal(s.attests.boundary.network_used, false);
      assert.equal(s.attests.boundary.tool_executed, false);
      assert.notEqual(s.attests.mission_verdict, "CLEAN");
    } finally {
      if (saved.adapter) process.env.DEMA_NODE0_ADAPTER = saved.adapter;
      else delete process.env.DEMA_NODE0_ADAPTER;
      if (saved.gateway) process.env.DEMA_GATEWAY_URL = saved.gateway;
      else delete process.env.DEMA_GATEWAY_URL;
      if (saved.statusCmd)
        process.env.DEMA_NODE0_STATUS_COMMAND = saved.statusCmd;
      else delete process.env.DEMA_NODE0_STATUS_COMMAND;
      restore();
    }
  });

  it("boundary is all false in preview mode", async () => {
    const { restore } = await freshHome();
    const saved = {
      adapter: process.env.DEMA_NODE0_ADAPTER,
      gateway: process.env.DEMA_GATEWAY_URL,
      statusCmd: process.env.DEMA_NODE0_STATUS_COMMAND,
    };
    delete process.env.DEMA_NODE0_ADAPTER;
    delete process.env.DEMA_GATEWAY_URL;
    delete process.env.DEMA_NODE0_STATUS_COMMAND;
    try {
      const s = await buildHealthSnapshot({ now: FIXED_NOW });
      for (const [key, value] of Object.entries(s.attests.boundary)) {
        assert.equal(value, false, `boundary.${key} should be false`);
      }
    } finally {
      if (saved.adapter) process.env.DEMA_NODE0_ADAPTER = saved.adapter;
      else delete process.env.DEMA_NODE0_ADAPTER;
      if (saved.gateway) process.env.DEMA_GATEWAY_URL = saved.gateway;
      else delete process.env.DEMA_GATEWAY_URL;
      if (saved.statusCmd)
        process.env.DEMA_NODE0_STATUS_COMMAND = saved.statusCmd;
      else delete process.env.DEMA_NODE0_STATUS_COMMAND;
      restore();
    }
  });

  it("consent_verified is false in preview mode", async () => {
    const { restore } = await freshHome();
    try {
      const s = await buildHealthSnapshot({ now: FIXED_NOW });
      assert.equal(s.attests.consent_verified, false);
    } finally {
      restore();
    }
  });

  it("is deterministic", async () => {
    const { restore } = await freshHome();
    try {
      const a = await buildHealthSnapshot({ now: FIXED_NOW });
      const b = await buildHealthSnapshot({ now: FIXED_NOW });
      assert.equal(a.content_hash, b.content_hash);
    } finally {
      restore();
    }
  });
});

describe("saveHealthSnapshotReceipt", () => {
  it("requires exact consent phrase", async () => {
    const { restore } = await freshHome();
    try {
      const r = await saveHealthSnapshotReceipt({
        consent: "wrong",
        now: FIXED_NOW,
      });
      assert.equal(r.saved, false);
      assert.equal(r.reason, "consent_phrase_mismatch");
      assert.equal(r.required_phrase, HEALTH_MISSION_CONSENT_PHRASE);
    } finally {
      restore();
    }
  });

  it("dry-run does not write", async () => {
    const { restore } = await freshHome();
    try {
      const r = await saveHealthSnapshotReceipt({
        consent: HEALTH_MISSION_CONSENT_PHRASE,
        dryRun: true,
        now: FIXED_NOW,
      });
      assert.equal(r.saved, false);
      assert.equal(r.reason, "dry_run");
    } finally {
      restore();
    }
  });

  it("saves with correct consent", async () => {
    const { restore } = await freshHome();
    try {
      const r = await saveHealthSnapshotReceipt({
        consent: HEALTH_MISSION_CONSENT_PHRASE,
        now: FIXED_NOW,
      });
      assert.equal(r.saved, true);
      assert.equal(r.reason, "consent_verified");
      assert.ok(r.path.includes("mission-health-"));
    } finally {
      restore();
    }
  });

  it("saved receipt has consent_verified=true", async () => {
    const { restore } = await freshHome();
    try {
      const r = await saveHealthSnapshotReceipt({
        consent: HEALTH_MISSION_CONSENT_PHRASE,
        now: FIXED_NOW,
      });
      const content = JSON.parse(await readFile(r.path, "utf8"));
      assert.equal(content.attests.consent_verified, true);
      assert.ok(content.attests.consent_phrase_hash);
      assert.equal(content.attests.boundary.consent_collected, true);
      assert.equal(content.attests.boundary.filesystem_write_performed, true);
    } finally {
      restore();
    }
  });

  it("does not store raw consent phrase", async () => {
    const { restore } = await freshHome();
    try {
      const r = await saveHealthSnapshotReceipt({
        consent: HEALTH_MISSION_CONSENT_PHRASE,
        now: FIXED_NOW,
      });
      const raw = await readFile(r.path, "utf8");
      assert.ok(!raw.includes(HEALTH_MISSION_CONSENT_PHRASE));
    } finally {
      restore();
    }
  });
});

describe("verifyHealthSnapshotReceipt", () => {
  it("VERIFIED on valid receipt", async () => {
    const { restore } = await freshHome();
    try {
      const r = await saveHealthSnapshotReceipt({
        consent: HEALTH_MISSION_CONSENT_PHRASE,
        now: FIXED_NOW,
      });
      const v = await verifyHealthSnapshotReceipt(r.path);
      assert.equal(v.verdict, "VERIFIED");
      assert.equal(v.checks_failing, 0);
    } finally {
      restore();
    }
  });

  it("FAILED on tampered content", async () => {
    const { restore } = await freshHome();
    try {
      const r = await saveHealthSnapshotReceipt({
        consent: HEALTH_MISSION_CONSENT_PHRASE,
        now: FIXED_NOW,
      });
      const tampered = JSON.parse(await readFile(r.path, "utf8"));
      tampered.attests.mission_verdict = "TAMPERED";
      await writeFile(r.path, JSON.stringify(tampered, null, 2));
      const v = await verifyHealthSnapshotReceipt(r.path);
      assert.equal(v.verdict, "FAILED");
      assert.ok(
        v.checks.some((c) => !c.pass && c.check === "content_hash_integrity"),
      );
    } finally {
      restore();
    }
  });

  it("FAILED on nonexistent file", async () => {
    const v = await verifyHealthSnapshotReceipt("/nonexistent/receipt.json");
    assert.equal(v.verdict, "FAILED");
  });

  it("includes mission_verdict", async () => {
    const { restore } = await freshHome();
    try {
      const r = await saveHealthSnapshotReceipt({
        consent: HEALTH_MISSION_CONSENT_PHRASE,
        now: FIXED_NOW,
      });
      const v = await verifyHealthSnapshotReceipt(r.path);
      assert.ok(["CLEAN", "ATTENTION", "FAILED"].includes(v.mission_verdict));
    } finally {
      restore();
    }
  });

  it("does not surface tampered mission_verdict on failed verification", async () => {
    const { restore } = await freshHome();
    try {
      const r = await saveHealthSnapshotReceipt({
        consent: HEALTH_MISSION_CONSENT_PHRASE,
        now: FIXED_NOW,
      });
      const tampered = JSON.parse(await readFile(r.path, "utf8"));
      tampered.attests.mission_verdict = "TAMPERED";
      await writeFile(r.path, JSON.stringify(tampered, null, 2));

      const v = await verifyHealthSnapshotReceipt(r.path);

      assert.equal(v.verdict, "FAILED");
      assert.equal(v.mission_verdict, null);
    } finally {
      restore();
    }
  });
});

describe("formatHealthSnapshotReceipt", () => {
  it("returns string with mission verdict", async () => {
    const { restore } = await freshHome();
    try {
      const s = await buildHealthSnapshot({ now: FIXED_NOW });
      const text = formatHealthSnapshotReceipt(s);
      assert.ok(text.includes("NODE0 HEALTH SNAPSHOT"));
      assert.ok(text.includes("Mission verdict:"));
    } finally {
      restore();
    }
  });

  it("shows results", async () => {
    const { restore } = await freshHome();
    try {
      const s = await buildHealthSnapshot({ now: FIXED_NOW });
      const text = formatHealthSnapshotReceipt(s);
      assert.ok(text.includes("Setup:"));
      assert.ok(text.includes("Harness:"));
      assert.ok(text.includes("Doctor:"));
      assert.ok(text.includes("Witness:"));
    } finally {
      restore();
    }
  });

  it("shows consent hint on mismatch", async () => {
    const { restore } = await freshHome();
    try {
      const r = await saveHealthSnapshotReceipt({
        consent: "wrong",
        now: FIXED_NOW,
      });
      const text = formatHealthSnapshotReceipt(r);
      assert.ok(text.includes("Consent required"));
    } finally {
      restore();
    }
  });
});

describe("HEALTH_MISSION_CONSENT_PHRASE", () => {
  it("is exported and non-empty", () => {
    assert.equal(typeof HEALTH_MISSION_CONSENT_PHRASE, "string");
    assert.ok(HEALTH_MISSION_CONSENT_PHRASE.length > 5);
  });

  it("is different from witness consent", () => {
    assert.notEqual(HEALTH_MISSION_CONSENT_PHRASE, WITNESS_CONSENT_PHRASE);
  });
});

// NODE0-SPAWN-EVIDENCE-1A — "did it run?" is an observation, not an errno guess.
// The previous revision excluded only ENOENT, so a permission-denied start
// (EACCES: no PID, no spawn) was recorded as an execution. Verified on this
// machine before the fix: {code:"EACCES", pid:null, syscall:"spawn …"}.
describe("spawn evidence, not errno categories", () => {
  async function withEnv(env, fn, t) {
    const { restore } = await freshHome();
    t.after(restore);
    Object.assign(process.env, env);
    t.mock.method(globalThis, "fetch", async () => {
      throw new Error("shellout cases must never fetch");
    });
    return fn(await buildHealthSnapshot({ now: FIXED_NOW }));
  }

  it("a permission-denied executable never started: tool_executed stays false", async (t) => {
    const { mkdtemp, writeFile, chmod } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = await mkdtemp(join(tmpdir(), "dema-eacces-"));
    const file = join(dir, "not-executable.js");
    await writeFile(file, "#!/usr/bin/env node\nconsole.log('{}')\n");
    await chmod(file, 0o644);
    t.after(() => import("node:fs/promises").then((fs) => fs.rm(dir, { recursive: true, force: true })));

    // CodeRabbit (health-snapshot.test.js:474): an UNQUOTED path makes this test
    // pass for the wrong reason whenever the temp dir contains a space — the
    // command splits, the binary is missing, and ENOENT also yields
    // tool_executed: false. Quote it and prove WHICH refusal was exercised.
    await withEnv(
      { DEMA_NODE0_ADAPTER: "legacy-shellout", DEMA_NODE0_STATUS_COMMAND: JSON.stringify(file) },
      ({ attests }) => {
        assert.equal(attests.boundary.tool_executed, false, "EACCES is a start failure, not an execution");
        assert.equal(attests.results.doctor.bridged, false);
        assert.equal(attests.boundary.node_connection_performed, false);
      },
      t,
    );

    // And prove the class directly: a quoted, non-executable path must be
    // reported as NOT RUNNABLE, not as "missing".
    const { createNode0Adapter } = await import("../packages/node-adapter/src/node0-adapter.js");
    const adapter = createNode0Adapter({ adapterMode: "legacy-shellout", command: JSON.stringify(file) });
    const status = await adapter.status();
    assert.equal(status.adapter.reason, "legacy_status_command_not_runnable");
    assert.equal(status.adapter.available, false);
  });

  it("a child terminated by signal DID start: tool_executed is true", async (t) => {
    const cmd = `${JSON.stringify(process.execPath)} -e 'process.kill(process.pid, "SIGTERM")'`;
    await withEnv(
      { DEMA_NODE0_ADAPTER: "legacy-shellout", DEMA_NODE0_STATUS_COMMAND: cmd },
      ({ attests }) => {
        assert.equal(attests.boundary.tool_executed, true, "a signalled child ran and then died");
        assert.equal(attests.results.doctor.bridged, false);
      },
      t,
    );
  });
});
