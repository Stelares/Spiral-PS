#!/usr/bin/env bun
/**
 * Reassemble the ZK proving artifacts from chunks (prebuild step).
 *
 * The wasm (1.75 MB) and zkey (510 KB) cannot be uploaded through the
 * Vercel deploy path used here (128 KB per CLI argument), so they are
 * stored as 64 KB chunks in public/zk/chunks/ and reassembled here,
 * before `next build` copies public/ into the output. Every chunk and
 * the final file are SHA-256 verified against the manifest; a mismatch
 * fails the build loudly instead of shipping a corrupt artifact.
 *
 * Run automatically as package.json "prebuild". Safe to run locally
 * any time; it skips work when the assembled files already match.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const chunksDir = join(root, "public", "zk", "chunks");
const manifestPath = join(chunksDir, "manifest.json");

interface Part {
  file: string;
  sha256: string;
}
interface Entry {
  parts: Part[];
  sha256: string;
  size: number;
}

function sha256(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function assemble(name: string, entry: Entry, outPath: string) {
  if (existsSync(outPath)) {
    const current = readFileSync(outPath);
    if (current.length === entry.size && sha256(current) === entry.sha256) {
      console.log(`assemble-zk: ${name} already up to date`);
      return;
    }
  }
  const buffers = entry.parts.map((part) => {
    const data = readFileSync(join(chunksDir, part.file));
    if (sha256(data) !== part.sha256) {
      throw new Error(`assemble-zk: chunk ${part.file} failed SHA-256 check`);
    }
    return data;
  });
  const assembled = Buffer.concat(buffers);
  if (assembled.length !== entry.size || sha256(assembled) !== entry.sha256) {
    throw new Error(`assemble-zk: ${name} failed final SHA-256 check`);
  }
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, assembled);
  console.log(`assemble-zk: wrote ${name} (${assembled.length} bytes)`);
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
  wasm: Entry;
  zkey: Entry;
};
assemble("spiral-human.wasm", manifest.wasm, join(root, "public", "zk", "spiral-human.wasm"));
assemble("spiral-human.zkey", manifest.zkey, join(root, "public", "zk", "spiral-human.zkey"));
