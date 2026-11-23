import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256CanonicalJsonV1 as hash } from "../packages/canon/src/sha256-canonical-json-v1.js";
import { buildSatEvidencePacket } from "../packages/genesis/src/urp0-sat-evidence.js";

const OPERATION = "METADATA_INVENTORY_READ_ONLY";
const ROOT = "/tmp/inventory-source";
const MISSION = "INVENTORY-TEST-1";
const PHRASE = "GO: fixture inventory ONLY";
const cli = new URL("../apps/cli/src/index.js", import.meta.url).pathname;

function fixture() {
  const now = Date.now();
  const contract = {
    schema: "bizra.genesis.mission_contract.v0.1", mission_id: MISSION,
    canonical_root: ROOT, permitted_operation: OPERATION, metadata_only: true,
    network: false, limits: { max_entries: 100, max_depth: 2, wall_clock_seconds: 5, storage_write_bytes: 100000 },
    forbidden_actions: ["read_file_contents"],
  };
  const context = {
    schema: "bizra.genesis.consent_context.v0.1", mission_id: MISSION,
    canonical_root: ROOT, permitted_operation: OPERATION,
    contract_hash: hash(contract), nonce: "fixture-nonce",
    created_at_iso: new Date(now).toISOString(),
    expires_at_iso: new Date(now + 300000).toISOString(),
  };
  const card = {
    ok: true, contract, contract_hash: hash(contract), consent_context: context,
    consent_context_hash: hash(context),
    card: { schema: "bizra.genesis.consent_card.v0.1", mission_id: MISSION,
      canonical_root: ROOT, permitted_operation: OPERATION, contract_hash: hash(contract),
      consent_context_hash: hash(context), nonce: context.nonce,
      required_phrase: PHRASE, expires_at_iso: context.expires_at_iso },
  };
  const result = {
    schema: "bizra.genesis.mission_result.v0.1", mission_id: MISSION,
    contract_hash: hash(contract), canonical_root: ROOT, permitted_operation: OPERATION,
    metadata_only: true, counts: { files: 2, directories: 1, symlinks: 0, skipped: 0 },
    limits_honored: true, observed: { contents_read: false, source_mutated: false, network_used: false },
  };
  const receipt = {
    schema: "bizra.genesis.mission_receipt.v0.1", mission_id: MISSION,
    contract_hash: hash(contract), consent_context_hash: card.consent_context_hash,
    result_hash: hash(result), permitted_operation: OPERATION, metadata_only: true,
    network_used: false, token_minted: false,
  };
  const execution = {
    ok: true, contract, contract_hash: hash(contract), result, result_hash: hash(result),
    receipt, receipt_hash: hash(receipt), judgment: { admissible: true },
  };
  const evidence = {
    events: [{ event_id: "sha256:" + "1".repeat(64), payload: { mission_id: MISSION, attempt_id: context.nonce } }],
    admission_contract: {}, sat_set: {}, resource_offer: {}, contract, contract_hash: hash(contract),
    consent_context: context, consent_context_hash: card.consent_context_hash, submitted_phrase: PHRASE,
    authorized_at_iso: context.created_at_iso, observation: { elapsed_ms: 1 }, result,
    receipt_body: { result_hash: hash(result) }, receipt_hash: "sha256:" + "2".repeat(64),
    previous_state_root: "sha256:" + "3".repeat(64), resulting_state_root: "sha256:" + "4".repeat(64),
    source_fingerprint_before: "sha256:" + "5".repeat(64), source_fingerprint_after: "sha256:" + "6".repeat(64),
    declared_write_paths: ["/tmp/sat-fixture/evidence.json"], state_root_dir: "/tmp/sat-fixture",
  };
  const judgment = { judgment_hash: "sha256:" + "7".repeat(64) };
  const verifier_execution = {
    schema: "bizra.genesis.sat_verifier_execution.v1", role: "SAT_INDEPENDENT_VERIFIER",
    request_id: "fixture-verifier-request-0001", mission_id: MISSION, attempt_id: context.nonce,
    evidence_sha256: hash(evidence), parent_pid: 101, verifier_pid: 102,
    worker_sha256: "sha256:" + "8".repeat(64), sat_kernel_sha256: "sha256:" + "9".repeat(64),
    verdict: "ADMISSIBLE", judgment_hash: judgment.judgment_hash,
  };
  const packetResult = buildSatEvidencePacket({ mission_id: MISSION, attempt_id: context.nonce, evidence,
    judgment, verifier_execution,
    journal_binding: { path: "/tmp/sat-fixture/journal.ndjson", event_count: 1,
      head_event_id: evidence.events[0].event_id, prefix_sha256: "sha256:" + "a".repeat(64), prefix_byte_length: 1 },
    effect_phase_declared_write_paths: evidence.declared_write_paths,
    control_plane_write_paths: ["/tmp/sat-fixture/packet.json"],
  });
  assert.equal(packetResult.ok, true, JSON.stringify(packetResult.blocked_by));
  execution.judgment = { admissible: true, judgment_hash: judgment.judgment_hash };
  execution.verifier_execution = verifier_execution;
  execution.verifier_execution_hash = hash(verifier_execution);
  execution.sat_evidence_packet = packetResult.packet;
  execution.sat_evidence_packet_hash = packetResult.packet.semantic_commitment;
  const world = {
    schema: "bizra.genesis.world_state.v0.1", blocked_by: [],
    sat: { operational: true, operational_proof: { state: "OPERATIONAL_VERIFIED", mission_id: MISSION,
      attempt_id: context.nonce, judgment_hash: judgment.judgment_hash,
      verifier_execution_hash: hash(verifier_execution),
      sat_evidence_packet_hash: packetResult.packet.semantic_commitment,
      parent_pid: verifier_execution.parent_pid, verifier_pid: verifier_execution.verifier_pid,
      verdict: verifier_execution.verdict, evidence_sha256: verifier_execution.evidence_sha256,
      result_hash: hash(result), receipt_hash: hash(receipt) } },
    missions: { attempt: { mission_id: MISSION, attempt_id: context.nonce, status: "RECEIPTED",
      receipt_hash: hash(receipt), result_hash: hash(result) } },
    receipts: { [hash(receipt)]: { receipt_hash: hash(receipt), mission_id: MISSION, result_hash: hash(result) } },
  };
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ path: new URL(url).pathname, options });
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    if (String(url).endsWith("/api/consent-card")) return Response.json(card);
    if (String(url).endsWith("/api/authorize")) return Response.json(execution);
    if (String(url).endsWith("/api/realm")) return Response.json(world);
    throw new Error("unexpected request");
  };
  return { card, execution, world, requests, fetchImpl };
}

