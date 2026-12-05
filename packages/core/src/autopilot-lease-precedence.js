import { isCurrentGrantExpiry } from "../../fate/src/fate.js";
import { buildLocalLlmProviderRoute } from "./local-llm-provider-router.js";

// AUTOPILOT-LEASE-PRECEDENCE-1A (L-001)
//
// When skills or instructions conflict, the stricter one binds. Autopilot
// grants loop continuation, never authority expansion. Protected acts always
// require a typed GO. This module is the observable code surface for the rule;
// ADR landing under docs/06-adr remains OUTWARD until a write-GO unlocks that
// path (μ-C1 enforcer).

export const AUTOPILOT_LEASE_PRECEDENCE_SCHEMA =
  "bizra.dema.autopilot_lease_precedence.v0.1";
export const AUTOPILOT_LEASE_PRECEDENCE_TRUTH_LABEL =
  "DESIGNED_NOT_LIVE";

export const AUTOPILOT_LEASE_PRECEDENCE_RULE = Object.freeze({
  schema: AUTOPILOT_LEASE_PRECEDENCE_SCHEMA,
  truth_label: AUTOPILOT_LEASE_PRECEDENCE_TRUTH_LABEL,
  stricter_binds: true,
  actor_may_not_self_arbitrate: true,
  autopilot_grants_loop_not_authority: true,
  protected_acts_require_typed_go: Object.freeze([
    "push",
    "review_dismissal",
    "merge",
    "branch_or_worktree_delete",
    "installed_runtime_mutation",
  ]),
  if_unsure_halt_and_ask: true,
  authority_delta: 0,
  what_this_proves:
    "The precedence rule is named in code and registered for observability.",
  what_this_does_not_prove:
    "That every agent session loaded this module, or that ADR-050 is written under docs/06-adr (consent-gated path).",
});

