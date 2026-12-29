/**
 * /verify loop fix tests (Google-only identity + header Create Account).
 *
 * Run against a local server started with the SAME session secret:
 *   SESSION_SECRET=test-verify-identity-secret bun run dev
 *   SESSION_SECRET=test-verify-identity-secret bun scripts/test-verify-identity.ts
 *
 * (P2-11, 2026-12-28: the dev server no longer falls back to a dev
 * literal — SESSION_SECRET is required on both sides now, so plain
 * `bun run dev` without it refuses session work.)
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
 *  6. /verify anonymous shows the wallet-free card (VerifyWithoutWallet):
 *     Google button (start link with next=/verify when configured,
 *     honest disabled state when not) + "Continue with Passkey" +
 *     "Create one" link with return=/verify.
 *  7. /verify anonymous copy no longer promises a human check "below"
 *     that does not exist for anonymous visitors.
 *  8. /verify with a Google-only identity does NOT render the
 *     wallet-free card (the human check lives in VerifyFlow then).
 *  9. /auth/sign-in?return=/verify with an identity session redirects
 *     to /verify (the sign-in page allowlists /verify as a post-login
 *     destination for the passkey-signup path).
 * 10. sanitizeNext("/verify") === "/verify": the Google start route
 *     accepts next=/verify and the callback redirects to saved.next.
 * 11. Mobile-first order (Dev order, 2026-12-19): on mobile the
 *     wallet-free card comes BEFORE the wallet card; on desktop the
 *     order stays wallet first. Both cards share one wrapper
 *     (.verify-choices): DOM order is wallet first (checked live),
 *     the visual swap is CSS only — display: contents on desktop,
 *     flex column + order: -1 on the wallet-free card under the
 *     project's 640px mobile breakpoint (checked in globals.css).
 *     No card is duplicated in the DOM.
 *
 * The /api/auth/verify identity branch (link wallet to identity
 * instead of replacing the session) needs a database + live RPC
 * score read, so it is covered by typecheck + a real-account test
 * on the device, not here.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { signSessionToken } from "../lib/session";

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = process.env.SESSION_SECRET;
if (!SECRET) {
  console.error("Set SESSION_SECRET (same value as the dev server) before running this script.");
  process.exit(1);
}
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

const WALLETFREE_LABEL = 'aria-label="Verify without a wallet with Google or passkey"';

await check("/verify anonymous shows the wallet-free card with both buttons", async () => {
  const res = await get("/verify");
  assert(res.status === 200, `expected 200, got ${res.status}`);
  assert(res.text.includes(WALLETFREE_LABEL), "wallet-free card did not render for anonymous visitor");
  assert(res.text.includes("Continue with Passkey"), "passkey button missing from wallet-free card");
  // Google: start link with next=/verify when configured, honest
  // disabled state when not (local env has no Google client id).
  const hasGoogleLink = res.text.includes("/api/auth/oidc/google/start?next=/verify");
  const hasGoogleDisabled = res.text.includes("Continue with Google — not configured yet");
  assert(hasGoogleLink || hasGoogleDisabled, "neither Google state rendered in wallet-free card");
  // "Create one" (passkey signup) carries the return to /verify.
  assert(res.text.includes("return=/verify"), "passkey-signup link missing return=/verify");
});

await check("/verify anonymous copy does not promise a human check below", async () => {
  const res = await get("/verify");
  assert(res.status === 200, `expected 200, got ${res.status}`);
  // Rendered markup only: the RSC payload carries the whole dictionary.
  const rendered = res.text.replace(/<script[\s\S]*?<\/script>/g, "");
  assert(!rendered.includes("take the human check below"), "stale copy still promises a human check below");
});

await check("/verify with Google-only identity does NOT render the wallet-free card", async () => {
  const res = await get("/verify", googleToken);
  assert(res.status === 200, `expected 200, got ${res.status}`);
  assert(!res.text.includes(WALLETFREE_LABEL), "wallet-free card should not render for signed-in sessions");
});

await check("/auth/sign-in?return=/verify with identity session redirects to /verify", async () => {
  const res = await get("/auth/sign-in?return=/verify", googleToken);
  assert(res.status >= 300 && res.status < 400, `expected redirect, got ${res.status}`);
  assert(res.location === "/verify", `redirect went to ${res.location}`);
});

await check("sanitizeNext accepts /verify as a Google return", async () => {
  const { sanitizeNext } = await import("../lib/oidc");
  assert(sanitizeNext("/verify") === "/verify", "sanitizeNext rejected /verify");
  assert(sanitizeNext("/api/auth/me") === undefined, "sanitizeNext must reject /api/ paths");
  assert(sanitizeNext("https://evil.example.com/verify") === undefined, "sanitizeNext must reject absolute URLs");
});

await check("mobile-first order: wallet-free card first on mobile, wallet first on desktop", async () => {
  // DOM order stays wallet first (desktop behavior); the mobile swap
  // is CSS only. The live HTML proves the DOM order; the stylesheet
  // proves the visual order per viewport.
  const res = await get("/verify");
  assert(res.status === 200, `expected 200, got ${res.status}`);
  const walletPos = res.text.indexOf("Get your Spiral Pass");
  const freePos = res.text.indexOf(WALLETFREE_LABEL);
  assert(walletPos !== -1 && freePos !== -1, "one of the two /verify cards did not render");
  assert(walletPos < freePos, "DOM order changed: wallet card must come first in the DOM");
  assert(res.text.split(WALLETFREE_LABEL).length - 1 === 1, "wallet-free card rendered more than once");

  const pageSrc = readFileSync(join(ROOT, "app", "verify", "page.tsx"), "utf8");
  const wrapPos = pageSrc.indexOf('<div className="verify-choices">');
  const flowPos = pageSrc.indexOf("<VerifyFlow");
  const freeRenderPos = pageSrc.indexOf("<VerifyWithoutWallet />");
  assert(wrapPos !== -1, ".verify-choices wrapper missing from app/verify/page.tsx");
  assert(wrapPos < flowPos && flowPos < freeRenderPos, "both cards must render inside the .verify-choices wrapper");

  const componentSrc = readFileSync(join(ROOT, "components", "VerifyWithoutWallet.tsx"), "utf8");
  assert(
    componentSrc.includes('className="card feature-card verify-without-wallet"'),
    "wallet-free card is missing the verify-without-wallet hook class",
  );

  const css = readFileSync(join(ROOT, "app", "globals.css"), "utf8");
  assert(
    /\.verify-choices\s*\{\s*display:\s*contents;\s*\}/.test(css),
    "desktop rule missing: .verify-choices must be display: contents (layout identical to today)",
  );
  assert(
    /@media\s*\(max-width:\s*640px\)\s*\{\s*\.verify-choices\s*\{[^}]*display:\s*flex[^}]*\}\s*\.verify-choices\s*>\s*\.verify-without-wallet\s*\{[^}]*order:\s*-1[^}]*\}/.test(css),
    "mobile rule missing: under max-width: 640px the wrapper must be flex column with .verify-without-wallet order: -1",
  );
});

console.log(`\ntest-verify-identity: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
