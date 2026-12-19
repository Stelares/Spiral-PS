#!/usr/bin/env bun
/**
 * ZK setup for Spiral ID — compile circuit + Groth16 trusted setup.
 *
 * Usage:
 *   CIRCOM_BIN=/path/to/circom bun scripts/zk-setup.ts
 *
 * Steps: compile -> local Powers of Tau (power 12) -> phase-2 setup ->
 * one contribution -> export verification key.
 *
 * HONEST SETUP CAVEAT: this is a single-operator local ceremony. The
 * Powers of Tau + phase-2 toxic waste (the randomness) is discarded by
 * snarkjs after each contribution step, but a single operator means a
 * single point of trust: if the operator kept the randomness, they
 * could forge proofs. For production-grade assurance this must be
 * replaced by a multi-party ceremony (many independent contributors)
 * or by moving to a PLONK-style universal setup. The verification key
 * is published at /.well-known/zk-vkey.json so anyone can check which
 * setup a proof was verified against. Until a ceremony happens, /trust
 * and /docs say so plainly.
 *
 * Outputs (committed to the repo, public by design):
 *   circuits/build/spiral-human.r1cs / .sym
 *   public/zk/spiral-human.wasm   (witness generation, browser + node)
 *   public/zk/spiral-human.zkey   (proving key, public)
 *   lib/zk-vkey.json              (verification key, public)
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const circuitsDir = join(root, "circuits");
const buildDir = join(circuitsDir, "build");
const zkPublicDir = join(root, "public", "zk");
const circomBin = process.env.CIRCOM_BIN || "circom";
const snarkjsBin = join(root, "node_modules", ".bin", "snarkjs");

mkdirSync(buildDir, { recursive: true });
mkdirSync(zkPublicDir, { recursive: true });

function run(cmd: string, args: string[], cwd = root) {
  console.log(`$ ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (r.status !== 0) throw new Error(`${cmd} failed with status ${r.status}`);
}

const includeDir = join(root, "node_modules", "circomlib", "circuits");
run(circomBin, [
  join(circuitsDir, "spiral-human.circom"),
  "--r1cs", "--wasm", "--sym",
  "-o", buildDir,
  "-l", includeDir,
]);

const ptau0 = join(buildDir, "pot12_0000.ptau");
const ptau1 = join(buildDir, "pot12_0001.ptau");
const ptauFinal = join(buildDir, "pot12_final.ptau");
if (!existsSync(ptauFinal)) {
  run(snarkjsBin, ["powersoftau", "new", "bn128", "12", ptau0]);
  run(snarkjsBin, ["powersoftau", "contribute", ptau0, ptau1, "--name=spiral-id-setup-1", "-e=spiral-id-local-ceremony"]);
  run(snarkjsBin, ["powersoftau", "prepare", "phase2", ptau1, ptauFinal]);
}

const r1cs = join(buildDir, "spiral-human.r1cs");
const zkey0 = join(buildDir, "spiral-human_0000.zkey");
const zkey1 = join(buildDir, "spiral-human_0001.zkey");
run(snarkjsBin, ["groth16", "setup", r1cs, ptauFinal, zkey0]);
run(snarkjsBin, ["zkey", "contribute", zkey0, zkey1, "--name=spiral-id-setup-2", "-e=spiral-id-local-ceremony"]);
run(snarkjsBin, ["zkey", "export", "verificationkey", zkey1, join(root, "lib", "zk-vkey.json")]);

// Public proving artifacts.
cpSync(join(buildDir, "spiral-human_js", "spiral-human.wasm"), join(zkPublicDir, "spiral-human.wasm"));
cpSync(zkey1, join(zkPublicDir, "spiral-human.zkey"));
console.log("ZK setup done. Verification key: lib/zk-vkey.json");
console.log("Proving artifacts: public/zk/spiral-human.wasm + .zkey");
console.log(
  "IMPORTANT: the artifacts are served with immutable caching — bump ZK_ARTIFACT_VERSION in lib/zk-prove.ts now, or browsers and the service worker will keep proving with the OLD ceremony.",
);
