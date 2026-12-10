# DEMA-GATE-SLO-1A

Truth label: `DEMA_GATE_SLO_MEASURED_REPO`

## Purpose

Pure deterministic SRE/DORA gate SLO and coverage error-budget margin evaluator over measured gate receipts with zero fabricated vendor thresholds.

## Input Contract

```js
runDemaGateSlo({ consent, input })
```

Exact consent:

```text
GO: dema gate slo preview
```

## Output Contract

```text
schema
truth_label
ok
content_hash
boundary.execution_allowed (false)
blocked_by[]
```

## Verification

```js
verifyDemaGateSlo(payload)
```

Body-bound re-derivation. Tampering any field breaks the bind.

## Boundaries

- Pure kernel; any effect is injected and documented in the kernel header
- No network, daemon, wallet, token, federation, or live execution
- All-false boundary invariant — signing/preview authority ≠ execution authority

## Files

```text
packages/core/src/dema-gate-slo.js
tests/dema-gate-slo.test.js
scripts/review/dema-gate-slo-check.mjs
scripts/check.mjs
packages/core/src/dema-capability-truth-registry.js
docs/receipts/DEMA_GATE_SLO_1A.md
docs/02-architecture/DEMA_GATE_SLO_v0_1.md
```

## Commands

```bash
node --test tests/dema-gate-slo.test.js
node scripts/review/dema-gate-slo-check.mjs --json
npm test
npm run check
```
