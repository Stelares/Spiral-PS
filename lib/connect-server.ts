import { createHmac, hkdfSync, randomBytes } from "node:crypto";
import { SignJWT, decodeJwt, importJWK, jwtVerify, type JWTPayload } from "jose";
import { ensureSchema, getDb } from "./db";
import type { Pool } from "pg";
import {
  CODE_CHALLENGE_RE,
  DEFAULT_CONNECT_REDIRECTS,
  codeChallengeS256,
  connectSubject,
  isAllowedRedirectUri,
  isValidCodeVerifier,
  parseScopes,
  type ConnectScope,
} from "./connect";
import { connectSigningKey, credentialJwks, scoreBand } from "./credential";
import { SITE_URL } from "./pass";
import { secretCandidates, sha256Hex } from "./crypto";
import { hashesEqual } from "./auth-identity";
import {
  openConnectOwner,
  readConnectProfile,
  sealConnectOwner,
  type ConnectOwner,
  type ReadConnectProfile,
} from "./connect-profile";

/**
 * Spiral Connect server (Roadmap §3, slice C) — DB-backed OAuth 2.0 /
 * OpenID Connect Authorization Code flow with PKCE (S256) only.
 *
 * Storage: real Postgres tables when a database is configured
 * (own additive DDL in this file, `v2_` prefix, no edits to lib/db.ts).
 * When no database is configured, an in-memory store with the same
 * semantics is used (dev/test only) — the site keeps working, and
 * `bun scripts/test-connect-e2e.ts` exercises the full flow without
 * a database. The in-memory store is never used when a pool exists.
 *
 * Invariants:
 * - Codes are stored hashed, single-use, 10-min TTL, bound to
 *   code_challenge + redirect_uri + nonce. The row is DELETED before
 *   any validation outcome, so a replayed code never verifies twice.
 * - Access/ID tokens are Ed25519 JWTs signed with the credential
 *   signing key (same key as /.well-known/jwks.json publishes).
 * - Refresh tokens are opaque 32-byte values, stored hashed, 30-day
 *   TTL, rotated on every use (old token revoked, rotation linked).
 *   A refresh reads the person's current state; it never re-issues
 *   the claims stored at sign-in.
 * - The pairwise `sub` is per (pass, client): clients cannot link
 *   the same person. Wallet address and exact score are NEVER
 *   claims — they are not scopes at all.
 * - Google is NOT a provider here: it belongs to the
 *   integrator. This server only ever issues Spiral ID tokens.
 */

export const CONNECT_ISSUER = SITE_URL;
export const CONNECT_ACCESS_TOKEN_TTL_SECONDS = 60 * 60; // 1 hour
// 30 days. NOTE (M9): this refresh-token lifetime is INDEPENDENT of
// the other 30-day periods in the codebase (session lifetime in
// lib/session.ts, credential TTL in lib/credential.ts, human-check
// validity in lib/verification.ts) — same value, different domains.
// Do not change them together; each is decided on its own.
export const CONNECT_REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
export const CONNECT_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const DEMO_CLIENT_ID = "spiral-demo";

/**
 * Redirect URIs registered for the public demo client. Derived from
 * DEFAULT_CONNECT_REDIRECTS (lib/connect.ts) — the demo client
 * accepts the whole union, never a divergent subset; extra URIs
 * (e.g. Vercel Preview hosts) come from CONNECT_DEMO_REDIRECT_URIS
 * (comma list) — no preview host pattern is hardcoded.
 */
