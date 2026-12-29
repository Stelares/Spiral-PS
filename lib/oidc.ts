import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { createLocalJWKSet, jwtVerify } from "jose";
import { ensureSchema, getDb } from "./db";
import { hashesEqual, sha256Hex } from "./crypto";
import {
  createIdentity,
  findIdentityByLinkedAccount,
  hashSubject,
  linkAccount,
  listLinkedAccounts,
  IdentityError,
  type IdentityProvider,
} from "./auth-identity";
import { SITE_URL } from "./pass";

/**
 * Spiral ID — Google OIDC sign-in (functional auth, slice D).
 *
 * Generic OIDC client, no provider SDKs: discovery via
 * .well-known/openid-configuration, JWKS verification of the id_token
 * with jose, code exchange with client_secret_basic (Google).
 * The provider is configured from env ONLY — no credentials are
 * hardcoded, and when the env vars are absent the provider is simply
 * not configured: start() answers 501 with setup instructions,
 * never a fake login.
 *
 * Identity model (slice A, lib/auth-identity.ts): an identity is the
 * person; Google/wallet are login methods linked to it by a
 * SHA-256 hash of the provider subject. Email is NEVER a join key:
 * only a SHA-256 hash is stored (v2_oidc_email_hashes, this file's
 * own DDL), used solely to warn when an email already exists under a
 * different sign-in method — never to merge accounts.
 *
 * This module imports no Next.js APIs so it stays unit-testable under
 * bun (see scripts/test-oidc.ts, which runs it against a local mock
 * OIDC provider). Routes in app/api/auth/oidc/ are thin glue over it.
 */

export type OidcProvider = "google";

export const OIDC_PROVIDERS: readonly OidcProvider[] = ["google"];

export function isOidcProvider(value: unknown): value is OidcProvider {
  return value === "google";
}

/** 10 minutes: the state+nonce cookie must not outlive the login attempt. */
export const OIDC_STATE_TTL_MS = 10 * 60_000;
export const OIDC_STATE_COOKIE = "spiral-oidc-state";

export const OIDC_SETUP_URLS: Record<OidcProvider, string> = {
  google: "https://console.cloud.google.com/apis/credentials",
};

const OIDC_ISSUERS: Record<OidcProvider, string> = {
  google: "https://accounts.google.com",
};

export interface OidcProviderStatus {
  provider: OidcProvider;
  configured: boolean;
  /** Human-readable reason when not configured (no secret values). */
  reason?: string;
  setupUrl: string;
}

function missingEnv(names: string[]): string {
  return `Not configured: set ${names.join(", ")} (see spiral-id-v2-internal-notes/AUTH-CREDENTIALS-NEEDED.md)`;
}

/** Pure env check: which provider vars are present, names only, no values. */
export function getProviderStatus(provider: OidcProvider): OidcProviderStatus {
  const setupUrl = OIDC_SETUP_URLS[provider];
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return {
      provider,
      configured: false,
      reason: missingEnv(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]),
      setupUrl,
    };
  }
  return { provider, configured: true, setupUrl };
}

/** The 501 body the start route returns for an unconfigured provider. */
export function providerNotConfiguredBody(provider: OidcProvider) {
  const status = getProviderStatus(provider);
  return {
    configured: false,
    provider: status.provider,
    reason: status.reason,
    setupUrl: status.setupUrl,
  };
}

function googleClientId(): string {
  return process.env.GOOGLE_CLIENT_ID ?? "";
}

export function oidcClientId(provider: OidcProvider): string {
  void provider; // single provider (Google); kept for the call sites.
  return googleClientId();
}

// --- Discovery -------------------------------------------------------------

export interface DiscoveredProvider {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
}

type FetchFn = typeof fetch;

const discoveryCache = new Map<OidcProvider, { at: number; value: DiscoveredProvider }>();
const DISCOVERY_CACHE_MS = 60 * 60_000;

