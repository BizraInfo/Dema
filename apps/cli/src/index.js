#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
// model-broker imports moved to commands/model-broker.js
// codebase imports moved to commands/codebase.js
// orchestrator imports moved to commands/orchestrator.js
// URP imports moved to commands/urp.js
// buildExplainPreview/formatExplainPreview/getPerspective moved to commands/explain.js
// think imports moved to commands/think.js

function argValue(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}



// Canonical command names for suggestions, terminal routing, and completion.
const REGISTERED_COMMANDS_LIST = [
  {
    command: "season",
    description:
      "durable local season state: save / select / status / resume a bounded continuation checkpoint",
  },
  { command: "return", description: "open the read-only Workshop for a saved Season" },
  { command: "status", description: "show Node0 readiness" },
  { command: "status:json", description: "machine-readable status" },
  { command: "state", description: "Node0 state preview" },
  {
    command: "start",
    description: "birth loop: detect node state + greet (local · preview-only)",
  },
  {
    command: "scan",
    description: "consent-gated homebase metadata scan (exact phrase required)",
  },
  {
    command: "corpus",
    description:
      "governed founder corpus index + spend proof + receipt review (subcommands: index, spend, review)",
  },
  {
    command: "founder",
    description:
      "LOCAL_ONLY candidate founder-impact loop over a declared source manifest (subcommands: impact scope | run | verify)",
  },
  {
    command: "mirror",
    description: "honest homebase mirror: what you have + what Dema can do today (read-only)",
  },
  {
    command: "talk",
    description: "preview a local-model talk request: model route + exact consent phrase (no call)",
  },
  {
    command: "ask",
    description:
      "sanitizer-gated corpus ask (H3/H4): ALLOWED-only index + truth-graph receipt under DEMA_HOME/ask",
  },
  {
    command: "canon",
    description: "local canon retrieval surfaces (subcommand: first-lesson)",
  },
  { command: "node0", description: "Node0 Mumu closed-loop read-only face" },
  {
    command: "steward",
    description:
      "reversible file steward over proven kernels (subcommands: plan, verify, run, undo) — bounded multi-RENAME jobs with backups + proven undo",
  },
  { command: "profiles", description: "profile foundation preview" },
  { command: "consent-card", description: "consent card preview" },
  { command: "mission-loop", description: "full mission lifecycle preview" },
  { command: "evidence-event", description: "evidence chain event preview" },
  { command: "node-registry", description: "node ordinal registry preview" },
  {
    command: "onboarding-lifecycle",
    description: "onboarding lifecycle preview",
  },
  {
    command: "skill-growth-governor",
    description: "skill growth governor preview",
  },
  { command: "project-status", description: "project status preview" },
  {
    command: "craftsmanship-witness",
    description: "master-craftsmanship creation preview",
  },
  {
    command: "peak-self-loop",
    description:
      "peak ultra-micro self-loop preview-kernel (SNR · convergence · HHMM-preview · proactive self)",
  },
  {
    command: "agent-loop",
    description:
      "PAT/SAT dual-loop preview coordinator (preview/eval only)",
  },
  {
    command: "master-craftsmanship",
    description:
      "audit an artifact against the 10 master-craftsmanship invariants",
  },
  {
    command: "codebase",
    description:
      "read-only architecture map of any target repo (subcommand: map <abs-path>)",
  },
  {
    command: "orchestrator",
    description:
      "run the SAT-1..5 verification pipeline on a saved invocation envelope (subcommand: verify)",
  },
  { command: "llm-router", description: "local LLM router preview" },
  { command: "harness", description: "unified harness integration" },
  {
    command: "bootstrap",
    description: "model-less ephemeral onboarding preview",
  },
  {
    command: "seed",
    description: "seed-loop gate preview (ADVANCE/HOLD/REFUSED)",
  },
  { command: "process-mining", description: "operator-pattern mirror" },
  {
    command: "key-maker-check",
    description: "self-audit reasoning against Key Maker invariants",
  },
  {
    command: "llm-invoke",
    description: "local LLM adapter (preview or live call)",
  },
  { command: "today", description: "record a local continuity tick" },
  { command: "doctor", description: "validate readiness and consent gate" },
  {
    command: "covenant",
    description:
      "Covenant Gate v0.1 screening + micro-consent (PROTOTYPE per audit)",
  },
  {
    command: "assets",
    description:
      "metadata-only homebase asset awareness scan and shareability analysis",
  },
  {
    command: "contribute",
    description:
      "pre-token URP contribution preview, receipt plan, draft, and seal readiness (metadata-first, no submission)",
  },
  { command: "dashboard", description: "open homebase dashboard in browser" },
  {
    command: "homebase",
    description: "technical homebase preview (operator/debug surface)",
  },
  {
    command: "ambient",
    description: "show Ambient Sovereign Execution boundary",
  },
  { command: "ambient:json", description: "ambient boundary as JSON" },
  { command: "diagnostics", description: "preview self-diagnostics harness" },
  { command: "consent", description: "preview a micro-consent scope" },
  { command: "mission", description: "preview mission draft or propose" },
  {
    command: "recovery",
    description: "read-only Recovery Mission candidate preview (subcommand: preview)",
  },
  { command: "voice", description: "preview voice-turn receipt (text transcript only)" },
  { command: "receipts", description: "list or show local receipts" },
  { command: "receipt", description: "verify a talk-runtime receipt's content digest" },
  {
    command: "authorship",
    description: "verify or demo Ed25519 authorship receipts",
  },
  { command: "proof", description: "generate portable proof passport" },
  {
    command: "delivery",
    description: "delivery/DevOps/QA control plane (policy, status)",
  },
  { command: "foundation", description: "consent-gated local node foundation" },
  {
    command: "genesis",
    description:
      "preview Genesis/OSTree composition blueprint + Block0 seal ceremony dry-run + Node0 historical contribution verification (subcommands: composition blueprint, seal preview, verify-node0)",
  },
  {
    command: "memory",
    description:
      "list/show local memory entries · query BIZRA Omega AgentDB (MC-A)",
  },
  { command: "models", description: "show local model inventory" },
  { command: "report", description: "preview safety report" },
  {
    command: "network",
    description: "preview network blueprint or refusal matrix",
  },
  { command: "amana", description: "preview Amana contract primitives" },
  { command: "diffusion", description: "diffusion-preview-kernel: deterministic denoising-convergence (refine|verify); not neural ML" },
  { command: "mcp", description: "preview MCP integration contract" },
  { command: "roadmap", description: "preview optimization roadmap" },
  {
    command: "eval",
    description:
      "Layer 2 LLM-as-judge surfaces (subcommands: layer2 prompts | layer2 verify <abs-path>)",
  },
  { command: "evidence", description: "preview evidence receipt" },
  { command: "ihsan", description: "preview Ihsan floor check" },
  { command: "behavior", description: "preview behavioral modulation" },
  { command: "design", description: "preview PAT/SAT loop design assumptions" },
  { command: "task", description: "list or run registered tasks" },
  { command: "monetize", description: "show proof-safe first offer boundary" },
  { command: "sovereign", description: "render Sovereign Mission Interface" },
  { command: "language", description: "set or show preferred language" },
  { command: "welcome", description: "show first-run orientation" },
  { command: "onboard", description: "guided onboarding path" },
  {
    command: "explain",
    description: "plain-language definition of a BIZRA/Dema concept (28 known)",
  },
  {
    command: "setup",
    description: "create local Dema folders/profile skeleton",
  },
  {
    command: "setup-check",
    description: "verify local Dema install integrity (hashes + paths)",
  },
  {
    command: "uninstall",
    description: "remove local Dema data (consent-gated)",
  },
  {
    command: "witness",
    description: "Node0 self-witness receipt (consent-gated)",
  },
  {
    command: "poi",
    description:
      "PoI time-compression candidate receipts (subcommands: compression record|show|verify)",
  },
  { command: "help", description: "show full command list" },
];

