// DEMA-RETURN-QUEST-TUI-1A — `dema return [--json] [--no-color] [--season <id>]`.
//
// Thin adapter. It reads the selected season through the existing store owner,
// composes the pure return-quest screen, and renders it. It grants nothing,
// executes nothing, and offers no retry: the only actions the screen can name
// are inspection and read-only resume.
//
// The kernel is imported lazily so that `dema status --json` never pays for a
// screen it does not use (performance-budget-gate: 150 ms local boot budget).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// DEMA-RETURN-RECEIPT-CORRESPONDENCE-1A — every domain owner is imported LAZILY.
// The performance gate caught the regression when these were static: pulling the
// mission/health owner in at module scope dragged the adapters into every
// `dema status --json` boot (171 ms against a 150 ms budget). The screen is only
// paid for when someone actually asks for it.
const lazyListReceipts = async (home) =>
  (await import("../../../../packages/receipts/src/receipt-store.js")).listReceipts(home);
const lazyVerifyReceipt = async (path) =>
  (await import("../../../../packages/mission/src/health-snapshot.js")).verifyHealthSnapshotReceipt(path);
const lazySeasons = async (home) =>
  (await import("../../../../packages/receipts/src/season-state-store.js")).listSeasons({ demaHome: home });
const lazyLoadHead = async (args) =>
  (await import("../../../../packages/receipts/src/season-state-store.js")).loadSeasonHead(args);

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


function defaultHashFile(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * DEMA-RETURN-RECEIPT-CORRESPONDENCE-1A — resolve the season's declared receipt
 * to a VERIFIED verdict, or say UNKNOWN.
 *
 * Three things were wrong before this existed, and each is a way of turning an
 * absent observation into a verdict:
 *   1. a non-empty `last_receipt_hash` was reported VERIFIED without opening
 *      anything (a hash is a claim about bytes nobody read);
 *   2. the attempt id was taken from `state.mission_id`, attributing a result to
 *      a mission instead of the attempt that produced it;
 *   3. a verifier that failed or threw was allowed to fall through as success.
 *
 * Every dependency is injectable so the contract can be tested without a disk.
 */
export async function receiptFromStore({
  demaHome,
  state,
  list = lazyListReceipts,
  verify = lazyVerifyReceipt,
  hashFile = defaultHashFile,
  listSeasons: listSeasonsImpl = null,
  requestedSeason = null,
} = {}) {
  if (!state) {
    if (typeof listSeasonsImpl === "function") {
      const ids = (await listSeasonsImpl({ demaHome })) ?? [];
      if (ids.length > 1 && !requestedSeason) {
        return { verdict: "UNKNOWN", reason: "season_selection_required", hash: null, inspect_command: "dema season status" };
      }
    }
    return { verdict: "UNKNOWN", reason: "mission_receipt_not_bound", hash: null, inspect_command: "dema receipts" };
  }

  const declared = state.last_receipt_hash;
  if (typeof declared !== "string" || declared.length === 0) {
    return { verdict: "UNKNOWN", reason: "mission_receipt_not_bound", hash: null, inspect_command: "dema receipts" };
  }

  // A declared hash is a pointer, not a verdict: find the bytes it names.
  const wanted = declared.replace(/^sha256:/, "");
  let match = null;
  try {
    const receipts = (await list(demaHome)) ?? [];
    match = receipts.find((r) => r?.receipt_hash === declared || hashFile(r?.path) === wanted) ?? null;
  } catch {
    match = null;
  }
  if (!match) {
    return { verdict: "UNKNOWN", reason: "receipt_not_found", hash: null, declared, inspect_command: "dema receipts" };
  }

  let verification;
  try {
    verification = await verify(match.path);
  } catch {
    return { verdict: "UNKNOWN", reason: "verification_owner_unavailable", hash: null, inspect_command: "dema receipts" };
  }
  if (verification?.verdict !== "VERIFIED") {
    return {
      verdict: "UNKNOWN",
      reason: "receipt_verification_failed",
      hash: null,
      verification: verification?.verdict ?? "UNKNOWN",
      inspect_command: `dema mission verify ${match.path}`,
    };
  }

  const attempt = match.attempt_id;
  if (typeof attempt !== "string" || attempt.length === 0) {
    return { verdict: "UNKNOWN", reason: "attempt_id_absent", hash: null, inspect_command: "dema receipts" };
  }

  return { verdict: "VERIFIED", hash: declared, attempt_id: attempt, path: match.path };
}

/** Map the store's answer onto the screen's continuation + receipt inputs. */
export function continuationFromStore({ loaded, seasonId, receipt = null }) {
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
  // The receipt is supplied by the caller AFTER receiptFromStore resolves it.
  // Nothing here may invent a verdict from a non-empty string.
  const missionReceipt = receipt ?? { verdict: "UNKNOWN", reason: "mission_receipt_not_bound" };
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
    const listed = await lazySeasons(demaHome);
    seasonId = listed?.ok && listed.season_ids?.length ? listed.season_ids[0] : null;
  }

  const loaded = seasonId ? await lazyLoadHead({ demaHome, seasonId }) : { ok: false, outcome: "EMPTY", reason: "no_season" };

  // Resolve the declared receipt to a verdict BEFORE the screen sees it. If the
  // bytes, the verification or the attempt attribution cannot be established,
  // the screen is told UNKNOWN and shows the inspection route.
  const receipt = await receiptFromStore({
    demaHome,
    state: loaded?.ok ? (loaded.state ?? null) : null,
    requestedSeason: requested,
    listSeasons: async ({ demaHome: home }) => (await lazySeasons(home))?.season_ids ?? [],
  });
  const { continuation } = continuationFromStore({ loaded, seasonId, receipt });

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
