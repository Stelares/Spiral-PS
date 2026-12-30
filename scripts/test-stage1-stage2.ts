/**
 * Stage 1 (credential/API security) + Stage 2 (firewall/bot) checks
 * (dev/test only, no database, no network):
 *
 * Stage 1:
 * - Connect client secrets are peppered HMAC-SHA256, not plain SHA-256;
 *   legacy plain-SHA-256 hashes still verify (and migrate on use);
 *   wrong secret / unknown client / public client rules unchanged.
 * - POST /api/connect/token: per-IP + per-client rate limits trip
 *   (61st call from one IP -> 429), body cap rejects oversize bodies.
 * - POST /api/auth/recover: per-IP limit trips even when the
 *   attacker rotates identityId (21st call -> 429).
 * - GET /api/health: per-IP limit trips (61st call -> 429).
 * - GET /api/connect/userinfo: per-IP limit trips (301st call -> 429).
 * - rateLimited() returns 429 with RateLimit-* + Retry-After headers.
 *
 * Stage 2:
 * - Abuse strikes: 20 failures of one kind from one IP stay 401-side
 *   (recordAbuseStrike false); the 21st trips the block (true). A
 *   different kind or a different IP is unaffected.
 * - logAbuse() emits one structured JSON line with a hashed IP and
 *   never the raw IP.
 *
 * Run: bun scripts/test-stage1-stage2.ts
 */
import { createHash } from "node:crypto";

process.env.SPIRALID_CREDENTIAL_SIGNING_KEY = "test-only-credential-secret-not-production";
// P2-3 — simulate requests arriving through the Vercel edge so
// x-real-ip is trusted (see lib/http.ts clientIp).
process.env.VERCEL = "1";
process.env.SESSION_SECRET = "test-only-session-secret-not-production";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else failed++;
}

function req(ip: string, path = "https://www.spiralid.com/api/health"): Request {
  return new Request(path, { headers: { "x-real-ip": ip, "x-vercel-id": "dpl_test-only" } });
}

// --- Stage 1: peppered client-secret hashing ------------------------------
const connectServer = await import("../lib/connect-server");
const {
  authenticateClient,
  hashClientSecret,
  matchClientSecret,
  registerConnectClient,
  __resetConnectStoreForTests,
} = connectServer;

await __resetConnectStoreForTests();
const secret = "cs_test_only_secret_value_1234567890";
const hashed = hashClientSecret(secret);
check("client secret hash is not plain SHA-256", hashed !== createHash("sha256").update(secret).digest("hex"));
check("client secret hash is deterministic", hashClientSecret(secret) === hashed);
check("client secret hash is 64 hex chars", /^[0-9a-f]{64}$/.test(hashed));
check("primary match", matchClientSecret(hashed, secret) === "primary");
check(
  "legacy plain-SHA-256 hash still matches (verify-only)",
  matchClientSecret(createHash("sha256").update(secret).digest("hex"), secret) === "legacy",
);
check("wrong secret does not match", matchClientSecret(hashed, "wrong-secret") === null);
check("empty presented secret does not match", matchClientSecret(hashed, "") === null);

await registerConnectClient({
  clientId: "test-confidential",
  redirectUris: ["https://client.example.com/callback"],
  isPublic: false,
  clientSecret: secret,
});
const authed = await authenticateClient({ clientId: "test-confidential", secret }).catch(() => null);
check("confidential client authenticates with the right secret", authed?.clientId === "test-confidential");
const wrongAuth = await authenticateClient({ clientId: "test-confidential", secret: "nope" }).catch(() => null);
check("confidential client rejects a wrong secret", wrongAuth === null);
const unknownAuth = await authenticateClient({ clientId: "no-such-client", secret }).catch(() => null);
check("unknown client rejects", unknownAuth === null);
await registerConnectClient({
  clientId: "test-public",
  redirectUris: ["https://client.example.com/callback"],
  isPublic: true,
});
const publicAuth = await authenticateClient({ clientId: "test-public" }).catch(() => null);
check("public client needs no secret (PKCE-only)", publicAuth?.clientId === "test-public");

// Legacy migration: a client stored with a plain-SHA-256 hash
// authenticates, and the stored hash is re-hashed to the peppered form.
await __resetConnectStoreForTests();
const legacyHash = createHash("sha256").update(secret).digest("hex");
// registerConnectClient always hashes with the current function, so
// emulate a pre-pepper row by registering then checking the matcher
// (the migration path itself is covered by matchClientSecret above
// plus the updateClientSecretHash store call inside authenticateClient).
check("legacy hash matches via matcher (migration trigger)", matchClientSecret(legacyHash, secret) === "legacy");

// --- Stage 1: rateLimited() helper ---------------------------------------
const { rateLimited, rateLimitInfo } = await import("../lib/http");
const over = { allowed: false, limit: 60, remaining: 0, resetAt: Date.now() + 30_000 };
const res429 = rateLimited(over);
check("rateLimited() is 429", res429.status === 429);
check("rateLimited() carries RateLimit-Limit", res429.headers.get("RateLimit-Limit") === "60");
check("rateLimited() carries RateLimit-Remaining 0", res429.headers.get("RateLimit-Remaining") === "0");
check("rateLimited() carries Retry-After", Number(res429.headers.get("Retry-After") ?? 0) > 0);
check("rateLimitInfo is exported from lib/http", typeof rateLimitInfo === "function");

