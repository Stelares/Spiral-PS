import { NextResponse } from "next/server";
import { adminNotFoundResponse, listAdminAudit, requireAdmin } from "@/lib/admin";
import { RATE_LIMIT_60_PER_MIN, guardIpLimit } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Admin: read the audit log (newest first, 50 entries). Owner-only,
 * same 404 gate as every other /api/admin/* route — the log is only
 * ever read from the /admin panel itself.
 */
export async function GET(request: Request) {
  const limited = await guardIpLimit(request, "admin", RATE_LIMIT_60_PER_MIN);
  if (limited) return limited;
  if (!(await requireAdmin())) return adminNotFoundResponse();
  const entries = await listAdminAudit(50);
  if (!entries) {
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }
  return NextResponse.json({ entries });
}