export function demoRedirectUris(): string[] {
  const extra = (process.env.CONNECT_DEMO_REDIRECT_URIS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return [...new Set([...DEFAULT_CONNECT_REDIRECTS, ...extra])];
}

// ---------------------------------------------------------------- types

export interface OAuthClient {
  clientId: string;
  redirectUris: string[];
  isPublic: boolean;
  clientSecretHash: string | null;
}

export interface ConnectProfile {
  verifiedHuman: boolean;
  /** Basic Verified: authenticated account + fresh human check.
   *  Never the Verified Human seal — see lib/verification.ts. */
  basicVerified: boolean;
  scoreBand: ReturnType<typeof scoreBand>;
  handle: string | null;
  authTime: number; // seconds since epoch (session creation)
}

export interface AuthorizeRequest {
  clientId: string;
  redirectUri: string;
  scopes: ConnectScope[];
  state: string;
  nonce: string;
  codeChallenge: string;
}

export interface CodeGrant {
  clientId: string;
  subject: string;
  redirectUri: string;
  scopes: ConnectScope[];
  nonce: string | null;
  profile: ConnectProfile;
  /** Sealed ConnectOwner; null on grants stored before it existed. */
  owner: string | null;
}

export interface IssuedTokens {
  access_token: string;
  id_token: string;
  refresh_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
}

interface AuthCodeRow extends CodeGrant {
  codeHash: string;
  codeChallenge: string;
  createdAtMs: number;
  expiresAtMs: number;
}

interface RefreshRow {
  tokenHash: string;
  subject: string;
  clientId: string;
  scopes: ConnectScope[];
  profile: ConnectProfile;
  owner: string | null;
  createdAtMs: number;
  expiresAtMs: number;
  revokedAtMs: number | null;
  rotatedFromHash: string | null;
}

// ---------------------------------------------------------------- DDL

const CONNECT_DDL = `
CREATE TABLE IF NOT EXISTS v2_oauth_clients (
  client_id TEXT PRIMARY KEY,
  redirect_uris JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_public BOOLEAN NOT NULL DEFAULT TRUE,
  client_secret_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS v2_auth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  code_challenge TEXT NOT NULL,
  nonce TEXT,
  claims JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS v2_auth_codes_client_idx ON v2_auth_codes (client_id);
CREATE TABLE IF NOT EXISTS v2_refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  client_id TEXT NOT NULL,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  claims JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  rotated_from_hash TEXT
);
CREATE INDEX IF NOT EXISTS v2_refresh_tokens_subject_idx ON v2_refresh_tokens (subject);
CREATE TABLE IF NOT EXISTS v2_revoked_tokens (
  jti_hash TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Stage 4: expiry-pruning DELETEs scan expires_at.
CREATE INDEX IF NOT EXISTS v2_revoked_tokens_expires_idx ON v2_revoked_tokens (expires_at);
CREATE TABLE IF NOT EXISTS v2_refresh_family_revokes (
  subject TEXT PRIMARY KEY,
  revoked_at TIMESTAMPTZ NOT NULL
);
`;

// ---------------------------------------------------------------- store

interface ConnectStore {
  getClient(clientId: string): Promise<OAuthClient | null>;
  /** P2-2 (2026-12-28): every registered client id, so logout can
   *  revoke a user's refresh tokens across all clients without a
   *  client_id being named. */
  listClientIds(): Promise<string[]>;
  upsertClient(client: OAuthClient): Promise<void>;
  /** Re-hash migration only: replaces the stored secret hash, nothing else. */
  updateClientSecretHash(clientId: string, hash: string): Promise<void>;
  putCode(row: AuthCodeRow): Promise<void>;
  takeCode(codeHash: string): Promise<AuthCodeRow | null>;
  putRefresh(row: RefreshRow): Promise<void>;
  getRefresh(tokenHash: string): Promise<RefreshRow | null>;
  /** True when this call revoked a still-live token. */
  revokeRefresh(tokenHash: string, nowMs: number): Promise<boolean>;
  revokeRefreshForSubject(subject: string, nowMs: number): Promise<number>;
  familyRevokedAt(subject: string): Promise<number | null>;
  isTokenRevoked(jtiHash: string): Promise<boolean>;
  revokeToken(jtiHash: string, expiresAtMs: number): Promise<void>;
  isAuthRevoked(subject: string, clientId: string): Promise<boolean>;
  revokeAuth(subject: string, clientId: string): Promise<void>;
}

function parseScopesJson(value: unknown): ConnectScope[] {
  if (!Array.isArray(value)) return [];
  const parsed = parseScopes(value.join(" "));
  return parsed.ok ? parsed.scopes : [];
}

function parseProfileJson(value: unknown): ConnectProfile {
  const obj = (value ?? {}) as Partial<ConnectProfile>;
  return {
    verifiedHuman: obj.verifiedHuman === true,
    // Stored grants minted before Basic Verified existed carry no
    // field — they read as "not basic verified", never as a grant.
    basicVerified: obj.basicVerified === true,
    scoreBand: obj.scoreBand === "75-100" || obj.scoreBand === "50-74" ? obj.scoreBand : "below-50",
    handle: typeof obj.handle === "string" ? obj.handle : null,
    authTime: typeof obj.authTime === "number" ? obj.authTime : 0,
  };
}

/** The owner lives in the claims JSON, so no column had to be added. */
function claimsJson(row: { profile: ConnectProfile; owner: string | null }): string {
  return JSON.stringify(row.owner ? { ...row.profile, owner: row.owner } : row.profile);
}

function parseOwnerJson(value: unknown): string | null {
  const owner = ((value ?? {}) as { owner?: unknown }).owner;
  return typeof owner === "string" && owner ? owner : null;
}

/** Postgres-backed store (used whenever a database is configured). */
function pgStore(pool: Pool): ConnectStore {
  return {
    async getClient(clientId) {
      const { rows } = await pool.query<{ redirect_uris: string[]; is_public: boolean; client_secret_hash: string | null }>(
        "SELECT redirect_uris, is_public, client_secret_hash FROM v2_oauth_clients WHERE client_id = $1",
        [clientId],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        clientId,
        redirectUris: Array.isArray(row.redirect_uris) ? row.redirect_uris : [],
        isPublic: row.is_public,
        clientSecretHash: row.client_secret_hash,
      };
    },
    async listClientIds() {
      const { rows } = await pool.query<{ client_id: string }>(
        "SELECT client_id FROM v2_oauth_clients",
      );
      return rows.map((row) => row.client_id);
    },
    async upsertClient(client) {
      await pool.query(
        `INSERT INTO v2_oauth_clients (client_id, redirect_uris, is_public, client_secret_hash)
         VALUES ($1, $2::jsonb, $3, $4)
         ON CONFLICT (client_id) DO UPDATE SET redirect_uris = EXCLUDED.redirect_uris`,
        [client.clientId, JSON.stringify(client.redirectUris), client.isPublic, client.clientSecretHash],
      );
    },
    async updateClientSecretHash(clientId, hash) {
      await pool.query(
        "UPDATE v2_oauth_clients SET client_secret_hash = $2 WHERE client_id = $1",
        [clientId, hash],
      );
    },
    async putCode(row) {
      await pool.query(
        `INSERT INTO v2_auth_codes (code_hash, client_id, subject, redirect_uri, scopes, code_challenge, nonce, claims, expires_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb, to_timestamp($9 / 1000.0))`,
        [
          row.codeHash, row.clientId, row.subject, row.redirectUri,
          JSON.stringify(row.scopes), row.codeChallenge, row.nonce,
          claimsJson(row), row.expiresAtMs,
        ],
      );
    },
    async takeCode(codeHash) {
      // Consume-before-validate: delete first, return the row (or null).
      const { rows } = await pool.query<{
        client_id: string; subject: string; redirect_uri: string; scopes: unknown;
        code_challenge: string; nonce: string | null; claims: unknown;
        created_at: Date; expires_at: Date;
      }>(
        `DELETE FROM v2_auth_codes WHERE code_hash = $1 RETURNING
         client_id, subject, redirect_uri, scopes, code_challenge, nonce, claims, created_at, expires_at`,
        [codeHash],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        codeHash,
        clientId: row.client_id,
        subject: row.subject,
        redirectUri: row.redirect_uri,
        scopes: parseScopesJson(row.scopes),
        codeChallenge: row.code_challenge,
        nonce: row.nonce,
        profile: parseProfileJson(row.claims),
        owner: parseOwnerJson(row.claims),
        createdAtMs: new Date(row.created_at).getTime(),
        expiresAtMs: new Date(row.expires_at).getTime(),
      };
    },
    async putRefresh(row) {
      await pool.query(
        `INSERT INTO v2_refresh_tokens (token_hash, subject, client_id, scopes, claims, expires_at, rotated_from_hash)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, to_timestamp($6 / 1000.0), $7)`,
        [
          row.tokenHash, row.subject, row.clientId, JSON.stringify(row.scopes),
          claimsJson(row), row.expiresAtMs, row.rotatedFromHash,
        ],
      );
    },
    async getRefresh(tokenHash) {
      const { rows } = await pool.query<{
        subject: string; client_id: string; scopes: unknown; claims: unknown;
        created_at: Date; expires_at: Date; revoked_at: Date | null; rotated_from_hash: string | null;
      }>(
        `SELECT subject, client_id, scopes, claims, created_at, expires_at, revoked_at, rotated_from_hash
         FROM v2_refresh_tokens WHERE token_hash = $1`,
        [tokenHash],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        tokenHash,
        subject: row.subject,
        clientId: row.client_id,
        scopes: parseScopesJson(row.scopes),
        profile: parseProfileJson(row.claims),
        owner: parseOwnerJson(row.claims),
        createdAtMs: new Date(row.created_at).getTime(),
        expiresAtMs: new Date(row.expires_at).getTime(),
        revokedAtMs: row.revoked_at ? new Date(row.revoked_at).getTime() : null,
        rotatedFromHash: row.rotated_from_hash,
      };
    },
    async revokeRefresh(tokenHash, nowMs) {
      const { rowCount } = await pool.query(
        "UPDATE v2_refresh_tokens SET revoked_at = to_timestamp($2 / 1000.0) WHERE token_hash = $1 AND revoked_at IS NULL",
        [tokenHash, nowMs],
      );
      return (rowCount ?? 0) > 0;
    },
    async revokeRefreshForSubject(subject, nowMs) {
      const { rowCount } = await pool.query(
        "UPDATE v2_refresh_tokens SET revoked_at = to_timestamp($2 / 1000.0) WHERE subject = $1 AND revoked_at IS NULL",
        [subject, nowMs],
      );
      await pool.query(
        `INSERT INTO v2_refresh_family_revokes (subject, revoked_at)
         VALUES ($1, to_timestamp($2 / 1000.0))
         ON CONFLICT (subject) DO UPDATE SET revoked_at = GREATEST(v2_refresh_family_revokes.revoked_at, EXCLUDED.revoked_at)`,
        [subject, nowMs],
      );
      return rowCount ?? 0;
    },
    async familyRevokedAt(subject) {
      const { rows } = await pool.query<{ revoked_at: Date }>(
        "SELECT revoked_at FROM v2_refresh_family_revokes WHERE subject = $1",
        [subject],
      );
      return rows[0] ? new Date(rows[0].revoked_at).getTime() : null;
    },
    async isTokenRevoked(jtiHash) {
      const { rows } = await pool.query(
        "SELECT 1 FROM v2_revoked_tokens WHERE jti_hash = $1 AND expires_at > now()",
        [jtiHash],
      );
      return rows.length > 0;
    },
    async revokeToken(jtiHash, expiresAtMs) {
      await pool.query(
        `INSERT INTO v2_revoked_tokens (jti_hash, expires_at)
         VALUES ($1, to_timestamp($2 / 1000.0)) ON CONFLICT (jti_hash) DO NOTHING`,
        [jtiHash, expiresAtMs],
      );
    },
    async isAuthRevoked(subject, clientId) {
      // Authorization revocation reuses the credential revocation
      // table keyed by "subject\nclientId" (same convention as the
      // in-memory list in lib/connect.ts).
      const { rows } = await pool.query(
        "SELECT 1 FROM v2_revoked_credentials WHERE jti_hash = $1 AND expires_at > now()",
        [sha256Hex(`${subject}\n${clientId}`)],
      );
      return rows.length > 0;
    },
    async revokeAuth(subject, clientId) {
      await pool.query(
        `INSERT INTO v2_revoked_credentials (jti_hash, expires_at)
         VALUES ($1, now() + interval '30 days') ON CONFLICT (jti_hash) DO NOTHING`,
        [sha256Hex(`${subject}\n${clientId}`)],
      );
    },
  };
}

/** In-memory store (dev/test only, when no database is configured). */
function memoryStore(): ConnectStore {
  const clients = new Map<string, OAuthClient>();
  const codes = new Map<string, AuthCodeRow>();
  const refreshTokens = new Map<string, RefreshRow>();
  const revokedTokens = new Map<string, number>();
  const revokedAuth = new Set<string>();
  const familyRevokes = new Map<string, number>();
  return {
    async getClient(clientId) {
      return clients.get(clientId) ?? null;
    },
    async listClientIds() {
      return [...clients.keys()];
    },
    async upsertClient(client) {
      clients.set(client.clientId, client);
    },
    async updateClientSecretHash(clientId, hash) {
      const client = clients.get(clientId);
      if (client) clients.set(clientId, { ...client, clientSecretHash: hash });
    },
    async putCode(row) {
      codes.set(row.codeHash, row);
    },
    async takeCode(codeHash) {
      const row = codes.get(codeHash) ?? null;
      codes.delete(codeHash);
      return row;
    },
    async putRefresh(row) {
      refreshTokens.set(row.tokenHash, row);
    },
    async getRefresh(tokenHash) {
      return refreshTokens.get(tokenHash) ?? null;
    },
    async revokeRefresh(tokenHash, nowMs) {
      const row = refreshTokens.get(tokenHash);
      if (row && row.revokedAtMs === null) {
        row.revokedAtMs = nowMs;
        return true;
      }
      return false;
    },
    async revokeRefreshForSubject(subject, nowMs) {
      let count = 0;
      for (const row of refreshTokens.values()) {
        if (row.subject === subject && row.revokedAtMs === null) {
          row.revokedAtMs = nowMs;
          count++;
        }
      }
      const previous = familyRevokes.get(subject) ?? 0;
      familyRevokes.set(subject, Math.max(previous, nowMs));
      return count;
    },
    async familyRevokedAt(subject) {
      return familyRevokes.get(subject) ?? null;
    },
    async isTokenRevoked(jtiHash) {
      const expiresAtMs = revokedTokens.get(jtiHash);
      return typeof expiresAtMs === "number" && expiresAtMs > Date.now();
    },
    async revokeToken(jtiHash, expiresAtMs) {
      revokedTokens.set(jtiHash, expiresAtMs);
    },
    async isAuthRevoked(subject, clientId) {
      return revokedAuth.has(`${subject}\n${clientId}`);
    },
    async revokeAuth(subject, clientId) {
      revokedAuth.add(`${subject}\n${clientId}`);
    },
  };
}

let memory = memoryStore();
let schemaReady: Promise<void> | null = null;

/** Resolve the active store: Postgres when configured, memory otherwise. */
function activeStore(): ConnectStore {
  const db = getDb();
  return db ? pgStore(db) : memory;
}

/**
 * Create the Connect tables (Postgres) or seed the in-memory store.
 * Safe to call on every request. Seeds the public demo client
 * `spiral-demo` (dev/test only) with its registered redirect URIs.
 */
export async function ensureConnectSchema(): Promise<void> {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    const db = getDb();
    const store = activeStore();
    if (db) {
      await ensureSchema(db);
      await db.query(CONNECT_DDL);
    }
    const existing = await store.getClient(DEMO_CLIENT_ID);
    if (!existing) {
      await store.upsertClient({
        clientId: DEMO_CLIENT_ID,
        redirectUris: demoRedirectUris(),
        isPublic: true,
        clientSecretHash: null,
      });
    }
  })();
  try {
    await schemaReady;
  } catch (error) {
    schemaReady = null;
    throw error;
  }
}

