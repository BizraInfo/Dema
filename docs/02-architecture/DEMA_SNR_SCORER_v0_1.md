# DEMA-SNR-SCORER-1A

Truth label: `DEMA_SNR_SCORER_MEASURED_REPO`

## Purpose

Pure deterministic SNR amplification priority scorer (SNR x evidence x impact x reusability / risk with exponential staleness decay) and fail-closed evidence refusal.

## Input Contract

```js
runDemaSnrScorer({ consent, input })
```

Exact consent:

```text
GO: dema snr scorer preview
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
verifyDemaSnrScorer(payload)
```

Body-bound re-derivation. Tampering any field breaks the bind.

## Boundaries

- Pure kernel; any effect is injected and documented in the kernel header
- No network, daemon, wallet, token, federation, or live execution
- All-false boundary invariant — signing/preview authority ≠ execution authority

## Files

```text
packages/core/src/dema-snr-scorer.js
tests/dema-snr-scorer.test.js
scripts/review/dema-snr-scorer-check.mjs
scripts/check.mjs
packages/core/src/dema-capability-truth-registry.js
docs/receipts/DEMA_SNR_SCORER_1A.md
docs/02-architecture/DEMA_SNR_SCORER_v0_1.md
```

## Commands

```bash
node --test tests/dema-snr-scorer.test.js
node scripts/review/dema-snr-scorer-check.mjs --json
npm test
npm run check
```
