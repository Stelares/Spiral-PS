/**
 * Signed credential checks (local, throwaway secret):
 * issue -> verify via JWKS public key -> tamper/audience/expiry rejected,
 * pairwise pseudonyms differ per audience, no wallet/pass id/exact score
 * in the payload. Run: bun scripts/test-credential.ts
 */
export {};
process.env.SPIRALID_CREDENTIAL_SIGNING_KEY = "test-only-credential-secret-not-production";

const { issueCredential, credentialJwks, verifyCredential, scoreBand } = await import(
  "../lib/credential"
);
const { createLocalJWKSet, jwtVerify } = await import("jose");

let passed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

check("score bands", scoreBand(0.2) === "below-50" && scoreBand(0.5) === "50-74" && scoreBand(0.9) === "75-100");

const passId = "spiral_0123456789abcdef0123456789abcdef";
const issued = await issueCredential({ passId, score: 0.92, isVerified: true, audience: "my-discord" });
check("credential issued", issued.credential.split(".").length === 3 && issued.scoreBand === "75-100");

const payloadJson = Buffer.from(issued.credential.split(".")[1], "base64url").toString("utf8");
check(
  "payload reveals no wallet, pass id or exact score",
  !payloadJson.includes(passId) && !payloadJson.includes("0x") && !payloadJson.includes("0.92"),
  payloadJson,
);

// Verify offline the way an external community would: JWKS only.
const jwks = await credentialJwks();
check("jwks publishes one Ed25519 public key", jwks.keys.length === 1 && jwks.keys[0].kty === "OKP" && !("d" in jwks.keys[0]));
const { payload } = await jwtVerify(issued.credential, createLocalJWKSet(jwks), {
  issuer: "https://www.spiralid.com",
  audience: "my-discord",
  algorithms: ["EdDSA"],
});
check("jwks verification + claims", payload.verifiedHuman === true && payload.scoreBand === "75-100" && typeof payload.sub === "string");

// Wrong audience must fail.
let wrongAud = false;
try {
  await verifyCredential(issued.credential, "other-community");
} catch {
  wrongAud = true;
}
check("wrong audience rejected", wrongAud);

// Tampered payload must fail.
const [h, p, s] = issued.credential.split(".");
const tamperedPayload = Buffer.from(
  JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url").toString("utf8")), scoreBand: "75-100", verifiedHuman: true, exp: 9999999999 }),
).toString("base64url");
let tampered = false;
try {
  await verifyCredential(`${h}.${tamperedPayload}.${s}`, "my-discord");
} catch {
  tampered = true;
}
check("tampered credential rejected", tampered);

// Pairwise pseudonyms: same audience stable, different audience unlinkable.
const again = await issueCredential({ passId, score: 0.92, isVerified: true, audience: "my-discord" });
const other = await issueCredential({ passId, score: 0.92, isVerified: true, audience: "my-telegram" });
const subOf = (t: string) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString("utf8")).sub;
check("pseudonym stable per audience", subOf(issued.credential) === subOf(again.credential));
check("pseudonym differs across audiences", subOf(issued.credential) !== subOf(other.credential));

// Credential TTL is 30 days (CREDENTIAL_TTL_SECONDS): exp is iat + 30d.
const ttlMs = new Date(issued.expiresAt).getTime() - Date.now();
check("credential TTL is 30 days", Math.abs(ttlMs - 30 * 24 * 60 * 60_000) < 60_000, `${Math.round(ttlMs / 3_600_000)}h`);

// Expired credential (>30d) is rejected: issue as-of 31 days ago, so
// exp is already a day in the past — the verifier rejects on expiry
// alone, no API call, no revocation row needed.
const expiredIssued = await issueCredential({
  passId,
  score: 0.92,
  isVerified: true,
  audience: "my-discord",
  nowMs: Date.now() - 31 * 24 * 60 * 60_000,
});
let expiredRejected = false;
let expiredName = "";
try {
  await verifyCredential(expiredIssued.credential, "my-discord");
} catch (error) {
  expiredRejected = true;
  expiredName = (error as Error).name ?? "";
}
check("credential expired after 30d is rejected", expiredRejected, expiredName);

// --- DB tests (skipped without a database) --------------------------------
// Revocation with a real DB: a revoked credential is rejected by
// verifyCredential EVEN WITH a valid signature — the jti denylist
// is checked before the signature is trusted. Same pattern as
// scripts/test-basic-verification.ts: named skips, cleanup after.
const { getDb } = await import("../lib/db");
const { decodeJwt: decodeJwtDb } = await import("jose");
const { revokeCredential, isCredentialRevoked } = await import("../lib/credential");
const { createHash } = await import("node:crypto");
let skipped = 0;
const dbTestNames = [
  "DB: revoked credential (valid signature) is rejected by verifyCredential",
  "DB: expired revocation row does not block (isCredentialRevoked false)",
];
const db = getDb();
if (!db) {
  for (const name of dbTestNames) {
    skipped++;
    console.log(`skip - ${name} (no database configured)`);
  }
} else {
  const jtiHash = (jti: string) => createHash("sha256").update(jti).digest("hex");
  // 1. Revoke, then verify must reject with "credential revoked".
  const toRevoke = await issueCredential({ passId, score: 0.92, isVerified: true, audience: "my-discord" });
  const revokedJti = (decodeJwtDb(toRevoke.credential).jti ?? "") as string;
  let revokedOk = false;
  try {
    const revoked = await revokeCredential(revokedJti, new Date(toRevoke.expiresAt).getTime());
    const listed = await isCredentialRevoked(revokedJti);
    let rejected = false;
    let message = "";
    try {
      await verifyCredential(toRevoke.credential, "my-discord");
    } catch (error) {
      rejected = true;
      message = (error as Error).message;
    }
    revokedOk = revoked === true && listed === true && rejected && /revoked/.test(message);
  } finally {
    await db.query("DELETE FROM v2_revoked_credentials WHERE jti_hash = $1", [jtiHash(revokedJti)]).catch(() => null);
  }
  check(dbTestNames[0], revokedOk);
  // 2. A revocation row whose expires_at is already past does not
  // block: the credential verifies (rows expire with the credential).
  const staleRevoke = await issueCredential({ passId, score: 0.92, isVerified: true, audience: "my-discord" });
  const staleJti = (decodeJwtDb(staleRevoke.credential).jti ?? "") as string;
  let staleOk = false;
  try {
    await revokeCredential(staleJti, Date.now() - 1000);
    const listed = await isCredentialRevoked(staleJti);
    const verified = await verifyCredential(staleRevoke.credential, "my-discord");
    staleOk = listed === false && verified.payload.verifiedHuman === true;
  } finally {
    await db.query("DELETE FROM v2_revoked_credentials WHERE jti_hash = $1", [jtiHash(staleJti)]).catch(() => null);
  }
  check(dbTestNames[1], staleOk);
}

console.log(`\n${passed} credential checks passed${skipped > 0 ? `, ${skipped} skipped` : ""}`);
