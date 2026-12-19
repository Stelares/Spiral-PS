import { createHash, createHmac, createPrivateKey, createPublicKey, hkdfSync, randomUUID, type KeyObject } from "node:crypto";
import { SignJWT, decodeJwt, exportJWK, jwtVerify, type JWK } from "jose";
import { ensureSchema, getDb } from "./db";
import { LEGACY_SECRET_REMOVAL_DATE, legacySecretsEnabled } from "./crypto";
import { SITE_URL } from "./pass";

/**
 * Signed humanity credential — selective disclosure, honestly NOT a
 * zero-knowledge proof (see SECURITY.md, "Real ZK" plan, step 1).
 *
 * The signed-in owner can mint a short-lived Ed25519-signed JWT stating
 * only: verifiedHuman (bool), a coarse score band, expiry, and a
 * pairwise pseudonym for one audience (community/platform). It reveals
 * no wallet address, no handle, no pass id and no exact score, and the
 * pseudonym differs per audience so communities cannot link the same
 * person across audiences from the credential alone. Verifiers check
 * the signature offline against the public JWKS at
 * /.well-known/jwks.json — no API call, no tracking of where it is used.
 *
 * P1: `verifiedHuman` in a minted credential means the identity
 * currently holds the Verified Human state (lib/verification.ts,
 * option A — or the grandfathered legacy seal). The minting route
 * (app/api/pass/credential) reads that state fresh from the DB and
 * refuses revoked identities outright; this module only signs what
 * it is handed, so the bar lives in exactly one place.
 *
 * Signing key: derived via HKDF from SPIRALID_CREDENTIAL_SIGNING_KEY
 * (required in production — no SESSION_SECRET fallback for signing).
 * Rotating it changes the kid; keep the old value in
 * SPIRALID_CREDENTIAL_SIGNING_KEY_PREVIOUS during the overlap so the
 * JWKS publishes both public keys until old credentials expire
 * (30 days max). Verification additionally accepts pre-rebuild keys
 * (verify-only, see signingSecrets/verifySecrets below).
 */

export const CREDENTIAL_ISSUER = SITE_URL;
export const CREDENTIAL_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
export const AUDIENCE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

/**
 * P1-5 — key separation, fail closed. Signing uses ONLY the dedicated
 * `SPIRALID_CREDENTIAL_SIGNING_KEY` (plus `_PREVIOUS` during rotation).
 * In production a missing dedicated key throws instead of falling
 * back to `SESSION_SECRET`: session authentication and credential
 * signing must never share a secret, so rotating one cannot affect
 * the other. Outside production a dev fallback keeps local tests
 * working.
 *
 * Verification accepts more keys, verify-only: credentials signed
 * pre-rebuild under `SESSION_SECRET` / `SPIRAL_ID_SECRET` still
 * verify until they expire (30 days max). `SPIRAL_ID_SECRET` is a
 * legacy verify candidate only, gated by SPIRALID_LEGACY_SECRETS,
 * and is removed entirely on LEGACY_SECRET_REMOVAL_DATE
 * (2027-06-18). The JWKS publishes ONLY signing keys — never a
 * legacy/session key.
 */
export { LEGACY_SECRET_REMOVAL_DATE };

function signingSecrets(): string[] {
  const dedicated = process.env.SPIRALID_CREDENTIAL_SIGNING_KEY;
  if (dedicated) {
    return [
      dedicated,
      ...(process.env.SPIRALID_CREDENTIAL_SIGNING_KEY_PREVIOUS
        ? [process.env.SPIRALID_CREDENTIAL_SIGNING_KEY_PREVIOUS]
        : []),
    ];
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "SPIRALID_CREDENTIAL_SIGNING_KEY is required in production (no SESSION_SECRET fallback for signing new credentials)",
    );
  }
  return ["dev-fallback-not-for-production"];
}

function verifySecrets(): string[] {
  const secrets = [
    ...signingSecrets(),
    process.env.SESSION_SECRET,
    ...(legacySecretsEnabled() ? [process.env.SPIRAL_ID_SECRET] : []),
  ].filter((value): value is string => Boolean(value));
  return [...new Set(secrets)];
}

function seedFrom(secret: string): Buffer {
  return Buffer.from(
    hkdfSync("sha256", secret, "spiral-id", "credential-signing-ed25519-v1", 32),
  );
}

// PKCS#8 DER prefix for an Ed25519 private key wrapping a 32-byte seed.
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

interface SigningKey {
  privateKey: KeyObject;
  publicKey: KeyObject;
  kid: string;
}

function keyFromSecret(secret: string): SigningKey {
  const der = Buffer.concat([ED25519_PKCS8_PREFIX, seedFrom(secret)]);
  const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  const publicKey = createPublicKey(privateKey);
  const spki = publicKey.export({ format: "der", type: "spki" });
  const kid = createHash("sha256").update(spki).digest("base64url").slice(0, 22);
  return { privateKey, publicKey, kid };
}

