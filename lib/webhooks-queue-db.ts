import { randomBytes } from "node:crypto";
import {
  buildWebhookEvent,
  emitWebhookEvent,
  signWebhookEvent,
  type EmitWebhookEventInput,
  type SignedWebhookEvent,
  type WebhookEventPayload,
} from "./webhooks";
import {
  deliveryEnabled,
  loadEndpointsFromEnv,
  nextRetryDelayMs,
  WEBHOOK_DELIVERY_TIMEOUT_MS,
  type ProcessDeliveriesResult,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
} from "./webhooks-delivery";

/**
 * Phase 6 — persistent webhook delivery queue (disabled by default).
 *
 * Same contract as the in-memory queue in lib/webhooks-delivery.ts
 * (same signing via signWebhookEvent, same retry schedule via
 * nextRetryDelayMs / WEBHOOK_MAX_ATTEMPTS, same 10 s timeout, same
 * dead-lettering after the 5th failure), but the queue survives a
 * restart: deliveries live in `v2_webhook_deliveries` (see lib/db.ts)
 * instead of a process-local Map.
 *
 * Disabled by default: nothing is enqueued and no HTTP ever leaves
 * unless SPIRALID_WEBHOOKS_ENABLED=1 AND at least one endpoint is
 * configured in SPIRALID_WEBHOOK_ENDPOINTS (see
 * loadEndpointsFromEnv). With no endpoints configured, emission
 * points only log — exactly as before.
 *
 * Privacy, same as lib/webhooks.ts: payloads carry only what
 * WebhookEventPayload already carries (pass id/handle, seal, score
 * band) — never a wallet or an exact score. Endpoint secrets are
 * NEVER stored here: only the endpoint id (a hash prefix) is
 * recorded, and the raw secret is re-provisioned from env at send
 * time via loadEndpointsFromEnv. UNIQUE(endpoint_id, event_id)
 * makes enqueue idempotent across retries and restarts.
 *
 * Fail-open throughout: every function here never throws. A queue
 * failure degrades to "no delivery queued / no delivery attempted",
 * never to a broken verification, grant, or revocation.
 */

/** Minimal DB surface, same shape as StripeDbLike in lib/stripe.ts —
 *  a real pg Pool satisfies it, and tests pass a fake. */
export interface WebhookQueueDbLike {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }>;
}

/** One delivery row, as read back from `v2_webhook_deliveries`. */
export interface WebhookDeliveryRow {
  id: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  payload: WebhookEventPayload;
  attempts: number;
  /** ms epoch of the next attempt, null once delivered/dead-lettered. */
  nextAttemptAt: number | null;
  status: WebhookDeliveryStatus;
  lastStatus: number | null;
  lastError: string | null;
  /** ms epoch. */
  createdAt: number;
  /** ms epoch. */
  updatedAt: number;
}

/** Raw row shape as pg returns it (snake_case, TIMESTAMPTZ as Date,
 *  JSONB as an object — the fake pool in the tests emulates this). */
interface DbDeliveryRow {
  id: string;
  endpoint_id: string;
  event_id: string;
  event_type: string;
  payload: WebhookEventPayload | string;
  attempts: number;
  next_attempt_at: Date | string | null;
  status: WebhookDeliveryStatus;
  last_status: number | null;
  last_error: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

const DELIVERY_COLUMNS =
  "id, endpoint_id, event_id, event_type, payload, attempts, next_attempt_at, status, last_status, last_error, created_at, updated_at";

function toMs(value: Date | string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function parsePayload(raw: WebhookEventPayload | string): WebhookEventPayload | null {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw) as WebhookEventPayload;
  } catch {
    return null;
  }
}

function toDeliveryRow(row: DbDeliveryRow): WebhookDeliveryRow | null {
  const payload = parsePayload(row.payload);
  if (!payload) return null;
  return {
    id: row.id,
    endpointId: row.endpoint_id,
    eventId: row.event_id,
    eventType: row.event_type,
    payload,
    attempts: Number(row.attempts) || 0,
    nextAttemptAt: toMs(row.next_attempt_at),
    status: row.status,
    lastStatus: row.last_status,
    lastError: row.last_error,
    createdAt: toMs(row.created_at) ?? 0,
    updatedAt: toMs(row.updated_at) ?? 0,
  };
}

