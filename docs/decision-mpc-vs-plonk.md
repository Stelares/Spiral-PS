# Decision memo: Groth16 multi-party ceremony vs PLONK migration

**Date:** 2026-12-27 · **Status:** decision record — no ceremony has been run.
**Decides:** `ZK-DESIGN.md` §5.4 / `scripts/zk-ceremony-mpc.md` §6 (open since 2026-12-17).
**Sources:** `ZK-DESIGN.md` §5, `circuits/README.md`, `scripts/zk-ceremony-mpc.md`,
`lib/zk-vkey.json`, `lib/zk-prove.ts` (`ZK_ARTIFACT_VERSION = 1`).

## Recommendation: Groth16 multi-party ceremony (Option A), now

Keep Groth16. Replace the single-operator local setup with the multi-party
ceremony in `scripts/zk-ceremony-mpc.md` §2–§5. **Do not run a Groth16
ceremony and then migrate to PLONK (or vice versa)** — the ceremony work
would be thrown away, so this decision must come first.

## Why

- **It removes the actual weakness, nothing else.** Today the setup is one
  local operator: if the operator kept the randomness, they could forge
  proofs (`ZK-DESIGN.md` §5.1). A multi-party ceremony holds if *any one*
  contributor honestly discards their randomness. That is the whole gap.
- **Nothing else moves.** Circuit (`circuits/spiral-human.circom`, Circom
  2.2.2, bn128, Powers of Tau power 12), R1CS, browser proving, and the
  server verifier (`lib/zk.ts` — single-threaded ffjavascript, built that
  way because snarkjs's verifier hung at 300 s in Vercel serverless) all
  stay as they are. The only code change is the artifact swap + version
  bump. Every piece is tested today (`bun scripts/test-zk.ts`, 43 checks).
- **Cheapest proofs.** Groth16 proofs are ~200 bytes, ~20 ms warm server
  verify (`scripts/bench-zk.ts`). PLONK proofs are larger and slower to
  prove (phones) and verify — a real cost on every `/api/zk/verify` call.
- **PLONK does not dodge the ceremony.** Its "universal setup" still needs
  a trusted setup for the SRS unless a public one is reused — and the public
  Hermez files were unreachable at setup time (S3 + Google mirror,
  AccessDenied). "Universal" means one ceremony for many circuits, not
  no ceremony.
- **PLONK's payoff needs a second circuit.** It only pays when multiple
  circuits share one SRS. Today there is one circuit; the Phase 3 Merkle
  membership circuit (`ZK-DESIGN.md` §8) is not scheduled. **Revisit PLONK
  only when a second circuit is actually planned**, with its circuit list
  in hand.

What PLONK would cost instead: a verifier rewrite (`lib/zk.ts` is
Groth16-specific), new browser proving code, new offline verification
instructions, and a full re-test of the prove/verify path including
Vercel serverless behaviour — for no benefit with one circuit.

## What a ceremony needs

- **Contributors (3–5, names TBD by Dev).** Each on their own machine, own
  OS install, pinned toolchain (Circom 2.2.2, snarkjs 0.8.0, circomlib
  2.0.5), own `--name` and `-e` entropy string (e.g. `openssl rand -hex 32`).
  Two contributors on one machine count as one. Suggested mix: Dev + 2–4
  independent people (community operator, integrator, auditor, or a
  trusted third party) — nobody who shares infrastructure with another
  contributor. No contributor may copy, upload, or back up any intermediate
  file that could contain their randomness.
- **Coordinator (TBD by Dev).** Operator, not a trusted party: handles
  files, runs `verify` after every step, publishes the transcript.
  Contributes **no** randomness in either phase (or counts as one
  contributor among N if they do).
- **Date (TBD by Dev).** One scheduling window, not one sitting: the
  ceremony is sequential, one contributor at a time.
- **Transcript, published.** Ordered rows per contribution: contributor
  handle + public identity link, input/output SHA-256, `--name`, `-e`
  entropy string, timestamp, and the full `verify` output (not a summary).
  Published in the repo and linked from `/transparency` or `/docs`, plus
  the final vkey hash. Anyone must be able to re-run every `verify`
  against the published files.
- **Key rotation / lifecycle.** No scheduled rotation: the ceremony is
  re-run only if (a) compromise is suspected, (b) the circuit changes
  (phase 2 must be redone; phase 1 can be reused), or (c) a second circuit
  forces the PLONK question open again. Every ceremony gets a versioned
  archive — e.g. `circuits/archive/ceremony-v1/` (current single-operator
  artifacts), `ceremony-v2/` (MPC) — wasm, zkey, vkey, ptau files,
  transcript. **Never delete old artifacts.**
- **Version bump / rollback.** `ZK_ARTIFACT_VERSION` in `lib/zk-prove.ts`
  goes 1 → 2 (never reuse a number — artifacts are served immutable for a
  year and `?v=N` is the cache-buster). Rollback = restore the previous
  artifacts, bump the version **again**, re-run the tests; a rollback is
  itself a ceremony change and gets its own transcript entry. **Never purge
  recorded nullifiers on rollback** — replay protection must survive a
  ceremony change. Commitments live 30 days (`ZK_COMMITMENT_TTL_DAYS`), so
  a bad ceremony ages out of the live set within a month. **Announce every
  vkey change publicly before or with the deploy** — a silent vkey swap
  looks exactly like a compromise.

## Exact steps + realistic timeline

Total: **3–5 weeks from Dev's decision** (ceremony execution itself is
~2–4 days of wall-clock if contributors respond same-day; the rest is
scheduling, review, and the deploy window).