/** Test hook: drop the in-memory store and re-seed the demo client. */
export async function __resetConnectStoreForTests(): Promise<void> {
  schemaReady = null;
  memory = memoryStore();
  await ensureConnectSchema();
}

export async function getConnectClient(clientId: string): Promise<OAuthClient | null> {
  await ensureConnectSchema();
  return activeStore().getClient(clientId);
}

/**
 * Register (or update) an OAuth client. Confidential clients pass a
 * secret — only its hash is stored. Public clients pass no secret.
 */
export async function registerConnectClient(input: {
  clientId: string;
  redirectUris: string[];
  isPublic: boolean;
  clientSecret?: string;
}): Promise<OAuthClient> {
  await ensureConnectSchema();
  const client: OAuthClient = {
    clientId: input.clientId,
    redirectUris: input.redirectUris,
    isPublic: input.isPublic,
    clientSecretHash: input.clientSecret ? hashClientSecret(input.clientSecret) : null,
  };
  await activeStore().upsertClient(client);
  return client;
}

// ---------------------------------------------------------------- client auth

/**
 * Stage 1 — peppered client-secret hashing. Client secrets are
 * high-entropy random values, so plain SHA-256 was not practically
 * crackable — but a database leak must not hand over a directly
 * testable hash, and the house standard (platform API keys) is a
 * peppered HMAC. New secrets hash with HMAC-SHA256 under an
 * HKDF-derived key from the pepper; verification tries every pepper
 * candidate and re-hashes to the primary on use (same rotation
 * pattern as lib/api-keys.ts). A plain-SHA-256 hash is kept as a
 * verify-only legacy candidate for secrets hashed before this
 * change; no new secret is ever stored that way.
 */