const load = () => import("../apps/cli/src/commands/mission-inventory.js");
const input = (f, extra = {}) => ({ root: ROOT, missionId: MISSION,
  runtimeUrl: "http://127.0.0.1:4301", fetchImpl: f.fetchImpl, ...extra });

test("inventory preview and unattended use never submit runtime authorization", async () => {
  const { runInventoryMission } = await load();
  for (const options of [{ previewOnly: true, confirm: () => PHRASE }, {}]) {
    const f = fixture();
    const r = await runInventoryMission(input(f, options));
    assert.equal(r.status, "PREVIEW");
    assert.deepEqual(f.requests.map(r => r.path), ["/api/consent-card"]);
  }
});

test("blank, canceled, near-match and interrupted consent never authorize", async () => {
  const { runInventoryMission } = await load();
  for (const answer of ["", "cancel", PHRASE + " ", PHRASE.toLowerCase(), null]) {
    const f = fixture();
    const r = await runInventoryMission(input(f, { confirm: async () => {
      if (answer === null) throw new Error("interrupted");
      return answer;
    } }));
    assert.equal(r.status, "CANCELED");
    assert.equal(f.requests.some(r => r.path === "/api/authorize"), false);
  }
});

test("exact consent submits unchanged context once, verifies bytes and re-reads the receipt owner", async () => {
  const { runInventoryMission, renderInventoryResult } = await load();
  const f = fixture();
  const contextBefore = JSON.stringify(f.card.consent_context);
  const r = await runInventoryMission(input(f, { confirm: async card => {
    assert.equal(card.card.required_phrase, PHRASE);
    return PHRASE;
  } }));
  assert.equal(r.status, "RECEIPTED", JSON.stringify(r));
  assert.equal(r.proof.receipt_hash_verified, true);
  assert.equal(r.proof.runtime_readback, "MATCHING");
  assert.equal(r.proof.independent_sat_reexecution, false);
  assert.equal(r.proof.human_usefulness, "NOT_ASSESSED");
  assert.equal(r.sat_result.state, "OPERATIONAL_VERIFIED");
  assert.equal(r.sat_result.verifier_execution_hash, f.execution.verifier_execution_hash);
  assert.equal(r.sat_result.sat_evidence_packet_hash, f.execution.sat_evidence_packet_hash);
  assert.equal(r.sat_result.verifier_pid, 102);
  assert.equal(r.proof.actual_postcondition, "NOT_INDEPENDENTLY_OBSERVED");
  const terminal = renderInventoryResult(r);
  assert.match(terminal, /Mission: INVENTORY-TEST-1/);
  assert.match(terminal, /Lifecycle: RECEIPTED/);
  assert.match(terminal, /Executor claim: SUCCESS/);
  assert.match(terminal, /SAT established: ADMISSIBLE for submitted evidence \(child process\)/);
  assert.match(terminal, /verifier_execution_hash: sha256:/);
  assert.match(terminal, /sat_evidence_packet_hash: sha256:/);
  assert.match(terminal, /verifier_pid: 102/);
  assert.match(terminal, /parent_pid: 101/);
  assert.match(terminal, /verifier_pid != parent_pid/);
  assert.match(terminal, /Actual postcondition: NOT INDEPENDENTLY OBSERVED/);
  assert.match(terminal, /Receipt reference: sha256:/);
  assert.equal(r.receipt_hash, f.execution.receipt_hash);
  assert.deepEqual(f.requests.map(r => r.path), ["/api/consent-card", "/api/authorize", "/api/realm"]);
  assert.deepEqual(JSON.parse(f.requests[1].options.body), { consent_context: f.card.consent_context, phrase: PHRASE });
  assert.equal(JSON.stringify(f.card.consent_context), contextBefore);
});

