-- Spiral ID — test-row cleanup (2026-12-17)
--
-- HOW TO RUN: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/cleanup-test-rows.sql
-- The operator running this must hold the database URL; it is never
-- pasted in chat, code or docs. Review the SELECT output in step 1
-- before letting the DELETEs in step 2 run.
--
-- WHY THIS IS CONSERVATIVE: a fresh real user looks exactly like a
-- test wallet — private pass, no handle, score 0. There is NO data
-- marker that proves a row is a test row (e2e scripts use throwaway
-- wallets and log only masked addresses). So this script deletes
-- ONLY rows that are expired by their own timestamps, and LISTS
-- candidate test users for a human to confirm. Deleting candidates
-- without confirmation would risk deleting real users.
--
-- Safe to run repeatedly: all DELETEs are idempotent (expired rows
-- only) and wrapped in one transaction.

BEGIN;

-- ============================================================
-- Step 1 — AUDIT ONLY (no deletes): what exists, by category.
-- Read this output first. If any count surprises you, STOP here
-- (ROLLBACK) and investigate before re-running.
-- ============================================================
SELECT 'users_total' AS what, count(*) AS n FROM v2_users;
SELECT 'passes_total' AS what, count(*) AS n FROM v2_passes;
SELECT 'passes_public' AS what, count(*) AS n FROM v2_passes WHERE is_public;
SELECT 'passes_with_handle' AS what, count(*) AS n FROM v2_passes WHERE handle IS NOT NULL;
SELECT 'api_keys_active' AS what, count(*) AS n FROM v2_api_keys WHERE revoked_at IS NULL;
SELECT 'discord_links' AS what, count(*) AS n FROM v2_discord_links;
SELECT 'discord_grants' AS what, count(*) AS n FROM v2_discord_grants;
SELECT 'stripe_orders' AS what, count(*) AS n FROM v2_stripe_orders;
SELECT 'guild_plans' AS what, count(*) AS n FROM v2_guild_plans;
SELECT 'zk_commitments' AS what, count(*) AS n FROM v2_zk_commitments;
SELECT 'revoked_sessions_expired' AS what, count(*) AS n FROM v2_revoked_sessions WHERE expires_at <= now();
SELECT 'rate_limits_expired' AS what, count(*) AS n FROM v2_rate_limits WHERE expires_at <= now();
SELECT 'link_codes_expired_unused' AS what, count(*) AS n FROM v2_discord_link_codes WHERE expires_at <= now() AND used_at IS NULL;
SELECT 'zk_commitments_expired' AS what, count(*) AS n FROM v2_zk_commitments WHERE expires_at <= now();

-- Candidate test users — LIST ONLY, never auto-deleted here:
-- private, handle-less, score 0, no API keys, no Discord link/grant.
-- A human must confirm each address (e.g. by matching e2e-run dates)
-- before deleting any of these.
SELECT u.address, u.created_at
FROM v2_users u
JOIN v2_passes p ON p.address = u.address
WHERE u.score = 0 AND p.is_public = false AND p.handle IS NULL
  AND NOT EXISTS (SELECT 1 FROM v2_api_keys k WHERE k.address = u.address)
  AND NOT EXISTS (SELECT 1 FROM v2_discord_links l WHERE l.pass_id = p.id)
ORDER BY u.created_at;

-- ============================================================
-- Step 2 — DELETE only rows that are expired by their own TTL.
-- Expired nonces/sessions/rate limits already self-prune in code;
-- these DELETEs just reclaim the stragglers.
-- ============================================================
DELETE FROM v2_revoked_sessions WHERE expires_at <= now();
DELETE FROM v2_rate_limits WHERE expires_at <= now();
DELETE FROM v2_discord_link_codes WHERE expires_at <= now() AND used_at IS NULL;
DELETE FROM v2_zk_commitments WHERE expires_at <= now();

-- ============================================================
-- Step 3 — verify counts after the deletes.
-- ============================================================
SELECT 'revoked_sessions_left' AS what, count(*) AS n FROM v2_revoked_sessions;
SELECT 'rate_limits_left' AS what, count(*) AS n FROM v2_rate_limits;

COMMIT;

-- What this script deliberately does NOT delete:
--  * v2_users / v2_passes rows (no proof a row is a test row).
--  * v2_stripe_orders (payment records — keep for accounting).
--  * v2_guild_plans / v2_discord_guilds (production config).
--  * The public demo pass ("demo") — it is hardcoded in lib/pass.ts,
--    not a database row; nothing to delete.
