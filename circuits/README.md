# Spiral ID — Circuits and ZK artifacts

This directory holds the zero-knowledge circuit and everything needed
to rebuild and verify the proving setup from scratch. The design
record is `../ZK-DESIGN.md`; the ceremony guide is
`../scripts/zk-ceremony-mpc.md`, the step-by-step runbook is
`../docs/mpc-ceremony-runbook.md`, and the decision record is
`../docs/decision-mpc-vs-plonk.md` — procedure and decision only:
no multi-party ceremony has been run yet (see `../ZK-DESIGN.md`
§5.2). This file is the reproducible-build manual: pinned versions,
exact commands, expected artifacts, and how anyone checks that the
shipped verification key matches the shipped proving key.

## 1. What lives here

| Path | What it is | Public? |
|---|---|---|
| `spiral-human.circom` | The circuit (Circom 2.2.2, bn128). Source of truth. | Yes |
| `build/spiral-human.r1cs` | Compiled constraint system (139,192 bytes). | Yes |
| `build/spiral-human.sym` | Symbol table for the R1CS (62,313 bytes). | Yes |
| `build/spiral-human_js/` | Witness generator (`spiral-human.wasm`, `generate_witness.js`, `witness_calculator.js`). | Yes |
| `build/pot12_0000.ptau` | Powers of Tau, phase 1, fresh (1,573,072 bytes). | Yes |
| `build/pot12_0001.ptau` | Powers of Tau after the single local contribution (1,574,595 bytes). | Yes |
| `build/pot12_final.ptau` | Powers of Tau prepared for phase 2 (4,720,051 bytes). | Yes |
| `build/spiral-human_0000.zkey` | Phase-2 proving key before contribution (509,800 bytes). | Yes |
| `build/spiral-human_0001.zkey` | Final proving key after the single local contribution (510,211 bytes). | Yes |
| `../public/zk/spiral-human.wasm` | Witness wasm served to browsers (1,752,208 bytes). Copy of the build output. | Yes |
| `../public/zk/spiral-human.zkey` | Proving key served to browsers (510,211 bytes). Copy of `build/spiral-human_0001.zkey`. | Yes |
| `../public/zk/chunks/` | The wasm + zkey split into 64 KB chunks with `manifest.json` (SHA-256 per chunk and per file). Deploy-path workaround: see §4. | Yes |
| `../lib/zk-vkey.json` | Groth16 verification key (protocol `groth16`, curve `bn128`, 4 public signals). Served at `/.well-known/zk-vkey.json`. | Yes |
| `archive/ceremony-v1/` | Rollback snapshot of the shipped single-operator setup (wasm, zkey, vkey, ptau files, R1CS, circuit) + `README.md` with the SHA-256 of every file. `bun scripts/zk-check-artifacts.ts` verifies the live artifacts still match this manifest. Never delete. | Yes |

Nothing in this directory is secret. The proving key is public by
design (Groth16 needs it to prove); the verification key is public
so anyone can verify proofs offline. What must stay secret — and was
discarded by snarkjs after each contribution — is the setup
randomness ("toxic waste"). See `ZK-DESIGN.md` §5 for the honest
caveat: the current setup is a **single-operator local ceremony**.
A multi-party ceremony has a runbook (`../docs/mpc-ceremony-runbook.md`)
and a decision record (`../docs/decision-mpc-vs-plonk.md`), but no
ceremony has been held yet — that needs Dev's decision on
contributors, coordinator, and date first.

## 2. Pinned versions