function signingKeys(): SigningKey[] {
  return signingSecrets().map(keyFromSecret);
}

/** Pairwise pseudonym: stable per (pass, audience), unlinkable across audiences. */
function pairwiseSubject(passId: string, audience: string): string {
  const key = Buffer.from(
    hkdfSync("sha256", signingSecrets()[0], "spiral-id", "credential-subject-v1", 32),
  );
  return createHmac("sha256", key).update(`${passId}\n${audience}`).digest("base64url");
}

/** Exported for Spiral Connect: same pairwise pseudonym, one per audience. */
export function pairwisePseudonym(passId: string, audience: string): string {
  return pairwiseSubject(passId, audience);
}

export function scoreBand(score: number): "below-50" | "50-74" | "75-100" {
  if (score >= 0.75) return "75-100";
  if (score >= 0.5) return "50-74";
  return "below-50";
}

export interface IssuedCredential {
  credential: string;
  audience: string;
  verifiedHuman: boolean;
  scoreBand: ReturnType<typeof scoreBand>;
  expiresAt: string;
  jwksUrl: string;
}

/**
 * Basic Verified credential (2026-12-18) — for a wallet-free
 * identity (Google / passkey sign-in + fresh Turnstile human
 * check). Same Ed25519 selective-disclosure pattern as the
 * Verified Human credential, but the claim is the basic level:
 * `level: "basic"`, `basicVerified: true`, `verifiedHuman: false`
 * — never the seal. The subject is the pairwise pseudonym for
 * (identity id, audience), so it differs from the pass-based
 * pseudonym the same person gets after linking a wallet; the two
 * cannot be linked from the credential alone.
 *
 * Expiry is the EARLIER of the 30-day credential TTL and the
 * human-check expiry: when the human check lapses, the credential
 * is dead — verifiers reject it on `exp` alone, no API call.
 * Revocation is by jti (v2_revoked_credentials), same as the
 * Verified Human credential. Minting refuses an expired or
 * missing human check outright (the caller must check the fresh
 * verification state first; this function also refuses a past
 * expiry so a stale mint can never be constructed).
 */
export const BASIC_CREDENTIAL_LEVEL = "basic" as const;

export interface IssuedBasicCredential {
  credential: string;
  audience: string;
  level: typeof BASIC_CREDENTIAL_LEVEL;
  basicVerified: boolean;
  verifiedHuman: false;
  humanCheckExpiresAt: string;
  expiresAt: string;
  jwksUrl: string;
}

export async function issueBasicCredential(input: {
  identityId: string;
  humanCheckExpiresAt: string;
  audience: string;
  nowMs?: number;
}): Promise<IssuedBasicCredential> {
  const nowMs = input.nowMs ?? Date.now();
  const humanCheckExpiresMs = new Date(input.humanCheckExpiresAt).getTime();
  if (Number.isNaN(humanCheckExpiresMs) || humanCheckExpiresMs <= nowMs) {
    throw new Error("human check expired or missing — take the human check first");
  }
  const expiresAt = new Date(
    Math.min(nowMs + CREDENTIAL_TTL_SECONDS * 1000, humanCheckExpiresMs),
  );
  const [signer] = signingKeys();
  const credential = await new SignJWT({
    level: BASIC_CREDENTIAL_LEVEL,
    basicVerified: true,
    verifiedHuman: false,
    humanCheckExpiresAt: input.humanCheckExpiresAt,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: signer.kid, typ: "JWT" })
    .setIssuer(CREDENTIAL_ISSUER)
    .setAudience(input.audience)
    .setSubject(pairwiseSubject(input.identityId, input.audience))
    .setJti(randomUUID())
    .setIssuedAt(Math.floor(nowMs / 1000))
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(signer.privateKey);
  return {
    credential,
    audience: input.audience,
    level: BASIC_CREDENTIAL_LEVEL,
    basicVerified: true,
    verifiedHuman: false,
    humanCheckExpiresAt: input.humanCheckExpiresAt,
    expiresAt: expiresAt.toISOString(),
    jwksUrl: `${SITE_URL}/.well-known/jwks.json`,
  };
}

/**
 * Verifies a Basic Verified credential: signature + audience +
 * issuer + expiry (via verifyCredential, which also enforces jti
 * revocation) AND the level claims — `level: "basic"`,
 * `basicVerified: true`, `verifiedHuman: false`, and a
 * `humanCheckExpiresAt` still in the future. A Verified Human
 * credential presented here is rejected (wrong level), and vice
 * versa: the levels are never interchangeable.
 */
