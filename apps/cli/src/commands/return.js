// DEMA-RETURN-QUEST-TUI-1A — `dema return [--json] [--no-color] [--season <id>]`.
//
// Thin adapter. It reads the selected season through the existing store owner,
// composes the pure return-quest screen, and renders it. It grants nothing,
// executes nothing, and offers no retry: the only actions the screen can name
// are inspection and read-only resume.
//
// The kernel is imported lazily so that `dema status --json` never pays for a
// screen it does not use (performance-budget-gate: 150 ms local boot budget).

import { listSeasons, loadSeasonHead } from "../../../../packages/receipts/src/season-state-store.js";

function argValue(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function demaHomeFrom(ctx) {
  return (
    argValue(ctx.argv ?? [], "--dema-home") ||
    process.env.DEMA_HOME ||
    undefined
  );
}

/** Map the store's answer onto the screen's continuation + receipt inputs. */
export function continuationFromStore({ loaded, seasonId }) {
  if (!loaded?.ok) {
    return {
      continuation: {
        status: loaded?.outcome === "EMPTY" ? "ABSENT" : "BLOCKED",
        reason: loaded?.reason ?? "season_unreadable",
        season_id: seasonId ?? null,
        authority_delta: 0,
      },
      // The season's own save receipt is NOT a mission receipt. Saying so is
      // the whole point: remembering a checkpoint is not proving the work.
      receipt: { verdict: "UNKNOWN", reason: "mission_receipt_not_bound" },
    };
  }
  const state = loaded.state ?? {};
  const missionReceipt =
    typeof state.last_receipt_hash === "string" && state.last_receipt_hash.length > 0
      ? { verdict: "VERIFIED", hash: state.last_receipt_hash, attempt_id: state.mission_id ?? null }
      : { verdict: "UNKNOWN", reason: "mission_receipt_not_bound" };
  return {
    continuation: {
      status: "VERIFIED",
      truth_label: "SEASON_HEAD_VERIFIED",
      season_id: state.season_id ?? seasonId,
      mission_id: state.mission_id ?? null,
      mission_phase: state.mission_phase ?? null,
      next_safe_action: state.next_safe_action ?? null,
      state_sequence: state.state_sequence ?? null,
      state_hash: state.state_hash ?? null,
      receipt_verified: true,
      consent_granted: false,
      authority_delta: 0,
      pending_consent: state.pending_consent ?? [],
    },
    receipt: missionReceipt,
  };
}

export async function cmd_return(ctx) {
  const argv = ctx?.argv ?? [];
  const json = argv.includes("--json");
  const noColor = argv.includes("--no-color") || process.env.DEMA_NO_TUI === "1" || !process.stdout.isTTY;
  const interactive = Boolean(ctx?.interactive) && !json && !process.env.DEMA_NO_TUI && process.stdout.isTTY;

  const { buildReturnQuestScreen, renderReturnQuestScreen, explainWhyVisible } = await import(
    "../../../../packages/core/src/return-quest-screen.js"
  );

  const demaHome = demaHomeFrom(ctx);
  const requested = argValue(argv, "--season");
  let seasonId = requested ?? null;
  if (!seasonId) {
    const listed = await listSeasons({ demaHome });
    seasonId = listed?.ok && listed.season_ids?.length ? listed.season_ids[0] : null;
  }

  const loaded = seasonId ? await loadSeasonHead({ demaHome, seasonId }) : { ok: false, outcome: "EMPTY", reason: "no_season" };
  const { continuation, receipt } = continuationFromStore({ loaded, seasonId });

  const model = buildReturnQuestScreen({
    continuation,
    receipt,
    pending_consent: continuation.pending_consent ?? [],
    now: new Date(),
  });

  if (json) {
    process.stdout.write(JSON.stringify(model, null, 2) + "\n");
    return;
  }

  if (!interactive) {
    process.stdout.write(renderReturnQuestScreen(model, { noColor, width: 78 }) + "\n");
    return;
  }

  // Review loop. `Enter` opens review; it can only read. Nothing here executes
  // an effect, and no branch can grant consent.
  const { createInterface } = await import("node:readline");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((resolve) => rl.question(q, resolve));
  const show = (lines) => process.stdout.write(lines.join("\n") + "\n");
  try {
    process.stdout.write(renderReturnQuestScreen(model, { noColor, width: 78 }) + "\n\n");
    let open = true;
    while (open) {
      const answer = (await ask("review · ? why · q quit > ")).trim();
      if (answer === "" || answer.toLowerCase() === "r") {
        show(["[review — nothing is granted here]", ...explainWhyVisible(model)]);
      } else if (answer === "?") {
        show(explainWhyVisible(model));
      } else if (answer.toLowerCase() === "q") {
        open = false;
      } else {
        show(["No action taken. Enter reviews, ? explains, q quits."]);
      }
    }
  } finally {
    rl.close();
  }
}
