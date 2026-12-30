import { hkdfSync, randomUUID } from "node:crypto";
import { EncryptJWT, jwtDecrypt, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { ensureSchema, getDb } from "./db";
import {
  createIdentity,
  findIdentityByLinkedAccount,
  hashSubject,
  linkAccount,
} from "./auth-identity";
import { maskAddress } from "./pass";
import { sha256Hex } from "./crypto";
import { normalizeAddress } from "./address";

export interface SessionData {
  address: string;
  /** When the user last really signed in. Linking a method and
   *  rotating the token keep it; see sessionIsRecentlyAuthenticated. */
  createdAt: number;
  /** When this token was issued: expiry and rotation count from here. */
  issuedAt: number;
  /** The token's jti, when present (all sessions minted after the
   *  rotation change carry one). */
  jti?: string;
  /** True when this session is older than the rotation interval and
   *  should be exchanged for a fresh token (see rotateSessionIfDue). */
  needsRotation?: boolean;
  /** Slice A — identity sessions. Absent on wallet-only sessions. */
  identityId?: string;
  /** Login methods this session was established with, e.g. ['wallet'].
   *  Wallet-only sessions (old and new) report ['wallet']. */
  methods?: string[];
  // NOTE (P1, 2026-12-18): the session JWT carries NO verification
  // snapshot. `isHumanVerified` used to be minted into identity
  // sessions from the linked wallet's pass at login time and never
  // re-validated during the session's 30-day life — a revoked or
  // expired seal still read as verified until re-login. Verification
  // state now lives in the DB (v2_verifications) and is read fresh
  // by lib/verification.ts (getVerificationState). Old tokens that
  // still carry the claim parse fine; the claim is ignored.
}

/** The claims carried in a session JWT (subset of SessionData). */
export interface SessionClaims {
  address: string;
  createdAt: number;
  identityId?: string;
  methods?: string[];
}

const COOKIE_NAME = "spiral-session";
// 30 days: a wallet sign-in is the whole login, and re-signing every
// week is what made returning users feel logged out. The cookie is
// HttpOnly + Secure + SameSite=Lax, scoped to .spiralid.com, and any
// session can be revoked server-side on logout, so a longer life is
// a UX choice, not an open door.
// NOTE (M9): this 30-day session lifetime is INDEPENDENT of the other
// 30-day periods in the codebase (credential TTL in lib/credential.ts,
// Connect refresh-token TTL in lib/connect-server.ts, human-check
// validity in lib/verification.ts) — same value, different domains.
// Do not change them together; each is decided on its own.
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

/**
 * P1-4 — rotation. A session older than this is exchanged for a fresh
 * token (new jti, old jti revoked) on the next authenticated call that
 * opts into rotation (GET /api/auth/session, which the dashboard
 * calls on load, and GET /api/auth/me, which the header calls on
 * every page load). A stolen cookie is therefore useful for at most
 * the rotation interval after the victim's next visit, not the full
 * 30 days. The 30-day absolute expiry is unchanged.
 */
export const SESSION_ROTATION_INTERVAL_SECONDS = 60 * 60 * 24 * 7;

/**
 * P1-4 — jti grandfathering. Sessions minted before this cutoff
 * (pre-rotation tokens, 7-day life at the time) may still lack a jti
 * and stay valid until they expire. Any token minted at/after the
 * cutoff without a jti is rejected: createSession always sets one,
 * so a missing jti on a new token means it was not minted by us.
 * Cutoff: 2026-12-18T00:00:00Z (the rotation change). All
 * grandfathered tokens expire by 2027-01-17 at the latest.
 */
export const SESSION_JTI_REQUIRED_AFTER_MS = Date.UTC(2026, 11, 18);

/**
 * JWE rollout (2026-12-19) — session tokens are encrypted, not just
 * signed, so the wallet address is no longer readable from the
 * cookie value (base64). Algorithm: direct encryption, A256GCM
 * (jose EncryptJWT, `alg: "dir"`, `enc: "A256GCM"`).
 *
 * The encryption key is derived from SESSION_SECRET via HKDF with
 * its own info string ("session-encryption-v1"), so it differs from
 * both the legacy signing key (the raw secret) and the
 * field-encryption KEK ("field-encryption-v1" in lib/crypto.ts).
 * No new env var: the same secret roots both keys, but the keys
 * themselves are distinct — the raw secret is never used to encrypt.
 */
function sessionEncryptionKey(secret: Uint8Array): Uint8Array {
  return new Uint8Array(
    hkdfSync("sha256", secret, "spiral-id", "session-encryption-v1", 32),
  );
}

/**
 * Legacy JWS (HS256, signed only) acceptance window. Tokens minted
 * before the JWE rollout keep working so nobody is logged out by
 * the switch; they are re-issued as JWE on rotation, and they
 * expire at most 30 days after minting. A legacy token whose iat is
 * at/after this cutoff was not minted by us (new code mints JWE
 * only) and is rejected. Remove the legacy branch entirely after
 * 2027-01-31 (cutoff + 30-day max life) — after that date no
 * genuine legacy token can still be valid.
 */
export const SESSION_LEGACY_JWT_CUTOFF_MS = Date.UTC(2026, 11, 31);
export const SESSION_LEGACY_JWT_REMOVAL_DATE = "2027-01-31";

/** Pure: does a token issued at `issuedAtMs` need rotation now? */
export function sessionNeedsRotation(issuedAtMs: number, nowMs = Date.now()): boolean {
  return nowMs - issuedAtMs >= SESSION_ROTATION_INTERVAL_SECONDS * 1000;
}

/** Pure: must a token minted at `createdAtMs` carry a jti? */
export function sessionJtiRequired(createdAtMs: number): boolean {
  return createdAtMs >= SESSION_JTI_REQUIRED_AFTER_MS;
}

/**
 * Shared session cookie across spiralid.com and app.spiralid.com.
 * A host-only cookie set on www would never be sent to the app host
 * (and vice versa), so on spiralid.com hosts the cookie is scoped to
 * ".spiralid.com" — one sign-in works on both. Any other host
 * (localhost, *.vercel.app previews) keeps a host-only cookie, where a
 * ".spiralid.com" domain would silently drop the cookie entirely.
 * Existing host-only cookies from before this change stay host-only
 * until the next sign-in; see the logout route, which clears both.
 */
export function sessionCookieDomain(host: string | null | undefined): string | undefined {
  if (!host) return undefined;
  const hostname = host.split(":")[0].toLowerCase();
  if (hostname === "spiralid.com" || hostname.endsWith(".spiralid.com")) return ".spiralid.com";
  return undefined;
}

function cookieOptions(host?: string | null) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    domain: sessionCookieDomain(host),
  };
}

