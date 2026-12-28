#!/usr/bin/env python3
"""Deploy spiral-id-v2 to Vercel (project code-id) via the MCP CLI.

Why this exists: the project is published inline (no GitHub sync yet),
and the Vercel project has rootDirectory "src", so every file is
uploaded with a "src/" prefix. Files are uploaded one by one with
upload_file (SHA1 reference) so the create_deployment call stays small;
inlining everything would blow the 128 KB single-argument limit.
bun.lock is intentionally omitted (Vercel resolves deps without it),
as are brand/ (not used by the site), the tarball, .next and
node_modules. No secrets are ever read or uploaded: .env* is excluded
except .env.example.

Usage:
  python3 scripts/deploy-vercel.py preview
  python3 scripts/deploy-vercel.py production
  python3 scripts/deploy-vercel.py production --full    # re-upload every file
  python3 scripts/deploy-vercel.py production --dry-run # print counts, upload nothing
Prints the deployment id and URL. Check READY with the Vercel tools.

Why the manifest exists: the Vercel API counts every upload_file call
against the free-tier file-upload quota (api-upload-free, >5000/24h).
On 2026-12-18 the quota was exhausted because every deploy re-uploaded
all ~286 files. The manifest (scripts/deploy-manifest.json, never
uploaded) records the SHA1 of every file from the last successful
deploy; unchanged files are skipped and only their SHA is referenced
in create_deployment. A skipped file must already exist in Vercel's
file store from a previous deploy — if a deploy ever fails because a
referenced file is missing, re-run with --full.
"""
import base64
import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEAM_ID = "team_PWjxgFEnn5t9zCc3cawya9r1"
PROJECT = "code-id"
BIN = "/opt/hatch/bin/vercel"

EXCLUDE_DIRS = {".next", "node_modules", ".git", "brand"}
# ROADMAP-PROGRESS.md is a local progress log, never read by the site
# (same as AGENTS.md). It must stay out of uploads: at 101 KB its
# base64 upload arg (135,564 bytes) exceeds Linux MAX_ARG_STRLEN
# (131,072) and execve fails with E2BIG ("Argument list too long") —
# this blocked the 2026-12-27 preview deploy of the i18n/admin batch.
EXCLUDE_FILES = {"bun.lock", "spiral-id-v2.tar.gz", "tsconfig.tsbuildinfo", "AGENTS.md", "ROADMAP-PROGRESS.md", "spiral-human.wasm", "spiral-human.zkey", "deploy-manifest.json"}
MANIFEST = Path(__file__).resolve().parent / "deploy-manifest.json"


def collect():
    files = []
    for path in sorted(ROOT.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(ROOT)
        if any(part in EXCLUDE_DIRS for part in rel.parts):
            continue
        if rel.name in EXCLUDE_FILES:
            continue
        if rel.name.startswith(".env") and rel.name != ".env.example":
            continue
        # ZK setup intermediates (Powers of Tau, intermediate zkeys,
        # witness generator) stay local; only the shipped proving
        # artifacts in public/zk/ and lib/zk-vkey.json are deployed.
        # The ceremony archive (circuits/archive/) is a rollback
        # record for the repo, not a runtime asset: its binaries
        # (ptau, zkey, wasm) are megabytes each and would fail the
        # 120 KB upload-arg guard below, so it stays local too.
        if len(rel.parts) >= 2 and rel.parts[0] == "circuits" and rel.parts[1] in ("build", "archive"):
            continue
        files.append((rel, path))
    return files


def vercel(tool, args):
    r = subprocess.run(
        [BIN, "call-tool", "--name", tool, "--arguments-json", json.dumps(args)],
        capture_output=True, text=True, timeout=120,
    )
    out = r.stdout
    try:
        outer = json.loads(out)
        text = outer["content"][0]["text"]
        # The CLI returns its result as a JSON string inside "text",
        # sometimes double-escaped; parse until we get a dict.
        parsed = json.loads(text)
        if isinstance(parsed, str):
            parsed = json.loads(parsed)
        return parsed
    except Exception:
        raise RuntimeError(f"{tool} failed: {out[:2000]} {r.stderr[:500]}")


def load_manifest():
    try:
        data = json.loads(MANIFEST.read_text())
        files = data.get("files", {})
        return files if isinstance(files, dict) else {}
    except Exception:
        return {}


def main():
    args = sys.argv[1:]
    target = args[0] if args else "preview"
    full = "--full" in args
    dry_run = "--dry-run" in args
    if target not in ("preview", "production"):
        print("usage: deploy-vercel.py [preview|production] [--full] [--dry-run]", file=sys.stderr)
        sys.exit(2)
    manifest = {} if full else load_manifest()
    files = collect()
    print(f"{len(files)} files" + (f" (manifest: {len(manifest)} entries)" if manifest else " (no manifest)"))
    payload = []
    new_manifest = {}
    uploaded = skipped = 0
    for rel, path in files:
        data = path.read_bytes()
        sha = hashlib.sha1(data).hexdigest()
        key = rel.as_posix()
        new_manifest[key] = sha
        if manifest.get(key) == sha:
            skipped += 1
        else:
            uploaded += 1
            if not dry_run:
                b64 = base64.b64encode(data).decode()
                # A single CLI argument cannot exceed MAX_ARG_STRLEN
                # (131072). A file whose base64 tops ~120 KB fails
                # execve with E2BIG ("Argument list too long") — seen
                # 2026-12-27 when the i18n dictionaries passed 112 KB
                # each; they are split into lib/i18n/*-a..d.ts parts
                # for exactly this reason. Fail fast with the file
                # name instead of a bare OSError.
                if len(b64) > 120_000:
                    raise RuntimeError(
                        f"{key} is {len(data)} bytes (base64 "
                        f"{len(b64)}); split it into smaller files "
                        f"before deploying")
                vercel("upload_file", {
                    "teamId": TEAM_ID,
                    "xVercelDigest": sha,
                    "contentLength": len(data),
                    "requestBody": b64,
                })
        payload.append({"file": f"src/{rel.as_posix()}", "sha": sha, "size": len(data)})
    print(f"upload: {uploaded} changed, skip: {skipped} unchanged" + (" (dry run, nothing uploaded)" if dry_run else ""))
    if dry_run:
        return
    body = {
        "name": PROJECT,
        "project": PROJECT,
        "files": payload,
        # The project was created with rootDirectory "src": the build
        # runs inside src/, where package.json lives. Without this the
        # build runs at the deployment root and `bun install` cannot
        # find a package.json (seen in preview dpl_5fdjtPctSGjtcEuCLcFCsEuhrtp9).
        "projectSettings": {"framework": "nextjs", "rootDirectory": "src", "nodeVersion": "22.x"},
    }
    if target == "production":
        body["target"] = "production"
    result = vercel("create_deployment", {"teamId": TEAM_ID, "requestBody": body})
    dep = result.get("deployment") or (result.get("result") or {}).get("deployment") or result.get("result") or result
    print(json.dumps(dep, indent=2)[:2000])
    print("DEPLOYMENT_ID:", dep.get("id"))
    print("URL:", dep.get("url"))
    # Only record the manifest after a successful deploy: every SHA in
    # the payload is then known to exist in Vercel's file store.
    MANIFEST.write_text(json.dumps({"files": new_manifest}, indent=2) + "\n")
    print(f"manifest written: {len(new_manifest)} files")


if __name__ == "__main__":
    main()
