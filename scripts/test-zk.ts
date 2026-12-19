#!/usr/bin/env bun
/**
 * Tests for the Spiral ID zero-knowledge proof (Groth16).
 * Run: bun scripts/test-zk.ts
 *
 * Checks:
 *  1. Verification key loads (groth16/bn128, 4 public signals).
 *  2. JS Poseidon commitment/nullifier match the circuit (a proof made
 *     with JS-computed inputs verifies — if they disagreed, the public
 *     signals would not match the circuit outputs).
 *  3. A valid proof verifies.
 *  4. A tampered proof does NOT verify.
 *  5. Proving band 1 against threshold 2 FAILS (constraint).
 *  6. Proving band 0 against threshold 1 FAILS (constraint).
 *  7. A different audience gives a different nullifier; the same
 *     secret + same audience is deterministic.
 *  8. Proving time is reported (target: < 10 s on this machine).
 */
import { groth16 } from "snarkjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  audienceToField,
  computeCommitment,
  computeNullifier,
  randomZkSecret,
  verifyZkProof,
  zkVerificationKey,
} from "../lib/zk";
import { ZK_ARTIFACT_VERSION, ZK_WASM_URL, ZK_ZKEY_URL } from "../lib/zk-prove";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const wasm = join(root, "public", "zk", "spiral-human.wasm");
const zkey = join(root, "public", "zk", "spiral-human.zkey");

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  if (ok) {
    passed++;
    console.log(`  ok  ${name}${extra}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${extra}`);
  }
}

const vkey = zkVerificationKey() as { protocol: string; curve: string; nPublic: number };
check("vkey is groth16/bn128 with 4 public signals", vkey.protocol === "groth16" && vkey.curve === "bn128" && vkey.nPublic === 4);

// Stage 5: artifact URLs are versioned so the immutable cache
// headers in next.config.ts can never serve a stale ceremony.
check("artifact version is a positive integer", Number.isInteger(ZK_ARTIFACT_VERSION) && ZK_ARTIFACT_VERSION >= 1);
check("wasm url carries the artifact version", ZK_WASM_URL === `/zk/spiral-human.wasm?v=${ZK_ARTIFACT_VERSION}`);
check("zkey url carries the artifact version", ZK_ZKEY_URL === `/zk/spiral-human.zkey?v=${ZK_ARTIFACT_VERSION}`);

const secret = randomZkSecret();
const band = 2;
const audience = "test-community";
const audienceField = audienceToField(audience);
const commitment = await computeCommitment(secret, band);
const nullifier = await computeNullifier(secret, audience);
const nullifier2 = await computeNullifier(secret, "other-community");
check("nullifier differs per audience", nullifier !== nullifier2);
check("nullifier is deterministic per (secret, audience)", (await computeNullifier(secret, audience)) === nullifier);

const t0 = Date.now();
const { proof, publicSignals } = await groth16.fullProve(
  { secret, band, thresholdBand: 1, audience: audienceField },
  wasm,
  zkey,
);
const proveMs = Date.now() - t0;
console.log(`  info proving took ${proveMs} ms`);
check("proving under 10 s", proveMs < 10_000, ` (${proveMs} ms)`);

console.log("  info publicSignals:", JSON.stringify(publicSignals));
check(
  "public signals are [commitment, nullifier, threshold, audience]",
  publicSignals[0] === commitment &&
    publicSignals[1] === nullifier &&
    publicSignals[2] === "1" &&
    publicSignals[3] === audienceField,
);

check("valid proof verifies (snarkjs)", await groth16.verify(vkey, publicSignals, proof));
check("valid proof verifies (lib helper)", await verifyZkProof(proof, publicSignals));
// Stage 5: the second verify runs the cached-vkey path (unstringified
// vkey + curve-parsed points built once); it must give the same answer.
check("valid proof verifies again (warm cache path)", await verifyZkProof(proof, publicSignals));

const tampered = JSON.parse(JSON.stringify(proof)) as { pi_a: string[] };
tampered.pi_a[0] = (BigInt(tampered.pi_a[0]) + 1n).toString();
check("tampered proof does NOT verify", !(await verifyZkProof(tampered, publicSignals)));

const wrongSignals = [commitment, nullifier, "1", audienceToField("other-community")] as const;
check("proof does NOT verify under a different audience", !(await verifyZkProof(proof, [...wrongSignals])));

async function expectProveFails(name: string, input: Record<string, unknown>) {
  try {
    await groth16.fullProve(input, wasm, zkey);
    check(name, false, " (proving unexpectedly succeeded)");
  } catch {
    check(name, true);
  }
}
await expectProveFails("band 1 vs threshold 2 fails to prove", {
  secret,
  band: 1,
  thresholdBand: 2,
  audience: audienceField,
});
await expectProveFails("band 0 vs threshold 1 fails to prove", {
  secret,
  band: 0,
  thresholdBand: 1,
  audience: audienceField,
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
