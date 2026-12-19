/**
 * /verify loop fix tests (Google-only identity + header Create Account).
 *
 * Run against a local server started with the SAME session secret:
 *   SESSION_SECRET=test-verify-identity-secret bun run dev
 *   SESSION_SECRET=test-verify-identity-secret bun scripts/test-verify-identity.ts
 *
 * (Without SESSION_SECRET the dev server falls back to
 * "dev-fallback-secret-not-for-production"; the script defaults to
 * the same fallback when SESSION_SECRET is unset, so plain
 * `bun run dev` + `bun scripts/test-verify-identity.ts` also works.)
 *
 * Checks, over real HTTP against the running app:
 *  1. /verify anonymous -> 200, VerifyFlow renders.
 *  2. /verify with a Google-only identity session (no wallet) -> 200,
 *     VerifyFlow renders (was: redirect to the dashboard, which
 *     showed the empty home-like state with Get Verified -> loop).
 *  3. /verify with a wallet session -> redirect to app.spiralid.com
 *     (auto-login still works for verified wallets).
 *  4. Home HTML has exactly one "/sign-in?mode=create" link (the
 *     footer). The header no longer renders Create Account while
 *     logged in — before the fix the header NAV added a second one.
 *  5. /api/auth/me reflects the minted sessions (identityId for the
 *     Google-only token, masked wallet for the wallet token).
 *
 * The /api/auth/verify identity branch (link wallet to identity
 * instead of replacing the session) needs a database + live RPC
 * score read, so it is covered by typecheck + a real-account test
 * on the device, not here.
 */
import { signSessionToken } from "../lib/session";

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000";
const SECRET = process.env.SESSION_SECRET ?? "dev-fallback-secret-not-for-production";
const secretKey = new TextEncoder().encode(SECRET);

const GOOGLE_IDENTITY = "test-identity-google-only";
const WALLET = "0x1234567890abcdef1234567890abcdef12345678";

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function assert(cond: unknown, label: string): asserts cond {
  if (!cond) throw new Error(label);
}

async function mintGoogleOnlyToken(): Promise<string> {
  return signSessionToken(
    { address: "", createdAt: Date.now(), identityId: GOOGLE_IDENTITY, methods: ["google"] },
    secretKey,
  );
}

async function mintWalletToken(): Promise<string> {
  return signSessionToken(
    { address: WALLET, createdAt: Date.now(), methods: ["wallet"] },
    secretKey,
  );
}

async function get(path: string, cookie?: string): Promise<{ status: number; location: string | null; text: string }> {
  const res = await fetch(`${BASE}${path}`, {
    redirect: "manual",
    headers: cookie ? { Cookie: `spiral-session=${cookie}` } : {},
  });
  return { status: res.status, location: res.headers.get("location"), text: await res.text() };
}

// Server up? Fail fast with the exact command to run. Any HTTP
// response counts as up: /api/health is 503 locally when no database
// is configured (database: down), which is expected here.
try {
  await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5_000) });
} catch {
  console.log("FAIL - local server is not up. Start it first:");
  console.log("  SESSION_SECRET=test-verify-identity-secret bun run dev");
  console.log("  SESSION_SECRET=test-verify-identity-secret bun scripts/test-verify-identity.ts");
  process.exit(1);
}

const googleToken = await mintGoogleOnlyToken();
const walletToken = await mintWalletToken();

await check("/verify anonymous renders VerifyFlow", async () => {
  const res = await get("/verify");
  assert(res.status === 200, `expected 200, got ${res.status}`);
  assert(res.text.includes("Get your Spiral Pass"), "VerifyFlow did not render");
});

await check("/verify with Google-only identity does NOT redirect", async () => {
  const res = await get("/verify", googleToken);
  assert(res.status === 200, `expected 200, got ${res.status} (location: ${res.location})`);
  assert(res.text.includes("Get your Spiral Pass"), "VerifyFlow did not render for identity session");
});

await check("/verify with wallet session still redirects to dashboard", async () => {
  const res = await get("/verify", walletToken);
  assert(res.status >= 300 && res.status < 400, `expected redirect, got ${res.status}`);
  assert(res.location?.includes("app.spiralid.com"), `redirect went to ${res.location}`);
});

await check("home has exactly one Create Account link (footer only)", async () => {
  const res = await get("/");
  assert(res.status === 200, `expected 200, got ${res.status}`);
  // Count rendered anchors only: the RSC flight payload repeats the
  // footer href in escaped JSON, so a raw substring count is 2 even
  // when only the footer renders the link.
  const count = res.text.split('<a href="/sign-in?mode=create"').length - 1;
  assert(count === 1, `expected 1 rendered Create Account link, got ${count}`);
});

await check("/api/auth/me reports the Google-only identity", async () => {
  const res = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: `spiral-session=${googleToken}` } });
  const json = await res.json().catch(() => null);
  assert(json?.data?.session?.identityId === GOOGLE_IDENTITY, "identityId missing from /api/auth/me");
  assert(!json?.data?.session?.maskedWallet, "Google-only session should have no masked wallet");
});

await check("/api/auth/me reports the wallet session", async () => {
  const res = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: `spiral-session=${walletToken}` } });
  const json = await res.json().catch(() => null);
  assert(typeof json?.data?.session?.maskedWallet === "string", "maskedWallet missing from /api/auth/me");
  assert(!json?.data?.session?.identityId, "wallet-only session should have no identityId");
});

console.log(`\ntest-verify-identity: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
