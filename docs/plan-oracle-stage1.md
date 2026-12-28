# Oracle decentralization — Stage 1 diff/plan (NOT implemented)

Audit 2026-12-28 §8. This is a plan/diff only: no code was changed.
Stage 1 touches signing code paths, so it needs Dev's express
approval before implementation (brief 2026-12-28). Stages 2 and 3
are plan only as well.

## Stage 0 — today (verified in code)

- The score is computed **only on the server**, in `lib/score.ts`:
  `humanityScore()` reads nonce + native balance on 6 EVM networks
  via public RPCs (4 s timeout, `clientFor()`), applies
  `cap * (1 - exp(-txCount/scale))` per network, adds breadth bonus
  (0/5/9/12/14) and balance bonus (2/network, cap 6), clamps 0–100.
  Bar: `VERIFIED_THRESHOLD = 0.5`, wallet age ≥ 90 days
  (`lib/score.ts:57-63`).
- The formula is **pure and deterministic** from the raw signals
  (`scoreFromSignals()` / `scoreFromAdapterSignals()`), which is
  what makes the stages below viable without rewriting the engine.
  The weights are already public in `SECURITY.md:138-172`
  (caps/scales table).
- `GET /api/verify/<wallet>` returns only `{score 0–100,
  isVerified, verifiedHuman}` — **no breakdown per network, no
  inputs, no signature**. The consumer must trust that the server
  read the RPCs and applied the formula. Cache: 60 s per wallet.
- Precedent that already exists: the Ed25519 credential signs
  `{passId, scoreBand, expiry}` (`lib/credential.ts:13-38`,
  TTL 30 d) — the project already signs attestations of a **band**,
  not of an exact score. Stage 1 extends that pattern.

## Stage 1 — signed snapshots + versioned methodology log

Low cost, no UX change. What changes:

1. **`GET /api/verify/<wallet>` returns a `scoreProof` object**
   alongside the score, signed with the same Ed25519 key as
   `lib/credential.ts`:
   ```json
   {
     "address": "0x…",
     "score": 72,
     "breakdown": [{ "network": "ethereum", "txCount": 41, "hasBalance": true, "points": 38 }],
     "checkedNetworks": ["ethereum", "polygon", "base", "arbitrum", "optimism"],
     "engineVersion": "trust-engine-v2.1",
     "methodologyVersion": "score-methodology-v1",
     "issuedAt": "2026-12-28T00:00:00Z",
     "expiresAt": "2026-12-28T00:05:00Z",
     "signature": "<base64url Ed25519>"
   }
   ```
   The signature covers the canonical JSON of the fields above.
   Verification is offline against the public JWKS already served
   at `/.well-known/jwks.json`.
2. **Public methodology endpoint** `GET /api/score/methodology`
   (or page `/docs/score`): the current methodology version
   (caps/scales/bonuses, thresholds) with its hash. The
   methodology becomes a versioned document
   (`score-methodology-v1`), not a table buried in `SECURITY.md`.
3. **Public append-only methodology log**
   `GET /api/score/methodology/log`: every weight change with date
   and version. The `engineVersion` field already exists in the
   shadow (`lib/trust-shadow.ts`, `engineVersion`) and is reused.

Files to touch (diff, not yet written):

- `lib/score.ts` — include the per-network breakdown + version in
  the return value of the scoring path.
- `app/api/verify/[id]/route.ts` — attach `scoreProof`.
- `lib/credential.ts` — reuse the Ed25519 signing; add a
  sign/verify pair for score snapshots (new function, same key).
- New `app/api/score/methodology/route.ts` (+ log route or a
  versioned `SECURITY.md` section as the log's source).
- `SECURITY.md` — methodology is versioned from here on.

What the user sees: nothing changes in the flow — the seal and
the Pass stay identical; integrators gain an optional field they
can verify offline.

Fallback if signing fails: the route returns the score **without**
`scoreProof` (or a 503 for that field only) — the verify never
breaks because of the proof; the current behaviour is the
fallback.

Honest gain: the integrator can verify *that the server asserts*
this breakdown under this methodology — it detects errors and
version drift. It does **not** prove the RPC readings are true.
The server still chooses the RPCs, reads the data, and signs its
own assertion (self-attestation). **Still centralized.**

## Stage 2 — reproducible recomputation (plan only, medium cost)

- `scoreProof` gains the auditable inputs: per network `txCount`
  + `hasBalance` + **block height** of the read and the RPC used.
- A public verifier (page `/verify/proof` or
  `scripts/verify-score.ts`) re-runs `scoreFromSignals()` — a pure
  function, already exported — from address + block height +
  versioned methodology, and compares.
- Ideally the inputs come from archivable sources: publish the
  `eth_getTransactionCount` / `eth_getBalance` per block, or anchor
  the snapshot hash periodically.
- Files: `lib/score.ts` (capture `blockNumber` per network in
  `fetchSignal()`), `lib/chain-adapter.ts` (`RawSignal` gains
  `blockNumber`/`rpcUrl`), `app/api/verify/[id]/route.ts`, new
  verifier page/script.
- Fallback: recomputation is a read, not a decision — a divergent
  re-verification is flagged, never blocks the live verify.
- Honest gain: any third party can reproduce the score from the
  declared inputs. **Still centralized:** the server chooses which
  inputs to declare; a malicious server can declare false inputs.
  Real mitigation is Stage 3 — without it, this is auditability,
  not decentralization.

## Stage 3 — verifiable computation (plan only, high cost — needs express approval)

Options in increasing order of real decentralization (not
equivalent; the choice is Dev's):

1. **Oracle quorum / multi-oracle.** 2–3 independent operators run
   the same `scoreFromSignals()` over the same inputs and sign;
   the seal requires k-of-n signatures. New `lib/oracle-quorum.ts`,
   aggregation in `app/api/verify/[id]/route.ts`, operator infra.
   Fallback: below quorum, the main operator's score stands with
   an `unverified-quorum` flag — never deny a human over a quorum
   failure. Still centralized in the choice of operators, but
   removes the single point of failure/lying.
2. **TEE (e.g. enclave) with remote attestation.** The scorer runs
   in an enclave; attestation proves *which code* ran. New scorer
   service; `lib/score.ts` becomes a client. Fallback: failed or
   expired attestation → back to Stage 2. Honest limit: trust in
   the hardware vendor and the enclave operator.
3. **ZK of the on-chain read.** Prove in ZK that `txCount` /
   `balance` match chain state at a block. **This cannot be
   hand-waved:** it needs authenticated chain data (state Merkle
   proofs / light client / TLSNotary over RPC) as circuit input;
   the current circuit (`lib/zk-prove.ts` `proveHuman()`, Groth16
   in the browser, proves a band, not a score) does not do this
   and cannot be extended by analogy. It would need a new circuit
   + state prover + audit. Any proposal here must arrive as a
   diff/plan for express approval.

What stays centralized even in Stage 3: the **methodology** (who
sets caps/weights and the 50/90-day bar), the **human check**
(Turnstile, 30 days) and **seal issuance**. Decentralizing those
three would need on-chain governance — outside this roadmap.
