// Workshop pins only the full content address. Answer text stays in the Ask store.
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { verifyDemaAskH3H4Receipt } from "../../../../packages/core/src/dema-ask-h3h4.js";
import { verifyRepositoryBinding } from "../../../../packages/core/src/node0-minimum-season-save-resume.js";
import { listSeasons, loadSeasonHead, resolveDemaHome, saveSeasonState } from "../../../../packages/receipts/src/season-state-store.js";
import { readCliRepositoryBinding } from "../repository-binding.js";
import { gatherAskScopeDocs } from "./ask.js";

const HASH = /^sha256:[0-9a-f]{64}$/;
const refused = (reason) => ({ ok: false, reason });

async function memoryAllowed(home) {
  try {
    const profile = JSON.parse(await readFile(join(home, "profile.json"), "utf8"));
    return profile && typeof profile === "object" && !Array.isArray(profile) &&
      (!Object.hasOwn(profile, "memory_consent") || profile.memory_consent === "local");
  } catch (error) {
    return error.code === "ENOENT";
  }
}

export async function readSeasonAnswer(demaHome, hash, { scope } = {}) {
  if (typeof hash !== "string" || !HASH.test(hash)) return refused("ask_hash_invalid");
  const home = resolveDemaHome(demaHome);
  if (!(await memoryAllowed(home))) return refused("local_memory_unavailable");
  try {
    const file = join(await realpath(home), "ask", hash.slice(7, 23) + ".json");
    if ((await realpath(file)) !== file) return refused("ask_path_invalid");
    const receipt = JSON.parse(await readFile(file, "utf8"));
    if (receipt?.content_hash !== hash || typeof receipt.answer !== "string") return refused("ask_hash_mismatch");
    let diskHashes = null;
    if (scope !== undefined) {
      const scopeRoot = await realpath(scope);
      if (receipt.consent_scope !== "scope:" + scopeRoot) return refused("ask_scope_mismatch");
      const gathered = await gatherAskScopeDocs(scopeRoot);
      if (!gathered.ok) return refused(gathered.error);
      diskHashes = gathered.disk_source_hashes;
    }
    const verified = verifyDemaAskH3H4Receipt(receipt, { disk_source_hashes: diskHashes });
    if (!verified.ok) return refused("ask_receipt_verification_failed");
    return { ok: true, content_hash: hash, answer: receipt.answer,
      source_refs: receipt.source_refs, source_hashes: receipt.source_hashes };
  } catch {
    return refused("ask_receipt_unavailable");
  }
}

export const askPinConsent = (hash, seasonId) => `PIN ASK ${hash} TO SEASON ${seasonId}`;

export async function pinSeasonAnswer({ demaHome, seasonId, hash, scope, consent }) {
  if (typeof hash !== "string" || !HASH.test(hash)) return refused("ask_hash_invalid");
  if (!seasonId || !scope || scope.startsWith("-")) return refused("season_and_scope_required");
  const required = askPinConsent(hash, seasonId);
  if (consent !== required) return { ...refused("exact_consent_required"), required_consent: required };
  const listed = await listSeasons({ demaHome });
  if (!listed.ok || listed.selected_season_id !== seasonId) return refused("explicit_season_selection_required");
  const loaded = await loadSeasonHead({ demaHome, seasonId });
  if (!loaded.ok || !loaded.state) return refused("season_unavailable");
  const executing = await readCliRepositoryBinding();
  if (!executing.ok) return refused("repository_binding_unavailable");
  const binding = verifyRepositoryBinding(loaded.state, { repositoryCommit: executing.commit, repositoryTree: executing.tree });
  if (!binding.ok) return refused(binding.reason);
  const answer = await readSeasonAnswer(demaHome, hash, { scope });
  if (!answer.ok) return answer;
  const currentSelection = await listSeasons({ demaHome });
  if (!currentSelection.ok || currentSelection.selected_season_id !== seasonId) return refused("season_selection_changed");
  const { saved_ask_hash: oldHash, ...state } = loaded.state;
  if (oldHash === hash) return { ok: true, status: "ALREADY_PINNED", season_id: seasonId, state_sequence: state.state_sequence };
  // Sequence comparison prevents a stale checkpoint from overwriting a concurrent save.
  return saveSeasonState({ demaHome, verifiedAskHash: hash, state: {
    ...state, state_sequence: state.state_sequence + 1, saved_at: new Date().toISOString(),
  } });
}
