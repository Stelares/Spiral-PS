import { NextResponse } from "next/server";
import { ensureSchema, getDb } from "@/lib/db";
import { roleExpiryMode, runRoleExpiry } from "@/lib/discord-role-expiry";
import { RATE_LIMIT_60_PER_MIN, guardIpLimit } from "@/lib/http";
import { maskSensitiveInText } from "@/lib/mask";
import { drainAuthorized } from "@/lib/webhooks-drain";

export const dynamic = "force-dynamic";
/** Longer than the run's own time budget. */
export const maxDuration = 60;

/**
 * GET /api/discord/role-expiry: the daily check for Discord roles whose
 * verification expired (vercel.json). Does nothing unless
 * SPIRALID_DISCORD_ROLE_EXPIRY is "report" or "enforce"; see
 * lib/discord-role-expiry.ts. Same credentials as the webhook drain.
 * The answer and the log line hold counts only.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const limited = await guardIpLimit(request, "discord-role-expiry", RATE_LIMIT_60_PER_MIN);
    if (limited) return limited;
    if (!drainAuthorized(request.headers)) {
      return NextResponse.json({ success: false, error: "unauthorized" }, { status: 401 });
    }
    const mode = roleExpiryMode();
    if (mode === "off") return NextResponse.json({ success: true, mode });
    const db = getDb();
    if (!db) {
      return NextResponse.json({ success: false, error: "database_unavailable" }, { status: 503 });
    }
    await ensureSchema(db);
    const report = await runRoleExpiry(db, mode);
    console.log("[discord-role-expiry]", JSON.stringify(report));
    return NextResponse.json({ success: true, ...report });
  } catch (error) {
    console.error("[discord-role-expiry] failed", maskSensitiveInText((error as Error)?.message ?? String(error)));
    return NextResponse.json({ success: false, error: "role_expiry_failed" }, { status: 503 });
  }
}
