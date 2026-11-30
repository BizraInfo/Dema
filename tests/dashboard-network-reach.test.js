// DASHBOARD-NETWORK-REACH-1A — the `dashboard` row declares `network`, so the
// reach it claims must be pinned by a test that exercises the declaration.
//
// PR #524 review (Greptile) caught this row being narrowed to `local_write` on a
// scan that looked for `fetch`/`http` and therefore missed two facts at
// apps/cli/src/commands/dashboard.js: `createNode0Adapter()` is constructed at
// module scope (line 7) and `statusWithLocalIdentity(adapter)` is awaited before
// the dashboard HTML is written (line 51). With DEMA_NODE0_ADAPTER=gateway-http
// and DEMA_GATEWAY_URL set, that is five HTTP requests to the gateway.
//
// This test is structural on purpose: it needs no server, no browser, no clock
// and no DEMA_HOME, and it fails loudly if the reach is removed (in which case
// the matrix row must stop declaring `network`).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CLI_CONSENT_MATRIX_ENTRIES } from "../packages/core/src/cli-consent-matrix-entries.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dashboardSource = readFileSync(join(root, "apps/cli/src/commands/dashboard.js"), "utf8");

function dashboardRow() {
  const rows = CLI_CONSENT_MATRIX_ENTRIES.filter((row) => row.command === "dashboard");
  assert.equal(rows.length, 1, "the matrix must carry exactly one `dashboard` row");
  return rows[0];
}

test("the dashboard row declares the network reach its code performs", () => {
  assert.ok(
    dashboardRow().risk_levels.includes("network"),
    "dashboard calls the Node0 adapter for status; the row must declare `network`",
  );
  assert.ok(dashboardRow().risk_levels.includes("local_write"), "it also writes a temporary HTML file");
  assert.ok(dashboardRow().risk_levels.includes("read_only"), "and it reads the packaged dashboard template");
});

test("dashboard constructs a Node0 adapter at module scope", () => {
  assert.match(dashboardSource, /import \{ createNode0Adapter \} from "..\/..\/..\/..\/packages\/node-adapter\/src\/node0-adapter\.js";/);
  assert.match(dashboardSource, /^const adapter = createNode0Adapter\(\);/m, "the adapter is module-scope, so any command invocation uses it");
});

test("the status call happens BEFORE anything is rendered or launched", () => {
  const statusAt = dashboardSource.indexOf("statusWithLocalIdentity(adapter)");
  const writeAt = dashboardSource.indexOf("writeFileSync(openPath");
  const templateAt = dashboardSource.indexOf("readFileSync(htmlPath");
  assert.ok(statusAt > -1, "dashboard must ask the adapter for status");
  assert.ok(writeAt > -1, "dashboard must write the rendered file");
  assert.ok(templateAt > -1, "dashboard must read the template");
  assert.ok(
    statusAt < writeAt,
    "the network reach precedes the write; a write-first ordering would make this claim wrong",
  );
});

test("the row's declared evidence test is this file, and it exists", () => {
  const refs = dashboardRow().test_refs;
  assert.ok(
    refs.includes("tests/dashboard-network-reach.test.js"),
    `the row must cite this test as evidence, got ${JSON.stringify(refs)}`,
  );
  for (const rel of refs) {
    assert.doesNotThrow(() => readFileSync(join(root, rel), "utf8"), `${rel} must exist`);
  }
});
