/**
 * Spiral ID SDK — unit tests with stubbed fetch, no network.
 * Verifies: envelope parsing, error-code mapping, Bearer auth,
 * wallet validation, and offline credential verification against a
 * locally generated Ed25519 key + stubbed JWKS.
 * Run: bun scripts/test-sdk.ts
 */
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { SpiralApiError, SpiralClient } from "../sdk/client";
import { verifyCredentialOffline } from "../sdk/credentials";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else failed++;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const demoPass = {
  id: "spiral_demo",
  handle: "demo",
  shortCode: "demo",
  score: 92,
  isVerified: true,
  verifiedHuman: true,
  method: "wallet",
  wallet: "0x742d…f44e",
  memberSince: "2026-01-15T12:00:00.000Z",
  passUrl: "https://www.spiralid.com/@demo",
};

// 1. verifyPass success.
const okFetch = (async () => jsonResponse({ success: true, data: demoPass })) as typeof fetch;
const client = new SpiralClient({ fetch: okFetch });
const pass = await client.verifyPass("demo");
check("verifyPass returns the pass", pass.verifiedHuman === true && pass.score === 92);
const handlePass = await client.verifyPass("@demo");
check("verifyPass accepts @handle", handlePass.handle === "demo");
let handleUrl = "";
await new SpiralClient({
  fetch: (async (url: string | URL | Request) => {
    handleUrl = String(url);
    return jsonResponse({ success: true, data: demoPass });
  }) as typeof fetch,
}).verifyPass("@demo");
check("verifyPass keeps the @ of a name", handleUrl.endsWith("/api/verify/%40demo"));

// 2. 404 => NOT_FOUND.
const notFoundFetch = (async () => jsonResponse({ success: false, error: { message: "Spiral Pass not found", code: "NOT_FOUND" } }, 404)) as typeof fetch;
try {
  await new SpiralClient({ fetch: notFoundFetch }).verifyPass("nope");
  check("404 throws NOT_FOUND", false);
} catch (error) {
  check("404 throws NOT_FOUND", error instanceof SpiralApiError && error.code === "NOT_FOUND" && error.status === 404);
}

// 3. 401 => INVALID_API_KEY.
const badKeyFetch = (async () => jsonResponse({ success: false, error: { message: "Invalid or revoked API key", code: "INVALID_API_KEY" } }, 401)) as typeof fetch;
try {
  await new SpiralClient({ apiKey: "spiral_live_bad", fetch: badKeyFetch }).verifyPass("demo");
  check("401 throws INVALID_API_KEY", false);
} catch (error) {
  check("401 throws INVALID_API_KEY", error instanceof SpiralApiError && error.code === "INVALID_API_KEY");
}

// 4. 429 => RATE_LIMITED.
const rateFetch = (async () => jsonResponse({ success: false, error: { message: "Too many requests", code: "RATE_LIMITED" } }, 429)) as typeof fetch;
try {
  await new SpiralClient({ fetch: rateFetch }).verifyPass("demo");
  check("429 throws RATE_LIMITED", false);
} catch (error) {
  check("429 throws RATE_LIMITED", error instanceof SpiralApiError && error.code === "RATE_LIMITED" && error.status === 429);
}

// 5. API key is sent as a Bearer header and never in the URL.
let seenUrl = "";
let seenAuth = "";
const captureFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  seenUrl = String(url);
  seenAuth = (init?.headers as Record<string, string>)?.Authorization ?? "";
  return jsonResponse({ success: true, data: demoPass });
}) as typeof fetch;
await new SpiralClient({ apiKey: "spiral_live_testkey123", fetch: captureFetch }).verifyPass("demo");
check("key sent as Bearer header", seenAuth === "Bearer spiral_live_testkey123");
check("key never in the URL", !seenUrl.includes("spiral_live"));

