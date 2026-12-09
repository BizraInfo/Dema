// NODE0-MINIMUM-SEASON-SAVE-RESUME-1A — Durable local season state: save, status and
// resume a bounded Node0 continuation checkpoint from disk alone.
//
// WHAT THIS IS: the pure half of the season-state slice. It owns the state
// contract, the semantic hash, the chain-link algebra and every fail-closed
// refusal reason. It decides WHAT is well-formed and WHAT a hash must be.
//
// WHAT THIS IS NOT: it never touches a disk. Publication, fsync, HEAD
// replacement and the concurrency fence live in
// packages/receipts/src/season-state-store.js, which is the only module allowed
// to bind these shapes to bytes. A pure kernel can validate SHAPE; only the
// store can prove BINDING, so `verifySeasonState` re-derives from the payload's
// OWN fields and never trusts a passed-in flag.
//
// Pure kernel: no fs / network / process / clock / random. Every claim here is a
// preview; the boundary is all-false. `saved_at` is DATA that flows through this
// kernel — it is never read from a clock here, and it is deliberately excluded
// from the semantic hash (see SEMANTIC_STATE_FIELDS).
//
// M5.1B: hash-bearing slices use the ONE canonical byte contract — no local
// serializer copy. Unsupported values (undefined, NaN, sparse arrays,
// accessors, ...) fail closed inside packages/canon with registered error
// codes. This kernel's path is registered in
// CANONICAL_JSON_V1_REGISTERED_CONSUMERS (scripts/review/canonical-json-v1-check.mjs).
import { CANONICAL_JSON_V1_ALGORITHM } from "../../canon/src/canonical-json-v1.js";
import { CanonicalJsonV1Error } from "../../canon/src/canonical-json-errors.js";
import { sha256CanonicalJsonV1 } from "../../canon/src/sha256-canonical-json-v1.js";

export const SEASON_STATE_SCHEMA = "bizra.dema.node0_season_state.v0.1";
export const SEASON_RECEIPT_SCHEMA = "bizra.dema.node0_season_save_receipt.v0.1";
export const SEASON_HEAD_SCHEMA = "bizra.dema.node0_season_head.v0.1";

export const SEASON_STATE_DOMAIN = "BIZRA:NODE0_SEASON_STATE:v1";
export const SEASON_RECEIPT_DOMAIN = "BIZRA:NODE0_SEASON_SAVE_RECEIPT:v1";
export const SEASON_HEAD_DOMAIN = "BIZRA:NODE0_SEASON_HEAD:v1";

export const NODE0_MINIMUM_SEASON_SAVE_RESUME_SCHEMA = SEASON_STATE_SCHEMA;
export const NODE0_MINIMUM_SEASON_SAVE_RESUME_TRUTH_LABEL =
  "NODE0_MINIMUM_SEASON_SAVE_RESUME_MEASURED_REPO";
export const NODE0_MINIMUM_SEASON_SAVE_RESUME_GO_PHRASE =
  "GO: node0 minimum season save resume preview";

// The exact semantic surface the state hash covers, in contract order.
//
// `saved_at` is ABSENT on purpose. The mission contract forbids uncontrolled
// clock data inside the semantic hash: two processes that reconstruct the same
// continuation must agree on its identity regardless of when they saved. The
// clock is not thereby unbound — the save receipt binds `saved_at` alongside
// `state_hash`, so the time IS attested, just not allowed to change what the
// state IS. `state_hash` is absent because it is the output.
export const SEMANTIC_STATE_FIELDS = Object.freeze([
  "schema",
  "domain",
  "season_id",
  "mission_id",
  "mission_contract_hash",
  "mission_phase",
  "completed_steps",
  "next_safe_action",
  "must_not_repeat",
  "pending_consent",
  "last_receipt_hash",
  "repository_commit",
  "repository_tree",
  "state_sequence",
  "previous_state_hash",
  "truth_label",
  "boundary",
]);

// Full on-disk field set = semantic fields + the clock + the derived hash.
export const STATE_FIELDS = Object.freeze([
  ...SEMANTIC_STATE_FIELDS,
  "saved_at",
  "state_hash",
]);

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHA40_RE = /^[0-9a-f]{40}$/;
const TAGGED_SHA256_RE = /^sha256:[0-9a-f]{64}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const PHASE_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const ACTION_RE = /^[A-Z][A-Z0-9_]{0,95}$/;

// canonical-json.v1 caps arrays at 1024; refuse earlier with a named reason so a
// caller sees "too many steps", not a serializer error code.
export const MAX_STEPS = 512;
export const MAX_MUST_NOT_REPEAT = 512;
export const MAX_PENDING_CONSENT = 64;
export const MAX_TEXT_BYTES = 4096;

// ── secret rejection ────────────────────────────────────────────────────────
// A season file is durable, world-readable-by-the-operator context. Anything
// that looks like a live credential is refused at the contract boundary rather
// than persisted and regretted. Patterns are shape-based, not entropy-based:
// entropy alone would reject legitimate SHA-bearing state.
const SENSITIVE_NAME_RE =
  /(^|[._-])(token|secret|password|passwd|passphrase|api[._-]?key|private[._-]?key|credential|access[._-]?key|session[._-]?key|bearer)s?([._-]|$)/i;

const SECRET_VALUE_PATTERNS = Object.freeze([
  ["github_token", /\bgh[pousr]_[A-Za-z0-9]{20,}/],
  ["openai_key", /\bsk-[A-Za-z0-9_-]{20,}/],
  ["aws_access_key_id", /\bAKIA[0-9A-Z]{16}\b/],
  ["slack_token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ["private_key_block", /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
  ["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  // Environment-variable carriage: only when the NAME itself is sensitive, so
  // "STATE_SEQUENCE=2" passes and "GITHUB_TOKEN=..." does not.
  [
    "env_assignment",
    /\b[A-Z][A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSPHRASE|API_KEY|PRIVATE_KEY|CREDENTIAL|ACCESS_KEY)[A-Z0-9_]*\s*=\s*\S+/,
  ],
]);

/**
 * Walk every string in `value` (keys and values) hunting credential shapes.
 * Pure and total: returns a list of findings, never throws.
 * @returns {{path:string, kind:string}[]}
 */
export function findSecretBearingFields(value, path = "$", out = [], depth = 0) {
  if (depth > 64) return out;
  if (typeof value === "string") {
    for (const [kind, re] of SECRET_VALUE_PATTERNS) {
      if (re.test(value)) out.push({ path, kind });
    }
    return out;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      findSecretBearingFields(value[i], `${path}[${i}]`, out, depth + 1);
    }
    return out;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) {
      // A sensitive-looking NAME only matters when the value could actually
      // carry a credential. `token_minted: false` is this slice's own all-false
      // boundary flag, not a token — flagging it on the name alone would refuse
      // every legitimate state this kernel builds.
      if (SENSITIVE_NAME_RE.test(key) && typeof value[key] === "string" && value[key].length > 0) {
        out.push({ path: `${path}.${key}`, kind: "sensitive_field_name" });
      }
      findSecretBearingFields(value[key], `${path}.${key}`, out, depth + 1);
    }
  }
  return out;
}

