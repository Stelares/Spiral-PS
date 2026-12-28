# Sybil resistance

This note describes the anti-Sybil **mechanism** in public. Production
thresholds, weights, and score adjustments are **configured privately**
through environment variables. This is not a guarantee of uniqueness.

## What the system does

Spiral ID raises the cost of running many fake identities. It does not
prove that a wallet belongs to a unique human.

Public signals include:

- On-chain activity with diminishing returns, so farming one cheap
  network saturates below the Verified Human bar (`SECURITY.md`).
- A Sybil-resistance dimension in the Trust Engine (shadow / comparison;
  V1 still decides the live seal). Breadth across networks, wallet age,
  and native-balance presence feed that dimension.
- Shadow anomaly heuristics: activity spike after dormancy, abrupt gas
  pattern change, bridge-only withdrawal share, and display-only score
  decay. Flags are observations, never automatic penalties.
- Funding-cluster detection: wallets that share a first funder (or
  funding transaction) form a cluster. A shared funder is **not** proof
  of Sybil — exchange hot wallets fund unrelated users the same way.
  Pairs are treated as ordinary. Larger clusters receive a risk label
  for human review. Cluster membership is recorded as hashes only.

An earlier live wiring applied a conservative cluster-size adjustment
to a reported score view (small clusters flagged only; larger bands
subtracted points). That live adjustment was reverted; the detector is
shadow-only and does not change a seal or the stored V1 score. The
adjustment helper remains available for operators and tests.

## Private production parameters

Cluster size bands, risk-label cutovers, Sybil weights, penalties,
wallet-age tiers, anomaly floors, and decay factors are loaded from
`SPIRALID_SYBIL_*` environment variables by `lib/sybil-config.ts`.
Unset variables fall back to development defaults so local runs and
tests work. Production logs a warning when those fallbacks are in use.

`.env.example` lists the variable **names** only. Do not commit real
production values.

The development fallback numbers remain visible in git history. A
production deployment should set **different** values so an attacker
cannot tune farms against the published defaults.

## Honest limits

- Activity can be bought. A bought aged wallet can still score well.
- A Sybil operator who funds each wallet from a different source is
  invisible to the funding-cluster detector.
- Missing history abstains (unknown), it does not accuse.
- ZK proofs hide which wallet holds a score band; they do not prove
  uniqueness.

See `lib/sybil-cluster.ts`, `lib/sybil-cluster-shadow.ts`,
`lib/trust-engine.ts`, `lib/anomaly.ts`, and `lib/sybil-config.ts`.