function secretKey(): Uint8Array {
  // SPIRAL_ID_SECRET (pre-rebuild fallback) was removed 2026-12-17:
  // SESSION_SECRET is the only session secret now. The legacy value
  // can no longer mint or validate sessions even if it still exists
  // as an env var — delete it in the Vercel dashboard to finish.
  // P2-11 (2026-12-28): no dev-fallback literal. A missing secret
  // used to silently mint sessions under a published constant
  // whenever NODE_ENV was mis-set; now it throws in every
  // environment. Local dev and tests must set SESSION_SECRET
  // (see .env.example).
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error("SESSION_SECRET environment variable is required");
  }
  return new TextEncoder().encode(secret);
}

export function isSessionConfigured(): boolean {
  return Boolean(process.env.SESSION_SECRET);
}

/**
 * P2-5 — step-up window for recovery codes and for adding or removing
 * sign-in methods (lib/recent-sign-in.ts). It counts from the last real
 * sign-in: rotation and linking carry the original time over.
 */
export const SESSION_RECENT_AUTH_MS = 15 * 60_000;

/** Pure: was this sign-in (`createdAt`) within the recent-auth window? */
export function sessionIsRecentlyAuthenticated(createdAtMs: number, nowMs = Date.now()): boolean {
  return createdAtMs <= nowMs && nowMs - createdAtMs < SESSION_RECENT_AUTH_MS;
}

/**
 * P1-4 (2026-12-28) — when server-side revocation is meaningful.
 * True whenever a database is configured, or whenever the app runs
 * in production (where a database is always expected). False only
 * in dev/demo mode with no database configured, where there is no
 * server-side session state to revoke and logout is cookie-only by
 * design. Callers use it to decide whether a failed revocation is
 * a real failure (surface it) or vacuous (nothing existed to
 * revoke).
 */