function clientSecretPeppers(): string[] {
  // Candidate list lives in secretCandidates("connect-client-pepper")
  // (lib/crypto.ts): dedicated pepper, _PREVIOUS, SESSION_SECRET —
  // no legacy candidate, no encryption key (same list as before).
  const unique = secretCandidates("connect-client-pepper");
  if (unique.length === 0) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("A server secret is required for Connect client secrets in production");
    }
    return ["dev-fallback-not-for-production"];
  }
  return unique;
}

function hashClientSecretWith(pepper: string, secret: string): string {
  const key = Buffer.from(
    hkdfSync("sha256", pepper, "spiral-id", "connect-client-secret-v1", 32),
  );
  return createHmac("sha256", key).update(secret).digest("hex");
}

/** Peppered HMAC-SHA256 hash of a confidential client's secret (stored, never the secret). */
export function hashClientSecret(secret: string): string {
  return hashClientSecretWith(clientSecretPeppers()[0], secret);
}

/** All hashes a presented secret could legitimately have been stored under. */
function clientSecretHashCandidates(secret: string): string[] {
  return [
    ...new Set([
      ...clientSecretPeppers().map((pepper) => hashClientSecretWith(pepper, secret)),
      // Legacy verify-only: plain SHA-256 (pre-pepper hashes).
      sha256Hex(secret),
    ]),
  ];
}

function hashMatches(storedHash: string, candidate: string): boolean {
  return hashesEqual(storedHash, candidate);
}

/**
 * Returns "primary" when the stored hash is the current pepper's,
 * "legacy" when it matches an older pepper or the plain-SHA-256
 * form (caller re-hashes to primary on use), null on no match.
 * Exported for tests (scripts/test-stage1-stage2.ts).
 */
export function matchClientSecret(storedHash: string, presented: string): "primary" | "legacy" | null {
  const candidates = clientSecretHashCandidates(presented);
  if (hashMatches(storedHash, candidates[0])) return "primary";
  if (candidates.slice(1).some((candidate) => hashMatches(storedHash, candidate))) return "legacy";
  return null;
}

