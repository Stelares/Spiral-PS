import { hashesEqual } from "./crypto";
import {
  deliveryEnabled,
  loadEndpointsFromEnv,
  type ProcessDeliveriesResult,
  type WebhookEndpoint,
} from "./webhooks-delivery";
import {
  INLINE_DRAIN_LIMITS,
  processDueDeliveriesDb,
  SCHEDULED_DRAIN_LIMITS,
  type ProcessLimits,
  type WebhookQueueDbLike,
} from "./webhooks-queue-db";

/**
 * Audit item 22 — webhook delivery drain.
 *
 * Before this module, `processDueDeliveriesDb` had no caller
 * outside tests: with SPIRALID_WEBHOOKS_ENABLED=1 events were
 * enqueued in `v2_webhook_deliveries` and never delivered. The
 * drain closes that gap in two ways:
 *
 * 1. Scheduled (reliable): /api/webhooks/drain
 *    (app/api/webhooks/drain/route.ts) runs drainWebhookQueueDb.
 *    A Vercel Cron Job calls it once a day (vercel.json) — the
 *    Hobby plan allows Cron Jobs once per day, firing at any point
 *    inside the scheduled hour, UTC.
 * 2. Inline (best-effort): emitWebhookEventDb triggers a
 *    fire-and-forget drain right after enqueueing, so delivery is
 *    usually attempted within seconds; the scheduled drain is the
 *    backstop for anything the inline attempt missed (e.g. the
 *    serverless runtime freezing before it finished).
 *
 * Secrets: the drain route accepts either the Vercel cron
 * mechanism (`Authorization: Bearer $CRON_SECRET`, sent
 * automatically by Vercel Cron Jobs) or the dedicated drain
 * secret (`x-webhook-drain-secret: $SPIRALID_WEBHOOK_DRAIN_SECRET`,
 * for manual calls and external schedulers). Both are compared in
 * constant time via hashesEqual; the route fails closed when the
 * corresponding variable is unset. No secret is ever logged.
 */

const ZEROED_RESULT: ProcessDeliveriesResult = {
  attempted: 0,
  delivered: 0,
  deadLettered: 0,
  stillPending: 0,
};

/**
 * Authorize a call to /api/webhooks/drain. Accepts either
 * credential above; rejects everything else, including the case
 * where the env var for a presented credential is unset (fail
 * closed). Pure — takes headers and env so tests can pass both
 * without touching process.env. Never logs or returns a secret.
 */
export function drainAuthorized(
  headers: Headers,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const auth = headers.get("authorization") ?? "";
  const cronSecret = env.CRON_SECRET;
  if (cronSecret && auth.startsWith("Bearer ")) {
    if (hashesEqual(auth.slice("Bearer ".length), cronSecret)) return true;
  }
  const drainSecret = env.SPIRALID_WEBHOOK_DRAIN_SECRET;
  const presented = headers.get("x-webhook-drain-secret") ?? "";
  if (drainSecret && presented) {
    if (hashesEqual(presented, drainSecret)) return true;
  }
  return false;
}

/**
 * Run one drain pass over the persistent queue. Returns a zeroed
 * result (and makes no HTTP call) when there is no database or
 * delivery is disabled — the route turns those into 503 / 404
 * respectively, so this helper stays a pure queue operation.
 * Never throws: a DB failure inside processDueDeliveriesDb already
 * returns a zeroed result, and anything else is swallowed here.
 *
 * `endpoints` defaults to the env-configured list; tests pass an
 * explicit list (e.g. a loopback http:// endpoint, which
 * loadEndpointsFromEnv deliberately rejects — it accepts HTTPS
 * only).
 */
export async function drainWebhookQueueDb(
  db: WebhookQueueDbLike | null,
  endpoints: readonly WebhookEndpoint[] = loadEndpointsFromEnv(),
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
  limits: ProcessLimits = SCHEDULED_DRAIN_LIMITS,
): Promise<ProcessDeliveriesResult> {
  try {
    if (!db) return { ...ZEROED_RESULT };
    if (!deliveryEnabled(endpoints)) return { ...ZEROED_RESULT };
    return await processDueDeliveriesDb(db, endpoints, fetchImpl, nowMs, limits);
  } catch {
    return { ...ZEROED_RESULT };
  }
}

/**
 * Best-effort inline drain: run drainWebhookQueueDb without
 * awaiting it. Never throws, synchronously or asynchronously —
 * callers (emitWebhookEventDb) must never be broken by a drain.
 * In serverless the runtime may freeze before the background
 * attempt finishes; the scheduled drain is the reliable path.
 */
export function triggerWebhookDrainFireAndForget(
  db: WebhookQueueDbLike | null,
  endpoints?: readonly WebhookEndpoint[],
  fetchImpl?: typeof fetch,
): void {
  try {
    void drainWebhookQueueDb(db, endpoints, fetchImpl, Date.now(), INLINE_DRAIN_LIMITS).catch(() => undefined);
  } catch {
    // Never throws.
  }
}
