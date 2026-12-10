// Terminal client only: the governed runtime owns effects, journal and receipts.
import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sha256CanonicalJsonV1 as hash } from "../../../../packages/canon/src/sha256-canonical-json-v1.js";
import { verifySatEvidencePacket } from "../../../../packages/genesis/src/urp0-sat-evidence.js";

const OPERATION = "METADATA_INVENTORY_READ_ONLY";
const RESULT_SCHEMA = "bizra.dema.governed_inventory_result.v1";
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const SHA256 = /^sha256:[0-9a-f]{64}$/;
const MAX_BYTES = 1024 * 1024;
const MAX_ARTIFACT_BYTES = 8 * 1024 * 1024;

function runtimeBase(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "::1"].includes(url.hostname.replace(/^\[|\]$/g, "")) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("runtime_url_must_be_loopback_http");
  }
  return url;
}

async function request(base, path, body, fetchImpl) {
  const response = await fetchImpl(new URL(path, base), {
    method: body === undefined ? "GET" : "POST",
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    redirect: "error", signal: AbortSignal.timeout(35000),
  });
  const bytes = Buffer.alloc(MAX_BYTES);
  let length = 0;
  for await (const chunk of response.body) {
    if (length + chunk.byteLength > MAX_BYTES) throw new Error("runtime_response_too_large");
    bytes.set(chunk, length); length += chunk.byteLength;
  }
  const data = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
  if (!response.ok || data?.ok === false) {
    const blocked_by = Array.isArray(data?.blocked_by)
      ? data.blocked_by.filter(v => typeof v === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(v)).slice(0, 16) : [];
    throw Object.assign(new Error("runtime_request_refused"), { blocked_by });
  }
  return data;
}

function validCard(data, root, missionId) {
  const { card, contract, consent_context: context } = data ?? {};
  return data?.ok === true && card?.schema === "bizra.genesis.consent_card.v0.1" &&
    contract?.schema === "bizra.genesis.mission_contract.v0.1" &&
    context?.schema === "bizra.genesis.consent_context.v0.1" &&
    [card, contract, context].every(v => v.mission_id === missionId &&
      v.canonical_root === root && v.permitted_operation === OPERATION) &&
    contract.metadata_only === true && contract.network === false &&
    Array.isArray(contract.forbidden_actions) && contract.forbidden_actions.includes("read_file_contents") &&
    hash(contract) === data.contract_hash && card.contract_hash === data.contract_hash &&
    context.contract_hash === data.contract_hash && hash(context) === data.consent_context_hash &&
    card.consent_context_hash === data.consent_context_hash && card.nonce === context.nonce &&
    typeof card.required_phrase === "string" && card.required_phrase.length > 0 &&
    card.required_phrase.length <= 4096 && !/[\x00-\x1f\x7f-\x9f]/.test(card.required_phrase) &&
    card.expires_at_iso === context.expires_at_iso &&
    Number.isFinite(Date.parse(context.created_at_iso)) && Date.parse(context.created_at_iso) <= Date.now() &&
    Date.parse(context.expires_at_iso) - Date.parse(context.created_at_iso) <= 300000 &&
    Date.now() < Date.parse(context.expires_at_iso);
}

function worldMissions(world, missionId) {
  if (world?.schema !== "bizra.genesis.world_state.v0.1" ||
      !Array.isArray(world.blocked_by) || world.blocked_by.length ||
      !world.missions || typeof world.missions !== "object" || Array.isArray(world.missions) ||
      !world.receipts || typeof world.receipts !== "object" || Array.isArray(world.receipts)) {
    throw new Error("runtime_readback_invalid");
  }
  return Object.values(world.missions).filter(m => m && (!missionId || m.mission_id === missionId));
}