/**
 * Authenticate a client for the token endpoint. Public clients are
 * PKCE-only (no secret needed, none accepted as proof). Confidential
 * clients must present the right secret (Basic or POST). Throws
 * Error("invalid_client") on any failure — the route maps it to 401.
 */
export async function authenticateClient(input: {
  clientId: string;
  secret?: string | null;
}): Promise<OAuthClient> {
  const client = await getConnectClient(input.clientId);
  if (!client) throw new Error("invalid_client");
  if (client.isPublic) return client;
  if (!client.clientSecretHash || !input.secret) throw new Error("invalid_client");
  const match = matchClientSecret(client.clientSecretHash, input.secret);
  if (!match) throw new Error("invalid_client");
  // Migrate legacy-pepper / plain-SHA-256 hashes to the primary pepper on use.
  if (match === "legacy") {
    await activeStore()
      .updateClientSecretHash(client.clientId, hashClientSecret(input.secret))
      .catch(() => null);
  }
  return client;
}

// ---------------------------------------------------------------- authorize validation

export type AuthorizeValidation =
  | { ok: true; request: AuthorizeRequest }
  | {
      ok: false;
      error: string;
      errorDescription: string;
      redirectUri?: string;
      state?: string;
    };

const AUTHORIZE_PARAM_KEYS = new Set([
  "response_type", "client_id", "redirect_uri", "scope", "state", "nonce",
  "code_challenge", "code_challenge_method",
]);

/**
 * Validate an authorization request (RFC 6749 §4.1.1 + OIDC Core).
 * On failure the caller redirects to `redirectUri` with the error
 * when a registered redirect URI is known, else answers 400.
 */
export async function validateAuthorizeRequest(
  search: URLSearchParams,
): Promise<AuthorizeValidation> {
  const fail = (
    error: string,
    errorDescription: string,
    redirectUri?: string,
    state?: string,
  ): AuthorizeValidation => ({ ok: false, error, errorDescription, redirectUri, state });

  const state = search.get("state") ?? undefined;
  const clientId = search.get("client_id");
  if (!clientId) return fail("invalid_request", "client_id is required", undefined, state);
  const client = await getConnectClient(clientId);
  if (!client) return fail("invalid_client", "unknown client_id", undefined, state);

  const redirectUri = search.get("redirect_uri");
  if (!redirectUri) return fail("invalid_request", "redirect_uri is required", undefined, state);
  // Exact match against THIS client's registered URIs, plus the
  // scheme/host sanity checks from lib/connect.ts.
  if (!client.redirectUris.includes(redirectUri) || !isAllowedRedirectUri(redirectUri, client.redirectUris)) {
    return fail("invalid_request", "redirect_uri is not registered for this client", undefined, state);
  }
  if (search.get("response_type") !== "code") {
    return fail("unsupported_response_type", "only response_type=code is supported", redirectUri, state);
  }
  const parsed = parseScopes(search.get("scope") ?? "");
  if (!parsed.ok) {
    const error = parsed.reason.startsWith("unknown-scope") ? "invalid_scope" : "invalid_request";
    return fail(error, parsed.reason, redirectUri, state);
  }
  if (!state || !CODE_CHALLENGE_RE.test(state)) {
    return fail("invalid_request", "state is required (43-char base64url)", redirectUri, state);
  }
  const nonce = search.get("nonce");
  if (!nonce || !CODE_CHALLENGE_RE.test(nonce)) {
    return fail("invalid_request", "nonce is required (43-char base64url)", redirectUri, state);
  }
  const codeChallenge = search.get("code_challenge");
  const method = search.get("code_challenge_method");
  if (!codeChallenge || method !== "S256" || !CODE_CHALLENGE_RE.test(codeChallenge)) {
    return fail("invalid_request", "code_challenge (S256) is required", redirectUri, state);
  }
  // Reject unexpected parameters so a client cannot smuggle extras.
  for (const key of search.keys()) {
    if (!AUTHORIZE_PARAM_KEYS.has(key)) {
      return fail("invalid_request", `unexpected parameter: ${key}`, redirectUri, state);
    }
  }
  return {
    ok: true,
    request: {
      clientId,
      redirectUri,
      scopes: parsed.scopes,
      state,
      nonce,
      codeChallenge,
    },
  };
}

// ---------------------------------------------------------------- authorization codes (DB-backed)

export async function issueCodeDB(input: {
  clientId: string;
  subject: string;
  redirectUri: string;
  scopes: ConnectScope[];
  codeChallenge: string;
  nonce?: string | null;
  profile: ConnectProfile;
  owner?: ConnectOwner;
  nowMs?: number;
}): Promise<{ code: string; expiresAtMs: number }> {
  await ensureConnectSchema();
  const client = await activeStore().getClient(input.clientId);
  if (!client) throw new Error("invalid_client");
  if (!client.redirectUris.includes(input.redirectUri)) {
    throw new Error("redirect_uri not registered");
  }
  if (!CODE_CHALLENGE_RE.test(input.codeChallenge)) {
    throw new Error("invalid code_challenge");
  }
  const nowMs = input.nowMs ?? Date.now();
  const code = randomBytes(32).toString("base64url");
  await activeStore().putCode({
    codeHash: sha256Hex(code),
    clientId: input.clientId,
    subject: input.subject,
    redirectUri: input.redirectUri,
    scopes: input.scopes,
    codeChallenge: input.codeChallenge,
    nonce: input.nonce ?? null,
    profile: input.profile,
    owner: input.owner ? sealConnectOwner(input.owner) : null,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + CONNECT_CODE_TTL_MS,
  });
  return { code, expiresAtMs: nowMs + CONNECT_CODE_TTL_MS };
}

/**
 * Single-use redemption. The code row is deleted BEFORE any
 * validation outcome, so a replayed code never verifies twice.
 * Validates expiry, redirect_uri binding, PKCE verifier and the
 * authorization revocation list. Throws with a short reason.
 */
