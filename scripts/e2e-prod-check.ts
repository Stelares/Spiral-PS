/**
 * End-to-end + negative tests with a throwaway wallet (no funds). They
 * write rows, so they run against a local server unless another host is
 * allowed on purpose (scripts/write-target.ts).
 * Run: bun scripts/e2e-prod-check.ts
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { signInTypedData } from "../lib/auth-message";
import { requireWriteTarget } from "./write-target";

const BASE = requireWriteTarget();
const account = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const address = account.address.toLowerCase();
console.log("test wallet", `${address.slice(0, 6)}…${address.slice(-4)}`);

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE, ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null), headers: res.headers };
}

let passed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const n1 = await post("/api/auth/nonce", { address });
check("nonce issued", n1.status === 200 && Boolean(n1.json?.data?.message));
const sig = await account.signMessage({ message: n1.json.data.message });
const v1 = await post("/api/auth/verify", { address, signature: sig, method: "personal" });
check("verify personal_sign", v1.status === 200 && Boolean(v1.json?.data?.pass?.id), `status=${v1.status}`);
check("session cookie httpOnly", Boolean(v1.headers.get("set-cookie")?.includes("HttpOnly")));
const passId = v1.json?.data?.pass?.id as string;

const replay = await post("/api/auth/verify", { address, signature: sig, method: "personal" });
check("replay rejected", replay.status !== 200, `status=${replay.status} code=${replay.json?.error?.code}`);

const n2 = await post("/api/auth/nonce", { address });
const wrongSig = await other.signMessage({ message: n2.json.data.message });
const wrong = await post("/api/auth/verify", { address, signature: wrongSig, method: "personal" });
check("wrong signer rejected", wrong.status === 401, `status=${wrong.status}`);

const n3 = await post("/api/auth/nonce", { address });
const typedSig = await account.signTypedData(signInTypedData(address, n3.json.data.nonce));
const vTyped = await post("/api/auth/verify", { address, signature: typedSig, method: "typed" });
check("verify typed-data", vTyped.status === 200, `status=${vTyped.status}`);

for (const path of [`/pass/${passId}`, `/api/verify/${passId}`, `/pass/${passId}/badge`]) {
  const res = await fetch(BASE + path);
  check(`private pass 404 ${path}`, res.status === 404, `status=${res.status}`);
}

const csrf = await post("/api/auth/nonce", { address }, { Origin: "https://evil.example" });
check("cross-origin POST rejected", csrf.status === 403, `status=${csrf.status}`);

const n4 = await post("/api/auth/nonce", { address });
const sig4 = await account.signMessage({ message: n4.json.data.message });
const forged = await post("/api/auth/verify", {
  address, signature: sig4, method: "personal", score: 1, isVerified: true,
});
check(
  "client-supplied score ignored",
  forged.status === 200 && forged.json?.data?.score === 0 && forged.json?.data?.isVerified === false,
  `score=${forged.json?.data?.score}`,
);

console.log(`\n${passed} e2e/negative checks passed`);
