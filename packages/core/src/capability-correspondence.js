// CLAIMS-TO-CODE-CORRESPONDENCE-1A — pure kernel (no fs, no clock, no network).
//
// Why this exists, stated as the measured failure it prevents:
//
// The CLI consent matrix declared `network` + `external_runtime` for `mission`,
// described an ADR-042 loopback bridge ("inventory ... submits authorization
// once"), and pinned that claim with a test that derived its expectation FROM
// THE MATRIX ITSELF. Nothing in apps/cli/src/commands/mission.js referenced a
// runtime URL, a fetch, or an http module. The declaration was true of no code,
// and no gate could see it: the matrix gate only proved test_refs exist, and the
// parity gate proved the matrix agreed with the matrix.
//
// Three candidate repairs were measured and rejected in this tree before this
// one was written, because each produced more false accusations than findings:
//   - "capability token in the command's own file": 33/96 rows flagged, because
//     this repo is deliberately layered (thin commands -> core modules).
//   - "named env id reachable at depth 1": 8/30 rows flagged, same reason.
//   - "transport call reachable at depth <= 3": flagged `llm-invoke`, `ask` and
//     `task`, while `node0` only passed because of a DYNAMIC import. Static
//     lexical inference of capability is unsound in this codebase in both
//     directions, so this kernel does not infer capability at all.
//
// What it does instead is enforce the audit surface: every exotic capability a
// row declares must name, in a committed ledger, the file that owns the
// capability and the test that exercises it — and those artifacts must exist.
// A declaration can no longer be silent, and a ledger entry cannot point at
// something that is not there. The ledger is the shared language; the gate is
// what stops the language from drifting away from the code.

export const CAPABILITY_CORRESPONDENCE_SCHEMA =
  "bizra.dema.capability_correspondence.v1";

// Only classes whose wrong declaration is a safety claim about reach, authority,
// secrecy, or state change. `read_only`/`preview_only` are not gated: over-claiming
// them is conservative, and under-claiming them cannot grant anything.
export const EXOTIC_CAPABILITY_CLASSES = Object.freeze([
  "network",
  "external_runtime",
  "key_wallet",
  "activation",
]);

function isNonEmptyString(value) {
  return typeof value === "string" && value.length > 0;
}

/**
 * Derive every (command, class) pair the matrix declares in an exotic class.
 * @param {ReadonlyArray<{command: string, risk_levels: ReadonlyArray<string>}>} matrixEntries
 * @returns {Array<{command: string, cls: string}>}
 */
export function declaredExoticCapabilities(matrixEntries) {
  const out = [];
  for (const row of matrixEntries ?? []) {
    const command = isNonEmptyString(row?.command) ? row.command : "";
    for (const cls of row?.risk_levels ?? []) {
      if (EXOTIC_CAPABILITY_CLASSES.includes(cls)) out.push({ command, cls });
    }
  }
  return out;
}

/**
 * Verify declaration ↔ ledger ↔ disk correspondence.
 *
 * Pure: all disk access arrives as injected functions, so the same kernel runs
 * against the live tree in the gate and against synthetic fixtures in tests.
 *
 * @param {object} input
 * @param {ReadonlyArray<object>} input.matrixEntries
 * @param {ReadonlyArray<object>} input.ledgerEntries
 * @param {(relPath: string) => boolean} input.fileExists
 * @param {(relPath: string) => string} input.readFile
 * @returns {{ok: boolean, findings: Array<{code: string, command: string, cls: string, detail?: string}>, summary: object}}
 */
