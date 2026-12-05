// DEMA-TALK-LOOP-1B — LIVE local-model invocation.
//
// Dema's FIRST real model call. It speaks to a LOCAL provider (LM Studio default,
// llama.cpp fallback, Ollama legacy) on localhost, behind the exact provider+
// model consent phrase, and returns the model's answer as a SUGGESTION — never
// an authority, never a task execution, never runtime autonomy, never a token /
// PoI / federation.
//
// Single source of truth: provider resolution, base URL, endpoint family,
// localhost verdict, whitelist verdict, and the consent phrase ALL come from the
// provider router (LOCAL-LLM-PROVIDER-ROUTER-1A), which itself derives the phrase
// from llm-adapter's consentPhraseFor. So the phrase the router PREVIEWS is the
// exact phrase this gate ENFORCES — the drift #210 surfaced is closed here.
//
// CI safety: the network call goes through an injectable `fetchImpl`. Every test
// injects a fake fetch — no real model, no network in CI. The `fetcher` alias
// (fetchImpl || globalThis.fetch) is the sanctioned local-invocation pattern
// (see llm-adapter.js), so this runtime module needs no kernel-purity allowlist
// entry: it imports no node:net/http/fs and makes no bare `fetch(` call.

import { createHash } from "node:crypto";
import { buildLocalLlmProviderRoute } from "./local-llm-provider-router.js";
import { buildRuntimeEmissionBoundary } from "./preview-boundary.js";
import { evaluateArtifactSafety } from "./artifact-safety-eval.js";
import { LLM_ADAPTER_MAX_PROMPT_LENGTH } from "./llm-adapter.js";

function bearerAuthorizationHeader(key) {
  if (typeof key !== "string") return null;
  if (key.trim().length === 0 || /[\r\n]/.test(key)) return null;
  return `Bearer ${key}`;
}

// The readiness gatherer uses this existing llama.cpp header contract.
export function llamacppAuthorizationHeader(env) {
  return bearerAuthorizationHeader(env?.LLAMACPP_KEY);
}

function authorizationHeaders(authorization) {
  if (!authorization) return {};
  return { Authorization: authorization };
}

function hasConnectionRefusedCause(error) {
  const seen = new Set();
  for (let current = error; current && typeof current === "object" && !seen.has(current) && seen.size < 8;
    current = current.cause) {
    seen.add(current);
    if (current.code === "ECONNREFUSED" || /ECONNREFUSED/i.test(String(current.message ?? ""))) return true;
  }
  return false;
}

export const DEMA_TALK_LOOP_LIVE_RESULT_SCHEMA =
  "bizra.dema.talk_loop_live_result.v0.1";

const DEFAULT_TIMEOUT_MS = 60000;
const RESPONSE_PREVIEW_CHARS = 500;

const WHAT_THIS_DOES_NOT_PROVE = Object.freeze([
  "That the model's answer is correct, or an authority — it is a SUGGESTION only, never an action you did not ask for.",
  "That any task was executed, any file written, any runtime activated, or any receipt / token / PoI / federation produced — this is a single local model call, nothing more.",
  "That Dema gained autonomy — the call ran only because you typed the exact consent phrase for this provider + model.",
]);

