import test from "node:test";
import assert from "node:assert/strict";
import { buildDynamicLocalCandidates, buildLocalLlmFleetReadiness } from "../packages/core/src/local-llm-fleet-readiness.js";

test("observed served model can be eligible without a prior completion", () => {
  const candidates = buildDynamicLocalCandidates({
    lmstudio: { reachable: false, installed_model_ids: [] },
    llamacpp: { reachable: true, installed_model_ids: ["gemma4-12b"], auth_ready: true },
  }, { DEMA_LLAMACPP_URL: "http://127.0.0.1:8080" });
  const model = candidates.find((item) => item.provider === "llamacpp");
  assert.equal(model.model, "gemma4-12b");
  assert.equal(model.states.INVOCATION_ELIGIBLE, true);
  assert.equal(model.states.COMPLETION_VERIFIED, false);
  assert.equal(model.endpoint, "http://127.0.0.1:8080/v1");
});

test("an unavailable LM Studio does not hide an eligible first-time llama.cpp model", () => {
  const report = buildLocalLlmFleetReadiness({ provider_probes: {
    lmstudio: { reachable: false, installed_model_ids: [] },
    llamacpp: { reachable: true, installed_model_ids: ["gemma4-12b"], auth_ready: true },
  }, env: { DEMA_LLAMACPP_URL: "http://127.0.0.1:8080" } });
  assert.equal(report.preferred_canon_qa.route.provider, "llamacpp");
  assert.equal(report.preferred_canon_qa.route.live_talk_status, "eligible");
  assert.equal(report.preferred_canon_qa.route.capability_states.COMPLETION_VERIFIED, false);
});

test("authentication and invalid endpoints cannot become eligible", () => {
  const candidates = buildDynamicLocalCandidates({
    llamacpp: { reachable: true, installed_model_ids: ["gemma4-12b"], auth_ready: false },
  }, { DEMA_LLAMACPP_URL: "http://example.com:8080" });
  assert.equal(candidates[0].states.AUTH_READY, false);
  assert.equal(candidates[0].states.INVOCATION_ELIGIBLE, false);
  assert.equal(candidates[0].states.BLOCKED, true);
});

test("readiness refuses a route when the endpoint differs from the endpoint actually probed", () => {
  const report = buildLocalLlmFleetReadiness({
    provider_probes: {
      ollama: {
        provider: "ollama",
        endpoint: "http://127.0.0.1:11435",
        reachable: true,
        installed_model_ids: ["qwen3:4b"],
        loaded_model_ids: ["qwen3:4b"],
        auth_ready: true,
      },
    },
    env: {
      DEMA_TALK_PROVIDER: "ollama",
      DEMA_TALK_MODEL: "qwen3:4b",
      DEMA_OLLAMA_URL: "http://127.0.0.1:11436",
    },
  });
  assert.equal(report.preferred_canon_qa.route.live_talk_status, "blocked");
  assert.equal(report.preferred_canon_qa.route.blocking_reason, "provider_endpoint_mismatch");
});

test("Unsloth health and model listing do not qualify its chat API", () => {
  const [candidate] = buildDynamicLocalCandidates({
    unsloth: {
      reachable: true,
      installed_model_ids: ["qwen3:4b"],
      loaded_model_ids: ["qwen3:4b"],
      auth_ready: true,
      completion_proven: false,
    },
  });
  assert.equal(candidate.states.DISCOVERED, true);
  assert.equal(candidate.states.REACHABLE, true);
  assert.equal(candidate.states.MODEL_SERVED, true);
  assert.equal(candidate.states.AUTH_READY, true);
  assert.equal(candidate.states.COMPLETION_VERIFIED, false);
  assert.equal(candidate.states.INVOCATION_ELIGIBLE, false);
  assert.equal(candidate.states.BLOCKED, true);
});

test("Unsloth becomes eligible only after a compatible model completion is observed", () => {
  const [candidate] = buildDynamicLocalCandidates({
    unsloth: {
      reachable: true,
      installed_model_ids: ["qwen3:4b"],
      loaded_model_ids: ["qwen3:4b"],
      auth_ready: true,
      completion_proven: true,
    },
  });
  assert.equal(candidate.states.COMPLETION_VERIFIED, true);
  assert.equal(candidate.states.INVOCATION_ELIGIBLE, true);
  assert.equal(candidate.states.BLOCKED, false);
});