| Tool | Pinned version | Where it is pinned |
|---|---|---|
| Circom compiler | **2.2.2** | External binary; pass its path as `CIRCOM_BIN`. Not installed in this repo or on PATH by default. |
| snarkjs | **0.8.0** | `package.json` (`"snarkjs": "^0.8.0"`); installed `node_modules/snarkjs`. |
| circomlib (circuit templates: Poseidon, bitify) | **2.0.5** | `package.json` devDependencies (`"circomlib": "^2.0.5"`); the circuit includes come from `node_modules/circomlib/circuits`. |
| circomlibjs (browser/node Poseidon) | **0.1.7** | `package.json` (`"circomlibjs": "^0.1.7"`); used by `lib/zk.ts` and `lib/zk-prove.ts` — must compute the same Poseidon as the circuit. |
| ffjavascript (server-side Groth16 verify) | **0.2.63** | `package.json` transitive dependency of snarkjs/circomlibjs; used directly by `lib/zk.ts`. |
| Curve | bn128 | Fixed by the circuit and the setup commands below. |
| Powers of Tau power | **12** | Fixed in `scripts/zk-setup.ts` (`powersoftau new bn128 12`). |

Do not upgrade any of these without re-running the full setup and
the full test suite: a different Circom or circomlib version can
change the R1CS, which changes the zkey and the vkey, which is a new
ceremony (see `ZK-DESIGN.md` §5.3 for the version-bump procedure).

## 3. Rebuilding from scratch

Prerequisites: Bun, Node 22.x, and a Circom 2.2.2 binary.

```sh
# From the repo root:
CIRCOM_BIN=/path/to/circom bun scripts/zk-setup.ts
```

What the script does, in order (see the script header for the full
commentary):

1. Compiles `circuits/spiral-human.circom` → `circuits/build/`
   (R1CS, wasm, sym) with `-l node_modules/circomlib/circuits`.
2. Creates a fresh Powers of Tau (power 12), applies one local
   contribution (`--name=spiral-id-setup-1`,
   `-e=spiral-id-local-ceremony`), and prepares phase 2.
   Skipped if `build/pot12_final.ptau` already exists.
3. Runs the phase-2 Groth16 setup for this circuit, applies one
   local contribution (`--name=spiral-id-setup-2`,
   `-e=spiral-id-local-ceremony`), and exports the verification key
   to `lib/zk-vkey.json`.
4. Copies the wasm and final zkey into `public/zk/`.

After any re-setup you **must** bump `ZK_ARTIFACT_VERSION` in
`lib/zk-prove.ts`: the artifacts are served with immutable caching
(`next.config.ts`, service worker), and the `?v=N` query is what
busts every cache. Without the bump, browsers keep proving with the
old ceremony and verification against the new vkey fails. See
`ZK-DESIGN.md` §5.3 for the full checklist, including rollback.

**Do not run this script casually.** Re-running it regenerates the
trusted setup — new toxic waste, new keys, new artifacts — and
invalidates every proof made against the old ceremony. A re-setup is
a ceremony event, not a build step. The multi-party replacement is
documented in `../docs/mpc-ceremony-runbook.md` (procedure) and
`../scripts/zk-ceremony-mpc.md` (guide).

## 4. How the artifacts reach production

The wasm (1.75 MB) and zkey (510 KB) cannot be uploaded through the
Vercel deploy path used here (128 KB per CLI argument), so they are
stored as 64 KB chunks in `public/zk/chunks/` with a SHA-256
manifest (`public/zk/chunks/manifest.json`: one hash per chunk, one
hash + size per assembled file). `scripts/assemble-zk.ts` runs as
the `prebuild` step (`package.json`): it reassembles both files and
fails the build loudly on any hash or size mismatch instead of
shipping a corrupt artifact. It skips work when the assembled files
already match.

Serving and caching:

- `public/zk/*` is served with `Cache-Control: public,
  max-age=31536000, immutable` (`next.config.ts`) — safe only
  because the browser URLs carry `?v=<ZK_ARTIFACT_VERSION>`
  (`lib/zk-prove.ts`).
- `lib/zk-vkey.json` is served at `/.well-known/zk-vkey.json`
  (`app/.well-known/zk-vkey.json/route.ts`) with `max-age=3600,
  stale-while-revalidate=86400` and open CORS, so anyone can fetch
  it and verify a proof offline with no API call.

## 5. Verifying the shipped setup (anyone can do this)

### 5.1 The verification key matches the proving key

```sh
bun scripts/test-zk.ts
```

