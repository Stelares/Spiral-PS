#!/usr/bin/env bun
/**
 * Live checks for the ZK endpoints against a deployed URL.
 * Run: bun scripts/test-zk-live.ts https://<preview-or-prod-host>
 *
 * No session, no wallet, no real user data: it only exercises the
 * public/rejection paths. A valid proof for an UNREGISTERED
 * commitment must fail with COMMITMENT_NOT_REGISTERED (proving the
 * Groth16 check passed), while a tampered proof must fail with
 * INVALID_PROOF. Registering a commitment needs a signed-in wallet
 * and is therefore NOT tested here — Dev's own /verify flow covers it.
 */
import { groth16 } from "snarkjs";
import { join } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  audienceToField,
  computeCommitment,
  computeNullifier,
  randomZkSecret,
} from "../lib/zk";

const base = process.argv[2];
if (!base || !base.startsWith("https://")) {
  console.error("usage: bun scripts/test-zk-live.ts https://<host>");
  process.exit(2);
}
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

const vkeyRes = await fetch(`${base}/.well-known/zk-vkey.json`);
const vkey = (await vkeyRes.json().catch(() => null)) as { protocol?: string; nPublic?: number } | null;
check("GET /.well-known/zk-vkey.json 200 groth16", vkeyRes.status === 200 && vkey?.protocol === "groth16" && vkey?.nPublic === 4);

for (const asset of ["spiral-human.wasm", "spiral-human.zkey"]) {
  const r = await fetch(`${base}/zk/${asset}`, { method: "HEAD" });
  check(`HEAD /zk/${asset} 200`, r.status === 200, ` (${r.status})`);
}

const commitmentRes = await fetch(
  `${base}/api/zk/commitment/123456789`,
  { headers: { accept: "application/json" } },
);
const commitmentBody = (await commitmentRes.json().catch(() => null)) as { data?: { registered?: boolean } } | null;
check(
  "GET /api/zk/commitment/<random> 200 registered:false",
  commitmentRes.status === 200 && commitmentBody?.data?.registered === false,
  ` (${commitmentRes.status})`,
);

const noSession = await fetch(`${base}/api/zk/commitment`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: base },
  body: JSON.stringify({ commitment: "123", audience: "test" }),
});
check("POST /api/zk/commitment without session → 401", noSession.status === 401, ` (${noSession.status})`);

// Fresh proof for an unregistered commitment.
const secret = randomZkSecret();
const commitment = await computeCommitment(secret, 2);
await computeNullifier(secret, "test-community");
const audienceField = audienceToField("test-community");
const { proof, publicSignals } = await groth16.fullProve(
  { secret, band: 2, thresholdBand: 1, audience: audienceField },
  wasm,
  zkey,
);
check("live proof publicSignals[0] is the commitment", publicSignals[0] === commitment);

const verifyRes = await fetch(`${base}/api/zk/verify`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ proof, publicSignals, audience: "test-community" }),
});
const verifyBody = (await verifyRes.json().catch(() => null)) as { error?: { code?: string } } | null;
check(
  "valid proof, unregistered commitment → 400 COMMITMENT_NOT_REGISTERED",
  verifyRes.status === 400 && verifyBody?.error?.code === "COMMITMENT_NOT_REGISTERED",
  ` (${verifyRes.status} ${verifyBody?.error?.code ?? ""})`,
);

const tampered = JSON.parse(JSON.stringify(proof)) as { pi_a: string[] };
tampered.pi_a[0] = (BigInt(tampered.pi_a[0]) + 1n).toString();
const badRes = await fetch(`${base}/api/zk/verify`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ proof: tampered, publicSignals, audience: "test-community" }),
});
const badBody = (await badRes.json().catch(() => null)) as { error?: { code?: string } } | null;
check(
  "tampered proof → 400 INVALID_PROOF",
  badRes.status === 400 && badBody?.error?.code === "INVALID_PROOF",
  ` (${badRes.status} ${badBody?.error?.code ?? ""})`,
);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
