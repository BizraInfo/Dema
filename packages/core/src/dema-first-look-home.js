// DEMA-QUALITY-DELIVERY-SPINE-1A · human-first default home (companion, not debug dump).
//
// Local state is read-only. Optional observation is one capped loopback GET.
// No file write, mission execution, or model invocation.

import { readFile, access, constants as fsConstants } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { hasAuthorshipKey } from "../../receipts/src/authorship-key-store.js";
import { listSeasons, loadSeasonHead } from "../../receipts/src/season-state-store.js";
import { gatherDemaRealmCheckpoint } from "./dema-realm-checkpoint.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { verifyRepositoryBinding } from "./node0-minimum-season-save-resume.js";

import { GREETING_TEMPLATES } from "./homebase-language-picker.js";
import { Theme } from "./dema-theme.js";
import { wrapTerminalText } from "./tui-formatter.js";
import {
  DEFAULT_RENDER_EFFECT_BOUNDARY,
  TRUTH_LABELS,
} from "./delivery-readiness-score.js";

export const FIRST_LOOK_HOME_SCHEMA = "bizra.dema.first_look_home.v1";

const PKG_VERSION = (() => {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(join(here, "..", "..", "..", "package.json"), "utf8");
    return JSON.parse(raw).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

const SIMPLE_ACTIONS = Object.freeze([
  Object.freeze({
    label: "Check health",
    command: "dema doctor",
    hint: "Diagnostics and readiness details",
  }),
  Object.freeze({
    label: "Draft a mission",
    command: 'dema mission draft "Check my local node health"',
    hint: "Edit the goal to make your own preview",
  }),
  Object.freeze({
    label: "View receipts",
    command: "dema receipts",
    hint: "Read local proof receipts",
  }),
]);

const GOVERNED_WORLD_STATE_SCHEMA = "bizra.genesis.world_state.v0.1";
const MAX_RUNTIME_RESPONSE_BYTES = 1024 * 1024;

function safeRuntimeToken(value) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    /^[a-zA-Z0-9_.:-]+$/.test(value)
    ? value
    : null;
}

function safeRuntimeHash(value) {
  return typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value) ? value : null;
}

