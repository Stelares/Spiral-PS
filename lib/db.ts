import { Pool } from "pg";
import { newShortCode } from "./short-code";
import { maskSensitiveInText } from "./mask";

/**
 * Spiral ID database access.
 *
 * Uses only NEW additive tables with a clear `v2_` prefix, created with
 * CREATE TABLE IF NOT EXISTS on first use. Existing data is never touched
 * or deleted. When no database URL is configured, getDb() returns null and
 * the site keeps working (demo pass, stateless score checks).
 */

const DB_ENV_NAMES = [
  "DATABASE_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
] as const;

export function databaseUrl(): string | undefined {
  const configured: string[] = [];
  for (const name of DB_ENV_NAMES) {
    const value = process.env[name];
    if (value) configured.push(value);
  }
  if (configured.length === 0) return undefined;
  // Neon serverless: prefer the pooled (`-pooler`) endpoint when one is
  // configured. A serverless function holds a small pg Pool per instance;
  // without the pooler, N instances x 5 connections can exhaust Neon's
  // connection budget and cold starts pay a direct-connect handshake.
  // All configured URLs point at the same database in the standard
  // Vercel/Neon integration (DATABASE_URL vs POSTGRES_PRISMA_URL).
  return (
    configured.find((url) => {
      try {
        return new URL(url).hostname.includes("-pooler");
      } catch {
        return false;
      }
    }) ?? configured[0]
  );
}

/**
 * TLS config for the Postgres pool (P1-3, audit 2026-12-18).
 *
 * Verified TLS is the DEFAULT for every non-localhost database:
 * `rejectUnauthorized: true`, with the provider CA from
 * `SPIRALID_DB_CA_CERT` (PEM) when the provider needs one — most
 * managed Postgres providers (Neon, Supabase, etc.) need their CA
 * or a system-trusted cert; without it the pool fails closed rather
 * than silently accepting any certificate.
 *
 * The only opt-out is `SPIRALID_DB_TLS_VERIFY=0`, and it works ONLY
 * outside production (localhost/dev). In production the flag is
 * ignored: verification is always on. Localhost never uses TLS at
 * all (no `ssl` option), which is the only exception to verification.
 * No env var was changed — this is a code default.
 */
export function dbTlsConfig(
  url: string,
): { rejectUnauthorized: boolean; ca?: string } | undefined {
  let isLocalhost = false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    isLocalhost = host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    isLocalhost = url.includes("localhost");
  }
  if (isLocalhost) return undefined;
  const ca = process.env.SPIRALID_DB_CA_CERT;
  const optedOut =
    process.env.SPIRALID_DB_TLS_VERIFY === "0" && process.env.NODE_ENV !== "production";
  if (optedOut) return { rejectUnauthorized: false };
  return { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
}

const globalForDb = globalThis as unknown as { spiralPool?: Pool; spiralSchemaReady?: Promise<void> };

export function getDb(): Pool | null {
  const url = databaseUrl();
  if (!url) return null;
  // Strip sslmode from the DSN: TLS is configured explicitly below, and this
  // avoids the pg-connection-string deprecation warning in logs.
  let connectionString = url;
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete("sslmode");
    connectionString = parsed.toString();
  } catch { /* keep original */ }
  // TLS to Postgres — verified by default (see dbTlsConfig above).
  // Localhost: no TLS. Anywhere else: rejectUnauthorized: true unless
  // SPIRALID_DB_TLS_VERIFY=0 outside production (dev opt-out only).
  const tls = dbTlsConfig(url);
  if (!globalForDb.spiralPool) {
    const pool = new Pool({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 2_000,
      query_timeout: 5_000,
      // Serverless hygiene: idle clients are closed after 10s instead
      // of lingering until the provider kills them, the pool never
      // keeps a frozen instance alive on its own, and connections are
      // recycled after 7,500 uses so a long-lived instance does not
      // keep a stale socket Neon already closed server-side.
      idleTimeoutMillis: 10_000,
      allowExitOnIdle: true,
      maxUses: 7_500,
      ssl: tls,
    });
    // A Pool without an 'error' listener throws on idle-client errors
    // (e.g. the provider closing a socket) and crashes the instance.
    // Log and keep serving: the next query opens a fresh connection.
    pool.on("error", (error) => {
      console.error("[db] idle pool client error", maskSensitiveInText((error as Error)?.message ?? String(error)));
    });
    globalForDb.spiralPool = pool;
  }
  return globalForDb.spiralPool;
}

