import { NextResponse } from "next/server";
import { adminNotFoundResponse, requireAdmin } from "@/lib/admin";
import {
  getGuildPlan,
  isPlanId,
  listGuildPlans,
  setGuildPlan,
  type PlanId,
} from "@/lib/plans";

export const dynamic = "force-dynamic";

/** Admin: list every stored guild plan. */
export async function GET() {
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
  if (!(await requireAdmin())) return adminNotFoundResponse();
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
    const result = await setGuildPlan(guildId, plan, endsAt);
    // setGuildPlan returns the effective plan; confirm the stored row too.
    const check = await getGuildPlan(guildId);
    return NextResponse.json({ plan: result, effectivePlan: check.plan });
  } catch (error) {
    const message = (error as Error)?.message ?? "Failed to set plan";
    const status = message === "Database not configured" ? 503 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