export function evaluateAutopilotLeasePrecedence({ proposed_act } = {}) {
  const act = typeof proposed_act === "string" ? proposed_act : "";
  const protectedHit =
    AUTOPILOT_LEASE_PRECEDENCE_RULE.protected_acts_require_typed_go.includes(
      act,
    );
  // shortcut: only protected actions are classified; unknown actions hold until a reviewed safe-action list exists.
  return Object.freeze({
    schema: AUTOPILOT_LEASE_PRECEDENCE_SCHEMA,
    truth_label: AUTOPILOT_LEASE_PRECEDENCE_TRUTH_LABEL,
    proposed_act: act || null,
    classification: protectedHit
      ? "TYPED_GO_REQUIRED"
      : "UNKNOWN_ACTION_HOLD",
    requires_typed_go: protectedHit,
    may_self_authorize: false,
    halt_if_no_go: true,
    authority_delta: 0,
  });
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;
const MODEL = /^(?:llamacpp|lmstudio|ollama|unsloth)\/[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
export const MISSION_LEASE_SCHEMA = "bizra.dema.mission_lease.v1";
export const MISSION_LEASE_POLICY = "mission-lease-autopilot-1a.v1";
const text = (value, limit) => typeof value === "string" && value.trim() === value
  && value.length > 0 && value.length <= limit;
const keys = (object, fields) => object && typeof object === "object"
  && !Array.isArray(object) && Object.keys(object).length === fields.length
  && fields.every((key) => Object.hasOwn(object, key));
const keysWithOptional = (object, required, optional) => object && typeof object === "object"
  && !Array.isArray(object) && required.every((key) => Object.hasOwn(object, key))
  && Object.keys(object).every((key) => required.includes(key) || optional.includes(key));

function scopedPath(path) {
  return text(path, 1024) && path.startsWith("/") && !/[\\\x00-\x1f]/.test(path)
    && path.slice(1).split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

function checkedList(list, predicate, bound) {
  return Array.isArray(list) && list.length <= bound && list.every(predicate)
    && new Set(list).size === list.length;
}

function pinnedLoopback(endpoint, provider) {
  const port = { lmstudio: 1234, llamacpp: 8080, ollama: 11434, unsloth: 8888 }[provider];
  return endpoint === `http://127.0.0.1:${port}`;
}

function validateStep(step, plan) {
  if (typeof step?.id !== "string" || !ID.test(step.id)) return false;
  if (step.role === "DEMA") {
    return keys(step, ["id", "role", "path", "contract_hash"])
      && plan.workspace_paths.includes(step.path) && typeof step.contract_hash === "string"
      && HASH.test(step.contract_hash);
  }
  if (step.role === "PAT") {
    const fields = ["id", "role", "model", "prompt", "endpoint"];
    if (!keysWithOptional(step, fields, ["route_group", "timeout_ms", "max_output_tokens"]) || !plan.allowed_local_models.includes(step.model)
        || !text(step.prompt, 2048) || (step.route_group !== undefined && !ID.test(step.route_group))) return false;
    if (step.timeout_ms !== undefined && (!Number.isSafeInteger(step.timeout_ms)
        || step.timeout_ms < 1000 || step.timeout_ms > 60000)) return false;
    if (step.max_output_tokens !== undefined && (!Number.isSafeInteger(step.max_output_tokens)
        || step.max_output_tokens < 1)) return false;
    const slash = step.model.indexOf("/");
    const provider = step.model.slice(0, slash);
    const model = step.model.slice(slash + 1);
    if (!pinnedLoopback(step.endpoint, provider)) return false;
    const envKey = { lmstudio: "DEMA_LM_STUDIO_URL", llamacpp: "DEMA_LLAMACPP_URL",
      ollama: "DEMA_OLLAMA_URL", unsloth: "DEMA_UNSLOTH_URL" }[provider];
    const route = buildLocalLlmProviderRoute({ provider, model, env: { [envKey]: step.endpoint } });
    return route.router_status === "preview_ready" && route.model_allowed && route.target_is_localhost
      && new URL(route.provider_base_url).origin === step.endpoint;
  }
  return step.role === "SAT" && keys(step, ["id", "role"]);
}

export function normalizeMissionLeasePlan(plan) {
  const required = ["mission_id", "scope", "definition_of_done", "workspace_paths",
    "allowed_local_models", "max_model_calls", "ttl_seconds", "expires_at", "steps"];
  if (!keysWithOptional(plan, required, ["authorization_phrase"])) return null;
  if (typeof plan.mission_id !== "string" || !ID.test(plan.mission_id)
      || !text(plan.scope, 1024) || !text(plan.definition_of_done, 1024)
      || !checkedList(plan.workspace_paths, scopedPath, 16)
      || !checkedList(plan.allowed_local_models, (v) => typeof v === "string" && MODEL.test(v), 16)
      || !Number.isSafeInteger(plan.max_model_calls) || plan.max_model_calls < 0 || plan.max_model_calls > 20
      || !Number.isSafeInteger(plan.ttl_seconds) || plan.ttl_seconds < 1 || plan.ttl_seconds > 14400
      || !isCurrentGrantExpiry(plan.expires_at, 0)
      || (plan.authorization_phrase !== undefined && !text(plan.authorization_phrase, 256))
      || !Array.isArray(plan.steps) || plan.steps.length < 2 || plan.steps.length > 16
      || !plan.steps.every((step) => validateStep(step, plan))
      || new Set(plan.steps.map((step) => step.id)).size !== plan.steps.length
      || !plan.steps.some((step) => step.role === "DEMA")
      || plan.steps.at(-1).role !== "SAT"
      || plan.steps.slice(0, -1).some((step) => step.role === "SAT")) return null;

  const routeGroups = new Map();
  for (let index = 0; index < plan.steps.length; index++) {
    const step = plan.steps[index];
    if (step.role !== "PAT" || step.route_group === undefined) continue;
    const previous = routeGroups.get(step.route_group);
    if (previous && (previous.prompt !== step.prompt || index !== previous.last_index + 1)) return null;
    const routes = previous?.routes ?? new Set();
    const routeKey = `${step.model}\0${step.endpoint}`;
    if (routes.has(routeKey)) return null;
    routes.add(routeKey);
    routeGroups.set(step.route_group, { prompt: step.prompt, routes, last_index: index });
  }

  return Object.freeze({
    mission_id: plan.mission_id, scope: plan.scope, definition_of_done: plan.definition_of_done,
    workspace_paths: Object.freeze([...plan.workspace_paths]),
    allowed_local_models: Object.freeze([...plan.allowed_local_models]),
    max_model_calls: plan.max_model_calls, ttl_seconds: plan.ttl_seconds, expires_at: plan.expires_at,
    ...(plan.authorization_phrase !== undefined ? { authorization_phrase: plan.authorization_phrase } : {}),
    steps: Object.freeze(plan.steps.map((step) => Object.freeze({ ...step }))),
  });
}

export function checkMissionLeaseGrant(card, phrase, nowMs) {
  if (!card || !isCurrentGrantExpiry(card.body.expires_at, nowMs)
      || Date.parse(card.body.expires_at) - nowMs > card.body.ttl_seconds * 1000) return "invalid_mission_lease_window";
  if (phrase !== card.required_phrase) return "exact_mission_lease_consent_required";
  return null;
}

export function evaluateMissionLeaseStep(record, stepId, nowMs, { reserve = false } = {}) {
  if (!record || record.revoked_at) return "mission_lease_revoked_or_unknown";
  if (record.policy !== MISSION_LEASE_POLICY) return "mission_lease_policy_stale";
  if (!isCurrentGrantExpiry(record.body.expires_at, nowMs)
      || nowMs < Date.parse(record.granted_at)) return "mission_lease_expired_or_clock_invalid";
  const step = record.body.steps.find((candidate) => candidate.id === stepId);
  if (!step) return "mission_step_out_of_scope";
  if (reserve && step.role === "PAT" && record.model_calls_reserved >= record.body.max_model_calls) {
    return "budget_exhausted";
  }
  return null;
}
