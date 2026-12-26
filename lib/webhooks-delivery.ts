import {
  hashWebhookSecret,
  signWebhookEvent,
  webhooksEnabled,
  type SignedWebhookEvent,
  type WebhookEventPayload,
  type WebhookEventType,
} from "./webhooks";

/**
 * Phase 5 — webhook delivery queue (local-only, disabled by default).
 *
 * No endpoint is registered and no HTTP request leaves the machine
 * unless Dev configures both SPIRALID_WEBHOOKS_ENABLED=1 and
 * SPIRALID_WEBHOOK_ENDPOINTS (a JSON array of
 * `{"url": "https://…", "secret": "whsec_…"}` — HTTPS only, secrets
 * kept in memory, never logged). Until then every function here is a
 * no-op and emission points only log (see lib/webhooks.ts).
 *
 * Retries: exponential backoff with the schedule from
 * DEVELOPER-API.md §4 — 1m, 5m, 30m, 2h, 8h — up to 5 attempts over
 * ~24h. A delivery succeeds only on HTTP 2xx; anything else, a
 * 10-second timeout, or a TLS failure retries. After the 5th failure
 * the delivery is dead-lettered for manual inspection — never
 * silently dropped, never retried forever. The idempotency key is
 * identical across all attempts of one delivery.
 *
 * Storage note: the queue is in-memory in this phase. Endpoint
 * secrets are held in memory only; a production store must persist
 * endpoints with the secret HASH only (hashWebhookSecret) and
 * re-provision the raw secret from env/KMS at send time.
 */

// ---------------------------------------------------------------------------
// Constants (the contract — DEVELOPER-API.md §4)
// ---------------------------------------------------------------------------

/** Delays after attempts 1–5 (the 5th failure dead-letters instead). */
export const WEBHOOK_RETRY_DELAYS_MS = [
  60_000, // 1m
  300_000, // 5m
  1_800_000, // 30m
  7_200_000, // 2h
  28_800_000, // 8h
] as const;

/** Maximum delivery attempts per event (1 initial + 4 retries). */
export const WEBHOOK_MAX_ATTEMPTS = 5;
/** Per-attempt HTTP timeout. */
export const WEBHOOK_DELIVERY_TIMEOUT_MS = 10_000;

/**
 * Delay before the next attempt after attempt `attempt` (1-based),
 * or null when the delivery is exhausted and must dead-letter.
 */
export function nextRetryDelayMs(attempt: number): number | null {
  if (attempt < 1 || attempt >= WEBHOOK_MAX_ATTEMPTS) return null;
  return WEBHOOK_RETRY_DELAYS_MS[attempt - 1];
}

// ---------------------------------------------------------------------------
// Endpoints (env-configured only)
// ---------------------------------------------------------------------------

export interface WebhookEndpoint {
  id: string;
  url: string;
  /** Scoped hash of the secret — the only form ever stored/logged. */
  secretHash: string;
  /** Raw secret, in memory only, for signing this endpoint's deliveries. */
  secret: string;
  active: boolean;
}

export interface WebhookEndpointConfig {
  url: string;
  secret: string;
}

/**
 * Endpoints from SPIRALID_WEBHOOK_ENDPOINTS (JSON array of
 * {url, secret}). Non-HTTPS URLs and entries without a secret are
 * skipped. Returns [] when the variable is unset or unparseable —
 * never throws, never logs a secret.
 */
