import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { buildMissionLeaseCard, buildMissionLeasePreview } from "../packages/genesis/src/urp0-kernel.js";
import { sha256CanonicalJsonV1 } from "../packages/canon/src/sha256-canonical-json-v1.js";
import {
  checkMissionLeaseGrant, evaluateMissionLeaseStep, MISSION_LEASE_POLICY, normalizeMissionLeasePlan,
} from "../packages/core/src/autopilot-lease-precedence.js";
import { appendEvent, appendMissionLeaseEvent, loadEvents, reconstruct } from "../scripts/genesis/urp0-store.mjs";
import {
  admissionCard, admitHuman0, grantMissionLease, missionConsentCard, readMissionLease,
  revokeMissionLease, runMissionLease, readVerifiedMissionLeaseInventory,
} from "../scripts/genesis/urp0-runtime.mjs";

const asyncNode = promisify(execFile);
const store = new URL("../scripts/genesis/urp0-store.mjs", import.meta.url).href;
const runtime = new URL("../scripts/genesis/urp0-runtime.mjs", import.meta.url).href;
const synthetic = "Suggest one way to review a local metadata inventory.";

function fixture(t, { modelCalls = 1, secondModel = false, demaHomeLayout = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), "dema-lease-candidate-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const state = demaHomeLayout ? join(base, "genesis", "urp0") : join(base, "urp0");
  const workspace = join(base, "work");
  const previews = join(base, ".node0-campaign", "task-118-test", "artifacts", "mission-previews");
  mkdirSync(workspace);
  mkdirSync(previews, { recursive: true });
  writeFileSync(join(workspace, "sample.txt"), "synthetic user work\n");
  const time = new Date().toISOString();
  const init = admitHuman0(state, { phrase: admissionCard().required_phrase, now_iso: time });
  assert.equal(init.ok, true, JSON.stringify(init));
  const mission_id = "scoped-qualification";
  const { contract_hash } = missionConsentCard(state, { root: workspace, mission_id, now_iso: time });
  const pat = { id: "suggestion", role: "PAT", model: "llamacpp/gemma4-12b", endpoint: "http://127.0.0.1:8080", prompt: synthetic, route_group: "first-light" };
  const plan = {
    mission_id, scope: "Inspect workspace metadata and make a suggestion",
    definition_of_done: "Recovered result and SAT-5 receipt for the inventory, with a labeled suggestion",
    workspace_paths: [workspace], allowed_local_models: [pat.model],
    max_model_calls: modelCalls, ttl_seconds: 60,
    expires_at: new Date(Date.now() + 59_000).toISOString(),
    steps: [{ id: "inventory", role: "DEMA", path: workspace, contract_hash }, pat,
      ...(secondModel ? [{ ...pat, id: "second-suggestion" }] : []), { id: "verify", role: "SAT" }],
  };
  return { base, state, workspace, previews, plan, card: buildMissionLeaseCard(plan) };
}

function persistPreview({ state, plan, previews }, previewPlan = plan, options = {}) {
  const { replay } = reconstruct(state);
  assert.equal(replay.ok, true);
  const createdAt = options.createdAt ?? new Date().toISOString();
  const preview = buildMissionLeasePreview(previewPlan, {
    expectedJournal: {
      state_root_path: realpathSync(state),
      seq: replay.state.head.seq,
      event_id: replay.state.head.event_id,
      state_root: replay.state_root,
    },
    sourceBinding: {
      campaign_id: "task-118-test",
      source_revision: "8f7e84f9e7df0d58bc1ee3fc95bbb3b4c1e119dd",
      candidate_patch_sha256: "3".repeat(64),
      campaign_artifacts_dir: realpathSync(previews),
    },
    ...options,
  });
  if (!preview) return null;
  const path = join(previews, `${preview.body.mission_id}-${preview.preview_commitment.slice(7)}.json`);
  writeFileSync(path, JSON.stringify(preview), { flag: "wx", mode: 0o600 });
  return { preview, path };
}

function grant({ state, plan, card, previews }) {
  const persisted = persistPreview({ state, plan, previews });
  assert.ok(persisted, "test mission preview must be valid");
  const granted = grantMissionLease(state, { previewPath: persisted.path, phrase: card.required_phrase });
  assert.equal(granted.ok, true, JSON.stringify(granted.blocked_by));
  return granted.replay.state.head.event_id;
}

function permit(state, lease_id, step_id) {
  const result = appendMissionLeaseEvent(state, "MISSION_PERMIT_ISSUED", { lease_id, step_id });
  assert.equal(result.ok, true, JSON.stringify(result.blocked_by));
  const { permit_id } = result.replay.state.mission_leases[lease_id].permits[step_id];
  return { lease_id, step_id, permit_id };
}

