import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { hashesEqual } from "./crypto";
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
  return hashesEqual(identityId, allowlisted);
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

export interface AdminAuditRow {
  id: number;
  createdAt: string;
  identityId: string;
  action: string;
  target: string;
  before: unknown;
  after: unknown;
}

/**
 * Append one admin action to the audit log (audit 2026-12-28 §9).
 * Best-effort and never throws: a logging failure must never block
 * the admin action it records. The IP is stored only as a truncated
 * SHA-256 with a fixed scope — enough to correlate entries, never
 * a raw IP in the table. before/after carry the changed values
 * only (plan + endsAt, key name/prefix) — never a full key.
 */
export async function logAdminAction(input: {
  identityId: string;
  action: string;
  target: string;
  before?: unknown;
  after?: unknown;
  request?: Request;
}): Promise<void> {
  try {
    const db = getDb();
    if (!db) return;
    await ensureSchema(db);
    // Same IP rule as lib/http.ts clientKey: prefer the
    // platform-set x-real-ip; the first x-forwarded-for entry is
    // client-controllable, the last one is appended by the proxy.
    const forwarded = input.request?.headers
      .get("x-forwarded-for")
      ?.split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const ip = input.request?.headers.get("x-real-ip")?.trim() || forwarded?.[forwarded.length - 1] || "unknown";
    const ipHash = createHash("sha256").update(`spiral-admin-audit:${ip}`).digest("hex").slice(0, 16);
    await db.query(
      `INSERT INTO v2_admin_audit (identity_id, action, target, before_json, after_json, ip_hash)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        input.identityId,
        input.action,
        input.target,
        input.before === undefined ? null : JSON.stringify(input.before),
        input.after === undefined ? null : JSON.stringify(input.after),
        ipHash,
      ],
    );
  } catch {
    // Audit logging is best-effort — see the doc comment above.
  }
}

/** Newest admin audit entries, for the /admin panel only. Never throws. */
export async function listAdminAudit(limit = 50): Promise<AdminAuditRow[] | null> {
  const db = getDb();
  if (!db) return null;
  try {
    await ensureSchema(db);
    const { rows } = await db.query<{
      id: string;
      created_at: Date | string;
      identity_id: string;
      action: string;
      target: string;
      before_json: unknown;
      after_json: unknown;
    }>(
      `SELECT id, created_at, identity_id, action, target, before_json, after_json
       FROM v2_admin_audit ORDER BY created_at DESC, id DESC LIMIT $1`,
      [Math.max(1, Math.min(200, limit))],
    );
    return rows.map((row) => ({
      id: Number(row.id),
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      identityId: row.identity_id,
      action: row.action,
      target: row.target,
      before: row.before_json ?? null,
      after: row.after_json ?? null,
    }));
  } catch {
    return null;
  }
}
