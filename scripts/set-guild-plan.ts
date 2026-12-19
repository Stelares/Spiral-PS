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
 * Or the equivalent SQL (see DESIGN.md):
 *   INSERT INTO v2_guild_plans (guild_id, plan, ends_at)
 *   VALUES ('<guildId>', 'community', NULL)
 *   ON CONFLICT (guild_id) DO UPDATE
 *     SET plan = EXCLUDED.plan, ends_at = EXCLUDED.ends_at, updated_at = now();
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