test("lease policy helpers reject malformed plans, grants, and execution state", (t) => {
  const f = fixture(t);
  assert.equal(normalizeMissionLeasePlan(null), null);

  const invalidId = structuredClone(f.plan);
  invalidId.steps[0].id = "invalid step id";
  assert.equal(normalizeMissionLeasePlan(invalidId), null);

  const invalidTimeout = structuredClone(f.plan);
  invalidTimeout.steps[1].timeout_ms = 999;
  assert.equal(normalizeMissionLeasePlan(invalidTimeout), null);

  assert.equal(normalizeMissionLeasePlan({ ...f.plan, authorization_phrase: " " }), null);
  const authorizedPlan = normalizeMissionLeasePlan({ ...f.plan, authorization_phrase: f.card.required_phrase });
  assert.equal(authorizedPlan.authorization_phrase, f.card.required_phrase);

  const withinWindow = Date.parse(f.card.body.expires_at) - 1;
  assert.equal(checkMissionLeaseGrant(f.card, f.card.required_phrase, withinWindow), null);
  assert.equal(checkMissionLeaseGrant(f.card, "GO: wrong scope", withinWindow),
    "exact_mission_lease_consent_required");
  assert.equal(checkMissionLeaseGrant(f.card, f.card.required_phrase, Date.parse(f.card.body.expires_at)),
    "invalid_mission_lease_window");

  const nowMs = Date.now();
  const record = {
    policy: MISSION_LEASE_POLICY,
    revoked_at: null,
    body: {
      expires_at: new Date(nowMs + 60_000).toISOString(),
      steps: [{ id: "suggestion", role: "PAT" }],
      max_model_calls: 1,
    },
    granted_at: new Date(nowMs - 1_000).toISOString(),
    model_calls_reserved: 0,
  };
  assert.equal(evaluateMissionLeaseStep(null, "suggestion", nowMs), "mission_lease_revoked_or_unknown");
  assert.equal(evaluateMissionLeaseStep({ ...record, policy: "stale" }, "suggestion", nowMs),
    "mission_lease_policy_stale");
  assert.equal(evaluateMissionLeaseStep({
    ...record,
    body: { ...record.body, expires_at: new Date(nowMs - 1).toISOString() },
  }, "suggestion", nowMs), "mission_lease_expired_or_clock_invalid");
  assert.equal(evaluateMissionLeaseStep(record, "missing", nowMs), "mission_step_out_of_scope");
  assert.equal(evaluateMissionLeaseStep(record, "suggestion", nowMs), null);
});

test("one bound operator grant carries a real inventory, PAT fixture suggestion and SAT-5 readback", async (t) => {
  const f = fixture(t);
  const persisted = persistPreview(f);
  assert.equal(grantMissionLease(f.state, { previewPath: persisted.path, phrase: "GO: a different mission" }).ok, false);
  const altered = persistPreview(f, { ...f.plan, definition_of_done: "altered" });
  assert.equal(grantMissionLease(f.state, { previewPath: altered.path, phrase: f.card.required_phrase }).ok, false);
  assert.equal(loadEvents(f.state).some(({ kind }) => kind === "MISSION_LEASE_GRANTED"), false);
  grant(f);
  let calls = 0;
  const fetchImpl = async (url, init) => {
    calls++;
    assert.equal(url, "http://127.0.0.1:8080/v1/chat/completions");
    assert.equal(init.redirect, "error");
    assert.deepEqual(JSON.parse(init.body).messages, [{ role: "user", content: synthetic }]);
    return new Response(JSON.stringify({ choices: [{ message: { content: "Review the metadata totals." } }] }), { status: 200 });
  };
  const done = await runMissionLease(f.state, f.card.lease_id, { fetchImpl });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.deepEqual(done.results.map((x) => x.role), ["DEMA", "PAT", "SAT"]);
  assert.equal(calls, 1);
  assert.equal(done.results[2].inventories_verified, 1);
  const events = loadEvents(f.state);
  assert.equal(events.filter(({ kind }) => kind === "MISSION_LEASE_GRANTED").length, 1);
  assert.equal(events.filter(({ kind }) => kind === "SAT_JUDGMENT_RECORDED").length, 1);
  assert.equal(events.find(({ kind }) => kind === "MISSION_AUTHORIZED").payload.exact_phrase_matched, false);
  const recover = `import {runMissionLease} from ${JSON.stringify(runtime)};
    const [state,id]=process.argv.slice(1);
    console.log(JSON.stringify(await runMissionLease(state,id,
      {fetchImpl:()=>{throw new Error("fresh process attempted a second call");}})));`;
  const rerun = JSON.parse(execFileSync(process.execPath,
    ["--input-type=module", "-e", recover, f.state, f.card.lease_id], { encoding: "utf8" }));
  assert.equal(rerun.ok, true);
  assert.deepEqual(rerun.results, done.results);
  assert.equal(calls, 1);
  assert.deepEqual(loadEvents(f.state), events);
});

