// Interactive adapter for reviewed research questions. Domain owners check both consents.
import { createInterface } from "node:readline/promises";
import { isAbsolute, resolve } from "node:path";
import { renderResearchAnswer } from "../../../../packages/core/src/tui-formatter.js";
import { DEMA_ASK_H3H4_GO_PHRASE } from "../../../../packages/core/src/dema-ask-h3h4.js";
import { listSeasons } from "../../../../packages/receipts/src/season-state-store.js";
import { runAskCommand } from "./ask.js";
import { askPinConsent, pinSeasonAnswer } from "./ask-season.js";

export async function guidedAsk({ question, scope, demaHome }) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (!scope) scope = await terminal.question("Which local folder should I search? Enter its absolute path: ");
    if (!isAbsolute(scope) || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(scope)) {
      console.log("An absolute folder is required. No search started.");
      return;
    }
    scope = resolve(scope);
    console.log(`Search ${scope} locally and save an Ask receipt. No model or network is used.`);
    const consent = await terminal.question(`Type ${DEMA_ASK_H3H4_GO_PHRASE} to search, or Enter to cancel:\n`);
    const result = await runAskCommand({ question, scope, consent, demaHome });
    for (const entry of result.skipped_oversize ?? []) {
      console.log(`Skipped ${JSON.stringify(entry.path)} (${entry.size_bytes} bytes, limit ${entry.max_file_bytes}).`);
    }
    if (!result.ok) {
      console.log(result.blocked_by?.includes("insufficient_relevant_evidence")
        ? result.result.answer
        : `Search stopped: ${result.error}.`);
      return;
    }
    const receipt = result.receipt;
    console.log(renderResearchAnswer(receipt.answer));
    console.log("Verified against the scoped sources:", receipt.source_hashes.join("\n"));
    const seasons = await listSeasons({ demaHome });
    const id = seasons.selected_season_id;
    if (!seasons.ok || !id) {
      console.log(`To keep this answer, select a Season, then use ask pin ${receipt.content_hash} --season <id> --scope ${JSON.stringify(scope)}.`);
      return;
    }
    const pinConsent = await terminal.question(`Save this answer to ${id}? Type the following or Enter to finish:\n${askPinConsent(receipt.content_hash, id)}\n`);
    if (!pinConsent) return;
    const pin = await pinSeasonAnswer({ demaHome, seasonId: id, hash: receipt.content_hash, scope, consent: pinConsent });
    console.log(pin.ok ? `Saved to ${id}. Open return to read it again.` : `Save refused: ${pin.reason}.`);
  } finally {
    terminal.close();
  }
}