// All-false boundary invariant. These keys mirror the capability-truth-registry
// row boundary — keep them all false; flipping any one is an execution claim.
export function node0MinimumSeasonSaveResumeBoundary() {
  return Object.freeze({
    execution_allowed: false,
    daemon_started: false,
    network_used: false,
    token_minted: false,
    wallet_accessed: false,
    live_execution_performed: false,
    file_mutation_performed: false,
    model_invocation_performed: false,
  });
}

function isBoundedText(v, max = MAX_TEXT_BYTES) {
  return typeof v === "string" && v.length > 0 && Buffer.byteLength(v, "utf8") <= max;
}

/**
 * Positively validate a season-state against the frozen contract. Absence of a
 * block is never validation — every field must PROVE its shape.
 *
 * Two callers, two contracts. A CALLER supplies the semantic facts and lets the
 * store derive the chain position, because only the store can read HEAD; a
 * STORED state must already carry that position or the chain has a hole. Folding
 * both into one required-field set would either reject every legitimate caller
 * or accept a stored state with no sequence — so `requireSequence` names which
 * of the two is being checked.
 *
 * @param {object} input
 * @param {{requireSequence?: boolean}} [opts] requireSequence: this is a stored
 *   state read back from disk, not caller input.
 * @returns {{ok:boolean, blocked_by:string[]}}
 */
export function validateSeasonStateInput(input, { requireSequence = false } = {}) {
  const blocked_by = [];
  const push = (r) => { if (!blocked_by.includes(r)) blocked_by.push(r); };

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return Object.freeze({ ok: false, blocked_by: Object.freeze(["input_not_object"]) });
  }

  if (!ID_RE.test(String(input.season_id ?? ""))) push("season_id_malformed");
  if (!ID_RE.test(String(input.mission_id ?? ""))) push("mission_id_malformed");
  if (!PHASE_RE.test(String(input.mission_phase ?? ""))) push("mission_phase_malformed");
  // NODE0-SEASON-ACTION-AUTHORITY-1A widened this STRICTLY: a bare
  // UPPER_SNAKE token stays legal exactly as before, and the canonical
  // `ACTION:<ID>` form is additionally accepted so a machine-checkable action
  // can be named here. Widening only adds accepted values — every state that
  // validated before this change still validates, and its hash is untouched.
  if (!isSeasonNextActionToken(input.next_safe_action)) push("next_safe_action_malformed");

  if (!SHA40_RE.test(String(input.repository_commit ?? ""))) push("repository_commit_malformed");
  if (!SHA40_RE.test(String(input.repository_tree ?? ""))) push("repository_tree_malformed");

  // Optional-but-typed anchors: null is legal, a wrong shape is not.
  for (const f of ["mission_contract_hash", "last_receipt_hash"]) {
    const v = input[f];
    if (v !== null && v !== undefined && !TAGGED_SHA256_RE.test(String(v))) push(`${f}_malformed`);
  }

  const seqProvided = input.state_sequence !== undefined;
  const seq = input.state_sequence;
  if (seqProvided) {
    if (!Number.isInteger(seq) || seq < 1) push("state_sequence_malformed");
  } else if (requireSequence) {
    push("state_sequence_malformed");
  }
  // An unstated position means genesis for validation purposes only; the store
  // always overrides it with the position it derived from HEAD.
  const seqEff = seqProvided && Number.isInteger(seq) ? seq : 1;

  const prev = input.previous_state_hash;
  if (prev !== null && prev !== undefined && !TAGGED_SHA256_RE.test(String(prev))) {
    push("previous_state_hash_malformed");
  }
  // Sequence 1 is the genesis link and may have no predecessor; every later
  // sequence MUST name one, or the chain has a hole that verification would
  // silently accept.
  const hasPrev = prev !== null && prev !== undefined;
  if (seqEff === 1 && hasPrev) push("genesis_must_not_have_previous");
  if (seqEff > 1 && !hasPrev) push("previous_state_hash_required");

  // completed_steps: deterministic (caller order preserved) and duplicate-free.
  // Duplicates are REFUSED, never silently deduped — a silent dedupe destroys
  // the caller's record of what actually ran.
  const steps = input.completed_steps;
  if (!Array.isArray(steps)) push("completed_steps_not_array");
  else if (steps.length > MAX_STEPS) push("completed_steps_too_many");
  else if (!steps.every((s) => isBoundedText(s))) push("completed_steps_malformed");
  else if (new Set(steps).size !== steps.length) push("completed_steps_duplicate");

  // must_not_repeat: preserved byte-exactly. No sort, no dedupe, no trim.
  const mnr = input.must_not_repeat;
  if (!Array.isArray(mnr)) push("must_not_repeat_not_array");
  else if (mnr.length > MAX_MUST_NOT_REPEAT) push("must_not_repeat_too_many");
  else if (!mnr.every((s) => isBoundedText(s))) push("must_not_repeat_malformed");

  // consequence_refs is OPTIONAL — the isnad edge. Each recalled consequence
  // names the receipt that PRODUCED it. Absent is legal, so historical states
  // stay byte-identical; present must bind to a consequence actually carried
  // above, exactly once, by tagged digest. A ref to a consequence this season
  // does not recall is refused rather than stored: an isnad that cites
  // something outside its own record is decoration.
  const crs = input.consequence_refs;
  if (crs !== undefined && crs !== null) {
    if (!Array.isArray(crs)) push("consequence_refs_not_array");
    else if (crs.length > MAX_MUST_NOT_REPEAT) push("consequence_refs_too_many");
    else {
      const seen = new Set();
      for (const ref of crs) {
        if (!ref || typeof ref !== "object" || Array.isArray(ref)) { push("consequence_refs_malformed"); break; }
        if (!Object.keys(ref).every((k) => k === "consequence" || k === "producing_receipt_ref")) {
          push("consequence_refs_malformed"); break;
        }
        if (!isBoundedText(ref.consequence)) { push("consequence_refs_malformed"); break; }
        if (!TAGGED_SHA256_RE.test(String(ref.producing_receipt_ref))) { push("consequence_ref_malformed"); break; }
        if (!Array.isArray(mnr) || !mnr.includes(ref.consequence)) { push("consequence_ref_unrecalled"); break; }
        if (seen.has(ref.consequence)) { push("consequence_ref_duplicate"); break; }
        seen.add(ref.consequence);
      }
    }
  }

  // pending_consent: always an array; empty means none. Resume never grants it.
  const pc = input.pending_consent;
  if (!Array.isArray(pc)) push("pending_consent_shape_invalid");
  else if (pc.length > MAX_PENDING_CONSENT) push("pending_consent_shape_invalid");
  else if (
    !pc.every(
      (e) =>
        e &&
        typeof e === "object" &&
        !Array.isArray(e) &&
        isBoundedText(e.phrase) &&
        isBoundedText(e.scope) &&
        Object.keys(e).every((k) => k === "phrase" || k === "scope"),
    )
  ) {
    push("pending_consent_shape_invalid");
  }

  // pending_effect is OPTIONAL. Absent is legal; present must be exact.
  if (input.pending_effect !== undefined && input.pending_effect !== null) {
    for (const reason of validatePendingEffect(input.pending_effect)) push(reason);
  }

  if (input.saved_at !== undefined && !ISO_RE.test(String(input.saved_at))) push("saved_at_malformed");

  if (findSecretBearingFields(input).length > 0) push("secret_bearing_state");

  return Object.freeze({ ok: blocked_by.length === 0, blocked_by: Object.freeze(blocked_by) });
}