function verifySatBinding(execution, card, world, missionId) {
  const packet = execution?.sat_evidence_packet;
  const verifier = execution?.verifier_execution;
  const proof = world?.sat?.operational_proof;
  const blocked_by = [];
  if (!packet || !verifier || !proof) return { ok: false, blocked_by: ["sat_verifier_binding_missing"] };
  if (!verifySatEvidencePacket(packet).ok) blocked_by.push("sat_evidence_packet_invalid");
  const verifierHash = hash(verifier);
  const packetHash = packet.semantic_commitment;
  if (execution.verifier_execution_hash !== verifierHash) blocked_by.push("verifier_execution_hash_mismatch");
  if (execution.sat_evidence_packet_hash !== packetHash) blocked_by.push("sat_evidence_packet_hash_mismatch");
  if (packet.mission_id !== missionId || packet.attempt_id !== card.consent_context.nonce ||
      packet.verifier_execution?.mission_id !== missionId || packet.verifier_execution?.attempt_id !== card.consent_context.nonce ||
      hash(packet.verifier_execution) !== verifierHash || packet.judgment_hash !== execution.judgment?.judgment_hash ||
      verifier.verdict !== "ADMISSIBLE" || verifier.verifier_pid === verifier.parent_pid ||
      !SHA256.test(verifier.evidence_sha256 ?? "") || hash(packet.evidence?.result) !== execution.result_hash ||
      hash(packet.evidence?.contract) !== card.contract_hash || packet.evidence?.consent_context_hash !== card.consent_context_hash) {
    blocked_by.push("sat_verifier_identity_mismatch");
  }
  if (world?.sat?.operational !== true || proof.state !== "OPERATIONAL_VERIFIED" ||
      proof.mission_id !== missionId || proof.attempt_id !== card.consent_context.nonce ||
      proof.judgment_hash !== packet.judgment_hash || proof.verifier_execution_hash !== verifierHash ||
      proof.sat_evidence_packet_hash !== packetHash || proof.evidence_sha256 !== verifier.evidence_sha256 ||
      proof.parent_pid !== verifier.parent_pid || proof.verifier_pid !== verifier.verifier_pid ||
      proof.verdict !== verifier.verdict) {
    blocked_by.push("sat_world_projection_mismatch");
  }
  return blocked_by.length ? { ok: false, blocked_by } : { ok: true, proof: {
    state: "OPERATIONAL_VERIFIED", verdict: verifier.verdict,
    verifier_execution_hash: verifierHash, sat_evidence_packet_hash: packetHash,
    evidence_sha256: verifier.evidence_sha256, parent_pid: verifier.parent_pid, verifier_pid: verifier.verifier_pid,
    judgment_hash: packet.judgment_hash, scope: "SUBMITTED_EVIDENCE_ONLY",
  } };
}

function statusSatBinding(world, mission) {
  const proof = world?.sat?.operational_proof;
  const receipt = world?.receipts?.[mission?.receipt_hash];
  if (mission?.status === "RECEIPTED" && world?.sat?.operational === true && proof?.state === "OPERATIONAL_VERIFIED" &&
      proof.mission_id === mission?.mission_id && proof.attempt_id === mission?.attempt_id &&
      proof.result_hash === mission?.result_hash && proof.receipt_hash === mission?.receipt_hash &&
      receipt?.mission_id === mission?.mission_id && receipt?.receipt_hash === mission?.receipt_hash &&
      receipt?.result_hash === mission?.result_hash && SHA256.test(proof.verifier_execution_hash ?? "") &&
      SHA256.test(proof.sat_evidence_packet_hash ?? "") && SHA256.test(proof.evidence_sha256 ?? "") &&
      Number.isSafeInteger(proof.parent_pid) && Number.isSafeInteger(proof.verifier_pid) &&
      proof.parent_pid > 0 && proof.verifier_pid > 0 && proof.parent_pid !== proof.verifier_pid &&
      proof.verdict === "ADMISSIBLE" && SHA256.test(proof.judgment_hash ?? "")) {
    return { ...proof, state: "ADMISSIBLE", scope: "SUBMITTED_EVIDENCE_ONLY" };
  }
  return { state: "UNKNOWN", blocked_by: ["sat_verifier_binding_unavailable"] };
}

function within(root, candidate) {
  const rel = relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

async function readJsonArtifact(root, file) {
  const path = resolve(root, file);
  if (!within(root, path)) throw new Error("artifact_path_escape");
  const realRoot = await realpath(root);
  const realFile = await realpath(path);
  if (!within(realRoot, realFile)) throw new Error("artifact_path_escape");
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("artifact_not_regular_file");
    if (stat.size > MAX_ARTIFACT_BYTES) throw new Error("artifact_too_large");
    const bytes = await handle.readFile();
    if (bytes.length > MAX_ARTIFACT_BYTES) throw new Error("artifact_too_large");
    return { value: JSON.parse(bytes.toString("utf8")), bytes };
  } finally {
    await handle.close();
  }
}

