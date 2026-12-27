import { NextResponse } from "next/server";
import { ensureSchema, getDb } from "./db";
import { getSession, type SessionData } from "./session";

/**
 * Owner admin panel (audit 2026-12-26 item 31) — the /admin surface.
 *
 * PROTECTION FIRST. There is exactly one admin: Dev, identified by
 * his identity id (the `identityId` carried in his session — see
 * GET /api/auth/session while signed in). The allowlist is a single
 * env var, SPIRALID_ADMIN_IDENTITY_ID; no identity id, wallet
 * address or email is hardcoded anywhere in this codebase.
 *
 * - Fail closed: when the env var is unset, nobody passes — not
 *   even a signed-in session.
 * - Denial is always 404, never 403: the panel must not reveal it
 *   exists. Pages use notFound(); API routes use
 *   adminNotFoundResponse().
 * - Every /admin page and every /api/admin/* route calls
 *   requireAdmin() server-side. There is no client-side-only gate.
 *
 * Setup (local only for now — NOT deployed): set
 * SPIRALID_ADMIN_IDENTITY_ID to Dev's identity id in the
 * environment the app runs in, sign in as Dev, open /admin.
 */

export const ADMIN_IDENTITY_ENV = "SPIRALID_ADMIN_IDENTITY_ID";

/**
 * Pure: does this identity id match the allowlisted owner identity?
 * Fail closed — an unset env var or a missing identity never matches.
 */
export function isAdminIdentityId(identityId: string | undefined | null): boolean {
  const allowlisted = process.env[ADMIN_IDENTITY_ENV];
  if (!allowlisted || !identityId) return false;
  return identityId === allowlisted;
}

/**
 * Server-side gate: the current session, only when it belongs to
 * the allowlisted owner identity. Wallet-only sessions carry no
 * identityId and never pass.
 */
export async function requireAdmin(): Promise<SessionData | null> {
  const session = await getSession().catch(() => null);
  if (!session || !isAdminIdentityId(session.identityId)) return null;
  return session;
}

/** API-route denial: 404, never 403 — do not reveal the panel exists. */
export function adminNotFoundResponse(): NextResponse {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

export interface UsageCounts {
  users: number | null;
  identities: number | null;
  passes: number | null;
  verifications: number | null;
  discordGrants: number | null;
  guildPlans: number | null;
  stripeOrders: number | null;
}

/**
 * Read-only usage counts for the admin panel. Counts only — no row
 * contents, no PII. A null count means that table does not exist yet
 * (identities/verifications live in their own DDL, not lib/db.ts);
 * null overall means no database is configured.
 */
export async function getUsageCounts(): Promise<UsageCounts | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const counts: UsageCounts = {
    users: null,
    identities: null,
    passes: null,
    verifications: null,
    discordGrants: null,
    guildPlans: null,
    stripeOrders: null,
  };
  const tables: [keyof UsageCounts, string][] = [
    ["users", "v2_users"],
    ["identities", "v2_identities"],
    ["passes", "v2_passes"],
    ["verifications", "v2_verifications"],
    ["discordGrants", "v2_discord_grants"],
    ["guildPlans", "v2_guild_plans"],
    ["stripeOrders", "v2_stripe_orders"],
  ];
  for (const [key, table] of tables) {
    try {
      const { rows } = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ${table}`,
      );
      counts[key] = Number(rows[0]?.count ?? 0);
    } catch {
      counts[key] = null;
    }
  }
  return counts;
}