export function isRevocationRequired(): boolean {
  return process.env.NODE_ENV === "production" || getDb() !== null;
}

export interface ParsedSessionToken {
  claims: SessionClaims;
  jti?: string;
  iat?: number;
  exp?: number;
}

/**
 * Pure: mint an encrypted session token (JWE, dir/A256GCM) from
 * claims. Shared by createSession, createIdentitySession and
 * rotateSessionIfDue so rotation re-issues exactly the claims the
 * token already had. Exported for tests.
 */
export async function signSessionToken(
  claims: SessionClaims,
  secret: Uint8Array = secretKey(),
  issuedAtSeconds: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  return new EncryptJWT({ ...claims })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setJti(randomUUID())
    .setIssuedAt(issuedAtSeconds)
    .setExpirationTime(`${MAX_AGE_SECONDS}s`)
    .encrypt(sessionEncryptionKey(secret));
}

/**
 * Pure: extract and validate session claims from a decrypted or
 * verified JWT payload. Shared by the JWE and legacy-JWS paths.
 * Old wallet tokens (no `methods`, no `identityId`) still parse:
 * methods defaults to ['wallet']. Tokens minted after the rotation
 * cutoff without a jti are rejected. Server-side revocation (jti
 * denylist, revoke-all watermarks) is NOT checked here — getSession
 * does that.
 */
function extractSessionClaims(payload: Record<string, unknown>): ParsedSessionToken | null {
  const createdAt = typeof payload.createdAt === "number" ? payload.createdAt : 0;
  if (typeof payload.jti !== "string") {
    if (createdAt === 0 || sessionJtiRequired(createdAt)) return null;
  }
  const address =
    typeof payload.address === "string" ? normalizeAddress(payload.address) : "";
  const identityId =
    typeof payload.identityId === "string" ? payload.identityId : undefined;
  // An identity session without an address is valid; a wallet-only
  // token without one is not a session we ever minted.
  if (!address && !identityId) return null;
  const methods = Array.isArray(payload.methods)
    ? payload.methods.filter((m): m is string => typeof m === "string")
    : ["wallet"];
  // P1: a legacy `isHumanVerified` claim in an old token is ignored,
  // never trusted — verification is read fresh from the DB.
  return {
    claims: {
      address,
      createdAt,
      ...(identityId ? { identityId } : {}),
      methods: methods.length > 0 ? methods : ["wallet"],
    },
    jti: typeof payload.jti === "string" ? payload.jti : undefined,
    iat: typeof payload.iat === "number" ? payload.iat : undefined,
    exp: typeof payload.exp === "number" ? payload.exp : undefined,
  };
}

/**
 * Pure: verify a session token and extract its claims. New tokens
 * are JWE (dir/A256GCM); pre-rollout HS256 tokens are accepted while
 * their iat predates SESSION_LEGACY_JWT_CUTOFF_MS (see above) and
 * are re-issued as JWE on rotation. Exported for tests.
 */
export async function parseSessionToken(
  token: string,
  secret: Uint8Array = secretKey(),
): Promise<ParsedSessionToken | null> {
  try {
    const { payload } = await jwtDecrypt(token, sessionEncryptionKey(secret));
    return extractSessionClaims(payload as Record<string, unknown>);
  } catch {
    // Not a JWE minted by us — fall through to the legacy JWS path.
  }
  try {
    const { payload } = await jwtVerify(token, secret);
    const iat = typeof payload.iat === "number" ? payload.iat : 0;
    if (iat === 0 || iat * 1000 >= SESSION_LEGACY_JWT_CUTOFF_MS) return null;
    return extractSessionClaims(payload as Record<string, unknown>);
  } catch {
    return null;
  }
}

