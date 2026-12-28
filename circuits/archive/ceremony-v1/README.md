# Ceremony v1 snapshot — single-operator local ceremony (pre-MPC)

Snapshot of the Groth16 trusted-setup artifacts as they shipped in
production before any multi-party ceremony. Created 2026-12-28 as the
rollback prerequisite for the MPC ceremony (audit 2026-12-28 §7).

- **ZK_ARTIFACT_VERSION:** 1 (`lib/zk-prove.ts`)
- **Setup:** single-operator local ceremony, Circom 2.2.2, snarkjs 0.8.0,
  Powers of Tau power 12, bn128 — see `docs/mpc-ceremony-runbook.md`.
- **Live vkey:** `lib/zk-vkey.json` (this snapshot's copy is byte-identical
  to the repo file at snapshot time; the served
  `/.well-known/zk-vkey.json` is parsed-JSON equal to it, with a different
  byte SHA — formatting only, see the runbook §3.4 note).

## Rollback

If a later ceremony must be undone, restore from here: copy the files
back to `circuits/build/`, `lib/zk-vkey.json` and `public/zk/`, re-split
the chunks (`scripts/split-zk-artifacts.py`), bump `ZK_ARTIFACT_VERSION`
again (never reuse a version), and record the rollback in the transcript
(runbook §10). Never delete this directory; never reuse its version.

## Files

| file | bytes | sha256 |
| ---- | ----: | ------ |
| `chunks-manifest.json` | 4461 | `f4d13ddb7ece4db3a6ff7046e74fe5ebbc8d2f0d9b0fb2050744cc71cc008cb7` |
| `pot12_0000.ptau` | 1573072 | `18dd67751dd0659bcd6f58d961ef478d855f1695325ad9db9cd68e30e411e24a` |
| `pot12_0001.ptau` | 1574595 | `230096744c5cd1c67dc6fe73c64db59eea7740d7e42c75e69b1614475b735f03` |
| `pot12_final.ptau` | 4720051 | `49fb10a93caf63426b6195e69b4b0e3fa715d29784cda795f76d9f081b2065e8` |
| `spiral-human.circom` | 3507 | `4710427d13adb7e07c65fbd2786759ff808d6af90f715f83cbddb5677f5a5029` |
| `spiral-human.r1cs` | 139192 | `e7d6356cab2b078be019d74e21aeadfc285bae9650e47f803502f7144893fc23` |
| `spiral-human.sym` | 62313 | `e62551aae44404ae083aff14e337137d4ea6afb12dfa641e1dd848c1a0db41a7` |
| `spiral-human.wasm` | 1752208 | `6e0295b8986da3a49d731f48f2b8740370d902a52b81ef6b1be7441711b0d187` |
| `spiral-human.zkey` | 510211 | `dafba67267be4076798853bcf3c9477bcdd2b3f4e2ab476cba7c7a813a4f88b4` |
| `spiral-human_0000.zkey` | 509800 | `159bf34c40f5c545f199dae84aecba6e97348991035706e4e7900f7de4495f92` |
| `spiral-human_0001.zkey` | 510211 | `dafba67267be4076798853bcf3c9477bcdd2b3f4e2ab476cba7c7a813a4f88b4` |
| `spiral-human_js/generate_witness.js` | 697 | `c844dfc1608d9b9f9cb564dd2e9b1041cf7a699c0b0b81be4866bc942c1a2011` |
| `spiral-human_js/spiral-human.wasm` | 1752208 | `6e0295b8986da3a49d731f48f2b8740370d902a52b81ef6b1be7441711b0d187` |
| `spiral-human_js/witness_calculator.js` | 10360 | `125b8f85575a7ac8bcaab88b9ad00bb0744b6a93d55545a5849f45819fa56101` |
| `zk-vkey.json` | 3471 | `3c5f380882d0e34b4a1266637730fa8fdfa4a9aeba93a945314d3d2cd8d49d69` |

Notes:

- `spiral-human_0001.zkey` is the shipped proving key;
  `public/zk/spiral-human.zkey` is the same file (same SHA-256).
- `spiral-human_0000.zkey` is the intermediate zkey from the first
  phase-2 contribution (kept for the transcript chain).
- `spiral-human_js/` is the witness generator from the circuit build.
- `chunks-manifest.json` is the split manifest for the shipped
  wasm/zkey (`public/zk/chunks/`); the chunk binaries are regenerable
  from `spiral-human.wasm` + `spiral-human.zkey` via
  `scripts/split-zk-artifacts.py` and are not duplicated here.