/** Fetches .well-known/openid-configuration (5s timeout, 1h cache). */
export async function discoverProvider(
  provider: OidcProvider,
  fetcher: FetchFn = fetch,
): Promise<DiscoveredProvider> {
  const cached = discoveryCache.get(provider);
  if (cached && Date.now() - cached.at < DISCOVERY_CACHE_MS) return cached.value;
  const issuer = OIDC_ISSUERS[provider];
  const url = `${issuer}/.well-known/openid-configuration`;
  let response: Response;
  try {
    response = await fetcher(url, { signal: AbortSignal.timeout(5_000) });
  } catch {
    throw new Error(`OIDC discovery failed for ${provider}: ${url} unreachable (5s timeout)`);
  }
  if (!response.ok) {
    throw new Error(`OIDC discovery failed for ${provider}: ${url} returned ${response.status}`);
  }
  const doc = (await response.json()) as Record<string, unknown>;
  if (doc.issuer !== issuer) {
    throw new Error(`OIDC discovery failed for ${provider}: issuer mismatch (${String(doc.issuer)})`);
  }
  const value: DiscoveredProvider = {
    issuer,
    authorizationEndpoint: String(doc.authorization_endpoint ?? ""),
    tokenEndpoint: String(doc.token_endpoint ?? ""),
    jwksUri: String(doc.jwks_uri ?? ""),
  };
  if (!value.authorizationEndpoint || !value.tokenEndpoint || !value.jwksUri) {
    throw new Error(`OIDC discovery failed for ${provider}: incomplete configuration document`);
  }
  discoveryCache.set(provider, { at: Date.now(), value });
  return value;
}

export function buildAuthorizeUrl(
  provider: OidcProvider,
  discovered: DiscoveredProvider,
  input: { redirectUri: string; state: string; nonce: string },
): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: oidcClientId(provider),
    redirect_uri: input.redirectUri,
    scope: "openid email profile",
    state: input.state,
    nonce: input.nonce,
  });
  return `${discovered.authorizationEndpoint}?${params.toString()}`;
}

// --- Code exchange + id_token verification ----------------------------------

export interface ExchangedTokens {
  idToken: string;
  accessToken?: string;
}

/**
 * Exchanges the authorization code at the token endpoint.
 * Google: client_secret_basic (Authorization: Basic base64(id:secret)).
 */
export async function exchangeCode(
  provider: OidcProvider,
  code: string,
  redirectUri: string,
  discovered: DiscoveredProvider,
  fetcher: FetchFn = fetch,
): Promise<ExchangedTokens> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
  });
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded" };
  body.set("client_id", googleClientId());
  // P2-6: the client secret is sent exactly once, via the Basic
  // Authorization header (client_secret_basic). It used to also be
  // in the POST body — same secret on the wire twice, once in a
  // form field that logs more readily than a header.
  headers.Authorization = `Basic ${Buffer.from(
    `${googleClientId()}:${process.env.GOOGLE_CLIENT_SECRET ?? ""}`,
  ).toString("base64")}`;
  let response: Response;
  try {
    response = await fetcher(discovered.tokenEndpoint, {
      method: "POST",
      headers,
      body: body.toString(),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new Error(`OIDC token exchange failed for ${provider}: token endpoint unreachable (5s timeout)`);
  }
  if (!response.ok) {
    throw new Error(`OIDC token exchange failed for ${provider}: token endpoint returned ${response.status}`);
  }
  const data = (await response.json()) as Record<string, unknown>;
  if (typeof data.id_token !== "string" || !data.id_token) {
    throw new Error(`OIDC token exchange failed for ${provider}: no id_token in response`);
  }
  return {
    idToken: data.id_token,
    accessToken: typeof data.access_token === "string" ? data.access_token : undefined,
  };
}

export interface VerifiedIdToken {
  sub: string;
  iss: string;
  email?: string;
  emailVerified?: boolean;
}

/**
 * Verifies the id_token against the provider JWKS: signature (RS256),
 * iss, aud == our client_id, exp, and the nonce we issued
 * in the state cookie. Never trusts an unverified claim.
 */
export async function verifyIdToken(
  provider: OidcProvider,
  idToken: string,
  input: { nonce: string; jwksUri: string; fetcher?: FetchFn },
): Promise<VerifiedIdToken> {
  const fetcher = input.fetcher ?? fetch;
  let jwksResponse: Response;
  try {
    jwksResponse = await fetcher(input.jwksUri, { signal: AbortSignal.timeout(5_000) });
  } catch {
    throw new Error(`OIDC JWKS fetch failed for ${provider} (5s timeout)`);
  }
  if (!jwksResponse.ok) {
    throw new Error(`OIDC JWKS fetch failed for ${provider}: ${jwksResponse.status}`);
  }
  const jwks = (await jwksResponse.json()) as { keys?: unknown[] };
  const keySet = createLocalJWKSet(jwks as { keys: Parameters<typeof createLocalJWKSet>[0]["keys"] });
  const { payload } = await jwtVerify(idToken, keySet, {
    issuer: OIDC_ISSUERS[provider],
    audience: oidcClientId(provider),
    algorithms: ["RS256"],
  });
  if (typeof payload.nonce !== "string" || !hashesEqual(payload.nonce, input.nonce)) {
    throw new Error("OIDC id_token nonce mismatch");
  }
  if (typeof payload.sub !== "string" || !payload.sub) {
    throw new Error("OIDC id_token has no sub");
  }
  return {
    sub: payload.sub,
    iss: payload.iss ?? OIDC_ISSUERS[provider],
    email: typeof payload.email === "string" ? payload.email : undefined,
    emailVerified: payload.email_verified === true,
  };
}

// --- Hashing / display (never log or store raw sub/email) -------------------

/** Provider subject: SHA-256 over "iss\nsub". The only subject value stored. */
export function providerSubjectHash(iss: string, sub: string): string {
  return hashSubject(`${iss}\n${sub}`);
}

/** Email is stored only as a SHA-256 hash, for the collision notice. */
export function hashEmail(email: string): string {
  return sha256Hex(email.trim().toLowerCase());
}

/** Masked display only, e.g. "d•••@•••.com". Never the raw email. */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.trim().split("@");
  const tld = domain.split(".").pop() ?? "";
  return `${local.slice(0, 1) || "•"}•••@•••.${tld || "•••"}`;
}

