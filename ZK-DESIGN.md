# Spiral ID — Real ZK: technical design (implemented 2026-12-17)

Status: **implemented and tested locally + in production** (Groth16).
This document is the design record. The circuit, setup script and
verification code are the source of truth; if they disagree with this
text, the code wins and this file must be updated.

## 1. What the proof proves — and what it does not

A Spiral ID ZK proof proves, in zero knowledge:

- the prover knows a random secret `s` and a score band `band`
  (0 = below 50, 1 = 50–74, 2 = 75–100) such that
  `commitment = Poseidon(s, band)`;
- `band >= thresholdBand` for the threshold the verifier chose
  (1 = Verified Human bar: score 50+ plus a fresh human check and a
  wallet active 90+ days — the band alone is not the seal; the
  server only registers a commitment for an identity that currently
  holds the Verified Human state, see lib/verification.ts);
- `nullifier = Poseidon(s, audience)` for the audience (community /
  platform) the proof is presented to.

The verifier learns: the commitment is registered, the band meets the
threshold, and this nullifier was never used for this audience. The
verifier learns NOTHING about `s`, the exact band, the wallet, the
handle, the pass id or the exact score.

What it does NOT prove (honest limits, also on /trust and /docs):

- **The server is still the score oracle.** The server attests the
  band when it registers the commitment (after wallet signature +
  on-chain score check + the identity holding the Verified Human
  state — score 50+, fresh human check, wallet active 90+ days, or
  the grandfathered legacy seal). ZK hides *which* wallet/score — it
  does not remove trust in the issuer.
- **It does not prove uniqueness of the human.** One wallet can create
  one commitment per secret; a person with many wallets can still get
  many commitments. The nullifier stops *reuse* of one commitment in
  one audience, not Sybil across wallets. That is the same limit the
  score itself has, and it is stated plainly.
- **Groth16 trusted setup caveat.** See §5.

## 2. Protocol flow

### 2.1 Issuance (commitment registration)

1. User signs in on spiralid.com / app.spiralid.com (wallet signature,
   server computes score as today).
2. In the browser, the user generates a fresh random 31-byte secret `s`
   (CSPRNG, never leaves the device, stored in the browser only for
   the proof step — the user is told to keep it; losing it means the
   commitment cannot be used again).
3. Browser computes `commitment = Poseidon(s, band)` with circomlibjs
   (same Poseidon as the circuit) and sends ONLY the commitment +
   claimed band to `POST /api/zk/commitment` with the session cookie.
4. Server checks: session valid, score band matches the claim, no
   existing unexpired commitment for this pass. It stores
   `(commitment, expires_at = now + 30 days)` in `v2_zk_commitments`.
   It never sees `s`, the wallet is not stored next to the commitment
   (the pass id is stored only as a hash, to enforce one live
   commitment per pass without linking it publicly).
5. The commitment is public in the sense that anyone can query
   `GET /api/zk/commitment/<hash>` → `{registered: true|false}`.
   A commitment alone reveals nothing about who it belongs to.

### 2.2 Proving (browser)

1. User picks an audience (e.g. a Discord server id or a platform
   domain — the audience string is hashed to a field element).
2. Browser loads `public/zk/spiral-human.wasm` + `.zkey` and runs
   `snarkjs.groth16.fullProve({secret: s, band, thresholdBand,
   audience}, wasm, zkey)`.
3. Output: Groth16 proof (3 curve points) + public signals
   `[commitment, nullifier, thresholdBand, audience]`.
   Proving time target: < 10 s on a mid-range phone (measured in
   tests; see §7).

### 2.3 Verification (anyone, offline or via API)

- **Offline:** fetch `/.well-known/zk-vkey.json`, run
  `snarkjs.groth16.verify(vkey, publicSignals, proof)`. No API call,
  no tracking of where the proof is used.
- **Via API:** `POST /api/zk/verify` with `{proof, publicSignals}`.
  The server: verifies the Groth16 proof, checks the commitment is
  registered and unexpired, checks the nullifier was never used for
  this audience, then records the nullifier
  (`v2_zk_nullifiers`, hashed) and returns
  `{verifiedHuman: true, thresholdBand, audience}`.
  A second presentation of the same proof (same nullifier) is
  rejected — that is the anti-replay / one-per-community property.
  Implementation note (2026-12-17): the server does NOT use
  `snarkjs.groth16.verify` — it builds the bn128 curve
  multi-threaded, spawning `web-worker` Workers that never start
  inside a Vercel serverless function (`/api/zk/verify` timed out
  at 300s in production, 4 times). `lib/zk.ts` implements the same
  Groth16 check directly on ffjavascript with a single-threaded
  curve (no workers): cold verify ~120–170ms, warm ~20ms, measured
  locally (scripts/bench-zk.ts, 2026-12-18). Offline verification
  with snarkjs is unaffected.
- The Discord bot (phase 2) will accept a ZK proof as an alternative
  to the signed-credential path: same role grant, no wallet revealed
  to the community.

## 3. Circuit

File: `circuits/spiral-human.circom` (Circom 2.2.2, bn128).

- Private inputs: `secret`, `band`.
- Public inputs: `thresholdBand`, `audience`.
- Outputs (public): `commitment`, `nullifier`.
- Constraints: `band ∈ {0,1,2}` and `thresholdBand ∈ {0,1,2}` via
  quadratic range checks; `band - thresholdBand` fits in 2 bits,
  which together with the ranges forces `band >= thresholdBand`
  (a negative difference wraps to p-1/p-2 in the field and fails the
  bit check); `commitment = Poseidon(secret, band)`,
  `nullifier = Poseidon(secret, audience)` (Poseidon(2), circomlib).