export async function redeemCodeDB(
  code: string,
  input: { codeVerifier: string; redirectUri: string; nowMs?: number },
): Promise<CodeGrant> {
  await ensureConnectSchema();
  const row = await activeStore().takeCode(sha256Hex(code));
  if (!row) throw new Error("unknown-or-reused-code");
  const nowMs = input.nowMs ?? Date.now();
  if (nowMs > row.expiresAtMs) throw new Error("code-expired");
  if (input.redirectUri !== row.redirectUri) throw new Error("redirect-mismatch");
  if (!isValidCodeVerifier(input.codeVerifier)) throw new Error("invalid-verifier");
  if (codeChallengeS256(input.codeVerifier) !== row.codeChallenge) {
    throw new Error("pkce-mismatch");
  }
  if (await activeStore().isAuthRevoked(row.subject, row.clientId)) {
    throw new Error("authorization-revoked");
  }
  return {
    clientId: row.clientId,
    subject: row.subject,
    redirectUri: row.redirectUri,
    scopes: row.scopes,
    nonce: row.nonce,
    profile: row.profile,
    owner: row.owner,
  };
}

// ---------------------------------------------------------------- tokens

function grantedClaims(
  scopes: ConnectScope[],
  profile: ConnectProfile,
): { verified_human?: boolean; basic_verified?: boolean; score_band?: string; preferred_handle?: string } {
  const claims: { verified_human?: boolean; basic_verified?: boolean; score_band?: string; preferred_handle?: string } = {};
  if (scopes.includes("verified_human")) claims.verified_human = profile.verifiedHuman;
  if (scopes.includes("basic_verified")) claims.basic_verified = profile.basicVerified;
  if (scopes.includes("score_band")) claims.score_band = profile.scoreBand;
  if (scopes.includes("profile-minimal") && profile.handle) {
    claims.preferred_handle = profile.handle;
  }
  return claims;
}

async function signAccessToken(input: {
  subject: string;
  clientId: string;
  scopes: ConnectScope[];
  profile: ConnectProfile;
  nowSeconds: number;
}): Promise<{ token: string; jti: string; expiresAtSeconds: number }> {
  const { privateKey, kid } = connectSigningKey();
  const jti = randomBytes(16).toString("hex");
  const expiresAtSeconds = input.nowSeconds + CONNECT_ACCESS_TOKEN_TTL_SECONDS;
  const token = await new SignJWT({
    scope: input.scopes.join(" "),
    ...grantedClaims(input.scopes, input.profile),
  })
    .setProtectedHeader({ alg: "EdDSA", kid, typ: "JWT" })
    .setIssuer(CONNECT_ISSUER)
    .setAudience(input.clientId)
    .setSubject(input.subject)
    .setJti(jti)
    .setIssuedAt(input.nowSeconds)
    .setExpirationTime(expiresAtSeconds)
    .sign(privateKey);
  return { token, jti, expiresAtSeconds };
}

async function signIdToken(input: {
  subject: string;
  clientId: string;
  scopes: ConnectScope[];
  profile: ConnectProfile;
  nonce?: string | null;
  nowSeconds: number;
}): Promise<string> {
  const { privateKey, kid } = connectSigningKey();
  const claims: Record<string, unknown> = { ...grantedClaims(input.scopes, input.profile) };
  if (input.nonce) claims.nonce = input.nonce;
  if (input.profile.authTime > 0) claims.auth_time = input.profile.authTime;
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: "EdDSA", kid, typ: "JWT" })
    .setIssuer(CONNECT_ISSUER)
    .setAudience(input.clientId)
    .setSubject(input.subject)
    .setJti(randomBytes(16).toString("hex"))
    .setIssuedAt(input.nowSeconds)
    .setExpirationTime(input.nowSeconds + CONNECT_ACCESS_TOKEN_TTL_SECONDS);
  return jwt.sign(privateKey);
}

async function storeRefreshToken(input: {
  subject: string;
  clientId: string;
  scopes: ConnectScope[];
  profile: ConnectProfile;
  owner: string | null;
  rotatedFromHash?: string | null;
  /** Upper bound on the expiry, for a token that must not be extended. */
  maxExpiresAtMs?: number;
  nowMs?: number;
}): Promise<{ token: string; hash: string; expiresAtMs: number }> {
  const nowMs = input.nowMs ?? Date.now();
  const token = randomBytes(32).toString("base64url");
  const hash = sha256Hex(token);
  const expiresAtMs = Math.min(
    nowMs + CONNECT_REFRESH_TOKEN_TTL_SECONDS * 1000,
    input.maxExpiresAtMs ?? Infinity,
  );
  await activeStore().putRefresh({
    tokenHash: hash,
    subject: input.subject,
    clientId: input.clientId,
    scopes: input.scopes,
    profile: input.profile,
    owner: input.owner,
    createdAtMs: nowMs,
    expiresAtMs,
    revokedAtMs: null,
    rotatedFromHash: input.rotatedFromHash ?? null,
  });
  return { token, hash, expiresAtMs };
}

/** Issue a fresh access + ID + refresh token set for a grant. */
export async function issueTokens(input: {
  subject: string;
  clientId: string;
  scopes: ConnectScope[];
  nonce?: string | null;
  profile: ConnectProfile;
  /** Sealed owner from the redeemed code. */
  owner?: string | null;
  nowMs?: number;
}): Promise<IssuedTokens> {
  await ensureConnectSchema();
  const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
  const access = await signAccessToken({
    subject: input.subject,
    clientId: input.clientId,
    scopes: input.scopes,
    profile: input.profile,
    nowSeconds,
  });
  const idToken = await signIdToken({
    subject: input.subject,
    clientId: input.clientId,
    scopes: input.scopes,
    profile: input.profile,
    nonce: input.nonce ?? null,
    nowSeconds,
  });
  const refresh = await storeRefreshToken({
    subject: input.subject,
    clientId: input.clientId,
    scopes: input.scopes,
    profile: input.profile,
    owner: input.owner ?? null,
    nowMs: input.nowMs,
  });
  return {
    access_token: access.token,
    id_token: idToken,
    refresh_token: refresh.token,
    token_type: "Bearer",
    expires_in: CONNECT_ACCESS_TOKEN_TTL_SECONDS,
    scope: input.scopes.join(" "),
  };
}