export function loadEndpointsFromEnv(
  envValue: string | undefined = process.env.SPIRALID_WEBHOOK_ENDPOINTS,
): WebhookEndpoint[] {
  if (!envValue) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(envValue);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const endpoints: WebhookEndpoint[] = [];
  for (const entry of parsed as WebhookEndpointConfig[]) {
    if (!entry || typeof entry.url !== "string" || typeof entry.secret !== "string") continue;
    let url: URL;
    try {
      url = new URL(entry.url);
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;
    if (!entry.secret) continue;
    endpoints.push({
      id: `whend_${hashWebhookSecret(entry.secret).slice(0, 16)}`,
      url: entry.url,
      secretHash: hashWebhookSecret(entry.secret),
      secret: entry.secret,
      active: true,
    });
  }
  return endpoints;
}

/** Delivery runs only when enabled AND at least one endpoint exists. */
export function deliveryEnabled(endpoints: readonly WebhookEndpoint[] = loadEndpointsFromEnv()): boolean {
  return webhooksEnabled() && endpoints.some((e) => e.active);
}

// ---------------------------------------------------------------------------
// Delivery records (in-memory queue)
// ---------------------------------------------------------------------------

export type WebhookDeliveryStatus = "pending" | "delivered" | "dead-lettered";

export interface WebhookDelivery {
  id: string;
  endpointId: string;
  eventId: string;
  eventType: WebhookEventType;
  /** Attempts made so far. */
  attempts: number;
  /** When the next attempt may run (null once delivered/dead-lettered). */
  nextAttemptAt: number | null;
  status: WebhookDeliveryStatus;
  /** Last HTTP status, when the endpoint answered. */
  lastStatus: number | null;
  /** Last failure, without secrets or bodies. */
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

const deliveries = new Map<string, WebhookDelivery>();
let deliveryCounter = 0;

/** Enqueue one signed event for one endpoint. Pure record-keeping. */
export function enqueueWebhookDelivery(
  endpoint: WebhookEndpoint,
  event: SignedWebhookEvent,
  nowMs = Date.now(),
): WebhookDelivery {
  deliveryCounter += 1;
  const delivery: WebhookDelivery = {
    id: `whd_${nowMs}_${deliveryCounter}`,
    endpointId: endpoint.id,
    eventId: event.id,
    eventType: event.type,
    attempts: 0,
    nextAttemptAt: nowMs,
    status: "pending",
    lastStatus: null,
    lastError: null,
    createdAt: nowMs,
    updatedAt: nowMs,
  };
  deliveries.set(delivery.id, delivery);
  return delivery;
}

/** All queued deliveries (for inspection/tests). */
export function listWebhookDeliveries(): WebhookDelivery[] {
  return [...deliveries.values()];
}

/** Test/support hook: clears the in-memory queue. */
export function clearWebhookDeliveries(): void {
  deliveries.clear();
  deliveryCounter = 0;
}

// ---------------------------------------------------------------------------
// Attempt processing
// ---------------------------------------------------------------------------

export interface ProcessDeliveriesResult {
  attempted: number;
  delivered: number;
  deadLettered: number;
  stillPending: number;
}

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Attempt every due pending delivery once. The caller supplies the
 * signed event bodies: this function re-signs each event per
 * endpoint from the stored payload — so callers pass a lookup from
 * event id to payload (the queue stores ids, not bodies, to keep
 * secrets out of the record).
 *
 * Each attempt POSTs the signed body with the four Spiral-* headers
 * and a 10s timeout. 2xx marks delivered; anything else schedules
 * the next retry, and the 5th failure dead-letters. Never throws.
 */
export async function processDueDeliveries(
  endpoints: readonly WebhookEndpoint[],
  payloadsByEventId: ReadonlyMap<string, WebhookEventPayload>,
  fetchImpl: FetchFn = fetch,
  nowMs = Date.now(),
): Promise<ProcessDeliveriesResult> {
  const result: ProcessDeliveriesResult = {
    attempted: 0,
    delivered: 0,
    deadLettered: 0,
    stillPending: 0,
  };
  const endpointById = new Map(endpoints.map((e) => [e.id, e]));

  for (const delivery of deliveries.values()) {
    if (delivery.status !== "pending") continue;
    if (delivery.nextAttemptAt !== null && delivery.nextAttemptAt > nowMs) {
      result.stillPending += 1;
      continue;
    }
    const endpoint = endpointById.get(delivery.endpointId);
    const payload = payloadsByEventId.get(delivery.eventId);
    if (!endpoint || !endpoint.active || !payload) {
      // No live route for this delivery: dead-letter it rather than
      // retrying forever against a missing endpoint.
      delivery.status = "dead-lettered";
      delivery.nextAttemptAt = null;
      delivery.lastError = "endpoint-or-payload-missing";
      delivery.updatedAt = nowMs;
      result.deadLettered += 1;
      continue;
    }

    result.attempted += 1;
    delivery.attempts += 1;
    const signed = signWebhookEvent(endpoint.secret, payload);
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

    delivery.lastStatus = status;
    delivery.updatedAt = nowMs;
    if (status !== null && status >= 200 && status < 300) {
      delivery.status = "delivered";
      delivery.nextAttemptAt = null;
      delivery.lastError = null;
      result.delivered += 1;
      continue;
    }

    delivery.lastError = error ?? `http-${status ?? "no-response"}`;
    const delay = nextRetryDelayMs(delivery.attempts);
    if (delay === null) {
      delivery.status = "dead-lettered";
      delivery.nextAttemptAt = null;
      result.deadLettered += 1;
    } else {
      delivery.nextAttemptAt = nowMs + delay;
      result.stillPending += 1;
    }
  }
  return result;
}