// ── NODE0-SEASON-ACTION-AUTHORITY-1A ────────────────────────────────────────
// A canonical action entry is the machine-readable half of `next_safe_action`
// and `must_not_repeat`. Human prose in those arrays is PRESERVED but is never
// interpreted: policy is exact-string or it is not policy. `ACTION_RE` above is
// reused unchanged — the action-ID law was already this kernel's contract.
export const SEASON_ACTION_PREFIX = "ACTION:";
export const SEASON_PENDING_EFFECT_SCHEMA = "bizra.dema.season_pending_effect.v0.1";
export const SEASON_PENDING_EFFECT_KIND = "bounded_local_rename";
export const SEASON_PENDING_EFFECT_FIELDS = Object.freeze([
  "schema", "action_id", "transaction_id", "prepared_intent_hash", "effect_kind",
]);

/** Exact canonical entry for an action id. No trimming, folding or normalizing. */
export function canonicalSeasonAction(actionId) {
  return `${SEASON_ACTION_PREFIX}${actionId}`;
}

export function isValidSeasonActionId(actionId) {
  return typeof actionId === "string" && ACTION_RE.test(actionId);
}

/**
 * A legal `next_safe_action`: either the historical bare UPPER_SNAKE token or
 * the canonical `ACTION:<ID>` form. Bare tokens remain legal so no persisted
 * state is invalidated by this slice.
 */
export function isSeasonNextActionToken(value) {
  const s = String(value ?? "");
  if (ACTION_RE.test(s)) return true;
  return s.startsWith(SEASON_ACTION_PREFIX) && ACTION_RE.test(s.slice(SEASON_ACTION_PREFIX.length));
}

/**
 * Shape law for the optional pending-effect binding. Pure.
 * Partial, over-specified or mistyped objects fail closed.
 */
export function validatePendingEffect(pe) {
  const bad = [];
  if (pe === null || typeof pe !== "object" || Array.isArray(pe)) return ["pending_effect_shape_invalid"];
  const keys = Object.keys(pe).sort();
  const expect = [...SEASON_PENDING_EFFECT_FIELDS].sort();
  if (keys.length !== expect.length || keys.some((k, i) => k !== expect[i])) {
    bad.push("pending_effect_fields_unexpected");
  }
  if (pe.schema !== SEASON_PENDING_EFFECT_SCHEMA) bad.push("pending_effect_schema_invalid");
  if (!isValidSeasonActionId(pe.action_id)) bad.push("pending_effect_action_id_malformed");
  // Typed before matched. `String(7)` yields "7", which satisfies ID_RE — so a
  // number would have been accepted as a transaction id. A non-string is a type
  // confusion, not a formatting slip, and must fail before the regex runs.
  if (typeof pe.transaction_id !== "string" || !ID_RE.test(pe.transaction_id)) {
    bad.push("pending_effect_transaction_id_malformed");
  }
  if (typeof pe.prepared_intent_hash !== "string" || !TAGGED_SHA256_RE.test(pe.prepared_intent_hash)) {
    bad.push("pending_effect_intent_hash_malformed");
  }
  if (pe.effect_kind !== SEASON_PENDING_EFFECT_KIND) bad.push("pending_effect_kind_invalid");
  return bad;
}

/** The exact subset the state hash covers, assembled in contract order. */
export function semanticStateBody(state) {
  const body = {};
  for (const f of SEMANTIC_STATE_FIELDS) body[f] = state[f];
  // Additive by omission: the key is present in the canonical bytes ONLY when
  // the state actually carries a pending effect. A historical state therefore
  // hashes to exactly what it hashed to before this field existed — no
  // migration, no `pending_effect: null` placeholder, no changed identity.
  if (state.pending_effect !== undefined && state.pending_effect !== null) {
    body.pending_effect = state.pending_effect;
  }
  // Same law for the isnad edge: a consequence binding exists in the canonical
  // bytes only when the state carries one. A pre-slice state hashes to exactly
  // what it hashed to before `consequence_refs` was a legal field.
  if (state.consequence_refs !== undefined && state.consequence_refs !== null) {
    body.consequence_refs = state.consequence_refs;
  }
  return body;
}

/**
 * Hash the semantic subset. Domain is carried INSIDE the body (it is the first
 * semantic field), so the canonical bytes are self-describing and a hash can
 * never be replayed under a different domain.
 */
export function hashSeasonState(state) {
  return sha256CanonicalJsonV1(semanticStateBody(state));
}

/**
 * Assemble a complete, hashed season state from validated input.
 * @returns {{ok:true, state:object}|{ok:false, blocked_by:string[]}}
 */
