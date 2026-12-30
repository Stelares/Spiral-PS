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
  server checks the Verified Human state and the current score band
  both when the commitment is registered and when the proof is
  verified, see lib/zk-registry.ts and lib/verification.ts);
- `nullifier = Poseidon(s, audience)` for the audience (community /
  platform) the proof is presented to. The audience may be the
  scoped `app.action` form (Area 2, `lib/zk-audience.ts`): the same
  secret proves separately per app and per action, so a proof
  recorded for one app+action cannot be replayed for another — with
  no circuit change, because scoping is a naming discipline on the
  audience string and the composed string is stored verbatim in
  `v2_zk_nullifiers.audience`.

The circuit does not check that `band` is true: the secret never
leaves the browser, so nobody else can see which band is inside. The
server decides that from the pass itself at verification (§2.3).

The verifier learns, through the API: the commitment is registered for
this audience, the owner's current band meets the threshold, and
neither this nullifier nor this person was used for this audience. The
verifier learns NOTHING about `s`, the exact band, the wallet, the
handle, the pass id or the exact score.

What it does NOT prove (honest limits, also on /trust and /docs):

- **The server is still the score oracle.** It confirms the seal and
  the score band (after wallet signature + on-chain score check + the
  identity holding the Verified Human state — score 50+, fresh human
  check, wallet active 90+ days, or the grandfathered legacy seal).
  An offline check of the proof alone confirms neither. ZK hides *which* wallet/score — it
  does not remove trust in the issuer.
- **It does not prove uniqueness of the human.** Each pass, and each
  Spiral ID identity, gets one verified proof per audience, whatever
  secret it uses. A person who keeps separate accounts still counts
  once per account. That is the same limit the score itself has, and
  it is stated plainly.
- **It is not bound to the presenter.** Someone can hand their proof
  to somebody else, who then uses up that person's one verification.
- **Groth16 trusted setup caveat.** See §5.

## 2. Protocol flow

### 2.1 Issuance (commitment registration)

1. User signs in on spiralid.com / app.spiralid.com (wallet signature,
   server computes score as today).
2. The user names the audience. In the browser, a fresh random 31-byte
   secret `s` is generated for that audience (CSPRNG, never leaves the
   device). Never reuse a secret for another audience: the commitment
   is public, so the same one in two places links them.
3. Browser computes `commitment = Poseidon(s, band)` with circomlibjs
   (same Poseidon as the circuit) and sends ONLY the commitment
   and the audience (`audience`, or `appId` + `actionId`) to
   `POST /api/zk/commitment` with the session cookie.
4. Server checks: session valid, the identity holds the Verified Human
   state, and this person has no verified proof for this audience yet.
   It stores the commitment for 30 days in `v2_zk_commitments` with its
   audience, a keyed hash of (pass, audience) and the pass id encrypted
   (`lib/zk-registry.ts`). It never sees `s`. One live commitment per
   pass and audience: registering again for that audience replaces it.
5. Anyone can query
   `GET /api/zk/commitment/<commitment>?audience=<audience>` →
   `{registered: true|false}`. Without the audience the answer is
   `registered: false, audienceRequired: true`. The lookup does not
   check the seal, the band or single use; only §2.3 does. A commitment
   alone reveals nothing about who it belongs to.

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
  no tracking of where the proof is used. This confirms the math only:
  not the registration, the seal, the band or single use.
- **Via API:** `POST /api/zk/verify` with `{proof, publicSignals}`.
  The server verifies the Groth16 proof, then checks that the
  commitment is unexpired and registered for this audience, that its
  pass still holds the Verified Human state, that the pass's current
  band meets `thresholdBand`, and that neither the nullifier nor the
  person was already verified for this audience. It records the
  verification (`v2_zk_nullifiers`: hashed nullifier plus keyed hashes
  of pass and identity) and returns
  `{verifiedHuman: true, thresholdBand, audience}`.
  Each person gets one verified proof per audience, permanently. For
  something recurring, such as a yearly renewal, use a new action name
  each time.
  A commitment registered before audiences were fixed has none on
  record; it works for any audience until it expires, 30 days at most.
  The `audience` in the request may be a plain audience or the
  scoped `<appId>.<actionId>` form (`lib/zk-audience.ts`); the
  server stores it verbatim and the proof's audience field must
  match it exactly, so a scoped proof cannot be replayed under a
  different app or action.
  Implementation note (2026-12-17): the server does NOT use
  `snarkjs.groth16.verify` — it builds the bn128 curve
  multi-threaded, spawning `web-worker` Workers that never start
  inside a Vercel serverless function (`/api/zk/verify` timed out
  at 300s in production, 4 times). `lib/zk.ts` implements the same
  Groth16 check directly on ffjavascript with a single-threaded
  curve (no workers): cold verify ~120–170ms, warm ~20ms, measured
  locally (scripts/bench-zk.ts, 2026-12-18). Offline verification
  with snarkjs is unaffected.