test("a changed scope or contract is refused before asking for consent", async () => {
  const { runInventoryMission } = await load();
  for (const mutate of [f => f.card.contract.metadata_only = false,
    f => f.card.consent_context.canonical_root = "/other",
    f => f.card.card.permitted_operation = "READ_FILE_CONTENTS",
    f => f.card.card.required_phrase = "bad\u001b[31mphrase"]) {
    const f = fixture(); mutate(f);
    const r = await runInventoryMission(input(f, { confirm: () => assert.fail("must not prompt") }));
    assert.equal(r.status, "BLOCKED");
    assert.equal(f.requests.length, 1);
  }
});

test("bad receipt bytes or mismatching readback cannot report completion", async () => {
  const { runInventoryMission } = await load();
  for (const mutate of [f => f.execution.receipt.result_hash = "sha256:" + "0".repeat(64),
    f => f.world.missions.attempt.receipt_hash = "sha256:" + "0".repeat(64),
    f => f.world.blocked_by.push("journal_corrupt")]) {
    const f = fixture(); mutate(f);
    const r = await runInventoryMission(input(f, { confirm: () => PHRASE }));
    assert.equal(r.status, "OUTCOME_UNKNOWN");
    assert.equal(f.requests.filter(r => r.path === "/api/authorize").length, 1);
  }
});