test("settled inventory readback binds the result to the exact root and rejects changed evidence", async (t) => {
  const f = fixture(t, { modelCalls: 0 });
  f.plan.allowed_local_models = [];
  f.plan.steps = f.plan.steps.filter(({ role }) => role !== "PAT");
  f.card = buildMissionLeaseCard(f.plan);
  grant(f);
  const done = await runMissionLease(f.state, f.card.lease_id, {
    fetchImpl: () => assert.fail("metadata inventory cannot invoke a model"),
  });
  assert.equal(done.ok, true, JSON.stringify(done));
  const before = loadEvents(f.state);
  const options = { inventoryStepId: "inventory", readbackStepId: "verify", root: f.workspace };
  const read = (overrides) => readVerifiedMissionLeaseInventory(f.state, f.plan.mission_id, { ...options, ...overrides });
  const measured = read();
  assert.equal(measured.ok, true, JSON.stringify(measured));
  assert.equal(measured.result.counts.files, 1);
  assert.match(measured.receiptHash, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(read({ root: f.base }).blocked_by, ["receipt_or_result_binding_mismatch"]);
  const attempt = readMissionLease(f.state, f.card.lease_id).record.permits.inventory.permit_id;
  assert.match(attempt, /^sha256:[0-9a-f]{64}$/);
  writeFileSync(join(f.state, "artifacts", `mission-result-${attempt}.json`), "{}");
  assert.deepEqual(read().blocked_by, ["receipt_or_result_binding_mismatch"]);
  assert.deepEqual(loadEvents(f.state), before);
});

test("a lease-bound output cap reaches both protocols and requires usage within the cap", async (t) => {
  const routes = [["llamacpp", "gemma4-12b", 8080, 192], ["ollama", "qwen3:4b", 11434, 193],
    ["ollama", "qwen3:4b", 11434, undefined]];
  for (const [provider, model, port, reportedTokens] of routes) {
    const f = fixture(t);
    const route = f.plan.steps[1];
    Object.assign(route, { model: `${provider}/${model}`, endpoint: `http://127.0.0.1:${port}`, max_output_tokens: 192 });
    f.plan.allowed_local_models = [route.model];
    f.card = buildMissionLeaseCard(f.plan);
    assert.ok(f.card, "the lease binds a finite output cap");
    const changed = structuredClone(f.plan);
    changed.steps[1].max_output_tokens = 193;
    const altered = persistPreview(f, changed);
    assert.equal(grantMissionLease(f.state, { previewPath: altered.path, phrase: f.card.required_phrase }).ok, false);
    changed.steps[1].max_output_tokens = -1;
    assert.equal(normalizeMissionLeasePlan(changed), null);
    grant(f);

    let calls = 0;
    const result = await runMissionLease(f.state, f.card.lease_id, { fetchImpl: async (url, init) => {
      calls++;
      const body = JSON.parse(init.body);
      if (provider === "llamacpp") {
        assert.equal(url, `${route.endpoint}/v1/chat/completions`);
        assert.equal(body.max_tokens, 192);
        return new Response(JSON.stringify({
          choices: [{ message: { content: "Review the inventory totals." } }],
          usage: { completion_tokens: reportedTokens },
        }));
      }
      assert.equal(url, `${route.endpoint}/api/generate`);
      assert.equal(body.options.num_predict, 192);
      return new Response(JSON.stringify({ response: "Review the inventory totals.", eval_count: reportedTokens }));
    } });
    assert.equal(calls, 1);
    if (provider === "llamacpp") {
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.deepEqual(result.results.map(({ role }) => role), ["DEMA", "PAT", "SAT"]);
    } else {
      assert.equal(result.ok, false);
      assert.deepEqual(result.blocked_by, ["OUTCOME_UNCERTAIN", "mission_pat_completion_not_verified"]);
      assert.equal(result.route_diagnostic.reason_code, "output_token_budget_unverified");
      assert.equal(result.automatic_retry, false);
      const reread = await runMissionLease(f.state, f.card.lease_id, { fetchImpl: () => assert.fail("retried") });
      assert.deepEqual(reread.blocked_by, ["OUTCOME_UNCERTAIN"]);
    }
  }
});

test("scope and clock checks hold before effect or permit debit", async (t) => {
  const f = fixture(t, { modelCalls: 0 });
  assert.equal(buildMissionLeaseCard({ ...f.plan, workspace_paths: [join(f.workspace, "../other")] }), null);
  const changed = { ...f.plan, steps: f.plan.steps.map((step) => step.role === "PAT" ? { ...step, model: "ollama/unapproved" } : step) };
  assert.equal(buildMissionLeaseCard(changed), null);
  const remote = { ...f.plan, steps: f.plan.steps.map((step) => step.role === "PAT"
    ? { ...step, endpoint: "https://api.openai.com" } : step) };
  assert.equal(buildMissionLeaseCard(remote), null);
  const expired = { ...f.plan, expires_at: "2020-01-01T00:00:30.000Z" };
  const oldPreview = persistPreview(f, expired, {
    createdAt: "2020-01-01T00:00:00.000Z",
    nowMs: Date.parse("2020-01-01T00:00:00.000Z"),
  });
  assert.ok(oldPreview);
  assert.deepEqual(grantMissionLease(f.state, {
    previewPath: oldPreview.path, phrase: oldPreview.preview.required_phrase,
  }).blocked_by, ["mission_lease_preview_expired_or_body_mismatch"]);
  grant(f);
  assert.deepEqual(appendMissionLeaseEvent(f.state, "MISSION_PERMIT_ISSUED", { lease_id: f.card.lease_id, step_id: "foreign" }).blocked_by, ["mission_step_out_of_scope"]);
  assert.deepEqual(appendMissionLeaseEvent(f.state, "MISSION_PERMIT_ISSUED", { lease_id: f.card.lease_id, step_id: "suggestion" }).blocked_by, ["budget_exhausted"]);
  assert.deepEqual(appendEvent(f.state, "MISSION_PERMIT_ISSUED", { lease_id: f.card.lease_id }).blocked_by, ["mission_store_authority_required"]);
  renameSync(f.workspace, join(f.workspace, "../replacement"));
  symlinkSync(join(f.workspace, "../replacement"), f.workspace, "dir");
  const rejected = await runMissionLease(f.state, f.card.lease_id, {
    fetchImpl: () => assert.fail("no model dispatch permitted"),
  });
  assert.equal(rejected.ok, false);
  assert.equal(loadEvents(f.state).some(({ kind }) => kind === "MISSION_PERMIT_DISPATCHED"), false);
});

test("a failover group cannot contain the same provider/model route twice", async (t) => {
  const f = fixture(t, { modelCalls: 2, secondModel: true });
  assert.equal(buildMissionLeaseCard(f.plan), null);
  assert.equal(grantMissionLease(f.state, { previewPath: join(f.previews, "missing.json"), phrase: "GO: invalid duplicate route" }).ok, false);
  let calls = 0;
  const result = await runMissionLease(f.state, "invalid-duplicate-route", { fetchImpl: async () => { calls++; } });
  assert.equal(result.ok, false);
  assert.equal(calls, 0);
});

test("failover routes must be contiguous so unrelated work cannot run between attempts", async (t) => {
  const f = fixture(t, { modelCalls: 2, secondModel: true });
  f.plan.allowed_local_models.push("ollama/qwen3:4b");
  f.plan.steps = f.plan.steps.map((step) => step.id === "second-suggestion"
    ? { ...step, model: "ollama/qwen3:4b", endpoint: "http://127.0.0.1:11434" } : step);
  const inventory = f.plan.steps[0];
  f.plan.steps.splice(2, 0, { ...inventory, id: "inventory-between-routes" });
  f.card = buildMissionLeaseCard(f.plan);
  assert.equal(f.card, null);
  assert.equal(grantMissionLease(f.state, { previewPath: join(f.previews, "missing.json"), phrase: "GO: interleaved routes" }).ok, false);
  let calls = 0;
  const result = await runMissionLease(f.state, "interleaved-routes", { fetchImpl: async () => { calls++; } });
  assert.equal(result.ok, false);
  assert.equal(calls, 0);
});

test("a known 401 refusal proceeds to the next authorized model route", async (t) => {
  const f = fixture(t, { modelCalls: 2, secondModel: true });
  f.plan.allowed_local_models.push("ollama/qwen3:4b");
  f.plan.steps = f.plan.steps.map((step) => step.id === "second-suggestion"
    ? { ...step, model: "ollama/qwen3:4b", endpoint: "http://127.0.0.1:11434" }
    : step);
  f.card = buildMissionLeaseCard(f.plan);
  grant(f);
  const attemptedUrls = [];
  const result = await runMissionLease(f.state, f.card.lease_id, {
    fetchImpl: async (url, init) => {
      attemptedUrls.push({ url: String(url), body: JSON.parse(init.body) });
      if (attemptedUrls.length === 1) return new Response("", { status: 401 });
      return new Response(JSON.stringify({ response: "Synthetic answer." }),
        { status: 200 });
    },
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(attemptedUrls.map(({ url }) => url), [
    "http://127.0.0.1:8080/v1/chat/completions",
    "http://127.0.0.1:11434/api/generate",
  ]);
  assert.equal(attemptedUrls[0].url, `${result.route_attempts[0].base_url}/v1/chat/completions`);
  assert.equal(attemptedUrls[1].url, `${result.route_attempts[1].base_url}/api/generate`);
  assert.equal(attemptedUrls[0].body.model, result.route_attempts[0].model);
  assert.equal(attemptedUrls[1].body.model, result.route_attempts[1].model);
  assert.equal(result.requested_preferred_route.provider, "llamacpp");
  assert.equal(result.requested_preferred_route.port, 8080);
  assert.deepEqual(result.route_attempts.map(({ classification, provider, reason_code, http_status }) =>
    ({ classification, provider, reason_code, http_status })), [
    { classification: "PRE_EFFECT_ROUTE_REJECTED", provider: "llamacpp", reason_code: "http_status_401", http_status: 401 },
    { classification: "COMPLETION_VERIFIED", provider: "ollama", reason_code: "completed", http_status: 200 },
  ]);
  assert.deepEqual(result.fulfilled_by_route, {
    provider: "ollama", base_url: "http://127.0.0.1:11434", port: 11434,
    model: "qwen3:4b", response_sha256: result.route_attempts[1].response_sha256,
    receipt_hash: result.route_attempts[1].receipt_hash,
  });
  assert.match(result.fulfilled_by_route.response_sha256, /^[a-f0-9]{64}$/);
  assert.equal(result.fulfilled_by_route.response_sha256,
    createHash("sha256").update("Synthetic answer.", "utf8").digest("hex"));
  assert.match(result.fulfilled_by_route.receipt_hash, /^sha256:[a-f0-9]{64}$/);
  assert.equal(loadEvents(f.state).filter(({ kind }) => kind === "MISSION_LEASE_GRANTED").length, 1);
  assert.equal(readMissionLease(f.state, f.card.lease_id).record.model_calls_reserved, 2);
  const refusal = loadEvents(f.state).find(({ kind, payload }) =>
    kind === "MISSION_PERMIT_SETTLED" && payload.step_id === "suggestion");
  assert.equal(refusal.payload.outcome, "PRE_EFFECT_ROUTE_REJECTED");
  const replay = `import {runMissionLease} from ${JSON.stringify(runtime)};
    const [state,id]=process.argv.slice(1);
    const result=await runMissionLease(state,id,{fetchImpl:async()=>{throw new Error("unexpected redispatch");}});
    console.log(JSON.stringify(result));`;
  const persisted = JSON.parse(execFileSync(process.execPath,
    ["--input-type=module", "-e", replay, f.state, f.card.lease_id], { encoding: "utf8" }));
  assert.equal(persisted.ok, true, JSON.stringify(persisted));
  assert.deepEqual(persisted.route_attempts.map(({ classification }) => classification),
    ["PRE_EFFECT_ROUTE_REJECTED", "COMPLETION_VERIFIED"]);
  assert.equal(persisted.fulfilled_by_route.model, "qwen3:4b");
});

test("an exact mission grant can qualify Unsloth on its first compatible inference", async (t) => {
  const f = fixture(t);
  f.plan.allowed_local_models = ["unsloth/qwen3:4b"];
  f.plan.steps = f.plan.steps.map((step) => step.role === "PAT"
    ? { ...step, model: "unsloth/qwen3:4b", endpoint: "http://127.0.0.1:8888" } : step);
  f.card = buildMissionLeaseCard(f.plan);
  assert.ok(f.card);
  grant(f);
  let calls = 0;
  const result = await runMissionLease(f.state, f.card.lease_id, { fetchImpl: async (url, init) => {
    calls++;
    assert.equal(String(url), "http://127.0.0.1:8888/v1/chat/completions");
    assert.equal(JSON.parse(init.body).model, "qwen3:4b");
    return new Response(JSON.stringify({ choices: [{ message: { content: "Unsloth API responded." } }] }), { status: 200 });
  } });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(calls, 1);
  assert.equal(result.fulfilled_by_route.provider, "unsloth");
  assert.equal(result.fulfilled_by_route.model, "qwen3:4b");
});

test("all refused routes stop with an ordered diagnostic and no SAT completion", async (t) => {
  const f = fixture(t, { modelCalls: 2, secondModel: true });
  f.plan.allowed_local_models.push("ollama/qwen3:4b");
  f.plan.steps = f.plan.steps.map((step) => step.id === "second-suggestion"
    ? { ...step, model: "ollama/qwen3:4b", endpoint: "http://127.0.0.1:11434" } : step);
  f.card = buildMissionLeaseCard(f.plan);
  grant(f);
  let calls = 0;
  const exhausted = await runMissionLease(f.state, f.card.lease_id, { fetchImpl: async () => {
    calls++;
    return new Response("", { status: 401 });
  } });
  assert.equal(exhausted.ok, false);
  assert.deepEqual(exhausted.blocked_by, ["ROUTE_POOL_EXHAUSTED"]);
  assert.deepEqual(exhausted.route_attempts.map(({ provider, http_status }) => ({ provider, http_status })), [
    { provider: "llamacpp", http_status: 401 }, { provider: "ollama", http_status: 401 },
  ]);
  assert.equal(exhausted.fulfilled_by_route, null);
  assert.equal(calls, 2);
  assert.equal(loadEvents(f.state).some(({ kind, payload }) => kind === "MISSION_PERMIT_DISPATCHED"
    && payload?.step_id === "verify"), false);
});

test("a refusal cannot consume more than the granted model-call budget", async (t) => {
  const f = fixture(t, { modelCalls: 1, secondModel: true });
  f.plan.allowed_local_models.push("ollama/qwen3:4b");
  f.plan.steps = f.plan.steps.map((step) => step.id === "second-suggestion"
    ? { ...step, model: "ollama/qwen3:4b", endpoint: "http://127.0.0.1:11434" } : step);
  f.card = buildMissionLeaseCard(f.plan);
  grant(f);
  let calls = 0;
  const result = await runMissionLease(f.state, f.card.lease_id, { fetchImpl: async () => {
    calls++;
    return new Response("", { status: 401 });
  } });
  assert.equal(result.ok, false);
  assert.deepEqual(result.blocked_by, ["budget_exhausted"]);
  assert.equal(calls, 1);
  assert.deepEqual(result.route_attempts.map(({ provider }) => provider), ["llamacpp"]);
  assert.equal(readMissionLease(f.state, f.card.lease_id).record.model_calls_reserved, 1);
});

test("successful preferred route skips remaining alternatives and uncertain completion never retries", async (t) => {
  const f = fixture(t, { modelCalls: 2, secondModel: true });
  f.plan.allowed_local_models.push("ollama/qwen3:4b");
  f.plan.steps = f.plan.steps.map((step) => step.id === "second-suggestion"
    ? { ...step, model: "ollama/qwen3:4b", endpoint: "http://127.0.0.1:11434" } : step);
  f.card = buildMissionLeaseCard(f.plan);
  grant(f);
  let calls = 0;
  const done = await runMissionLease(f.state, f.card.lease_id, { fetchImpl: async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ message: { content: "Preferred route answer." } }] }), { status: 200 });
  } });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(calls, 1);
  assert.deepEqual(done.route_attempts.map(({ provider }) => provider), ["llamacpp"]);
  assert.deepEqual(done.results.map(({ route_skipped }) => route_skipped).filter(Boolean), [true]);
  assert.equal(readMissionLease(f.state, f.card.lease_id).record.skipped_steps["second-suggestion"].reason_code,
    "preferred_route_completed");

  const uncertain = fixture(t, { modelCalls: 2, secondModel: true });
  uncertain.plan.allowed_local_models.push("ollama/qwen3:4b");
  uncertain.plan.steps = uncertain.plan.steps.map((step) => step.id === "second-suggestion"
    ? { ...step, model: "ollama/qwen3:4b", endpoint: "http://127.0.0.1:11434" } : step);
  uncertain.card = buildMissionLeaseCard(uncertain.plan);
  grant(uncertain);
  let uncertainCalls = 0;
  const stopped = await runMissionLease(uncertain.state, uncertain.card.lease_id, { fetchImpl: async () => {
    uncertainCalls++;
    const error = new Error("response lost after dispatch");
    error.name = "AbortError";
    throw error;
  } });
  assert.deepEqual(stopped.blocked_by, ["OUTCOME_UNCERTAIN", "mission_pat_completion_not_verified"]);
  assert.equal(stopped.automatic_retry, false);
  assert.equal(uncertainCalls, 1);
  assert.equal(stopped.route_attempts[0].classification, "OUTCOME_UNCERTAIN");
  assert.deepEqual(stopped.route_diagnostic, {
    durable: false,
    step_id: "suggestion",
    classification: "OUTCOME_UNCERTAIN",
    provider: "llamacpp",
    base_url: "http://127.0.0.1:8080",
    model: "gemma4-12b",
    reason_code: "provider_timeout",
    http_status: null,
    automatic_retry: false,
  });
});