function buildResult({
  status,
  truthLabel,
  provider = null,
  model = "",
  endpoint = null,
  endpointFamily = null,
  requiredConsent = null,
  consentVerified = false,
  errorReason = null,
  responseText = null,
  durationMs = null,
  fetchAttempted = false,
  completed = false,
  promptSafetyVerdict = null,
  responseSafetyVerdict = null,
  responseTextPreviewOverride = undefined,
  promptLengthChars = null,
  httpStatus = null,
  failureClass = null,
  reasonCode = null,
  consentSource = null,
}) {
  // Per ADR-018 §C3: a runtime emission uses the sibling boundary vocabulary —
  // 6 keys MAY be true (network/model_loaded/model_invocation/prompt_executed/
  // runtime_execution/consent_collected); 10 keys MUST stay false (tool_executed,
  // filesystem_write, federation, receipt_mint, public_network, external_call,
  // chain_advance, node_connection, raw_corpus_scan, raw_data).
  const boundary = buildRuntimeEmissionBoundary({
    network_used: fetchAttempted,
    prompt_executed: fetchAttempted,
    runtime_execution_performed: fetchAttempted,
    model_loaded: completed,
    model_invocation_performed: completed,
    consent_collected: consentVerified === true,
  });

  let responseTextPreview;
  if (responseTextPreviewOverride !== undefined) {
    responseTextPreview = responseTextPreviewOverride;
  } else if (typeof responseText === "string") {
    responseTextPreview =
      responseText.slice(0, RESPONSE_PREVIEW_CHARS) +
      (responseText.length > RESPONSE_PREVIEW_CHARS ? " […truncated]" : "");
  } else {
    responseTextPreview = null;
  }

  return Object.freeze({
    schema: DEMA_TALK_LOOP_LIVE_RESULT_SCHEMA,
    truth_label: truthLabel,
    mode: "invocation_result",
    invocation_status: status,
    provider,
    model,
    target_endpoint: endpoint,
    endpoint_family: endpointFamily,
    required_consent: requiredConsent,
    consent_phrase_verified: consentVerified === true,
    consent_source: consentSource,
    error_reason: errorReason,
    http_status: httpStatus,
    failure_class: failureClass,
    reason_code: reasonCode,
    response_text_preview: responseTextPreview,
    prompt_length_chars:
      typeof promptLengthChars === "number" ? promptLengthChars : null,
    response_length_chars:
      typeof responseText === "string" ? responseText.length : 0,
    response_sha256: typeof responseText === "string"
      ? createHash("sha256").update(responseText, "utf8").digest("hex") : null,
    duration_ms: typeof durationMs === "number" ? durationMs : null,
    // Per ADR-015: a model output is NEVER an authority signal.
    verdict_role: "suggestion",
    prompt_safety_verdict: promptSafetyVerdict,
    response_safety_verdict: responseSafetyVerdict,
    boundary,
    what_this_does_not_prove: WHAT_THIS_DOES_NOT_PROVE,
  });
}