export function buildSeasonState(input) {
  const check = validateSeasonStateInput(input);
  if (!check.ok) return Object.freeze({ ok: false, blocked_by: check.blocked_by });

  const body = {
    schema: SEASON_STATE_SCHEMA,
    domain: SEASON_STATE_DOMAIN,
    season_id: input.season_id,
    mission_id: input.mission_id,
    mission_contract_hash: input.mission_contract_hash ?? null,
    mission_phase: input.mission_phase,
    completed_steps: Object.freeze([...input.completed_steps]),
    next_safe_action: input.next_safe_action,
    must_not_repeat: Object.freeze([...input.must_not_repeat]),
    pending_consent: Object.freeze(
      input.pending_consent.map((e) => Object.freeze({ phrase: e.phrase, scope: e.scope })),
    ),
    last_receipt_hash: input.last_receipt_hash ?? null,
    repository_commit: input.repository_commit,
    repository_tree: input.repository_tree,
    state_sequence: input.state_sequence ?? 1,
    previous_state_hash: input.previous_state_hash ?? null,
    truth_label: NODE0_MINIMUM_SEASON_SAVE_RESUME_TRUTH_LABEL,
    boundary: node0MinimumSeasonSaveResumeBoundary(),
  };

  // Carried through ONLY when supplied, mirroring semanticStateBody: an absent
  // pending effect must leave the state shape — and therefore the hash —
  // byte-identical to a pre-slice state.
  if (input.pending_effect !== undefined && input.pending_effect !== null) {
    body.pending_effect = Object.freeze({
      schema: input.pending_effect.schema,
      action_id: input.pending_effect.action_id,
      transaction_id: input.pending_effect.transaction_id,
      prepared_intent_hash: input.pending_effect.prepared_intent_hash,
      effect_kind: input.pending_effect.effect_kind,
    });
  }

  if (input.consequence_refs !== undefined && input.consequence_refs !== null) {
    body.consequence_refs = Object.freeze(
      input.consequence_refs.map((ref) => Object.freeze({
        consequence: ref.consequence,
        producing_receipt_ref: ref.producing_receipt_ref,
      })),
    );
  }

  let state_hash;
  try {
    state_hash = hashSeasonState(body);
  } catch (err) {
    const code = err instanceof CanonicalJsonV1Error ? err.code : "canonicalization_failed";
    return Object.freeze({ ok: false, blocked_by: Object.freeze([`canonicalization_failed:${code}`]) });
  }

  return Object.freeze({
    ok: true,
    state: Object.freeze({ ...body, saved_at: input.saved_at ?? null, state_hash }),
  });
}

/**
 * NODE0-SEASON-ACTION-AUTHORITY-1A — the canonical Season action predicate.
 *
 * Answers exactly one question: does this verified Season State permit ASKING
 * for this action? It is pure — no disk, network, clock, randomness, process,
 * consent or FATE — and it carries `authority_delta: 0` by construction.
 *
 * A successful result means ELIGIBLE_TO_REQUEST_CONSENT_AND_FATE and nothing
 * more. It is not consent, not a FATE verdict, and not permission to execute.
 * Absence from `must_not_repeat` grants nothing; it only fails to forbid.
 */
export function evaluateSeasonActionAuthority({
  actionId,
  seasonState,
  repositoryCommit,
  repositoryTree,
} = {}) {
  const deny = (verdict, reason, extra = {}) =>
    Object.freeze({
      ok: false,
      verdict,
      action_id: typeof actionId === "string" ? actionId : null,
      canonical_action: isValidSeasonActionId(actionId) ? canonicalSeasonAction(actionId) : null,
      next_action_matches: false,
      repository_binding_valid: false,
      matched_prohibition: null,
      duplicate_prohibition: false,
      consent_still_required: true,
      fate_still_required: true,
      authority_delta: 0,
      reason,
      ...extra,
    });

  if (!isValidSeasonActionId(actionId)) return deny("REFUSED", "action_id_malformed");
  if (!seasonState || typeof seasonState !== "object" || Array.isArray(seasonState)) {
    return deny("REFUSED", "season_state_not_object");
  }

  const verified = verifySeasonState(seasonState);
  if (!verified.ok) return deny("REFUSED", `season_state_unverified:${verified.reason}`);

  const canonical = canonicalSeasonAction(actionId);

  const binding = verifyRepositoryBinding(seasonState, { repositoryCommit, repositoryTree });
  if (!binding.ok) return deny("REFUSED", binding.reason);

  // Duplicate canonical entries are ambiguous policy. Fail closed rather than
  // pick one — two rules for one action is a contract defect, not a tie.
  const mnr = Array.isArray(seasonState.must_not_repeat) ? seasonState.must_not_repeat : [];
  const exactHits = mnr.filter((e) => e === canonical).length;
  if (exactHits > 1) {
    return Object.freeze({
      ok: false,
      verdict: "REFUSED",
      action_id: actionId,
      canonical_action: canonical,
      next_action_matches: seasonState.next_safe_action === canonical,
      repository_binding_valid: true,
      matched_prohibition: canonical,
      duplicate_prohibition: true,
      consent_still_required: true,
      fate_still_required: true,
      authority_delta: 0,
      reason: "duplicate_canonical_prohibition",
    });
  }
  if (exactHits === 1) {
    return Object.freeze({
      ok: false,
      verdict: "REFUSED",
      action_id: actionId,
      canonical_action: canonical,
      next_action_matches: seasonState.next_safe_action === canonical,
      repository_binding_valid: true,
      matched_prohibition: canonical,
      duplicate_prohibition: false,
      consent_still_required: true,
      fate_still_required: true,
      authority_delta: 0,
      reason: "action_prohibited_by_must_not_repeat",
    });
  }

  if (seasonState.next_safe_action !== canonical) {
    return Object.freeze({
      ok: false,
      verdict: "REFUSED",
      action_id: actionId,
      canonical_action: canonical,
      next_action_matches: false,
      repository_binding_valid: true,
      matched_prohibition: null,
      duplicate_prohibition: false,
      consent_still_required: true,
      fate_still_required: true,
      authority_delta: 0,
      reason: "next_safe_action_mismatch",
    });
  }

  return Object.freeze({
    ok: true,
    verdict: "ELIGIBLE_TO_REQUEST_CONSENT_AND_FATE",
    action_id: actionId,
    canonical_action: canonical,
    next_action_matches: true,
    repository_binding_valid: true,
    matched_prohibition: null,
    duplicate_prohibition: false,
    consent_still_required: true,
    fate_still_required: true,
    authority_delta: 0,
    reason: "eligible_to_request_consent_and_fate",
  });
}

/**
 * Body-bound re-derivation. Recomputes the semantic hash from the payload's OWN
 * fields and rejects any mismatch. A forged field with a recomputed hash still
 * fails, because the shape contract is re-checked here too — hash agreement is
 * never accepted as a substitute for contract conformance.
 */