test("multiple PAT groups retain separate preferred and fulfilled route summaries", async (t) => {
  const f = fixture(t, { modelCalls: 4, secondModel: true });
  const inventory = f.plan.steps[0];
  const base = f.plan.steps.find(({ role }) => role === "PAT");
  const ollama = { model: "ollama/qwen3:4b", endpoint: "http://127.0.0.1:11434" };
  const groupA = [
    { ...base, id: "group-a-primary", route_group: "group-a" },
    { ...base, ...ollama, id: "group-a-fallback", route_group: "group-a" },
  ];
  const groupB = [
    { ...base, id: "group-b-primary", route_group: "group-b", prompt: "Suggest another review step." },
    { ...base, ...ollama, id: "group-b-fallback", route_group: "group-b", prompt: "Suggest another review step." },
  ];
  f.plan.allowed_local_models.push(ollama.model);
  f.plan.steps = [inventory, ...groupA, ...groupB, { id: "verify", role: "SAT" }];
  f.card = buildMissionLeaseCard(f.plan);
  grant(f);
  let calls = 0;
  const result = await runMissionLease(f.state, f.card.lease_id, { fetchImpl: async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ message: { content: `Answer ${calls}.` } }] }), { status: 200 });
  } });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(calls, 2);
  assert.equal(result.route_groups.length, 2);
  assert.deepEqual(result.route_groups.map(({ route_group, requested_preferred_route, fulfilled_by_route }) => ({
    route_group, requested_provider: requested_preferred_route.provider, fulfilled_provider: fulfilled_by_route.provider,
  })), [
    { route_group: "group-a", requested_provider: "llamacpp", fulfilled_provider: "llamacpp" },
    { route_group: "group-b", requested_provider: "llamacpp", fulfilled_provider: "llamacpp" },
  ]);
  assert.equal(result.requested_preferred_route, null);
  assert.equal(result.fulfilled_by_route, null);
});