function receiptProjection(blocked_by, scope = "CANONICAL_READONLY_REDERIVED") {
  return { receipt_hash_verified: false, receipt_verification_scope: scope, receipt_verification_blocked_by: [...new Set(blocked_by)] };
}

async function verifyStoredMissionReceipt(mission, world, satResult) {
  const home = process.env.DEMA_HOME ?? "/data/bizra/genesis-home";
  if (typeof home !== "string" || !isAbsolute(home)) {
    return receiptProjection(["dema_home_unavailable"], "DEFERRED_IN_STATUS_PROJECTION");
  }

  let stateRoot;
  let artifactsDir;
  try {
    const realHome = await realpath(resolve(home));
    stateRoot = await realpath(join(realHome, "genesis", "urp0"));
    artifactsDir = join(stateRoot, "artifacts");
    const artifactsStat = await lstat(artifactsDir);
    if (artifactsStat.isSymbolicLink() || !artifactsStat.isDirectory()) {
      return receiptProjection(["artifact_store_invalid"]);
    }
    artifactsDir = await realpath(artifactsDir);
    if (!within(stateRoot, artifactsDir)) return receiptProjection(["artifact_store_escape"]);
  } catch {
    return receiptProjection(["artifact_store_unavailable"], "DEFERRED_IN_STATUS_PROJECTION");
  }

  if (!ID.test(mission?.mission_id ?? "") || !ID.test(mission?.attempt_id ?? "")) {
    return receiptProjection(["mission_identity_invalid"]);
  }

  const attempt = mission.attempt_id;
  const files = {
    contract: `mission-contract-${attempt}.json`,
    consent: `consent-receipt-${attempt}.json`,
    result: `mission-result-${attempt}.json`,
    receipt: `mission-receipt-${attempt}.json`,
    judgment: `sat5-judgment-${attempt}.json`,
  };
  const artifacts = {};
  const blocked_by = [];
  for (const [name, file] of Object.entries(files)) {
    try {
      artifacts[name] = (await readJsonArtifact(artifactsDir, file)).value;
    } catch (error) {
      blocked_by.push(error?.code === "ENOENT" ? `artifact_missing:${name}` : `artifact_unreadable:${name}`);
    }
  }
  if (blocked_by.length) return receiptProjection(blocked_by);

  try {
    const releaseRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../");
    const realReleaseRoot = await realpath(releaseRoot);
    const genesisRoot = await realpath(join(realReleaseRoot, "Genesis"));
    if (!within(realReleaseRoot, genesisRoot)) throw new Error("genesis_source_escape");
    const src = join(genesisRoot, "packages", "genesis", "src");
    const [missionKernel, sat5, satEvidence, genesisCanon] = await Promise.all([
      import(pathToFileURL(join(src, "urp0-mission-kernel.js")).href),
      import(pathToFileURL(join(src, "urp0-sat5.js")).href),
      import(pathToFileURL(join(src, "urp0-sat-evidence.js")).href),
      import(pathToFileURL(join(genesisRoot, "packages", "canon", "src", "sha256-canonical-json-v1.js")).href),
    ]);
    if (![missionKernel.buildMissionReceipt, sat5.verifyUrp0Judgment, satEvidence.verifySatEvidencePacket,
      satEvidence.packetIdentityDigest, genesisCanon.sha256CanonicalJsonV1].every(fn => typeof fn === "function")) {
      throw new Error("genesis_verifier_unavailable");
    }
    const canonicalHash = genesisCanon.sha256CanonicalJsonV1;
    const contract = artifacts.contract;
    const consent = artifacts.consent;
    const result = artifacts.result;
    const receipt = artifacts.receipt;
    const judgment = artifacts.judgment;
    const expectedReceipt = missionKernel.buildMissionReceipt({
      mission_id: mission.mission_id,
      contract_hash: mission.contract_hash,
      consent_context_hash: mission.consent_context_hash,
      consent_receipt_hash: mission.consent_receipt_hash,
      result_hash: mission.result_hash,
      judgment_hash: mission.judgment_hash,
      previous_state_root: receipt.previous_state_root,
      executed_at_iso: receipt.executed_at_iso,
      permitted_operation: mission.permitted_operation,
      metadata_only: mission.metadata_only,
    });
    const packetDigest = satEvidence.packetIdentityDigest({ mission_id: mission.mission_id, attempt_id: attempt });
    if (!SHA256.test(packetDigest)) throw new Error("packet_identity_invalid");
    const packetIdentity = packetDigest.slice("sha256:".length);
    const packetFile = `sat-evidence/${packetIdentity}/packet.json`;
    const packetRead = await readJsonArtifact(artifactsDir, packetFile);
    const packet = packetRead.value;
    const packetHash = `sha256:${createHash("sha256").update(packetRead.bytes).digest("hex")}`;
    const verifier = packet.verifier_execution;
    const verifierHash = verifier ? canonicalHash(verifier) : null;
    const proof = world?.sat?.operational_proof;
    const recordedReceipt = world?.receipts?.[mission.receipt_hash];
    const provisional = missionKernel.buildMissionReceipt({
      mission_id: mission.mission_id,
      contract_hash: mission.contract_hash,
      consent_context_hash: mission.consent_context_hash,
      consent_receipt_hash: mission.consent_receipt_hash,
      result_hash: mission.result_hash,
      judgment_hash: null,
      previous_state_root: receipt.previous_state_root,
      executed_at_iso: receipt.executed_at_iso,
      permitted_operation: mission.permitted_operation,
      metadata_only: mission.metadata_only,
    });

    if (satResult?.state !== "ADMISSIBLE") blocked_by.push("sat_verifier_binding_unavailable");
    if (contract.mission_id !== mission.mission_id || canonicalHash(contract) !== mission.contract_hash) blocked_by.push("contract_binding_mismatch");
    if (consent.mission_id !== mission.mission_id || canonicalHash(consent) !== mission.consent_receipt_hash) blocked_by.push("consent_receipt_binding_mismatch");
    if (result.mission_id !== mission.mission_id || canonicalHash(result) !== mission.result_hash) blocked_by.push("result_binding_mismatch");
    if (receipt.mission_id !== mission.mission_id || canonicalHash(receipt) !== expectedReceipt.receipt_hash ||
        expectedReceipt.receipt_hash !== mission.receipt_hash) blocked_by.push("mission_receipt_hash_mismatch");
    if (judgment.judgment_hash !== mission.judgment_hash || judgment.judgment_hash !== receipt.judgment_hash) blocked_by.push("judgment_binding_mismatch");
    if (packet.mission_id !== mission.mission_id || packet.attempt_id !== attempt ||
        packet.semantic_commitment !== proof?.sat_evidence_packet_hash || packetHash !== proof?.packet_sha256 ||
        verifierHash !== proof?.verifier_execution_hash || verifier?.evidence_sha256 !== proof?.evidence_sha256 ||
        verifier?.parent_pid !== proof?.parent_pid || verifier?.verifier_pid !== proof?.verifier_pid ||
        verifier?.parent_pid === verifier?.verifier_pid || verifier?.verdict !== "ADMISSIBLE" ||
        packet.judgment_hash !== judgment.judgment_hash || canonicalHash(packet.judgment) !== canonicalHash(judgment) ||
        packet.evidence?.receipt_hash !== provisional.receipt_hash ||
        canonicalHash(packet.evidence?.receipt_body) !== provisional.receipt_hash) {
      blocked_by.push("sat_packet_binding_mismatch");
    }
    if (!satEvidence.verifySatEvidencePacket(packet).ok) blocked_by.push("sat_packet_not_rederivable");
    if (!sat5.verifyUrp0Judgment({ evidence: packet.evidence, judgment }).ok) blocked_by.push("sat_judgment_not_rederivable");
    if (recordedReceipt?.mission_id !== mission.mission_id || recordedReceipt?.receipt_hash !== mission.receipt_hash ||
        recordedReceipt?.result_hash !== mission.result_hash || recordedReceipt?.judgment_hash !== mission.judgment_hash) {
      blocked_by.push("runtime_receipt_projection_mismatch");
    }
    return blocked_by.length ? receiptProjection(blocked_by) : {
      receipt_hash_verified: true,
      receipt_verification_scope: "CANONICAL_READONLY_REDERIVED",
      receipt_verification_blocked_by: [],
    };
  } catch (error) {
    const reason = error?.message === "genesis_verifier_unavailable" || error?.code === "ERR_MODULE_NOT_FOUND"
      ? "genesis_verifier_unavailable"
      : error?.code === "ENOENT" ? "sat_packet_missing" : "canonical_verification_failed";
    return receiptProjection([...blocked_by, reason], reason === "genesis_verifier_unavailable"
      ? "DEFERRED_IN_STATUS_PROJECTION" : "CANONICAL_READONLY_REDERIVED");
  }
}