export function verifySeasonState(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    return Object.freeze({ ok: false, reason: "state_not_object" });
  }
  if (state.schema !== SEASON_STATE_SCHEMA) return Object.freeze({ ok: false, reason: "unknown_schema" });
  if (state.domain !== SEASON_STATE_DOMAIN) return Object.freeze({ ok: false, reason: "unknown_schema" });
  if (!TAGGED_SHA256_RE.test(String(state.state_hash ?? ""))) {
    return Object.freeze({ ok: false, reason: "state_hash_malformed" });
  }
  // An alien or missing field changes what the file MEANS even when the covered
  // subset still hashes correctly, so the field set is part of the contract.
  // `pending_effect` and `consequence_refs` are the optional fields: allowed when
  // present, required to be absent-or-exact. Everything else stays a closed set,
  // so an alien key is still a contract violation rather than ignored data.
  const present = Object.keys(state).filter((k) => k !== "pending_effect" && k !== "consequence_refs").sort();
  const expected = [...STATE_FIELDS].sort();
  if (present.length !== expected.length || present.some((k, i) => k !== expected[i])) {
    return Object.freeze({ ok: false, reason: "state_fields_unexpected" });
  }
  if (state.consequence_refs !== undefined && state.consequence_refs !== null && !consequenceRefsShapeOk(state.consequence_refs)) {
    return Object.freeze({ ok: false, reason: "state_contract_violated", blocked_by: Object.freeze(["consequence_refs_malformed"]) });
  }
  if (state.pending_effect !== undefined && state.pending_effect !== null) {
    const peBad = validatePendingEffect(state.pending_effect);
    if (peBad.length) {
      return Object.freeze({ ok: false, reason: "state_contract_violated", blocked_by: Object.freeze(peBad) });
    }
  }
  const check = validateSeasonStateInput(state, { requireSequence: true });
  if (!check.ok) return Object.freeze({ ok: false, reason: "state_contract_violated", blocked_by: check.blocked_by });

  let recomputed;
  try {
    recomputed = hashSeasonState(state);
  } catch {
    return Object.freeze({ ok: false, reason: "state_hash_mismatch" });
  }
  if (recomputed !== state.state_hash) {
    return Object.freeze({ ok: false, reason: "state_hash_mismatch", recomputed_hash: recomputed });
  }
  return Object.freeze({ ok: true, state_hash: recomputed });
}

// ── save receipt ────────────────────────────────────────────────────────────
// The receipt is where the clock is bound. It attests "this exact semantic state
// was published at this time", which is why `saved_at` can be excluded from the
// state hash without becoming unattested data.
export const RECEIPT_FIELDS = Object.freeze([
  "schema", "domain", "season_id", "state_hash", "state_sequence",
  "previous_state_hash", "saved_at", "receipt_hash",
]);

export function receiptBody({ season_id, state_hash, state_sequence, previous_state_hash, saved_at }) {
  return {
    schema: SEASON_RECEIPT_SCHEMA,
    domain: SEASON_RECEIPT_DOMAIN,
    season_id,
    state_hash,
    state_sequence,
    previous_state_hash: previous_state_hash ?? null,
    saved_at,
  };
}

export function buildSeasonReceipt(args) {
  const body = receiptBody(args);
  return Object.freeze({ ...body, receipt_hash: sha256CanonicalJsonV1(body) });
}

// ── v0.2 · the same receipt, bound to a world anchor ────────────────────────
//
// Found in the wild before it was ever written here: a save receipt at v0.2 in
// a season store on the operator's machine, which the v0.1 verifier could only
// answer with `unknown_schema`. No writer for it exists anywhere in this tree,
// so its contract was established from the artefact itself and stated here
// rather than guessed:
//
//   v0.2 = v0.1 + `world_anchor_ref`, and the ref is INSIDE the hashed body.
//
// Both facts are measured, not assumed. Recomputing the carried receipt_hash
// matches only when `world_anchor_ref` is part of the body, and the ref equals
// the canonical hash of the anchor record filed beside it. So the anchor
// reference is integrity-bearing: it cannot be swapped, added, or dropped
// without breaking the receipt's own hash.
//
// The domain did NOT change between versions, and v0.1 is untouched — a v0.1
// receipt carrying this field is still refused, because widening the older
// contract is how a version bump quietly becomes a way to smuggle fields.
export const SEASON_RECEIPT_SCHEMA_V0_2 =
  "bizra.dema.node0_season_save_receipt.v0.2";

export const RECEIPT_FIELDS_V0_2 = Object.freeze([
  ...RECEIPT_FIELDS,
  "world_anchor_ref",
]);

export function receiptBodyV0_2({
  season_id,
  state_hash,
  state_sequence,
  previous_state_hash,
  saved_at,
  world_anchor_ref,
}) {
  return {
    schema: SEASON_RECEIPT_SCHEMA_V0_2,
    domain: SEASON_RECEIPT_DOMAIN,
    season_id,
    state_hash,
    state_sequence,
    previous_state_hash: previous_state_hash ?? null,
    saved_at,
    world_anchor_ref,
  };
}

export function buildSeasonReceiptV0_2(args) {
  const body = receiptBodyV0_2(args);
  return Object.freeze({ ...body, receipt_hash: sha256CanonicalJsonV1(body) });
}

/**
 * Resolve a `world_anchor_ref` against the anchor record it names.
 *
 * Deliberately SEPARATE from receipt verification. A v0.2 receipt verifies on
 * its own bytes; resolving the anchor is a stronger, optional check for a caller
 * that actually holds the anchor. Folding it in would make every reader that
 * lacks the anchor file unable to verify a receipt that is perfectly intact —
 * and an unresolved anchor would then be indistinguishable from a broken one.
 *
 * An absent anchor is UNRESOLVED, never verified. Zero evidence is not proof.
 */
export function verifyWorldAnchorRef(ref, anchor) {
  if (typeof ref !== "string" || !TAGGED_SHA256_RE.test(ref)) {
    return Object.freeze({ ok: false, reason: "world_anchor_ref_malformed" });
  }
  if (!anchor || typeof anchor !== "object" || Array.isArray(anchor)) {
    return Object.freeze({ ok: false, reason: "world_anchor_unresolved" });
  }
  if (anchor.anchor_hash !== ref) {
    return Object.freeze({ ok: false, reason: "world_anchor_ref_mismatch" });
  }
  let address;
  try {
    address = verifyWorldAnchorRef.addressOf(anchor);
  } catch {
    return Object.freeze({ ok: false, reason: "world_anchor_content_mismatch" });
  }
  if (address !== ref) {
    return Object.freeze({
      ok: false,
      reason: "world_anchor_content_mismatch",
      recomputed_hash: address,
    });
  }
  return Object.freeze({ ok: true, world_anchor_ref: ref });
}

/** The addressing rule, exposed so a checker cannot drift from a writer. */
verifyWorldAnchorRef.addressOf = function addressOf(anchor) {
  const { anchor_hash: _carried, ...body } = anchor ?? {};
  return sha256CanonicalJsonV1(body);
};

