# Spiral ID — Multi-party trusted-setup ceremony guide

Status: **guide only — no ceremony has been run.** This document
describes how the current single-operator local setup
(`scripts/zk-setup.ts`, Powers of Tau power 12, one contribution,
documented in `ZK-DESIGN.md` §5) is replaced by a multi-party
ceremony. It is a procedure, not a script: nothing in this file
executes a setup, and no step here may be run without Dev's explicit
decision to hold the ceremony (see §6 for the open Groth16-MPC vs
PLONK decision that must be settled first).

Canonical record: `ZK-DESIGN.md` §5. Reproducible-build manual:
`circuits/README.md`. Pinned versions (Circom 2.2.2, snarkjs 0.8.0,
circomlib 2.0.5): `circuits/README.md` §2 — the same pins apply to
every step below.

## 1. Why a ceremony at all

Groth16 needs a per-circuit trusted setup. Each contribution injects
fresh randomness ("toxic waste") into the proving/verification keys.
Security holds if **any one** contributor honestly discards their
randomness: forging proofs requires knowing *all* contributions'
secrets. The current setup has exactly one contributor (the local
operator), so it is a single point of trust — real ZK, honestly
labelled, but not ceremony-backed. A multi-party ceremony with N
independent contributors removes that single point.

## 2. Ceremony shape (sequential, snarkjs)

The ceremony is sequential: each contributor takes the previous
contributor's output, adds their own randomness, and passes the new
file on. Two phases, both sequential:

### Phase 1 — Powers of Tau (shared, circuit-independent)

```
# Coordinator (once):
snarkjs powersoftau new bn128 12 pot12_0000.ptau

# Each contributor i (in turn, on their own machine):
snarkjs powersoftau contribute pot12_000i.ptau pot12_000{i+1}.ptau \
  --name="contributor-<handle>-<n>" -e="<public entropy string>"
snarkjs powersoftau verify pot12_000{i+1}.ptau   # before handing on

# Coordinator (once, after the last contributor):
snarkjs powersoftau prepare phase2 pot12_000N.ptau pot12_final.ptau
```

### Phase 2 — circuit-specific (Groth16)

```
# Coordinator (once):
snarkjs groth16 setup circuits/build/spiral-human.r1cs \
  pot12_final.ptau spiral-human_0000.zkey

# Each contributor i (in turn, on their own machine):
snarkjs zkey contribute spiral-human_000{i}.zkey spiral-human_000{i+1}.zkey \
  --name="contributor-<handle>-<n>" -e="<public entropy string>"
snarkjs zkey verify spiral-human.r1cs pot12_final.ptau \
  spiral-human_000{i+1}.zkey   # before handing on

# Coordinator (once, after the last contributor):
snarkjs zkey export verificationkey spiral-human_000N.zkey lib/zk-vkey.json
snarkjs zkey export bellman spiral-human_000N.zkey ...   # optional, archive
```

Notes:

- Power 12 is kept: the circuit needs it, and reusing the same
  power keeps the ceremony comparable with the current setup. Do not
  raise the power without a reason — it grows every file and the
  proving time.
- The Powers of Tau output (`pot12_final.ptau`) is reusable for
  other circuits at the same power; the phase-2 zkey is specific to
  `spiral-human.circom`. If the circuit ever changes, phase 2 (and
  its ceremony) must be redone; phase 1 can be reused.
- Entropy (`-e`): each contributor supplies their own public
  entropy string. It is *additional* entropy on top of snarkjs's
  own randomness, not a replacement for it. Contributors should
  generate it from a local random source (e.g. `openssl rand -hex
  32`) and publish the string with their contribution so the
  transcript is auditable.
- The coordinator is an operator, not a trusted party: the
  coordinator never contributes randomness in either phase (or, if
  they do, they count as one contributor among N and the ceremony
  still needs the others). The coordinator's job is file handling,
  verification, and publishing the transcript.

## 3. Contributor checklist

Every contributor must be able to tick every box. If any box
fails, that contribution is discarded and redone — never patched
over.

**Before contributing**

- [ ] Independent machine: your own hardware, your own OS install,
      no shared VM, no shared account with another contributor.
      (Two contributors on one machine are one contributor.)
