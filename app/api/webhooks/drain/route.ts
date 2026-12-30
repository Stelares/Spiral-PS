import { NextResponse } from "next/server";
import { ensureSchema, getDb } from "@/lib/db";
import { RATE_LIMIT_60_PER_MIN, guardIpLimit } from "@/lib/http";
import { drainAuthorized, drainWebhookQueueDb } from "@/lib/webhooks-drain";
import { deliveryEnabled, loadEndpointsFromEnv } from "@/lib/webhooks-delivery";
import { maskSensitiveInText } from "@/lib/mask";

export const dynamic = "force-dynamic";
/** Longer than the drain's time budget (SCHEDULED_DRAIN_LIMITS) plus
 *  one delivery timeout. */
export const maxDuration = 60;

/**
 * GET or POST /api/webhooks/drain — audit item 22: the delivery
 * drain. Vercel Cron Jobs call with GET; manual calls and external
 * schedulers may use either.
 *
 * Before this route, processDueDeliveriesDb had no caller outside
 * tests, so enqueued webhook events were never delivered. This
 * route is the reliable drain; a Vercel Cron Job calls it once a
 * day (vercel.json, `0 2 * * *` UTC — the Hobby plan allows Cron
 * Jobs once per day), and any external scheduler or manual call
 * can hit it more often with the drain secret.
 *
 * Auth (either credential; both compared in constant time, fail
 * closed when the env var is unset — see lib/webhooks-drain.ts):
 * - `Authorization: Bearer $CRON_SECRET` — the standard Vercel
 *   cron mechanism; Vercel sends it automatically.
 * - `x-webhook-drain-secret: $SPIRALID_WEBHOOK_DRAIN_SECRET` —
 *   manual calls and external schedulers.
 *
 * Responses (no secret is ever logged or returned):
 * - 401 `{ success: false, error: "unauthorized" }` — no valid
 *   credential presented.
 * - 404 `{ success: false, error: "webhooks_not_configured" }` —
 *   authorized, but webhooks are off (SPIRALID_WEBHOOKS_ENABLED
 *   is not "1") or no endpoint is configured. 404 rather than
 *   401 so the route does not confirm the feature's state to
 *   unauthenticated callers — auth is checked first.
 * - 503 `{ success: false, error: "database_unavailable" }` —
 *   no database configured; 503 `drain_failed` if the drain
 *   itself throws. The route never throws.
 * - 200 `{ success: true, attempted, delivered, deadLettered,
 *   stillPending }` — the drain ran. A zeroed result with
 *   deliveries still pending means the queue read failed; see
 *   the server logs for the [webhooks-drain] line.
 */
async function drain(request: Request): Promise<Response> {
  try {
    // Area 5: 60/min per IP, limit-only — NO origin check: the Vercel
    // Cron Job (vercel.json, once/day) sends no Origin header, and
    // guardedRoute would reject it. The secret auth below is still
    // the gate; the limit only caps unauthenticated secret-guessing
    // floods before any DB work happens.
    const limited = await guardIpLimit(request, "webhooks-drain", RATE_LIMIT_60_PER_MIN);
    if (limited) return limited;
    if (!drainAuthorized(request.headers)) {
      return NextResponse.json({ success: false, error: "unauthorized" }, { status: 401 });
    }
    const endpoints = loadEndpointsFromEnv();
    if (!deliveryEnabled(endpoints)) {
      return NextResponse.json(
        { success: false, error: "webhooks_not_configured" },
        { status: 404 },
      );
    }
    const db = getDb();
    if (!db) {
      console.error("[webhooks-drain] no database configured");
      return NextResponse.json(
        { success: false, error: "database_unavailable" },
        { status: 503 },
      );
    }
    // Best-effort: create the queue table on a fresh database so
    // the first drain does not fail on a missing table. A failure
    // here changes nothing — the drain below degrades to a zeroed
    // result instead of throwing.
    await ensureSchema(db).catch(() => undefined);
    const result = await drainWebhookQueueDb(db, endpoints);
    return NextResponse.json({ success: true, ...result }, { status: 200 });
  } catch (err) {
    console.error(
      "[webhooks-drain] drain failed",
      maskSensitiveInText(err instanceof Error ? err.message : "unknown"),
    );
    return NextResponse.json({ success: false, error: "drain_failed" }, { status: 503 });
  }
}

export { drain as GET, drain as POST };