export async function verifyBasicCredential(token: string, audience: string, nowMs = Date.now()) {
  const { payload, protectedHeader } = await verifyCredential(token, audience);
  if (payload.level !== BASIC_CREDENTIAL_LEVEL) {
    throw new Error("credential is not a Basic Verified credential");
  }
  if (payload.basicVerified !== true) {
    throw new Error("credential does not carry Basic Verified");
  }
  if (payload.verifiedHuman !== false) {
    throw new Error("credential claims Verified Human — wrong level");
  }
  const humanCheckExpiresAt = payload.humanCheckExpiresAt;
  if (typeof humanCheckExpiresAt !== "string") {
    throw new Error("credential carries no human-check expiry");
  }
  const expiresMs = new Date(humanCheckExpiresAt).getTime();
  if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
    throw new Error("human check expired — credential no longer valid");
  }
  return { payload, protectedHeader };
}

export async function issueCredential(input: {
  passId: string;
  score: number;
  isVerified: boolean;
  audience: string;
  /** Test hook (mirrors issueBasicCredential): issue as-of this time. */
  nowMs?: number;
}): Promise<IssuedCredential> {
  const [signer] = signingKeys();
  const band = scoreBand(input.score);
  const nowMs = input.nowMs ?? Date.now();
  const expiresAt = new Date(nowMs + CREDENTIAL_TTL_SECONDS * 1000);
  const credential = await new SignJWT({
    verifiedHuman: input.isVerified,
    scoreBand: band,
    sealThreshold: 50,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: signer.kid, typ: "JWT" })
    .setIssuer(CREDENTIAL_ISSUER)
    .setAudience(input.audience)
    .setSubject(pairwiseSubject(input.passId, input.audience))
    .setJti(randomUUID())
    .setIssuedAt(Math.floor(nowMs / 1000))
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(signer.privateKey);
  return {
    credential,
    audience: input.audience,
    verifiedHuman: input.isVerified,
    scoreBand: band,
    expiresAt: expiresAt.toISOString(),
    jwksUrl: `${SITE_URL}/.well-known/jwks.json`,
  };
}

/** Public keys only — safe to publish. Includes the previous key during rotation. */
export async function credentialJwks(): Promise<{ keys: JWK[] }> {
  const keys: JWK[] = [];
  for (const { publicKey, kid } of signingKeys()) {
    const jwk = await exportJWK(publicKey);
    keys.push({ ...jwk, kid, use: "sig", alg: "EdDSA" });
  }
  return { keys };
}

/**
 * Spiral Connect token signing key (same Ed25519 key as the humanity
 * credentials, so Connect access/ID tokens verify against the
 * already-published JWKS at /.well-known/jwks.json). The current
 * signing key only — never a legacy/session key.
 */
export function connectSigningKey(): { privateKey: KeyObject; kid: string } {
  const [signer] = signingKeys();
  return { privateKey: signer.privateKey, kid: signer.kid };
}

/** Local verification helper (tests); external verifiers use the JWKS. */
export async function verifyCredential(token: string, audience: string) {
  // P2-4: revocation by jti is checked before signature verification
  // (the jti is read unverified only to look it up; the signature is
  // still verified below before anything is trusted).
  let jti: string | undefined;
  try {
    const decoded = decodeJwt(token);
    if (typeof decoded.jti === "string") jti = decoded.jti;
  } catch {
    // Malformed token: signature verification below will reject it.
  }
  if (jti && (await isCredentialRevoked(jti))) {
    throw new Error("credential revoked");
  }
  let lastError: unknown;
  for (const secret of verifySecrets()) {
    try {
      const { publicKey } = keyFromSecret(secret);
      const { payload, protectedHeader } = await jwtVerify(token, publicKey, {
        issuer: CREDENTIAL_ISSUER,
        audience,
        algorithms: ["EdDSA"],
      });
      return { payload, protectedHeader };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function credentialJtiHash(jti: string): string {
  return createHash("sha256").update(jti).digest("hex");
}

/** P2-4: is this credential jti revoked? False when there is no DB. */
export async function isCredentialRevoked(jti: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await ensureSchema(db);
  const { rows } = await db.query(
    "SELECT 1 FROM v2_revoked_credentials WHERE jti_hash = $1 AND expires_at > now()",
    [credentialJtiHash(jti)],
  );
  return rows.length > 0;
}

/**
 * P2-4: revoke a credential by jti until its expiry. `expiresAtMs`
 * defaults to the 30-day credential TTL from now; pass the token's
 * real exp when known. Returns false when there is no DB.
 */
export async function revokeCredential(jti: string, expiresAtMs?: number): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await ensureSchema(db);
  const expiresAt = new Date(expiresAtMs ?? Date.now() + CREDENTIAL_TTL_SECONDS * 1000);
  await db.query(
    `INSERT INTO v2_revoked_credentials (jti_hash, expires_at)
     VALUES ($1, $2) ON CONFLICT (jti_hash) DO NOTHING`,
    [credentialJtiHash(jti), expiresAt],
  );
  return true;
}