// --- State + nonce cookie (signed HMAC, 10-min TTL, never localStorage) -----

export interface OidcState {
  provider: OidcProvider;
  state: string;
  nonce: string;
  /** Allowlisted same-origin path to return to after sign-in. */
  next?: string;
  createdAt: number;
}

/**
 * P2-6 (2026-12-28): the state HMAC key is HKDF-derived from
 * SESSION_SECRET with its own info string ("oidc-state-v1"), never
 * the raw secret — the raw secret also signs legacy JWTs and roots
 * other keys, so a state forgery must not share a key with them.
 * Changing the derivation invalidates in-flight OIDC states, but
 * they live at most 10 minutes and the user just starts sign-in
 * again (self-healing). P2-11: throws unconditionally when the
 * secret is absent — no dev-fallback literal (same fix as
 * lib/session.ts).
 */
function stateSecret(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error("SESSION_SECRET environment variable is required");
  }
  return Buffer.from(hkdfSync("sha256", secret, "spiral-id", "oidc-state-v1", 32));
}

export function newOidcState(provider: OidcProvider, next?: string): OidcState {
  return {
    provider,
    state: randomBytes(24).toString("base64url"),
    nonce: randomBytes(24).toString("base64url"),
    ...(next ? { next } : {}),
    createdAt: Date.now(),
  };
}

/** Signs the state payload: base64url(json) + "." + base64url(HMAC-SHA256). */
export function signOidcState(state: OidcState, secret: Buffer = stateSecret()): string {
  const payload = Buffer.from(JSON.stringify(state)).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

/** Verifies the signature, provider and 10-minute TTL. Null on any failure. */
export function verifyOidcState(
  value: string,
  secret: Buffer = stateSecret(),
  nowMs: number = Date.now(),
): OidcState | null {
  try {
    const [payload, sig] = value.split(".");
    if (!payload || !sig) return null;
    const expected = createHmac("sha256", secret).update(payload).digest();
    const given = Buffer.from(sig, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as OidcState;
    if (!isOidcProvider(parsed.provider)) return null;
    if (typeof parsed.state !== "string" || typeof parsed.nonce !== "string") return null;
    if (typeof parsed.createdAt !== "number") return null;
    if (nowMs - parsed.createdAt > OIDC_STATE_TTL_MS) return null;
    if (parsed.createdAt > nowMs + 60_000) return null;
    return parsed;
  } catch {
    return null;
  }
}

// --- Single-use OIDC state store (P2-6a) -----------------------------------
// verifyOidcState above is stateless: a signed state could be
// presented with multiple authorization codes inside its 10-minute
// TTL. The callback therefore also consumes the state server-side,
// atomically, exactly once. The store is the existing shared store
// from lib/rate-limit.ts (Upstash Redis REST, already provisioned),
// with the same per-instance memory fallback the rate limiter uses
// when Redis is absent — no new table, no schema change.
//
// Recorded at start (SET NX, 10-min TTL) and consumed at callback
// (GETDEL): a replayed state finds nothing to consume and the
// callback rejects it. Only the SHA-256 of the random `state` value
// is stored, never the signed cookie. When Redis is not configured
// the single-use guarantee is per-instance only (same limitation as
// the in-memory rate-limit fallback); with Redis configured it holds
// across instances.

export interface OidcStateStore {
  /** Stores the state hash if absent. False when already present. */
  record(stateHash: string, ttlMs: number): Promise<boolean>;
  /** Atomically takes the state hash. False when absent/expired (replay). */
  consume(stateHash: string): Promise<boolean>;
}

function oidcStateKey(stateHash: string): string {
  return `spiral:oidc-state:${stateHash}`;
}

function oidcRedisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ""), token };
}