// ── v0.3 · the isnad edge ───────────────────────────────────────────────────
//
// v0.1 answered "was this state published at this time". v0.3 adds the one
// question a consequence ledger needs: WHICH receipt PRODUCED this consequence.
//
// The field lives INSIDE the hashed body, following the v0.2 precedent, and
// v0.1/v0.2 remain byte-identical and refuse it: verifySeasonReceipt's closed
// field list is the fence, so a v0.1 receipt carrying `consequence_refs` fails
// with receipt_fields_unexpected instead of being quietly widened into
// acceptance. Widening an older contract is how a version bump becomes a
// smuggling route.
export const SEASON_RECEIPT_SCHEMA_V0_3 =
  "bizra.dema.node0_season_save_receipt.v0.3";

export const RECEIPT_FIELDS_V0_3 = Object.freeze([
  ...RECEIPT_FIELDS,
  "consequence_refs",
]);

export const CONSEQUENCE_REF_SCHEMA = "bizra.dema.consequence_ref.v0.1";

export function receiptBodyV0_3({
  season_id,
  state_hash,
  state_sequence,
  previous_state_hash,
  saved_at,
  consequence_refs,
}) {
  return {
    schema: SEASON_RECEIPT_SCHEMA_V0_3,
    domain: SEASON_RECEIPT_DOMAIN,
    season_id,
    state_hash,
    state_sequence,
    previous_state_hash: previous_state_hash ?? null,
    saved_at,
    consequence_refs: (consequence_refs ?? []).map((ref) => ({
      consequence: ref.consequence,
      producing_receipt_ref: ref.producing_receipt_ref,
    })),
  };
}

export function buildSeasonReceiptV0_3(args) {
  const body = receiptBodyV0_3(args);
  return Object.freeze({ ...body, receipt_hash: sha256CanonicalJsonV1(body) });
}

/**
 * Resolve the isnad edge. STRONG direction: the recalled consequence cites the
 * receipt that PRODUCED it, and that citation must OPEN. A digest is a claim
 * about bytes nobody read, so the bytes are read here, re-hashed, and required
 * to match — and the opened artefact must itself name the consequence.
 *
 * `readReceipt(ref)` is injected: the store owns its own layout and this kernel
 * does not invent a path. A null/undefined result is UNRESOLVED, never success.
 *
 * Self-citation is refused. A producing receipt may not be the save receipt
 * that carries the ref: that is a claim attesting only itself.
 */
/** The addressing rule for a producing receipt: the BODY, minus any hash it carries. */
export function consequenceRefAddress(artifact) {
  const { receipt_hash: _r, anchor_hash: _a, artifact_hash: _b, ...body } = artifact ?? {};
  return sha256CanonicalJsonV1(body);
}

/**
 * Resolve the isnad edge, per entry.
 *
 * STRONG direction: the recalled consequence cites the receipt that PRODUCED it,
 * and that citation must OPEN — bytes read, body re-hashed, digest compared, and
 * the opened artifact must itself name the consequence. A digest nobody opened is
 * a claim, not a citation.
 *
 * Resolution is reported per entry rather than failing the whole set, so a caller
 * can never surface a broken ref as cited: an UNRESOLVED entry is labelled
 * testimony, not evidence. `ok` and `reason` keep the earlier fail-fast shape for
 * callers that only want a yes/no.
 */
export async function verifyConsequenceRefs(refs, { readReceipt, saveReceiptHash } = {}) {
  if (!Array.isArray(refs)) return Object.freeze({ ok: false, reason: "consequence_refs_not_array", entries: Object.freeze([]) });
  if (typeof readReceipt !== "function") return Object.freeze({ ok: false, reason: "resolver_missing", entries: Object.freeze([]) });
  const entries = [];
  for (const ref of refs) {
    const base = { consequence: ref?.consequence ?? null, producing_receipt_ref: ref?.producing_receipt_ref ?? null };
    if (!ref || typeof ref !== "object" || Array.isArray(ref) || !isBoundedText(ref.consequence)) {
      entries.push({ ...base, verification: "MALFORMED", cited: false, reason: "consequence_ref_malformed" });
      continue;
    }
    if (!TAGGED_SHA256_RE.test(String(ref.producing_receipt_ref))) {
      entries.push({ ...base, verification: "MALFORMED", cited: false, reason: "producing_receipt_ref_malformed" });
      continue;
    }
    if (saveReceiptHash && ref.producing_receipt_ref === saveReceiptHash) {
      entries.push({ ...base, verification: "SELF_CITATION", cited: false, reason: "consequence_ref_self_citation" });
      continue;
    }
    let artifact;
    try { artifact = await readReceipt(ref.producing_receipt_ref); } catch { artifact = null; }
    if (artifact === null || artifact === undefined) {
      entries.push({ ...base, verification: "UNRESOLVED", cited: false, reason: "producing_receipt_unresolved" });
      continue;
    }
    let address;
    try { address = consequenceRefAddress(artifact); } catch {
      entries.push({ ...base, verification: "UNRESOLVED", cited: false, reason: "producing_receipt_unreadable" });
      continue;
    }
    if (address !== ref.producing_receipt_ref) {
      entries.push({ ...base, verification: "DIGEST_MISMATCH", cited: false, reason: "producing_receipt_digest_mismatch", recomputed_hash: address });
      continue;
    }
    if (artifact.consequence !== ref.consequence) {
      // Also the shape a census row takes: bytes that hash right and attest nothing.
      entries.push({ ...base, verification: "DOES_NOT_ATTEST", cited: false, reason: "producing_receipt_does_not_attest_consequence" });
      continue;
    }
    entries.push({ ...base, verification: "RESOLVED", cited: true });
  }
  const firstBad = entries.find((e) => !e.cited);
  return Object.freeze({
    ok: entries.every((e) => e.cited),
    reason: firstBad ? firstBad.reason : null,
    entries: Object.freeze(entries.map((e) => Object.freeze(e))),
    resolved_count: entries.filter((e) => e.cited).length,
  });
}

function consequenceRefsShapeOk(refs) {
  if (!Array.isArray(refs)) return false;
  const seen = new Set();
  for (const ref of refs) {
    if (!ref || typeof ref !== "object" || Array.isArray(ref)) return false;
    if (!Object.keys(ref).every((k) => k === "consequence" || k === "producing_receipt_ref")) return false;
    if (!isBoundedText(ref.consequence)) return false;
    if (!TAGGED_SHA256_RE.test(String(ref.producing_receipt_ref))) return false;
    if (seen.has(ref.consequence)) return false;
    seen.add(ref.consequence);
  }
  return true;
}

/** Verify a receipt against itself AND against the state it claims to attest. */
/**
 * Two `consequence_refs` edges are the same edge only if every ref names the same
 * consequence AND the same producing receipt, in order. Absent and present are
 * different claims: `undefined` means the state opted out of the edge, `[]` means
 * it opted in and bound nothing.
 */