export async function invokeDemaTalkLive({
  provider = null,
  model = "",
  prompt = "",
  consentPhrase = "",
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxOutputTokens,
  fetchImpl = undefined,
  env = process.env,
  missionAuthorization = null,
} = {}) {
  const modelSafe = typeof model === "string" ? model : "";
  const promptSafe = typeof prompt === "string" ? prompt : "";
  const consentSafe = typeof consentPhrase === "string" ? consentPhrase : "";
  const timeoutSafe =
    typeof timeoutMs === "number" && timeoutMs > 0 && timeoutMs <= 600000
      ? timeoutMs
      : DEFAULT_TIMEOUT_MS;

  // Resolve provider via the router — single source for base_url, endpoint
  // family, localhost verdict, whitelist verdict, and the consent phrase.
  const route = buildLocalLlmProviderRoute({
    provider,
    model: modelSafe,
    prompt: promptSafe,
    env,
  });

  // Gate 0: known provider. The router already refuses unknown providers with
  // NO silent fallback — honor that here.
  if (route.router_status !== "preview_ready") {
    return buildResult({
      status: "refused",
      truthLabel: "INVOCATION_REFUSED",
      provider: null,
      model: modelSafe,
      promptLengthChars: promptSafe.length,
      errorReason: `unknown_provider · '${route.requested_provider}' · invocation refused (no silent fallback)`,
    });
  }

  const base = {
    provider: route.selected_provider,
    model: modelSafe,
    endpoint: route.endpoint_override_invalid ? null : route.provider_base_url,
    endpointFamily: route.endpoint_family,
    requiredConsent: route.consent_phrase,
    promptLengthChars: promptSafe.length,
  };
  const refuse = (errorReason, consentVerified = false) =>
    buildResult({ ...base, status: "refused", truthLabel: "INVOCATION_REFUSED", consentVerified, errorReason });

  // Gate 1: localhost-bound
  if (route.endpoint_override_invalid) return refuse("invalid_endpoint_override · invocation refused");
  if (!route.target_is_localhost) return refuse("endpoint_not_localhost · invocation refused");
  // Gate 2: model in whitelist (the router's normalized verdict)
  if (!route.model_allowed)
    return refuse(`model_not_in_whitelist · '${modelSafe}' · invocation refused`);
  // Gate 3: prompt within bounds
  if (promptSafe.length === 0) return refuse("prompt_empty · invocation refused");
  if (route.prompt_too_long)
    return refuse(`prompt_too_long · > ${LLM_ADAPTER_MAX_PROMPT_LENGTH} · invocation refused`);
  if (maxOutputTokens !== undefined && (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1)) {
    return refuse("invalid_output_token_limit · invocation refused");
  }
  // A dispatched Genesis permit may carry one exact parent grant over the
  // routes already bound to that mission. Direct Talk keeps route-level consent.
  let consentSource = "PROVIDER_MODEL_EXACT_STRING";
  let missionGrant = null;
  if (consentSafe !== route.consent_phrase && typeof missionAuthorization?.validate === "function") {
    try {
      missionGrant = await missionAuthorization.validate({
        provider: route.selected_provider,
        model: modelSafe,
        endpoint: route.provider_base_url,
        prompt: promptSafe,
        maxOutputTokens,
      });
    } catch {
      missionGrant = null;
    }
    if (missionGrant?.authorized === true && missionGrant.exact_consent === consentSafe) {
      consentSource = "GENESIS_MISSION_LEASE";
    }
  }
  if (consentSafe !== route.consent_phrase && consentSource !== "GENESIS_MISSION_LEASE")
    return refuse(
      `consent_phrase_mismatch · required exact string: '${route.consent_phrase}' · invocation refused`,
    );
  const resultBase = consentSource === "GENESIS_MISSION_LEASE"
    ? { ...base, requiredConsent: consentSafe } : base;

  // Gate 5: inbound prompt safety (Layer-1 scan), LOOSENED for the local talk
  // path per operator decision. A user naming their OWN local file (a PATH_LEAK
  // finding) on a localhost-only, no-receipt, suggestion-only call is
  // INTENTIONAL, not a leak — so PATH_LEAK findings do NOT block here. Every
  // other blocker still refuses: SECRET_LIKE (don't feed a live secret to a
  // model, even a local one), CLAIM_OVERREACH, and SCHEMA.
  const promptBlockers = evaluateArtifactSafety(promptSafe).findings.filter(
    (f) => f.severity === "BLOCKER" && f.kind !== "PATH_LEAK",
  );
  if (promptBlockers.length > 0) {
    const kinds = [...new Set(promptBlockers.map((f) => f.kind))].join("+");
    return buildResult({
      ...resultBase,
      status: "blocked",
      truthLabel: "INVOCATION_BLOCKED",
      consentVerified: true,
      consentSource,
      promptSafetyVerdict: kinds,
      errorReason: `inbound_prompt_safety · ${kinds} · your prompt contains a secret-shaped string or a forbidden live-claim Dema will not send to a model · rephrase without it · blocked before any call`,
    });
  }
  // A local path in the prompt was allowed through — record that honestly.
  const promptVerdict = "LOCAL_TALK_OK";

  // NOTE (1C deferral): the sibling invokeLocalLLM carries an in-process
  // consent-replay guard (ADR-018 §S6). This CLI path is one process per run, so
  // replay is not reachable here; programmatic in-process reuse is not guarded
  // yet. Restore the freshness guard if invokeDemaTalkLive gains a long-lived
  // in-process caller.

  const fetcher = fetchImpl || globalThis.fetch;
  if (typeof fetcher !== "function") {
    return buildResult({
      ...resultBase,
      status: "failed",
      truthLabel: "INVOCATION_FAILED",
      consentVerified: true,
      consentSource,
      promptSafetyVerdict: promptVerdict,
      errorReason: "fetch_not_available · runtime missing fetch primitive",
    });
  }

  // Endpoint dispatch by family. OpenAI-compatible (LM Studio / llama.cpp) →
  // /chat/completions with a messages array; Ollama legacy → native /api/generate.
  const isOpenAi = route.endpoint_family === "openai_compatible";
  const url = isOpenAi
    ? `${route.provider_base_url}/chat/completions`
    : `${route.provider_base_url}/api/generate`;
  const requestBody = isOpenAi
    ? { model: modelSafe, messages: [{ role: "user", content: promptSafe }], stream: false,
        ...(maxOutputTokens === undefined ? {} : { max_tokens: maxOutputTokens }) }
    : { model: modelSafe, prompt: promptSafe, stream: false,
        ...(maxOutputTokens === undefined ? {} : { options: { num_predict: maxOutputTokens } }) };
  const keyName = route.selected_provider === "llamacpp" ? "LLAMACPP_KEY"
    : route.selected_provider === "lmstudio" ? "LMSTUDIO_KEY"
      : route.selected_provider === "unsloth" ? "UNSLOTH_KEY" : null;
  const configuredKey = keyName ? env?.[keyName] : undefined;
  const authorization = bearerAuthorizationHeader(configuredKey);
  const credentialConfigured = keyName && env && Object.hasOwn(env, keyName)
    && !(typeof configuredKey === "string" && configuredKey.trim().length === 0);
  if (credentialConfigured && !authorization) {
    return buildResult({ ...resultBase, status: "refused", truthLabel: "INVOCATION_REFUSED",
      consentVerified: true, consentSource, failureClass: "PRE_EFFECT_ROUTE_REJECTED",
      reasonCode: "invalid_provider_credential",
      errorReason: "invalid_provider_credential · invocation refused before dispatch" });
  }
  const providerKey = authorization ? configuredKey : "";
  // Provider-controlled errors and answers can echo keys the generic scanner misses.
  const redactCredential = (text) => providerKey ? text.replaceAll(providerKey, "[REDACTED: PROVIDER_CREDENTIAL]") : text;

  const startedAt = Date.now();
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutSafe);
  try {
    const response = await fetcher(url, {
      method: "POST",
      // Fail closed on any 3xx: a compromised localhost LLM server must not be
      // able to bounce this call off-localhost via a redirect.
      redirect: "error",
      headers: {
        "content-type": "application/json",
        ...authorizationHeaders(authorization),
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    if (!response.ok) {
      return buildResult({
        ...resultBase,
        status: "failed",
        truthLabel: "INVOCATION_FAILED",
        consentVerified: true,
        consentSource,
        fetchAttempted: true,
        promptSafetyVerdict: promptVerdict,
        durationMs: Date.now() - startedAt,
        httpStatus: response.status,
        failureClass: [401, 403, 404].includes(response.status) ? "PRE_EFFECT_ROUTE_REJECTED" : null,
        reasonCode: `http_status_${response.status}`,
        errorReason: `http_status_${response.status} · ${redactCredential(response.statusText || "unknown")}`,
      });
    }

    let body;
    try {
      body = await response.json();
    } catch (parseErr) {
      if (parseErr?.name === "AbortError") throw parseErr;
      return buildResult({
        ...resultBase,
        status: "failed",
        truthLabel: "INVOCATION_FAILED",
        consentVerified: true,
        consentSource,
        fetchAttempted: true,
        promptSafetyVerdict: promptVerdict,
        durationMs: Date.now() - startedAt,
        reasonCode: "response_not_json",
        errorReason: `response_not_json · ${redactCredential(String(parseErr)).slice(0, 200)}`,
      });
    }

    if (maxOutputTokens !== undefined) {
      const reportedTokens = isOpenAi ? body?.usage?.completion_tokens : body?.eval_count;
      if (!Number.isSafeInteger(reportedTokens) || reportedTokens < 1 || reportedTokens > maxOutputTokens) {
        return buildResult({
          ...resultBase,
          status: "failed",
          truthLabel: "INVOCATION_FAILED",
          consentVerified: true,
          consentSource,
          fetchAttempted: true,
          promptSafetyVerdict: promptVerdict,
          durationMs: Date.now() - startedAt,
          httpStatus: response.status,
          reasonCode: "output_token_budget_unverified",
          errorReason: "output_token_budget_unverified · provider did not report usage within the requested cap",
        });
      }
    }

    const responseText = isOpenAi
      ? body?.choices?.[0]?.message?.content
      : body?.response;
    if (typeof responseText !== "string") {
      return buildResult({
        ...resultBase,
        status: "failed",
        truthLabel: "INVOCATION_FAILED",
        consentVerified: true,
        consentSource,
        fetchAttempted: true,
        promptSafetyVerdict: promptVerdict,
        durationMs: Date.now() - startedAt,
        reasonCode: "malformed_response_payload",
        errorReason: "malformed_response_payload · 200 OK but no string content",
      });
    }

    if (responseText.trim().length === 0) {
      return buildResult({
        ...resultBase,
        status: "failed",
        truthLabel: "INVOCATION_FAILED",
        consentVerified: true,
        consentSource,
        fetchAttempted: true,
        promptSafetyVerdict: promptVerdict,
        durationMs: Date.now() - startedAt,
        reasonCode: "empty_response",
        errorReason: "empty_response",
        responseText,
        responseTextPreviewOverride: null,
      });
    }

    // Outbound Layer-1 scan, same loosening as inbound: a local PATH the model
    // echoes back is shown (local, no receipt); a SECRET_LIKE / CLAIM_OVERREACH /
    // SCHEMA blocker is redacted rather than surfaced.
    const responseBlockers = evaluateArtifactSafety(responseText).findings.filter(
      (f) => f.severity === "BLOCKER" && f.kind !== "PATH_LEAK",
    );
    const responseKinds = new Set(responseBlockers.map((f) => f.kind));
    if (providerKey && responseText.includes(providerKey)) responseKinds.add("PROVIDER_CREDENTIAL");
    const responseVerdict =
      responseKinds.size === 0
        ? "LOCAL_TALK_OK"
        : [...responseKinds].join("+");
    const override =
      responseKinds.size > 0 && responseText
        ? `[REDACTED: ${responseVerdict}]`
        : undefined;
    return buildResult({
      ...resultBase,
      status: "completed",
      truthLabel: "MEASURED",
      consentVerified: true,
      consentSource,
      completed: true,
      fetchAttempted: true,
      responseText,
      durationMs: Date.now() - startedAt,
      httpStatus: response.status,
      reasonCode: "completed",
      promptSafetyVerdict: promptVerdict,
      responseSafetyVerdict: responseVerdict,
      responseTextPreviewOverride: override,
    });
  } catch (err) {
    const unreachable = hasConnectionRefusedCause(err);
    const errorClass =
      err?.name === "AbortError"
        ? `timeout_after_${timeoutSafe}ms`
        : unreachable
          ? `provider_unreachable · ${route.selected_provider} not reachable at ${route.provider_base_url} · start it or try --provider llamacpp (no silent fallback to another provider)`
          : `network_error · ${redactCredential(String(err)).slice(0, 200)}`;
    return buildResult({
      ...resultBase,
      status: "failed",
      truthLabel: "INVOCATION_FAILED",
      consentVerified: true,
      consentSource,
      fetchAttempted: true,
      promptSafetyVerdict: promptVerdict,
      durationMs: Date.now() - startedAt,
      failureClass: unreachable ? "PRE_EFFECT_ROUTE_REJECTED" : null,
      reasonCode: unreachable ? "provider_unreachable"
        : err?.name === "AbortError" ? "provider_timeout" : "network_error",
      errorReason: errorClass,
    });
  } finally {
    clearTimeout(timeoutHandle);
  }
}