function createMemoryOidcStateStore(): OidcStateStore {
  const seen = new Map<string, number>(); // stateHash -> expiresAt
  const sweep = () => {
    const now = Date.now();
    for (const [key, expiresAt] of seen) if (expiresAt <= now) seen.delete(key);
  };
  return {
    async record(stateHash, ttlMs) {
      sweep();
      if (seen.has(stateHash)) return false;
      seen.set(stateHash, Date.now() + ttlMs);
      return true;
    },
    async consume(stateHash) {
      sweep();
      if (!seen.has(stateHash)) return false;
      seen.delete(stateHash);
      return true;
    },
  };
}

const memoryOidcStateStore = createMemoryOidcStateStore();
let redisOidcDownUntil = 0;

const defaultOidcStateStore: OidcStateStore = {
  async record(stateHash, ttlMs) {
    const config = oidcRedisConfig();
    if (config && Date.now() >= redisOidcDownUntil) {
      try {
        const response = await fetch(`${config.url}/pipeline`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify([
            ["SET", oidcStateKey(stateHash), "1", "NX", "EX", Math.max(1, Math.ceil(ttlMs / 1000))],
          ]),
          signal: AbortSignal.timeout(700),
          cache: "no-store",
        });
        if (!response.ok) throw new Error(`redis ${response.status}`);
        const results = (await response.json()) as Array<{ result?: unknown; error?: string }>;
        if (results[0]?.error) throw new Error("redis bad reply");
        // SET NX returns "OK" on first record, null when the key exists.
        if (results[0]?.result === "OK") return true;
        if (results[0]?.result === null) return false;
        throw new Error("redis bad reply");
      } catch {
        redisOidcDownUntil = Date.now() + 60_000;
      }
    }
    return memoryOidcStateStore.record(stateHash, ttlMs);
  },
  async consume(stateHash) {
    const config = oidcRedisConfig();
    if (config && Date.now() >= redisOidcDownUntil) {
      try {
        const response = await fetch(`${config.url}/pipeline`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify([["GETDEL", oidcStateKey(stateHash)]]),
          signal: AbortSignal.timeout(700),
          cache: "no-store",
        });
        if (!response.ok) throw new Error(`redis ${response.status}`);
        const results = (await response.json()) as Array<{ result?: unknown; error?: string }>;
        if (results[0]?.error) throw new Error("redis bad reply");
        // GETDEL returns the value on first consume, null afterwards.
        return results[0]?.result === "1";
      } catch {
        redisOidcDownUntil = Date.now() + 60_000;
      }
    }
    return memoryOidcStateStore.consume(stateHash);
  },
};

let oidcStateStoreOverride: OidcStateStore | null = null;

/** Test seam: replaces the active single-use store (fresh in-memory store per test). */
export function setOidcStateStore(store: OidcStateStore | null): void {
  oidcStateStoreOverride = store;
}

/** Test seam: a fresh in-memory single-use store. */
export function createMemoryOidcStateStoreForTests(): OidcStateStore {
  return createMemoryOidcStateStore();
}

function activeOidcStateStore(): OidcStateStore {
  return oidcStateStoreOverride ?? defaultOidcStateStore;
}

/** SHA-256 of the random `state` value — the only thing the store ever holds. */
export function oidcStateHash(state: string): string {
  return sha256Hex(`oidc-state:${state}`);
}