- The Discord bot will accept a ZK proof as an alternative
  to the signed-credential path (not implemented yet — see §8
  Phase 2): same role grant, no wallet revealed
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
| Powers of Tau files | `circuits/build/pot12_0000.ptau`, `pot12_0001.ptau`, `pot12_final.ptau` | yes |
| Pre-contribution zkey | `circuits/build/spiral-human_0000.zkey` | yes |
| Final zkey | `circuits/build/spiral-human_0001.zkey` (copy: `public/zk/spiral-human.zkey`) | yes |
| Chunked artifacts + manifest | `public/zk/chunks/` (`manifest.json`, SHA-256 per chunk and per file) | yes |
| Setup script | `scripts/zk-setup.ts` | yes |
| Reproducible-build manual | `circuits/README.md` (pinned versions, exact commands, verification) | yes |
| Ceremony guide | `scripts/zk-ceremony-mpc.md` (multi-party procedure, checklist, decision) | yes |
| Ceremony runbook | `docs/mpc-ceremony-runbook.md` (step-by-step procedure: roles, timeline, transcript, shipping, abort/rollback — procedure only, no ceremony run yet) | yes |
| Ceremony decision | `docs/decision-mpc-vs-plonk.md` (recommends Groth16 multi-party ceremony, Option A; open decisions: contributors, coordinator, date) | yes |
| Ceremony-v1 snapshot | `circuits/archive/ceremony-v1/` (rollback copy of the shipped setup + SHA-256 manifest; `scripts/zk-check-artifacts.ts` verifies the live artifacts still match it) | yes |
| Artifact checklist | `scripts/zk-check-artifacts.ts` (read-only: manifest hashes, vkey-vs-zkey match, pins) | yes |

Full inventory with sizes: `circuits/README.md` §1. The wasm + zkey
are stored as 64 KB chunks in `public/zk/chunks/` because the deploy
path cannot upload files over 128 KB per CLI argument;
`scripts/assemble-zk.ts` (the `prebuild` step) reassembles them and
fails the build on any hash or size mismatch.

Reproducibility: `CIRCOM_BIN=<path> bun scripts/zk-setup.ts`
recompiles and re-runs the setup. The verification key in the repo
must match the proving key served in `public/zk/` — the test script
checks this by proving with the shipped zkey and verifying with the
shipped vkey (`bun scripts/test-zk.ts`, 43 checks), and
`bun scripts/zk-check-artifacts.ts` checks it directly by exporting
the vkey from the shipped zkey and comparing it with
`lib/zk-vkey.json` (canonical parsed JSON), and by verifying the live
artifacts against the ceremony-v1 snapshot manifest
(`circuits/archive/ceremony-v1/README.md`). **After any re-setup, bump
`ZK_ARTIFACT_VERSION` in `lib/zk-prove.ts`**: the artifacts are
served with immutable caching (`next.config.ts`, service worker),
and the `?v=N` query is what busts every cache — without the bump,
browsers keep proving with the old ceremony and verification
against the new vkey fails. The full bump/rollback procedure is
§5.3 below.

## 5. Trusted setup

### 5.1 Current setup — the record (single-operator, local)

What was actually run (`scripts/zk-setup.ts`, 2026-12-17/18):

- **Circuit:** `circuits/spiral-human.circom`, Circom 2.2.2, bn128.
- **Powers of Tau, power 12**, generated locally with snarkjs:
  `powersoftau new bn128 12` → `pot12_0000.ptau`, one contribution
  (`powersoftau contribute --name=spiral-id-setup-1
  -e=spiral-id-local-ceremony`) → `pot12_0001.ptau`, then
  `powersoftau prepare phase2` → `pot12_final.ptau`.
- **Phase 2:** `groth16 setup` on `spiral-human.r1cs` →
  `spiral-human_0000.zkey`, one contribution (`zkey contribute
  --name=spiral-id-setup-2 -e=spiral-id-local-ceremony`) →
  `spiral-human_0001.zkey`, then `zkey export verificationkey` →
  `lib/zk-vkey.json`.