const DDL = `
CREATE TABLE IF NOT EXISTS v2_users (
  address TEXT PRIMARY KEY,
  score DOUBLE PRECISION NOT NULL DEFAULT 0,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  nonce TEXT,
  nonce_created_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS v2_passes (
  id TEXT PRIMARY KEY,
  address TEXT NOT NULL UNIQUE REFERENCES v2_users(address),
  handle TEXT UNIQUE,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE v2_passes ADD COLUMN IF NOT EXISTS short_code TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS v2_passes_short_code_key ON v2_passes (short_code);
-- Stage 4: explorer public-pass count (lib/explorer.ts) filters on
-- is_public; the partial index makes it an index-only scan.
CREATE INDEX IF NOT EXISTS v2_passes_public_idx ON v2_passes (is_public) WHERE is_public;
CREATE TABLE IF NOT EXISTS v2_api_keys (
  id TEXT PRIMARY KEY,
  address TEXT NOT NULL REFERENCES v2_users(address),
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  use_count BIGINT NOT NULL DEFAULT 0,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_api_keys_address_idx ON v2_api_keys (address);
CREATE TABLE IF NOT EXISTS v2_revoked_sessions (
  jti_hash TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Stage 4: expiry-pruning DELETEs (lib/session.ts) scan expires_at.
CREATE INDEX IF NOT EXISTS v2_revoked_sessions_expires_idx ON v2_revoked_sessions (expires_at);
-- P1-4: revoke-all-sessions. One row per address: every session whose
-- iat predates revoked_before is rejected, even if its jti was never
-- individually revoked. Additive; read by lib/session.ts.
CREATE TABLE IF NOT EXISTS v2_session_revocations (
  address TEXT PRIMARY KEY,
  revoked_before TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- P2-4: credential revocation by jti (mirrors v2_revoked_sessions).
-- Checked in lib/credential.ts verifyCredential; rows expire with the
-- credential (30 days max) and can be pruned after expires_at.
CREATE TABLE IF NOT EXISTS v2_revoked_credentials (
  jti_hash TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Stage 4: expiry-pruning DELETEs scan expires_at.
CREATE INDEX IF NOT EXISTS v2_revoked_credentials_expires_idx ON v2_revoked_credentials (expires_at);
-- P2-1: atomic Free-cap reservations. One row per (guild, member,
-- UTC month); the reservation is created by a conditional INSERT in
-- lib/plans.ts reserveFreeGrantSlot, so two concurrent grants at the
-- cap cannot both pass the check.
CREATE TABLE IF NOT EXISTS v2_free_grant_reservations (
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  month DATE NOT NULL,
  reserved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, discord_user_id, month)
);
CREATE TABLE IF NOT EXISTS v2_rate_limits (
  bucket_hash TEXT PRIMARY KEY,
  window_start TIMESTAMPTZ NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL
);
-- Stage 4: the opportunistic expired-bucket cleanup in lib/rate-limit.ts
-- (1% of requests) deletes by expires_at; without this it seq-scans.
CREATE INDEX IF NOT EXISTS v2_rate_limits_expires_idx ON v2_rate_limits (expires_at);
CREATE TABLE IF NOT EXISTS v2_discord_guilds (
  guild_id TEXT PRIMARY KEY,
  role_id TEXT NOT NULL,
  min_score INTEGER NOT NULL DEFAULT 50,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS v2_discord_links (
  discord_user_id TEXT PRIMARY KEY,
  pass_id TEXT NOT NULL UNIQUE REFERENCES v2_passes(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Wallet-free identity <-> Discord link (Basic Verified path): one
-- Discord account holds exactly one identity total, across wallet,
-- social and identity links — enforced by the unique constraints
-- here and in the other two link tables.
CREATE TABLE IF NOT EXISTS v2_identity_discord_links (
  discord_user_id TEXT PRIMARY KEY,
  identity_id TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS v2_discord_link_codes (
  code_hash TEXT PRIMARY KEY,
  discord_user_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_discord_link_codes_user_idx
  ON v2_discord_link_codes (discord_user_id);
CREATE TABLE IF NOT EXISTS v2_discord_grants (
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, discord_user_id)
);
-- Stage 4: lookups/deletes by discord_user_id (lib/discord.ts) cannot
-- use the PK, whose leading column is guild_id.
CREATE INDEX IF NOT EXISTS v2_discord_grants_user_idx ON v2_discord_grants (discord_user_id);
CREATE TABLE IF NOT EXISTS v2_guild_plans (
  guild_id TEXT PRIMARY KEY,
  plan TEXT NOT NULL DEFAULT 'free',
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS v2_stripe_orders (
  session_id TEXT PRIMARY KEY,
  plan TEXT NOT NULL,
  customer_email TEXT,
  subscription_id TEXT,
  guild_id TEXT,
  claimed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Stage 6 (2026-12-18): webhook event dedup. Stripe retries a
-- delivery for days on 500 and can deliver the same event twice;
-- the event id is recorded together with the event's changes (see
-- recordStripeEvent in lib/stripe.ts), so a finished event runs once.
CREATE TABLE IF NOT EXISTS v2_stripe_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Stage 6 follow-up: dedup rows are only needed while Stripe may
-- still retry (days). Pruned best-effort in the webhook route after
-- a successful handling (90-day retention); the index keeps the
-- prune cheap as the table grows.
CREATE INDEX IF NOT EXISTS v2_stripe_events_received_at_idx ON v2_stripe_events (received_at);
-- Trust Engine V2 SHADOW MODE (2026-12-18): aggregate-only V1-vs-V2
-- comparison rows. NO wallet address, pass id, Discord id, IP or
-- fingerprint is stored here — only the numeric comparison, the age
-- tier and generic labels. V1 never reads this table; disabling
-- shadow (SPIRALID_TRUST_SHADOW=0) simply stops writing rows.
CREATE TABLE IF NOT EXISTS v2_trust_shadow (
  id BIGSERIAL PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'web',
  method TEXT NOT NULL,
  legacy_score DOUBLE PRECISION NOT NULL,
  legacy_verified BOOLEAN NOT NULL,
  v2_composite DOUBLE PRECISION NOT NULL,
  v2_reputation DOUBLE PRECISION NOT NULL,
  v2_trust DOUBLE PRECISION NOT NULL,
  v2_sybil DOUBLE PRECISION NOT NULL,
  delta_vs_legacy DOUBLE PRECISION NOT NULL,
  wallet_age_tier TEXT NOT NULL,
  wallet_age_known BOOLEAN NOT NULL,
  partial BOOLEAN NOT NULL,
  labels TEXT NOT NULL DEFAULT '',
  human_check_known BOOLEAN NOT NULL DEFAULT false,
  human_check_fresh BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE v2_trust_shadow ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'web';
-- P3 (2026-12-18): human-check evidence coverage in shadow rows.
-- Aggregate booleans only — no provider, token or timestamp.
ALTER TABLE v2_trust_shadow ADD COLUMN IF NOT EXISTS human_check_known BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE v2_trust_shadow ADD COLUMN IF NOT EXISTS human_check_fresh BOOLEAN NOT NULL DEFAULT false;
-- 2026-12-21: engine version per row — calibration must never
-- silently mix rows computed by two engines after a weight change.
-- Default is the pre-2.1 version so rows written before the column
-- existed stay labelled with the engine that computed them.
ALTER TABLE v2_trust_shadow ADD COLUMN IF NOT EXISTS engine_version TEXT NOT NULL DEFAULT 'trust-engine-v2';
-- Phase 8 (2026-12-27): Solana shadow observation, aggregate
-- numbers only — never the Solana address. All NULL/false when no
-- Solana address was supplied for the observation. The what-if
-- points are at the memo's suggested cap 18, never a live
-- contribution (docs/decision-solana.md).
ALTER TABLE v2_trust_shadow ADD COLUMN IF NOT EXISTS solana_observed BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE v2_trust_shadow ADD COLUMN IF NOT EXISTS solana_tx_count INTEGER;
ALTER TABLE v2_trust_shadow ADD COLUMN IF NOT EXISTS solana_age_days INTEGER;
ALTER TABLE v2_trust_shadow ADD COLUMN IF NOT EXISTS solana_shadow_points DOUBLE PRECISION;
CREATE INDEX IF NOT EXISTS v2_trust_shadow_created_idx ON v2_trust_shadow (created_at);
-- Phase 6 (2026-12-26) — persistent webhook delivery queue
-- (disabled by default): rows are only written when
-- SPIRALID_WEBHOOKS_ENABLED=1 and at least one endpoint is
-- configured (see lib/webhooks-queue-db.ts). Payloads carry only
-- what WebhookEventPayload already carries (pass id/handle, seal,
-- score band) — never a wallet or an exact score. Endpoint secrets
-- are NEVER stored here: only the endpoint id (a hash prefix) is
-- recorded, and the raw secret is re-provisioned from env at send
-- time. UNIQUE(endpoint_id, event_id) makes enqueue idempotent
-- across retries and restarts.
CREATE TABLE IF NOT EXISTS v2_webhook_deliveries (
  id TEXT PRIMARY KEY,
  endpoint_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending',
  last_status INT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(endpoint_id, event_id)
);
CREATE INDEX IF NOT EXISTS v2_webhook_deliveries_due_idx ON v2_webhook_deliveries (status, next_attempt_at);
-- Spiral Shield audit log (Front 3, 2026-12-19): one row per
-- evaluateShield call on a real guarded action, append-only — rows
-- are never updated or deleted by the code. Privacy: NO wallet,
-- pass id or Discord user id in plaintext — the applicant is only
-- the scoped SHA-256 shieldApplicantHash(guildId, userId) (see
-- lib/shield.ts); guild_id is plaintext because the log is reviewed
-- per guild and a server id is not a person. The table doubles as
-- the velocity counter source (shieldAttemptCounts counts rows in
-- the last hour/day), so no second counter table is needed.
CREATE TABLE IF NOT EXISTS v2_shield_decisions (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  applicant_hash TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT NOT NULL,
  detail TEXT NOT NULL,
  value_tier TEXT NOT NULL,
  method TEXT NOT NULL,
  seal TEXT NOT NULL,
  legacy_score DOUBLE PRECISION NOT NULL,
  rules_version TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_shield_decisions_guild_time_idx ON v2_shield_decisions (guild_id, decided_at);
CREATE INDEX IF NOT EXISTS v2_shield_decisions_applicant_time_idx ON v2_shield_decisions (applicant_hash, decided_at);
CREATE TABLE IF NOT EXISTS v2_zk_commitments (
  commitment TEXT PRIMARY KEY,
  pass_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_zk_commitments_pass_hash_idx ON v2_zk_commitments (pass_hash);
-- Stage 4: expired-commitment pruning DELETEs scan expires_at.
CREATE INDEX IF NOT EXISTS v2_zk_commitments_expires_idx ON v2_zk_commitments (expires_at);
-- P2-2: one live commitment per pass, enforced by the database, not
-- just by the DELETE-then-INSERT in the route. The route now upserts
-- ON CONFLICT (pass_hash) instead of two separate queries.
CREATE UNIQUE INDEX IF NOT EXISTS v2_zk_commitments_pass_hash_key ON v2_zk_commitments (pass_hash);
-- A commitment belongs to one audience (lib/zk-registry.ts). Both
-- columns are NULL on rows registered before that.
ALTER TABLE v2_zk_commitments ADD COLUMN IF NOT EXISTS audience TEXT;
ALTER TABLE v2_zk_commitments ADD COLUMN IF NOT EXISTS pass_sealed TEXT;
CREATE TABLE IF NOT EXISTS v2_zk_nullifiers (
  nullifier_hash TEXT PRIMARY KEY,
  audience TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Keyed hashes of (pass, audience) and (identity, audience): one
-- verified proof per person and audience, whatever secret made it.
ALTER TABLE v2_zk_nullifiers ADD COLUMN IF NOT EXISTS pass_key TEXT;
ALTER TABLE v2_zk_nullifiers ADD COLUMN IF NOT EXISTS identity_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS v2_zk_nullifiers_pass_key ON v2_zk_nullifiers (pass_key);
CREATE UNIQUE INDEX IF NOT EXISTS v2_zk_nullifiers_identity_key ON v2_zk_nullifiers (identity_key);
CREATE TABLE IF NOT EXISTS v2_social_passes (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_user_id TEXT NOT NULL,
  score DOUBLE PRECISION NOT NULL DEFAULT 0,
  is_sealed BOOLEAN NOT NULL DEFAULT FALSE,
  signals JSONB,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_complete_at TIMESTAMPTZ,
  UNIQUE(provider, provider_user_id)
);
ALTER TABLE v2_social_passes ADD COLUMN IF NOT EXISTS last_complete_at TIMESTAMPTZ;
-- Stage 4: explorer public sealed-social-pass count (lib/explorer.ts)
-- filters on is_public AND is_sealed.
CREATE INDEX IF NOT EXISTS v2_social_passes_public_sealed_idx
  ON v2_social_passes (is_public, is_sealed);
CREATE TABLE IF NOT EXISTS v2_social_discord_links (
  discord_user_id TEXT PRIMARY KEY,
  social_pass_id TEXT NOT NULL UNIQUE REFERENCES v2_social_passes(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS v2_social_velocity (
  day DATE NOT NULL,
  kind TEXT NOT NULL,
  ip_hash TEXT NOT NULL DEFAULT '',
  fp_hash TEXT NOT NULL DEFAULT '',
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, ip_hash, fp_hash)
);
CREATE TABLE IF NOT EXISTS v2_social_guild_velocity (
  guild_id TEXT NOT NULL,
  day DATE NOT NULL,
  hour INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, day, hour)
);
ALTER TABLE v2_discord_guilds ADD COLUMN IF NOT EXISTS allow_social BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS v2_stripe_orders_subscription_idx ON v2_stripe_orders (subscription_id);
CREATE INDEX IF NOT EXISTS v2_stripe_orders_email_idx ON v2_stripe_orders (customer_email);
-- Stage 4: "latest order for this subscription" (lib/stripe.ts) filters
-- by subscription_id and orders by created_at; the composite index
-- serves the filter and the sort with no extra sort step.
CREATE INDEX IF NOT EXISTS v2_stripe_orders_subscription_created_idx
  ON v2_stripe_orders (subscription_id, created_at DESC);
-- Audit 2026-12-26 (§7.5): health history for /status. One row per
-- health probe, at most one write per 5 minutes (the guard lives in
-- lib/health-samples.ts recordHealthSample — a single atomic
-- INSERT ... WHERE NOT EXISTS on the latest row's timestamp). Only
-- status + latencies are stored: no secrets, no IPs, no user data.
-- Rows are never deleted by the code; the 30-day window is a read
-- filter in getHealthHistory, so older samples stay available for
-- longer windows later.
CREATE TABLE IF NOT EXISTS v2_health_samples (
  id BIGSERIAL PRIMARY KEY,
  sampled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL,
  database_ms INTEGER,
  rpc_ms INTEGER,
  rate_limit_ms INTEGER
);
-- Audit 2026-12-28 (§9) — admin audit log. One row per mutating
-- admin action (issue/revoke API key, set guild plan), append-only:
-- the code never updates or deletes rows. identity_id is the
-- admin's own session identity (the panel has exactly one admin);
-- ip_hash is a truncated SHA-256 of the request IP with a fixed
-- scope, stored so entries can be correlated without keeping a
-- raw IP in the table. before_json/after_json carry the changed
-- values only (plan + endsAt, key name/prefix) — never a full key.
CREATE TABLE IF NOT EXISTS v2_admin_audit (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  identity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  before_json JSONB,
  after_json JSONB,
  ip_hash TEXT
);
CREATE INDEX IF NOT EXISTS v2_admin_audit_created_idx ON v2_admin_audit (created_at DESC);
-- Audit 2026-12-26 (§2.2, §2.6 item 6) — Discord/social id
-- hashing migration. The id columns below keep holding the id, but
-- as AES-256-GCM ciphertext from lib/crypto.ts encryptField (the
-- same in-place pattern as v2_stripe_orders.customer_email since
-- P2-5; legacy plaintext rows keep working because decryptField
-- passes non-"enc:v1:" values through). Every lookup and every
-- uniqueness check runs against the *_hash column instead — a
-- full SHA-256 (discordDbHash, scope "spiral-db:discord:*",
-- unlinkable from the truncated log hashes). The old PKs stay on
-- the id columns (they now constrain ciphertext, which is random
-- per row); 1:1 dedup is enforced by the hash unique indexes, and
-- ON CONFLICT targets them. No plaintext id is ever written by new
-- code. Backfill + cutover runbook:
-- scripts/migrate-hash-discord-ids.ts (hash-only first, deploy,
-- then encrypt in place, then verify). v2_shield_decisions.guild_id
-- and v2_social_guild_velocity.guild_id stay plaintext on purpose:
-- aggregate/audit counters with no user id and no wallet linkage.
ALTER TABLE v2_discord_guilds ADD COLUMN IF NOT EXISTS guild_id_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS v2_discord_guilds_guild_hash_key ON v2_discord_guilds (guild_id_hash);
ALTER TABLE v2_discord_links ADD COLUMN IF NOT EXISTS discord_user_id_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS v2_discord_links_user_hash_key ON v2_discord_links (discord_user_id_hash);
ALTER TABLE v2_identity_discord_links ADD COLUMN IF NOT EXISTS discord_user_id_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS v2_identity_discord_links_user_hash_key ON v2_identity_discord_links (discord_user_id_hash);
ALTER TABLE v2_social_discord_links ADD COLUMN IF NOT EXISTS discord_user_id_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS v2_social_discord_links_user_hash_key ON v2_social_discord_links (discord_user_id_hash);
ALTER TABLE v2_discord_link_codes ADD COLUMN IF NOT EXISTS discord_user_id_hash TEXT;
ALTER TABLE v2_discord_link_codes ADD COLUMN IF NOT EXISTS guild_id_hash TEXT;
CREATE INDEX IF NOT EXISTS v2_discord_link_codes_user_hash_idx ON v2_discord_link_codes (discord_user_id_hash);
ALTER TABLE v2_discord_grants ADD COLUMN IF NOT EXISTS guild_id_hash TEXT;
ALTER TABLE v2_discord_grants ADD COLUMN IF NOT EXISTS discord_user_id_hash TEXT;
-- Roles granted to this member here (encrypted JSON array). NULL on rows
-- recorded before the column existed: the server's current roles apply.
ALTER TABLE v2_discord_grants ADD COLUMN IF NOT EXISTS role_ids TEXT;
-- When lib/discord-role-expiry.ts first saw this grant's verification
-- expired. NULL while it is valid or has not been checked.
ALTER TABLE v2_discord_grants ADD COLUMN IF NOT EXISTS expiry_seen_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS v2_discord_grants_hash_key ON v2_discord_grants (guild_id_hash, discord_user_id_hash);
CREATE INDEX IF NOT EXISTS v2_discord_grants_user_hash_idx ON v2_discord_grants (discord_user_id_hash);
ALTER TABLE v2_free_grant_reservations ADD COLUMN IF NOT EXISTS guild_id_hash TEXT;
ALTER TABLE v2_free_grant_reservations ADD COLUMN IF NOT EXISTS discord_user_id_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS v2_free_grant_reservations_hash_key ON v2_free_grant_reservations (guild_id_hash, discord_user_id_hash, month);
ALTER TABLE v2_guild_plans ADD COLUMN IF NOT EXISTS guild_id_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS v2_guild_plans_guild_hash_key ON v2_guild_plans (guild_id_hash);
ALTER TABLE v2_social_passes ADD COLUMN IF NOT EXISTS provider_user_id_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS v2_social_passes_provider_hash_key ON v2_social_passes (provider, provider_user_id_hash);
ALTER TABLE v2_stripe_orders ADD COLUMN IF NOT EXISTS guild_id_hash TEXT;
CREATE INDEX IF NOT EXISTS v2_stripe_orders_guild_hash_idx ON v2_stripe_orders (guild_id_hash);
CREATE INDEX IF NOT EXISTS v2_health_samples_sampled_idx ON v2_health_samples (sampled_at);
-- Plan lifecycle (lib/billing.ts). payment_status NULL marks an order
-- recorded before these columns existed. order_session_id says where a
-- server's plan came from: a checkout session id, 'manual' (set by the
-- owner), or NULL (assigned before the column existed).
ALTER TABLE v2_stripe_orders ADD COLUMN IF NOT EXISTS payment_status TEXT;
ALTER TABLE v2_stripe_orders ADD COLUMN IF NOT EXISTS payment_intent_id TEXT;
CREATE INDEX IF NOT EXISTS v2_stripe_orders_payment_intent_idx ON v2_stripe_orders (payment_intent_id);
ALTER TABLE v2_guild_plans ADD COLUMN IF NOT EXISTS order_session_id TEXT;
-- The plan the owner had set by hand when a paid order replaced it, so
-- it can come back when that order ends. NULL when there is none.
ALTER TABLE v2_guild_plans ADD COLUMN IF NOT EXISTS manual_plan TEXT;
ALTER TABLE v2_guild_plans ADD COLUMN IF NOT EXISTS manual_ends_at TIMESTAMPTZ;
-- Latest known state of a Stripe checkout session, subscription or
-- payment intent. Kept apart from the orders because Stripe may
-- deliver an end event before the checkout event that creates the order.
CREATE TABLE IF NOT EXISTS v2_stripe_object_states (
  object_id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  reason TEXT NOT NULL,
  event_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Orders recorded before object states existed (payment_status NULL)
-- left no mark when they ended, except on the server's plan row, and the
-- next plan change overwrites that. So note the ones that provably had
-- not ended, before anything overwrites the proof. Either:
-- - the order wrote the plan the server has now (ending it would have
--   rewritten the row), or
-- - no subscription end was received since the order was created, the
--   event log reaches back that far, and the server is not on Free
--   for a reason this order could explain.
-- Later Stripe events override this state; an existing one is kept.
INSERT INTO v2_stripe_object_states (object_id, state, reason, event_at)
SELECT COALESCE(o.subscription_id, o.session_id), 'active', 'paid-before-tracking', o.claimed_at
FROM v2_stripe_orders o
JOIN v2_guild_plans p ON p.guild_id_hash = o.guild_id_hash
  OR (p.guild_id_hash IS NULL AND o.guild_id_hash IS NULL AND p.guild_id = o.guild_id)
WHERE o.payment_status IS NULL AND o.claimed_at IS NOT NULL
  AND (
    (p.plan = o.plan
      AND (p.order_session_id IS NULL OR p.order_session_id = o.session_id)
      AND p.updated_at BETWEEN o.claimed_at - interval '1 minute' AND o.claimed_at + interval '1 minute')
    OR (NOT (p.plan = 'free' AND (p.order_session_id IS NULL OR p.order_session_id IN ('manual', o.session_id)))
      AND o.created_at >= (SELECT min(received_at) FROM v2_stripe_events)
      AND NOT EXISTS (
        SELECT 1 FROM v2_stripe_events e
        WHERE e.event_type = 'customer.subscription.deleted' AND e.received_at >= o.created_at
      ))
  )
ON CONFLICT (object_id) DO NOTHING;
`;

