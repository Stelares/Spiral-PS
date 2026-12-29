/**
 * P2-5 / P2-6 / P2-11 checks (audit 2026-12-28).
 *
 * - P2-5: recovery-code step-up window (session age < 15 min) and
 *   pepper selection for the recovery-code HMAC.
 * - P2-6: covered in depth by scripts/test-oidc.ts (single-use
 *   store, HKDF state key, single client-secret send); this file
 *   covers the shared pieces that live in lib/session.ts.
 * - P2-11: SESSION_SECRET / field-encryption throw unconditionally
 *   when the secret is absent — no dev-fallback literal anywhere.
 *
 * Pure + env-manipulation only: no database, no network, no server.
 * Run: bun scripts/test-p2-5-p2-6-p2-11.ts
 */
export {};

// --- env: deterministic, no production DB, no real secrets. ---
for (const name of [
  "DATABASE_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
  "SPIRALID_ENCRYPTION_KEY",
  "SPIRALID_ENCRYPTION_KEY_PREVIOUS",
  "SPIRAL_ID_SECRET",
  "SPIRALID_RECOVERY_CODE_PEPPER",
  "SPIRALID_RECOVERY_CODE_PEPPER_PREVIOUS",
]) {
  delete process.env[name];
}
(process.env as Record<string, string | undefined>).NODE_ENV = "test";

const {
  hashRecoveryCode,
  hashRecoveryCodeLegacy,
  RECOVERY_CODE_TTL_MS,
} = await import("../lib/auth-identity");
const {
  isSessionConfigured,
  parseSessionToken,
  SESSION_RECENT_AUTH_MS,
  sessionIsRecentlyAuthenticated,
  signSessionToken,
} = await import("../lib/session");
const { decryptField, encryptField } = await import("../lib/crypto");

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean) {
  console.log(`${cond ? "ok" : "FAIL"} - ${name}`);
  if (cond) passed++;
  else {
    failed++;
    process.exitCode = 1;
  }
}

// --- P2-5: recent-auth window (15 min) ---------------------------------------
check("recent-auth window is 15 minutes", SESSION_RECENT_AUTH_MS === 15 * 60_000);
{
  const now = Date.now();
  check("fresh session is recently authenticated", sessionIsRecentlyAuthenticated(now, now) === true);
  check("14-minute-old session is recently authenticated",
    sessionIsRecentlyAuthenticated(now - 14 * 60_000, now) === true);
  check("15-minute-old session is NOT recently authenticated",
    sessionIsRecentlyAuthenticated(now - 15 * 60_000, now) === false);
  check("16-minute-old session is NOT recently authenticated",
    sessionIsRecentlyAuthenticated(now - 16 * 60_000, now) === false);
  check("future-dated session is NOT recently authenticated",
    sessionIsRecentlyAuthenticated(now + 60_000, now) === false);
  check("zero createdAt is NOT recently authenticated",
    sessionIsRecentlyAuthenticated(0, now) === false);
}

// --- P2-5: recovery-code pepper selection ------------------------------------
{
  process.env.SESSION_SECRET = "test-session-secret-for-pepper";
  const withSessionSecret = hashRecoveryCode("aaaa-bbbb-cccc-dddd-eeee-ffff-0000-1111");
  check("HMAC hash differs from the legacy plain hash", withSessionSecret !== hashRecoveryCodeLegacy("aaaa-bbbb-cccc-dddd-eeee-ffff-0000-1111"));
  check("HMAC hash is deterministic", hashRecoveryCode("aaaa-bbbb-cccc-dddd-eeee-ffff-0000-1111") === withSessionSecret);
  process.env.SPIRALID_RECOVERY_CODE_PEPPER = "test-recovery-pepper-a";
  const withPepperA = hashRecoveryCode("aaaa-bbbb-cccc-dddd-eeee-ffff-0000-1111");
  check("dedicated pepper changes the hash (SESSION_SECRET is not the primary)",
    withPepperA !== withSessionSecret);
  process.env.SPIRALID_RECOVERY_CODE_PEPPER = "test-recovery-pepper-b";
  check("rotating the dedicated pepper changes the hash",
    hashRecoveryCode("aaaa-bbbb-cccc-dddd-eeee-ffff-0000-1111") !== withPepperA);
  delete process.env.SPIRALID_RECOVERY_CODE_PEPPER;
  check("removing the pepper falls back to the SESSION_SECRET hash",
    hashRecoveryCode("aaaa-bbbb-cccc-dddd-eeee-ffff-0000-1111") === withSessionSecret);
  check("recovery-code TTL is 1 year", RECOVERY_CODE_TTL_MS === 365 * 24 * 60 * 60_000);
}

// --- P2-11: no secret -> throw, in every environment --------------------------
{
  delete process.env.SESSION_SECRET;
  delete process.env.SPIRALID_ENCRYPTION_KEY;
  delete process.env.SPIRAL_ID_SECRET;
  check("isSessionConfigured is false with no SESSION_SECRET", isSessionConfigured() === false);

  let sessionThrew = false;
  try {
    await signSessionToken({ address: "0xabc", createdAt: Date.now(), methods: ["wallet"] });
  } catch {
    sessionThrew = true;
  }
  check("signSessionToken throws with SESSION_SECRET unset (no dev fallback)", sessionThrew);

  let parseThrew = false;
  try {
    await parseSessionToken("bogus.token.here");
  } catch {
    parseThrew = true;
  }
  check("parseSessionToken throws with SESSION_SECRET unset (no dev fallback)", parseThrew);

  let cryptoThrew = false;
  try {
    encryptField("nonce-value");
  } catch {
    cryptoThrew = true;
  }
  check("encryptField throws with no encryption key or SESSION_SECRET", cryptoThrew);

  // Positive control: with a test secret set, everything works again.
  process.env.SESSION_SECRET = "test-only-p2-11-secret-not-production";
  check("isSessionConfigured is true with SESSION_SECRET set", isSessionConfigured() === true);
  const roundTrip = decryptField(encryptField("nonce-value"));
  check("encrypt/decrypt round-trips with a test secret", roundTrip === "nonce-value");
  const token = await signSessionToken({ address: "", createdAt: Date.now(), identityId: "identity_test", methods: ["google"] });
  const parsed = await parseSessionToken(token);
  check("session token round-trips with a test secret", parsed?.claims.identityId === "identity_test");
}

console.log(`\n${passed} passed, ${failed} failed`);
