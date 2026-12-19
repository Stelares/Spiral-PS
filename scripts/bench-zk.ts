#!/usr/bin/env bun
/**
 * ZK performance bench (Stage 5) — measurements only, no assertions
 * on absolute times (this VM is noisy; proving swung 604–2711 ms
 * across runs on 2026-12-18). Run before/after a ZK change and
 * compare the same machine: prove, verify cold (first call, curve
 * build + vkey parse), verify warm (steady state), Poseidon.
 *
 * Baseline 2026-12-18 (before Stage 5 caching):
 *   prove ~604 ms, verify cold ~160 ms, verify warm ~20 ms,
 *   Poseidon commitment ~0.15 ms.
 * After Stage 5 (vkey/prepared-points cached, proof points parsed
 * once): prove ~699 ms, verify cold ~121 ms, verify warm ~19 ms,
 * Poseidon ~0.2 ms. Re-run 2026-12-18 ~18:15 UTC: prove 580 ms,
 * verify cold 166 ms, verify warm 19–21 ms, Poseidon 0.2 ms.
 * The pairing + multi-exp dominate warm verify, so the parse cache
 * is a small absolute win; the large wins are artifact caching
 * (2.2 MB not re-downloaded) and preload.
 *
 * Run: bun scripts/bench-zk.ts
 */
import { groth16 } from "snarkjs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { audienceToField, computeCommitment, computeNullifier, randomZkSecret, verifyZkProof } from "../lib/zk";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasm = join(root, "public", "zk", "spiral-human.wasm");
const zkey = join(root, "public", "zk", "spiral-human.zkey");
const secret = randomZkSecret();
const audienceField = audienceToField("bench");
const commitment = await computeCommitment(secret, 2);
const nullifier = await computeNullifier(secret, "bench");
let t0 = Date.now();
const { proof, publicSignals } = await groth16.fullProve({ secret, band: 2, thresholdBand: 1, audience: audienceField }, wasm, zkey);
console.log("prove ms:", Date.now() - t0);
t0 = Date.now(); console.log("verify cold:", await verifyZkProof(proof, publicSignals), Date.now() - t0, "ms");
const times: number[] = [];
for (let i = 0; i < 5; i++) { t0 = Date.now(); await verifyZkProof(proof, publicSignals); times.push(Date.now() - t0); }
console.log("verify warm ms:", times.join(","));
t0 = Date.now();
for (let i = 0; i < 20; i++) await computeCommitment(secret, 2);
console.log("poseidon commitment avg ms:", (Date.now() - t0) / 20);
console.log("signals match:", publicSignals[0] === commitment, publicSignals[1] === nullifier);
// snarkjs keeps worker threads alive after fullProve, so bun
// would sit here forever without an explicit exit.
process.exit(0);
