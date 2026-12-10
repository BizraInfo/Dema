// DEMA-RETURN-QUEST-TUI-1A — the Workshop Return Quest screen.
//
// WHAT THIS IS: the pure screen contract for "open Dema and see where you left
// off". It composes an injected continuation + receipt into a deterministic
// model, renders it as plain text, and answers "why am I seeing this?" for
// every hold it can produce. `Enter` opens review; it never grants consent.
//
// WHAT THIS IS NOT: a runtime, a state owner, or an executor. It reads nothing,
// writes nothing, calls nothing, and holds no clock — every input is injected.
// Consent is a separate pure evaluation over an EXACT string, and the only
// actions it can name are inspection and read-only resume. An unknown outcome
// offers an inspection route; it never offers a retry, because re-running an
// effect whose outcome is unknown is how a duplicate happens.
//
// Pure kernel: no fs / network / process / clock / random.

import { renderResearchAnswer } from "./tui-formatter.js";

export const RETURN_QUEST_SCREEN_SCHEMA = "bizra.dema.return_quest_screen.v0.1";
export const RETURN_QUEST_TRUTH_LABEL = "RETURN_QUEST_LOCAL_READBACK";
export const RETURN_QUEST_CONSENT_PREFIX = "GO: run";

const WIDTH_DEFAULT = 78;
const ELLIPSIS = "…";

/** Action vocabulary. `retry` is deliberately absent. */
export const RETURN_QUEST_ACTION_KINDS = Object.freeze([
  "inspect",
  "resume",
  "setup",
  "consent_required",
]);

// Fail-closed default: with no classifier, a stored action is NOT read-only.
// Assuming read-only from a string is how an action that needs authority gets
// performed without it.
const UNCLASSIFIED = Object.freeze({
  kind: "unknown",
  why: "no action classifier supplied — classification is UNKNOWN",
});

