/**
 * Admin gate test (audit item 31) — proves /admin and /api/admin/*
 * answer 404 to everyone except the allowlisted owner identity.
 *
 *   bun scripts/test-admin-auth.ts
 *
 * Spins up a local `next dev` server on port 3199 with a throwaway
 * SESSION_SECRET and SPIRALID_ADMIN_IDENTITY_ID, no database, and
 * mints real session tokens with lib/session.ts signSessionToken:
 *   1. no session            -> GET /admin 404, GET /api/admin/usage 404
 *   2. session, other identity -> GET /admin 404, GET /api/admin/usage 404
 *   3. session, allowlisted identity -> GET /admin 200,
 *      GET /api/admin/usage 503 (gate passed; no database configured)
 *   4. POST /api/admin/guild-plan without an Origin header -> 403
 *      CSRF_REJECTED (P2-1, 2026-12-28: admin POSTs have a CSRF
 *      origin guard). Node fetch sends no Origin by default, so the
 *      no-Origin case is what an unguarded cross-site POST looks
 *      like. (Same-origin Origin + no session -> 404 is covered at
 *      handler level in test-session-security-2026-12-28.ts.)
 *
 * Local only: the server binds to 127.0.0.1, DATABASE_URL and the
 * other pool env names are blanked so no production database is
 * touched, and nothing is deployed.
 */
import { spawn, type Subprocess } from "bun";

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_SECRET = "test-admin-secret-not-for-production";
const ADMIN_IDENTITY = "admin-test-identity";
const OTHER_IDENTITY = "someone-else-identity";

process.env.SESSION_SECRET = TEST_SECRET;
process.env.SPIRALID_ADMIN_IDENTITY_ID = ADMIN_IDENTITY;

const { signSessionToken } = await import("../lib/session");

let failures = 0;
function check(label: string, actual: number, expected: number) {
  const ok = actual === expected;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}: got ${actual}, want ${expected}`);
}

let server: Subprocess | null = null;
try {
  server = spawn(["bun", "x", "next", "dev", "-p", String(PORT), "--hostname", "127.0.0.1"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: {
      ...process.env,
      SESSION_SECRET: TEST_SECRET,
      SPIRALID_ADMIN_IDENTITY_ID: ADMIN_IDENTITY,
      // No database anywhere near this test.
      DATABASE_URL: "",
      POSTGRES_PRISMA_URL: "",
      POSTGRES_URL: "",
      DATABASE_URL_UNPOOLED: "",
      POSTGRES_URL_NON_POOLING: "",
    },
    stdout: "ignore",
    stderr: "ignore",
  });

  // Wait until the dev server answers (compile of the first page
  // can take a while on a cold start).
  const deadline = Date.now() + 120_000;
  let up = false;
  while (Date.now() < deadline) {
    try {
      const probe = await fetch(`${BASE}/admin`);
      // Any HTTP response means the server is up (404 here is the
      // expected no-session answer, checked again below).
      if (probe.status > 0) {
        up = true;
        break;
      }
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(1000);
  }
  if (!up) {
    console.error("FAIL dev server did not come up within 120s");
    process.exit(1);
  }

  const address = "0x0000000000000000000000000000000000000001";
  const mint = (identityId: string) =>
    signSessionToken({ address, createdAt: Date.now(), identityId, methods: ["wallet"] });
  const adminToken = await mint(ADMIN_IDENTITY);
  const otherToken = await mint(OTHER_IDENTITY);
  const cookie = (token: string) => ({ Cookie: `spiral-session=${token}` });

  // 1. No session.
  check("no session -> GET /admin", (await fetch(`${BASE}/admin`)).status, 404);
  check("no session -> GET /api/admin/usage", (await fetch(`${BASE}/api/admin/usage`)).status, 404);
  // P2-1: no Origin header -> 403 CSRF_REJECTED (guard runs before
  // the admin gate). A same-origin Origin + no session -> 404 (the
  // gate) is covered at handler level in
  // test-session-security-2026-12-28.ts — node fetch cannot set the
  // Origin header (forbidden header name), so it cannot be driven
  // over live HTTP from this script.
  check(
    "no session -> POST /api/admin/guild-plan (no Origin)",
    (await fetch(`${BASE}/api/admin/guild-plan`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status,
    403,
  );

  // 2. Session with a different identity.
  check(
    "other identity -> GET /admin",
    (await fetch(`${BASE}/admin`, { headers: cookie(otherToken) })).status,
    404,
  );
  check(
    "other identity -> GET /api/admin/usage",
    (await fetch(`${BASE}/api/admin/usage`, { headers: cookie(otherToken) })).status,
    404,
  );

  // 3. Session with the allowlisted identity. 200 on the page; the
  // usage route answers 503 because the gate passed and there is
  // no database in this test — that 503 IS the proof the gate let
  // the owner through (a denied request would be 404).
  check(
    "allowlisted identity -> GET /admin",
    (await fetch(`${BASE}/admin`, { headers: cookie(adminToken) })).status,
    200,
  );
  check(
    "allowlisted identity -> GET /api/admin/usage",
    (await fetch(`${BASE}/api/admin/usage`, { headers: cookie(adminToken) })).status,
    503,
  );
} finally {
  server?.kill();
}

if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("Admin auth: all checks passed");
process.exit(0);
