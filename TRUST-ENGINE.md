# Spiral Trust Engine

Public design record for the humanity score and the parallel Trust
Engine v2. The live seal is still decided by V1 (`lib/score.ts` +
`lib/verification.ts`). V2 is computed in shadow for comparison and
does not change a pass, API response, Discord role, or ZK band.

This file replaces dangling references to an earlier internal note
that was removed before the repository became public. It is not a
uniqueness proof and not legal advice.

## Live bar (V1)

Verified Human requires all of:

- on-chain activity score of at least 50 / 100;
- a fresh human check (Turnstile, 30 days);
- a wallet whose first activity is at least 90 days old.

Legacy seals verified before 2026-12-18 keep the seal while the
score stays fresh. Social / Discord evidence can reach Community
Verified (cap 40) and never Verified Human.

The score itself is documented in `SECURITY.md` (diminishing
returns per network, breadth and balance bonuses, public RPCs).

## Trust Engine v2 (shadow)

`lib/trust-engine.ts` splits evidence into three 0–100 dimensions:

- **reputation** — sustained activity over time;
- **trust** — completeness and consistency of the read;
- **sybilResistance** — how expensive the profile is to fake.

Wallet age, when known, feeds reputation and sybil resistance in
tiers. Unknown age caps those dimensions and is never treated as
fraud. A native-balance absence on a wallet that already has
transactions lowers the sybil dimension. Composite weights and
other anti-Sybil parameters load from `lib/sybil-config.ts`
(`SPIRALID_SYBIL_*`). Production values are configured privately;
see `docs/SYBIL-RESISTANCE.md`.

V2 decisions (`SPIRALID_TRUST_V2_DECISIONS`) stay off by default.
Shadow rows are aggregate-only.

## Related shadow signals

- Anomaly heuristics and display-only score decay: `lib/anomaly.ts`
- Funding-cluster flags: `lib/sybil-cluster.ts` (hashes only, never
  a live penalty)
- History features: `lib/history-provider.ts` (abstain when Alchemy
  is unset)

## Honest limits

- Activity can be bought. A bought aged wallet can still score well.
- A shared funder is not proof of Sybil (exchange hot wallets).
- Missing history abstains; it does not accuse.
- ZK proofs hide which wallet holds a score band. They do not prove
  uniqueness.

Tests: `scripts/test-trust-engine.ts`, `scripts/test-v2-calibration.ts`,
`scripts/test-trust-v2-evidence.ts`, `scripts/test-sybil-config.ts`.