test("C1 contenders share one journal debit and busy is distinct from exhausted quota", async (t) => {
  const f = fixture(t, { secondModel: true });
  f.plan.allowed_local_models.push("ollama/qwen3:4b");
  f.plan.steps = f.plan.steps.map((step) => step.id === "second-suggestion"
    ? { ...step, model: "ollama/qwen3:4b", endpoint: "http://127.0.0.1:11434" } : step);
  f.card = buildMissionLeaseCard(f.plan);
  const startingHead = grant(f);
  const active = join(f.state, ".journal.ndjson.locks", ".active-writer");
  mkdirSync(active);
  const busy = appendMissionLeaseEvent(f.state, "MISSION_PERMIT_ISSUED", { lease_id: f.card.lease_id, step_id: "suggestion" });
  assert.deepEqual(busy.blocked_by, ["journal_lock_busy"]);
  rmSync(active, { recursive: true });
  const issue = `import {appendMissionLeaseEvent} from ${JSON.stringify(store)};
    const [state, lease_id, step_id, expectedHead] = process.argv.slice(1);
    const r = appendMissionLeaseEvent(state,"MISSION_PERMIT_ISSUED",{lease_id,step_id},{expectedHead});
    console.log(JSON.stringify({ok:r.ok,blocked_by:r.blocked_by}));`;
  const ids = ["suggestion", "second-suggestion"];
  const outcomes = await Promise.all(ids.map((id) => asyncNode(process.execPath,
    ["--input-type=module", "-e", issue, f.state, f.card.lease_id, id, startingHead])
    .then(({ stdout }) => JSON.parse(stdout))));
  assert.equal(outcomes.filter(({ ok }) => ok).length, 1, JSON.stringify(outcomes));
  const loser = outcomes.findIndex(({ ok }) => !ok);
  assert.ok(["journal_lock_busy", "journal_head_conflict"].includes(outcomes[loser].blocked_by[0]));
  const { record } = readMissionLease(f.state, f.card.lease_id);
  assert.equal(record.model_calls_reserved, 1);
  assert.equal(Object.keys(record.permits).length, 1);
  assert.deepEqual(appendMissionLeaseEvent(f.state, "MISSION_PERMIT_ISSUED", {
    lease_id: f.card.lease_id, step_id: ids[loser],
  }).blocked_by, ["budget_exhausted"]);
});