function clip(text, width) {
  const s = String(text);
  if (s.length <= width) return s;
  if (width <= 1) return s.slice(0, width);
  return s.slice(0, width - 1) + ELLIPSIS;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * The one exact string that authorizes an action. Exact-string consent is the
 * repo law (ADR-005): a near miss is not consent, and this function is the
 * single place the phrase shape is defined.
 */
export function deriveConsentPhrase({ action_id, season_id } = {}) {
  return `${RETURN_QUEST_CONSENT_PREFIX} ${action_id} for season ${season_id}`;
}

/**
 * Pure admission check. Trims nothing, normalizes nothing, and refuses on
 * anything but byte-identical equality with a non-empty expectation.
 */
export function evaluateConsent({ phrase, expected } = {}) {
  if (typeof expected !== "string" || expected.length === 0) {
    return Object.freeze({ admitted: false, reason: "expected_absent" });
  }
  if (typeof phrase !== "string" || phrase.length === 0) {
    return Object.freeze({ admitted: false, reason: "phrase_absent" });
  }
  if (phrase !== expected) {
    return Object.freeze({ admitted: false, reason: "phrase_mismatch" });
  }
  return Object.freeze({ admitted: true, reason: null });
}

function receiptView(receipt) {
  if (isObject(receipt) && receipt.verdict === "VERIFIED" && typeof receipt.hash === "string") {
    return Object.freeze({
      state: "VERIFIED",
      hash: receipt.hash,
      attempt_id: receipt.attempt_id ?? null,
      inspect_command: "dema receipts",
    });
  }
  return Object.freeze({
    state: "UNKNOWN",
    reason: isObject(receipt) ? (receipt.reason ?? "receipt_not_verified") : "receipt_absent",
    hash: null,
    // The only route out of UNKNOWN is looking, not re-running.
    inspect_command: "dema receipts",
  });
}

function seasonView(continuation) {
  if (!isObject(continuation) || !continuation.season_id) {
    return Object.freeze({
      id: null, state_sequence: null, state_hash: null,
      status: continuation?.status ?? "ABSENT",
    });
  }
  return Object.freeze({
    id: continuation.season_id,
    state_sequence: continuation.state_sequence ?? null,
    state_hash: continuation.state_hash ?? null,
    status: continuation.status ?? "UNKNOWN",
  });
}

function missionView(continuation) {
  if (!isObject(continuation) || !continuation.mission_id) {
    return Object.freeze({ id: null, phase: null, next_safe_action: null });
  }
  return Object.freeze({
    id: continuation.mission_id,
    phase: continuation.mission_phase ?? null,
    next_safe_action: continuation.next_safe_action ?? null,
  });
}

function holdFor(continuation, pendingConsent) {
  if (isObject(continuation) && continuation.status === "CONTRADICTION") {
    const reasons = (continuation.contradictions ?? [])
      .map((entry) => entry?.reason)
      .filter(Boolean)
      .join(", ");
    const candidates = continuation.season_ids ?? [];
    return Object.freeze({
      code: "CONTINUATION_CONTRADICTION",
      why: candidates.length
        ? "Several saved Seasons are available. Choose one to review."
        : `The saved continuation contradicts another projection${reasons ? `: ${reasons}` : ""}. Dema will not pick a winner for you.`,
      inspect: Object.freeze(candidates.length
        ? candidates.map((id) => `dema return --season ${id}`)
        : ["dema season status --season <id>", "dema receipts"]),
    });
  }
  if (isObject(continuation) && continuation.status === "BLOCKED") {
    return Object.freeze({
      code: "CONTINUATION_BLOCKED",
      why: `The canonical continuation is blocked: ${continuation.reason ?? "reason_unstated"}.`,
      inspect: Object.freeze(["dema season status", "dema receipts"]),
    });
  }
  if (Array.isArray(pendingConsent) && pendingConsent.length > 0) {
    const phrases = pendingConsent
      .map((entry) => (isObject(entry) ? entry.phrase : entry))
      .filter((p) => typeof p === "string" && p.length > 0);
    return Object.freeze({
      code: "PENDING_CONSENT",
      why: `A consent request is waiting and has NOT been granted: ${phrases.join(" | ")}`,
      inspect: Object.freeze(["dema season status"]),
    });
  }
  return null;
}

function primaryActionFor(continuation, receipt, classify) {
  if (isObject(continuation) && continuation.status === "CONTRADICTION") {
    return Object.freeze({
      id: "INSPECT_SEASON", kind: "inspect", label: "Inspect the candidate continuations",
      requires_consent: false, consent_phrase: null,
    });
  }
  if (isObject(continuation) && continuation.status === "BLOCKED") {
    return Object.freeze({
      id: "INSPECT_CONTINUATION", kind: "inspect", label: "Inspect why the continuation is blocked",
      requires_consent: false, consent_phrase: null,
    });
  }
  if (isObject(continuation) && continuation.status === "VERIFIED" && continuation.next_safe_action) {
    // The stored token is DATA. Whether acting on it is read-only is a property
    // owned by whoever owns that action, and it arrives as an injected answer.
    const verdict = classify(continuation.next_safe_action) ?? UNCLASSIFIED;
    const readOnly = verdict.kind === "read_only" || verdict.kind === "inspect";
    const classifiedEffect = verdict.kind === "consequential";
    return Object.freeze({
      id: continuation.next_safe_action,
      kind: readOnly ? "resume" : "consent_required",
      label: readOnly
        ? `Continue the canonical mission: ${continuation.next_safe_action}`
        : classifiedEffect
          ? `Prepare ${continuation.next_safe_action} (consent required)`
          : "Inspect the stored next step; its permissions are unknown",
      requires_consent: !readOnly,
      consent_phrase: classifiedEffect
        ? deriveConsentPhrase({
            action_id: continuation.next_safe_action,
            season_id: continuation.season_id ?? "unselected",
          })
        : null,
      why: verdict.why ?? null,
      classification: verdict.kind,
    });
  }
  if (receiptView(receipt).state === "UNKNOWN") {
    return Object.freeze({
      id: "INSPECT_RECEIPTS", kind: "inspect", label: "Inspect local receipts",
      requires_consent: false, consent_phrase: null,
    });
  }
  return Object.freeze({
    id: "SELECT_OR_SAVE_SEASON", kind: "setup", label: "Save or select a Season checkpoint",
    requires_consent: false, consent_phrase: null,
  });
}

/**
 * Compose the screen model. Deterministic: identical inputs produce identical
 * output, byte for byte (the `now` input is carried, never read from a clock).
 */
export function buildReturnQuestScreen(ctx = {}) {
  const { continuation = null, receipt = null, pending_consent = [], now = null } = ctx;
  const season = seasonView(continuation);
  const mission = missionView(continuation);
  const hold = holdFor(continuation, pending_consent);
  const classify =
    typeof ctx.classify_action === "function" ? ctx.classify_action : () => UNCLASSIFIED;
  const primary_action = primaryActionFor(continuation, receipt, classify);

  return Object.freeze({
    schema: RETURN_QUEST_SCREEN_SCHEMA,
    truth_label: RETURN_QUEST_TRUTH_LABEL,
    mode: "workshop",
    observed_at: now instanceof Date ? now.toISOString() : null,
    season,
    mission,
    continuity: Object.freeze({
      status: season.status,
      basis: season.status === "VERIFIED" ? "season_head_verified_from_stored_bytes" : "not_verified",
    }),
    last_verified_receipt: receiptView(receipt),
    ...(ctx.savedAnswer ? { saved_answer: Object.freeze({
      ...ctx.savedAnswer,
      ...(ctx.savedAnswer.ok ? {
        source_refs: Object.freeze([...ctx.savedAnswer.source_refs]),
        source_hashes: Object.freeze([...ctx.savedAnswer.source_hashes]),
      } : {}),
    }) } : {}),
    hold,
    primary_action,
    secondary_actions: Object.freeze([]),
    review: Object.freeze({
      // `Enter` opens this. It is a review, not an admission.
      opens: "review",
      grants_consent: false,
      consent_requires_exact_phrase: true,
    }),
    boundary: Object.freeze({
      authority_delta: 0,
      consent_granted: false,
      executed: false,
      model_invocation: false,
      network: false,
      writes: false,
    }),
  });
}

/** witr-style answer to "why am I seeing this?". Never empty. */
export function explainWhyVisible(model) {
  const lines = [];
  if (model?.season?.id) {
    lines.push(
      `Season ${model.season.id} is shown because the stored continuation verified (${model.continuity.status}).`,
    );
  } else if (model?.continuity?.status === "ABSENT") {
    lines.push("No season is shown because no saved continuation was found on disk.");
  } else {
    lines.push("No season was selected. Review the hold before continuing.");
  }
  const r = model?.last_verified_receipt;
  if (r?.state === "VERIFIED") {
    lines.push(`The result is shown because receipt ${r.hash} verified.`);
  } else if (r) {
    lines.push(
      `The outcome is UNKNOWN (${r.reason}). Dema shows the inspection route instead of repeating an effect: ${r.inspect_command}.`,
    );
  }
  if (model?.hold) lines.push(`Hold ${model.hold.code}: ${model.hold.why}`);
  if (model?.primary_action) {
    lines.push(
      `Suggested next step: ${model.primary_action.label}. Nothing has been authorized here.`,
    );
  }
  lines.push("Nothing here grants permission; consent is a separate exact string.");
  return Object.freeze(lines);
}

/** Deterministic plain-text render. Width-stable; no ANSI when noColor. */
export function renderReturnQuestScreen(model, opts = {}) {
  const width = Number.isInteger(opts.width) && opts.width > 8 ? opts.width : WIDTH_DEFAULT;
  const out = [];
  const push = (s = "") => out.push(clip(s, width));

  push("DEMA · Workshop");
  const title = model?.season?.id ? `Season ${model.season.id}`
    : model?.continuity?.status === "ABSENT" ? "No saved season" : "No Season selected";
  push(title);
  push("");

  if (model?.saved_answer) {
    push(model.saved_answer.historical_repository ? "Historical research answer · previous release" : "Saved research answer");
    if (model.saved_answer.ok) {
      out.push(renderResearchAnswer(model.saved_answer.answer, width));
      push("Source hashes recorded at save time");
      for (const hash of model.saved_answer.source_hashes) out.push(renderResearchAnswer(hash, width));
    } else {
      push(`Unavailable: ${model.saved_answer.reason}`);
    }
    push("");
  }
  push(`Mission   ${model?.mission?.id ?? "none"}`);
  push(`Phase     ${model?.mission?.phase ?? "none"}`);
  push(`Receipt   ${model?.last_verified_receipt?.state === "VERIFIED" ? model.last_verified_receipt.hash : "UNKNOWN"}`);
  if (model?.last_verified_receipt?.state !== "VERIFIED") {
    push(`          inspect: ${model?.last_verified_receipt?.inspect_command ?? "dema receipts"}`);
  }
  push("");

  if (model?.hold) {
    push(`HOLD      ${model.hold.code}`);
    push(`          ${model.hold.why}`);
    for (const cmd of model.hold.inspect ?? []) push(`          inspect: ${cmd}`);
    push("");
  }

  push(`Next      ${model?.primary_action?.label ?? "nothing to do"}`);
  push("");
  if (opts.interactive) push("Enter review · ? why · q quit");
  push("Mission executed is never inferred; permissions are never inherited.");
  return out.join("\n");
}