async function setSessionCookie(token: string, host?: string | null): Promise<void> {
  const store = await cookies();
  store.set(COOKIE_NAME, token, {
    ...cookieOptions(host),
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function createSession(address: string, host?: string | null): Promise<void> {
  const token = await signSessionToken({
    address: normalizeAddress(address),
    createdAt: Date.now(),
    methods: ["wallet"],
  });
  await setSessionCookie(token, host);
}

/**
 * Slice A — mint a session for an identity (multi-method login).
 * `address` is the linked wallet when the identity has one, else null.
 * `methods` lists the login methods behind this session (e.g.
 * ['wallet'], ['google'], ['recovery']). The session carries NO
 * verification claim: verification is read fresh from the DB by
 * lib/verification.ts, never snapshotted into the token.
 *
 * `signedInAt` is the time of the sign-in behind this session. When the
 * caller does not say, re-issuing the session of the identity already
 * signed in here keeps its time: only a proven sign-in may refresh it.
 */
export async function createIdentitySession(
  identityId: string,
  opts: { address?: string | null; methods: string[]; signedInAt?: number },
  host?: string | null,
): Promise<void> {
  const current = opts.signedInAt === undefined ? await getSession().catch(() => null) : null;
  const token = await signSessionToken({
    address: opts.address ? normalizeAddress(opts.address) : "",
    createdAt: opts.signedInAt ?? (current?.identityId === identityId ? current.createdAt : Date.now()),
    identityId,
    methods: opts.methods.length > 0 ? opts.methods : ["wallet"],
  });
  await setSessionCookie(token, host);
}

/**
 * Revokes one token by jti (server-side denylist, until its expiry).
 * Returns true when the denylist row was recorded, false when there
 * is no database to record it in or the write failed — callers must
 * treat false as "not revoked" (P1-4), never as success.
 */
async function revokeJti(jti: string, expSeconds: number): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    await ensureSchema(db);
    await db.query(
      `INSERT INTO v2_revoked_sessions (jti_hash, expires_at)
       VALUES ($1, to_timestamp($2)) ON CONFLICT (jti_hash) DO NOTHING`,
      [jtiHash(jti), expSeconds],
    );
    // Opportunistic cleanup of expired denylist rows.
    await db.query("DELETE FROM v2_revoked_sessions WHERE expires_at <= now()");
    return true;
  } catch (error) {
    console.error("[session] revokeJti failed (fail closed)", (error as Error)?.message ?? error);
    return false;
  }
}

/**
 * P1-4 — revoke ALL sessions for an address ("sign out everywhere").
 * Records a watermark: any token whose iat predates it is rejected
 * by getSession, even if its jti was never individually revoked.
 * Returns false when there is no database to record it in or the
 * write failed (sessions then still expire on their own, and
 * per-token logout still works) — callers must surface false,
 * never report success (P1-4).
 */
export async function revokeAllSessions(address: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    await ensureSchema(db);
    await db.query(
      `INSERT INTO v2_session_revocations (address, revoked_before)
       VALUES ($1, now())
       ON CONFLICT (address) DO UPDATE SET revoked_before = now(), revoked_at = now()`,
      [normalizeAddress(address)],
    );
    return true;
  } catch (error) {
    console.error("[session] revokeAllSessions failed (fail closed)", (error as Error)?.message ?? error);
    return false;
  }
}

async function isAddressRevoked(address: string, issuedAtSeconds: number): Promise<boolean> {
  const db = getDb();
  // P1-4 (fail closed): when revocation status cannot be checked —
  // no database in production, or the query failed — the session is
  // treated as revoked. Dev/demo mode with no database keeps the old
  // behaviour (no server-side state exists to check).
  if (!db) return isRevocationRequired();
  try {
    await ensureSchema(db);
    const { rows } = await db.query<{ revoked_before: Date }>(
      "SELECT revoked_before FROM v2_session_revocations WHERE address = $1",
      [normalizeAddress(address)],
    );
    const row = rows[0];
    if (!row) return false;
    return new Date(row.revoked_before).getTime() > issuedAtSeconds * 1000;
  } catch (error) {
    console.error("[session] isAddressRevoked check failed (fail closed)", (error as Error)?.message ?? error);
    return true;
  }
}

/**
 * Slice A — the v2_session_revocations row key for an identity.
 * The `address` column holds `identity:<id>` so identity-wide
 * revocation reuses the same watermark table as wallet revoke-all.
 */
export function identityRevocationKey(identityId: string): string {
  return `identity:${identityId}`;
}

/** Revokes ALL identity sessions (any method) for one identity.
 * Returns false when there is no database to record it in or the
 * write failed — callers must surface false, never report success
 * (P1-4). */
export async function revokeAllIdentitySessions(identityId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  try {
    await ensureSchema(db);
    await db.query(
      `INSERT INTO v2_session_revocations (address, revoked_before)
       VALUES ($1, now())
       ON CONFLICT (address) DO UPDATE SET revoked_before = now(), revoked_at = now()`,
      [identityRevocationKey(identityId)],
    );
    return true;
  } catch (error) {
    console.error("[session] revokeAllIdentitySessions failed (fail closed)", (error as Error)?.message ?? error);
    return false;
  }
}