test("C2 revocation before dispatch binds the specific lease and refuses a minted permit", (t) => {
  const f = fixture(t);
  grant(f);
  const binding = permit(f.state, f.card.lease_id, "inventory");
  assert.equal(revokeMissionLease(f.state, { leaseId: f.card.lease_id, phrase: "wrong" }).ok, false);
  assert.equal(revokeMissionLease(f.state, {
    leaseId: f.card.lease_id, phrase: `GO: revoke mission lease ${f.card.lease_id}`,
  }).ok, true);
  assert.deepEqual(appendMissionLeaseEvent(f.state, "MISSION_PERMIT_DISPATCHED", binding).blocked_by,
    ["mission_lease_revoked_or_unknown"]);
  assert.equal(loadEvents(f.state).some(({ kind }) => kind === "MISSION_PERMIT_DISPATCHED"), false);
});

test("C4 a separate process sees dispatched-but-unsettled as uncertain and performs no retry", (t) => {
  const f = fixture(t);
  grant(f);
  const binding = permit(f.state, f.card.lease_id, "inventory");
  const interrupt = `import {appendMissionLeaseEvent} from ${JSON.stringify(store)};
    import {writeFileSync} from "node:fs";
    const [state,binding,file]=process.argv.slice(1);
    const r=appendMissionLeaseEvent(state,"MISSION_PERMIT_DISPATCHED",JSON.parse(binding));
    if (!r.ok) process.exit(2);
    writeFileSync(file,"inert already-landed effect");
    process.kill(process.pid,"SIGKILL");`;
  const interrupted = spawnSync(process.execPath, ["--input-type=module", "-e", interrupt,
    f.state, JSON.stringify(binding), join(f.workspace, "effect.txt")]);
  assert.equal(interrupted.signal, "SIGKILL");
  const committed = reconstruct(f.state);
  const replay = `import {runMissionLease,readMissionLease} from ${JSON.stringify(runtime)};
    const [state,id]=process.argv.slice(1);
    console.log(JSON.stringify({r:await runMissionLease(state,id), read:readMissionLease(state,id)}));`;
  const output = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", replay, f.state, f.card.lease_id], { encoding: "utf8" }));
  assert.deepEqual(output.r.blocked_by, ["OUTCOME_UNCERTAIN"]);
  assert.equal(output.r.automatic_retry, false);
  assert.equal(output.r.unresolved[0].permit_id, binding.permit_id);
  assert.equal(output.read.state_root, committed.replay.state_root);
  assert.equal(readFileSync(join(f.workspace, "effect.txt"), "utf8"), "inert already-landed effect");
  assert.equal(reconstruct(f.state).replay.state_root, committed.replay.state_root);
});