/** One bounded, read-only observation; explicit null disables the request. */
export async function observeGovernedRuntime({
  runtimeUrl = process.env.BIZRA_NODE0_GOVERNED_RUNTIME_URL,
  fetchImpl = globalThis.fetch,
  clock = () => new Date(),
} = {}) {
  const unknown = (reason) =>
    Object.freeze({
      status:
        reason === "runtime_url_not_configured" ? "NOT_CONFIGURED" : "UNKNOWN",
      reason,
      checked_at: null,
      freshness: "UNKNOWN",
      network_used: false,
      source: null,
      truth_label: null,
      mission_id: null,
      source_record_id: null,
      build: null,
      policy_hash: null,
      policy_status: "UNKNOWN",
      model_binding: null,
      source_freshness: { status: "UNKNOWN", reason },
      operation_contract_hash: null,
    });
  const checkedAt = () => {
    try {
      const value = clock();
      const date = value instanceof Date ? value : new Date(value);
      return Number.isFinite(date.valueOf()) ? date.toISOString() : null;
    } catch {
      return null;
    }
  };

  if (
    runtimeUrl == null ||
    (typeof runtimeUrl === "string" && runtimeUrl.trim() === "")
  ) {
    return unknown("runtime_url_not_configured");
  }
  if (typeof runtimeUrl !== "string") return unknown("runtime_url_invalid");

  let base;
  try {
    base = new URL(runtimeUrl);
  } catch {
    return unknown("runtime_url_invalid");
  }
  const host = base.hostname.replace(/^\[|\]$/g, "");
  if (
    base.protocol !== "http:" ||
    !["127.0.0.1", "::1"].includes(host) ||
    base.username ||
    base.password ||
    base.pathname !== "/" ||
    base.search ||
    base.hash
  ) {
    return unknown("runtime_url_must_be_loopback_http");
  }
  if (typeof fetchImpl !== "function") {
    return Object.freeze({
      ...unknown("runtime_fetch_unavailable"),
      status: "UNAVAILABLE",
      checked_at: checkedAt(),
    });
  }

  let response;
  try {
    response = await fetchImpl(new URL("/api/realm", base.origin), {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    return Object.freeze({
      ...unknown("runtime_unreachable_or_timed_out"),
      status: "UNAVAILABLE",
      checked_at: checkedAt(),
      network_used: true,
    });
  }
  if (!response.ok) {
    return Object.freeze({
      ...unknown(`runtime_http_${response.status}`),
      status: "UNAVAILABLE",
      checked_at: checkedAt(),
      network_used: true,
    });
  }

  let state;
  try {
    const body = Buffer.alloc(MAX_RUNTIME_RESPONSE_BYTES);
    let bytes = 0;
    for await (const chunk of response.body) {
      if (bytes + chunk.byteLength > MAX_RUNTIME_RESPONSE_BYTES) {
        return Object.freeze({
          ...unknown("runtime_response_too_large"),
          checked_at: checkedAt(),
          network_used: true,
        });
      }
      body.set(chunk, bytes);
      bytes += chunk.byteLength;
    }
    state = JSON.parse(new TextDecoder().decode(body.subarray(0, bytes)));
  } catch {
    return Object.freeze({
      ...unknown("runtime_response_invalid_json"),
      checked_at: checkedAt(),
      network_used: true,
    });
  }
  const truthLabel = safeRuntimeToken(state?.truth_label);
  if (
    state?.schema !== GOVERNED_WORLD_STATE_SCHEMA ||
    !truthLabel ||
    !state.dema ||
    typeof state.dema !== "object"
  ) {
    return Object.freeze({
      ...unknown("runtime_response_schema_unknown"),
      checked_at: checkedAt(),
      network_used: true,
    });
  }

  const missionId = safeRuntimeToken(state.dema.mission_id);
  const buildSource = state.build && typeof state.build === "object" ? state.build : {};
  const modelSource = state.model_binding && typeof state.model_binding === "object" ? state.model_binding : {};
  const freshnessSource = state.source_freshness && typeof state.source_freshness === "object" ? state.source_freshness : {};
  return Object.freeze({
    status: "OBSERVED",
    reason: null,
    checked_at: checkedAt(),
    freshness: "UNKNOWN",
    network_used: true,
    source: "/api/realm",
    truth_label: truthLabel,
    mission_id: missionId,
    source_record_id:
      safeRuntimeToken(state.world_cell?.dema_mission_id) ?? missionId,
    build: Object.freeze({
      source_sha256: safeRuntimeHash(buildSource.source_sha256),
      identity_scope: safeRuntimeToken(buildSource.identity_scope),
      disk_source_sha256: safeRuntimeHash(buildSource.disk_source_sha256),
      source_parity: ["MATCH", "MISMATCH"].includes(buildSource.source_parity)
        ? buildSource.source_parity : "UNKNOWN",
    }),
    policy_hash: safeRuntimeHash(state.policy_hash),
    policy_status: safeRuntimeToken(state.policy_status) ?? "UNKNOWN",
    model_binding: Object.freeze({
      status: safeRuntimeToken(modelSource.status) ?? "UNKNOWN",
      operation: safeRuntimeToken(modelSource.operation),
      model: safeRuntimeToken(modelSource.model),
      digest: safeRuntimeHash(modelSource.digest),
      provider_observed: modelSource.provider_observed === true,
      invocation_performed: modelSource.invocation_performed === true,
    }),
    source_freshness: Object.freeze({
      status: safeRuntimeToken(freshnessSource.status) ?? "UNKNOWN",
      reason: safeRuntimeToken(freshnessSource.reason) ?? "source_freshness_reason_unknown",
    }),
    operation_contract_hash: safeRuntimeHash(state.operation_contract_hash),
  });
}

function buildRuntimeView(observation) {
  if (!observation || typeof observation !== "object") {
    return Object.freeze({
      status: "NOT_CONFIGURED",
      reason: "runtime_url_not_configured",
      checked_at: null,
      freshness: "UNKNOWN",
      network_used: false,
      source: null,
      truth_label: null,
      mission_id: null,
      source_record_id: null,
      build: null,
      policy_hash: null,
      policy_status: "UNKNOWN",
      model_binding: null,
      source_freshness: { status: "UNKNOWN", reason: "runtime_not_observed" },
      operation_contract_hash: null,
    });
  }
  return Object.freeze({
    status: ["OBSERVED", "UNAVAILABLE", "UNKNOWN", "NOT_CONFIGURED"].includes(
      observation.status,
    )
      ? observation.status
      : "UNKNOWN",
    reason: safeRuntimeToken(observation.reason),
    checked_at: safeRuntimeToken(observation.checked_at),
    freshness: "UNKNOWN",
    network_used: observation.network_used === true,
    source: observation.status === "OBSERVED" ? "/api/realm" : null,
    truth_label: safeRuntimeToken(observation.truth_label),
    mission_id: safeRuntimeToken(observation.mission_id),
    source_record_id: safeRuntimeToken(observation.source_record_id),
    build: observation.build && typeof observation.build === "object"
      ? Object.freeze({
          source_sha256: safeRuntimeHash(observation.build.source_sha256),
          identity_scope: safeRuntimeToken(observation.build.identity_scope),
          disk_source_sha256: safeRuntimeHash(observation.build.disk_source_sha256),
          source_parity: safeRuntimeHash(observation.build.source_sha256) &&
            safeRuntimeHash(observation.build.disk_source_sha256) &&
            ((observation.build.source_parity === "MATCH" &&
              observation.build.source_sha256 === observation.build.disk_source_sha256) ||
             (observation.build.source_parity === "MISMATCH" &&
              observation.build.source_sha256 !== observation.build.disk_source_sha256))
            ? observation.build.source_parity
            : "UNKNOWN",
        })
      : null,
    policy_hash: safeRuntimeHash(observation.policy_hash),
    policy_status: safeRuntimeToken(observation.policy_status) ?? "UNKNOWN",
    model_binding: observation.model_binding && typeof observation.model_binding === "object"
      ? Object.freeze({
          status: safeRuntimeToken(observation.model_binding.status) ?? "UNKNOWN",
          operation: safeRuntimeToken(observation.model_binding.operation),
          model: safeRuntimeToken(observation.model_binding.model),
          digest: safeRuntimeHash(observation.model_binding.digest),
          provider_observed: observation.model_binding.provider_observed === true,
          invocation_performed: observation.model_binding.invocation_performed === true,
        })
      : null,
    source_freshness: observation.source_freshness && typeof observation.source_freshness === "object"
      ? Object.freeze({
          status: safeRuntimeToken(observation.source_freshness.status) ?? "UNKNOWN",
          reason: safeRuntimeToken(observation.source_freshness.reason) ?? "source_freshness_reason_unknown",
        })
      : Object.freeze({ status: "UNKNOWN", reason: "source_freshness_not_exposed" }),
    operation_contract_hash: safeRuntimeHash(observation.operation_contract_hash),
  });
}

async function fileReadable(path) {
  try {
    await access(path, fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}

async function readProfile(home) {
  const candidates = [
    join(home, "profile.json"),
    join(home, "memory", "profile.json"),
  ];
  for (const path of candidates) {
    if (!(await fileReadable(path))) continue;
    try {
      const data = JSON.parse(await readFile(path, "utf8"));
      const name =
        (typeof data.preferred_name === "string" && data.preferred_name) ||
        (typeof data.name === "string" && data.name) ||
        null;
      const language_code =
        typeof data.language_code === "string"
          ? data.language_code
          : typeof data.language === "string"
            ? data.language
            : null;
      return { name, language_code, source_present: true };
    } catch {
      return { name: null, language_code: null, source_present: false };
    }
  }
  return { name: null, language_code: null, source_present: false };
}

function buildGreeting(profile) {
  const langCode = profile.language_code;
  const tmpl =
    langCode && GREETING_TEMPLATES[langCode]
      ? GREETING_TEMPLATES[langCode]
      : GREETING_TEMPLATES.en;
  if (!profile.source_present || !profile.name) {
    return Object.freeze({
      text: tmpl.welcome_new,
      has_name: false,
      language_code: langCode,
    });
  }
  return Object.freeze({
    text: tmpl.welcome_back.replace("{name}", profile.name),
    has_name: true,
    language_code: langCode,
  });
}

function buildRecommendedNextStep(mission, checkpoint, continuation, keyPresent) {
  if (continuation?.status === "CONTRADICTION") {
    if (continuation.reason === "season_ambiguous") {
      return "Inspect a candidate without changing state: dema season status --season <id>.";
    }
    const reasons = continuation.contradictions
      .map((entry) => entry.reason)
      .filter(Boolean)
      .join(", ");
    return "Resolve the continuation contradiction" + (reasons ? ": " + reasons : "") + ".";
  }
  if (continuation?.status === "BLOCKED") {
    return "Canonical continuation is blocked: " + continuation.reason + ".";
  }
  if (continuation?.status === "VERIFIED" && continuation.next_safe_action) {
    return "Continue the canonical mission: " + continuation.next_safe_action;
  }
  // A live mission outranks the generic suggestion. Without this the home
  // screen greets you and recommends reading receipts while a real mission is
  // open, which forces the human to be the pointer — the exact work the node
  // exists to carry.
  if (mission?.next_safe_action) {
    if (!keyPresent) return "Review the open mission. An authorship key is required before signing; drafting does not require one.";
    return `Continue the open mission: ${mission.next_safe_action}`;
  }
  if (checkpoint?.checkpoint?.resume_command) {
    return `Resume from your last checkpoint: ${checkpoint.checkpoint.resume_command}`;
  }
  return 'Draft a local mission preview with `dema mission draft "Check my local node health"`; setup is optional for a draft.';
}

/// The pointer is DESCRIPTIVE state, never authority. It is surfaced with its
/// own age so a stale pointer is visibly stale rather than silently obeyed, and
/// it can never widen what Dema is permitted to do.
function buildMissionView(mission, now) {
  if (!mission) {
    return Object.freeze({
      present: false,
      note: "No mission pointer found. Dema shows only local state.",
    });
  }
  const updatedAt = mission.updated_at_utc ?? null;
  const parsed = updatedAt ? Date.parse(updatedAt) : Number.NaN;
  const ageHours = Number.isFinite(parsed)
    ? Math.max(0, (now.getTime() - parsed) / 3_600_000)
    : null;
  return Object.freeze({
    present: true,
    status: mission.status ?? null,
    next_safe_action: mission.next_safe_action ?? null,
    updated_at_utc: updatedAt,
    age_hours: ageHours === null ? null : Number(ageHours.toFixed(1)),
    authority: "descriptive_only",
    note: "Pointer describes state; it does not grant authority. Disk wins.",
  });
}

function buildCheckpointView(checkpoint) {
  if (!checkpoint?.checkpoint_present || !checkpoint.checkpoint) {
    return Object.freeze({
      present: false,
      truth_label: checkpoint?.truth_label ?? "CHECKPOINT_ABSENT",
      authority: "descriptive_only",
    });
  }
  const cp = checkpoint.checkpoint;
  return Object.freeze({
    present: true,
    label: cp.label,
    stage: cp.stage,
    next_gear: cp.next_gear,
    resume_command: cp.resume_command,
    sealed_at_iso: cp.sealed_at_iso,
    truth_label: checkpoint.truth_label,
    authority: "descriptive_only",
  });
}

/// Read-only, fail-soft. An unreadable or malformed pointer must never break
/// the home screen: absence degrades to the generic next step, it does not
/// throw and it does not invent a mission.
async function readMissionPointer(explicitPath, home) {
  const localPath = join(home, "active-mission.json");
  // Outsider / throwaway DEMA_HOME must not inherit the host estate pointer.
  // Opt in: BIZRA_ACTIVE_MISSION=<path> or BIZRA_ESTATE_MISSION=1 (reads
  // /data/bizra/ACTIVE_MISSION.json). Authority remains descriptive_only.
  const estateOptIn =
    process.env.BIZRA_ESTATE_MISSION === "1" ||
    process.env.BIZRA_ESTATE_MISSION === "true";
  const candidates = explicitPath
    ? [explicitPath]
    : [
        process.env.BIZRA_ACTIVE_MISSION,
        estateOptIn ? "/data/bizra/ACTIVE_MISSION.json" : null,
      ];
  if (!explicitPath) {
    try {
      const raw = await readFile(localPath, "utf8");
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (error) {
      // A present but malformed home-local projection is a visible absence;
      // do not hide it by falling through to an ambient pointer.
      if (error?.code !== "ENOENT") return null;
    }
  }
  for (const path of candidates.filter(Boolean)) {
    try {
      const raw = await readFile(path, "utf8");
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      // Try the next descriptive projection only when no explicit path was
      // supplied. A malformed explicit fixture must remain malformed.
      if (explicitPath) return null;
    }
  }
  return null;
}

function compareProjection({ mission, checkpoint, savedAt, missionId, nextSafeAction }) {
  const savedMs = Date.parse(savedAt ?? "");
  const compare = (kind, present, projectionMissionId, projectionNext, updatedAt) => {
    if (!present) return Object.freeze({
      status: "ABSENT",
      stale: false,
      reason: null,
      contradictions: Object.freeze([]),
    });
    const contradictions = [];
    const ownerBound =
      missionId !== undefined &&
      missionId !== null &&
      nextSafeAction !== undefined &&
      nextSafeAction !== null;
    if (!ownerBound) {
      return Object.freeze({
        status: "PRESENT_UNBOUND",
        stale: false,
        reason: "projection_without_canonical_owner",
        contradictions: Object.freeze([]),
      });
    }
    if (
      projectionMissionId !== undefined &&
      projectionMissionId !== null &&
      projectionMissionId !== missionId
    ) {
      contradictions.push({
        kind,
        reason: "mission_id_mismatch",
        expected: missionId,
        observed: projectionMissionId,
      });
    }
    if (
      projectionNext !== undefined &&
      projectionNext !== null &&
      projectionNext !== nextSafeAction
    ) {
      contradictions.push({
        kind,
        reason: "next_safe_action_mismatch",
        expected: nextSafeAction,
        observed: projectionNext,
      });
    }
    const observedMs = Date.parse(updatedAt ?? "");
    const stale =
      Number.isFinite(savedMs) &&
      Number.isFinite(observedMs) &&
      observedMs < savedMs;
    return Object.freeze({
      status: contradictions.length
        ? "CONTRADICTION"
        : stale
          ? "STALE"
          : "MATCHING",
      stale,
      reason:
        contradictions[0]?.reason ??
        (stale ? "projection_older_than_canonical" : null),
      contradictions: Object.freeze(contradictions),
    });
  };

  return Object.freeze({
    mission_pointer: compare(
      "mission_pointer",
      Boolean(mission),
      mission?.mission_id,
      mission?.next_safe_action,
      mission?.updated_at_utc,
    ),
    realm_checkpoint: compare(
      "realm_checkpoint",
      Boolean(checkpoint?.checkpoint_present && checkpoint.checkpoint),
      undefined,
      checkpoint?.checkpoint?.next_gear,
      checkpoint?.checkpoint?.sealed_at_iso,
    ),
  });
}

/**
 * Resolve continuation from the existing durable Season owner. The mission
 * pointer and Realm checkpoint remain projections: they can match, be absent,
 * or contradict the owner, but they never win and are never repaired here.
 */
export async function resolveCanonicalContinuation({
  demaHome,
  mission = null,
  checkpoint = null,
  repositoryBinding,
} = {}) {
  const listed = await listSeasons({ demaHome });
  const owner = "season-state-store/HEAD.json";
  if (!listed.ok) {
    return Object.freeze({
      status: "BLOCKED",
      present: false,
      owner,
      reason: listed.reason?.startsWith("season_selection_") ? listed.reason : "season_listing_failed",
      projections: compareProjection({ mission, checkpoint }),
      contradictions: Object.freeze([]),
      authority_delta: 0,
    });
  }
  if (listed.season_ids.length > 1 && !listed.selected_season_id) {
    return Object.freeze({
      status: "CONTRADICTION",
      present: false,
      owner,
      reason: "season_ambiguous",
      season_ids: listed.season_ids,
      contradictions: Object.freeze([
        { kind: "owner", reason: "season_ambiguous", observed: listed.season_ids },
      ]),
      projections: compareProjection({ mission, checkpoint }),
      authority_delta: 0,
    });
  }
  if (listed.season_ids.length === 0) {
    return Object.freeze({
      status: "ABSENT",
      present: false,
      owner,
      reason: "canonical_continuation_absent",
      projection_only: Boolean(mission || checkpoint?.checkpoint_present),
      projections: compareProjection({ mission, checkpoint }),
      contradictions: Object.freeze([]),
      authority_delta: 0,
    });
  }

  const seasonId = listed.selected_season_id ?? listed.season_ids[0];
  const loaded = await loadSeasonHead({ demaHome, seasonId });
  if (!loaded.ok) {
    return Object.freeze({
      status: "BLOCKED",
      present: false,
      owner,
      season_id: seasonId,
      reason: loaded.reason,
      projections: compareProjection({ mission, checkpoint }),
      contradictions: Object.freeze([]),
      authority_delta: 0,
    });
  }
  if (loaded.outcome === "EMPTY") {
    return Object.freeze({
      status: "ABSENT",
      present: false,
      owner,
      season_id: seasonId,
      reason: "canonical_continuation_absent",
      projection_only: Boolean(mission || checkpoint?.checkpoint_present),
      projections: compareProjection({ mission, checkpoint }),
      contradictions: Object.freeze([]),
      authority_delta: 0,
    });
  }

  const state = loaded.state;
  const bindingReady = repositoryBinding?.ok === true &&
    /^[0-9a-f]{40}$/.test(repositoryBinding.commit ?? "") &&
    /^[0-9a-f]{40}$/.test(repositoryBinding.tree ?? "");
  if (!bindingReady) {
    return Object.freeze({
      status: "BLOCKED",
      present: false,
      owner,
      season_id: seasonId,
      reason: repositoryBinding?.reason ?? "executing_repository_binding_required",
      authority_delta: 0,
    });
  }
  const binding = verifyRepositoryBinding(state, {
    repositoryCommit: repositoryBinding.commit,
    repositoryTree: repositoryBinding.tree,
  });
  if (!binding.ok) {
    return Object.freeze({
      status: "BLOCKED",
      present: false,
      owner,
      season_id: seasonId,
      reason: binding.reason,
      authority_delta: 0,
    });
  }

  const projections = compareProjection({
    mission,
    checkpoint,
    savedAt: loaded.receipt.saved_at,
    missionId: state.mission_id,
    nextSafeAction: state.next_safe_action,
  });
  const contradictions = Object.freeze([
    ...(projections.mission_pointer.contradictions ?? []),
    ...(projections.realm_checkpoint.contradictions ?? []),
  ]);
  const status = contradictions.length > 0 ? "CONTRADICTION" : "VERIFIED";
  return Object.freeze({
    status,
    present: status === "VERIFIED",
    owner,
    truth_label:
      status === "VERIFIED"
        ? "SEASON_HEAD_VERIFIED"
        : "CONTINUATION_CONTRADICTION",
    season_id: state.season_id,
    mission_id: state.mission_id,
    mission_phase: state.mission_phase,
    next_safe_action: state.next_safe_action,
    state_sequence: state.state_sequence,
    state_hash: state.state_hash,
    receipt_hash: loaded.receipt.receipt_hash,
    receipt_verified: true,
    pending_consent_count: state.pending_consent.length,
    consent_granted: false,
    last_recall_reference: state.last_recall_reference ?? null,
    authority_delta: 0,
    projections,
    contradictions,
  });
}

export async function gatherFirstLookContext({
  demaHome,
  now = new Date(),
  missionPointerPath,
  repositoryBinding,
} = {}) {
  const home = demaHome || process.env.DEMA_HOME || join(homedir(), ".dema");
  const profile = await readProfile(home);
  const keyPresent = await hasAuthorshipKey(home);
  const mission = await readMissionPointer(missionPointerPath, home);
  const checkpoint = await gatherDemaRealmCheckpoint({ demaHome: home, now });
  const continuation = await resolveCanonicalContinuation({
    demaHome: home,
    mission,
    checkpoint,
    repositoryBinding,
  });
  return Object.freeze({
    dema_home: home,
    profile,
    key_present: keyPresent,
    mission,
    checkpoint,
    continuation,
    now,
  });
}

/// COMPOSITION, not new capability. The bases and the council already existed
/// as their own kernels and neither reached the screen the operator actually
/// types. Surfacing them here is the difference between a node that HAS
/// awareness and a node that SHOWS it. Both are injected, so this stays pure
/// and the home screen degrades to its old shape when either is absent.
function buildNodeView(constellation, council) {
  const bases = constellation?.bases ?? null;
  return Object.freeze({
    bases_known: bases ? bases.length : null,
    dark_capacity_gb: constellation?.dark_capacity_gb ?? null,
    attached_not_enrolled: constellation?.attached_not_enrolled ?? null,
    council_seats: council?.convened ? council.seat_count : null,
    // Carried verbatim from the council rather than recomputed, so the home
    // screen can never present convening as thinking.
    council_reasoning_performed: council?.convened
      ? council.reasoning_performed
      : null,
  });
}

export function buildFirstLookHome(ctx) {
  const greeting = buildGreeting(ctx.profile);
  const mission = buildMissionView(ctx.mission ?? null, ctx.now);
  const checkpoint = buildCheckpointView(ctx.checkpoint ?? null);
  const runtimeObservation = buildRuntimeView(ctx.runtimeObservation ?? null);
  const continuation = ctx.continuation ?? Object.freeze({
    status: "NOT_OBSERVED",
    present: false,
    owner: "season-state-store/HEAD.json",
    reason: "not_supplied",
    authority_delta: 0,
  });
  const node = buildNodeView(ctx.constellation ?? null, ctx.council ?? null);
  const recommended_next_step = buildRecommendedNextStep(
    ctx.mission ?? null,
    ctx.checkpoint ?? null,
    continuation,
    ctx.key_present,
  );
  const effectBoundary = Object.freeze({
    ...DEFAULT_RENDER_EFFECT_BOUNDARY,
    uses_network: runtimeObservation.network_used,
  });
  const boundary = Object.freeze({
    mode: "preview_only",
    runtime_execution_performed: false,
    network_used: runtimeObservation.network_used,
    ...effectBoundary,
  });
  const previewBoundary = runtimeObservation.network_used
    ? "Preview-only · a read-only runtime status request was made; no mission execution or effect from this screen. Governed work stays behind explicit consent."
    : runtimeObservation.reason === "runtime_observation_skipped_safe_mode"
      ? "Safe mode · runtime status request skipped; no network, mission execution, or effect."
      : "Preview-only · no runtime status request was made; no mission execution or effect from this screen. Governed work stays behind explicit consent.";
  const proof_boundary = Object.freeze({
    truth_label: TRUTH_LABELS[2], // TESTED_LOCAL when gates pass in CI
    what_this_proves:
      "The Dema home renders local continuity and, when configured, a read-only Node0 status report with its observation time.",
    what_this_does_not_prove:
      "A reachable status projection does not prove mission execution, policy admission, independent verification, or Node0 closure.",
  });
  const envelope = Object.freeze({
    schema: FIRST_LOOK_HOME_SCHEMA,
    truth_label: "IMPLEMENTED_LOCAL",
    mode: "preview_only",
    rendered_at: ctx.now.toISOString(),
    dema_version: PKG_VERSION,
    greeting,
    recommended_next_step,
    mission,
    checkpoint,
    runtime_observation: runtimeObservation,
    continuation,
    node,
    simple_actions: SIMPLE_ACTIONS,
    preview_boundary: previewBoundary,
    operator_paths: Object.freeze({
      diagnostics: "dema doctor",
      internal_debug: "dema realm --debug",
      technical_homebase: "dema homebase",
    }),
    boundary,
    proof_boundary,
    effect_boundary: effectBoundary,
  });
  const rendered_text = renderFirstLookHome(envelope, { noColor: true });
  return Object.freeze({ ...envelope, rendered_text });
}

function renderCompanionHome(envelope, options) {
  const width = Math.max(32, Math.min(100, Math.floor(Number(options.width)) || 76));
  const style = { ...options, noColor: options.useColor === false || options.noColor };
  const lines = [];
  const add = (text = "", paint = Theme.text) => {
    const safe = String(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ch => `\\u{${ch.codePointAt(0).toString(16)}}`);
    for (const row of wrapTerminalText(safe, width)) {
      const chars = Array.from(row);
      if (chars.length <= width) {
        lines.push(paint(row, style));
      } else {
        for (let i = 0; i < chars.length; i += width) {
          lines.push(paint(chars.slice(i, i + width).join(""), style));
        }
      }
    }
  };
  const sigil = options.termDumb ? "*" : "◆";
  add(`${sigil} DEMA  /  BIZRA · Node0 Companion`, Theme.title);
  add((options.termDumb ? "-" : "─").repeat(Math.min(width, 52)), Theme.muted);
  add(envelope.greeting.text);
  const continuation = envelope.continuation;
  if (continuation?.status !== "VERIFIED") {
    add("one human · one node · receipts, not feelings", Theme.muted);
  }
  add();
  if (continuation?.status === "VERIFIED") {
    add("Your journey", Theme.title);
    add(`Season: ${continuation.season_id} · ${continuation.mission_id}`);
    add("Next: " + continuation.next_safe_action);
    add(`Pending consent: ${continuation.pending_consent_count} (not granted)`, Theme.muted);
    if (continuation.last_recall_reference) {
      add("R&D anchor: " + continuation.last_recall_reference.source_path, Theme.muted);
      add("SHA-256: " + continuation.last_recall_reference.source_sha256, Theme.muted);
    }
    add();
  } else if (["BLOCKED", "CONTRADICTION"].includes(continuation?.status)) {
    add("Your journey needs attention", Theme.warning);
    add(continuation.reason === "season_ambiguous"
      ? "Several histories found. Use home --details to choose."
      : "Continuation blocked: " + continuation.reason, Theme.warning);
    add();
  } else if (envelope.mission?.present) {
    add("Open mission · " + envelope.mission.status, Theme.title);
    add(envelope.recommended_next_step);
    add();
  }
  add("What would help you today?", Theme.title);
  add("  [1] Count a folder · [2] Ask your files", Theme.highlight);
  add("  explore /absolute/folder", Theme.muted);
  if (continuation?.status === "VERIFIED") {
    add("  [3] Return · [4] Doctor · [5] Receipts · [q] quiet · [?] keys", Theme.text);
  } else {
    add("  [3] Return · [4] Check readiness (doctor) · setup", Theme.text);
    add("  [5] View receipts · [q] quiet · [?] keys & search", Theme.text);
    add("Describe any goal — I'll draft it for review.", Theme.muted);
    add('Try: "Help me organize my research"', Theme.muted);
  }
  add();
  const runtime = envelope.runtime_observation;
  if (runtime.status === "OBSERVED") {
    add("HUD: Runtime report " + runtime.truth_label, Theme.muted);
    add(`Policy: ${runtime.policy_status} · ${runtime.model_binding?.provider_observed ? "provider observed" : "model not checked"}`, Theme.warning);
    if (runtime.build?.source_parity === "MISMATCH") add("Runtime source: MISMATCH", Theme.error);
  } else if (runtime.reason === "runtime_response_too_large") {
    add("HUD: Runtime response exceeded the safe limit.", Theme.warning);
  } else {
    add("HUD: Runtime not observed · model not checked", Theme.muted);
  }
  add("Mission executed: unknown · Preview-only. Actions need your consent.", Theme.muted);
  add("return · home --details · receipts · ? help", Theme.muted);
  return lines.join("\n");
}

export function renderFirstLookHome(envelope, { noColor = false, useColor, compact = false, width = 76, palette, termDumb = false } = {}) {
  if (compact) return renderCompanionHome(envelope, { noColor, useColor, width, palette, termDumb });
  const colorOn = useColor !== undefined ? useColor : !noColor;
  const bold = (s) => (colorOn ? `\x1b[1m${s}\x1b[0m` : s);
  const dim = (s) => (colorOn ? `\x1b[2m${s}\x1b[0m` : s);
  const seasonAmbiguous =
    envelope.continuation?.status === "CONTRADICTION" &&
    envelope.continuation.reason === "season_ambiguous";

  const continuityLines =
    envelope.continuation?.status === "VERIFIED"
      ? [
          bold("Journey continuity"),
          "  Season: " + envelope.continuation.season_id,
          "  " +
            envelope.continuation.mission_id +
            " · sequence " +
            envelope.continuation.state_sequence,
          "  Phase: " +
            envelope.continuation.mission_phase +
            " · next: " +
            envelope.continuation.next_safe_action +
            " · pending consent: " +
            envelope.continuation.pending_consent_count +
            " (not granted)",
          ...(envelope.continuation.last_recall_reference
            ? [
                "  R&D anchor: " + envelope.continuation.last_recall_reference.source_path +
                  " · line " + envelope.continuation.last_recall_reference.line,
                dim("  SHA-256: " + envelope.continuation.last_recall_reference.source_sha256),
              ]
            : []),
          dim("  canonical Season state · receipt verified"),
          "",
        ]
      : envelope.continuation?.status === "CONTRADICTION"
        ? [
            bold("Journey continuity"),
            seasonAmbiguous
              ? "  AMBIGUOUS · season_ambiguous"
              : "  CONTRADICTION · " +
                (envelope.continuation.contradictions
                  ?.map((entry) => entry.reason)
                  .filter(Boolean)
                  .join(", ") || envelope.continuation.reason),
            ...(seasonAmbiguous
              ? [
                    "  candidates:",
                    ...(Array.isArray(envelope.continuation.season_ids)
                      ? envelope.continuation.season_ids.map((id) => "    " + id)
                      : []),
                    dim("  inspect without changing state: dema season status --season <id>"),
                    dim("  choose ongoing history: dema season select --season <id>"),
                    dim("  no season selected; state is unchanged"),
                  ]
              : [dim("  recovery is read-only; no state was rewritten")]),
            "",
          ]
        : envelope.continuation?.status === "BLOCKED"
          ? [
              bold("Journey continuity"),
              "  BLOCKED · " + envelope.continuation.reason,
              dim("  recovery is read-only; no state was rewritten"),
              "",
            ]
          : [];

  const runtimeLines = [
    bold("Node0 situation"),
    envelope.runtime_observation.status === "OBSERVED"
      ? `  Runtime reports ${envelope.runtime_observation.truth_label ?? "UNKNOWN"} · GET ${envelope.runtime_observation.source} · checked ${envelope.runtime_observation.checked_at ?? "time UNKNOWN"}`
      : envelope.runtime_observation.status === "NOT_CONFIGURED"
        ? "  Governed runtime · not configured (no direct status URL)."
        : `  ${envelope.runtime_observation.status} · ${envelope.runtime_observation.reason ?? "runtime state unavailable"}` +
          (envelope.runtime_observation.checked_at
            ? ` · checked ${envelope.runtime_observation.checked_at}`
            : ""),
    ...(envelope.runtime_observation.status === "NOT_CONFIGURED"
      ? [
          "  Set BIZRA_NODE0_GOVERNED_RUNTIME_URL to a loopback URL to show this report.",
          "  `dema doctor` reads a separate status adapter.",
        ]
      : []),
    ...(envelope.runtime_observation.status === "OBSERVED"
      ? [
          `  Mission ${envelope.runtime_observation.mission_id ?? "UNKNOWN"} · record ${envelope.runtime_observation.source_record_id ?? "UNKNOWN"}`,
          `  Runtime source parity: ${envelope.runtime_observation.build?.source_parity ?? "UNKNOWN"}`,
          `  Policy: ${envelope.runtime_observation.policy_status}${envelope.runtime_observation.policy_hash ? " · bound hash available" : " · no bound policy hash"}`,
          `  Model: ${envelope.runtime_observation.model_binding?.model ?? "UNKNOWN"} · ${envelope.runtime_observation.model_binding?.provider_observed ? "provider observed" : "provider not observed"} · invocation ${envelope.runtime_observation.model_binding?.invocation_performed ? "performed" : "not performed"}`,
          `  Source freshness: ${envelope.runtime_observation.source_freshness?.status ?? "UNKNOWN"} · ${envelope.runtime_observation.source_freshness?.reason ?? "reason UNKNOWN"} · this runtime report is not an independent receipt`,
          "  Full commitments: dema --json",
        ]
      : []),
    "",
  ];

  const lines = [
    bold("Dema"),
    dim(`companion · v${envelope.dema_version}`),
    "",
    envelope.greeting.text,
    "",
    bold("Recommended next step"),
    `  ${envelope.recommended_next_step}`,
    "",
    ...runtimeLines,
    ...continuityLines,
    ...(envelope.mission?.present
      ? [
          bold("Open mission"),
          `  ${envelope.mission.status ?? "(no status)"}`,
          dim(
            `  observed ${envelope.mission.age_hours ?? "?"}h ago · descriptive only, not authority`,
          ),
          "",
        ]
      : []),
    ...(envelope.checkpoint?.present
      ? [
          bold("Last checkpoint"),
          `  ${envelope.checkpoint.label}` +
            (envelope.checkpoint.stage
              ? ` · ${envelope.checkpoint.stage}`
              : ""),
          dim(
            `  resume: ${envelope.checkpoint.resume_command} · descriptive only, not authority`,
          ),
          "",
        ]
      : []),
    ...(envelope.node?.bases_known || envelope.node?.council_seats
      ? [
          bold("Your node"),
          ...(envelope.node.bases_known
            ? [
                `  ${envelope.node.bases_known} base(s)` +
                  (envelope.node.dark_capacity_gb
                    ? ` · ${envelope.node.dark_capacity_gb} GB unreachable`
                    : "") +
                  (envelope.node.attached_not_enrolled
                    ? ` · ${envelope.node.attached_not_enrolled} attached, not enrolled`
                    : ""),
              ]
            : []),
          ...(envelope.node.council_seats
            ? [
                `  ${envelope.node.council_seats} council seats` +
                  (envelope.node.council_reasoning_performed === false
                    ? dim(" · convened, not yet reasoning")
                    : ""),
              ]
            : []),
          "",
        ]
      : []),
    bold("Quick actions"),
    ...envelope.simple_actions.map(
      (a, i) => `  ${i + 1}. ${a.label} — ${dim(a.command)}`,
    ),
    "",
    dim(envelope.preview_boundary),
    "",
    dim(`Diagnostics: ${envelope.operator_paths.diagnostics}`),
    dim(`Internal detail: ${envelope.operator_paths.internal_debug}`),
  ];
  return lines.join("\n");
}