test("missing or mismatched child-verifier bindings remain OUTCOME_UNKNOWN", async () => {
  const { runInventoryMission } = await load();
  for (const mutate of [
    f => { delete f.execution.verifier_execution_hash; },
    f => { f.execution.verifier_execution_hash = "sha256:" + "0".repeat(64); },
    f => { f.world.sat.operational_proof.sat_evidence_packet_hash = "sha256:" + "0".repeat(64); },
    f => { f.world.sat.operational_proof.verifier_pid = f.world.sat.operational_proof.parent_pid; },
    f => { f.execution.sat_evidence_packet.verifier_execution.evidence_sha256 = "sha256:" + "0".repeat(64); },
  ]) {
    const f = fixture(); mutate(f);
    const r = await runInventoryMission(input(f, { confirm: () => PHRASE }));
    assert.equal(r.status, "OUTCOME_UNKNOWN");
    assert.equal(r.receipt_hash, undefined);
    assert.equal(r.proof?.sat_verifier?.state, undefined);
  }
});

test("Genesis SAT refusals remain REFUSED and do not project a receipt", async () => {
  const { runInventoryMission } = await load();
  for (const reason of [["sat5_refused", "SAT-IND-02"], ["exact_consent_not_matched", "SAT-IND-04"]]) {
    const f = fixture();
    const original = f.fetchImpl;
    const r = await runInventoryMission(input(f, { confirm: () => PHRASE, fetchImpl: async (url, options) => {
      if (String(url).endsWith("/api/authorize")) {
        f.requests.push({ path: "/api/authorize", options });
        return Response.json({ ok: false, blocked_by: reason }, { status: 403 });
      }
      return original(url, options);
    } }));
    assert.equal(r.status, "REFUSED");
    assert.deepEqual(r.blocked_by, reason);
    assert.equal(r.receipt_hash, undefined);
    assert.equal(f.requests.filter(request => request.path === "/api/authorize").length, 1);
  }
});

test("expired consent is held before dispatch and history needs no remembered mission id", async () => {
  const { runInventoryMission } = await load();
  const f = fixture();
  const expired = await runInventoryMission(input(f, { confirm: async card => {
    card.consent_context.expires_at_iso = "2000-01-01T00:00:00.000Z";
    return PHRASE;
  } }));
  assert.equal(expired.status, "BLOCKED");
  assert.equal(f.requests.some(r => r.path === "/api/authorize"), false);
  const g = fixture();
  const history = await runInventoryMission(input(g, { missionId: undefined, statusOnly: true }));
  assert.equal(history.status, "OBSERVED");
  assert.equal(history.missions[0].mission_id, MISSION);
  assert.equal(history.missions[0].sat_result.state, "ADMISSIBLE", JSON.stringify(history.missions[0].sat_result));
  assert.deepEqual(g.requests.map(r => r.path), ["/api/realm"]);

  const mismatched = fixture();
  mismatched.world.missions.attempt.status = "FAILED";
  const mismatchedHistory = await runInventoryMission(input(mismatched, { statusOnly: true }));
  assert.equal(mismatchedHistory.missions[0].sat_result.state, "UNKNOWN");
});

test("a lost execution response is uncertain and never automatically retried", async () => {
  const { runInventoryMission } = await load();
  const f = fixture();
  const original = f.fetchImpl;
  const r = await runInventoryMission(input(f, { confirm: () => PHRASE,
    fetchImpl: async (url, options) => {
      if (String(url).endsWith("/api/authorize")) {
        f.requests.push({ path: "/api/authorize", options });
        throw new Error("connection closed after effect may have landed");
      }
      return original(url, options);
    },
  }));
  assert.equal(r.status, "OUTCOME_UNKNOWN");
  assert.equal(f.requests.filter(r => r.path === "/api/authorize").length, 1);
});