- R1CS size: see `scripts/test-zk.ts` output (constraints count
  printed at setup/test time).

## 4. Keys and artifacts

| Artifact | Location | Public? |
|---|---|---|
| Circuit | `circuits/spiral-human.circom` | yes |
| R1CS / witness wasm | `circuits/build/`, `public/zk/spiral-human.wasm` | yes |
| Proving key | `public/zk/spiral-human.zkey` | yes (by design) |
| Verification key | `lib/zk-vkey.json`, `/.well-known/zk-vkey.json` | yes |
| Setup script | `scripts/zk-setup.ts` | yes |

Reproducibility: `CIRCOM_BIN=<path> bun scripts/zk-setup.ts`
recompiles and re-runs the setup. The verification key in the repo
must match the proving key served in `public/zk/` — the test script
checks this by proving with the shipped zkey and verifying with the
shipped vkey. **After any re-setup, bump `ZK_ARTIFACT_VERSION` in
`lib/zk-prove.ts`**: the artifacts are served with immutable caching
(`next.config.ts`, service worker), and the `?v=N` query is what
busts every cache — without the bump, browsers keep proving with
the old ceremony and verification against the new vkey fails.

## 5. Trusted setup — the honest caveat

Groth16 needs a per-circuit trusted setup. What was done:

- Powers of Tau power 12, generated locally with snarkjs
  (`powersoftau new` → contribute → `prepare phase2`), then a
  phase-2 setup + one contribution for this circuit.
- The Hermez public Powers of Tau files were unreachable at setup
  time (S3 + Google mirror both returned AccessDenied), so no public
  ceremony file could be reused.
- This is a **single-operator local ceremony**: snarkjs discards the
  toxic waste (the randomness) after each contribution, but there is
  a single point of trust — if the operator kept it, they could forge
  proofs. The setup is therefore labelled honestly on /trust and
  /docs as a local ceremony, and the verification key is published
  so anyone can see which setup a proof was verified against.

Production-grade path (before calling this "ceremony-backed"):

1. Multi-party ceremony: N independent contributors run
   `snarkjs powersoftau contribute` + `zkey contribute` in sequence;
   security holds if any ONE contributor discards their randomness.
2. Or migrate the circuit to PLONK (universal setup, one trusted
   setup for all circuits) — snarkjs supports `plonk setup` with the
   same Powers of Tau file; the circuit needs no change except the
   proving system, and the verifier changes to `plonk.verify`.

## 6. Migration from the signed credential (selective disclosure)

The Ed25519 signed credential (`lib/credential.ts`, 30-day JWT,
pairwise pseudonym per audience) keeps working unchanged:

- Existing integrations (API verify, Discord bot) are untouched.
- The dashboard offers both: "Share credential" (signed JWT, instant,
  verifier needs only the JWKS) and "Create ZK proof" (commitment
  registration + browser proving, verifier learns strictly less —
  not even the score band beyond the threshold, and no pseudonym
  stable across audiences beyond the nullifier, which is
  audience-scoped by construction).
- A credential and a ZK commitment can coexist for the same pass;
  they are independent attestations of the same score.
- No user action is required: nobody is forced to migrate, and the
  signed credential is not deprecated in this release.

## 7. Threat model (ZK-specific)

- **Forged proof:** prevented by Groth16 soundness, assuming the
  setup randomness was discarded (§5) and the bn128 curve holds.
- **Commitment farming:** registering a commitment requires a
  verified wallet + score, same cost as today; farming many wallets
  still costs history + gas. Unchanged from the score threat model.
- **Nullifier reuse / double-claim:** the nullifier is recorded on
  first successful verification per audience; replays are rejected.
  Nullifiers are stored hashed (SHA-256) so the table itself does
  not reveal the nullifier value to a DB reader.
- **Linking across audiences:** nullifier = Poseidon(s, audience)
  differs per audience; commitments are per-secret. Two audiences
  cannot link the same user from proofs alone (they would need to
  collude with the server's registration records, which store only a
  hashed pass id).
- **Secret theft:** if `s` leaks, anyone can prove with that
  commitment until it expires (30 days). Mitigation: short expiry,
  one live commitment per pass, user can rotate (register a new
  commitment, old one revoked on registration of the new one).
- **Front-running a commitment:** commitments are registered only
  for the signed-in pass; an attacker cannot register someone
  else's commitment without their session.
- **Verifier collusion with issuer:** the server knows which pass
  registered which commitment (hashed pass id). A verifier that
  colludes with the server could link a proof to a pass. This is
  inherent to an issuer-registered design and is stated on /trust.
  Removing it needs a Merkle-tree membership proof (phase 3).

## 8. Phases

- **Phase 1 (this release):** circuit + setup + commitment registry
  + verify API + offline verification + dashboard "Create ZK proof"
  + docs/trust honesty. Discord bot keeps the credential path.
- **Phase 2:** Discord bot accepts ZK proofs (`/verify` offers the
  proof flow; the bot checks nullifier + registry instead of the
  signed credential).
- **Phase 3:** Merkle-tree membership — commitments go into a public
  Merkle tree, the circuit proves membership by root instead of the
  server checking a registry, removing the issuer-linking caveat in
  §7. Then: multi-party ceremony or PLONK migration (§5).
- **Phase 4 (research):** on-chain activity inside the circuit
  (eth_getProof Merkle proofs per network) — trustless score. Not
  scheduled; the server remains the score oracle until then.