function verifyResult(execution, card, world, missionId, satBinding) {
  const { contract, result, receipt } = execution ?? {};
  const replayed = worldMissions(world, missionId).find(m => m.attempt_id === card.consent_context.nonce);
  const recorded = world.receipts[execution?.receipt_hash];
  return satBinding?.ok === true && execution?.ok === true && execution.judgment?.admissible === true &&
    hash(contract) === card.contract_hash && execution.contract_hash === card.contract_hash &&
    result?.schema === "bizra.genesis.mission_result.v0.1" &&
    result.mission_id === missionId && result.contract_hash === card.contract_hash &&
    result.canonical_root === card.contract.canonical_root &&
    result.permitted_operation === OPERATION && result.metadata_only === true &&
    ["files", "directories", "symlinks", "skipped"].every(k => Number.isSafeInteger(result.counts?.[k]) && result.counts[k] >= 0) &&
    result.limits_honored === true && result.observed?.contents_read === false &&
    result.observed.source_mutated === false && result.observed.network_used === false &&
    hash(result) === execution.result_hash && receipt?.schema === "bizra.genesis.mission_receipt.v0.1" &&
    receipt.mission_id === missionId && receipt.contract_hash === card.contract_hash &&
    receipt.consent_context_hash === card.consent_context_hash && receipt.result_hash === execution.result_hash &&
    receipt.permitted_operation === OPERATION && receipt.metadata_only === true &&
    receipt.network_used === false && receipt.token_minted === false &&
    SHA256.test(execution.receipt_hash) && hash(receipt) === execution.receipt_hash &&
    replayed?.status === "RECEIPTED" && replayed.receipt_hash === execution.receipt_hash &&
    replayed.result_hash === execution.result_hash && recorded?.mission_id === missionId &&
    recorded.receipt_hash === execution.receipt_hash && recorded.result_hash === execution.result_hash;
}

