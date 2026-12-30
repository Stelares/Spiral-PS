import { ensureSchema, getDb } from "./db";
import { decryptId, discordDbHash, encryptField } from "./crypto";

/**
 * Guild plans — manual assignment by Dev, or Stripe fulfillment.
 *
 * Plans are assigned by Dev (owner) only, by hand: either with
 * `bun scripts/set-guild-plan.ts <guildId> <plan> [endsAt]` (needs the
 * production DATABASE_URL in the environment where it runs) or with
 * the SQL in `scripts/set-guild-plan.ts` — or automatically by the Stripe webhook
 * (app/api/stripe/webhook/route.ts) plus the buyer claim on
 * /pricing/success. Paid plans check out through Stripe Payment Links
 * (see lib/stripe.ts) — checkout is live. There is no
 * self-service upgrade in Discord: a server admin cannot upgrade
 * their own server from inside Discord.
 *
 * - free: bot in 1 server, 100 verified members / calendar month,
 *   minimum score fixed at 50 (the seal bar).
 * - community ($9/mo): unlimited verified members, custom min score.
 * - growth ($19/mo): like community — the intermediate tier between
 *   Community and Platform, for growing communities that outgrew
 *   Community but don't need API scale yet. Checks out with Stripe
 *   like the other paid plans (price_1Ur4H7BDLJgwjfhREuFGKZd7).
 * - campaign ($29): like community, but time-boxed — ends_at must be
 *   set; when it passes, the guild falls back to free.
 * - platform ($49/mo): like community, for API-scale use. (API keys
 *   themselves are still issued by hand; the 600 req/min key limit
 *   is the platform tier in practice — see lib/api-keys.ts.)
 *
 * "Verified this month" counts distinct members granted the role
 * with granted_at in the current UTC calendar month (v2_discord_grants
 * is upserted per member, so a re-verify does not double-count).
 */

export type PlanId = "free" | "community" | "growth" | "campaign" | "platform";

export const PLAN_IDS: PlanId[] = ["free", "community", "growth", "campaign", "platform"];

export function isPlanId(value: string): value is PlanId {
  return (PLAN_IDS as string[]).includes(value);
}

export interface PlanDef {
  id: PlanId;
  name: string;
  /** Verified members per calendar month; null = unlimited. */
  monthlyLimit: number | null;
  customMinScore: boolean;
  timeBoxed: boolean;
}

export const PLANS: Record<PlanId, PlanDef> = {
  free: { id: "free", name: "Free", monthlyLimit: 100, customMinScore: false, timeBoxed: false },
  community: { id: "community", name: "Community", monthlyLimit: null, customMinScore: true, timeBoxed: false },
  growth: { id: "growth", name: "Growth", monthlyLimit: null, customMinScore: true, timeBoxed: false },
  campaign: { id: "campaign", name: "Campaign", monthlyLimit: null, customMinScore: true, timeBoxed: true },
  platform: { id: "platform", name: "Platform", monthlyLimit: null, customMinScore: true, timeBoxed: false },
};

export interface GuildPlan {
  guildId: string;
  plan: PlanId;
  endsAt: string | null;
}

export interface GuildPlanRow extends GuildPlan {
  updatedAt: string | null;
}

/** Owner/admin listing: every stored guild plan, most recently updated first. */
export async function listGuildPlans(): Promise<GuildPlanRow[] | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  const { rows } = await db.query<{
    guild_id: string;
    plan: string;
    ends_at: Date | null;
    updated_at: Date | null;
  }>(
    "SELECT guild_id, plan, ends_at, updated_at FROM v2_guild_plans ORDER BY updated_at DESC",
  );
  return rows
    .map((row) => {
      // guild_id is ciphertext at rest; an undecryptable row cannot
      // be shown to the admin (fail-closed — skip it, don't leak it).
      const guildId = decryptId(row.guild_id);
      if (!guildId) return null;
      return {
        guildId,
        plan: isPlanId(row.plan) ? row.plan : "free",
        endsAt: row.ends_at ? new Date(row.ends_at).toISOString() : null,
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
      };
    })
    .filter((row): row is GuildPlanRow => row !== null);
}

export function planIsActive(plan: PlanId, endsAt: Date | null): boolean {
  if (plan === "free") return true;
  if (!endsAt) return plan !== "campaign"; // campaign without an end date is not a campaign
  return endsAt.getTime() > Date.now();
}

/** Effective plan for a guild: stored plan, or free when expired/missing. */
export async function getGuildPlan(guildId: string): Promise<GuildPlan> {
  const db = getDb();
  if (!db) return { guildId, plan: "free", endsAt: null };
  await ensureSchema(db);
  const { rows } = await db.query<{ plan: string; ends_at: Date | null }>(
    "SELECT plan, ends_at FROM v2_guild_plans WHERE guild_id_hash = $1 OR (guild_id = $2 AND guild_id_hash IS NULL)",
    [discordDbHash("guild", guildId), guildId],
  );
  const row = rows[0];
  if (!row || !isPlanId(row.plan)) return { guildId, plan: "free", endsAt: null };
  if (!planIsActive(row.plan, row.ends_at)) {
    return { guildId, plan: "free", endsAt: row.ends_at ? new Date(row.ends_at).toISOString() : null };
  }
  return {
    guildId,
    plan: row.plan,
    endsAt: row.ends_at ? new Date(row.ends_at).toISOString() : null,
  };
}

