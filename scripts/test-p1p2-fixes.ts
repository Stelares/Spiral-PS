/**
 * P1/P2 fix checks (audit 2026-12-18) — pure logic + no-DB behaviour.
 * No database, no network, no secrets. DB-backed paths (reserve slot,
 * revocation, fresh-score recompute) are exercised only for their
 * no-DB fail behaviour; the SQL itself is covered by inspection +
 * the conditional/advisory-lock design in lib/plans.ts.
 *
 * Run: bun scripts/test-p1p2-fixes.ts
 */
import { spawnSync } from "node:child_process";
import { createHmac, createPrivateKey, hkdfSync } from "node:crypto";
import { SignJWT } from "jose";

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
setNodeEnv("test");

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

const DAY = 24 * 60 * 60 * 1000;

/** NODE_ENV is read-only in @types/node — assign via a cast. */
function setNodeEnv(value: string) {
  (process.env as Record<string, string | undefined>).NODE_ENV = value;
}

// ---------- P1-3: DB TLS verified by default ----------
const { dbTlsConfig } = await import("../lib/db");
check("db tls: localhost has no TLS", dbTlsConfig("postgres://u:p@localhost:5432/db") === undefined);
check(
  "db tls: remote defaults to verified",
  dbTlsConfig("postgres://u:p@db.example.com:5432/db")?.rejectUnauthorized === true,
);
process.env.SPIRALID_DB_CA_CERT = "-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----";
check(
  "db tls: provider CA is passed through",
  dbTlsConfig("postgres://u:p@db.example.com:5432/db")?.ca === process.env.SPIRALID_DB_CA_CERT,
);
delete process.env.SPIRALID_DB_CA_CERT;
setNodeEnv("production");
process.env.SPIRALID_DB_TLS_VERIFY = "0";
check(
  "db tls: opt-out ignored in production (still verified)",
  dbTlsConfig("postgres://u:p@db.example.com:5432/db")?.rejectUnauthorized === true,
);
setNodeEnv("development");
check(
  "db tls: opt-out works outside production (dev only)",
  dbTlsConfig("postgres://u:p@db.example.com:5432/db")?.rejectUnauthorized === false,
);
delete process.env.SPIRALID_DB_TLS_VERIFY;
setNodeEnv("test");

// ---------- P1-4: session rotation / jti ----------
const {
  SESSION_ROTATION_INTERVAL_SECONDS,
  SESSION_JTI_REQUIRED_AFTER_MS,
  sessionNeedsRotation,
  sessionJtiRequired,
} = await import("../lib/session");
check("rotation interval is 7 days", SESSION_ROTATION_INTERVAL_SECONDS === 7 * 24 * 60 * 60);
const now = Date.now();
check("session needs rotation after 7 days", sessionNeedsRotation(now - 8 * DAY, now));
check("session does not need rotation after 1 day", !sessionNeedsRotation(now - 1 * DAY, now));
check(
  "jti not required for pre-cutoff tokens (grandfathered)",
  !sessionJtiRequired(SESSION_JTI_REQUIRED_AFTER_MS - 1),
);
check(
  "jti required for tokens minted at/after cutoff",
  sessionJtiRequired(SESSION_JTI_REQUIRED_AFTER_MS),
);
const { revokeAllSessions } = await import("../lib/session");
check("revoke-all without DB returns false (nothing recorded)", (await revokeAllSessions("0xabc")) === false);

// ---------- P1-7: score freshness ----------
const { SCORE_FRESHNESS_DAYS, isScoreStale } = await import("../lib/discord");
check("score freshness window is 7 days", SCORE_FRESHNESS_DAYS === 7);
check("missing score timestamp is stale", isScoreStale(null, now));
check("8-day-old score is stale", isScoreStale(new Date(now - 8 * DAY), now));
check("1-day-old score is fresh", !isScoreStale(new Date(now - 1 * DAY), now));
const { getFreshPassScore } = await import("../lib/discord");
check("fresh score without DB returns null", (await getFreshPassScore("spiral_test")) === null);