/**
 * Records a fresh state as unused (start route). False when this
 * state was already recorded — a collision/replay, fail closed.
 */
export async function recordOidcState(state: string): Promise<boolean> {
  return activeOidcStateStore().record(oidcStateHash(state), OIDC_STATE_TTL_MS);
}

/**
 * Atomically consumes a state (callback route, before the code
 * exchange). True exactly once; a second presentation — same signed
 * state, second authorization code — returns false and the callback
 * rejects it.
 */
export async function consumeOidcState(state: string): Promise<boolean> {
  return activeOidcStateStore().consume(oidcStateHash(state));
}

/**
 * Allowlisted redirect target: a same-origin relative path only.
 * Rejects absolute URLs, protocol-relative URLs, backslashes and
 * /api/* paths (never bounce back into an auth endpoint).
 */
export function sanitizeNext(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  if (!value.startsWith("/") || value.startsWith("//")) return undefined;
  if (value.includes("\\")) return undefined;
  if (value.startsWith("/api/")) return undefined;
  return value;
}

/**
 * Spiral Connect authorize URLs (U6): the only query params a
 * `next`/`return` value may carry when it points at
 * /api/connect/authorize. Was duplicated as CONNECT_RETURN_PARAM_KEYS
 * in app/verify/page.tsx and RETURN_PARAM_KEYS in
 * app/auth/sign-in/page.tsx — the same 8 keys and the same check.
 * (`sanitizeNext` above is a different allowlist: same-origin
 * relative paths in general. This one is specifically the
 * authorize-URL param set.)
 */
export const CONNECT_RETURN_PARAM_KEYS: ReadonlySet<string> = new Set([
  "response_type",
  "client_id",
  "redirect_uri",
  "scope",
  "state",
  "nonce",
  "code_challenge",
  "code_challenge_method",
]);

/** True when `value` is a same-origin /api/connect/authorize URL carrying only known params. */
export function isSafeConnectReturn(value: string | null | undefined): value is string {
  if (!value) return false;
  // Same-origin relative path only: reject absolute and protocol-relative
  // URLs outright — without this, `new URL(value, SITE_URL)` parses an
  // attacker URL and its pathname alone passes the check below
  // (open redirect, P1-1).
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  try {
    const url = new URL(value, SITE_URL);
    if (url.origin !== SITE_URL) return false;
    if (url.pathname !== "/api/connect/authorize") return false;
    if (!url.searchParams.has("client_id") || !url.searchParams.has("redirect_uri")) return false;
    return [...url.searchParams.keys()].every((key) => CONNECT_RETURN_PARAM_KEYS.has(key));
  } catch {
    return false;
  }
}

// --- Identity resolution ----------------------------------------------------

export type OidcResolutionAction =
  | "signin" // provider already linked to an identity: sign in as it
  | "created" // brand-new identity, provider linked to it
  | "linked" // signed-in identity linked this provider just now
  | "already-linked" // provider already linked to this same identity
  | "provider-taken"; // provider linked to a DIFFERENT identity: no merge, no steal

export interface OidcResolution {
  action: OidcResolutionAction;
  identityId: string;
  /** True when the email (if given) already exists under a different identity. */
  emailNotice: boolean;
}

/**
 * Store interface the resolution logic needs. The production store
 * (dbOidcStore, below) is backed by slice A's lib/auth-identity.ts;
 * tests inject an in-memory fake.
 */
export interface OidcIdentityStore {
  findByProvider(provider: IdentityProvider, subjectHash: string): Promise<{ id: string } | null>;
  findIdentitiesByEmailHash(emailHash: string): Promise<string[]>;
  create(): Promise<{ id: string }>;
  link(identityId: string, provider: IdentityProvider, subjectHash: string, display: string | null): Promise<void>;
  recordEmailHash(identityId: string, emailHash: string): Promise<void>;
}

/**
 * Pure decision logic for the OIDC callback. Rules, in order:
 * 1. Signed in already? Link this provider to THAT identity — unless
 *    it is linked to a different identity (provider-taken, no merge).
 * 2. Not signed in? Find the identity by provider subject — sign in.
 * 3. Otherwise create a NEW identity and link the provider. If the
 *    email hash already belongs to a different identity, set
 *    emailNotice (the sign-in page/account page tells the user an
 *    account with this email already exists under a different
 *    sign-in method) — the accounts are NOT merged.
 */
