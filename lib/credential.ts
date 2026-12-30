import { createHash, createHmac, createPrivateKey, createPublicKey, hkdfSync, randomUUID, type KeyObject } from "node:crypto";
import { SignJWT, decodeJwt, exportJWK, jwtVerify, type JWK } from "jose";
import { ensureSchema, getDb } from "./db";
import { LEGACY_SECRET_REMOVAL_DATE, secretCandidates, sha256Hex } from "./crypto";
import { SCORE_BAND_HIGH_THRESHOLD, VERIFIED_THRESHOLD } from "./score";
import type { VerificationState } from "./verification";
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
  // DUP-A5: the candidate list lives in secretCandidates()
  // (lib/crypto.ts); the signing secrets are the purpose's `extra`.
  return secretCandidates("credential-verify", signingSecrets());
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
  // DUP-A2: both band edges come from lib/score.ts (the single
  // source for the seal thresholds) — no literals here.
  if (score >= SCORE_BAND_HIGH_THRESHOLD) return "75-100";
  if (score >= VERIFIED_THRESHOLD) return "50-74";
  return "below-50";
}

/** Where verifiers fetch the public Ed25519 keys for these credentials. */
export const CREDENTIAL_JWKS_URL = `${SITE_URL}/.well-known/jwks.json`;

/**
 * Shared Ed25519 JWT assembly (DUP-A4): issueCredential and
 * issueBasicCredential used to repeat the SignJWT chain, the
 * expiry and the jwksUrl. The claims and the subject differ per
 * level; the envelope (issuer, audience, pairwise subject, jti,
 * iat/exp, EdDSA + kid) is identical and lives here once.
 */
async function mintSignedCredential(input: {
  claims: Record<string, unknown>;
  subject: string;
  audience: string;
  expiresAt: Date;
  nowMs: number;
}): Promise<string> {
  const [signer] = signingKeys();
  return new SignJWT(input.claims)
    .setProtectedHeader({ alg: "EdDSA", kid: signer.kid, typ: "JWT" })
    .setIssuer(CREDENTIAL_ISSUER)
    .setAudience(input.audience)
    .setSubject(input.subject)
    .setJti(randomUUID())
    .setIssuedAt(Math.floor(input.nowMs / 1000))
    .setExpirationTime(Math.floor(input.expiresAt.getTime() / 1000))
    .sign(signer.privateKey);
}

export type CredentialLevel = "human" | "basic";

/**
 * Centralized mint eligibility (DUP-A4). Both mint routes read a
 * fresh verification state from the DB and refuse the same way.
 * A revocation blocks the mint only when it drops the seal: the
 * check is `revoked && !verifiedHuman`, and `verifiedHuman`
 * survives a revocation of a non-wallet method (e.g. social) —
 * only a wallet or human-check revocation kills it (see
 * lib/verification.ts `computeVerificationState`). So a revoked
 * identity whose wallet seal still stands CAN mint; the earlier
 * wording ("a revoked identity never mints, at either level")
 * overstated the code and is corrected here, not the behavior
 * (OBS-C2, 2026-12-20 audit). The basic route used to check only
 * `basicVerified`, so unifying here means basic-credential now
 * also refuses revoked identities whose seal dropped
 * (intentional unification, not a bug: the same revocation must
 * not mint a basic credential while the human one is refused).
 * The human level mints `verifiedHuman` from the state (false is
 * minted, not refused — the seal is a claim, not a gate); the
 * basic level additionally needs a fresh human check. Returns
 * the refusal payload, or null when the mint may proceed.
 */
export function credentialEligibility(
  state: VerificationState,
  level: CredentialLevel,
): { status: number; message: string; code: string } | null {
  if (state.revoked && !state.verifiedHuman) {
    return {
      status: 403,
      message: "Your verification was revoked. Re-verify to mint a credential.",
      code: "VERIFICATION_REVOKED",
    };
  }
  if (level === "basic" && (!state.basicVerified || !state.humanCheckExpiresAt)) {
    return {
      status: 403,
      message:
        "Basic Verified needs a fresh human check. Take the human check on the Verify page first — it is valid for 30 days.",
      code: "BASIC_NOT_VERIFIED",
    };
  }
  return null;
}

/**
 * The single mint entry point (DUP-A4): one function for both
 * levels, dispatching to the per-level issuers below. Callers
 * that already know their level keep using issueCredential /
 * issueBasicCredential directly — both are thin wrappers over
 * the same assembly now.
 */