test("internally hashed reports for another folder or invalid counts still cannot pass", async () => {
  const { runInventoryMission } = await load();
  for (const change of [r => r.canonical_root = "/other", r => r.counts.files = -1,
    r => r.observed.contents_read = true, r => r.limits_honored = false]) {
    const f = fixture(); change(f.execution.result);
    f.execution.result_hash = hash(f.execution.result);
    f.execution.receipt.result_hash = f.execution.result_hash;
    f.execution.receipt_hash = hash(f.execution.receipt);
    f.world.missions.attempt.result_hash = f.execution.result_hash;
    f.world.missions.attempt.receipt_hash = f.execution.receipt_hash;
    f.world.receipts = { [f.execution.receipt_hash]: { receipt_hash: f.execution.receipt_hash,
      result_hash: f.execution.result_hash, mission_id: MISSION } };
    const r = await runInventoryMission(input(f, { confirm: () => PHRASE }));
    assert.equal(r.status, "OUTCOME_UNKNOWN");
  }
});

test("non-loopback targets, malformed and oversized responses fail closed without reflecting content", async () => {
  const { runInventoryMission } = await load();
  let fetched = false;
  const remote = await runInventoryMission({ root: ROOT, missionId: MISSION,
    runtimeUrl: "http://example.invalid", fetchImpl: () => { fetched = true; } });
  assert.equal(remote.status, "BLOCKED"); assert.equal(fetched, false);
  for (const body of ["PRIVATE_PAYLOAD_NOT_FOR_DIAGNOSTICS", " ".repeat(1024 * 1024 + 1)]) {
    const r = await runInventoryMission({ root: ROOT, missionId: MISSION,
      runtimeUrl: "http://127.0.0.1:4301", fetchImpl: async () => new Response(body) });
    assert.equal(r.status, "BLOCKED");
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE_PAYLOAD/);
  }
});

test("runtime refusal exposes bounded diagnostic codes without echoing the response body", async () => {
  const { runInventoryMission } = await load();
  const r = await runInventoryMission({ root: ROOT, missionId: MISSION,
    fetchImpl: async () => Response.json({ ok: false,
      blocked_by: ["resource_offer_not_registered", "PRIVATE\nPAYLOAD"], private_field: "PRIVATE_PAYLOAD" }, { status: 400 }),
  });
  assert.equal(r.status, "BLOCKED");
  assert.deepEqual(r.blocked_by, ["resource_offer_not_registered"]);
  assert.doesNotMatch(JSON.stringify(r), /PRIVATE/);
});

test("invalid identifiers, missing roots and hostile endpoint forms stop before any request", async () => {
  const { runInventoryMission } = await load();
  for (const fields of [{ missionId: undefined }, { missionId: "../escape" },
    { root: undefined }, { root: "relative/folder" },
    ...["https://127.0.0.1:4301", "http://user:password@127.0.0.1:4301",
      "http://127.0.0.1:4301/prefix", "http://127.0.0.1:4301?secret=x",
      "http://127.0.0.1:4301#fragment"].map(runtimeUrl => ({ runtimeUrl }))]) {
    const f = fixture();
    const r = await runInventoryMission(input(f, fields));
    assert.equal(r.status, "BLOCKED");
    assert.deepEqual(f.requests, []);
    assert.doesNotMatch(JSON.stringify(r), /password|secret=x/);
  }
  assert.equal((await runInventoryMission()).reason, "mission_id_invalid");
});

test("null cards and null execution evidence remain untrusted", async () => {
  const { runInventoryMission } = await load();
  for (const path of ["/api/consent-card", "/api/authorize"]) {
    const f = fixture(); const original = f.fetchImpl;
    const r = await runInventoryMission(input(f, { confirm: () => PHRASE,
      fetchImpl: async (url, options) => new URL(url).pathname === path
        ? Response.json(null) : original(url, options),
    }));
    assert.equal(r.status, path === "/api/consent-card" ? "BLOCKED" : "OUTCOME_UNKNOWN");
  }
});