export function verifyCapabilityCorrespondence({
  matrixEntries = [],
  ledgerEntries = [],
  fileExists = () => false,
  readFile = () => "",
} = {}) {
  const findings = [];
  const push = (code, command, cls, detail) =>
    findings.push(detail === undefined ? { code, command, cls } : { code, command, cls, detail });

  const declared = declaredExoticCapabilities(matrixEntries);
  const declaredKeys = new Set(declared.map((d) => `${d.command}\u0000${d.cls}`));

  // Index the ledger. A duplicate is a contradiction, never a merge.
  const index = new Map();
  for (const entry of ledgerEntries) {
    const key = `${entry?.command ?? ""}\u0000${entry?.class ?? ""}`;
    if (index.has(key)) {
      push("duplicate_entry", entry?.command ?? "", entry?.class ?? "");
      continue;
    }
    index.set(key, entry);
  }

  for (const { command, cls } of declared) {
    const entry = index.get(`${command}\u0000${cls}`);
    if (!entry) {
      push("owner_entry_missing", command, cls, `${cls} declared with no ledger entry`);
      continue;
    }

    // An alias row inherits the authority surface of its target, but the chain
    // must terminate at a CONCRETE entry that names owner and evidence. Greptile
    // and Codex both found the first version of this: it `continue`d on any
    // alias, so a self-alias (`alias_of` === the row itself) or a pair of
    // mutually-aliasing rows verified with no owner and no evidence test.
    if (entry.alias_of !== undefined) {
      if (!isNonEmptyString(entry.alias_of)) {
        push("alias_target_invalid", command, cls);
        continue;
      }
      const chain = new Set([command]);
      let cursor = entry.alias_of;
      let terminal = null;
      let failure = null;
      // Bounded walk. Cycle detection above is the correctness guard; this cap is
      // the liveness guard. Without it, a defect in the cycle check turns a bad
      // ledger into an infinite loop — measured while mutating this very gate,
      // where two mutually-aliasing rows hung the test run instead of failing it.
      const MAX_ALIAS_HOPS = ledgerEntries.length + 1;
      for (let hop = 0; hop < MAX_ALIAS_HOPS; hop += 1) {
        if (chain.has(cursor)) {
          failure = { code: "alias_cycle", detail: [...chain, cursor].join(" -> ") };
          break;
        }
        chain.add(cursor);
        const next = index.get(`${cursor}\u0000${cls}`);
        if (!next) {
          failure = { code: "alias_target_missing", detail: cursor };
          break;
        }
        if (next.alias_of === undefined) {
          terminal = next;
          break;
        }
        cursor = next.alias_of;
        if (hop + 1 >= MAX_ALIAS_HOPS) {
          failure = { code: "alias_chain_too_long", detail: `${MAX_ALIAS_HOPS} hops` };
        }
      }
      if (failure) {
        push(failure.code, command, cls, failure.detail);
        continue;
      }
      // The terminal entry carries the obligation.
      if (!isNonEmptyString(terminal.owner)) {
        push("alias_terminal_unowned", command, cls, terminal.command);
      } else if (!fileExists(terminal.owner)) {
        push("alias_owner_file_absent", command, cls, terminal.owner);
      }
      if (!isNonEmptyString(terminal.evidence_test)) {
        push("alias_terminal_unowned", command, cls, terminal.command);
      } else if (!fileExists(terminal.evidence_test)) {
        push("alias_evidence_file_absent", command, cls, terminal.evidence_test);
      }
      continue;
    }

    if (!isNonEmptyString(entry.owner)) {
      push("owner_entry_malformed", command, cls, "owner is required");
    } else if (!fileExists(entry.owner)) {
      push("owner_file_absent", command, cls, entry.owner);
    } else if (isNonEmptyString(entry.mechanism)) {
      // Optional, but when the ledger names the mechanism, the mechanism must be
      // visible in the file it names — a string that cannot rot silently.
      if (!readFile(entry.owner).includes(entry.mechanism)) {
        push("mechanism_token_absent", command, cls, `${entry.owner} lacks ${entry.mechanism}`);
      }
    }

    if (!isNonEmptyString(entry.evidence_test)) {
      push("owner_entry_malformed", command, cls, "evidence_test is required");
    } else if (!fileExists(entry.evidence_test)) {
      push("evidence_file_absent", command, cls, entry.evidence_test);
    }
  }

  // An entry for a declaration that no longer exists is stale authority text.
  for (const entry of ledgerEntries) {
    const key = `${entry?.command ?? ""}\u0000${entry?.class ?? ""}`;
    if (!declaredKeys.has(key) && !findings.some((f) => f.code === "duplicate_entry" && f.command === entry?.command)) {
      push("orphan_entry", entry?.command ?? "", entry?.class ?? "");
    }
  }

  return Object.freeze({
    ok: findings.length === 0,
    findings: Object.freeze(findings.map((f) => Object.freeze(f))),
    summary: Object.freeze({
      declared: declared.length,
      entries: ledgerEntries.length,
      guarded_classes: EXOTIC_CAPABILITY_CLASSES.length,
      findings: findings.length,
    }),
  });
}
