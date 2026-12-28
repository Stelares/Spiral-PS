import { NextResponse } from "next/server";
import { adminNotFoundResponse, getUsageCounts, requireAdmin } from "@/lib/admin";
import { RATE_LIMIT_60_PER_MIN, guardIpLimit } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Admin: read-only usage counts. Counts only — no row contents, no PII. */
export async function GET(request: Request) {
  // Rate limit before the 404 gate (audit 2026-12-28 §9).
  const limited = await guardIpLimit(request, "admin", RATE_LIMIT_60_PER_MIN);
  if (limited) return limited;
  if (!(await requireAdmin())) return adminNotFoundResponse();
  const counts = await getUsageCounts();
  if (!counts) {
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }
  return NextResponse.json({ counts });
}