- [ ] Pinned toolchain verified: Circom 2.2.2 (`circom --version`),
      snarkjs 0.8.0, circomlib 2.0.5 — see `circuits/README.md` §2.
      A different toolchain version invalidates comparability.
- [ ] Received the previous file over a channel you trust, and
      verified its hash against the hash the previous contributor
      published (see §4). Do not contribute on top of an
      unverified file.
- [ ] Fresh randomness source available (OS CSPRNG; snarkjs reads
      it directly). Do not reuse randomness, seeds, or entropy
      strings from any other ceremony, test, or contributor.

**During the contribution**

- [ ] Ran the `contribute` command yourself, on your own machine,
      in a terminal you control. Nobody else typed the command or
      had access to the machine while it ran.
- [ ] Supplied your own `--name` and `-e` entropy string; recorded
      both in the transcript (§4).
- [ ] Did **not** copy, upload, or back up any intermediate file
      that could contain your randomness. snarkjs discards the
      toxic waste after the contribution; your job is to not
      preserve it anywhere else (no shell history with secrets, no
      screenshots of the terminal, no disk image of the machine
      taken mid-ceremony).

**After contributing**

- [ ] Verified your output with the `verify` command for that phase
      (§4) before handing it on.
- [ ] Published the SHA-256 of your output file plus your name,
      entropy string, timestamp, and the verification output.
- [ ] Destroyed your local copy of the *input* file if it was
      passed to you privately (the coordinator keeps the canonical
      chain; contributors keep only their published hashes, not
      the files).
- [ ] Confirmed in the transcript that the next contributor
      verified *your* output before building on it.

## 4. Verifying each contribution (and the transcript)

Verification is not trust — it is the check that makes trust
unnecessary for everything except the randomness itself.

**Per-contribution checks** (run by the contributor who made it,
then again by the coordinator and by any third party):

```sh
# Phase 1 output:
snarkjs powersoftau verify pot12_000{i+1}.ptau
# Phase 2 output:
snarkjs zkey verify circuits/build/spiral-human.r1cs \
  pot12_final.ptau spiral-human_000{i+1}.zkey
```

Both commands check the internal consistency of the file and that
it descends from the previous contribution. A failure means the
chain is broken at that step: stop, discard that output, and redo
the contribution from the last good file. Never "fix" a bad file
by editing it.

**Transcript** (published with the final artifacts, in the repo
and on `/transparency` or `/docs`):

- Ordered list of contributors (handle + public identity link),
  one row per contribution: input hash, output hash, `--name`,
  `-e` entropy string, timestamp, and the `verify` output.
- The coordinator's `prepare phase2` and `groth16 setup` commands
  with their hashes.
- The final `zkey export verificationkey` output hash and the
  published vkey.
- The full `verify` outputs, not summaries. Anyone must be able
  to re-run every `verify` command against the published files
  and get the same result.

**Third-party reproduction:** rebuild the circuit from source
(`circuits/README.md` §3, without re-running the ceremony), then
run `bun scripts/test-zk.ts` (proves with the shipped zkey,
verifies with the shipped vkey) and
`bun scripts/zk-check-artifacts.ts` (manifest hashes + vkey
exported from the shipped zkey matches `lib/zk-vkey.json`). If
the vkey in the transcript matches the vkey served at
`/.well-known/zk-vkey.json`, the served setup is the ceremony's
setup.

## 5. After the ceremony: shipping, version bump, rollback

Shipping a new ceremony is a deployment event, not a file swap:

1. **Bump `ZK_ARTIFACT_VERSION`** in `lib/zk-prove.ts` (by +1).
   The wasm/zkey URLs carry `?v=N` and are served immutable for a
   year; without the bump, browsers and the service worker keep
   proving with the old ceremony and verification against the new
   vkey fails. This is the single most common way to break ZK
   after a re-setup.
2. Replace `public/zk/spiral-human.wasm` + `.zkey`, re-split the
   chunks (`scripts/split-zk-artifacts.py`), and update
   `public/zk/chunks/manifest.json` via `scripts/assemble-zk.ts`
   (it verifies hashes; a mismatch fails the build).
3. Replace `lib/zk-vkey.json` and `circuits/build/*.zkey` /
   `*.ptau` with the ceremony outputs. Keep the old files (see
   rollback below) — do not overwrite them in place without a copy.