export async function mintCredential(input: {
  level: CredentialLevel;
  audience: string;
  nowMs?: number;
  /** Human level. */
  passId?: string;
  score?: number;
  isVerified?: boolean;
  /** Basic level. */
  identityId?: string;
  humanCheckExpiresAt?: string;
}): Promise<IssuedCredential | IssuedBasicCredential> {
  if (input.level === "basic") {
    if (!input.identityId || !input.humanCheckExpiresAt) {
      throw new Error("basic credential needs identityId and humanCheckExpiresAt");
    }
    return issueBasicCredential({
      identityId: input.identityId,
      humanCheckExpiresAt: input.humanCheckExpiresAt,
      audience: input.audience,
      nowMs: input.nowMs,
    });
  }
  if (!input.passId || input.score === undefined || input.isVerified === undefined) {
    throw new Error("human credential needs passId, score and isVerified");
  }
  return issueCredential({
    passId: input.passId,
    score: input.score,
    isVerified: input.isVerified,
    audience: input.audience,
    nowMs: input.nowMs,
  });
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
 * human-check expiry, rounded down (sharedExpiryMs): when the human
 * check lapses, the credential is dead — verifiers reject it on `exp`
 * alone, no API call.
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

/**
 * The human-check expiry as communities may see it. The exact moment
 * is the same in every credential a person hands out, so two
 * communities could match on it; the start of its UTC day is shared by
 * everyone who took a check that day. Always rounded down, so a
 * credential never outlives the check, and to the hour or minute on
 * the check's last day, when the day itself has already begun.
 */
export function sharedExpiryMs(expiresMs: number, nowMs: number): number {
  for (const unit of [86_400_000, 3_600_000, 60_000]) {
    const rounded = Math.floor(expiresMs / unit) * unit;
    if (rounded > nowMs) return rounded;
  }
  return expiresMs;
}

export async function issueBasicCredential(input: {
  identityId: string;
  humanCheckExpiresAt: string;
  audience: string;
  nowMs?: number;
}): Promise<IssuedBasicCredential> {
  const nowMs = input.nowMs ?? Date.now();
  const exactExpiresMs = new Date(input.humanCheckExpiresAt).getTime();
  if (Number.isNaN(exactExpiresMs) || exactExpiresMs <= nowMs) {
    throw new Error("human check expired or missing — take the human check first");
  }
  const humanCheckExpiresMs = sharedExpiryMs(exactExpiresMs, nowMs);
  const humanCheckExpiresAt = new Date(humanCheckExpiresMs).toISOString();
  const expiresAt = new Date(
    Math.min(nowMs + CREDENTIAL_TTL_SECONDS * 1000, humanCheckExpiresMs),
  );
  const credential = await mintSignedCredential({
    claims: {
      level: BASIC_CREDENTIAL_LEVEL,
      basicVerified: true,
      verifiedHuman: false,
      humanCheckExpiresAt,
    },
    subject: pairwiseSubject(input.identityId, input.audience),
    audience: input.audience,
    expiresAt,
    nowMs,
  });
  return {
    credential,
    audience: input.audience,
    level: BASIC_CREDENTIAL_LEVEL,
    basicVerified: true,
    verifiedHuman: false,
    humanCheckExpiresAt,
    expiresAt: expiresAt.toISOString(),
    jwksUrl: CREDENTIAL_JWKS_URL,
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
  const band = scoreBand(input.score);
  const nowMs = input.nowMs ?? Date.now();
  const expiresAt = new Date(nowMs + CREDENTIAL_TTL_SECONDS * 1000);
  const credential = await mintSignedCredential({
    claims: {
      verifiedHuman: input.isVerified,
      scoreBand: band,
      // DUP-A2: the seal threshold in points, derived from the
      // single source in lib/score.ts — no literal 50 here.
      sealThreshold: Math.round(VERIFIED_THRESHOLD * 100),
    },
    subject: pairwiseSubject(input.passId, input.audience),
    audience: input.audience,
    expiresAt,
    nowMs,
  });
  return {
    credential,
    audience: input.audience,
    verifiedHuman: input.isVerified,
    scoreBand: band,
    expiresAt: expiresAt.toISOString(),
    jwksUrl: CREDENTIAL_JWKS_URL,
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
  return sha256Hex(jti);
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