export function sameConsequenceRefs(a, b) {
  const aAbsent = a === undefined || a === null;
  const bAbsent = b === undefined || b === null;
  if (aAbsent || bAbsent) return aAbsent === bAbsent;
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i];
    return x && y && x.consequence === y.consequence && x.producing_receipt_ref === y.producing_receipt_ref;
  });
}

export function verifySeasonReceipt(receipt, state) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
    return Object.freeze({ ok: false, reason: "receipt_not_object" });
  }
  const isV0_2 = receipt.schema === SEASON_RECEIPT_SCHEMA_V0_2;
  const isV0_3 = receipt.schema === SEASON_RECEIPT_SCHEMA_V0_3;
  if (
    (receipt.schema !== SEASON_RECEIPT_SCHEMA && !isV0_2 && !isV0_3) ||
    receipt.domain !== SEASON_RECEIPT_DOMAIN
  ) {
    return Object.freeze({ ok: false, reason: "unknown_schema" });
  }
  const present = Object.keys(receipt).sort();
  const expected = [
    ...(isV0_3 ? RECEIPT_FIELDS_V0_3 : isV0_2 ? RECEIPT_FIELDS_V0_2 : RECEIPT_FIELDS),
  ].sort();
  if (present.length !== expected.length || present.some((k, i) => k !== expected[i])) {
    return Object.freeze({ ok: false, reason: "receipt_fields_unexpected" });
  }
  // Field set first, so an ABSENT ref reads as the field-set problem it is.
  // Only a ref that is present-but-wrong is a shape problem, and it is refused
  // before the hash gets a say — otherwise a malformed ref reports as an opaque
  // digest mismatch and says nothing about what is actually wrong.
  if (isV0_2 && !TAGGED_SHA256_RE.test(String(receipt.world_anchor_ref))) {
    return Object.freeze({ ok: false, reason: "world_anchor_ref_malformed" });
  }
  if (isV0_3 && !consequenceRefsShapeOk(receipt.consequence_refs)) {
    return Object.freeze({ ok: false, reason: "consequence_refs_malformed" });
  }
  let recomputed;
  try {
    recomputed = sha256CanonicalJsonV1(
      isV0_3 ? receiptBodyV0_3(receipt) : isV0_2 ? receiptBodyV0_2(receipt) : receiptBody(receipt),
    );
  } catch {
    return Object.freeze({ ok: false, reason: "receipt_hash_mismatch" });
  }
  if (recomputed !== receipt.receipt_hash) {
    return Object.freeze({ ok: false, reason: "receipt_hash_mismatch", recomputed_hash: recomputed });
  }
  if (state) {
    if (receipt.state_hash !== state.state_hash) return Object.freeze({ ok: false, reason: "receipt_state_mismatch" });
    if (receipt.state_sequence !== state.state_sequence) {
      return Object.freeze({ ok: false, reason: "receipt_state_mismatch" });
    }
    if ((receipt.previous_state_hash ?? null) !== (state.previous_state_hash ?? null)) {
      return Object.freeze({ ok: false, reason: "receipt_state_mismatch" });
    }
    if (receipt.season_id !== state.season_id) return Object.freeze({ ok: false, reason: "receipt_state_mismatch" });
    // Measured 2026-12-09 by review: a v0.3 receipt carrying `consequence_refs: []`
    // passed every check above beside a state with real refs, because only the
    // SHAPE of the edge was validated. "Well formed" and "this state's receipt" are
    // different claims; the digest cannot tell them apart on its own.
    if (!sameConsequenceRefs(isV0_3 ? receipt.consequence_refs : undefined, state.consequence_refs)) {
      return Object.freeze({ ok: false, reason: "receipt_consequence_refs_mismatch" });
    }
  }
  return Object.freeze({ ok: true, receipt_hash: recomputed });
}

// ── HEAD ────────────────────────────────────────────────────────────────────
export const HEAD_FIELDS = Object.freeze([
  "schema", "domain", "season_id", "state_hash", "receipt_hash", "state_sequence", "head_hash",
]);

export function headBody({ season_id, state_hash, receipt_hash, state_sequence }) {
  return {
    schema: SEASON_HEAD_SCHEMA,
    domain: SEASON_HEAD_DOMAIN,
    season_id,
    state_hash,
    receipt_hash,
    state_sequence,
  };
}

export function buildSeasonHead(args) {
  const body = headBody(args);
  return Object.freeze({ ...body, head_hash: sha256CanonicalJsonV1(body) });
}

export function verifySeasonHead(head) {
  if (!head || typeof head !== "object" || Array.isArray(head)) {
    return Object.freeze({ ok: false, reason: "malformed_head" });
  }
  if (head.schema !== SEASON_HEAD_SCHEMA || head.domain !== SEASON_HEAD_DOMAIN) {
    return Object.freeze({ ok: false, reason: "unknown_schema" });
  }
  const present = Object.keys(head).sort();
  const expected = [...HEAD_FIELDS].sort();
  if (present.length !== expected.length || present.some((k, i) => k !== expected[i])) {
    return Object.freeze({ ok: false, reason: "malformed_head" });
  }
  if (
    !TAGGED_SHA256_RE.test(String(head.state_hash ?? "")) ||
    !TAGGED_SHA256_RE.test(String(head.receipt_hash ?? "")) ||
    !Number.isInteger(head.state_sequence) ||
    head.state_sequence < 1 ||
    !ID_RE.test(String(head.season_id ?? ""))
  ) {
    return Object.freeze({ ok: false, reason: "malformed_head" });
  }
  let recomputed;
  try {
    recomputed = sha256CanonicalJsonV1(headBody(head));
  } catch {
    return Object.freeze({ ok: false, reason: "malformed_head" });
  }
  if (recomputed !== head.head_hash) {
    return Object.freeze({ ok: false, reason: "malformed_head", recomputed_hash: recomputed });
  }
  return Object.freeze({ ok: true, head_hash: recomputed });
}

/** Chain-link algebra: does `state` legally succeed `prevState`? */
export function verifySeasonChainLink(state, prevState) {
  if (!prevState) {
    if (state.state_sequence !== 1) return Object.freeze({ ok: false, reason: "previous_state_link_broken" });
    if (state.previous_state_hash !== null) return Object.freeze({ ok: false, reason: "previous_state_link_broken" });
    return Object.freeze({ ok: true });
  }
  if (state.state_sequence <= prevState.state_sequence) {
    return Object.freeze({ ok: false, reason: "sequence_regression" });
  }
  if (state.state_sequence !== prevState.state_sequence + 1) {
    return Object.freeze({ ok: false, reason: "sequence_regression" });
  }
  if (state.previous_state_hash !== prevState.state_hash) {
    return Object.freeze({ ok: false, reason: "previous_state_link_broken" });
  }
  if (state.season_id !== prevState.season_id) {
    return Object.freeze({ ok: false, reason: "previous_state_link_broken" });
  }
  return Object.freeze({ ok: true });
}