4. Run `bun scripts/test-zk.ts` (43 checks) and
   `bun scripts/zk-check-artifacts.ts` locally, then verify in
   production: fetch `/.well-known/zk-vkey.json` and confirm it
   equals the ceremony vkey; prove once in the browser and verify
   the proof offline with snarkjs.
5. Update `ZK-DESIGN.md` §5 (setup record), `circuits/README.md`
   §1 (artifact table + sizes), and the `/trust` + `/docs` wording:
   the setup stops being "single-operator local ceremony" and
   becomes "multi-party ceremony, N contributors, transcript
   <link>".

**Rollback / old-artifact handling:**

- Keep the previous ceremony's artifacts archived (wasm, zkey,
  vkey, ptau files, transcript) under a versioned directory —
  e.g. `circuits/archive/ceremony-v1/` — never delete them. Old
  proofs cannot be re-verified after a rollback decision without
  the old vkey, and old commitments are bound to the ceremony
  they were registered under only in the sense that proofs made
  with the old zkey verify against the old vkey.
- Rollback = restore the previous wasm/zkey/vkey, **bump
  `ZK_ARTIFACT_VERSION` again** (never reuse a version number —
  a reused `?v=N` can serve the wrong ceremony from cache), and
  re-run the tests. A rollback is itself a ceremony change and
  gets its own transcript entry.
- Expiry bounds the damage: commitments live 30 days
  (`ZK_COMMITMENT_TTL_DAYS` in `lib/zk.ts`), so a bad ceremony
  ages out of the live commitment set within a month — but proofs
  already presented and nullifiers already recorded stay recorded.
  Do not purge nullifiers on rollback; replay protection must
  survive a ceremony change.
- Announce the change: the vkey is a public trust anchor. A
  silent vkey swap looks exactly like a compromise. Publish the
  new vkey, the transcript, and the reason before or with the
  deploy, never after.

## 6. Open decision: Groth16 multi-party ceremony vs PLONK migration

This is the decision Dev must make before any ceremony is held —
the two paths need different ceremonies, different verifiers, and
different client code. **Do not run a Groth16 ceremony and then
migrate to PLONK** (or vice versa): the ceremony work would be
thrown away.

### Option A — Groth16 multi-party ceremony (recommended)

Keep Groth16, replace the single-operator setup with the ceremony
in §2–§5. Circuit unchanged. Verifier unchanged (`lib/zk.ts`,
`snarkjs.groth16.verify` offline). Browser proving unchanged.
The only code change is the artifact swap + version bump.

Why recommended:

- **Smallest change that removes the actual weakness.** The
  honest caveat in `ZK-DESIGN.md` §5 is "one operator could have
  kept the randomness". A multi-party ceremony fixes exactly that,
  with security holding if any one contributor discards theirs.
- **Nothing else moves.** The circuit, the R1CS, the browser
  proving flow, the server verifier (including its
  single-threaded ffjavascript implementation, built to avoid the
  Vercel worker hang), the Discord/credential paths, and the
  nullifier registry all stay as they are. Every one of those
  pieces is tested today; a proving-system migration re-opens all
  of them.
- **Cheapest proofs.** Groth16 proofs are ~200 bytes and verify
  in ~20 ms warm on the server (`scripts/bench-zk.ts`). PLONK
  proofs are larger and slower to verify — a real cost on every
  `/api/zk/verify` call and every Discord verification.
- **The ceremony is the work anyway.** PLONK's "universal setup"
  still needs a trusted setup for its structured reference string
  (SRS) unless a public one is reused — and the public SRS files
  were unreachable at setup time (the same Hermez S3/Google
  mirrors that failed for Powers of Tau). "Universal" does not
  mean "no ceremony"; it means "one ceremony for many circuits".

### Option B — Migrate to PLONK (universal setup)

Rebuild the same circuit under PLONK: `snarkjs plonk setup` with
the same Powers of Tau file, circuit unchanged except the proving
system, verifier changes to `plonk.verify` (and the server-side
`lib/zk.ts` verifier must be rewritten — the current
single-threaded ffjavascript pairing check is Groth16-specific).

What PLONK buys:

