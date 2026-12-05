export const HELP = `Dema CLI

Usage:
  dema              Open the interactive terminal on a TTY; local preview otherwise
  dema --safe       Sovereign Recovery Shell — read-only local orientation
  dema chat [--compose | --literal]
                    Interactive shell; capable TTYs use cursor editing with framed-paste quarantine by default

Orientation:
  dema welcome      Show the first-run orientation
  dema onboard [--json]
                    Guided zero-technical onboarding path; preview-only
  dema explain [<concept>]
                    Plain-language definition of a BIZRA/Dema concept (28 known)
  dema setup        Create local Dema folders/profile skeleton
  dema setup-check  Verify install integrity (paths + sha256 hashes)
  dema uninstall [--dry-run]
                    Remove local Dema data; requires --consent with exact phrase
  dema stand [--json] [--drain less|same|more] [--blockers <abs.json>] [--receipt --consent "<phrase>"]
                    DEMA-STAND-1A Morning Standing card: git + gate-log
                    metadata composed into FDE lens buckets, exactly ONE next
                    action, declared drain, stale-proof + orbit warnings.
                    Read-only compose; receipt writes only under
                    DEMA_HOME/stand/receipts with the exact consent phrase.
                    No network, no model call, no mint, no live autonomy.
  dema stand chain [--json]
                    DEMA-STEWARD-CHAIN-1A steward-chain verifier: re-verifies
                    every standing receipt on disk, checks consecutive UTC
                    days, and reports day-N-of-7 / broken / complete honestly.
                    Days cannot be fabricated; read-only.
  dema poi compression record [--json] [--receipt --consent "<phrase>"]
                    POI-TIME-COMPRESSION-1A candidate receipt: operator-declared
                    baseline estimate vs actual proof-loop duration under
                    required quality gates. A failed gate refuses the receipt;
                    baseline stays a declared assumption; observation-time is a
                    separate clock. Candidate only — no verified impact, no mint.
                    Receipt writes only under DEMA_HOME/poi/compression/receipts
                    with the exact consent phrase.
  dema poi compression show [--json]
                    List recorded time-compression candidate receipts (read-only)
  dema poi compression verify [--json]
                    Re-verify every recorded candidate receipt; fails closed
  dema away draft [--intent-file <intent.json>] [--now <iso>] [--contract-id-prefix <prefix>] [--json]
                    AWAY-CONTRACT-CLI-DRAFT-1A: compile an explicit JSON intent
                    into a draft Away Contract body (ADR-043 ladder). Draft
                    only — validates shape via the pure compiler; no receipt,
                    no DEMA_HOME write, no model call, no network, no Away
                    Mode start. Act-time is the declared --now value.
  dema away verify [--contract-file <contract.json>] [--validation-file <validation.json>] [--now <iso>] [--json]
                    AWAY-CONTRACT-CLI-VERIFY-1A: body-bound check that the
                    contract still matches its validation_result (whole
                    normalized body + hash, launder catches). Read-only;
                    verify never infers a validation_result, writes nothing,
                    starts nothing. Act-time is the declared --now value.
  dema away receipt [--contract-file <contract.json>] [--validation-file <validation.json>] [--now <iso>] [--consent "<phrase>"] [--dema-home <path>] [--json]
                    AWAY-CONTRACT-CLI-RECEIPT-1A: record a verified Away
                    Contract as a receipt. Verify-before-write; exact phrase
                    "GO: write away-contract receipt <id> <hash12>" required;
                    single atomic write under the DISCLOSED resolved home
                    (--dema-home > DEMA_HOME > ~/.dema; printed as
                    resolved_dema_home on every path, no overwrite).
                    Recording is not starting — no Away Mode.
  dema away preview [--contract-file <contract.json>] [--validation-file <validation.json>] [--receipt-file <receipt.json>] [--now <iso>] [--json]
                    ABSENCE-STEWARD readiness report: derives
                    NOT_CONFIGURED / CONTRACT_VERIFIED / PREVIEW_READY /
                    EXPIRED / REFUSED from the trio. Report only — exits
                    after reporting; PREVIEW_READY grants nothing; the
                    start surface does not exist and stays refused.
  dema away review [--contract-file <contract.json>] [--validation-file <validation.json>] [--receipt-file <receipt.json>] [--left <iso>] [--returned <iso>] [--json]
                    ABSENCE-STEWARD return review: post-absence report over
                    a declared window. Opens "Nothing is hidden."; every
                    claim is receipt-backed or NO_RECEIPT; verdicts limited
                    to NO_ABSENCE_RECORDED / REVIEW_BLOCKED /
                    READY_BUT_NOT_STARTED / EXPIRED_BEFORE_START. Report
                    only — nothing executed, nothing starts.
  dema away queue draft [--item-file <queue-item.json>] [--now <iso>] [--json]
                    ABSENCE-STEWARD queue proposal draft: validates ONE
                    proposal item shape (statuses capped at the design
                    five; consent-ish fields and never-executable classes
                    reject). Validation only — no queue stored, no
                    approval, no execution, no receipt, nothing starts.
  dema witness [--dry-run] [--json]
                    Node0 self-witness receipt; requires --consent to save
  dema witness verify [--file <path>] [--json]
                    Verify a witness receipt (latest or by path)
  dema mission run health [--dry-run] [--json]
                    Node0 health snapshot mission; requires --consent to save
  dema season save --season <id> --mission <id> --phase <PHASE> --next <ACTION> --repo-commit <sha40> --repo-tree <sha40> [--step <s>]... [--must-not-repeat <s>]... [--pending-consent none|<phrase>::<scope>]... [--from <state.json>] [--dema-home <path>] [--json]
                    Durably persist ONE bounded season checkpoint under DEMA_HOME:
                    content-addressed state + save receipt + atomically replaced HEAD.
  dema ask pin <receipt-hash> --season <selected-id> --scope <original-folder> [--consent <phrase>]
                    Save a verified research answer for Workshop. Omit consent to see the exact phrase.
  dema return [--season <id>] [--json]
                    Read-only Workshop: review a saved Season without resuming work
  dema season status [--season <id>] [--dema-home <path>] [--json]
                    Verify and report the authoritative checkpoint (read-only; typed EMPTY when none)
  dema season select --season <id> [--dema-home <path>] [--json]
                    Choose the ongoing saved history for future launches; no mission or consent change
  dema season resume [--season <id>] [--repo-commit <sha40>] [--repo-tree <sha40>] [--dema-home <path>] [--json]
                    Reconstruct the continuation from stored bytes alone — no chat history,
                    no execution, pending consent preserved as pending
  dema mission verify <path> [--json]
                    Verify a mission receipt
  dema mission inventory [status] [--root <abs>] [--mission <id>] [--json] [--preview]
                    Metadata-only governed inventory flow and read-only runtime history
  dema mission lease-readback --mission <id> [--dema-home <path>] [--json]
                    Read a verified local mission outcome and route receipt without execution
  dema mission pulse <file> --claim ... --task ... --boundary ... [--json]
                    PREVIEW_ONLY local mission pulse over one named file (read-only);
                    --receipt --consent writes a preview receipt; no model/daemon/network
  dema mission review <receipt-path> [--json]
                    PREVIEW_ONLY return-review of a mission-pulse receipt (read-only):
                    proven / not-proven / one next safe action; no model/daemon/network
  dema mission shelf [--json]
                    PREVIEW_ONLY local URP shelf: index all mission-pulse receipts under
                    $DEMA_HOME into a queryable catalog (read-only); nothing published/federated
  dema mission compact [--json]
                    PREVIEW_ONLY receipt-shelf compaction (read-only): compact PROOF not prose into a
                    hash-bound state — keep/drop/no-longer-claim/one-next-action; nothing live
  dema mission corridor start [--id <id>] [--objective "<text>"] [--base-sha <sha40>] [--time-budget-hours <h>] [--repair-budget <n>] [--permitted <csv>] [--stop-conditions <csv>] [--now <iso>] [--dema-home <path>] --nonce <n> --expires <iso> [--created-at <iso>] [--consent "<phrase>" --consent-context <hash>] [--json]
                    PREVIEW_ONLY persistent mission control plane: seal a corridor contract and open a
                    hash-chained journal under $DEMA_HOME/missions/<id>. Root-bound two-step consent:
                    first run (with --nonce/--expires) prints the consent card + created_at_iso;
                    re-run with --created-at, --consent "GO: start mission corridor <id>" and
                    --consent-context <hash> — a phrase alone is never authority; control plane
                    only — no worker, no daemon, nothing runs
  dema mission corridor status <id> [--now <iso>] [--dema-home <path>] [--json]
                    Derive corridor state, lease, repair budget and resume point purely from
                    contract+journal on disk (read-only); tampered journals fail closed
  dema mission corridor resume <id> [--now <iso>] [--dema-home <path>] [--json]
                    Reconstruct the exact resume point (branch / head SHA / failing gate / next
                    command) from disk alone after any session loss (read-only)
  dema mission corridor stop <id> [--note "<why>"] [--now <iso>] [--dema-home <path>] --nonce <n> --expires <iso> [--consent "<phrase>" --consent-context <hash>] [--json]
                    Append the terminal STOPPED event (kill switch). Root-bound two-step consent
                    (consent card, then --consent "GO: stop mission corridor <id>" +
                    --consent-context <hash>); journal stays append-only
  dema founder impact scope <manifest> [--json]
                    LOCAL_ONLY dry-run: gather the declared bounded source set (read-only) and
                    preview the candidate founder-impact receipt; writes nothing; no model/network/mint
  dema founder impact run <manifest> --consent "GO: dema founder impact loop 0a" [--json]
                    LOCAL_ONLY: build + verify a candidate founder-impact receipt and, only under the
                    exact consent phrase, atomically write it under $DEMA_HOME/founder-impact; mint_allowed false
  dema founder impact verify <receipt> [--json]
                    LOCAL_ONLY read-only re-derivation of a founder-impact receipt; no model/network/mint
  dema authorship key init [--json]
                    Generate and persist Ed25519 keypair (requires --consent)
  dema authorship key migrate [--json]
                    One-time explicit migration of a legacy flat keypair into the
                    immutable generation store + atomic active pointer (requires --consent)
  dema authorship key rotate [--json] [--envelope <path>] [--dema-home <path>]
                    Retire the active generation + install a replacement under the
                    active-pointer model (requires --consent + ceremony envelope)
                    Mint the envelope first with:
                      node scripts/node0-rotation-consent-envelope.mjs
                    It is single-use, bound to one DEMA_HOME, and expires.
  dema authorship sign <artifact-path> [--json]
                    Sign a local artifact (requires --consent)
  dema authorship latest [--json]
                    Show the most recent authorship receipt (read-only)
  dema authorship closeout [--json]
                    Closeout summary: discover + verify latest receipt
  dema authorship verify <receipt.json> | --latest [--json]
                    Verify an Ed25519-signed authorship receipt (by path or latest)
  dema authorship demo [--json]
                    Generate ephemeral keypair, sign, verify (no disk write)

Foundation:
  dema foundation create [--consent <phrase>] [--json] [--dry-run]
                    Consent-gated create of the local node foundation under DEMA_HOME · exact-phrase write · SKIP for ephemeral · changes no existing command
Proof:
  dema proof passport [--json]
                    Generate portable proof passport from local receipts
  dema proof passport verify <passport.json> [--deep] [--receipts-dir <dir>] [--json]
                    Verify a proof passport. Default: envelope only (hash + structure
                    + boundary). With --deep: also re-verifies each referenced
                    authorship receipt file against passport metadata.

Economy:
  dema economy poi-mint-preview --impact-receipt <path> [--json]
                    Simulate BZR-C/BZR-I mint eligibility from a verified PoI
                    receipt-shaped JSON file. ECONOMY_SIMULATION_ONLY: no
                    wallet, no sale, no live token mint.

Genesis:
  dema genesis composition blueprint [--json]
                    Preview the NODE0-OSTREE-1A delivery blueprint around the
                    signed Node0 composition manifest: management Body of
                    Knowledge, DevOps operating model, CI/CD gate ladder,
                    performance model, and QA thresholds. Read-only. No
                    libostree, no daemon, no federation, no deploy surface,
                    no receipt mint, no CI workflow mutation.
  dema genesis seal preview [--json]
                    Dry-run preview of the Block0 signing ceremony from
                    read-only readiness + provenance preflight. Plans the 12
                    prerequisite slots (11 operator-signed, poi_rule verifiable)
                    without reading the private key, producing a signature, or
                    sealing Block0. Preview only.
  dema genesis verify-node0 [--years 3] [--json] [--root <path>]
                    Pre-token Node0 historical contribution verification:
                    metadata-only asset awareness + git time-span + canon witness
                    markers + benefit/risk/eligibility previews. No content read,
                    no token mint, no URP submission.

Delivery:
  dema delivery policy [--json]
                    Machine-readable delivery/DevOps/QA gate manifest (policy_only).
  dema delivery status [--json]
                    Annotate the policy with which gate commands are wired in package.json.

URP:
  dema urp index --passport <passport.json> [--receipts-dir <dir>] [--json]
                    Build + persist a local content-addressed URP index from a
                    verified proof passport. LOCAL_INDEX_ONLY · MARKED_LOCAL_ONLY.
                    No share, no mint, no PoI, no federation, no network.
  dema urp list [--json]
                    Enumerate locally-persisted URP indexes under
                    $DEMA_HOME/urp/indexes/, verifying filename↔hash parity
                    per entry. Read-only. Exit 1 only on detected corruption.
  dema urp verify <index.json> [--json]
                    Verify a single local index file by path: schema +
                    body-hash recompute + filename↔hash parity + forbidden-
                    field check. Read-only. Exit 0 on VERIFIED, 1 on FAILED.
  dema urp choose verify <choose-receipt.json> [--json]
                    UX-4.1C-ter verify a single persisted choose receipt by
                    path: schema + chosen:true + decision + consent_verified +
                    forbidden-field scan + body-hash recompute + filename↔hash
                    parity. Exit 0 on VERIFIED, 1 on FAILED.
  dema urp choose list [--json]
                    UX-4.1C+ list persisted choose receipts under
                    $DEMA_HOME/urp/choices/. Filename↔hash + body-hash
                    integrity per entry. Exit 1 only on detected corruption.
  dema urp choose <index.json> --decision MARK_SHAREABLE|MARK_LOCAL_ONLY
                              --consent "<exact phrase>" [--json]
  dema urp launch-5sat --consent "LAUNCH NODE0 URP WITH 5 SAT ONLY AND LOCK AGAINST PAT/DEMA/MOMO" [--json]
                    URP-5SAT-1A (Node0 only): Launch BIZRA URP with *only* the Node0 5 SAT
                    (Guardian/Reasoner/Builder/Critic/Archivist from council). Declares
                    URP declared active state with locked:true and manipulators_blocked.
                    The 5 SAT cannot be changed without consent by PAT or Dema or Momo.
                    Writes content-addressed launch receipt. Exact consent required.
                    [PROTOTYPE] — declaration/lock only. No runtime URP. Local face.
                    LOCAL ONLY — no federation, no mint.
  dema urp node1-5sat-preview --consent "DECLARE NODE1 5 SAT VIA UNIVERSAL POOL" [--json]
                    Node1 5 SAT preview declaration (connects to BIZRA universal
                    resource pool). Declares new 5 SAT for Node1. [PREVIEW] only.
                    Exact consent required. Writes preview receipt.
                    LOCAL ONLY — no federation, no mint.
                    UX-4.1C operator choose CLI. Reads a verified URP local
                    index, builds a kernel envelope, persists it to
                    $DEMA_HOME/urp/choices/choose-<sha256>.json (mode 0o600,
                    content-addressed, append-only). Decision MARK_SHAREABLE
                    requires consent "MARK URP ENTRY SHAREABLE";
                    MARK_LOCAL_ONLY requires "MARK URP ENTRY LOCAL-ONLY".
                    LOCAL ONLY — no network, no federation, no mint.

Node0 Mumu closed loop (N0-MUMU-CLI-1/2, read-only face):
  dema node0 mumu status [--json] [--out <dir>]
                    Report the Mumu closed-loop state: whether a receipt chain
                    exists under artifacts/node0/mumu, its receipt count, and the
                    GENESIS single-node network-mode invariants. Read-only; never
                    runs the loop (that stays npm run node0). No mutation, no
                    network, no mint.
  dema node0 mumu verify [--json] [--out <dir>]
                    Replay-verify the existing Mumu receipt chain (recompute
                    hashes, check the prev-link chain, inventory integrity,
                    required artifacts, boundary flags). Verdict VERIFIED /
                    TAMPERED / ABSENT. Read-only. Exit 1 on TAMPERED or ABSENT.
  dema node0 mumu consent [--json] [--out <dir>]
                    Read the pending consent-request artifact (if any) and show
                    the exact phrase for the governed loop re-run. Read-only.
  dema node0 mumu journey [--json] [--out <dir>] [--operator <name>]
                    Closed-loop operator journey for Mumu: stage INACTIVE /
                    AWAITING_CONSENT / ACTIVE / TAMPERED with next command.
                    Governed runtime stays npm run node0; Dema is the face.

BIZRA ADK (BIZRA-ADK-AGENT-CONTRACT-1A, define/validate/preview only):
  dema adk agent validate <contract.json> [--json]
                    Refuse agent contracts missing scope, consent/proof/receipt
                    policies, what_this_does_not_prove, or stop_by_default.
                    No execution, network, keys, signing, or federation.
  dema adk agent template <pat-engineer|sat-verifier|...> [--json]
                    Emit a PAT or SAT agent contract template (local-only).
  dema adk agent receipt-preview <contract.json> [--json]
                    Preview receipt shape for a validated agent contract.
  dema adk harness run [<contract.json>] [--json]
                    Run adversarial negative tests (built-in suite) or deep
                    harness on one contract. Read-only; no agent execution.

Local asset awareness:
  dema node0-index --root <path> [--hash-content --consent "<phrase>"] [--json]
                    DEMA-NODE0-SPACE-INDEX-1A metadata-only Node0 onboarding
                    census. Prints the exact hash-consent phrase for optional
                    content hashing. Checkpoints write only under
                    DEMA_HOME/node0-index/checkpoints. No dedup apply, move,
                    delete, network, model, mint, wallet, SAT, or federation.
  dema assets scan [--json] --root <path> [--consent "<phrase>"]
                    DEMA-HOMEBASE-ASSET-AWARENESS-1A metadata-only homebase
                    scan. Without exact consent, shows the scan scope and does not
                    inspect the root. Exact "GO: scan homebase metadata only"
                    consent permits metadata inspection and inventory write under
                    DEMA_HOME/realm/local-assets/inventory-v0.1.json (mode 0600).
                    No content reads, symlink following, network, upload, or
                    mutation inside the scanned root.
  dema assets shareability [--json] [--root <path>]
                    DEMA-HOMEBASE-SHAREABILITY-1A metadata-only shareability
                    analysis. Classifies clusters into shareable, content-consent,
                    blocked, and URP-later-preview buckets. No content reads, no
                    network, no upload, no URP submission, no token action.
  dema contribute preview [--json] [--root <path>] [--years 3]
                    URP-CONTRIBUTION-BENEFIT-PREVIEW-1A pre-token benefit
                    preview. Composes asset awareness, historical verification,
                    and shareability into eligibility bands and benefit classes.
                    No token mint, no wallet, no URP submission, no upload, no
                    valuation guarantee.
  dema contribute receipt-plan [--json] [--root <path>] [--years 3]
                    POI-RECEIPT-ELIGIBILITY-1A pre-token proof-plan preview.
                    Composes benefit preview into receipt/evidence/witness/SAT
                    requirements. No PoI mint, no URP submission, no upload, no
                    wallet, no SAT settlement.
  dema contribute receipt-draft [--json] [--root <path>] [--years 3]
                    POI-RECEIPT-DRAFT-1A unsigned receipt draft preview.
                    Structures receipt-plan into local evidence slots. No sign,
                    no seal, no PoI mint, no URP submission, no wallet.
  dema contribute receipt-seal-preview [--json] [--root <path>] [--years 3]
                    POI-RECEIPT-SEAL-PREVIEW-1A seal readiness preview.
                    Lists blockers, gates, and consent phrase for unsigned
                    draft. No seal, no sign, no PoI mint, no URP submission.

Demo:
  dema demo node0-value-loop [--json]
                    NODE0-KILLER-DEMO-VALUE-LOOP-CLI-1A preview envelope:
                    scan modes → unstructured awareness → multi-device → Node
                    Space ontology. Metadata-first; plan-only organization and
                    receipts. No content read, OCR, network, upload, wallet,
                    token mint, URP, or Node0 activation.
  dema demo node0-value-loop convergence [--json]
                    NODE0-KILLER-DEMO-VALUE-LOOP-PROOF-CONVERGENCE-1A +
                    NODE0-PROOF-SNAPSHOT-ATTACHMENT-1A compose preview:
                    killer-demo CLI + four-rail Proof-of-Truth Convergence +
                    gathered proof:truth snapshot + SNR/RSI framing + proactive
                    ultra-micro self-loop declarations. Honest READY_LOCAL or
                    BLOCKED verdict; advisory CI rails UNKNOWN unless
                    verified CI evidence attestation. Preview-only; not autonomous runtime,
                    agent RL, or live HHMM engine.

Dema Realm (UX-1A, UX-1B):
  dema realm [--json] [--no-color] [--debug]
                    Wake Node0. 7-step boot sequence + BIZRA NODE0 · DEMA HOME
                    frame + 5 menu placeholders. Truth-labeled (DECLARED for
                    surfaces with no runtime yet). Read-only. No mutation, no
                    network. Menu dispatch is preview-only in v0 (UX-2A wires it).
  dema realm board [--json] [--no-color]
                    The 6-stage BIZRA lifecycle quest board: SEED · PREFLIGHT ·
                    FORGE · VERIFY · CLOSEOUT · ARCHIVE. Reads operator-curated
                    DEMA_HOME/realm/quest-board.json if present, else uses
                    built-in default reflecting the actual session ledger. Per-
                    quest status (DONE/ACTIVE/NEXT/READY/BLOCKED) honestly
                    labeled. Read-only.
  dema realm status [--json] [--no-color]
                    UX-2A Live Status (heartbeat). Aggregates identity status,
                    authorship-receipts count, URP-indexes count, checkpoint
                    present/label, timeline events count + latest event.
                    Read-only · pure aggregation · 10-flag false boundary.
  dema realm world-map [--json] [--no-color]
                    B1A Local Asset Awareness world map. Reads only
                    DEMA_HOME/realm/local-assets/inventory-v0.1.json and
                    renders category clusters, denied/truncated counters, and
                    next safe action. Read-only · no scan · no mutation.
  dema realm asset-graph [--json] [--no-color]
                    HOMEBASE-ASSET-GRAPH-1A metadata graph. Composes homebase
                    affordances with the read-only world-map inventory clusters
                    (category → affordance hints). No scan · no content · no
                    network · no mutation.
  dema datalake dual-loop-preview [--json] [--no-color]
                    DATALAKE-DUAL-LOOP-PREVIEW-1A reference preview. Composes
                    the Dema face proof spine with Data Lake body expectation
                    stages (ADR-030 alignment spine). Reference-only · no sync
                    · no mutation · no network · no cross-repo write.
  dema realm council [--json] [--no-color]
                    UX-1D Council Chamber: 5 declared council profiles —
                    Guardian (boundary/consent/risk), Reasoner (SAPE/graph
                    thinking), Builder (implementation/tests), Critic (self-
                    review/red-team), Archivist (receipts/memory/truth).
                    Profiles are DECLARED, NOT runtime-backed. Read-only.
  dema realm checkpoint [--json] [--no-color]
                    Checkpoint Journal v0 — where you stopped, what resumes.
                    Reads DEMA_HOME/realm/last-checkpoint.json + optional
                    DEMA_HOME/realm/timeline.json. Honest CHECKPOINT_ABSENT
                    state when no file. Read-only.
  dema realm checkpoint save --label "<text>"
                              [--stage <SEED|PREFLIGHT|FORGE|VERIFY|CLOSEOUT|ARCHIVE>]
                              [--next-gear <text>] [--resume "<cmd>"]
                              [--timeline-label <text>] [--json]
                    UX-2B persistence writer. Overwrites
                    DEMA_HOME/realm/last-checkpoint.json (atomic, mode 0o600)
                    AND appends one event to DEMA_HOME/realm/timeline.json
                    (append-only). Operator memory aid; no consent required.
                    Boundary honestly declares file_write_performed:true and
                    mutation_performed:true.

Dema Recovery Mission (DEMA-RECOVERY-MISSION-GATHERER-1B):
  dema recovery preview <--root abs --mission "objective" --consent "phrase">
                    [--exclude <abs>]... [--max-files <n>] [--json]
                    Read-only Recovery Mission candidate PREVIEW: walks --root
                    for file METADATA ONLY (no content read), then
                    reconstructs up to 7 ranked candidates + chronology +
                    not_accessed_report via the gatherer kernel over the
                    reused DEMA-RECOVERY-MISSION-ENGINE-1A helper. No
                    mutation, no auto-selection — human revival is a separate
                    governed step, not in this slice.

Covenant Gate (v0.1 PROTOTYPE — per Omnidirectional Audit):
  dema covenant screen <proposal.json> [--json]
                    Run the deterministic screening engine on a project proposal.
                    Emits GraduationDecision with screening results, structured
                    Thought Packets, and explicit proof_gap. [PROTOTYPE] only.
                    LOCAL ONLY. No runtime, no claims, no network.
  dema covenant consent <decision.json> --typed-go "GO: SIGN COVENANT RECEIPT <decision_id>" [--json]
                    Emit a signed consent receipt. Requires exact decision-bound
                    micro-consent string. Produces demo receipt with payload + signature.
                    [PROTOTYPE] (HMAC demo only; replace with Ed25519 before use).
                    Does not execute any external action.

Readiness:
  dema status       Show human-readable Node0 status
  dema status:json  Show machine-readable status
  dema today        Record a local continuity tick + memory summary
  dema doctor       Validate readiness and consent gate
  dema homebase     Technical homebase preview (operator surface) [--json]
  dema dashboard    Open homebase dashboard in browser [--json for path only]

Preview planning:
  dema ambient      Show Ambient Sovereign Execution boundary (preview-only)
  dema ambient:json Show the ambient boundary as schema-tagged JSON
  dema diagnostics plan [--json]
                    Preview self-diagnostics harness; does not run checks
  dema consent plan [--json] "<intent>"
                    Preview a micro-consent scope; does not approve or execute
  dema mission draft ["<intent>"] [--json]
                    TTY prompts when omitted; scripts and --json require intent
  dema mission propose [--consent "GO: Node0 bounded diagnostic activation only"]
                    Preview ARTIFACT-011 readiness; does not execute runtime
  dema model-broker route --task <kind> [--required-role <role>]
                          [--no-local-only] [--allow-unknown] [--max-size <class>]
                          [--registry-stdin | --use-local-registry | --registry-file <abs-path>]
                          [--save-receipt --consent "GO: save local model route receipt"]
                          [--invoke --prompt "<text>"
                                    --invoke-consent "GO: invoke local LLM at <selected_model_id>"
                                    [--timeout-ms <n>]
                                    [--save-invocation-result
                                     --save-invocation-consent "GO: save local model invocation result"]]
                          [--pretty]
                    Route a task through the local model broker preview;
                    emits a bizra.dema.local_model_route_receipt.v0.1 JSON to stdout.
                    Default registry is DEFAULT_SAMPLE_REGISTRY (placeholders only -> routes nothing).
                    --save-receipt (with exact --consent) persists the route receipt to
                    $DEMA_HOME/receipts/route-<sha256>.json (atomic; NOT canonical mint).
                    --invoke runs the routed local-LLM invocation through the existing adapter
                    (localhost-only, model-whitelist, prompt-length-bounded, exact-consent).
                    --invoke REQUIRES --save-receipt (route durability before invocation).
                    --invoke REQUIRES --prompt and --invoke-consent. In invoke mode, stdout
                    emits a bizra.dema.local_model_routed_invocation_result.v0.1 envelope
                    instead of the bare route receipt.
                    --save-invocation-result (with exact --save-invocation-consent) persists
                    the envelope to $DEMA_HOME/receipts/invocation-<sha256>.json (atomic;
                    preview-grade; NOT canonical chain-bound mint). Saves both success and
                    failure envelopes for audit. Requires --invoke (nothing to save without
                    an invocation envelope).
                    Does NOT call remote endpoints. NO PAT/SAT swarm. NO URP. NO token/economy.
  dema model-broker verify-invocation
                          [--invocation-result-file <abs-path> | --latest]
                          [--save-verification-result
                           --save-verification-consent "GO: save local model invocation verification"]
                          [--pretty]
                    Deterministic invariant checker for a saved routed invocation envelope.
                    Reads a saved invocation-<sha256>.json file (--invocation-result-file abs path,
                    or --latest reads newest from $DEMA_HOME/receipts/) and emits a
                    bizra.dema.local_model_routed_invocation_verification.v0.1 JSON envelope
                    with verdict (compliant/non_compliant), 17 invariant probes, evidence quality,
                    self-critique, warnings, and a canonical next_step recommendation.
                    --save-verification-result (with exact --save-verification-consent) persists
                    the verification envelope to $DEMA_HOME/receipts/verification-<sha256>.json
                    (atomic; saves both compliant and non_compliant for audit). Saved file
                    matches stdout byte-for-byte.
                    NOT canonical SAT-1..5 verification. NOT chain-bound mint. No model invocation.
                    No network. No mutation.

Local evidence:
  dema receipt verify <path>
                    Verify talk-runtime receipt fields and content digest (read-only)
  dema receipts     List local receipts
  dema receipts ID  Show by ID, artifact ID, exact path, or unique filename
  dema memory       List local memory entries (profile + ~/.dema/memory/*)
  dema memory show NAME
                    Show one memory entry by name (e.g. profile, bizra-context)
  dema models       Show local model inventory (read-only; no inference)
  dema models scan [--summary]
                    C1.5 · schema-tagged local model inventory scan (Ollama API · LM Studio API · GGUF files · HF cache · /data/bizra)
                    Read-only · no model load · no prompt execution · no public network · canonical 16-key boundary
  dema models discover [--json]
                    MODEL-EVAL-BASELINE-1A · read-only local model-pool discovery (Ollama · LM Studio · llama.cpp); no inference, local providers only
  dema models readiness [--json] [--probe-completion]
                    LOCAL-LLM-FLEET-READINESS-1A · fleet readiness (provider reachability · installed/loaded models · preferred routes · consent phrases); default does not call a model; --probe-completion sends one localhost llama.cpp chat completion before that lane can be ready
  dema monitors run [--json] [--ci-unavailable]
                    MONITOR-GATHERER-1A + RECEIPT-MONITOR-PREVIEW-1A · operator-invoked proof-health scan (stale proof · registry/docs drift · missing gates · evidence gaps); read-only, fail-closed on criticals, no daemon, no autofix
  dema report safety [--json]
                    Preview the safety report; does not certify, execute, or mint
  dema report quality-evidence-card --commit <sha> --tests-total N --tests-pass N --tests-fail N [--check-pass] [--llm-guidance-pass] [--diff-check-clean] [--coverage-lines P] [--coverage-branches P] [--coverage-functions P] [--json]
                    Internal quality evidence card (NOT production certification). Seals under $DEMA_HOME. no_mint: true.
  dema network blueprint [--json]
                       Preview Node1/Node2 and phase-gated readiness; no federation
  dema network fixture preview [--json]
                       Preview offline 5-slot fixture; no sockets or mint
  dema network refusal preview [--json]
                       Preview partition/rejoin refusal matrix; no sockets or mint
  dema amana contracts preview [--json]
                        Preview Amana contract primitives; imports no external code
  dema diffusion refine <--drafts lines | --drafts-file path> [--evidence a,b] [--json]
  dema diffusion verify <abs-report.json> [--json]
                        diffusion-preview-kernel: deterministic denoising-convergence; not neural ML
  dema mcp blueprint [--json]
                       Preview MCP integration contract; does not call MCP tools
  dema roadmap preview [--json]
                      Preview optimization roadmap; does not execute or enforce gates
  dema roadmap dev [--json]
                      Live dev anchor (branch · HEAD · dirty · main vs origin · recent on main · feat/* branches · anchor-doc presence); read-only
  dema eval layer2 prompts [--json]
                      Emit Layer 2 rubric pack (truthfulness · actionability · boundary_compliance); data-only, no LLM invocation
  dema eval layer2 verify <abs-path> [--json]
                      Validate an operator-pasted Layer 2 judge verdict file; structural + semantic checks; read-only; exit 1 on validation failure
  dema eval baseline [--suite bizra-local-small] [--model <provider:model>]... [--consent "<exact phrase>"]... [--json]
                      MODEL-EVAL-BASELINE-1A · discovery is read-only; inference requires one exact, model/task-bound consent phrase per warm-up and suite request; LOCAL ONLY; not a leaderboard
  dema eval compare <--baseline a.json --candidate b.json> [--json]
                      Deterministic before/after delta of two baseline reports; refuses a tampered input
  dema eval route <--baseline a.json> [--json]
                      MODEL-ROUTING-PREVIEW-1A · deterministic role→model PREVIEW from a verified baseline; refuses a tampered input; PREVIEW ONLY · routes no live traffic · no MoE/council/federation/runtime
  dema hardware profile [--json]
                      NODE0-HARDWARE-PROFILE-1A · read-only architecture profile (capacity bands + preview policies); PREVIEW ONLY · enforces nothing
  dema voice turn <file> [--json]
                      SOVEREIGN-VOICE-TURN-PREVIEW-1A · read transcript text, run Pulse E2E, plan bounded speech; PREVIEW ONLY · no mic/STT/TTS/audio/model/network/action/mint
  dema evidence receipt preview [--json]
                      Preview receipt-shaped evidence; does not mint, sign, or write
  dema ihsan floor preview [--score N] [--json]
                      Preview externally supplied Ihsan floor check; does not certify
  dema behavior modulation preview [--consent TEXT] [--score N] [--json] "<intent>"
                      Preview visible guidance modulation; does not apply behavior changes
  dema design emulate-loop [--json]
                      Preview PAT/SAT loop design assumptions; does not run agents
  dema agent-loop dual-preview [--json]
                      Preview/eval-only PAT-7 and SAT-5 dual-loop coordinator; no agent runtime, model, reward, token, PoI, or federation
  dema agent-loop blackboard [--pain ...] [--goal ...] [--json]
                      Preview-only PAT/SAT shared-state blackboard dry-run; deterministic seed function, no agent runtime, model, or reward

Spine preview surfaces (canonical 16-key boundary · NODE0_LOCAL_SEED):
  dema state               Node0 state preview; mission_centered + runtime/federation/mint=false
  dema profiles [--summary]
                           Profile foundation (User/PAT/SAT/Mission/ContextCapsule)
  dema consent-card        Consent card preview; allowed/blocked effects + decision options
  dema mission-loop [--summary]
                           Full lifecycle preview; preview_lifecycle_status pinned HOLD
  dema evidence-event      EvidenceChain event preview; chain_advance=false; hash-only refs
  dema node-registry [--pretty]
                           Node ordinal registry preview (v0.1e+f); accepted + ghost slots; no federation, no node_connection. --pretty = ANSI TUI render
  dema onboarding-lifecycle [--json]
                           Onboarding lifecycle preview (v0.1) · 7-stage flow (language→tech-level→node-role→purpose→resources→consent-constitution→first-mission) · ANSI TUI on TTY · JSON in --json or non-TTY
  dema skill-growth-governor [--json]
                           Skill Growth Governor preview (v0.1) · 5 promotion gates + 8 refusals · 4-line law: no learning without evaluation, no evaluation without evidence, no skill promotion without receipt, no overwrite without human consent
  dema project-status [--json]
                           Project Status preview (v0.1 · PMBOK 7th-edition-aligned) · stakeholders + value stream + risk register + quality posture + 12 principles · companion to docs/pm/PROJECT_CHARTER_AND_STATUS.md
  dema llm-router          Local LLM router preview; routing_allowed=false; abstain by default
  dema harness [--summary] [--json]
                           Unified harness integration; aggregates self-proactive, self-critique, micro-compliance, micro-consent, Law-of-Assumption gate + hook inventory
  dema bootstrap [--summary] [--json]
                           Bootstrap Mode preview (v0.1) · model-less ephemeral first-entry · composes model-less broker + 7-stage onboarding lifecycle + canonical all-false boundary · no write, no model invocation, no network
  dema seed [--live] [--summary] [--json]
                           Seed-loop preview (v0.1) · the gate over Seed→Assumption→Meaning→Consent→Receipt→Growth · composes assumption-state + proof-convergence into ADVANCE/HOLD/REFUSED · default = illustrative example · --live grades the real claim register · pure, no write
  dema proof convergence [--summary] [--json]
                           Proof-of-Truth Convergence preview (v0.1) · grades example claims across Formal/Cryptographic/Empirical/Economic rails · no-overclaim (level derived from evidence) · illustrative, not a live verdict
  dema process-mining [--summary]
                           Operator-pattern mirror; surfaces ring_advancement_status; blocks operator_judgment
  dema key-maker-check [--door "<text>"] [--summary]
                           Self-audits reasoning shape against the 5 Key Maker invariants; fails closed when violated
  dema llm-invoke [--model NAME --prompt TEXT] [--invoke --consent "GO: invoke local LLM at NAME"] [--summary]
                           C1 · local LLM adapter · preview-only by default; --invoke + exact consent calls Ollama at localhost
  dema master-craftsmanship audit [--json] [<path>]
                           External audit of any artifact against the 10 master-craftsmanship invariants. Default subject: tests/node-onboarding-adr011-compliance.test.js. Verdict: COMPLIANT (10/10) | PARTIAL (N/10) | NON-COMPLIANT. Exits 1 on non-compliant or missing path.
  dema orchestrator verify [--invocation-file <abs-path> | --latest] [--pretty]
                           [--save-pipeline-result --save-pipeline-consent "GO: save local orchestrator pipeline result"]
                           v0.1 SAT-1..5 pipeline exposure. Reads a saved invocation envelope and pipes it through the existing runVerificationPipeline() (multi-agent-orchestrator.js). Emits bizra.dema.orchestrator_verification_pipeline.v0.1 to stdout with per-SAT verdicts + aggregate verdict. Optional --save-pipeline-result persists to $DEMA_HOME/receipts/pipeline-<sha256>.json (atomic; preview-grade; saves both passed and non-passed pipelines). NOT chain-bound mint. NOT PAT execution. NO model invocation. NO network. NO URP. NO token/economy.
  dema codebase map <abs-path>
                           [--summary] [--json] [--max-files N] [--max-depth N] [--max-file-size N]
                           [--include-tests] [--hotspots] [--exclude PAT] [--no-default-exclude]
                           [--save-map --save-map-consent "GO: save local codebase architecture map"]
                           Read-only architecture map for any target repo (v0.1). Iterative bounded walker · stdlib only · deterministic. Default JSON (bizra.dema.codebase_architecture_map.v0.1) to stdout. --summary emits compact human summary. --hotspots enables content-reading hotspot probes. .env*, *secret*, *credential*, *.pem/.key/.crt/.p12, id_rsa* recorded as metadata only. Symlinks recorded but never followed. --save-map (with exact --save-map-consent) persists the envelope to $DEMA_HOME/receipts/codebase-map-<sha256>.json (atomic; 256 MiB serialized cap; preview persistence; NOT canonical chain-bound mint). --save-map cannot combine with --summary unless --json is also passed. NOT a model. NO network. NO mutation. NO chain-bound mint. NO PAT/SAT swarm. NO URP. NO token/economy.

Reversible file steward (DEMA-REVERSIBLE-FILE-STEWARD-1C · sandbox-scoped, consent-bound):
  dema steward plan --job <job.json> [--consent "GO: dema reversible file steward preview"]
                           1A planner preview: bounded, sanitizer-gated, content-addressed multi-RENAME job plan; eligible only with the exact preview phrase; no mutation
  dema steward verify --job <job.json> --consent "GO: execute reversible file steward job with backup and undo receipts"
                           1B round-trip proof on a real sandbox: execute-all → undo-all restores genesis (user-file state-hash equality); backups + receipts via the shipped reversible-rename gate
  dema steward run --job <job.json> --consent "<execute phrase>"
                           Sequenced reversible execution; stops fail-closed at the first non-sealed atom; emits receipts JSON (save it to undo later)
  dema steward undo --receipts <receipts.json>
                           Reverse-order undo; every restoration proven against its independent on-disk backup

Tasks and views:
  dema task         List registered tasks
  dema task NAME    Run a registered task (read-only in v{{DEMA_VERSION}})
  dema sovereign    Render local Sovereign Mission Interface (view-only)
  dema monetize     Show proof-safe first offer boundary
  dema help         Show this list

Dema v{{DEMA_VERSION}} — Active Command Kernel. Local-first. Consent-bound. Receipt-aware.`;