/** Owner-only assignment (see header). Campaign requires an end date. */
export async function setGuildPlan(
  guildId: string,
  plan: PlanId,
  endsAt?: Date | null,
): Promise<GuildPlan> {
  const db = getDb();
  if (!db) throw new Error("Database not configured");
  if (plan === "campaign" && !endsAt) {
    throw new Error("Campaign plan requires an end date");
  }
  await ensureSchema(db);
  await writeGuildPlan(db, guildId, plan, endsAt ?? null, MANUAL_PLAN_SOURCE);
  return getGuildPlan(guildId);
}

/** v2_guild_plans.order_session_id for a plan the owner set by hand. */
export const MANUAL_PLAN_SOURCE = "manual";

/** Minimal DB surface: a pg Pool or a client inside a transaction. */
export interface PlanDbLike {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }>;
}

/** A plan the owner set by hand, kept while a paid order replaces it. */
export interface ManualPlan {
  plan: PlanId;
  endsAt: Date | null;
}

/**
 * Stores a guild's plan together with where it came from: a checkout
 * session id, or MANUAL_PLAN_SOURCE. `replaced` is the plan set by hand
 * that comes back when the order ends. Callers decide whether the change
 * is allowed (setGuildPlan for the owner, lib/billing.ts for orders).
 */
export async function writeGuildPlan(
  db: PlanDbLike,
  guildId: string,
  plan: PlanId,
  endsAt: Date | null,
  source: string,
  replaced: ManualPlan | null = null,
): Promise<void> {
  const manual = [replaced?.plan ?? null, replaced?.endsAt?.toISOString() ?? null];
  const hash = discordDbHash("guild", guildId);
  const ends = endsAt ? endsAt.toISOString() : null;
  // Adopt a legacy (pre-migration, plaintext, hash NULL) row instead
  // of inserting a second one for the same guild.
  const adopted = await db.query(
    `UPDATE v2_guild_plans
     SET guild_id = $1, guild_id_hash = $2, plan = $3, ends_at = $4, order_session_id = $6,
         manual_plan = $7, manual_ends_at = $8, updated_at = now()
     WHERE guild_id = $5 AND guild_id_hash IS NULL`,
    [encryptField(guildId), hash, plan, ends, guildId, source, ...manual],
  );
  if ((adopted.rowCount ?? 0) > 0) return;
  await db.query(
    `INSERT INTO v2_guild_plans (guild_id, guild_id_hash, plan, ends_at, order_session_id, manual_plan, manual_ends_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (guild_id_hash) DO UPDATE
       SET guild_id = EXCLUDED.guild_id, plan = EXCLUDED.plan,
           ends_at = EXCLUDED.ends_at, order_session_id = EXCLUDED.order_session_id,
           manual_plan = EXCLUDED.manual_plan, manual_ends_at = EXCLUDED.manual_ends_at,
           updated_at = now()`,
    [encryptField(guildId), hash, plan, ends, source, ...manual],
  );
}

function monthStartUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** Pure: the UTC-month bucket key (YYYY-MM-01) a reservation belongs to. */
export function freeGrantMonthKey(now = new Date()): string {
  return monthStartUtc(now).toISOString().slice(0, 10);
}

/**
 * P2-1 — atomic Free-cap reservation. Reserves one of the guild's
 * monthly Free slots for this member. The check (distinct grants
 * this month, counting both granted roles AND earlier reservations)
 * and the insert run inside ONE transaction holding a per-guild
 * advisory lock, so two concurrent grants at the cap (e.g. 99/100)
 * are serialized: the second sees the first's reservation and is
 * refused. Re-verifies of an already-granted/reserved member are
 * free. Unlimited plans always succeed without a row. Returns false
 * when the cap is hit. Call this BEFORE granting the Discord role,
 * not after.
 */
