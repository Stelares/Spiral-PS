import { NextResponse } from "next/server";
import { adminNotFoundResponse, logAdminAction, requireAdmin } from "@/lib/admin";
import { RATE_LIMIT_60_PER_MIN, guardIpLimit, guardOrigin } from "@/lib/http";
import {
  getGuildPlan,
  isPlanId,
  listGuildPlans,
  setGuildPlan,
  type PlanId,
} from "@/lib/plans";

export const dynamic = "force-dynamic";

/** Admin: list every stored guild plan. */
export async function GET(request: Request) {
  // Rate limit before the 404 gate (audit 2026-12-28 §9).
  const limited = await guardIpLimit(request, "admin", RATE_LIMIT_60_PER_MIN);
  if (limited) return limited;
  if (!(await requireAdmin())) return adminNotFoundResponse();
  const plans = await listGuildPlans();
  if (!plans) {
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }
  return NextResponse.json({ plans });
}

/**
 * Admin: assign/change a plan for a guild — same semantics as
 * `bun scripts/set-guild-plan.ts <guildId> <plan> [endsAt]`.
 * Body: { guildId, plan, endsAt? } (endsAt ISO, required for campaign).
 */
export async function POST(request: Request) {
  // P2-1 (2026-12-28): CSRF origin check first, same pattern as
  // every other session-cookie POST (guardedRoute / recovery-codes).
  // These are the highest-privilege mutating routes (set guild plan);
  // SameSite=Lax alone does not stop same-site or subdomain attacks.
  const origin = guardOrigin(request);
  if (origin) return origin;
  const limited = await guardIpLimit(request, "admin", RATE_LIMIT_60_PER_MIN);
  if (limited) return limited;
  const session = await requireAdmin();
  if (!session) return adminNotFoundResponse();
  const body: unknown = await request.json().catch(() => null);
  const record = (body ?? {}) as Record<string, unknown>;
  const guildId = typeof record.guildId === "string" ? record.guildId.trim() : "";
  const planArg = typeof record.plan === "string" ? record.plan : "";
  if (!guildId) {
    return NextResponse.json({ error: "guildId is required" }, { status: 400 });
  }
  if (!isPlanId(planArg)) {
    return NextResponse.json({ error: "plan must be one of free, community, growth, campaign, platform" }, { status: 400 });
  }
  const plan = planArg as PlanId;
  let endsAt: Date | null = null;
  if (typeof record.endsAt === "string" && record.endsAt.trim()) {
    endsAt = new Date(record.endsAt);
    if (Number.isNaN(endsAt.getTime())) {
      return NextResponse.json({ error: "endsAt must be an ISO date" }, { status: 400 });
    }
  }
  try {
    // The campaign end date is enforced in setGuildPlan itself
    // ("Campaign plan requires an end date") — the route only
    // validates the format when one is given.
    const before = await getGuildPlan(guildId);
    const result = await setGuildPlan(guildId, plan, endsAt);
    // setGuildPlan returns the effective plan; confirm the stored row too.
    const check = await getGuildPlan(guildId);
    await logAdminAction({
      identityId: session.identityId ?? "unknown",
      action: "guild_plan.set",
      target: guildId,
      before: { plan: before.plan, endsAt: before.endsAt },
      after: { plan: result.plan, endsAt: result.endsAt },
      request,
    });
    return NextResponse.json({ plan: result, effectivePlan: check.plan });
  } catch (error) {
    const message = (error as Error)?.message ?? "Failed to set plan";
    const status = message === "Database not configured" ? 503 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
