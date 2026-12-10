import { realpath, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { buildMissionLeasePreview } from "../../../packages/genesis/src/urp0-kernel.js";
import { reconstruct } from "../../../scripts/genesis/urp0-store.mjs";
import { grantMissionLease, missionConsentCard, runMissionLease, readVerifiedMissionLeaseInventory } from "../../../scripts/genesis/urp0-runtime.mjs";
import { persistMissionLeasePreview } from "./commands/mission.js";
import { readCliRepositoryBinding } from "./repository-binding.js";

const MISSION = "living-habitat-census";
const CAMPAIGN = "living-habitat-1a";
const failure = reason => ({ ok: false, reason });

export async function openHabitat(configPath) {
  const config = await realpath(configPath);
  const lab = dirname(config);
  const home = join(lab, "home");
  const state = join(home, "genesis", "urp0");
  const folder = join(lab, "demo-library");
  const artifacts = join(lab, ".node0-campaign", CAMPAIGN, "artifacts");
  const fields = JSON.parse(await readFile(config, "utf8"));
  const identity = await readCliRepositoryBinding();
  if (process.env.DEMA_HOME !== home || !identity.ok || identity.commit !== fields.commit ||
      !/^[0-9a-f]{64}$/.test(fields.diff_sha256) ||
      !(await Promise.all([state, folder, artifacts].map(async path => (await realpath(path)) === path))).every(Boolean)) {
    throw new Error("isolated_habitat_binding_invalid");
  }

  function recover() {
    try {
      const { replay } = reconstruct(state);
      if (!replay.ok) return failure("journal_unverifiable");
      const matching = Object.values(replay.state?.mission_leases ?? {}).filter(lease => lease.body.mission_id === MISSION);
      if (matching.length === 0) return { ok: true, status: "EMPTY" };
      if (matching.length !== 1) return failure("mission_lease_unknown_or_ambiguous");
      const inventory = readVerifiedMissionLeaseInventory(state, MISSION, {
        inventoryStepId: "inventory", readbackStepId: "readback", root: folder,
      });
      return inventory.ok ? { ...inventory, status: "RECOVERED" } : failure(inventory.blocked_by[0]);
    } catch { return failure("receipt_or_journal_unreadable"); }
  }

  async function prepare(path) {
    if (path !== folder || await realpath(path).catch(() => "") !== folder) return failure("outside_demo_scope");
    const prior = recover();
    if (!prior.ok || prior.status !== "EMPTY") return prior.ok ? failure("inventory_already_recorded") : prior;
    const { replay } = reconstruct(state);
    if (!replay.ok) return failure("journal_unverifiable");
    const now = Date.now();
    const card = missionConsentCard(state, { root: folder, mission_id: MISSION, now_iso: new Date(now).toISOString() });
    if (!card.ok || card.contract?.canonical_root !== folder) return failure(card.blocked_by?.[0] ?? "contract_scope_mismatch");
    const plan = {
      mission_id: MISSION, scope: "Count metadata in one demo folder",
      definition_of_done: "One metadata inventory with a verified receipt",
      workspace_paths: [folder], allowed_local_models: [], max_model_calls: 0,
      ttl_seconds: 300, expires_at: new Date(now + 299_000).toISOString(),
      steps: [{ id: "inventory", role: "DEMA", path: folder, contract_hash: card.contract_hash },
        { id: "readback", role: "SAT" }],
    };
    const preview = buildMissionLeasePreview(plan, {
      expectedJournal: { state_root_path: state, seq: replay.state.head.seq, event_id: replay.state.head.event_id,
        state_root: replay.state_root },
      sourceBinding: { campaign_id: CAMPAIGN, source_revision: identity.commit, candidate_patch_sha256: fields.diff_sha256,
        campaign_artifacts_dir: artifacts },
    });
    if (!preview) return failure("preview_invalid");
    const pathOnDisk = await persistMissionLeasePreview(artifacts, preview);
    return { ok: true, pathOnDisk, preview, limits: card.contract.limits };
  }

  async function execute(prepared, phrase) {
    if (!(prepared?.ok && phrase === prepared.preview.required_phrase)) return failure("exact_mission_lease_consent_required");
    if (await realpath(folder).catch(() => "") !== folder) return failure("outside_demo_scope");
    const grant = grantMissionLease(state, { previewPath: prepared.pathOnDisk, phrase });
    if (!grant.ok) return failure(grant.blocked_by[0] ?? "grant_refused");
    const run = await runMissionLease(state, prepared.preview.lease_id, {
      fetchImpl: async () => { throw new Error("network_not_admitted"); },
    });
    if (!run.ok) return failure(run.blocked_by[0] ?? "OUTCOME_UNCERTAIN");
    return recover();
  }
  return { folder, recover, prepare, execute };
}
