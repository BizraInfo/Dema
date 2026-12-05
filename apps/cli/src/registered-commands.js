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

export { REGISTERED_COMMANDS_LIST };