- **One setup for all future circuits.** If Spiral ID grows a
  second or third circuit (e.g. Merkle-tree membership in
  `ZK-DESIGN.md` Phase 3, or on-chain activity proofs in Phase 4),
  PLONK reuses the same SRS instead of needing a new per-circuit
  ceremony each time.
- **No per-circuit toxic waste.** The SRS randomness is shared
  across circuits, so the ceremony burden does not repeat per
  circuit.

What it costs:

- A new ceremony anyway (for the SRS, unless a public one can be
  fetched and verified this time — check the mirrors first).
- A verifier rewrite (`lib/zk.ts`), new offline verification
  instructions, new browser proving code, and a full re-test of
  the prove/verify path — including re-confirming the Vercel
  serverless behaviour, since the current verifier exists in its
  present form precisely because snarkjs's verifier hung there.
- Larger proofs, slower proving on phones, slower verification.

### Recommendation

**Do Option A now; revisit PLONK only when a second circuit is
actually planned.** The multi-party ceremony is the production-grade
step the current setup is missing, and it is the smallest step that
gets there. PLONK's advantage is real but it pays off only when
there are multiple circuits to share one setup — today there is
one circuit, and the Phase 3 Merkle circuit is not scheduled.
When Phase 3 is scoped, re-open this decision with its concrete
circuit list in hand.

## 7. Verifier / bot organisation note (for third parties)

The proving stack and the consumers are separate. To reproduce or
audit the system end to end, these are the pieces and their roles:

| Piece | Role |
|---|---|
| `circuits/spiral-human.circom` | The statement being proved. Read it first. |
| `circuits/README.md` | Reproducible build: pins, commands, artifacts. |
| `scripts/zk-setup.ts` | Current (single-operator) setup. Reference only — do not re-run casually. |
| `lib/zk.ts` | Server-side Groth16 verification + Poseidon math + vkey loading. The verifier the API trusts. |
| `lib/zk-vkey.json` | The verification key. Compare with `/.well-known/zk-vkey.json`. |
| `lib/zk-prove.ts` | Browser-side proving + artifact URLs + `ZK_ARTIFACT_VERSION`. |
| `app/api/zk/commitment/route.ts` | Commitment registration, one per pass and audience. |
| `app/api/zk/verify/route.ts` | Proof verification + nullifier recording. |
| `lib/discord.ts` | Discord bot logic: role grants, linking, guild config. Entry point for bot-side verification decisions. |
| `app/api/discord/interactions/route.ts` | Discord HTTP interactions endpoint (Ed25519-signed slash commands). Entry point for any future ZK-proof acceptance in Discord. |

**Checklist for a third party reproducing/verifying the system:**

1. Read the circuit (`circuits/spiral-human.circom`) and the design
   record (`ZK-DESIGN.md` §1–§3): what is proved, what is not.
2. Rebuild from source (`circuits/README.md` §3) and compare the
   vkey with the shipped one (§5.3 there).
3. Run `bun scripts/test-zk.ts` (43 checks) and
   `bun scripts/zk-check-artifacts.ts` (manifest + vkey match).
4. Fetch `/.well-known/zk-vkey.json` from production and compare
   it with `lib/zk-vkey.json` in the repo.
5. Verify a real proof offline with snarkjs (§5.2 in
   `circuits/README.md`) — no API call needed.
6. Read the ceremony transcript (once a ceremony has happened;
   today there is none — the honest caveat is the single-operator
   local setup in `ZK-DESIGN.md` §5).
7. For the Discord path: note that the bot currently verifies via
   the signed-credential path (`lib/credential.ts`), not ZK proofs
   — ZK acceptance in Discord is `ZK-DESIGN.md` §8 Phase 2 and is
   not implemented yet. Do not assume a Discord role grant implies
   a ZK proof was checked.

## 8. What this guide does not do

- It does not run a ceremony. No command here executes anything;
  every command is quoted for a human to run, in turn, on their
  own machine.
- It does not name contributors, set a date, or pick the
  coordinator. Those are Dev's decisions, after the §6 decision.
- It does not change the circuit, the math, the verifier, or any
  live behaviour. If a future ceremony changes the artifacts, the
  code change is the artifact swap + `ZK_ARTIFACT_VERSION` bump
  (§5) and nothing else.