/**
 * Enqueue one event for one endpoint. Idempotent: a repeat enqueue
 * of the same (endpoint, event) is a no-op via
 * ON CONFLICT (endpoint_id, event_id) DO NOTHING. Returns true when
 * a row was inserted, false when it already existed or the insert
 * failed. Never throws. Only the endpoint id is stored — the raw
 * secret is never a parameter here.
 */
export async function enqueueDeliveryDb(
  db: WebhookQueueDbLike,
  endpoint: WebhookEndpoint,
  payload: WebhookEventPayload,
  nowMs = Date.now(),
): Promise<boolean> {
  try {
    const id = `whd_${nowMs}_${randomBytes(8).toString("hex")}`;
    const result = await db.query(
      `INSERT INTO v2_webhook_deliveries (id, endpoint_id, event_id, event_type, payload, attempts, next_attempt_at, status)
       VALUES ($1, $2, $3, $4, $5, 0, $6, 'pending')
       ON CONFLICT (endpoint_id, event_id) DO NOTHING`,
      [id, endpoint.id, payload.id, payload.type, JSON.stringify(payload), new Date(nowMs)],
    );
    return (result.rowCount ?? 0) > 0;
  } catch {
    return false;
  }
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** Bounds of one processing run. */
export interface ProcessLimits {
  /** Deliveries handled at most. */
  maxDeliveries: number;
  /** No new delivery starts after this long. */
  budgetMs: number;
}

/** The scheduled drain. Budget plus one delivery timeout stays below
 *  the route's maxDuration. */
export const SCHEDULED_DRAIN_LIMITS: ProcessLimits = { maxDeliveries: 100, budgetMs: 40_000 };

/** The attempt made while serving the request that emitted the event. */
export const INLINE_DRAIN_LIMITS: ProcessLimits = { maxDeliveries: 10, budgetMs: 10_000 };

/** How long a claimed delivery is hidden from other workers. If the
 *  worker dies mid-delivery, the row becomes due again after this. */
const CLAIM_LEASE_MS = 5 * 60_000;

/** Older undelivered events are dead-lettered instead of sent. The five
 *  attempts fit in five daily drains, so this only catches events that
 *  waited while nothing drained the queue. */
export const MAX_PENDING_AGE_MS = 7 * 24 * 60 * 60_000;

/**
 * Attempt due pending deliveries, oldest first, within `limits`. The
 * payload is read from the row itself (the queue is the store — no
 * separate payload lookup like the in-memory processor takes). Each
 * attempt re-signs the event per endpoint from the raw secret
 * re-provisioned from env (loadEndpointsFromEnv) — the stored row
 * holds no secret.
 *
 * 2xx marks delivered; anything else schedules the next retry on
 * the documented schedule, and the 5th failure dead-letters. A
 * delivery whose endpoint is gone/inactive, whose stored payload no
 * longer parses, or that is older than MAX_PENDING_AGE_MS is
 * dead-lettered rather than sent. What the limits leave over stays
 * pending for the next run. Never throws: a DB failure returns a
 * zeroed result.
 *
 * Concurrency: each delivery is claimed in one statement that also
 * moves its next_attempt_at past the lease, so two workers never send
 * the same row at once and a worker that dies loses nothing. A
 * duplicate is still possible after a crash; the receiver
 * deduplicates by idempotency key.
 */
export async function processDueDeliveriesDb(
  db: WebhookQueueDbLike,
  endpoints: readonly WebhookEndpoint[],
  fetchImpl: FetchFn = fetch,
  nowMs = Date.now(),
  limits: ProcessLimits = SCHEDULED_DRAIN_LIMITS,
): Promise<ProcessDeliveriesResult> {
  const result: ProcessDeliveriesResult = {
    attempted: 0,
    delivered: 0,
    deadLettered: 0,
    stillPending: 0,
  };
  const startedAt = Date.now();
  try {
    const expired = await db.query(
      `UPDATE v2_webhook_deliveries
       SET status = 'dead-lettered', last_error = 'expired', next_attempt_at = NULL, updated_at = $1
       WHERE status = 'pending' AND created_at < $2`,
      [new Date(nowMs), new Date(nowMs - MAX_PENDING_AGE_MS)],
    );
    result.deadLettered += expired.rowCount ?? 0;

    const endpointById = new Map(endpoints.map((e) => [e.id, e]));
    for (let handled = 0; handled < limits.maxDeliveries; handled++) {
      if (Date.now() - startedAt >= limits.budgetMs) break;
      const { rows } = await db.query<DbDeliveryRow>(
        `UPDATE v2_webhook_deliveries SET next_attempt_at = $2
         WHERE id = (
           SELECT id FROM v2_webhook_deliveries
           WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= $1)
           ORDER BY next_attempt_at ASC NULLS FIRST, created_at ASC
           LIMIT 1
           FOR UPDATE SKIP LOCKED
         )
         RETURNING ${DELIVERY_COLUMNS}`,
        [new Date(nowMs), new Date(nowMs + CLAIM_LEASE_MS)],
      );
      const raw = rows[0];
      if (!raw) break;
      const delivery = toDeliveryRow(raw);
      if (!delivery) {
        // Stored payload no longer parses: dead-letter, never retry.
        await updateDeliveryDb(db, raw.id, {
          attempts: Number(raw.attempts ?? 0) + 1,
          status: "dead-lettered",
          lastStatus: null,
          lastError: "payload-unparseable",
          nextAttemptAt: null,
          nowMs,
        }).catch(() => undefined);
        result.deadLettered += 1;
        continue;
      }
      const endpoint = endpointById.get(delivery.endpointId);
      if (!endpoint || !endpoint.active) {
        // No live route for this delivery: dead-letter it rather
        // than retrying forever against a missing endpoint.
        await updateDeliveryDb(db, delivery.id, {
          attempts: delivery.attempts + 1,
          status: "dead-lettered",
          lastStatus: null,
          lastError: "endpoint-or-payload-missing",
          nextAttemptAt: null,
          nowMs,
        }).catch(() => undefined);
        result.deadLettered += 1;
        continue;
      }

      result.attempted += 1;
      const attempts = delivery.attempts + 1;
      const signed = signWebhookEvent(endpoint.secret, delivery.payload);
      let status: number | null = null;
      let error: string | null = null;
      try {
        const response = await fetchImpl(endpoint.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...signed.headers,
          },
          body: signed.body,
          signal: AbortSignal.timeout(WEBHOOK_DELIVERY_TIMEOUT_MS),
        });
        status = response.status;
      } catch (err) {
        error = err instanceof Error ? err.name : "fetch-error";
      }

      if (status !== null && status >= 200 && status < 300) {
        await updateDeliveryDb(db, delivery.id, {
          attempts,
          status: "delivered",
          lastStatus: status,
          lastError: null,
          nextAttemptAt: null,
          nowMs,
        }).catch(() => undefined);
        result.delivered += 1;
        continue;
      }

      const lastError = error ?? `http-${status ?? "no-response"}`;
      const delay = nextRetryDelayMs(attempts);
      if (delay === null) {
        await updateDeliveryDb(db, delivery.id, {
          attempts,
          status: "dead-lettered",
          lastStatus: status,
          lastError,
          nextAttemptAt: null,
          nowMs,
        }).catch(() => undefined);
        result.deadLettered += 1;
      } else {
        await updateDeliveryDb(db, delivery.id, {
          attempts,
          status: "pending",
          lastStatus: status,
          lastError,
          nextAttemptAt: nowMs + delay,
          nowMs,
        }).catch(() => undefined);
      }
    }
    const { rows: pending } = await db.query<{ count: string }>(
      "SELECT COUNT(*) AS count FROM v2_webhook_deliveries WHERE status = 'pending'",
    );
    result.stillPending = Number(pending[0]?.count ?? 0) || 0;
  } catch {
    // Never throw: a DB failure returns whatever was counted so far
    // (zeroed when the due-select itself failed).
  }
  return result;
}

