#!/usr/bin/env python3
"""Split the ZK proving artifacts into small chunks for deployment.

Why: the Vercel deploy path used here passes each file as one CLI
argument, and Linux caps a single argument at 128 KB — the 1.75 MB
wasm and 510 KB zkey cannot be uploaded that way. So they are stored
as 64 KB chunks in public/zk/chunks/ and reassembled at build time
by scripts/assemble-zk.ts (package.json "prebuild").

Usage: python3 scripts/split-zk-artifacts.py
Regenerates chunks + manifest from public/zk/spiral-human.wasm/.zkey.
"""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHUNK = 64 * 1024
CHUNKS_DIR = ROOT / "public" / "zk" / "chunks"


def split(name: str, src: Path) -> dict:
    data = src.read_bytes()
    parts = []
    for i in range(0, len(data), CHUNK):
        piece = data[i : i + CHUNK]
        fname = f"{name}-{len(parts):03d}.bin"
        (CHUNKS_DIR / fname).write_bytes(piece)
        parts.append({"file": fname, "sha256": hashlib.sha256(piece).hexdigest()})
    return {
        "parts": parts,
        "sha256": hashlib.sha256(data).hexdigest(),
        "size": len(data),
    }


def main() -> None:
    CHUNKS_DIR.mkdir(parents=True, exist_ok=True)
    for old in CHUNKS_DIR.glob("*.bin"):
        old.unlink()
    manifest = {
        "wasm": split("wasm", ROOT / "public" / "zk" / "spiral-human.wasm"),
        "zkey": split("zkey", ROOT / "public" / "zk" / "spiral-human.zkey"),
    }
    (CHUNKS_DIR / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"wasm: {len(manifest['wasm']['parts'])} chunks, {manifest['wasm']['size']} bytes")
    print(f"zkey: {len(manifest['zkey']['parts'])} chunks, {manifest['zkey']['size']} bytes")


if __name__ == "__main__":
    main()
