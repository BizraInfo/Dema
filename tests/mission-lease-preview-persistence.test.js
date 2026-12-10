import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildMissionLeaseCard } from "../packages/genesis/src/urp0-kernel.js";
import { sha256CanonicalJsonV1 } from "../packages/canon/src/sha256-canonical-json-v1.js";
import { admissionCard, admitHuman0, missionConsentCard } from "../scripts/genesis/urp0-runtime.mjs";
import { loadEvents } from "../scripts/genesis/urp0-store.mjs";

const prompt = "Write one concise sentence welcoming me to my local-first workspace.";

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), "dema-lease-preview-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const state = join(base, "urp0");
  const workspace = join(base, "work");
  const previews = join(base, ".node0-campaign", "task-118-test", "artifacts", "mission-previews");
  mkdirSync(workspace, { recursive: true });
  mkdirSync(previews, { recursive: true });
  writeFileSync(join(workspace, "sample.txt"), "synthetic user work\n");
  const now = new Date().toISOString();
  assert.equal(admitHuman0(state, { phrase: admissionCard().required_phrase, now_iso: now }).ok, true);
  const missionId = "task-118-preview-fixture";
  const { contract_hash } = missionConsentCard(state, { root: workspace, mission_id: missionId, now_iso: now });
  const plan = {
    mission_id: missionId,
    scope: "One local First Light inference using only the two listed loopback routes.",
    definition_of_done: "Persist the exact preview, then admit it only against its bound journal head.",
    workspace_paths: [workspace],
    allowed_local_models: ["llamacpp/gemma4-12b", "ollama/qwen3:4b"],
    max_model_calls: 2,
    ttl_seconds: 900,
    expires_at: new Date(Date.now() + 900_000).toISOString(),
    steps: [
      { id: "inventory", role: "DEMA", path: workspace, contract_hash },
      { id: "llamacpp-primary", role: "PAT", model: "llamacpp/gemma4-12b",
        endpoint: "http://127.0.0.1:8080", prompt, route_group: "first-light", timeout_ms: 60000 },
      { id: "ollama-fallback", role: "PAT", model: "ollama/qwen3:4b",
        endpoint: "http://127.0.0.1:11434", prompt, route_group: "first-light", timeout_ms: 60000 },
      { id: "verify", role: "SAT" },
    ],
  };
  assert.ok(buildMissionLeaseCard(plan));
  return { base, state, workspace, previews, plan };
}

test("mission lease preview persists its complete proposal before displaying a GO phrase", (t) => {
  const f = fixture(t);
  const output = JSON.parse(execFileSync(process.execPath, [
    "apps/cli/src/index.js", "mission", "lease-preview",
    "--plan-json", JSON.stringify(f.plan),
    "--state-root", f.state,
    "--persist-dir", f.previews,
    "--campaign-id", "task-118-test",
    "--source-revision", "8f7e84f9e7df0d58bc1ee3fc95bbb3b4c1e119dd",
    "--candidate-patch-sha256", "3".repeat(64),
  ], { encoding: "utf8" }));

  assert.equal(output.preview_only, true);
  assert.equal(typeof output.preview_path, "string");
  const persisted = JSON.parse(readFileSync(output.preview_path, "utf8"));
  assert.deepEqual(persisted.body, output.body);
  assert.equal(persisted.lease_id, output.lease_id);
  assert.equal(persisted.required_phrase, output.required_phrase);
  const { preview_commitment, ...committed } = persisted;
  assert.equal(preview_commitment, sha256CanonicalJsonV1(committed));

  const reload = `import {grantMissionLease,readMissionLease} from ${JSON.stringify(
    new URL("../scripts/genesis/urp0-runtime.mjs", import.meta.url).href)};
    const [state,path,phrase,id]=process.argv.slice(1);
    const grant=grantMissionLease(state,{previewPath:path,phrase});
    const lease=grant.ok?readMissionLease(state,id):null;
    console.log(JSON.stringify({grant_ok:grant.ok,lease}));`;
  const reloaded = JSON.parse(execFileSync(process.execPath,
    ["--input-type=module", "-e", reload, f.state, output.preview_path, output.required_phrase, output.lease_id],
    { encoding: "utf8" }));
  assert.equal(reloaded.grant_ok, true);
  assert.deepEqual(reloaded.lease.record.body, persisted.body);
  assert.deepEqual(reloaded.lease.record.body.steps.filter(({ role }) => role === "PAT").map((step) => ({
    model: step.model, endpoint: step.endpoint, timeout_ms: step.timeout_ms, prompt: step.prompt,
  })), [
    { model: "llamacpp/gemma4-12b", endpoint: "http://127.0.0.1:8080", timeout_ms: 60000, prompt },
    { model: "ollama/qwen3:4b", endpoint: "http://127.0.0.1:11434", timeout_ms: 60000, prompt },
  ]);
  assert.equal(loadEvents(f.state).some(({ kind }) => kind === "MISSION_PERMIT_DISPATCHED"), false);
});