async function updateDeliveryDb(
  db: WebhookQueueDbLike,
  id: string,
  update: {
    attempts: number;
    status: WebhookDeliveryStatus;
    lastStatus: number | null;
    lastError: string | null;
    nextAttemptAt: number | null;
    nowMs: number;
  },
): Promise<void> {
  await db.query(
    `UPDATE v2_webhook_deliveries
     SET attempts = $2, status = $3, last_status = $4, last_error = $5,
         next_attempt_at = $6, updated_at = $7
     WHERE id = $1`,
    [
      id,
      update.attempts,
      update.status,
      update.lastStatus,
      update.lastError,
      update.nextAttemptAt === null ? null : new Date(update.nextAttemptAt),
      new Date(update.nowMs),
    ],
  );
}

/**
 * Dead-lettered deliveries, newest first, for manual inspection.
 * Returns [] when the table cannot be read. Rows carry the stored
 * payload (pass id/handle, seal, band only) and the last error —
 * never a secret.
 */
export async function listDeadLetteredDb(db: WebhookQueueDbLike): Promise<WebhookDeliveryRow[]> {
  try {
    const { rows } = await db.query<DbDeliveryRow>(
      `SELECT ${DELIVERY_COLUMNS}
       FROM v2_webhook_deliveries
       WHERE status = 'dead-lettered'
       ORDER BY updated_at DESC`,
    );
    const out: WebhookDeliveryRow[] = [];
    for (const raw of rows) {
      const delivery = toDeliveryRow(raw);
      if (delivery) out.push(delivery);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Queue depth by status, for the health probe (audit 2026-12-28
 * §9): pending / dead-lettered / delivered counts from
 * `v2_webhook_deliveries`. A null count means the table could not
 * be read (no database, or the schema is not ensured yet) — the
 * caller treats that as unknown, never as an alarm. Never throws.
 */
export interface WebhookQueueCounts {
  pending: number | null;
  deadLettered: number | null;
  delivered: number | null;
}

export async function getWebhookQueueCounts(db: WebhookQueueDbLike | null): Promise<WebhookQueueCounts> {
  const unknown: WebhookQueueCounts = { pending: null, deadLettered: null, delivered: null };
  if (!db) return unknown;
  try {
    const { rows } = await db.query<{ status: string; count: string }>(
      `SELECT status, count(*)::text AS count
       FROM v2_webhook_deliveries
       WHERE status IN ('pending', 'dead-lettered', 'delivered')
       GROUP BY status`,
    );
    const counts: WebhookQueueCounts = { pending: 0, deadLettered: 0, delivered: 0 };
    for (const row of rows) {
      const n = Number(row.count) || 0;
      if (row.status === "pending") counts.pending = n;
      else if (row.status === "dead-lettered") counts.deadLettered = n;
      else if (row.status === "delivered") counts.delivered = n;
    }
    return counts;
  } catch {
    return unknown;
  }
}

/**
 * Emission with the persistent queue attached. Calls
 * emitWebhookEvent first (same fail-open logging, same return), then
 * — only when delivery is enabled AND a db handle is present —
 * enqueues the event for every configured endpoint, best-effort:
 * an enqueue failure never blocks the caller and never changes the
 * returned value. With delivery disabled (the default: no
 * endpoints configured) this is exactly emitWebhookEvent — no row
 * is written and no HTTP ever leaves.
 *
 * The queued payload is the signed event's own canonical body when
 * a signing secret is configured; otherwise it is rebuilt from the
 * emission input with the same event id (the idempotency key), so
 * the queued event is the event that was logged.
 */
export async function emitWebhookEventDb(
  db: WebhookQueueDbLike | null,
  input: EmitWebhookEventInput,
): Promise<SignedWebhookEvent | { id: string } | null> {
  const result = emitWebhookEvent(input);
  if (!result || !db) return result;
  try {
    const endpoints = loadEndpointsFromEnv();
    if (!deliveryEnabled(endpoints)) return result;
    const payload: WebhookEventPayload =
      "body" in result
        ? (JSON.parse(result.body) as WebhookEventPayload)
        : buildWebhookEvent(input.type, {
            passId: input.passId,
            handle: input.handle,
            seal: input.seal,
            previousSeal: input.previousSeal,
            scoreBand: input.scoreBand,
            id: result.id,
          });
    for (const endpoint of endpoints) {
      await enqueueDeliveryDb(db, endpoint, payload);
    }
    // Best-effort inline drain (audit item 22): attempt delivery
    // now instead of waiting for the scheduled drain
    // (/api/webhooks/drain). Fire-and-forget — never awaited,
    // never throws, never changes the returned value — so a drain
    // failure can never break the request that emitted the event.
    // In serverless the runtime may freeze before the background
    // attempt finishes; the scheduled drain is the reliable path.
    void processDueDeliveriesDb(db, endpoints, fetch, Date.now(), INLINE_DRAIN_LIMITS).catch(() => undefined);
  } catch {
    // Best-effort enqueue only: the emission already happened (and
    // was logged); a queue failure must never block the caller.
  }
  return result;
}