// ---------- P2-9: pass revalidation ----------
const { PASS_REVALIDATION_DAYS, passNeedsRevalidation } = await import("../lib/pass");
check("revalidation window is 90 days", PASS_REVALIDATION_DAYS === 90);
check("91-day-old pass needs revalidation", passNeedsRevalidation(new Date(now - 91 * DAY), now));
check("10-day-old pass does not", !passNeedsRevalidation(new Date(now - 10 * DAY), now));
check("missing score date needs revalidation", passNeedsRevalidation(null, now));

// ---------- P2-1: free-cap month bucket ----------
const { freeGrantMonthKey, reserveFreeGrantSlot } = await import("../lib/plans");
check("free month key is UTC month start", freeGrantMonthKey(new Date("2026-12-18T10:00:00Z")) === "2026-12-01");
check(
  "reserve slot without DB fails closed (false)",
  (await reserveFreeGrantSlot("123", "456")) === false,
);

// ---------- P1-5: credential signing separation + legacy verify-only ----------
process.env.SPIRALID_CREDENTIAL_SIGNING_KEY = "test-dedicated-credential-secret";
process.env.SESSION_SECRET = "test-session-secret-not-production";
process.env.SPIRAL_ID_SECRET = "test-legacy-secret-not-production";
delete process.env.SPIRALID_LEGACY_SECRETS;
const { issueCredential, verifyCredential, isCredentialRevoked, revokeCredential } = await import(
  "../lib/credential"
);
const passId = "spiral_0123456789abcdef0123456789abcdef";
const issued = await issueCredential({ passId, score: 0.92, isVerified: true, audience: "my-discord" });
check("credential issued with dedicated key", issued.credential.split(".").length === 3);
const verified = await verifyCredential(issued.credential, "my-discord");
check("dedicated-key credential verifies", verified.payload.verifiedHuman === true);

// Craft a token signed with a legacy key the way pre-rebuild code did.
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
async function signWithSecret(secret: string): Promise<string> {
  const seed = Buffer.from(hkdfSync("sha256", secret, "spiral-id", "credential-signing-ed25519-v1", 32));
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
  return new SignJWT({ verifiedHuman: true, scoreBand: "75-100" })
    .setProtectedHeader({ alg: "EdDSA", typ: "JWT" })
    .setIssuer("https://www.spiralid.com")
    .setAudience("my-discord")
    .setSubject("legacy-subject")
    .setJti("legacy-jti-1")
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
    .sign(privateKey);
}
const sessionSigned = await signWithSecret(process.env.SESSION_SECRET);
let sessionVerifies = false;
try {
  await verifyCredential(sessionSigned, "my-discord");
  sessionVerifies = true;
} catch {
  sessionVerifies = false;
}
check("pre-rebuild SESSION_SECRET credential still verifies (verify-only)", sessionVerifies);
const legacySigned = await signWithSecret(process.env.SPIRAL_ID_SECRET);
let legacyVerifies = false;
try {
  await verifyCredential(legacySigned, "my-discord");
  legacyVerifies = true;
} catch {
  legacyVerifies = false;
}
check("SPIRAL_ID_SECRET credential verifies while grace is on", legacyVerifies);
process.env.SPIRALID_LEGACY_SECRETS = "0";
let legacyBlocked = false;
try {
  await verifyCredential(legacySigned, "my-discord");
} catch {
  legacyBlocked = true;
}
check("SPIRAL_ID_SECRET credential rejected with SPIRALID_LEGACY_SECRETS=0", legacyBlocked);
delete process.env.SPIRALID_LEGACY_SECRETS;
check("credential revocation without DB returns false", (await isCredentialRevoked("some-jti")) === false);
check("revoke credential without DB returns false", (await revokeCredential("some-jti")) === false);