- **Why local:** the Hermez public Powers of Tau files were
  unreachable at setup time (S3 + Google mirror both returned
  AccessDenied), so no public ceremony file could be reused.

This is a **single-operator local ceremony**: snarkjs discards the
toxic waste (the randomness) after each contribution, but there is
a single point of trust — if the operator kept it, they could forge
proofs. The setup is therefore labelled honestly on /trust and
/docs as a local ceremony, and the verification key is published
so anyone can see which setup a proof was verified against.

### 5.2 Migration to a multi-party ceremony

**Status (2026-12-28): the procedure exists, no ceremony has been
run, and none may run without Dev's decision.** The step-by-step
runbook is `docs/mpc-ceremony-runbook.md` (roles, 3–5 week timeline,
contributor flow, transcript, shipping, abort/rollback); the
decision record is `docs/decision-mpc-vs-plonk.md` (recommends
Option A, Groth16 multi-party ceremony, 3–5 contributors); the
underlying guide is `scripts/zk-ceremony-mpc.md`. What Dev still
has to decide: Option A vs PLONK (§5.4), the contributor names
(3–5), the coordinator, and the date window. Until then the shipped
setup stays the single-operator local ceremony of §5.1, labelled
honestly as such on /docs and /transparency — and the ceremony-v1
snapshot in `circuits/archive/ceremony-v1/` is the rollback copy.

The procedure itself: sequential snarkjs `powersoftau contribute` +
`zkey contribute` steps, one contributor at a time on independent
machines, with a contributor checklist (independent machine, pinned
toolchain, own randomness, discard, publish hashes) and
per-contribution verification (`powersoftau verify` / `zkey verify`)
before handing on. Security holds if any ONE contributor discards
their randomness.

Summary of what changes vs §5.1: the phase-1 and phase-2 commands
are the same, but each `contribute` step is performed by a
different independent contributor with their own `--name` and `-e`
entropy string, and every step's input/output hashes and `verify`
outputs go into a published transcript. The coordinator handles
files and verification but contributes no randomness. Nothing in
the circuit, the verifier, or the browser proving flow changes —
only the artifacts and `ZK_ARTIFACT_VERSION`.

### 5.3 After any re-setup: version bump and rollback

1. Bump `ZK_ARTIFACT_VERSION` in `lib/zk-prove.ts` (+1, never
   reuse a number — a reused `?v=N` can serve the wrong ceremony
   from cache).
2. Replace `public/zk/spiral-human.wasm` + `.zkey`, re-split the
   chunks, update `public/zk/chunks/manifest.json` via
   `scripts/assemble-zk.ts`.
3. Replace `lib/zk-vkey.json` and the `circuits/build/` outputs.
4. Run `bun scripts/test-zk.ts` and
   `bun scripts/zk-check-artifacts.ts`; verify in production
   (`/.well-known/zk-vkey.json` equals the new vkey; one browser
   proof verified offline with snarkjs).
5. Update this section, `circuits/README.md` §1, and the /trust +
   /docs wording.

**Rollback / old artifacts:** archive the previous ceremony
(wasm, zkey, vkey, ptau files, transcript) under a versioned
directory, e.g. `circuits/archive/ceremony-v1/` — never delete
them. Rollback = restore the previous artifacts, bump
`ZK_ARTIFACT_VERSION` again, re-run the tests. A rollback is
itself a ceremony change and gets its own transcript entry.
Commitments live 30 days, so a bad ceremony ages out of the live
set within a month — but never purge recorded nullifiers on
rollback; replay protection must survive a ceremony change.
Announce every vkey change publicly before or with the deploy:
a silent vkey swap looks exactly like a compromise.

### 5.4 Open decision: Groth16 multi-party ceremony vs PLONK migration

Dev must settle this before any ceremony is held — the two paths
need different ceremonies, different verifiers, and different
client code. **Do not run a Groth16 ceremony and then migrate to
PLONK** (or vice versa): the ceremony work would be thrown away.

**Option A — Groth16 multi-party ceremony (recommended).** Keep
Groth16; replace the single-operator setup with the ceremony in
§5.2. Circuit unchanged, verifier unchanged (`lib/zk.ts`,
`snarkjs.groth16.verify` offline), browser proving unchanged. It
is the smallest change that removes the actual weakness (one
operator could have kept the randomness), keeps the cheapest
proofs (~200 bytes, ~20 ms warm server verify), and avoids
re-opening the server verifier — which exists in its current
single-threaded ffjavascript form precisely because snarkjs's
verifier hung in Vercel serverless. PLONK's "universal setup"
still needs a trusted setup for its SRS unless a public one is
reused, and the public files were unreachable at setup time.