test("real CLI preview and a fresh status process use only runtime-owned state", async t => {
  const f = fixture();
  const home = await mkdtemp(join(tmpdir(), "dema-inventory-cli-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const response = await f.fetchImpl(`http://127.0.0.1${req.url}`, {
      method: req.method, body: Buffer.concat(chunks).toString(),
      redirect: "error", signal: AbortSignal.timeout(2000),
    });
    res.setHeader("content-type", "application/json"); res.end(await response.text());
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const env = { ...process.env, DEMA_HOME: home, BIZRA_NODE0_GOVERNED_RUNTIME_URL: `http://127.0.0.1:${server.address().port}` };
  const run = promisify(execFile);
  const preview = await run(process.execPath, [cli, "mission", "inventory", "--root", ROOT, "--mission", MISSION, "--json"], { env, timeout: 10000 });
  assert.equal(JSON.parse(preview.stdout).status, "PREVIEW");
  const status = await run(process.execPath, [cli, "mission", "inventory", "status", "--mission", MISSION, "--json"], { env, timeout: 10000 });
  const observed = JSON.parse(status.stdout);
  assert.equal(observed.status, "OBSERVED");
  assert.equal(observed.missions[0].receipt_hash, f.execution.receipt_hash);
  assert.equal(observed.missions[0].receipt_hash_verified, false);
  assert.deepEqual(observed.missions[0].receipt_verification_blocked_by, ["artifact_store_unavailable"]);
  const human = await run(process.execPath, [cli, "mission", "inventory", "status", "--mission", MISSION], { env, timeout: 10000 });
  assert.match(human.stdout, /INVENTORY-TEST-1 · UNKNOWN/);
  assert.match(human.stdout, /Attempt: fixture-nonce/);
  assert.match(human.stdout, /SAT evidence: ADMISSIBLE/);
  assert.match(human.stdout, /verifier_execution_hash: sha256:/);
  assert.match(human.stdout, /sat_evidence_packet_hash: sha256:/);
  assert.match(human.stdout, /verifier_pid: 102 \(parent_pid: 101\)/);
  assert.match(human.stdout, /Actual postcondition: NOT INDEPENDENTLY OBSERVED/);
  assert.match(human.stdout, /Receipt: UNKNOWN/);
  assert.match(human.stdout, /blocked_by: artifact_store_unavailable/);
  assert.match(human.stdout, /Next: inspect the stored receipt evidence before relying on this result/);
  assert.doesNotMatch(human.stdout, /contract_hash|consent_context_hash/);
  const humanPreview = await run(process.execPath, [cli, "mission", "inventory", "--root", ROOT, "--mission", MISSION, "--preview"], { env, timeout: 10000 });
  assert.match(humanPreview.stdout, /Local inventory · awaiting your decision/);
  assert.match(humanPreview.stdout, /Preview only; no authorization submitted/);
  const missingRootEnv = { ...env }; delete missingRootEnv.BIZRA_NODE0_GOVERNED_RUNTIME_URL;
  await assert.rejects(run(process.execPath, [cli, "mission", "inventory"], { env: missingRootEnv, timeout: 10000 }), error => {
    assert.match(error.stdout, /absolute_root_required/);
    return true;
  });
  f.world.sat.operational = false;
  delete f.world.sat.operational_proof;
  f.world.missions = { unknown: { mission_id: MISSION, attempt_id: "unbound-attempt", status: "RECEIPTED",
    receipt_hash: f.execution.receipt_hash, result_hash: f.execution.result_hash } };
  const unknown = await run(process.execPath, [cli, "mission", "inventory", "status"], { env, timeout: 10000 });
  assert.match(unknown.stdout, /INVENTORY-TEST-1 · UNKNOWN/);
  assert.match(unknown.stdout, /Journal lifecycle: RECEIPTED/);
  assert.match(unknown.stdout, /Attempt: unbound-attempt/);
  assert.match(unknown.stdout, /blocked_by: sat_verifier_binding_unavailable/);
  assert.match(unknown.stdout, /Receipt: UNKNOWN/);
  assert.match(unknown.stdout, /Next: inspect runtime evidence before authorizing another attempt/);
  assert.doesNotMatch(unknown.stdout, new RegExp(f.execution.receipt_hash));
  assert.doesNotMatch(unknown.stdout, /\u001b/);
  assert.equal(f.requests.some(r => r.path === "/api/authorize"), false);
  assert.deepEqual(await readdir(home), []);
});