test("candidate DEMA lease preview displays the complete reviewed plan and exact phrase", (t) => {
  const f = fixture(t);
  const sourceRevision = "8f7e84f9e7df0d58bc1ee3fc95bbb3b4c1e119dd";
  const candidatePatchSha256 = "3".repeat(64);
  const output = JSON.parse(execFileSync(process.execPath,
    ["apps/cli/src/index.js", "mission", "lease-preview", "--plan-json", JSON.stringify(f.plan),
      "--state-root", f.state, "--persist-dir", f.previews,
      "--campaign-id", "task-118-test", "--source-revision", sourceRevision,
      "--candidate-patch-sha256", candidatePatchSha256],
    { encoding: "utf8" }));
  assert.equal(output.preview_only, true);
  assert.equal(output.required_phrase, f.card.required_phrase);
  assert.deepEqual(output.body, f.card.body);
  const persisted = JSON.parse(readFileSync(output.preview_path, "utf8"));
  const { preview_commitment, ...committed } = persisted;
  assert.equal(preview_commitment, sha256CanonicalJsonV1(committed));
  assert.equal(output.source_binding.campaign_id, "task-118-test");
  assert.equal(persisted.preview_commitment, output.preview_commitment);
  assert.equal(loadEvents(f.state).some(({ kind }) => kind === "MISSION_LEASE_GRANTED"), false);
});

test("missing or tampered persisted previews refuse without journal append or model dispatch", async (t) => {
  const f = fixture(t);
  assert.deepEqual(grantMissionLease(f.state, {
    previewPath: join(f.previews, "missing.json"), phrase: "GO: missing preview",
  }).blocked_by, ["mission_lease_preview_missing_or_unreadable"]);
  const saved = persistPreview(f);
  writeFileSync(saved.path, JSON.stringify({
    ...saved.preview,
    body: { ...saved.preview.body, scope: "tampered scope" },
  }));
  const refused = grantMissionLease(f.state, {
    previewPath: saved.path, phrase: saved.preview.required_phrase,
  });
  assert.equal(refused.ok, false);
  assert.equal(loadEvents(f.state).some(({ kind }) => kind === "MISSION_LEASE_GRANTED"), false);
  assert.equal(loadEvents(f.state).some(({ kind }) => kind === "MISSION_PERMIT_DISPATCHED"), false);
  let calls = 0;
  const run = await runMissionLease(f.state, saved.preview.lease_id, { fetchImpl: async () => { calls++; } });
  assert.equal(run.ok, false);
  assert.equal(calls, 0);
});

test("a persisted preview tied to an old journal head cannot be admitted twice", (t) => {
  const f = fixture(t);
  const first = persistPreview(f);
  const second = persistPreview(f, { ...f.plan, scope: "A different preview from the same old head." });
  assert.ok(first && second);
  assert.equal(grantMissionLease(f.state, {
    previewPath: first.path, phrase: first.preview.required_phrase,
  }).ok, true);
  assert.deepEqual(grantMissionLease(f.state, {
    previewPath: second.path, phrase: second.preview.required_phrase,
  }).blocked_by, ["mission_preview_stale_journal_head"]);
  assert.equal(loadEvents(f.state).filter(({ kind }) => kind === "MISSION_LEASE_GRANTED").length, 1);
});

test("mission lease admission rejects punctuation, surrounding text, scope changes, and stale previews", async (t) => {
  const f = fixture(t);
  const first = persistPreview(f);
  const scopedElsewhere = persistPreview(f, { ...f.plan, scope: "A different authorized operation." });
  const stale = persistPreview(f, { ...f.plan, definition_of_done: "A second proposal at the old head." });
  const before = loadEvents(f.state);

  for (const phrase of [
    `${first.preview.required_phrase},`,
    `Please ${first.preview.required_phrase}`,
    `${first.preview.required_phrase} thanks`,
  ]) {
    assert.deepEqual(grantMissionLease(f.state, { previewPath: first.path, phrase }).blocked_by,
      ["exact_mission_lease_consent_required"]);
    assert.deepEqual(loadEvents(f.state), before);
  }
  assert.deepEqual(grantMissionLease(f.state, {
    previewPath: scopedElsewhere.path, phrase: first.preview.required_phrase,
  }).blocked_by, ["exact_mission_lease_consent_required"]);
  assert.deepEqual(loadEvents(f.state), before);

  assert.equal(grantMissionLease(f.state, {
    previewPath: first.path, phrase: first.preview.required_phrase,
  }).ok, true);
  const afterGrant = loadEvents(f.state);
  assert.deepEqual(grantMissionLease(f.state, {
    previewPath: stale.path, phrase: stale.preview.required_phrase,
  }).blocked_by, ["mission_preview_stale_journal_head"]);
  assert.deepEqual(loadEvents(f.state), afterGrant);
  assert.equal(afterGrant.filter(({ kind }) => kind === "MISSION_LEASE_GRANTED").length, 1);
  assert.equal(afterGrant.some(({ kind }) => kind === "MISSION_PERMIT_ISSUED"
    || kind === "MISSION_PERMIT_DISPATCHED"), false);

  let dispatches = 0;
  const denied = await runMissionLease(f.state, stale.preview.lease_id, {
    fetchImpl: async () => { dispatches++; throw new Error("refused preview must not dispatch"); },
  });
  assert.equal(denied.ok, false);
  assert.equal(dispatches, 0);
  assert.deepEqual(loadEvents(f.state), afterGrant);
});