async function readPackageVersion() {
  const { readFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const { dirname: vDir, join: vJoin } = await import("node:path");
  const here = vDir(fileURLToPath(import.meta.url));
  const pkgPath = vJoin(here, "..", "..", "..", "package.json");
  try {
    const raw = await readFile(pkgPath, "utf8");
    return JSON.parse(raw).version ?? "0.0.0-unknown";
  } catch {
    return "0.0.0-unknown";
  }
}

async function renderFullHelp() {
  const { HELP } = await import("./help-text.js");
  const { renderHelpFlat } = await import("../../../packages/core/src/help-topics.js");
  const version = await readPackageVersion();
  return renderHelpFlat(HELP.replaceAll("{{DEMA_VERSION}}", version));
}

async function readFirstLookRepositoryBinding() {
  const { readCliRepositoryBinding } = await import("./repository-binding.js");
  return readCliRepositoryBinding();
}

async function probeGateway(...args) {
  const { probeGateway: probe } = await import("../../../packages/core/src/banner.js");
  return probe(...args);
}

// --- Command handlers (Track 2 dispatcher refactor) -------------------------
// Each handler receives ctx = { argv, command, subcommand } and reproduces the
// exact behavior of its historical switch case. COMMAND_TABLE (below) maps each
// `dema <command>` token to its handler; dispatch() routes through the table
// after the version / bare-invocation intercepts, falling back to the default
// suggester for unknown commands.

async function cmdActive() {
  return runActiveKernel({ interactive: process.stdin.isTTY });
}

async function cmdChat({ argv }) {
  const { resolveShellInputMode } = await import("../../../packages/core/src/shell.js");
  const requested = argv.includes("--literal") ? "literal" : argv.includes("--compose") ? "composer" : undefined;
  return runActiveKernel({ interactive: true, force: true, inputMode: resolveShellInputMode({
    requested, input: process.stdin, output: process.stdout, term: process.env.TERM,
  }) });
}

async function cmdWelcome() {
  const { buildOnboardingGuide, formatOnboardingGuide } = await import("../../../packages/core/src/onboarding.js");
  console.log(formatOnboardingGuide(buildOnboardingGuide()));
}

async function cmdMonetize() {
  console.log(
    [
      "Dema monetize: safe offer guardian.",
      "Allowed now: Sovereign Local AI Node Setup + Safety Audit.",
      "Blocked: token claims, passive income claims, AGI claims, public federation claims.",
    ].join("\n"),
  );
}

// -h / --help emit the full flat list (opt-in backward-compat path).
async function cmdHelpFlat() {
  console.log(await renderFullHelp());
}

// cmd_first_run extracted to ./commands/first-run.js

// cmd_onboard extracted to ./commands/onboard.js

// cmd_preview_card extracted to ./commands/preview-card.js

// cmd_language extracted to ./commands/language.js (dispatcher decomposition ④).

// cmd_explain extracted to ./commands/explain.js (⑦).

// cmd_setup extracted to ./commands/setup.js (④).

// cmd_setup_check extracted to ./commands/setup-check.js

// cmd_uninstall extracted to ./commands/uninstall.js

// cmd_witness extracted to ./commands/witness.js

// cmd_authorship extracted to ./commands/authorship.js

// cmd_proof extracted to ./commands/proof.js

// cmd_genesis extracted to ./commands/genesis.js (④).

// cmd_attest extracted to ./commands/attest.js

// cmd_verify_grounded extracted to ./commands/verify-grounded.js

// cmd_urp extracted to ./commands/urp.js

// cmd_assets extracted to ./commands/assets.js

// cmd_realm extracted to ./commands/realm.js

// cmd_status extracted to ./commands/status.js

// cmd_status_json extracted to ./commands/status-json.js

// cmd_state extracted to ./commands/state.js (④).

// cmd_profiles extracted to ./commands/profiles.js

// cmd_consent_card extracted to ./commands/onsent-card.js

// cmd_mission_loop extracted to ./commands/ission-loop.js

// cmd_evidence_event extracted to ./commands/evidence-event.js

// cmd_node_registry extracted to ./commands/node-registry.js (④).

// cmd_onboarding_lifecycle extracted to ./commands/onboarding-lifecycle.js (④).

// cmd_skill_growth_governor extracted to ./commands/skill-growth-governor.js (④).

// cmd_project_status extracted to ./commands/project-status.js (④).

// cmd_craftsmanship_witness extracted to ./commands/raftsmanship-witness.js

// cmd_master_craftsmanship extracted to ./commands/aster-craftsmanship.js

// cmd_codebase extracted to ./commands/codebase.js

// cmd_orchestrator extracted to ./commands/orchestrator.js

// cmd_llm_router extracted to ./commands/llm-router.js

// cmd_model_broker extracted to ./commands/model-broker.js

// cmd_harness extracted to ./commands/harness.js (④).

// cmd_process_mining extracted to ./commands/process-mining.js

// cmd_key_maker_check extracted to ./commands/key-maker-check.js

// cmd_llm_invoke extracted to ./commands/llm-invoke.js

// cmd_today extracted to ./commands/today.js

// cmd_doctor extracted to ./commands/octor.js

// cmd_dashboard extracted to ./commands/ashboard.js

// cmd_ambient extracted to ./commands/ambient.js (④).

// cmd_ambient_json extracted to ./commands/ambient-json.js

// cmd_journey extracted to ./commands/journey.js (dispatcher decomposition ④).

// cmd_diagnostics extracted to ./commands/iagnostics.js

// cmd_consent extracted to ./commands/onsent.js

// cmd_mission extracted to ./commands/mission.js

// cmd_receipts extracted to ./commands/receipts.js

// cmd_memory extracted to ./commands/memory.js

// cmd_think extracted to ./commands/think.js

// cmd_models extracted to ./commands/odels.js

// cmd_report extracted to ./commands/report.js

// cmd_network extracted to ./commands/network.js

// cmd_amana extracted to ./commands/amana.js

// cmd_mcp extracted to ./commands/p.js

// cmd_roadmap extracted to ./commands/roadmap.js

// cmd_eval extracted to ./commands/eval.js

// cmd_evidence extracted to ./commands/evidence.js

// cmd_ihsan extracted to ./commands/ihsan.js

// cmd_behavior extracted to ./commands/behavior.js

// cmd_design extracted to ./commands/esign.js

// cmd_task extracted to ./commands/task.js

// cmd_sovereign extracted to ./commands/sovereign.js

async function cmd_help(ctx) {
  const {
    renderHelpRoot,
    renderHelpTopic,
    renderHelpCommand,
    renderHelpUnknown,
  } = await import("../../../packages/core/src/help-topics.js");
  const { argv } = ctx;
  const helpArg = argv[1];
  if (!helpArg) {
    console.log(renderHelpRoot());
    process.exit(process.exitCode ?? 0);
  }
  if (helpArg === "--all") {
    console.log(await renderFullHelp());
    process.exit(process.exitCode ?? 0);
  }
  // Try topic first, then command detail, then unknown.
  const topicOutput = renderHelpTopic(helpArg);
  if (topicOutput !== null) {
    console.log(topicOutput);
    process.exit(process.exitCode ?? 0);
  }
  const commandOutput = renderHelpCommand(helpArg);
  if (commandOutput !== null) {
    console.log(commandOutput);
    process.exit(process.exitCode ?? 0);
  }
  console.log(renderHelpUnknown(helpArg));
  process.exit(process.exitCode ?? 0);
}

// Classify a covenant CLI failure into a precise, machine-readable reason.
// Returns null for true PROGRAMMING errors (ReferenceError/TypeError — the class of
// the prior `require()`-in-ESM bug) so the caller RETHROWS them: a code defect must
// never masquerade as a covenant input/decision outcome. Input-read and JSON errors,
// and legitimate covenant rejections (plain Error from signReceipt), get a reason.
function classifyCovenantError(e) {
  if (e instanceof ReferenceError || e instanceof TypeError) return null;
  if (e && (e.code === "ENOENT" || e.code === "EISDIR" || e.code === "EACCES")) {
    return { code: e.code, message: `cannot read file (${e.code})` };
  }
  if (e instanceof SyntaxError) {
    return { code: "invalid_json", message: `invalid JSON: ${e.message}` };
  }
  return { code: "rejected", message: e?.message ?? String(e) };
}

function reportCovenantError(surface, reason, wantJson) {
  if (wantJson) {
    console.error(
      JSON.stringify({
        error: `covenant_${surface}_failed`,
        reason: reason.code,
        message: reason.message,
      }),
    );
  } else {
    console.error(`covenant ${surface} error [${reason.code}]: ${reason.message}`);
  }
}

// Covenant Gate v0.1 (PROTOTYPE) — terminal surface for the audit-derived screening gate.
// [PROTOTYPE] only. Requires exact "GO" micro-consent. Demo receipt. Local face only.
async function cmdCovenant(ctx) {
  const { argv } = ctx;
  const sub = argv[1];
  const wantJson = argv.includes("--json");

  if (sub === "screen") {
    const file = argv[2];
    if (!file) {
      console.error("usage: dema covenant screen <proposal.json> [--json]");
      process.exit(1);
    }
    try {
      const { screenProposal } = await import("../../../packages/covenant/src/covenant-gate.js");
      const proposal = JSON.parse(readFileSync(file, "utf8"));
      const decision = screenProposal(proposal);
      if (wantJson) {
        console.log(JSON.stringify(decision, null, 2));
      } else {
        console.log(JSON.stringify(decision, null, 2));
      }
    } catch (e) {
      const reason = classifyCovenantError(e);
      if (!reason) throw e;
      reportCovenantError("screen", reason, wantJson);
      process.exit(1);
    }
    process.exit(process.exitCode ?? 0);
  }

  if (sub === "consent") {
    const file = argv[2];
    const typedGoIdx = argv.indexOf("--typed-go");
    const typedGo = typedGoIdx >= 0 ? argv[typedGoIdx + 1] : "";
    if (!file || !typedGo) {
      console.error(
        'usage: dema covenant consent <decision.json> --typed-go "GO: SIGN COVENANT RECEIPT <decision_id>" [--json]',
      );
      process.exit(1);
    }
    try {
      const { signReceipt } = await import("../../../packages/covenant/src/covenant-gate.js");
      const decision = JSON.parse(readFileSync(file, "utf8"));
      const receipt = signReceipt(decision, typedGo, process.env.DEMA_COVENANT_KEY);
      if (wantJson) {
        console.log(JSON.stringify(receipt, null, 2));
      } else {
        console.log(JSON.stringify(receipt, null, 2));
      }
    } catch (e) {
      const reason = classifyCovenantError(e);
      if (!reason) throw e;
      reportCovenantError("consent", reason, wantJson);
      process.exit(1);
    }
    process.exit(process.exitCode ?? 0);
  }

  console.error("unknown covenant subcommand (screen | consent)");
  process.exit(1);
}

// N0-MUMU-CLI-1: read-only face over the sealed Node0 Mumu closed loop.
// Reads/reports receipts; never runs the governed runtime (`npm run node0`).
// cmd_node0 extracted to ./commands/node0.js

const COMMAND_TABLE = {
  active: cmdActive,
  "": cmdActive,
  chat: cmdChat,
  welcome: cmdWelcome,
  monetize: cmdMonetize,
  "-h": cmdHelpFlat,
  "--help": cmdHelpFlat,
  "first-run": async (ctx) => (await import("./commands/first-run.js")).cmd_first_run(ctx),
  onboard: async (ctx) => (await import("./commands/onboard.js")).cmd_onboard(ctx),
  "preview-card": async (ctx) => (await import("./commands/preview-card.js")).cmd_preview_card(ctx),
  language: async (ctx) => (await import("./commands/language.js")).cmd_language(ctx),
  explain: async (ctx) => (await import("./commands/explain.js")).cmd_explain(ctx),
  setup: async (ctx) => (await import("./commands/setup.js")).cmd_setup(ctx),
  "setup-check": async (ctx) => (await import("./commands/setup-check.js")).cmd_setup_check(ctx),
  uninstall: async (ctx) => (await import("./commands/uninstall.js")).cmd_uninstall(ctx),
  stand: async (ctx) => (await import("./commands/stand.js")).cmd_stand(ctx),
  monitors: async (ctx) => (await import("./commands/monitors.js")).cmd_monitors(ctx),
  poi: async (ctx) => (await import("./commands/poi.js")).cmd_poi(ctx),
  away: async (ctx) => (await import("./commands/away.js")).cmd_away(ctx),
  witness: async (ctx) => (await import("./commands/witness.js")).cmd_witness(ctx),
  authorship: async (ctx) => (await import("./commands/authorship.js")).cmd_authorship(ctx),
  proof: async (ctx) => (await import("./commands/proof.js")).cmd_proof(ctx),
  delivery: async (ctx) => (await import("./commands/delivery.js")).cmd_delivery(ctx),
  foundation: async (ctx) => (await import("./commands/foundation.js")).cmd_foundation(ctx),
  genesis: async (ctx) => (await import("./commands/genesis.js")).cmd_genesis(ctx),
  attest: async (ctx) => (await import("./commands/attest.js")).cmd_attest(ctx),
  "verify-grounded": async (ctx) => (await import("./commands/verify-grounded.js")).cmd_verify_grounded(ctx),
  urp: async (ctx) => (await import("./commands/urp.js")).cmd_urp(ctx),
  datalake: async (ctx) => (await import("./commands/datalake.js")).cmd_datalake(ctx),
  realm: async (ctx) => (await import("./commands/realm.js")).cmd_realm(ctx),
  homebase: async (ctx) =>
    (await import("./commands/homebase.js")).cmd_homebase(ctx, {
      dispatchFn: dispatch,
    }),
  node0: async (ctx) => (await import("./commands/node0.js")).cmd_node0(ctx),
  adk: async (ctx) => (await import("./commands/adk.js")).cmd_adk(ctx),
  status: async (ctx) => (await import("./commands/status.js")).cmd_status(ctx),
  "status:json": async (ctx) => (await import("./commands/status.js")).cmd_status_json(ctx),
  state: async (ctx) => (await import("./commands/state.js")).cmd_state(ctx),
  "node0-index": async (ctx) => (await import("./commands/node0-index.js")).cmd_node0_index(ctx),
  start: async (ctx) => (await import("./commands/start.js")).cmd_start(ctx),
  scan: async (ctx) => (await import("./commands/scan.js")).cmd_scan(ctx),
  corpus: async (ctx) => (await import("./commands/corpus.js")).cmd_corpus(ctx),
  mirror: async (ctx) => (await import("./commands/mirror.js")).cmd_mirror(ctx),
  talk: async (ctx) => (await import("./commands/talk.js")).cmd_talk(ctx),
  canon: async (ctx) => (await import("./commands/canon.js")).cmd_canon(ctx),
  profiles: async (ctx) => (await import("./commands/profiles.js")).cmd_profiles(ctx),
  "consent-card": async (ctx) => (await import("./commands/consent-card.js")).cmd_consent_card(ctx),
  "mission-loop": async (ctx) => (await import("./commands/mission-loop.js")).cmd_mission_loop(ctx),
  "evidence-event": async (ctx) => (await import("./commands/evidence-event.js")).cmd_evidence_event(ctx),
  "node-registry": async (ctx) => (await import("./commands/node-registry.js")).cmd_node_registry(ctx),
  "onboarding-lifecycle": async (ctx) => (await import("./commands/onboarding-lifecycle.js")).cmd_onboarding_lifecycle(ctx),
  "skill-growth-governor": async (ctx) => (await import("./commands/skill-growth-governor.js")).cmd_skill_growth_governor(ctx),
  "project-status": async (ctx) => (await import("./commands/project-status.js")).cmd_project_status(ctx),
  "craftsmanship-witness": async (ctx) => (await import("./commands/craftsmanship-witness.js")).cmd_craftsmanship_witness(ctx),
  "peak-self-loop": async (ctx) => (await import("./commands/peak-self-loop.js")).cmd_peak_self_loop(ctx),
  "master-craftsmanship": async (ctx) => (await import("./commands/master-craftsmanship.js")).cmd_master_craftsmanship(ctx),
  codebase: async (ctx) => (await import("./commands/codebase.js")).cmd_codebase(ctx),
  orchestrator: async (ctx) => (await import("./commands/orchestrator.js")).cmd_orchestrator(ctx),
  covenant: cmdCovenant,
  assets: async (ctx) => (await import("./commands/assets.js")).cmd_assets(ctx),
  library: async (ctx) => (await import("./commands/library.js")).cmd_library(ctx),
  contribute: async (ctx) => (await import("./commands/contribute.js")).cmd_contribute(ctx),
  demo: async (ctx) => (await import("./commands/demo.js")).cmd_demo(ctx),
  "llm-router": async (ctx) => (await import("./commands/llm-router.js")).cmd_llm_router(ctx),
  "model-broker": async (ctx) => (await import("./commands/model-broker.js")).cmd_model_broker(ctx),
  harness: async (ctx) => (await import("./commands/harness.js")).cmd_harness(ctx),
  bootstrap: async (ctx) => (await import("./commands/bootstrap.js")).cmd_bootstrap(ctx),
  seed: async (ctx) => (await import("./commands/seed.js")).cmd_seed(ctx),
  "process-mining": async (ctx) => (await import("./commands/process-mining.js")).cmd_process_mining(ctx),
  "key-maker-check": async (ctx) => (await import("./commands/key-maker-check.js")).cmd_key_maker_check(ctx),
  "llm-invoke": async (ctx) => (await import("./commands/llm-invoke.js")).cmd_llm_invoke(ctx),
  ask: async (ctx) => (await import("./commands/ask.js")).cmd_ask(ctx),
  today: async (ctx) => (await import("./commands/today.js")).cmd_today(ctx),
  doctor: async (ctx) => (await import("./commands/doctor.js")).cmd_doctor(ctx),
  dashboard: async (ctx) => (await import("./commands/dashboard.js")).cmd_dashboard(ctx),
  ambient: async (ctx) => (await import("./commands/ambient.js")).cmd_ambient(ctx),
  "ambient:json": async (ctx) => (await import("./commands/ambient-json.js")).cmd_ambient_json(ctx),
  journey: async (ctx) => (await import("./commands/journey.js")).cmd_journey(ctx),
  diagnostics: async (ctx) => (await import("./commands/diagnostics.js")).cmd_diagnostics(ctx),
  consent: async (ctx) => (await import("./commands/consent.js")).cmd_consent(ctx),
  mission: async (ctx) => (await import("./commands/mission.js")).cmd_mission(ctx),
  return: async (ctx) => (await import("./commands/return.js")).cmd_return(ctx),
  season: async (ctx) => (await import("./commands/season.js")).cmd_season(ctx),
  recovery: async (ctx) => (await import("./commands/recovery.js")).cmd_recovery(ctx),
  founder: async (ctx) => (await import("./commands/founder.js")).cmd_founder(ctx),
  voice: async (ctx) => (await import("./commands/voice.js")).cmd_voice(ctx),
  receipts: async (ctx) => (await import("./commands/receipts.js")).cmd_receipts(ctx),
  receipt: async (ctx) => (await import("./commands/receipts.js")).cmd_receipt(ctx),
  memory: async (ctx) => (await import("./commands/memory.js")).cmd_memory(ctx),
  think: async (ctx) => (await import("./commands/think.js")).cmd_think(ctx),
  models: async (ctx) => (await import("./commands/models.js")).cmd_models(ctx),
  report: async (ctx) => (await import("./commands/report.js")).cmd_report(ctx),
  network: async (ctx) => (await import("./commands/network.js")).cmd_network(ctx),
  amana: async (ctx) => (await import("./commands/amana.js")).cmd_amana(ctx),
  diffusion: async (ctx) => (await import("./commands/diffusion.js")).cmd_diffusion(ctx),
  mcp: async (ctx) => (await import("./commands/mcp.js")).cmd_mcp(ctx),
  roadmap: async (ctx) => (await import("./commands/roadmap.js")).cmd_roadmap(ctx),
  eval: async (ctx) => (await import("./commands/eval.js")).cmd_eval(ctx),
  hardware: async (ctx) => (await import("./commands/hardware.js")).cmd_hardware(ctx),
  evidence: async (ctx) => (await import("./commands/evidence.js")).cmd_evidence(ctx),
  ihsan: async (ctx) => (await import("./commands/ihsan.js")).cmd_ihsan(ctx),
  behavior: async (ctx) => (await import("./commands/behavior.js")).cmd_behavior(ctx),
  design: async (ctx) => (await import("./commands/design.js")).cmd_design(ctx),
  economy: async (ctx) => (await import("./commands/economy.js")).cmd_economy(ctx),
  "agent-loop": async (ctx) => (await import("./commands/agent-loop.js")).cmd_agent_loop(ctx),
  task: async (ctx) => (await import("./commands/task.js")).cmd_task(ctx),
  sovereign: async (ctx) => (await import("./commands/sovereign.js")).cmd_sovereign(ctx),
  steward: async (ctx) => (await import("./commands/steward.js")).cmd_steward(ctx),
  help: cmd_help,
};

function finishDispatch(interactive, code = 0) {
  if (!interactive) process.exit(process.exitCode ?? code);
  return { handled: true, exit_code: code };
}

async function dispatch(argv, { interactive = false } = {}) {
  const command = argv[0] ?? "active";
  const subcommand = argv[1];

  // --version / -v intercept (top-level flag OR explicit command).
  // Returns the package.json version so a release manifest is verifiable
  // from CLI without parsing it externally. JSON output via --json.
  if (
    command === "--version" ||
    command === "-v" ||
    command === "version" ||
    argv.includes("--version")
  ) {
    const version = await readPackageVersion();
    if (argv.includes("--json")) {
      console.log(
        JSON.stringify(
          { schema: "bizra.dema.cli_version.v0.1", name: "dema", version },
          null,
          2,
        ),
      );
    } else {
      console.log(`dema ${version}`);
    }
    return finishDispatch(interactive);
  }

  // First-look companion home (DEMA-QUALITY-DELIVERY-SPINE-1A).
  // Bare `dema` routes to human-first companion output.
  // Technical homebase preview: `dema homebase` (JSON/TUI · phase-5 legacy surface).
  const isBareInvocation =
    (command === "active" ||
      command === "" ||
      command === "--json" ||
      command === "--safe") &&
    !argv.includes("--chat") &&
    !argv.includes("--interactive");
  if (isBareInvocation) {
    if (
      !interactive &&
      process.stdin.isTTY &&
      process.stdout.isTTY &&
      !argv.includes("--json") &&
      !argv.includes("--safe") &&
      !process.env.DEMA_NO_TUI &&
      process.env.NODE_ENV !== "test"
    ) {
      return runActiveKernel({ interactive: true });
    }
    const wantJson =
      argv.includes("--json") ||
      (!interactive &&
        (!process.stdout.isTTY ||
          Boolean(process.env.DEMA_NO_TUI) ||
          process.env.NODE_ENV === "test"));
    const { join: pathJoin } = await import("node:path");
    const { homedir } = await import("node:os");
    const demaHome = process.env.DEMA_HOME || pathJoin(homedir(), ".dema");
    const { shouldShowIntro, renderIntroLine, recordIntroSeen } =
      await import("../../../packages/core/src/intro-line.js");
    const showIntro = await shouldShowIntro({ home: demaHome });
    if (showIntro) {
      const introStream = wantJson ? process.stderr : process.stdout;
      introStream.write(renderIntroLine() + "\n\n");
      if (command !== "--safe") await recordIntroSeen({ home: demaHome });
    }
    const {
      gatherFirstLookContext,
      buildFirstLookHome,
      renderFirstLookHome,
    } =
      await import("../../../packages/core/src/dema-first-look-home.js");
    const { resolveFormatterOptsFromEnv } =
      await import("../../../packages/core/src/tui-formatter.js");
    const repositoryBinding = await readFirstLookRepositoryBinding();
    const ctx = await gatherFirstLookContext({ demaHome, repositoryBinding });
    const envelope = buildFirstLookHome(ctx);
    if (wantJson) {
      process.stdout.write(JSON.stringify(envelope, null, 2) + "\n");
      return finishDispatch(interactive);
    }
    const opts = resolveFormatterOptsFromEnv(process.env);
    process.stdout.write(
      renderFirstLookHome(envelope, { noColor: opts.noColor }) + "\n",
    );
    return finishDispatch(interactive);
  }

  // Route through the command table (Track 2 dispatcher refactor). Each command
  // token maps to a named handler in COMMAND_TABLE; the switch was replaced by
  // this O(1) lookup. Unknown commands fall through to the suggester below.
  const ctx = { argv, command, subcommand, interactive };
  const handler = Object.hasOwn(COMMAND_TABLE, command)
    ? COMMAND_TABLE[command]
    : null;
  if (typeof handler === "function") return await handler(ctx);

  // Default: unknown command — suggest the closest registered command.
  const { suggestCommands } = await import("../../../packages/core/src/command-suggester.js");
  const result = suggestCommands(command, REGISTERED_COMMANDS_LIST);
  const lines = [
    `I don't have a \`${result.missingToken || command}\` command.`,
    "",
  ];
  if (result.matched === "natural-language" || result.matched === "close") {
    lines.push("Did you mean:");
    for (const s of result.suggestions) {
      lines.push(`  - dema ${s.command.padEnd(32)} — ${s.description}`);
    }
  } else {
    lines.push(
      "I couldn't find a close match. Type `dema help` for the full list.",
    );
  }
  lines.push("", "Type `dema help` to see everything I can do.");
  console.log(lines.join("\n"));
  return { refused: true, reason: "unknown_command" };
}

async function runActiveKernel({ interactive = false, force = false, inputMode } = {}) {
  if (interactive) {
    const { resolveShellInputMode, runShell } = await import("../../../packages/core/src/shell.js");
    const {
      buildCouncilSeatPatDispatchPreview,
      formatCouncilSeatPatDispatchResponse,
    } = await import("../../../packages/adk/src/council-seat-pat-dispatch.js");
    const {
      gatherFirstLookContext,
      buildFirstLookHome,
      renderFirstLookHome,
    } =
      await import("../../../packages/core/src/dema-first-look-home.js");
    const { resolveFormatterOptsFromEnv } =
      await import("../../../packages/core/src/tui-formatter.js");
    await runShell({
      inputMode: inputMode ?? resolveShellInputMode({
        input: process.stdin, output: process.stdout, term: process.env.TERM,
      }),
      homeProvider: async ({ details = false } = {}) => {
        const repositoryBinding = await readFirstLookRepositoryBinding();
        const context = await gatherFirstLookContext({ repositoryBinding });
        return renderFirstLookHome(
          buildFirstLookHome(context),
          {
            ...resolveFormatterOptsFromEnv(process.env),
            compact: !details,
            width: Math.min(process.stdout.columns || 76, resolveFormatterOptsFromEnv(process.env).width),
          },
        );
      },
      registeredCommands: REGISTERED_COMMANDS_LIST,
      // One-shot handlers may exit; their status must not end the terminal.
      dispatchCommand: (argv) =>
        new Promise((resolve, reject) => {
          const child = spawn(
            process.execPath,
            [fileURLToPath(import.meta.url), ...argv],
            { stdio: "inherit" },
          );
          child.once("error", reject);
          child.once("exit", (code, signal) =>
            resolve({ exit_code: code, signal }),
          );
        }),
      councilPatDispatchFormatter: (chatResult) => {
        const preview = buildCouncilSeatPatDispatchPreview({
          seat: chatResult.council_seat,
          consent_phrase: chatResult.consent_phrase ?? "",
        });
        return formatCouncilSeatPatDispatchResponse(preview);
      },
    });
    process.exit(process.exitCode ?? 0);
  }

  const { formatBanner, gatherBannerInputs } = await import("../../../packages/core/src/banner.js");
  const inputs = await gatherBannerInputs();
  const banner = formatBanner(inputs);
  console.log(banner);
  if (force) {
    // chat was requested but we aren't in a TTY. Be explicit.
    console.log("");
    console.log("(stdin is not a TTY — interactive shell skipped.)");
  }
}

// Allow tests to import dispatch + runActiveKernel without firing main().
const isDirectInvocation =
  process.argv[1] &&
  (process.argv[1].endsWith("/index.js") || process.argv[1].endsWith("/dema"));

if (isDirectInvocation) {
  dispatch(process.argv.slice(2))
    .then((result) => {
      // Refusals exit the command process. The continuing terminal owns a
      // separate foreground child, so a refusal does not end the session.
      if (result?.refused) process.exit(1);
    })
    .catch((error) => {
      console.error("Dema error:", error?.message ?? error);
      process.exit(1);
    });
}

export { dispatch, runActiveKernel };
export { classifyCovenantError };
export { probeGateway };
export { REGISTERED_COMMANDS_LIST };
export { COMMAND_TABLE };