| # | Step | Owner | Time |
|---|------|-------|------|
| 0 | **Dev decides:** Option A, names 3–5 contributors, names coordinator, sets date window | Dev | Day 0 |
| 1 | Contributors confirm checklist (`scripts/zk-ceremony-mpc.md` §3): independent machine, pinned toolchain verified, fresh randomness source | Each contributor | Week 1 |
| 2 | Coordinator: `snarkjs powersoftau new bn128 12 pot12_0000.ptau`, publishes hash | Coordinator | Week 1–2 |
| 3 | Phase 1, sequential: each contributor runs `powersoftau contribute` + `powersoftau verify` on their own machine, publishes output hash + entropy string before handing on | Contributors | 1–2 days |
| 4 | Coordinator: `powersoftau prepare phase2` → `pot12_final.ptau`; `groth16 setup` on `circuits/build/spiral-human.r1cs` → `spiral-human_0000.zkey` | Coordinator | Same day |
| 5 | Phase 2, sequential: each contributor runs `zkey contribute` + `zkey verify`, publishes hash + entropy string before handing on | Contributors | 1–2 days |
| 6 | Coordinator: `zkey export verificationkey` → `lib/zk-vkey.json`; assembles transcript (§4 of the guide) and publishes it in the repo | Coordinator | Same day |
| 7 | Ship: bump `ZK_ARTIFACT_VERSION` 1 → 2; replace `public/zk/spiral-human.wasm` + `.zkey`, re-split chunks (`scripts/split-zk-artifacts.py`), update `public/zk/chunks/manifest.json` via `scripts/assemble-zk.ts`; replace `lib/zk-vkey.json` + `circuits/build/` outputs; archive ceremony-v1 | Coordinator + ID | 1 day |
| 8 | Verify: `bun scripts/test-zk.ts` (43 checks) + `bun scripts/zk-check-artifacts.ts` locally; deploy; confirm `/.well-known/zk-vkey.json` equals the ceremony vkey; one browser proof verified offline with snarkjs | ID | Deploy day |
| 9 | Announce: update `ZK-DESIGN.md` §5, `circuits/README.md` §1, `/trust` + `/docs` wording — "single-operator local ceremony" becomes "multi-party ceremony, N contributors, transcript <link>"; publish vkey + transcript before or with the deploy | ID + Dev | With deploy |

**Out of scope for this decision:** Discord accepting ZK proofs (Phase 2,
not implemented), Merkle-tree membership (Phase 3), on-chain activity
inside the circuit (Phase 4). None of those change this ceremony.

## Decisions still needed from Dev

1. Option A (this memo) vs Option B (PLONK) — recommended: A.
2. Contributor names (3–5) and coordinator.
3. Date window for the sequential contributions.