test("DEMA mission readback replays the verified answer after restart without inference or authority", async (t) => {
  const f = fixture(t, { modelCalls: 2, secondModel: true, demaHomeLayout: true });
  f.plan.allowed_local_models.push("ollama/qwen3:4b");
  f.plan.steps = f.plan.steps.map((step) => step.id === "second-suggestion"
    ? { ...step, model: "ollama/qwen3:4b", endpoint: "http://127.0.0.1:11434", route_group: "first-light" } : step);
  f.card = buildMissionLeaseCard(f.plan);
  grant(f);
  let calls = 0;
  const completed = await runMissionLease(f.state, f.card.lease_id, { fetchImpl: async (url) => {
    calls++;
    if (String(url) === "http://127.0.0.1:8080/v1/chat/completions") return new Response("{}", { status: 401 });
    return new Response(JSON.stringify({ response: "Welcome to your local workspace." }), { status: 200 });
  } });
  assert.equal(completed.ok, true, JSON.stringify(completed));
  assert.equal(calls, 2);
  const journalPath = join(f.state, "journal.ndjson");
  const before = readFileSync(journalPath, "utf8");
  const events = loadEvents(f.state);
  const replayFromCli = () => JSON.parse(execFileSync(process.execPath, [
    "bin/dema", "mission", "lease-readback", "--mission", f.plan.mission_id,
    "--dema-home", f.base, "--json",
  ], { encoding: "utf8" }));

  const first = replayFromCli();
  const afterRestart = replayFromCli();
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.mission_id, f.plan.mission_id);
  assert.equal(first.authorized_operation, f.plan.scope);
  assert.equal(first.outcome, "COMPLETION_VERIFIED");
  assert.equal(first.answer, "Welcome to your local workspace.");
  assert.deepEqual(first.route_attempts.map(({ classification }) => classification),
    ["PRE_EFFECT_ROUTE_REJECTED", "COMPLETION_VERIFIED"]);
  assert.equal(first.fulfilled_by_route.provider, "ollama");
  assert.match(first.receipt_hash, /^sha256:/);
  assert.match(first.response_sha256, /^[a-f0-9]{64}$/);
  assert.equal(first.authority_restored, false);
  assert.equal(first.model_invocation_performed, false);
  assert.deepEqual(afterRestart, first);
  assert.equal(readFileSync(journalPath, "utf8"), before);
  assert.deepEqual(loadEvents(f.state), events);
  assert.equal(calls, 2);

  const human = execFileSync(process.execPath, [
    "bin/dema", "mission", "lease-readback", "--mission", f.plan.mission_id,
    "--dema-home", f.base,
  ], { encoding: "utf8" });
  assert.match(human, /Mission result · COMPLETION_VERIFIED/);
  assert.match(human, /Authorized operation:/);
  assert.match(human, /PRE_EFFECT_ROUTE_REJECTED/);
  assert.match(human, /http_status_401/);
  assert.match(human, /Fulfilled by: "ollama"\/"qwen3:4b"/);
  assert.match(human, /Mission receipt: sha256:/);
  assert.match(human, /no inference · no authority restored/);
  assert.match(human, /Next: Review the verified answer and receipt/);
});

test("C2 concurrent revocation and dispatch agree with durable commit order", async (t) => {
  const f = fixture(t);
  grant(f);
  const binding = permit(f.state, f.card.lease_id, "inventory");
  const phrase = `GO: revoke mission lease ${f.card.lease_id}`;
  const child = `import {appendMissionLeaseEvent} from ${JSON.stringify(store)};
    const [state,kind,p]=process.argv.slice(1);
    const r=appendMissionLeaseEvent(state,kind,JSON.parse(p));
    console.log(JSON.stringify({ok:r.ok,blocked_by:r.blocked_by}));`;
  const invoke = (kind, payload) => asyncNode(process.execPath, ["--input-type=module", "-e", child,
    f.state, kind, JSON.stringify(payload)]).then(({ stdout }) => JSON.parse(stdout));
  const [dispatch, revoke] = await Promise.all([
    invoke("MISSION_PERMIT_DISPATCHED", binding),
    invoke("MISSION_LEASE_REVOKED", { lease_id: f.card.lease_id, exact_consent: phrase }),
  ]);
  if (!revoke.ok) {
    assert.deepEqual(revoke.blocked_by, ["journal_lock_busy"]);
    assert.equal(revokeMissionLease(f.state, { leaseId: f.card.lease_id, phrase }).ok, true);
  }
  const written = loadEvents(f.state);
  const issued = written.find(({ kind }) => kind === "MISSION_PERMIT_DISPATCHED");
  const revoked = written.find(({ kind }) => kind === "MISSION_LEASE_REVOKED");
  assert.ok(revoked);
  if (dispatch.ok) {
    assert.ok(issued.seq < revoked.seq);
    assert.equal(readMissionLease(f.state, f.card.lease_id).unresolved.length, 1);
  } else {
    assert.equal(issued, undefined);
    assert.ok(["journal_lock_busy", "mission_lease_revoked_or_unknown"].includes(dispatch.blocked_by[0]));
    assert.deepEqual(appendMissionLeaseEvent(f.state, "MISSION_PERMIT_DISPATCHED", binding).blocked_by,
      ["mission_lease_revoked_or_unknown"]);
  }
});