/**
 * Ends every session of this person and replaces the one in this
 * browser with a fresh token carrying only `next`. `addresses` are
 * wallets whose sessions end too, such as the one just unlinked.
 * Returns false when that could not be recorded; nothing is replaced
 * then, and callers must say so.
 */
export async function endOtherSessions(
  session: SessionData,
  next: { address: string | null; methods: string[] },
  addresses: (string | null)[],
  host?: string | null,
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  const keys = new Set(
    [session.address, ...addresses].filter((address): address is string => Boolean(address)).map(normalizeAddress),
  );
  if (session.identityId) keys.add(identityRevocationKey(session.identityId));
  try {
    await ensureSchema(db);
    const { rows } = await db.query<{ revoked_before: Date }>(
      `INSERT INTO v2_session_revocations (address, revoked_before)
       SELECT unnest($1::text[]), now()
       ON CONFLICT (address) DO UPDATE SET revoked_before = now(), revoked_at = now()
       RETURNING revoked_before`,
      [[...keys]],
    );
    if (session.jti) await revokeJti(session.jti, Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS);
    // Tokens carry whole seconds, so the new one is dated to the second
    // after the watermark. Dated to the same second it would be refused.
    const watermark = Math.max(...rows.map((row) => new Date(row.revoked_before).getTime()));
    const token = await signSessionToken(
      {
        address: next.address ? normalizeAddress(next.address) : "",
        createdAt: session.createdAt,
        ...(session.identityId ? { identityId: session.identityId } : {}),
        methods: next.methods,
      },
      secretKey(),
      Math.floor(watermark / 1000) + 1,
    );
    await setSessionCookie(token, host);
    return true;
  } catch (error) {
    console.error("[session] endOtherSessions failed (fail closed)", (error as Error)?.message ?? error);
    return false;
  }
}

async function isIdentityRevoked(identityId: string, issuedAtSeconds: number): Promise<boolean> {
  const db = getDb();
  // P1-4 (fail closed): see isAddressRevoked — an uncheckable
  // revocation status is treated as revoked.
  if (!db) return isRevocationRequired();
  try {
    await ensureSchema(db);
    const { rows } = await db.query<{ revoked_before: Date }>(
      "SELECT revoked_before FROM v2_session_revocations WHERE address = $1",
      [identityRevocationKey(identityId)],
    );
    const row = rows[0];
    if (!row) return false;
    return new Date(row.revoked_before).getTime() > issuedAtSeconds * 1000;
  } catch (error) {
    console.error("[session] isIdentityRevoked check failed (fail closed)", (error as Error)?.message ?? error);
    return true;
  }
}

function issuedAtMs({ iat, claims }: ParsedSessionToken): number {
  return typeof iat === "number" ? iat * 1000 : claims.createdAt;
}

export async function getSession(): Promise<SessionData | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;
  const parsed = await parseSessionToken(token);
  if (!parsed) return null;
  const { claims, jti, iat } = parsed;
  // P1-4: individually revoked jti.
  // Fail closed: when revocation status cannot be checked (no DB in
  // production, or a DB error), the session is invalid. The check
  // functions fail closed themselves; this catch is belt-and-braces
  // so no throw here can ever validate a session.
  try {
    if (jti && (await isRevoked(jti))) return null;
    // P1-4: revoke-all watermark (iat predates the revocation).
    if (typeof iat === "number") {
      if (claims.address && (await isAddressRevoked(claims.address, iat))) return null;
      if (claims.identityId && (await isIdentityRevoked(claims.identityId, iat))) return null;
    }
  } catch {
    return null;
  }
  const issuedAt = issuedAtMs(parsed);
  return {
    address: claims.address,
    createdAt: claims.createdAt,
    issuedAt,
    jti,
    needsRotation: sessionNeedsRotation(issuedAt),
    ...(claims.identityId ? { identityId: claims.identityId } : {}),
    methods: claims.methods,
  };
}