export async function resolveOidcLogin(
  input: {
    provider: OidcProvider;
    subjectHash: string;
    emailHash?: string;
    display: string | null;
    currentIdentityId?: string | null;
  },
  store: OidcIdentityStore,
): Promise<OidcResolution> {
  if (input.currentIdentityId) {
    const existing = await store.findByProvider(input.provider, input.subjectHash);
    if (existing && existing.id !== input.currentIdentityId) {
      return { action: "provider-taken", identityId: input.currentIdentityId, emailNotice: false };
    }
    if (existing) {
      return { action: "already-linked", identityId: input.currentIdentityId, emailNotice: false };
    }
    try {
      await store.link(input.currentIdentityId, input.provider, input.subjectHash, input.display);
    } catch (error) {
      if ((error as { code?: string }).code === "ALREADY_LINKED") {
        return { action: "provider-taken", identityId: input.currentIdentityId, emailNotice: false };
      }
      throw error;
    }
    if (input.emailHash) await store.recordEmailHash(input.currentIdentityId, input.emailHash);
    return { action: "linked", identityId: input.currentIdentityId, emailNotice: false };
  }

  const existing = await store.findByProvider(input.provider, input.subjectHash);
  if (existing) {
    return { action: "signin", identityId: existing.id, emailNotice: false };
  }
  const emailNotice = input.emailHash
    ? (await store.findIdentitiesByEmailHash(input.emailHash)).length > 0
    : false;
  const identity = await store.create();
  await store.link(identity.id, input.provider, input.subjectHash, input.display);
  if (input.emailHash) await store.recordEmailHash(identity.id, input.emailHash);
  return { action: "created", identityId: identity.id, emailNotice };
}

// --- Production store (slice A + this slice's email-hash table) -------------

const OIDC_DDL = `
CREATE TABLE IF NOT EXISTS v2_oidc_email_hashes (
  identity_id TEXT NOT NULL REFERENCES v2_identities(id),
  email_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (identity_id, email_hash)
);
CREATE INDEX IF NOT EXISTS v2_oidc_email_hashes_email_idx
  ON v2_oidc_email_hashes (email_hash);
`;

const globalForOidc = globalThis as unknown as { spiralOidcSchemaReady?: Promise<void> };

export async function ensureOidcSchema(): Promise<void> {
  const db = getDb();
  if (!db) return;
  await ensureSchema(db);
  // Stage 3: was re-running the DDL on every OIDC call (extra
  // round-trip per request). Cache it; a failure clears the cache so
  // the next call retries.
  globalForOidc.spiralOidcSchemaReady ??= db.query(OIDC_DDL).then(() => undefined);
  try {
    await globalForOidc.spiralOidcSchemaReady;
  } catch (error) {
    globalForOidc.spiralOidcSchemaReady = undefined;
    throw error;
  }
}

/** Production OidcIdentityStore: slice A for identities/links, this table for email hashes. */
export const dbOidcStore: OidcIdentityStore = {
  async findByProvider(provider, subjectHash) {
    return findIdentityByLinkedAccount(provider, subjectHash);
  },
  async findIdentitiesByEmailHash(emailHash) {
    const db = getDb();
    if (!db) return [];
    await ensureOidcSchema();
    const { rows } = await db.query<{ identity_id: string }>(
      "SELECT identity_id FROM v2_oidc_email_hashes WHERE email_hash = $1",
      [emailHash],
    );
    return rows.map((row) => row.identity_id);
  },
  async create() {
    return createIdentity();
  },
  async link(identityId, provider, subjectHash, display) {
    await linkAccount(identityId, provider, subjectHash, display);
  },
  async recordEmailHash(identityId, emailHash) {
    const db = getDb();
    if (!db) return;
    await ensureOidcSchema();
    await db.query(
      "INSERT INTO v2_oidc_email_hashes (identity_id, email_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [identityId, emailHash],
    );
  },
};

/** Re-exports for route handlers that need the slice-A error type. */
export { IdentityError };

/** Methods claim for a fresh identity session: all its linked providers. */
export async function identityMethods(identityId: string): Promise<string[]> {
  const linked = await listLinkedAccounts(identityId).catch(() => []);
  const methods = linked.map((account) => account.provider);
  return methods.length > 0 ? methods : ["wallet"];
}
