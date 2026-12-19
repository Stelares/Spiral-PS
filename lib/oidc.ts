import { createHash, createHmac, randomBytes } from "node:crypto";
import {
  createLocalJWKSet,
  importPKCS8,
  jwtVerify,
  SignJWT,
} from "jose";
import { ensureSchema, getDb } from "./db";
import {
  createIdentity,
  findIdentityByLinkedAccount,
  hashSubject,
  linkAccount,
  listLinkedAccounts,
  IdentityError,
  type IdentityProvider,
} from "./auth-identity";

/**
 * Spiral ID — Google / Apple OIDC sign-in (functional auth, slice D).
 *
 * Generic OIDC client, no provider SDKs: discovery via
 * .well-known/openid-configuration, JWKS verification of the id_token
 * with jose, code exchange with client_secret_basic (Google) or a
 * signed ES256 client_secret JWT (Apple). Providers are configured
 * from env ONLY — no credentials are hardcoded, and when the env vars
 * are absent the provider is simply not configured: start() answers
 * 501 with setup instructions, never a fake login.
 *
 * Identity model (slice A, lib/auth-identity.ts): an identity is the
 * person; Google/Apple/wallet are login methods linked to it by a
 * SHA-256 hash of the provider subject. Email is NEVER a join key:
 * only a SHA-256 hash is stored (v2_oidc_email_hashes, this file's
 * own DDL), used solely to warn when an email already exists under a
 * different sign-in method — never to merge accounts.
 *
 * This module imports no Next.js APIs so it stays unit-testable under
 * bun (see scripts/test-oidc.ts, which runs it against a local mock
 * OIDC provider). Routes in app/api/auth/oidc/ are thin glue over it.
 */

export type OidcProvider = "google" | "apple";

export const OIDC_PROVIDERS: readonly OidcProvider[] = ["google", "apple"];

export function isOidcProvider(value: unknown): value is OidcProvider {
  return value === "google" || value === "apple";
}

/** 10 minutes: the state+nonce cookie must not outlive the login attempt. */
export const OIDC_STATE_TTL_MS = 10 * 60_000;
export const OIDC_STATE_COOKIE = "spiral-oidc-state";

export const OIDC_SETUP_URLS: Record<OidcProvider, string> = {
  google: "https://console.cloud.google.com/apis/credentials",
  apple: "https://developer.apple.com/account/resources/identifiers/list/serviceId",
};

const OIDC_ISSUERS: Record<OidcProvider, string> = {
  google: "https://accounts.google.com",
  apple: "https://appleid.apple.com",
};

export interface OidcProviderStatus {
  provider: OidcProvider;
  configured: boolean;
  /** Human-readable reason when not configured (no secret values). */
  reason?: string;
  setupUrl: string;
}

function missingEnv(names: string[]): string {
  return `Not configured: set ${names.join(", ")} (see AUTH-CREDENTIALS-NEEDED.md)`;
}

/** Pure env check: which provider vars are present, names only, no values. */
export function getProviderStatus(provider: OidcProvider): OidcProviderStatus {
  const setupUrl = OIDC_SETUP_URLS[provider];
  if (provider === "google") {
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
  const missing = ["APPLE_CLIENT_ID", "APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"].filter(
    (name) => !process.env[name],
  );
  if (missing.length > 0) {
    return { provider, configured: false, reason: missingEnv(missing), setupUrl };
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

function appleClientId(): string {
  return process.env.APPLE_CLIENT_ID ?? "";
}

export function oidcClientId(provider: OidcProvider): string {
  return provider === "google" ? googleClientId() : appleClientId();
}

/**
 * Apple requires the client_secret to be a signed ES256 JWT:
 * iss = Team ID, sub = Services ID (client_id), aud =
 * https://appleid.apple.com, exp at most 6 months out. The private
 * key is the .p8 key from App Store Connect; env may hold it with
 * literal \n escapes, which are unfolded here.
 */
export async function makeAppleClientSecret(): Promise<string> {
  const teamId = process.env.APPLE_TEAM_ID;
  const keyId = process.env.APPLE_KEY_ID;
  const clientId = process.env.APPLE_CLIENT_ID;
  const rawKey = process.env.APPLE_PRIVATE_KEY;
  if (!teamId || !keyId || !clientId || !rawKey) {
    throw new Error("Apple OIDC not configured: APPLE_CLIENT_ID/APPLE_TEAM_ID/APPLE_KEY_ID/APPLE_PRIVATE_KEY");
  }
  const pem = rawKey.includes("-----BEGIN") ? rawKey.replace(/\\n/g, "\n") : rawKey;
  const privateKey = await importPKCS8(pem, "ES256");
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: keyId, typ: "JWT" })
    .setIssuer(teamId)
    .setSubject(clientId)
    .setAudience("https://appleid.apple.com")
    .setIssuedAt(now)
    .setExpirationTime(now + 180 * 24 * 60 * 60) // 180 days, inside Apple's 6-month max.
    .sign(privateKey);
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
  if (provider === "apple") params.set("response_mode", "form_post");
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
 * Apple: client_secret as a POST parameter (signed ES256 JWT).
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
  if (provider === "google") {
    body.set("client_id", googleClientId());
    body.set("client_secret", process.env.GOOGLE_CLIENT_SECRET ?? "");
    headers.Authorization = `Basic ${Buffer.from(
      `${googleClientId()}:${process.env.GOOGLE_CLIENT_SECRET ?? ""}`,
    ).toString("base64")}`;
  } else {
    body.set("client_id", appleClientId());
    body.set("client_secret", await makeAppleClientSecret());
  }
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
 * Verifies the id_token against the provider JWKS: signature (RS256
 * or ES256), iss, aud == our client_id, exp, and the nonce we issued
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
    algorithms: ["RS256", "ES256"],
  });
  if (payload.nonce !== input.nonce) {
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
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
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

function stateSecret(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET environment variable is required in production");
  }
  return Buffer.from(secret || "dev-fallback-secret-not-for-production");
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
    if (given.length !== expected.length) return null;
    let equal = true;
    for (let i = 0; i < expected.length; i++) equal &&= expected[i] === given[i];
    if (!equal) return null;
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