The test proves with the shipped `public/zk/spiral-human.zkey` and
verifies the result with the shipped `lib/zk-vkey.json`, twice
(snarkjs `groth16.verify` and the server-side `lib/zk.ts`
verifier), plus a tampered-proof rejection, the two
band-vs-threshold constraint failures, and the Area 4 hardening
checks (wrong signal counts, malformed proofs, bad signals, invalid
inputs, coded prover errors). If the vkey did not belong to the
zkey, the valid-proof checks would fail. 43 checks, all must
pass.

A lighter, read-only check that also covers the chunk manifest and
the pinned dependency versions:

```sh
bun scripts/zk-check-artifacts.ts
```

It never writes, never regenerates anything, and never performs a
setup: it only reads files, hashes them, and exports the vkey from
the shipped zkey to compare it (canonical parsed JSON, never byte
SHA — see `docs/mpc-ceremony-runbook.md` §3.4) with
`lib/zk-vkey.json`. It also verifies the live artifacts against the
ceremony-v1 snapshot manifest (`archive/ceremony-v1/README.md`) —
i.e. that nothing in `circuits/build`, `public/zk` or
`lib/zk-vkey.json` drifted from the setup that shipped.

### 5.2 Offline proof verification

```sh
# Fetch the published verification key and verify a proof with snarkjs.
# proof.json + public.json are the prover's outputs (see ZK-DESIGN.md §2.2).
curl -s https://www.spiralid.com/.well-known/zk-vkey.json -o vkey.json
npx snarkjs groth16 verify vkey.json public.json proof.json
```

No API call, no account, no tracking of where the proof is used.

### 5.3 Rebuilding and comparing

Rebuild from the pinned versions (§3) and compare the resulting
`circuits/build/spiral-human.r1cs` with the shipped one (byte or
hash comparison). An identical R1CS means the same circuit compiled
with the same toolchain — i.e. the shipped circuit is exactly what
the published source produces.

Note the limit, stated plainly: a rebuild does **not** reproduce
the shipped vkey. Every setup run injects fresh randomness, so a
rebuilt zkey/vkey pair is a *different valid setup* for the same
circuit, not the same one. The shipped vkey can only be checked
against the ceremony that produced it — which is why the
multi-party ceremony transcript (`docs/mpc-ceremony-runbook.md` §5;
guide: `scripts/zk-ceremony-mpc.md` §4) records every
contribution's input/output hashes and `verify` outputs. For the
current single-operator setup there is no transcript beyond the
commands and file inventory in `ZK-DESIGN.md` §5.1, plus the
ceremony-v1 snapshot manifest (`archive/ceremony-v1/README.md`);
what anyone *can* verify today is that the shipped vkey belongs to
the shipped zkey (§5.1 above) and that the shipped R1CS matches a
rebuild from source.

## 6. Roles of the verifier code

- `lib/zk.ts` — server-side Groth16 verification. Implements the
  pairing check directly on ffjavascript with a single-threaded
  curve (snarkjs `groth16.verify` spawns `web-worker` Workers and
  hangs inside a Vercel serverless function — observed 4× at 300 s
  in production). Also: Poseidon commitment/nullifier math,
  `zkVerificationKey()` (reads `lib/zk-vkey.json`), and the
  nullifier/pass hashing helpers. Same math, same vkey as the
  offline path; only the curve plumbing differs.
- `lib/zk-vkey.json` — the verification key itself. Single source
  of truth for both the server verifier and the public
  `/.well-known/zk-vkey.json` endpoint.
- `lib/zk-prove.ts` — browser-side proving: artifact URLs with the
  `?v=` cache-buster, preload, secret generation, Poseidon
  commitment/nullifier, and `proveHuman()` via
  `snarkjs.groth16.fullProve` with the shipped wasm + zkey.

The Discord bot is a separate consumer, not part of the proving
stack: see `../scripts/zk-ceremony-mpc.md` §7 and `ZK-DESIGN.md`
§2.3 for the entry points and the third-party reproduction
checklist.