export async function runInventoryMission({
  root, missionId, runtimeUrl = "http://127.0.0.1:4301", fetchImpl = globalThis.fetch,
  previewOnly = false, statusOnly = false, confirm,
} = {}) {
  let authorizationAttempted = false;
  const report = (status, fields = {}) => ({ schema: RESULT_SCHEMA, status, mission_id: missionId,
    operation: OPERATION, ...fields });
  try {
    if (!(statusOnly && missionId === undefined) && !ID.test(missionId ?? "")) throw new Error("mission_id_invalid");
    const base = runtimeBase(runtimeUrl);
    if (statusOnly) {
      const world = await request(base, "/api/realm", undefined, fetchImpl);
      const missions = await Promise.all(worldMissions(world, missionId).map(async mission => {
        const sat_result = statusSatBinding(world, mission);
        return { ...mission, sat_result, ...await verifyStoredMissionReceipt(mission, world, sat_result) };
      }));
      const scopes = [...new Set(missions.map(m => m.receipt_verification_scope))];
      const receiptVerificationScope = scopes.length === 1 ? scopes[0] : scopes.length ? "MIXED" : "DEFERRED_IN_STATUS_PROJECTION";
      const receiptBlockedBy = [...new Set(missions.flatMap(m => m.receipt_verification_blocked_by ?? []))];
      return report(missions.length ? "OBSERVED" : "ABSENT", { missions,
        proof: { runtime_readback: "OBSERVED",
          receipt_hash_verified: missions.length > 0 && missions.every(m => m.receipt_hash_verified === true),
          receipt_verification_scope: receiptVerificationScope,
          ...(receiptBlockedBy.length ? { receipt_verification_blocked_by: receiptBlockedBy } : {}) } });
    }
    if (typeof root !== "string" || !root.startsWith("/")) throw new Error("absolute_root_required");
    const card = await request(base, "/api/consent-card", { root, mission_id: missionId }, fetchImpl);
    if (!validCard(card, root, missionId)) throw new Error("runtime_card_invalid_or_scope_mismatch");
    if (previewOnly || typeof confirm !== "function") return report("PREVIEW", { preview: card });
    let phrase;
    try { phrase = await confirm(card); } catch { return report("CANCELED", { reason: "consent_interrupted" }); }
    if (phrase !== card.card.required_phrase) return report("CANCELED", { reason: "exact_consent_not_given" });
    if (!validCard(card, root, missionId)) return report("BLOCKED", { reason: "runtime_card_expired_or_changed" });
    // Once sent, a lost response may follow a completed effect. Never retry it.
    authorizationAttempted = true;
    const execution = await request(base, "/api/authorize", { consent_context: card.consent_context, phrase }, fetchImpl);
    const world = await request(base, "/api/realm", undefined, fetchImpl);
    const satBinding = verifySatBinding(execution, card, world, missionId);
    if (!satBinding.ok) return report("OUTCOME_UNKNOWN", { reason: "sat_verifier_binding_invalid",
      blocked_by: satBinding.blocked_by,
      next: `Inspect runtime evidence with: dema mission inventory status --mission ${missionId}`,
      retry_allowed: false });
    if (!verifyResult(execution, card, world, missionId, satBinding)) throw new Error("receipt_or_readback_mismatch");
    const replayed = worldMissions(world, missionId).find(m => m.attempt_id === card.consent_context.nonce);
    return report("RECEIPTED", { result: execution.result, receipt_hash: execution.receipt_hash,
      attempt_id: replayed.attempt_id, executor_claim: "SUCCESS",
      sat_result: satBinding.proof,
      proof: { receipt_hash_verified: true, runtime_readback: "MATCHING",
        sat_reported_admissible: true, independent_sat_reexecution: false,
        actual_postcondition: "NOT_INDEPENDENTLY_OBSERVED", human_usefulness: "NOT_ASSESSED" } });
  } catch (error) {
    const known = new Set(["runtime_url_must_be_loopback_http", "runtime_request_refused", "runtime_response_too_large",
      "runtime_card_invalid_or_scope_mismatch", "runtime_readback_invalid", "receipt_or_readback_mismatch",
      "mission_id_invalid", "absolute_root_required"]);
    const refused = authorizationAttempted && error?.message === "runtime_request_refused";
    return report(refused ? "REFUSED" : authorizationAttempted ? "OUTCOME_UNKNOWN" : "BLOCKED", {
      reason: known.has(error?.message) ? error.message : "runtime_unavailable_or_response_invalid",
      ...(error?.blocked_by ? { blocked_by: error.blocked_by } : {}),
      ...(authorizationAttempted ? { next: refused
        ? "Review the refusal reason; a new attempt requires a fresh consent card."
        : `Inspect runtime evidence with: dema mission inventory status --mission ${missionId}`,
        retry_allowed: false } : {}),
    });
  }
}