/** Repository binding. Resume must refuse to continue against a drifted tree. */
export function verifyRepositoryBinding(state, { repositoryCommit, repositoryTree } = {}) {
  if (repositoryCommit !== undefined && repositoryCommit !== null && state.repository_commit !== repositoryCommit) {
    return Object.freeze({ ok: false, reason: "repository_commit_mismatch" });
  }
  if (repositoryTree !== undefined && repositoryTree !== null && state.repository_tree !== repositoryTree) {
    return Object.freeze({ ok: false, reason: "repository_tree_mismatch" });
  }
  return Object.freeze({ ok: true });
}

/**
 * The continuation an agent with no chat history receives. Pure projection of a
 * verified state — it grants nothing and executes nothing. `consent_granted` is
 * hard-coded false: resume is reconstruction, never authority.
 */
export function projectContinuation(state) {
  return Object.freeze({
    schema: SEASON_STATE_SCHEMA,
    truth_label: NODE0_MINIMUM_SEASON_SAVE_RESUME_TRUTH_LABEL,
    season_id: state.season_id,
    mission_id: state.mission_id,
    mission_contract_hash: state.mission_contract_hash,
    mission_phase: state.mission_phase,
    completed_steps: state.completed_steps,
    must_not_repeat: state.must_not_repeat,
    // Surfaced only when the state carries the isnad edge, so a pre-slice
    // projection keeps its exact shape.
    ...(state.consequence_refs ? { consequence_refs: state.consequence_refs } : {}),
    next_safe_action: state.next_safe_action,
    pending_consent: state.pending_consent,
    consent_granted: false,
    last_receipt_hash: state.last_receipt_hash,
    repository_commit: state.repository_commit,
    repository_tree: state.repository_tree,
    state_sequence: state.state_sequence,
    state_hash: state.state_hash,
    boundary: node0MinimumSeasonSaveResumeBoundary(),
  });
}

// ── scaffold-contract surface (consumed by the review gate) ─────────────────

export function planNode0MinimumSeasonSaveResume({ consent, input } = {}) {
  const blocked_by = [];
  if (consent !== NODE0_MINIMUM_SEASON_SAVE_RESUME_GO_PHRASE) {
    blocked_by.push("consent_phrase_mismatch");
  }
  if (!input || typeof input !== "object") {
    blocked_by.push("input_not_object");
  } else {
    for (const r of validateSeasonStateInput(input).blocked_by) blocked_by.push(r);
  }
  return Object.freeze({
    schema: NODE0_MINIMUM_SEASON_SAVE_RESUME_SCHEMA,
    truth_label: NODE0_MINIMUM_SEASON_SAVE_RESUME_TRUTH_LABEL,
    eligible: blocked_by.length === 0,
    blocked_by: Object.freeze(blocked_by),
  });
}

export function buildNode0MinimumSeasonSaveResumePayload(input) {
  const body = {
    schema: NODE0_MINIMUM_SEASON_SAVE_RESUME_SCHEMA,
    truth_label: NODE0_MINIMUM_SEASON_SAVE_RESUME_TRUTH_LABEL,
    canonicalization_algorithm: CANONICAL_JSON_V1_ALGORITHM,
    hash_algorithm: "sha256",
    text_encoding: "utf-8",
    input,
    boundary: node0MinimumSeasonSaveResumeBoundary(),
  };
  const content_hash = sha256CanonicalJsonV1(body);
  return Object.freeze({ ...body, content_hash });
}

export function verifyNode0MinimumSeasonSaveResume(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return Object.freeze({ ok: false, reason: "payload_not_object" });
  }
  if (payload.schema !== NODE0_MINIMUM_SEASON_SAVE_RESUME_SCHEMA) {
    return Object.freeze({ ok: false, reason: "unknown_schema" });
  }
  const { content_hash, ...rest } = payload;
  let recomputed;
  try {
    recomputed = sha256CanonicalJsonV1(rest);
  } catch {
    return Object.freeze({ ok: false, reason: "content_hash_mismatch" });
  }
  if (recomputed !== content_hash) {
    return Object.freeze({ ok: false, reason: "content_hash_mismatch", recomputed_hash: recomputed });
  }
  const boundary = payload.boundary;
  if (!boundary || Object.values(boundary).some((v) => v !== false)) {
    return Object.freeze({ ok: false, reason: "boundary_not_all_false" });
  }
  const state = buildSeasonState(payload.input);
  if (!state.ok) return Object.freeze({ ok: false, reason: "state_contract_violated", blocked_by: state.blocked_by });
  const verified = verifySeasonState(state.state);
  if (!verified.ok) return Object.freeze({ ok: false, reason: verified.reason });
  return Object.freeze({ ok: true, content_hash: recomputed, state_hash: verified.state_hash });
}

export function runNode0MinimumSeasonSaveResume({ consent, input } = {}) {
  const plan = planNode0MinimumSeasonSaveResume({ consent, input });
  const blocked_by = [...plan.blocked_by];
  const boundary = node0MinimumSeasonSaveResumeBoundary();
  if (!plan.eligible) {
    return Object.freeze({
      ok: false, schema: NODE0_MINIMUM_SEASON_SAVE_RESUME_SCHEMA,
      truth_label: NODE0_MINIMUM_SEASON_SAVE_RESUME_TRUTH_LABEL,
      content_hash: null, boundary, blocked_by: Object.freeze(blocked_by),
    });
  }
  const payload = buildNode0MinimumSeasonSaveResumePayload(input);
  const verified = verifyNode0MinimumSeasonSaveResume(payload);
  if (!verified.ok) blocked_by.push(`verify_failed:${verified.reason}`);

  // Tamper-rejection is proven, not asserted: mutate one covered field and
  // require the SAME verifier to refuse the forgery.
  const forged = { ...payload, input: { ...payload.input, mission_phase: "FORGED_PHASE" } };
  if (verifyNode0MinimumSeasonSaveResume(forged).ok) blocked_by.push("tamper_not_rejected");

  return Object.freeze({
    ok: blocked_by.length === 0,
    schema: NODE0_MINIMUM_SEASON_SAVE_RESUME_SCHEMA,
    truth_label: NODE0_MINIMUM_SEASON_SAVE_RESUME_TRUTH_LABEL,
    content_hash: payload.content_hash,
    boundary,
    blocked_by: Object.freeze(blocked_by),
  });
}