**Option B — Migrate to PLONK (universal setup).** Same circuit
under PLONK (`snarkjs plonk setup` with the same Powers of Tau
file; circuit unchanged except the proving system; verifier
changes to `plonk.verify`, and the server-side `lib/zk.ts`
verifier must be rewritten — it is Groth16-specific). Buys one
setup for all future circuits (e.g. the Phase 3 Merkle circuit),
at the cost of a new ceremony anyway, a verifier rewrite, a full
re-test of the prove/verify path including Vercel behaviour, and
larger proofs with slower proving/verification.

**Recommendation: Option A now; revisit PLONK only when a second
circuit is actually planned.** Its advantage pays off only with
multiple circuits sharing one setup — today there is one circuit,
and Phase 3 is not scheduled. Full comparison:
`docs/decision-mpc-vs-plonk.md` (decision record) and
`scripts/zk-ceremony-mpc.md` §6.

## 6. Migration from the signed credential (selective disclosure)

The Ed25519 signed credential (`lib/credential.ts`, 30-day JWT,
pairwise pseudonym per audience) keeps working unchanged:

- Existing integrations (API verify, Discord bot) are untouched.
- The dashboard offers "Share credential" (signed JWT, instant,
  verifier needs only the JWKS). Creating a ZK proof there is marked
  as not available yet; the API side works (verifier learns strictly less —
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
  not reveal the nullifier value to a DB reader. The pass and its
  identity are recorded too, as keyed hashes per audience, so a new
  secret does not count as a new person.
- **Score band:** the band inside a commitment is never trusted. The
  threshold is compared with the pass's current score at verification,
  so a proof also stops working when the seal or the band is lost.
- **Linking across audiences:** nullifier = Poseidon(s, audience)
  differs per audience; each commitment belongs to one
  audience and uses its own secret. Two audiences cannot link the same
  user from proofs alone (they would need to collude with the server,
  whose tables hold only keyed hashes and an encrypted pass id). Scoped audiences (`<appId>.<actionId>`,
  `lib/zk-audience.ts`) sharpen this: the nullifier differs per
  app+action too, so a proof recorded for one app+action cannot be
  replayed for another — but scoping is a property of the audience
  string, not of the circuit: a plain audience that happens to read
  `myapp.vote` yields exactly the same nullifier as the scoped form
  of the same string, which is correct, not a collision.
- **Secret theft:** if `s` leaks, anyone can prove with that
  commitment until it expires (30 days). Mitigation: short expiry,
  one live commitment per pass and audience, user can rotate (register
  a new commitment for that audience, the old one is replaced).
- **Front-running a commitment:** commitments are registered only
  for the signed-in pass; an attacker cannot register someone
  else's commitment without their session.
- **Verifier collusion with issuer:** the server knows which pass
  registered which commitment (encrypted pass id). A verifier that
  colludes with the server could link a proof to a pass. This is
  inherent to an issuer-registered design and is stated on /trust.
  Removing it needs a Merkle-tree membership proof (phase 3).

## 8. Phases

- **Phase 1 (this release):** circuit + setup + commitment registry
  + verify API + offline verification (dashboard proving: not available yet)
  + docs/trust honesty. Discord bot keeps the credential path.
- **Phase 2:** Discord bot accepts ZK proofs (`/verify` offers the
  proof flow; the bot checks nullifier + registry instead of the
  signed credential). **Not implemented yet** — the bot still
  verifies via the signed-credential path (`lib/credential.ts`).
  Entry points when it is built: `lib/discord.ts` and
  `app/api/discord/interactions/route.ts`; third-party checklist in
  `scripts/zk-ceremony-mpc.md` §7. Separately, the ceremony and
  reproducible-build documentation for this phase (this release) is
  `ZK-DESIGN.md` §5, `circuits/README.md`,
  `scripts/zk-ceremony-mpc.md`, `docs/mpc-ceremony-runbook.md`,
  `docs/decision-mpc-vs-plonk.md`, and
  `scripts/zk-check-artifacts.ts`.
- **Phase 3:** Merkle-tree membership — commitments go into a public
  Merkle tree, the circuit proves membership by root instead of the
  server checking a registry, removing the issuer-linking caveat in
  §7. Then: multi-party ceremony or PLONK migration (§5).
- **Phase 4 (research):** on-chain activity inside the circuit
  (eth_getProof Merkle proofs per network) — trustless score. Not
  scheduled; the server remains the score oracle until then.