function renderPreview(data) {
  const c = data.contract;
  return ["Local inventory · awaiting your decision", `  Mission: ${c.mission_id}`,
    `  Folder: ${JSON.stringify(c.canonical_root)}`, `  Operation: ${c.permitted_operation}`,
    "  Reads filesystem metadata; does not read file contents or change this folder.",
    "  The runtime will append its mission journal and write its evidence outside the source folder.",
    `  Limits: ${JSON.stringify(c.limits)}`, `  Contract: ${data.contract_hash}`,
    `  Expires: ${data.card.expires_at_iso}`, "", `Exact consent: ${data.card.required_phrase}`].join("\n");
}

export function renderInventoryResult(result) {
  const sat = result.sat_result;
  return [
    "Inventory result · RECEIPTED (runtime journal)", `  Mission: ${result.mission_id}`,
    `  Lifecycle: ${result.status}`, `  Attempt: ${result.attempt_id}`,
    `  Executor claim: ${result.executor_claim}`,
    `  SAT established: ${sat.verdict} for submitted evidence (child process)`,
    `  Evidence identity: ${sat.evidence_sha256}`,
    `  verifier_execution_hash: ${sat.verifier_execution_hash}`,
    `  sat_evidence_packet_hash: ${sat.sat_evidence_packet_hash}`,
    `  verifier_pid: ${sat.verifier_pid}`, `  parent_pid: ${sat.parent_pid}`,
    "  Process separation: verifier_pid != parent_pid",
    `  Inventory: ${JSON.stringify(result.result.counts)}`,
    "  Actual postcondition: NOT INDEPENDENTLY OBSERVED",
    `  Receipt reference: ${result.receipt_hash}`,
    "  Next: review the inventory and decide whether it answered your need.",
  ].join("\n");
}