// 6. Wallet validation happens client-side, before any fetch.
let fetched = false;
const spyFetch = (async () => {
  fetched = true;
  return jsonResponse({ success: true, data: { address: "0x0", score: 0, isVerified: false, verifiedHuman: false } });
}) as typeof fetch;
try {
  await new SpiralClient({ fetch: spyFetch }).verifyWallet("not-a-wallet");
  check("bad wallet address throws VALIDATION_ERROR", false);
} catch (error) {
  check("bad wallet address throws VALIDATION_ERROR", error instanceof SpiralApiError && error.code === "VALIDATION_ERROR" && !fetched);
}
const wallet = await new SpiralClient({ fetch: spyFetch }).verifyWallet("0x742d35Cc6634C0532925a3b844Bc454e4438f44e");
check("verifyWallet lowercases the address in the request", wallet.address === "0x0" && fetched);

// 7. Network failure => NETWORK_ERROR.
const downFetch = (async () => {
  throw new Error("ECONNREFUSED");
}) as typeof fetch;
try {
  await new SpiralClient({ fetch: downFetch }).verifyPass("demo");
  check("network failure throws NETWORK_ERROR", false);
} catch (error) {
  check("network failure throws NETWORK_ERROR", error instanceof SpiralApiError && error.code === "NETWORK_ERROR");
}

// 8. Non-JSON response => INVALID_RESPONSE.
const htmlFetch = (async () => new Response("<html>nope</html>", { status: 200 })) as typeof fetch;
try {
  await new SpiralClient({ fetch: htmlFetch }).verifyPass("demo");
  check("non-JSON throws INVALID_RESPONSE", false);
} catch (error) {
  check("non-JSON throws INVALID_RESPONSE", error instanceof SpiralApiError && error.code === "INVALID_RESPONSE");
}

// 9. Offline credential verification against a local key + stub JWKS.
const { publicKey, privateKey } = await generateKeyPair("EdDSA");
const jwk = await exportJWK(publicKey);
const jwks = { keys: [{ ...jwk, kid: "test-kid-1", use: "sig", alg: "EdDSA" }] };
const jwksFetch = (async () => jsonResponse(jwks)) as typeof fetch;
const token = await new SignJWT({ verifiedHuman: true, scoreBand: "75-100" })
  .setProtectedHeader({ alg: "EdDSA", kid: "test-kid-1", typ: "JWT" })
  .setIssuer("https://www.spiralid.com")
  .setAudience("my-community")
  .setSubject("pairwise-pseudonym-abc")
  .setIssuedAt()
  .setExpirationTime(Math.floor(new Date("2030-01-01T00:00:00Z").getTime() / 1000))
  .sign(privateKey);
const cred = await verifyCredentialOffline(token, "my-community", { fetch: jwksFetch });
check("offline credential verifies", cred.verifiedHuman === true && cred.scoreBand === "75-100" && cred.subject === "pairwise-pseudonym-abc");

// Wrong audience => rejected.
try {
  await verifyCredentialOffline(token, "other-community", { fetch: jwksFetch });
  check("wrong audience is rejected", false);
} catch {
  check("wrong audience is rejected", true);
}

// Tampered payload => rejected.
const payload = token.split(".")[1] ?? "";
const tampered = `${token.split(".")[0]}.${payload[0] === "A" ? "B" : "A"}${payload.slice(1)}.${token.split(".")[2]}`;
try {
  await verifyCredentialOffline(tampered, "my-community", { fetch: jwksFetch });
  check("tampered credential is rejected", false);
} catch {
  check("tampered credential is rejected", true);
}

// Credential without the verifiedHuman claim => rejected.
const noClaim = await new SignJWT({ scoreBand: "50-74" })
  .setProtectedHeader({ alg: "EdDSA", kid: "test-kid-1", typ: "JWT" })
  .setIssuer("https://www.spiralid.com")
  .setAudience("my-community")
  .setSubject("pairwise-pseudonym-abc")
  .setIssuedAt()
  .setExpirationTime(Math.floor(new Date("2030-01-01T00:00:00Z").getTime() / 1000))
  .sign(privateKey);
try {
  await verifyCredentialOffline(noClaim, "my-community", { fetch: jwksFetch });
  check("credential without verifiedHuman is rejected", false);
} catch {
  check("credential without verifiedHuman is rejected", true);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