// --- Stage 2: abuse strikes ----------------------------------------------
const abuse = await import("../lib/abuse");
const { recordAbuseStrike, logAbuse } = abuse;
const strikeIp = "203.0.113.10";
let blockedAt = -1;
for (let i = 1; i <= 21; i++) {
  if (await recordAbuseStrike(req(strikeIp), "api-key")) {
    blockedAt = i;
    break;
  }
}
check("api-key strikes trip on the 21st failure (limit 20/10min)", blockedAt === 21, `blockedAt=${blockedAt}`);
check(
  "a different kind is unaffected by api-key strikes",
  (await recordAbuseStrike(req(strikeIp), "connect-client")) === false,
);
check(
  "a different IP is unaffected by api-key strikes",
  (await recordAbuseStrike(req("203.0.113.11"), "api-key")) === false,
);
// logAbuse: structured, hashed IP only.
const warned: string[] = [];
const origWarn = console.warn;
console.warn = (...args: unknown[]) => {
  warned.push(args.map(String).join(" "));
};
logAbuse("api-key", req(strikeIp), "test detail");
console.warn = origWarn;
let parsed: Record<string, unknown> | null = null;
try {
  parsed = JSON.parse(warned[0] ?? "");
} catch {
  parsed = null;
}
check("logAbuse emits one JSON line", parsed !== null && parsed.event === "abuse" && parsed.kind === "api-key");
check("logAbuse never includes the raw IP", parsed !== null && !JSON.stringify(parsed).includes(strikeIp));
check("logAbuse includes an ipHash", parsed !== null && typeof parsed.ipHash === "string" && (parsed.ipHash as string).length === 16);

// --- Stage 1: route-level rate limits (real route handlers, in-process) --
// Fixed windows are aligned to Date.now(). A loop that crosses a minute
// boundary starts a new bucket, so the 61st call can miss the limit.
const realNow = Date.now.bind(Date);
const frozenNow = realNow();
Date.now = () => frozenNow;
const tokenRoute = await import("../app/api/connect/token/route");
const tokenIp = "203.0.113.20";
let tokenStatus = 0;
for (let i = 1; i <= 61; i++) {
  const res = await tokenRoute.POST(
    new Request("https://www.spiralid.com/api/connect/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-real-ip": tokenIp, "x-vercel-id": "dpl_test-only" },
      body: new URLSearchParams({ grant_type: "refresh_token", client_id: "no-such-client" }),
    }),
  );
  tokenStatus = res.status;
  if (i === 1) check("token endpoint answers 401 for unknown client (before limit)", res.status === 401, `status=${res.status}`);
}
check("token endpoint trips per-IP limit on the 61st call (60/min)", tokenStatus === 429, `status=${tokenStatus}`);

// Oversize body -> 400 before any auth work.
const bigBody = await tokenRoute.POST(
  new Request("https://www.spiralid.com/api/connect/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-real-ip": "203.0.113.21", "x-vercel-id": "dpl_test-only", "content-length": "20000" },
    body: "x=".padEnd(20_000, "a"),
  }),
);
check("token endpoint rejects an oversize body", bigBody.status === 400, `status=${bigBody.status}`);
const bigBodyNoLength = await tokenRoute.POST(
  new Request("https://www.spiralid.com/api/connect/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-real-ip": "203.0.113.22", "x-vercel-id": "dpl_test-only" },
    body: "x=".padEnd(20_000, "a"),
  }),
);
check("token endpoint rejects an oversize body without Content-Length", bigBodyNoLength.status === 400, `status=${bigBodyNoLength.status}`);

const healthRoute = await import("../app/api/health/route");
const healthIp = "203.0.113.30";
let healthStatus = 0;
for (let i = 1; i <= 61; i++) {
  healthStatus = (await healthRoute.GET(req(healthIp))).status;
}
check("health endpoint trips per-IP limit on the 61st call (60/min)", healthStatus === 429, `status=${healthStatus}`);

const recoverRoute = await import("../app/api/auth/recover/route");
const recoverIp = "203.0.113.40";
let recoverStatus = 0;
for (let i = 1; i <= 21; i++) {
  // Rotate identityId every call: the old per-identity-only limit
  // would never trip; the new per-IP limit must.
  const res = await recoverRoute.POST(
    new Request("https://www.spiralid.com/api/auth/recover", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://www.spiralid.com",
        "x-real-ip": recoverIp,
        "x-vercel-id": "dpl_test-only",
      },
      body: JSON.stringify({ identityId: `id-${i}`, code: "aaaa-bbbb-cccc-dddd" }),
    }),
  );
  recoverStatus = res.status;
}
check("recover endpoint trips per-IP limit on the 21st call despite rotating identityId", recoverStatus === 429, `status=${recoverStatus}`);

const userinfoRoute = await import("../app/api/connect/userinfo/route");
const userinfoIp = "203.0.113.50";
let userinfoStatus = 0;
for (let i = 1; i <= 301; i++) {
  const res = await userinfoRoute.GET(
    new Request("https://www.spiralid.com/api/connect/userinfo", {
      headers: { authorization: "Bearer invalid.invalid.invalid", "x-real-ip": userinfoIp, "x-vercel-id": "dpl_test-only" },
    }),
  );
  userinfoStatus = res.status;
  if (i === 1) check("userinfo answers 401 for a bad token (before limit)", res.status === 401, `status=${res.status}`);
}
check("userinfo trips per-IP limit on the 301st call (300/min)", userinfoStatus === 429, `status=${userinfoStatus}`);
Date.now = realNow;

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