/**
 * Additive backfill: existing passes gain a short code; nothing is deleted.
 *
 * Runs in the BACKGROUND (never awaited by ensureSchema): the old code
 * awaited up to 500 sequential UPDATEs on the first request of every
 * cold instance, adding seconds to cold-start latency. New passes get
 * their short code at insert time (app/api/auth/verify), so this only
 * covers legacy rows and nothing reads a code before it exists.
 * Bounded to 100 rows per pass; a later call picks up the rest.
 */
let backfillRunning = false;
function backfillShortCodes(pool: Pool): void {
  if (backfillRunning) return;
  backfillRunning = true;
  void (async () => {
    try {
      const { rows } = await pool.query<{ id: string }>(
        "SELECT id FROM v2_passes WHERE short_code IS NULL LIMIT 100",
      );
      for (const row of rows) {
        for (let attempt = 0; attempt < 5; attempt++) {
          try {
            await pool.query(
              "UPDATE v2_passes SET short_code = $2 WHERE id = $1 AND short_code IS NULL",
              [row.id, await newShortCode(pool)],
            );
            break;
          } catch (error) {
            if ((error as { code?: string }).code !== "23505") throw error;
            // Short-code collision: generate another one.
          }
        }
      }
    } catch (error) {
      console.error("[db] short-code backfill failed", maskSensitiveInText((error as Error)?.message ?? String(error)));
    } finally {
      backfillRunning = false;
    }
  })();
}

/** Ensures the v2 tables exist (additive only). Safe to call on every request. */
export async function ensureSchema(pool: Pool): Promise<void> {
  globalForDb.spiralSchemaReady ??= pool.query(DDL).then(() => undefined);
  try {
    await globalForDb.spiralSchemaReady;
  } catch (error) {
    globalForDb.spiralSchemaReady = undefined;
    throw error;
  }
  // Short-code backfill runs after the DDL, off the request path.
  backfillShortCodes(pool);
}
