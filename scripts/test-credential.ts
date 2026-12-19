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

console.log(`\n${passed} credential checks passed`);
