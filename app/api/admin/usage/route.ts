import { NextResponse } from "next/server";
import { adminNotFoundResponse, getUsageCounts, requireAdmin } from "@/lib/admin";

export const dynamic = "force-dynamic";

/** Admin: read-only usage counts. Counts only — no row contents, no PII. */
export async function GET() {
  if (!(await requireAdmin())) return adminNotFoundResponse();
  const counts = await getUsageCounts();
  if (!counts) {
    return NextResponse.json({ error: "Database not configured" }, { status: 503 });
  }
  return NextResponse.json({ counts });
}
