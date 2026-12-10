# Receipt: DEMA-GATE-SLO-1A

Truth label: `DEMA_GATE_SLO_MEASURED_REPO`

## Slice

Pure deterministic SRE/DORA gate SLO and coverage error-budget margin evaluator over measured gate receipts with zero fabricated vendor thresholds.

```text
plan → build → verify → tamper-reject
```

## Proof Contract

The default gate passes only while:

- the exact GO phrase (`GO: dema gate slo preview`) matches byte-for-byte,
- the canonical payload is content-addressed under `bizra.canonical-json.v1`,
- verification re-derives the full body from `input` and rejects both stale-hash edits and derived-field forge+recompute tampering (`body_rederivation_mismatch`),
- the boundary stays all-false (no execution authority).

`npm run check` runs `dema-gate-slo-check.mjs` and keeps `DEMA_GATE_SLO_1A` at `MEASURED_REPO`.

## Commands

```bash
node --test tests/dema-gate-slo.test.js
node scripts/review/dema-gate-slo-check.mjs --json
npm run check
```