// ---------- P1-5: crypto legacy decrypt-only ----------
const { encryptField, decryptField } = await import("../lib/crypto");
delete process.env.SPIRALID_ENCRYPTION_KEY;
delete process.env.SPIRALID_ENCRYPTION_KEY_PREVIOUS;
delete process.env.SESSION_SECRET;
process.env.SPIRAL_ID_SECRET = "test-legacy-secret-not-production";
const legacyCipher = encryptField("nonce-legacy-value");
process.env.SPIRALID_ENCRYPTION_KEY = "test-dedicated-encryption-key";
process.env.SESSION_SECRET = "test-session-secret-not-production";
check("legacy ciphertext decrypts with dedicated key + grace on", decryptField(legacyCipher) === "nonce-legacy-value");
process.env.SPIRALID_LEGACY_SECRETS = "0";
let legacyDecryptBlocked = false;
try {
  decryptField(legacyCipher);
} catch {
  legacyDecryptBlocked = true;
}
check("legacy ciphertext undecryptable with SPIRALID_LEGACY_SECRETS=0", legacyDecryptBlocked);
delete process.env.SPIRALID_LEGACY_SECRETS;
// New encryption uses the dedicated key, not the legacy secret.
const freshCipher = encryptField("fresh-value");
delete process.env.SPIRAL_ID_SECRET;
check("fresh ciphertext decrypts without legacy secret present", decryptField(freshCipher) === "fresh-value");

// ---------- P2-5: legacy API key still works, with deprecation path ----------
process.env.SPIRALID_API_KEY = "legacy-test-key";
const { hasApiKey } = await import("../lib/http");
const req = new Request("https://www.spiralid.com/api/verify/0xabc", {
  headers: { "x-api-key": "legacy-test-key" },
});
check("legacy SPIRALID_API_KEY still authenticates (deprecated, not broken)", hasApiKey(req));
const wrongReq = new Request("https://www.spiralid.com/api/verify/0xabc", {
  headers: { "x-api-key": "nope" },
});
check("wrong legacy key rejected", !hasApiKey(wrongReq));

// ---------- P1-6: webhook returns 500 on fulfillment failure ----------
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret";
const webhookBody = JSON.stringify({
  type: "checkout.session.completed",
  data: {
    object: {
      id: "cs_test_123",
      metadata: { spiral_plan: "community" },
      customer_details: { email: "buyer@example.com" },
    },
  },
});
const ts = String(Math.floor(Date.now() / 1000));
const sig = createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET)
  .update(`${ts}.${webhookBody}`, "utf8")
  .digest("hex");
const { POST: webhookPost } = await import("../app/api/stripe/webhook/route");
const webhookRes = await webhookPost(
  new Request("https://www.spiralid.com/api/stripe/webhook", {
    method: "POST",
    headers: { "stripe-signature": `t=${ts},v1=${sig}` },
    body: webhookBody,
  }),
);
const webhookJson = (await webhookRes.json()) as { error?: { code?: string } };
check(
  "webhook fulfillment failure (no DB) returns 500, not 200",
  webhookRes.status === 500 && webhookJson.error?.code === "FULFILLMENT_FAILED",
  `status=${webhookRes.status} code=${webhookJson.error?.code}`,
);
const unknownBody = JSON.stringify({ type: "invoice.paid", data: { object: {} } });
const unknownSig = createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET)
  .update(`${ts}.${unknownBody}`, "utf8")
  .digest("hex");
const unknownRes = await webhookPost(
  new Request("https://www.spiralid.com/api/stripe/webhook", {
    method: "POST",
    headers: { "stripe-signature": `t=${ts},v1=${unknownSig}` },
    body: unknownBody,
  }),
);
check("webhook unknown event type still returns 200", unknownRes.status === 200);

// ---------- P1-5: production fail-closed (child process, real NODE_ENV) ----------
const prodCheck = spawnSync(
  "bun",
  [
    "-e",
    `const { issueCredential } = await import("/home/hatch/workspace/spiral-id-v2/lib/credential.ts");
     try {
       await issueCredential({ passId: "spiral_0123456789abcdef0123456789abcdef", score: 0.9, isVerified: true, audience: "x" });
       console.log("NO_THROW");
     } catch (e) { console.log("THREW:" + e.message); }`,
  ],
  {
    env: {
      ...process.env,
      NODE_ENV: "production",
      SESSION_SECRET: "test-session-secret-not-production",
      SPIRALID_CREDENTIAL_SIGNING_KEY: "",
    },
  },
);
const prodOut = prodCheck.stdout.toString();
check(
  "credential signing fails closed in production without dedicated key",
  prodOut.includes("THREW:SPIRALID_CREDENTIAL_SIGNING_KEY is required in production"),
  prodOut.trim(),
);

console.log(`\n${passed} passed, ${failed} failed`);