export async function cmd_mission_inventory({ argv }) {
  const value = flag => { const i = argv.indexOf(flag); return i < 0 ? undefined : argv[i + 1]; };
  const statusOnly = argv[2] === "status";
  const missionId = value("--mission") ?? (statusOnly ? undefined : `INVENTORY-${randomUUID()}`);
  const rawRoot = value("--root");
  const json = argv.includes("--json");
  const previewOnly = json || argv.includes("--preview") || !process.stdin.isTTY || !process.stdout.isTTY;
  const result = await runInventoryMission({ missionId, root: rawRoot ? resolve(rawRoot) : undefined,
    runtimeUrl: process.env.BIZRA_NODE0_GOVERNED_RUNTIME_URL ?? "http://127.0.0.1:4301",
    statusOnly, previewOnly,
    confirm: previewOnly ? undefined : async card => {
      console.log(renderPreview(card));
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try { return await rl.question("Paste the exact consent above, or press Enter to cancel: "); }
      finally { rl.close(); }
    },
  });
  if (json) console.log(JSON.stringify(result, null, 2));
  else if (result.status === "PREVIEW") console.log(renderPreview(result.preview) + "\n\nPreview only; no authorization submitted.");
  else if (result.status === "RECEIPTED") console.log(renderInventoryResult(result));
  else if (result.status === "OBSERVED") {
    const lines = ["Runtime mission history"];
    for (const mission of [...result.missions].reverse()) {
      const id = ID.test(mission.mission_id ?? "") ? mission.mission_id : "UNKNOWN";
      const status = /^[A-Z_]{1,32}$/.test(mission.status ?? "") ? mission.status : "UNKNOWN";
      const satAdmissible = mission.sat_result?.state === "ADMISSIBLE";
      const receiptVerified = mission.receipt_hash_verified === true;
      const attempt = ID.test(mission.attempt_id ?? "") ? mission.attempt_id : "UNKNOWN";
      const satBlockedBy = Array.isArray(mission.sat_result?.blocked_by)
        ? mission.sat_result.blocked_by.filter(v => typeof v === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(v)).slice(0, 16)
        : [];
      lines.push(`  ${id} · ${satAdmissible && receiptVerified ? status : "UNKNOWN"}`,
        `    Journal lifecycle: ${status}`, `    Attempt: ${attempt}`,
        `    Executor claim: runtime journal records ${status}`,
        `    Folder: ${JSON.stringify(mission.canonical_root ?? "UNKNOWN")}`,
        ...(satAdmissible ? [
          "    SAT evidence: ADMISSIBLE (runtime re-derived)",
          `    verifier_execution_hash: ${mission.sat_result.verifier_execution_hash}`,
          `    sat_evidence_packet_hash: ${mission.sat_result.sat_evidence_packet_hash}`,
          `    verifier_pid: ${mission.sat_result.verifier_pid} (parent_pid: ${mission.sat_result.parent_pid})`,
          `    Evidence identity: ${mission.sat_result.evidence_sha256}`,
          "    Actual postcondition: NOT INDEPENDENTLY OBSERVED",
          ...(receiptVerified ? [
            `    Receipt reference: ${mission.receipt_hash}`,
            "    Receipt hash: VERIFIED (canonical read-only re-derivation)",
          ] : [
            "    Receipt: UNKNOWN",
            `    blocked_by: ${(mission.receipt_verification_blocked_by ?? []).join(", ") || "receipt_verification_unavailable"}`,
          ]),
          receiptVerified ? "    Next: review the inventory and decide whether it answered your need."
            : "    Next: inspect the stored receipt evidence before relying on this result.",
        ] : ["    SAT evidence: UNKNOWN (verifier binding unavailable)",
          `    blocked_by: ${satBlockedBy.join(", ") || "sat_verifier_binding_unavailable"}`,
          "    Receipt: UNKNOWN",
          "    Next: inspect runtime evidence before authorizing another attempt."]));
    }
    lines.push("Read-only runtime report · add --json for commitments and raw state.");
    console.log(lines.join("\n"));
  }
  else console.log(`Inventory ${result.status} · ${result.reason ?? "mission_not_found"}${result.blocked_by?.length ? ` · blocked_by: ${result.blocked_by.join(", ")}` : ""}\n${result.next ?? "Use mission inventory --root /absolute/folder, or mission inventory status to inspect runtime history."}`);
  if (["BLOCKED", "OUTCOME_UNKNOWN", "REFUSED", "ABSENT"].includes(result.status)) process.exitCode = 1;
  return result;
}
