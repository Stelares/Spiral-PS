#!/usr/bin/env bun
/**
 * Read-only checklist for the shipped ZK artifacts.
 * Run: bun scripts/zk-check-artifacts.ts
 *
 * Checks (no writes, no setup, no regeneration — ever):
 *  1. Pinned dependency versions are installed
 *     (snarkjs 0.8.0, circomlib 2.0.5, circomlibjs 0.1.7).
 *  2. All expected artifacts exist with the sizes recorded in
 *     circuits/README.md.
 *  3. Every chunk in public/zk/chunks/manifest.json hashes correctly
 *     and each assembled file matches its manifest hash + size.
 *  4. The verification key exported from the shipped zkey matches
 *     lib/zk-vkey.json (parsed JSON comparison).
 *  5. The artifact URLs carry ZK_ARTIFACT_VERSION (cache-busting).
 *  6. The circom compiler version, when a binary is available
 *     (CIRCOM_BIN or `circom` on PATH) — informational only.
 *
 * Exit code 0 when every check passes, 1 otherwise.
 * The full prove/verify test lives in scripts/test-zk.ts.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ZK_ARTIFACT_VERSION, ZK_WASM_URL, ZK_ZKEY_URL } from "../lib/zk-prove";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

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

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function pkgVersion(name: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8")) as {
      version?: unknown;
    };
    return typeof pkg.version === "string" ? pkg.version : null;
  } catch {
    return null;
  }
}

// 1. Pinned dependency versions (circuits/README.md section 2).
check("snarkjs 0.8.0 installed", pkgVersion("snarkjs") === "0.8.0", ` (${pkgVersion("snarkjs") ?? "missing"})`);
check("circomlib 2.0.5 installed", pkgVersion("circomlib") === "2.0.5", ` (${pkgVersion("circomlib") ?? "missing"})`);
check("circomlibjs 0.1.7 installed", pkgVersion("circomlibjs") === "0.1.7", ` (${pkgVersion("circomlibjs") ?? "missing"})`);

// 2. Expected artifacts exist with the recorded sizes.
const expected: Array<[string, number]> = [
  ["circuits/build/spiral-human.r1cs", 139192],
  ["circuits/build/spiral-human.sym", 62313],
  ["circuits/build/pot12_0000.ptau", 1573072],
  ["circuits/build/pot12_0001.ptau", 1574595],
  ["circuits/build/pot12_final.ptau", 4720051],
  ["circuits/build/spiral-human_0000.zkey", 509800],
  ["circuits/build/spiral-human_0001.zkey", 510211],
  ["public/zk/spiral-human.wasm", 1752208],
  ["public/zk/spiral-human.zkey", 510211],
  ["lib/zk-vkey.json", -1], // size varies with formatting; existence only
];
for (const [rel, size] of expected) {
  const path = join(root, rel);
  if (!existsSync(path)) {
    check(`artifact exists: ${rel}`, false);
    continue;
  }
  const actual = readFileSync(path).length;
  check(
    `artifact exists: ${rel}`,
    size === -1 || actual === size,
    size === -1 ? "" : ` (${actual} bytes, expected ${size})`,
  );
}

// 3. Chunk manifest: every chunk hash + every assembled file hash/size.
interface ManifestPart {
  file: string;
  sha256: string;
}
interface ManifestEntry {
  parts: ManifestPart[];
  sha256: string;
  size: number;
}
let manifestOk = true;
try {
  const manifest = JSON.parse(readFileSync(join(root, "public", "zk", "chunks", "manifest.json"), "utf8")) as Record<
    string,
    ManifestEntry
  >;
  for (const [name, entry] of Object.entries(manifest)) {
    for (const part of entry.parts) {
      const partPath = join(root, "public", "zk", "chunks", part.file);
      if (!existsSync(partPath) || sha256(readFileSync(partPath)) !== part.sha256) {
        manifestOk = false;
        console.log(`  FAIL chunk hash: ${name}/${part.file}`);
      }
    }
    const assembled = Buffer.concat(entry.parts.map((p) => readFileSync(join(root, "public", "zk", "chunks", p.file))));
    if (assembled.length !== entry.size || sha256(assembled) !== entry.sha256) {
      manifestOk = false;
      console.log(`  FAIL assembled file: ${name} (size/hash mismatch vs manifest)`);
    }
    // The assembled chunks must equal the served artifact.
    const served = join(root, "public", "zk", name === "wasm" ? "spiral-human.wasm" : "spiral-human.zkey");
    if (existsSync(served) && !readFileSync(served).equals(assembled)) {
      manifestOk = false;
      console.log(`  FAIL assembled chunks differ from served file: ${name}`);
    }
  }
} catch (err) {
  manifestOk = false;
  console.log(`  FAIL chunk manifest unreadable: ${String(err)}`);
}
check("chunk manifest hashes + assembled files match served artifacts", manifestOk);

// 4. Vkey exported from the shipped zkey matches lib/zk-vkey.json.
let vkeyMatch = false;
let vkeyDetail = "";
const tmp = mkdtempSync(join(tmpdir(), "spiral-zk-check-"));
try {
  const snarkjsBin = join(root, "node_modules", ".bin", "snarkjs");
  const exportedPath = join(tmp, "vkey-exported.json");
  const r = spawnSync(
    snarkjsBin,
    ["zkey", "export", "verificationkey", join(root, "public", "zk", "spiral-human.zkey"), exportedPath],
    { cwd: root, stdio: "pipe", encoding: "utf8" },
  );
  if (r.status !== 0) {
    vkeyDetail = ` (snarkjs export failed: ${(r.stderr || r.stdout || "").toString().trim().slice(0, 200)})`;
  } else {
    const exported = JSON.parse(readFileSync(exportedPath, "utf8")) as unknown;
    const shipped = JSON.parse(readFileSync(join(root, "lib", "zk-vkey.json"), "utf8")) as unknown;
    vkeyMatch = JSON.stringify(exported) === JSON.stringify(shipped);
    if (!vkeyMatch) vkeyDetail = " (exported vkey differs from lib/zk-vkey.json)";
  }
} catch (err) {
  vkeyDetail = ` (${String(err)})`;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
check("vkey exported from shipped zkey matches lib/zk-vkey.json", vkeyMatch, vkeyDetail);

// 4b. Ceremony-v1 snapshot: until an MPC ceremony replaces the live
// key, the archived vkey must stay parsed-JSON equal to the live one.
// After a new ceremony this check is expected to fail until the
// snapshot docs are updated — that is the point of the archive.
const archiveVkeyPath = join(root, "circuits", "archive", "ceremony-v1", "zk-vkey.json");
if (existsSync(archiveVkeyPath)) {
  try {
    const live = JSON.parse(readFileSync(join(root, "lib", "zk-vkey.json"), "utf8")) as unknown;
    const archived = JSON.parse(readFileSync(archiveVkeyPath, "utf8")) as unknown;
    check(
      "ceremony-v1 snapshot vkey matches live lib/zk-vkey.json",
      JSON.stringify(live) === JSON.stringify(archived),
    );
  } catch (err) {
    check("ceremony-v1 snapshot vkey matches live lib/zk-vkey.json", false, ` (${String(err)})`);
  }
} else {
  check("ceremony-v1 snapshot vkey is present", false, " (circuits/archive/ceremony-v1/zk-vkey.json missing)");
}

// 5. Artifact URLs carry the version (cache-busting).
check("artifact version is a positive integer", Number.isInteger(ZK_ARTIFACT_VERSION) && ZK_ARTIFACT_VERSION >= 1);
check("wasm url carries the artifact version", ZK_WASM_URL === `/zk/spiral-human.wasm?v=${ZK_ARTIFACT_VERSION}`);
check("zkey url carries the artifact version", ZK_ZKEY_URL === `/zk/spiral-human.zkey?v=${ZK_ARTIFACT_VERSION}`);

// 6. Circom compiler version — informational only: the check is about
// the shipped artifacts, and the compiler is an external binary that
// may not be installed on the checking machine.
const circomBin = process.env.CIRCOM_BIN || "circom";
const circom = spawnSync(circomBin, ["--version"], { encoding: "utf8" });
if (circom.status === 0) {
  const version = (circom.stdout || "").trim();
  check("circom compiler is 2.2.2", version === "2.2.2", ` (${version || "unknown"})`);
} else {
  console.log(`  info circom binary not found (${circomBin}) — version check skipped`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