/** Verify an access token's signature, issuer, audience and revocation. */
export async function verifyAccessToken(
  token: string,
  expectedAudience?: string,
): Promise<JWTPayload> {
  let jti: string | undefined;
  try {
    const decoded = decodeJwt(token);
    if (typeof decoded.jti === "string") jti = decoded.jti;
  } catch {
    throw new Error("invalid_token");
  }
  if (jti && (await activeStore().isTokenRevoked(sha256Hex(jti)))) {
    throw new Error("token_revoked");
  }
  const { keys } = await credentialJwks();
  let lastError: unknown = new Error("invalid_token");
  for (const jwk of keys) {
    try {
      const key = await importJWK(jwk, "EdDSA");
      const { payload } = await jwtVerify(token, key, {
        issuer: CONNECT_ISSUER,
        audience: expectedAudience,
        algorithms: ["EdDSA"],
      });
      return payload;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** Verify an ID token (signature, issuer, audience, optional nonce binding). */
export async function verifyIdToken(
  token: string,
  audience: string,
  nonce?: string | null,
): Promise<JWTPayload> {
  const payload = await verifyAccessToken(token, audience);
  if (nonce !== null && nonce !== undefined && payload.nonce !== nonce) {
    throw new Error("nonce-mismatch");
  }
  return payload;
}

/**
 * Refresh-token grant: rotates. The presented token is revoked and a
 * new token set is issued (linked via rotated_from_hash). A revoked,
 * expired or unknown token, or one bound to another client, fails
 * with Error("invalid_grant"). Requested scopes, when given, must be
 * a subset of the granted scopes.
 *
 * Reuse detection (OAuth 2.0 Security BCP §4.12.2): presenting a
 * refresh token that was already rotated away is treated as
 * compromise — the whole token family for that subject is revoked,
 * not just the presented token. Trade-off, stated plainly: a client
 * that retries a refresh after a lost response (rotation succeeded,
 * reply never arrived) will find the family revoked and must sign
 * the user in again. That is the price of reuse detection; the
 * alternative (silent acceptance of replays) lets a stolen rotated
 * token mint fresh access tokens indefinitely.
 *
 * Claims are read again on every refresh, before the presented token
 * is spent: if the state cannot be read the call fails with
 * Error("temporarily_unavailable") and the same token still works. A
 * pass or identity that no longer exists fails with invalid_grant.
 * A token stored without an owner cannot be read again; it keeps the
 * claims it was issued with, and rotating it never moves its expiry.
 */
export async function refreshTokens(
  refreshToken: string,
  clientId: string,
  requestedScopes?: ConnectScope[],
  nowMs?: number,
  readProfile: ReadConnectProfile = readConnectProfile,
): Promise<IssuedTokens> {
  await ensureConnectSchema();
  const now = nowMs ?? Date.now();
  const row = await activeStore().getRefresh(sha256Hex(refreshToken));
  if (!row) throw new Error("invalid_grant");
  if (row.clientId !== clientId) throw new Error("invalid_grant");
  if (row.revokedAtMs !== null) {
    // Already revoked: either rotated (reuse = suspected theft) or
    // logged out (family already dead). Either way the family goes:
    // a replayed rotated token must not leave its replacement alive.
    await activeStore().revokeRefreshForSubject(row.subject, now);
    throw new Error("invalid_grant");
  }
  if (now > row.expiresAtMs) throw new Error("invalid_grant");
  if (requestedScopes) {
    const granted = new Set(row.scopes);
    if (requestedScopes.some((scope) => !granted.has(scope))) {
      throw new Error("invalid_scope");
    }
  }
  const scopes = requestedScopes ?? row.scopes;
  let profile = row.profile;
  if (row.owner) {
    let current: ConnectProfile | null;
    try {
      const owner = openConnectOwner(row.owner);
      current = owner ? await readProfile(owner, row.profile.authTime) : null;
    } catch (error) {
      console.error("[connect] refresh could not read current state", (error as Error)?.message ?? error);
      throw new Error("temporarily_unavailable");
    }
    if (!current) throw new Error("invalid_grant");
    profile = current;
  }
  // Revoke the presented token BEFORE issuing the replacement.
  // The UPDATE is conditional on revoked_at IS NULL, so only one
  // concurrent refresh of the same token can win. A loser is reuse.
  const revoked = await activeStore().revokeRefresh(row.tokenHash, now);
  if (!revoked) {
    await activeStore().revokeRefreshForSubject(row.subject, now);
    throw new Error("invalid_grant");
  }
  const nowSeconds = Math.floor(now / 1000);
  const access = await signAccessToken({
    subject: row.subject,
    clientId: row.clientId,
    scopes,
    profile,
    nowSeconds,
  });
  const idToken = await signIdToken({
    subject: row.subject,
    clientId: row.clientId,
    scopes,
    profile,
    nonce: null,
    nowSeconds,
  });
  const refresh = await storeRefreshToken({
    subject: row.subject,
    clientId: row.clientId,
    scopes,
    profile,
    owner: row.owner,
    maxExpiresAtMs: row.owner ? undefined : row.expiresAtMs,
    rotatedFromHash: row.tokenHash,
    nowMs: now,
  });
  // A concurrent loser may have revoked the family while we signed.
  // If that happened, the replacement must not stay live.
  const familyAt = await activeStore().familyRevokedAt(row.subject);
  if (familyAt !== null && familyAt >= now) {
    await activeStore().revokeRefresh(refresh.hash, Date.now());
    throw new Error("invalid_grant");
  }
  return {
    access_token: access.token,
    id_token: idToken,
    refresh_token: refresh.token,
    token_type: "Bearer",
    expires_in: CONNECT_ACCESS_TOKEN_TTL_SECONDS,
    scope: scopes.join(" "),
  };
}

// ---------------------------------------------------------------- revocation / logout

/**
 * Revoke a token (RFC 7009): an opaque refresh token (hashed lookup)
 * or an access/ID token JWT (revoked by jti until its expiry).
 * Returns false for an unknown token — callers still answer 200.
 *
 * P2-7 (2026-12-28): the JWT path used to `decodeJwt` the token
 * (no signature check) and revoke whatever jti it claimed, so a
 * forged JWT could write a revocation row for an arbitrary jti and
 * kill someone else's live access token. The signature is now
 * verified first (same Ed25519 path as verifyAccessToken); a forged
 * or expired JWT is refused. An already-revoked jti still answers
 * true (idempotent). A token issued to a confidential client is
 * only revocable by that client, authenticated — `opts.clientId`
 * must match the token's audience/owner; without it the call is
 * refused (fail-closed). Public-client tokens keep the old
 * unauthenticated behaviour. The refusal is silent (false, route
 * still answers 200) so the endpoint never becomes an oracle for
 * whether a token exists or which client it belongs to.
 */
export async function revokeToken(
  tokenOrJti: string,
  opts?: { clientId?: string | null },
): Promise<boolean> {
  await ensureConnectSchema();
  const store = activeStore();
  if (tokenOrJti.includes(".")) {
    let payload: JWTPayload;
    try {
      payload = await verifyAccessToken(tokenOrJti);
    } catch (error) {
      // Already revoked: idempotent success — the jti is dead either way.
      if ((error as Error).message === "token_revoked") return true;
      return false;
    }
    const jti = typeof payload.jti === "string" ? payload.jti : undefined;
    if (!jti) return false;
    const audiences = Array.isArray(payload.aud)
      ? payload.aud
      : typeof payload.aud === "string"
        ? [payload.aud]
        : [];
    for (const aud of audiences) {
      const owner = await store.getClient(aud);
      if (owner && !owner.isPublic && opts?.clientId !== aud) return false;
    }
    const expSeconds = typeof payload.exp === "number" ? payload.exp : undefined;
    await store.revokeToken(
      sha256Hex(jti),
      (expSeconds ?? Math.floor(Date.now() / 1000) + CONNECT_ACCESS_TOKEN_TTL_SECONDS) * 1000,
    );
    return true;
  }
  const row = await store.getRefresh(sha256Hex(tokenOrJti));
  if (!row) return false;
  const owner = await store.getClient(row.clientId);
  if (owner && !owner.isPublic && opts?.clientId !== row.clientId) return false;
  await store.revokeRefresh(row.tokenHash, Date.now());
  return true;
}

/** Revoke every live refresh token for a subject (Connect logout). */
export async function revokeAllRefreshTokens(subject: string): Promise<number> {
  await ensureConnectSchema();
  return activeStore().revokeRefreshForSubject(subject, Date.now());
}

/**
 * P2-2 (2026-12-28) — revoke every live refresh token for a user,
 * across ALL registered clients, without a client_id being named.
 * Subjects are pairwise per (pass-or-identity, client), so the
 * subject for each registered client is derived and revoked in
 * turn (pass-based subjects and identity-based subjects alike).
 * Returns the number of tokens revoked. No schema change: the
 * client list comes from the existing v2_oauth_clients table
 * (in-memory map in dev/test). Limitation, by design: tokens issued
 * for a client that has since been de-registered cannot be reached
 * this way — but a de-registered client can no longer exchange a
 * refresh token either (getClient returns null at exchange time).
 */
export async function revokeAllRefreshTokensForUser(opts: {
  passId?: string | null;
  identityId?: string | null;
}): Promise<number> {
  await ensureConnectSchema();
  const store = activeStore();
  const clientIds = await store.listClientIds();
  const now = Date.now();
  let revoked = 0;
  for (const clientId of clientIds) {
    const subjects = new Set<string>();
    if (opts.passId) subjects.add(connectSubjectForPass(opts.passId, clientId));
    if (opts.identityId) subjects.add(connectSubjectForIdentity(opts.identityId, clientId));
    for (const subject of subjects) {
      revoked += await store.revokeRefreshForSubject(subject, now);
    }
  }
  return revoked;
}

/** Revoke a subject's authorization for one client (consent withdrawn). */
export async function revokeAuthorizationDB(subject: string, clientId: string): Promise<void> {
  await ensureConnectSchema();
  await activeStore().revokeAuth(subject, clientId);
}

export async function isAuthorizationRevokedDB(subject: string, clientId: string): Promise<boolean> {
  await ensureConnectSchema();
  return activeStore().isAuthRevoked(subject, clientId);
}

// ---------------------------------------------------------------- userinfo

/**
 * Userinfo claims: ONLY what the granted scopes allow. The wallet
 * address and exact score are never claims — they are not scopes.
 */
export function userinfoClaims(
  subject: string,
  scopes: ConnectScope[],
  profile: ConnectProfile,
): Record<string, unknown> {
  return {
    sub: subject,
    ...grantedClaims(scopes, profile),
  };
}

/** Pairwise subject for a pass id + client (re-export for routes). */
export function connectSubjectForPass(passId: string, clientId: string): string {
  return connectSubject(passId, clientId);
}

/**
 * Pairwise subject for an identity id + client — the subject for a
 * wallet-free identity (no pass yet) at consent time. Same pairwise
 * construction as the pass subject, keyed by the identity id
 * instead: stable per (identity, client), unlinkable across
 * clients. It DIFFERS from the pass-based subject the same person
 * gets after linking a wallet and creating a pass — a client sees
 * a new `sub` at that point, and cannot link the two from the
 * subject alone. That is the documented trade-off of consenting
 * before a pass exists (see SPIRAL-CONNECT.md).
 */
export function connectSubjectForIdentity(identityId: string, clientId: string): string {
  return connectSubject(identityId, clientId);
}
