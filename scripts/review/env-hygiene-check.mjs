#!/usr/bin/env node
import { pathToFileURL } from "node:url";

// Known DEMA_* env vars that affect test/runtime behavior. Discovery command
// (run from repo root):
//   grep -rhE 'process\.env\.DEMA_[A-Z0-9_]+' tests/ packages/ apps/ scripts/
//     | grep -oE 'DEMA_[A-Z0-9_]+' | sort -u
//
// T-13 in the companion test asserts this list stays in sync with source
// references — any DEMA_* env var added in source code without being added
// here will fail the test.
//
// Why this list matters: on 2026-05-16 a leaked DEMA_NODE0_ADAPTER=gateway-http
// in the operator shell produced 3 phantom test failures that were reported as
// "pre-existing on main" in PR #44 body, requiring public retraction. This
// gate institutionalizes the verification habit at infrastructure level.
const KNOWN_DEMA_ENV_VARS = Object.freeze([
  "DEMA_AGENT_DB_QUERY_PATH",
  "DEMA_BANNER_INTERACTIVE",
  "DEMA_CI_EVIDENCE_ATTESTATION_JSON",
  "DEMA_CI_EVIDENCE_ATTESTATION_PATH",
  "DEMA_CI_VENDOR_AVAILABILITY_MARKER_PATH",
  "DEMA_CLASSIC",
  "DEMA_CLOSURE_RECEIPT",
  "DEMA_CODEX_HISTORY",
  "DEMA_COMPANION_HOME",
  "DEMA_CORPUS_INDEX_STDOUT_ENVELOPE",
  "DEMA_CORPUS_SPEND_STDOUT_ENVELOPE",
  "DEMA_COVENANT_KEY",
  "DEMA_DOWNLOADS_ROOT",
  "DEMA_FDE_CI_FAILURE_JSON",
  "DEMA_FOUNDER_CAMPAIGN_ROOT",
  "DEMA_FOUNDER_CLOSURE",
  "DEMA_FOUNDER_SANDBOX",
  "DEMA_GATEWAY_ALLOW_FIXTURE",
  "DEMA_GATEWAY_URL",
  "DEMA_GENESIS_URL",
  "DEMA_GGUF_DIRS",
  "DEMA_GROUNDING_PACK_DIR",
  "DEMA_HABITAT_DEMO",
  "DEMA_HOME",
  "DEMA_HOMEBASE_LIVE",
  "DEMA_LAUNCHER_PATH",
  "DEMA_LLAMACPP_KEY_FILE",
  "DEMA_LLAMACPP_URL",
  "DEMA_LM_STUDIO_URL",
  "DEMA_LOCAL_ASSET_ROOT",
  "DEMA_LOCAL_PROOF_LANE",
  // Egress consent flag read by packages/dema-ui/src/app/api/melae/route.ts.
  // Unset or != "1" the route refuses with consent_required and sends nothing;
  // "1" opts the operator into an external third-party LLM call. An UNDECLARED
  // egress flag is strictly more dangerous than a declared one, so this belongs
  // in the inventory rather than being kept out of it.
  "DEMA_MELAE_EXTERNAL_LLM",
  "DEMA_MODELS_SKIP_TCP",
  "DEMA_MODEL_DOWNLOADS_ROOT",
  "DEMA_MUMU_OUT",
  "DEMA_NODE0_ADAPTER",
  "DEMA_NODE0_STATUS_COMMAND",
  "DEMA_NO_TUI",
  "DEMA_OLLAMA_URL",
  "DEMA_PREVIEW_PI_TUI",
  // Receipts root override read by packages/dema-ui/src/app/api/node-resources/
  // route.ts; falls back to <cwd>/docs/receipts when unset. Read-only path
  // resolution, no secret.
  "DEMA_RECEIPTS_PATH",
  "DEMA_REDUCED_MOTION",
  "DEMA_ROOTS_DIR",
  "DEMA_RUNTIME_MISSION_ROOT",
  "DEMA_SEASON_AUDITS_DIR",
  "DEMA_SEASON_PORT",
  "DEMA_SEASON_REPO_ROOT",
  "DEMA_SEASON_WORKTREES",
  "DEMA_STAND_LOG_DIR",
  "DEMA_TALK_MODEL",
  "DEMA_TALK_PROVIDER",
  "DEMA_VOICE_PYTHON",
  // Sprint quality watchdog log dir override (scripts/proof/sprint-quality-watchdog.mjs).
  // Defaults to /data/bizra/logs/dema-sprint-watchdog when unset. Local pulse only.
  "DEMA_WATCHDOG_LOG_DIR",
]);

/** Intentional operator/CI supply vars — tracked in KNOWN list but not strict polluters. */
const STRICT_EXEMPT_DEMA_ENV_VARS = Object.freeze(
  new Set([
    "DEMA_CI_EVIDENCE_ATTESTATION_JSON",
    "DEMA_CI_EVIDENCE_ATTESTATION_PATH",
    "DEMA_CI_VENDOR_AVAILABILITY_MARKER_PATH",
    "DEMA_FDE_CI_FAILURE_JSON",
    "DEMA_LOCAL_PROOF_LANE",
  ]),
);

export function checkEnvHygiene({ env = process.env, strict = false } = {}) {
  const polluters = KNOWN_DEMA_ENV_VARS.filter(
    (name) =>
      !STRICT_EXEMPT_DEMA_ENV_VARS.has(name) &&
      Object.hasOwn(env, name) &&
      env[name] !== undefined &&
      env[name] !== "",
  ).map((name) =>
    Object.freeze({ name, value_length: String(env[name]).length }),
  );

  const ok = polluters.length === 0;
  const remediation = ok
    ? null
    : `env ${polluters.map((p) => `-u ${p.name}`).join(" ")} <command>`;

  return Object.freeze({
    schema: "bizra.dema.review.env_hygiene.v0.1",
    ok,
    strict_mode: strict,
    polluters: Object.freeze(polluters),
    polluter_count: polluters.length,
    known_dema_env_vars: KNOWN_DEMA_ENV_VARS,
    remediation,
  });
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const strict = process.argv.includes("--strict");
  const report = checkEnvHygiene({ strict });
  console.log(JSON.stringify(report, null, 2));
  if (strict && !report.ok) {
    process.exit(1);
  }
}