export async function reserveFreeGrantSlot(
  guildId: string,
  discordUserId: string,
): Promise<boolean> {
  const guildPlan = await getGuildPlan(guildId);
  const plan = PLANS[guildPlan.plan];
  if (plan.monthlyLimit === null) return true;
  const db = getDb();
  if (!db) return false;
  await ensureSchema(db);
  const month = freeGrantMonthKey();
  const guildHash = discordDbHash("guild", guildId);
  const userHash = discordDbHash("user", discordUserId);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`free-cap:${guildId}`]);
    const { rows } = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM (
         SELECT COALESCE(discord_user_id_hash, discord_user_id) AS who FROM v2_discord_grants
           WHERE (guild_id_hash = $1 OR (guild_id = $2 AND guild_id_hash IS NULL)) AND granted_at >= $3
         UNION
         SELECT COALESCE(discord_user_id_hash, discord_user_id) AS who FROM v2_free_grant_reservations
           WHERE (guild_id_hash = $1 OR (guild_id = $2 AND guild_id_hash IS NULL)) AND month = $4
       ) used`,
      [guildHash, guildId, month, month],
    );
    const used = Number(rows[0]?.n ?? 0);
    const already = await client.query(
      `SELECT 1 FROM v2_discord_grants
        WHERE ((guild_id_hash = $1 AND discord_user_id_hash = $2)
           OR (guild_id = $3 AND discord_user_id = $4 AND guild_id_hash IS NULL AND discord_user_id_hash IS NULL))
          AND granted_at >= $5
       UNION ALL
       SELECT 1 FROM v2_free_grant_reservations
        WHERE ((guild_id_hash = $1 AND discord_user_id_hash = $2)
           OR (guild_id = $3 AND discord_user_id = $4 AND guild_id_hash IS NULL AND discord_user_id_hash IS NULL))
          AND month = $6 LIMIT 1`,
      [guildHash, userHash, guildId, discordUserId, month, month],
    );
    if (already.rows.length === 0 && used >= plan.monthlyLimit) {
      await client.query("ROLLBACK");
      return false;
    }
    // Adopt a legacy reservation row for this guild + member + month
    // instead of inserting a second one.
    await client.query(
      `UPDATE v2_free_grant_reservations
       SET guild_id = $1, guild_id_hash = $2, discord_user_id = $3, discord_user_id_hash = $4
       WHERE guild_id = $5 AND discord_user_id = $6 AND month = $7
         AND guild_id_hash IS NULL AND discord_user_id_hash IS NULL`,
      [
        encryptField(guildId),
        guildHash,
        encryptField(discordUserId),
        userHash,
        guildId,
        discordUserId,
        month,
      ],
    );
    await client.query(
      `INSERT INTO v2_free_grant_reservations (guild_id, guild_id_hash, discord_user_id, discord_user_id_hash, month)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (guild_id_hash, discord_user_id_hash, month) DO UPDATE SET reserved_at = now()`,
      [encryptField(guildId), guildHash, encryptField(discordUserId), userHash, month],
    );
    await client.query("COMMIT");
    return true;
  } catch {
    await client.query("ROLLBACK").catch(() => null);
    return false;
  } finally {
    client.release();
  }
}

/** Distinct members granted the role this UTC calendar month. */
export async function monthlyVerifiedCount(guildId: string): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  await ensureSchema(db);
  const { rows } = await db.query<{ count: string }>(
    `SELECT count(DISTINCT COALESCE(discord_user_id_hash, discord_user_id))::text AS count
     FROM v2_discord_grants
     WHERE (guild_id_hash = $1 OR (guild_id = $2 AND guild_id_hash IS NULL)) AND granted_at >= $3`,
    [discordDbHash("guild", guildId), guildId, monthStartUtc()],
  );
  return Number(rows[0]?.count ?? 0);
}

/** Was this member already granted (counted) this month? Re-verifies are free. */
export async function alreadyGrantedThisMonth(guildId: string, discordUserId: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;
  await ensureSchema(db);
  const { rows } = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM v2_discord_grants
     WHERE ((guild_id_hash = $1 AND discord_user_id_hash = $2)
        OR (guild_id = $3 AND discord_user_id = $4 AND guild_id_hash IS NULL AND discord_user_id_hash IS NULL))
       AND granted_at >= $5`,
    [
      discordDbHash("guild", guildId),
      discordDbHash("user", discordUserId),
      guildId,
      discordUserId,
      monthStartUtc(),
    ],
  );
  return Number(rows[0]?.count ?? 0) > 0;
}

export interface GrantCheck {
  plan: PlanDef;
  used: number;
  allowed: boolean;
  /** Human-readable limit, e.g. "100" or "unlimited". */
  limitLabel: string;
}

/** Can this guild grant one more Verified Human role this month? */
export async function checkGrantAllowed(guildId: string, discordUserId: string): Promise<GrantCheck> {
  const guildPlan = await getGuildPlan(guildId);
  const plan = PLANS[guildPlan.plan];
  const used = await monthlyVerifiedCount(guildId);
  if (plan.monthlyLimit === null) {
    return { plan, used, allowed: true, limitLabel: "unlimited" };
  }
  if (await alreadyGrantedThisMonth(guildId, discordUserId)) {
    return { plan, used, allowed: true, limitLabel: String(plan.monthlyLimit) };
  }
  return {
    plan,
    used,
    allowed: used < plan.monthlyLimit,
    limitLabel: String(plan.monthlyLimit),
  };
}

export function freeLimitMessage(used: number, limit: number): string {
  return (
    `This server is on the **Free** plan and already verified **${used}/${limit}** members this month. ` +
    "New members can't get the Verified Human role until next month — or the server can upgrade to Community (unlimited verifications) by emailing support@spiralid.com."
  );
}
