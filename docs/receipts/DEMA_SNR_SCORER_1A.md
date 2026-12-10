# Receipt: DEMA-SNR-SCORER-1A

Truth label: `DEMA_SNR_SCORER_MEASURED_REPO`

## Slice

Pure deterministic SNR amplification priority scorer (SNR x evidence x impact x reusability / risk with exponential staleness decay) and fail-closed evidence refusal.

```text
plan → build → verify → tamper-reject
```

## Measured Verification Evidence

- Schema: `bizra.dema.dema_snr_scorer.v0.1`
- Canonical fixture `content_hash`: `sha256:e47c1344aae36b66820bce7dea0819f4eca7f49a69a55f91ae38753ace581600`
- Capability truth registry `registry_hash`: `sha256:afdabb40ac2e3bd89f71ea29e8b73d07e37b8595311b1799909fef3f7aaac1fb` (`96` capabilities)
- Kernel coverage (`packages/core/src/dema-snr-scorer.js`): `100.00%` lines · `100.00%` branches · `100.00%` functions (`10/10` unit tests)

## Proof Contract

The default gate passes only while:

- the exact GO phrase (`GO: dema snr scorer preview`) matches byte-for-byte,
- every candidate carries non-empty `evidence_refs`, unique `id`, positive finite scores in `(0, 5]`, and `age_hours >= 0`,
- the canonical payload is content-addressed under `bizra.canonical-json.v1`,
- verification re-derives the full body from `input` and rejects both stale-hash edits and derived-field forge+recompute tampering (`body_rederivation_mismatch`),
- the boundary stays all-false (no execution authority).

`npm run check` runs `dema-snr-scorer-check.mjs` and keeps `DEMA_SNR_SCORER_1A` at `MEASURED_REPO`.

## Commands

```bash
node --test tests/dema-snr-scorer.test.js
node scripts/review/dema-snr-scorer-check.mjs --json
npm run check
```
