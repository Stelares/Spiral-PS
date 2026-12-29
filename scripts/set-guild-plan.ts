/**
 * Owner-only plan assignment for a Discord guild — no billing, no
 * checkout. Run with the production DATABASE_URL in the environment:
 *
 *   bun scripts/set-guild-plan.ts <guildId> <free|community|campaign|platform> [endsAt]
 *
 * endsAt is an ISO date (required for campaign, optional for the rest).
 * Examples:
 *   bun scripts/set-guild-plan.ts 1582737720625860640 community
 *   bun scripts/set-guild-plan.ts 1582737720625860640 campaign 2027-01-31T00:00:00Z
 *
 * Or the equivalent SQL below — guild_id is ciphertext at
 * rest (audit 2026-12-26 §2.6 item 6), so the upsert keys on the hash:
 *
 *   INSERT INTO v2_guild_plans (guild_id, guild_id_hash, plan, ends_at, order_session_id)
 *   VALUES (encrypt('<guildId>'), sha256('<guildId>'), 'community', NULL, 'manual')
 *   ON CONFLICT (guild_id_hash) DO UPDATE
 *     SET plan = EXCLUDED.plan, ends_at = EXCLUDED.ends_at,
 *         order_session_id = 'manual', updated_at = now();
 *
 * ('manual' keeps the plan when a Stripe order of this server ends;
 * encrypt()/sha256() stand for lib/crypto.ts encryptField() /
 * discordDbHash("guild", …) — use this script instead of raw SQL.)
 */
import { getGuildPlan, isPlanId, setGuildPlan, type PlanId } from "../lib/plans";

const [guildId, planArg, endsAtArg] = process.argv.slice(2);
if (!guildId || !planArg || !isPlanId(planArg)) {
  console.error("Usage: bun scripts/set-guild-plan.ts <guildId> <free|community|campaign|platform> [endsAt ISO]");
  process.exit(2);
}
const plan = planArg as PlanId;
let endsAt: Date | null = null;
if (endsAtArg) {
  endsAt = new Date(endsAtArg);
  if (Number.isNaN(endsAt.getTime())) {
    console.error("Invalid endsAt date (use ISO, e.g. 2027-01-31T00:00:00Z)");
    process.exit(2);
  }
}
try {
  const result = await setGuildPlan(guildId, plan, endsAt);
  const check = await getGuildPlan(guildId);
  console.log(`Guild ${guildId} → plan ${result.plan}${result.endsAt ? ` until ${result.endsAt}` : ""} (effective: ${check.plan})`);
} catch (error) {
  console.error("Failed to set plan:", (error as Error)?.message);
  process.exit(1);
}
process.exit(0);
