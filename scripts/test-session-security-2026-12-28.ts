/**
 * Session-security fix checks (vuln assessment 2026-12-28):
 * P1-3 rotation enforced on /api/auth/me, P1-4 revocation fail-closed,
 * P2-1 admin POST CSRF guard, P2-2 Connect logout POST + revoke-all.
 *
 * Pure logic + no-DB behaviour + route-handler origin/method checks.
 * No database, no network, no secrets. The parts that need a real
 * browser session (rotation actually firing on a page load,
 * revoke-all invalidating other browsers, Connect logout with a
 * live session) are manual follow-ups, not faked here: route
 * handlers that read next/headers cookies cannot run in bun.
 *
 * Run: bun scripts/test-session-security-2026-12-28.ts
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export {};

// --- env: deterministic, no production DB, no real secrets. ---
for (const name of [
  "DATABASE_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
]) {
  delete process.env[name];
}
(process.env as Record<string, string | undefined>).NODE_ENV = "test";
process.env.SESSION_SECRET = "test-session-secret-not-production";
process.env.SPIRALID_CREDENTIAL_SIGNING_KEY = "test-only-credential-secret-not-production";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, extra = "") {
  if (condition) {
    passed++;
    console.log(`ok - ${name}`);
  } else {
    failed++;
    console.error(`FAIL - ${name} ${extra}`);
    process.exitCode = 1;
  }
}
async function expectThrow(name: string, fn: () => Promise<unknown> | unknown, want: string) {
  try {
    await fn();
    check(name, false, "did not throw");
  } catch (error) {
    const text = `${(error as Error).name}: ${(error as Error).message}`;
    check(name, text.includes(want), text);
  }
}

const DAY = 24 * 60 * 60 * 1000;
const ORIGIN = "https://www.spiralid.com";
const FOREIGN = "https://evil.example";

// ---------- P1-3: rotation enforced on /api/auth/me ----------
// The header calls /api/auth/me on every page load, so rotation
// fires on the user's next visit anywhere — not only on the
// dashboard's /api/auth/session call. The handler itself reads
// next/headers cookies and cannot run in bun; the call site is
// guarded by a source check, and the pure predicate is unit-tested.
const meSrc = readFileSync(new URL("../app/api/auth/me/route.ts", import.meta.url), "utf8");
check(
  "P1-3: /api/auth/me imports rotateSessionIfDue",
  meSrc.includes('import { getSession, rotateSessionIfDue } from "@/lib/session"'),
);
check(
  "P1-3: /api/auth/me calls rotateSessionIfDue after getSession",
  meSrc.includes("await rotateSessionIfDue(request.headers.get(\"host\"))"),
);
const sessionSrcRotate = readFileSync(new URL("../app/api/auth/session/route.ts", import.meta.url), "utf8");
check(
  "P1-3: /api/auth/session rotates with the request host",
  sessionSrcRotate.includes("await rotateSessionIfDue(request.headers.get(\"host\"))"),
);
const { sessionNeedsRotation } = await import("../lib/session");
const now = Date.now();
check("P1-3: 8-day-old session needs rotation", sessionNeedsRotation(now - 8 * DAY, now));
check("P1-3: 1-day-old session does not need rotation", !sessionNeedsRotation(now - 1 * DAY, now));

// ---------- P1-4: revocation fail-closed ----------
// Without a DB, revoke-all records nothing — the routes must surface
// that instead of reporting success (see the logout/revoke-all
// route checks below, which run through the handlers).
const { isRevocationRequired, revokeAllIdentitySessions, revokeAllSessions } = await import("../lib/session");
check(
  "P1-4: revoke-all (address) without DB returns false",
  (await revokeAllSessions("0x742d35Cc6634C0532925a3b844Bc454e4438f44e")) === false,
);
check(
  "P1-4: revoke-all (identity) without DB returns false",
  (await revokeAllIdentitySessions("test-identity-id")) === false,
);
check(
  "P1-4: revocation is not required in test env without a DB (dev/demo mode)",
  isRevocationRequired() === false,
);
const sessionModule = pathToFileURL(
  join(dirname(fileURLToPath(import.meta.url)), "../lib/session.ts"),
).href;
const prodCheck = spawnSync(
  "bun",
  [
    "-e",
    `const { isRevocationRequired } = await import(${JSON.stringify(sessionModule)});
     console.log(isRevocationRequired() ? "REQUIRED" : "NOT_REQUIRED");`,
  ],
  {
    env: {
      ...process.env,
      NODE_ENV: "production",
      DATABASE_URL: "",
      POSTGRES_PRISMA_URL: "",
      POSTGRES_URL: "",
      DATABASE_URL_UNPOOLED: "",
      POSTGRES_URL_NON_POOLING: "",
    },
  },
);
check(
  "P1-4: revocation IS required in production even without a DB (fail closed)",
  prodCheck.stdout.toString().trim() === "REQUIRED",
  prodCheck.stdout.toString().trim(),
);
// Source check: the revocation-status helpers treat an uncheckable
// status as revoked, and getSession catches check failures as null.
const sessionSrc = readFileSync(new URL("../lib/session.ts", import.meta.url), "utf8");
check(
  "P1-4: isRevoked fails closed on uncheckable status",
  sessionSrc.includes("if (!db) return isRevocationRequired();") &&
    sessionSrc.includes("isRevoked check failed (fail closed)"),
);
check(
  "P1-4: getSession returns null when a revocation check throws",
  sessionSrc.includes("so no throw here can ever validate a session"),
);
check(
  "P1-4: rotation refuses to re-issue when the old jti cannot be revoked",
  sessionSrc.includes("rotation refused: old jti could not be revoked"),
);
check(
  "P1-4: clearSession returns whether the jti revocation was recorded",
  sessionSrc.includes("export async function clearSession(host?: string | null): Promise<boolean>"),
);

// ---------- P2-1: admin POSTs have a CSRF origin guard ----------
const { POST: guildPlanPost } = await import("../app/api/admin/guild-plan/route");
const { DELETE: apiKeysDelete, POST: apiKeysPost } = await import("../app/api/admin/api-keys/route");
const { GET: guildPlanGet } = await import("../app/api/admin/guild-plan/route");

async function jsonOf(res: Response) {
  try {
    return (await res.json()) as { success?: boolean; error?: { code?: string; message?: string } };
  } catch {
    return null;
  }
}
const foreignReq = (method: string, body?: unknown) =>
  new Request("https://www.spiralid.com/api/admin/guild-plan", {
    method,
    headers: { origin: FOREIGN, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const sameOriginReq = (method: string, body?: unknown) =>
  new Request("https://www.spiralid.com/api/admin/guild-plan", {
    method,
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const guildForeign = await guildPlanPost(foreignReq("POST", { guildId: "1", plan: "free" }));
const guildForeignJson = await jsonOf(guildForeign);
check(
  "P2-1: admin guild-plan POST with foreign Origin -> 403 CSRF_REJECTED",
  guildForeign.status === 403 && guildForeignJson?.error?.code === "CSRF_REJECTED",
  `status=${guildForeign.status} code=${guildForeignJson?.error?.code}`,
);
const guildNoOrigin = await guildPlanPost(
  new Request("https://www.spiralid.com/api/admin/guild-plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ guildId: "1", plan: "free" }),
  }),
);
check("P2-1: admin guild-plan POST with missing Origin -> 403", guildNoOrigin.status === 403, `status=${guildNoOrigin.status}`);
const guildSame = await guildPlanPost(sameOriginReq("POST", { guildId: "1", plan: "free" }));
check(
  "P2-1: admin guild-plan POST with same Origin passes the CSRF guard (404 = admin gate, not 403)",
  guildSame.status !== 403,
  `status=${guildSame.status}`,
);
const keysForeign = await apiKeysPost(
  new Request("https://www.spiralid.com/api/admin/api-keys", {
    method: "POST",
    headers: { origin: FOREIGN, "content-type": "application/json" },
    body: JSON.stringify({ name: "x" }),
  }),
);
check("P2-1: admin api-keys POST with foreign Origin -> 403 CSRF_REJECTED", keysForeign.status === 403, `status=${keysForeign.status}`);
const keysDeleteForeign = await apiKeysDelete(
  new Request("https://www.spiralid.com/api/admin/api-keys", {
    method: "DELETE",
    headers: { origin: FOREIGN, "content-type": "application/json" },
    body: JSON.stringify({ id: "x" }),
  }),
);
check("P2-1: admin api-keys DELETE with foreign Origin -> 403", keysDeleteForeign.status === 403, `status=${keysDeleteForeign.status}`);
const guildGetForeign = await guildPlanGet(
  new Request("https://www.spiralid.com/api/admin/guild-plan", {
    method: "GET",
    headers: { origin: FOREIGN },
  }),
);
check(
  "P2-1: admin GETs are reads — no origin guard (404 = admin gate, not 403)",
  guildGetForeign.status !== 403,
  `status=${guildGetForeign.status}`,
);

// ---------- P2-2: Connect logout is POST + revokes all tokens ----------
const { GET: logoutGet, POST: logoutPost } = await import("../app/api/connect/logout/route");
const logoutGetRes = await logoutGet();
const logoutGetJson = await jsonOf(logoutGetRes);
check(
  "P2-2: Connect logout GET -> 405 METHOD_NOT_ALLOWED",
  logoutGetRes.status === 405 && logoutGetJson?.error?.code === "METHOD_NOT_ALLOWED",
  `status=${logoutGetRes.status} code=${logoutGetJson?.error?.code}`,
);
const logoutForeign = await logoutPost(
  new Request("https://www.spiralid.com/api/connect/logout", {
    method: "POST",
    headers: { origin: FOREIGN, "content-type": "application/json" },
    body: JSON.stringify({}),
  }),
);
check("P2-2: Connect logout POST with foreign Origin -> 403 CSRF_REJECTED", logoutForeign.status === 403, `status=${logoutForeign.status}`);
const logoutNoOrigin = await logoutPost(
  new Request("https://www.spiralid.com/api/connect/logout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  }),
);
check("P2-2: Connect logout POST with missing Origin -> 403", logoutNoOrigin.status === 403, `status=${logoutNoOrigin.status}`);

// Lib level: revoke-all-tokens without client_id, across clients.
// Two clients, one pass + one identity; a second user must be untouched.
const {
  __resetConnectStoreForTests,
  connectSubjectForIdentity,
  connectSubjectForPass,
  ensureConnectSchema,
  getConnectClient,
  issueTokens,
  refreshTokens,
  registerConnectClient,
  revokeAllRefreshTokensForUser,
} = await import("../lib/connect-server");
await __resetConnectStoreForTests();
await ensureConnectSchema();
await registerConnectClient({
  clientId: "second-test-client",
  redirectUris: ["https://app.example.com/connect/callback"],
  isPublic: true,
});
const clientIds = (await getConnectClient("second-test-client")) !== null;
check("P2-2: second client registered for the cross-client test", clientIds);
const passId = "spiral_testpass_logout";
const identityId = "test-identity-logout";
const otherPassId = "spiral_testpass_other";
const profile = { verifiedHuman: true, basicVerified: true, scoreBand: "75-100" as const, handle: "@demo", authTime: 1_700_000_000 };
const demoClientId = (await import("../lib/connect-server")).DEMO_CLIENT_ID;
const tokenA = await issueTokens({
  subject: connectSubjectForPass(passId, demoClientId),
  clientId: demoClientId,
  scopes: ["openid"],
  nonce: null,
  profile,
});
const tokenB = await issueTokens({
  subject: connectSubjectForPass(passId, "second-test-client"),
  clientId: "second-test-client",
  scopes: ["openid"],
  nonce: null,
  profile,
});
const tokenId = await issueTokens({
  subject: connectSubjectForIdentity(identityId, demoClientId),
  clientId: demoClientId,
  scopes: ["openid"],
  nonce: null,
  profile,
});
const tokenOther = await issueTokens({
  subject: connectSubjectForPass(otherPassId, demoClientId),
  clientId: demoClientId,
  scopes: ["openid"],
  nonce: null,
  profile,
});
const revoked = await revokeAllRefreshTokensForUser({ passId, identityId });
check("P2-2: revoke-all-tokens without client_id revokes every client + identity token", revoked >= 3, `revoked=${revoked}`);
await expectThrow("P2-2: pass refresh token (client A) dead after logout", () => refreshTokens(tokenA.refresh_token, demoClientId), "invalid_grant");
await expectThrow("P2-2: pass refresh token (client B) dead after logout", () => refreshTokens(tokenB.refresh_token, "second-test-client"), "invalid_grant");
await expectThrow("P2-2: identity refresh token dead after logout", () => refreshTokens(tokenId.refresh_token, demoClientId), "invalid_grant");
const otherRefreshed = await refreshTokens(tokenOther.refresh_token, demoClientId);
check("P2-2: another user's refresh token still works (revocation is per-user)", Boolean(otherRefreshed.refresh_token));
const revokedNone = await revokeAllRefreshTokensForUser({ passId: null, identityId: null });
check("P2-2: revoke-all with no pass and no identity revokes nothing", revokedNone === 0, `revoked=${revokedNone}`);

const raceTokens = await issueTokens({
  subject: connectSubjectForPass("spiral_testpass_race", demoClientId),
  clientId: demoClientId,
  scopes: ["openid"],
  nonce: null,
  profile,
});
const raced = await Promise.allSettled([
  refreshTokens(raceTokens.refresh_token, demoClientId),
  refreshTokens(raceTokens.refresh_token, demoClientId),
]);
const raceWins = raced.filter((result) => result.status === "fulfilled").length;
check("refresh rotation: concurrent reuse mints at most once", raceWins <= 1, `wins=${raceWins}`);
await expectThrow("refresh rotation: reused token stays dead after the race", () => refreshTokens(raceTokens.refresh_token, demoClientId), "invalid_grant");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