/**
 * P1-4 — rotation, called by routes that run on a normal signed-in
 * visit (GET /api/auth/session, which the dashboard calls on load,
 * and GET /api/auth/me, which the header calls on every page load).
 * If the current token is older than the rotation interval, the old
 * jti is revoked and a fresh token (new jti, fresh 30-day expiry) is
 * set in the cookie.
 * Returns "rotated" | "current" | "none" (no usable session).
 * Deliberately NOT called inside getSession: rotating on every read
 * would set cookies on public pages and break cached responses.
 */
export async function rotateSessionIfDue(host?: string | null): Promise<"rotated" | "current" | "none"> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return "none";
  const parsed = await parseSessionToken(token);
  if (!parsed) return "none";
  const { claims, jti, exp } = parsed;
  if (claims.createdAt === 0 || !sessionNeedsRotation(issuedAtMs(parsed))) return "current";
  if (jti && typeof exp === "number") {
    // P1-4: never mint a fresh token while the old one cannot be
    // revoked — otherwise the old token stays valid alongside the
    // new one. In dev/demo mode with no database there is nothing
    // to revoke, so rotation proceeds as before.
    const revoked = await revokeJti(jti, exp).catch(() => false);
    if (!revoked && isRevocationRequired()) {
      console.error("[session] rotation refused: old jti could not be revoked (database unavailable)");
      return "current";
    }
  }
  // P1 — wallet-only session upgrade. A wallet-only token that has
  // reached rotation is re-issued as an identity session: the wallet
  // is bound to a fresh identity (same pattern as the OIDC callback),
  // or to the identity it is already linked to. Old wallet-only JWTs
  // keep working until rotation; rotation never silently drops an
  // identity session back to wallet-only, and a failed upgrade falls
  // back to re-issuing the same claims instead of logging the user out.
  let nextClaims = { ...claims };
  if (!claims.identityId && claims.address) {
    try {
      const walletHash = hashSubject(claims.address);
      let identity = await findIdentityByLinkedAccount("wallet", walletHash);
      if (!identity) {
        identity = await createIdentity();
        await linkAccount(identity.id, "wallet", walletHash, maskAddress(claims.address), {
          secret: claims.address,
        });
      }
      nextClaims = {
        ...claims,
        identityId: identity.id,
        methods: Array.from(new Set([...(claims.methods ?? ["wallet"]), "wallet"])),
      };
    } catch {
      // No database / link failure: re-issue the wallet-only claims.
    }
  }
  // Re-issue with the SAME claims — rotation must never silently drop
  // an identity session back to wallet-only, nor count as a sign-in.
  const fresh = await signSessionToken(nextClaims);
  await setSessionCookie(fresh, host);
  return "rotated";
}

function jtiHash(jti: string): string {
  return sha256Hex(jti);
}

async function isRevoked(jti: string): Promise<boolean> {
  const db = getDb();
  // P1-4 (fail closed): see isAddressRevoked — an uncheckable
  // revocation status is treated as revoked.
  if (!db) return isRevocationRequired();
  try {
    await ensureSchema(db);
    const { rows } = await db.query(
      "SELECT 1 FROM v2_revoked_sessions WHERE jti_hash = $1 AND expires_at > now()",
      [jtiHash(jti)],
    );
    return rows.length > 0;
  } catch (error) {
    console.error("[session] isRevoked check failed (fail closed)", (error as Error)?.message ?? error);
    return true;
  }
}

/**
 * P1-4 — clears the session cookie and revokes the token's jti.
 * Returns true when there was no jti-bearing token to revoke or
 * the revocation was recorded; false when a jti existed but the
 * revocation could not be recorded — callers must surface false
 * instead of reporting a successful logout. The cookie is cleared
 * either way (this browser is signed out); false means the token
 * may still be usable from elsewhere until it expires.
 */
export async function clearSession(host?: string | null): Promise<boolean> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  let revoked = true;
  if (token) {
    // parseSessionToken handles both JWE (current) and legacy JWS
    // tokens, so logout still revokes the jti either way.
    const parsed = await parseSessionToken(token).catch(() => null);
    if (parsed?.jti && typeof parsed.exp === "number") {
      revoked = await revokeJti(parsed.jti, parsed.exp).catch(() => false);
      if (!revoked) {
        console.error("[session] logout: session jti could not be revoked (database unavailable)");
      }
    }
  }
  store.set(COOKIE_NAME, "", {
    ...cookieOptions(host),
    maxAge: 0,
  });
  return revoked;
}
