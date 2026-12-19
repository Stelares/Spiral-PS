/**
 * Spiral Pass evolution checks (local):
 * - QR payload is the canonical public pass URL only (no wallet, no
 *   exact score, no query/fragment, no credential material).
 * - Trust levels are separated from the score; Advanced needs a ZK
 *   proof on record, never score alone.
 * - Revalidation flags a pass stale after 90 days without a score update.
 * - Credential revocation: non-revoked verifies, wrong audience
 *   rejected, graceful no-DB behaviour in local dev.
 * Run: bun scripts/test-pass-qr.ts
 */
export {};
process.env.SPIRALID_CREDENTIAL_SIGNING_KEY = "test-only-credential-secret-not-production";
// No DATABASE_URL in local dev: revocation checks must fail open gracefully.

const { passQrUrl, parseQrPayload, isMinimalQrPayload, qrPayloadExposes, passQrDataUrl } =
  await import("../lib/pass-qr");
const { trustLevelForPass, passNeedsRevalidation, PASS_REVALIDATION_DAYS, DEMO_PASS } =
  await import("../lib/pass");
const {
  issueCredential,
  verifyCredential,
  isCredentialRevoked,
  revokeCredential,
} = await import("../lib/credential");

let passed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

check("revalidation window is 90 days", PASS_REVALIDATION_DAYS === 90);

// --- QR payload minimality ---
const url = passQrUrl(DEMO_PASS);
check("qr url is the canonical demo pass url", url === "https://www.spiralid.com/@demo", url);
check("qr url exposes only the public pass page", JSON.stringify(qrPayloadExposes(url)) === JSON.stringify(["public-pass-page"]));
check("qr payload is minimal", isMinimalQrPayload(url));
check(
  "qr payload contains no wallet, score or credential material",
  !url.includes("0x") && !url.includes("score") && !url.includes("?") && !url.includes("#"),
  url,
);
const shortCodeUrl = passQrUrl({ id: "spiral_0123456789abcdef0123456789abcdef", handle: null, shortCode: "aB3dE5" });
check("qr url uses short code when no handle", shortCodeUrl === "https://www.spiralid.com/p/aB3dE5", shortCodeUrl);
check("qr url falls back to long id", passQrUrl({ id: "spiral_0123456789abcdef0123456789abcdef", handle: null }) === "https://www.spiralid.com/pass/spiral_0123456789abcdef0123456789abcdef");

check("parse accepts canonical url", parseQrPayload(url).ok === true);
check("parse rejects lookalike host", parseQrPayload("https://www.spiralid.com.evil.com/@demo").ok === false);
check("parse rejects score query param", parseQrPayload("https://www.spiralid.com/@demo?score=92").ok === false);
check("parse rejects wallet in payload", parseQrPayload("https://www.spiralid.com/@demo?wallet=0x742d35Cc6634C0532925a3b844Bc454e4438f44e").ok === false);
check("parse rejects fragment", parseQrPayload("https://www.spiralid.com/@demo#x").ok === false);
check("parse rejects non-url junk", parseQrPayload("hello").ok === false);
check("parse rejects credential jwt payload", parseQrPayload("eyJhbGciOiJFZERTQSJ9.eyJzdWIiOiJ4In0.sig").ok === false);

const dataUrl = await passQrDataUrl(DEMO_PASS);
check("qr image renders as png data url", typeof dataUrl === "string" && dataUrl.startsWith("data:image/png;base64,"));

// --- Trust levels (separated from reputation/score) ---
check("demo pass is verified-human", trustLevelForPass(DEMO_PASS) === "verified-human");
check("verified without zk proof is not advanced", trustLevelForPass({ isVerified: true }) === "verified-human");
check("verified + zk on record is advanced", trustLevelForPass({ ...DEMO_PASS, zkVerified: true }) === "advanced");
check("zk flag without verified is not advanced", trustLevelForPass({ ...DEMO_PASS, isVerified: false, zkVerified: true }) === "unverified");
check("social sealed is community-verified", trustLevelForPass({ isVerified: false, method: "social", socialSealed: true }) === "community-verified");
check("social unsealed is unverified", trustLevelForPass({ isVerified: false, method: "social", socialSealed: false }) === "unverified");
check("unverified wallet pass is unverified", trustLevelForPass({ isVerified: false }) === "unverified");

// --- Revalidation, 90d (P2-9 implementation, reused here) ---
// passNeedsRevalidation: unknown last-update counts as needing a
// recheck (fail-closed), a stale flag is a nudge — never a revocation.
const now = Date.parse("2026-12-18T00:00:00.000Z");
check("fresh score does not need revalidation", passNeedsRevalidation("2026-12-01T00:00:00.000Z", now) === false);
check("score older than 90d needs revalidation", passNeedsRevalidation("2026-09-01T00:00:00.000Z", now) === true);
check("exactly 90d needs revalidation", passNeedsRevalidation("2026-09-19T00:00:00.000Z", now) === true);
check("unknown update time needs revalidation (fail-closed)", passNeedsRevalidation(null, now) === true);
check("invalid date needs revalidation", passNeedsRevalidation("not-a-date", now) === true);

// --- Credential revocation (P2-4 implementation, reused here) ---
// verifyCredential already checks the jti denylist before trusting the
// signature; revoke/isRevoked live in lib/credential.ts and the
// v2_revoked_credentials table lives in lib/db.ts (both by the P1 team).
const issued = await issueCredential({ passId: "spiral_0123456789abcdef0123456789abcdef", score: 0.92, isVerified: true, audience: "my-discord" });
const jti = JSON.parse(Buffer.from(issued.credential.split(".")[1], "base64url").toString("utf8")).jti as string;
check("credential carries a jti", typeof jti === "string" && jti.length > 0);
check("no-db revoke returns false (graceful dev behaviour)", (await revokeCredential(jti, Date.now() + 3600_000)) === false);
check("no-db revocation check returns false", (await isCredentialRevoked(jti)) === false);
const verified = await verifyCredential(issued.credential, "my-discord");
check("non-revoked credential verifies (revocation-aware verify)", verified.payload.verifiedHuman === true);
let wrongAud = false;
try {
  await verifyCredential(issued.credential, "other-community");
} catch {
  wrongAud = true;
}
check("revocation-aware verify still rejects wrong audience", wrongAud);

console.log(`\n${passed} pass-qr checks passed`);
