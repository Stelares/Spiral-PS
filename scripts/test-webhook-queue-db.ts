/**
 * Phase 6 — persistent webhook delivery queue tests (no network, no
 * real DB, no real secrets).
 *
 * Verifies, against a fake in-memory pool that emulates the exact
 * SQL guards (same pattern as scripts/test-stripe.ts):
 *  - idempotent enqueue (ON CONFLICT (endpoint_id, event_id)
 *    DO NOTHING — a repeat enqueue is a no-op, a different
 *    endpoint is a separate delivery);
 *  - due claims (FOR UPDATE SKIP LOCKED plus a lease; not-yet-due
 *    rows are skipped, not attempted), bounded per run;
 *  - 2xx marks delivered;
 *  - 5xx retries on the documented schedule (1m, 5m, 30m, 2h) and
 *    dead-letters after the 5th failure;
 *  - a throwing fetch retries with the error name recorded;
 *  - a missing endpoint dead-letters instead of retrying forever;
 *  - no raw secret is ever stored (only the endpoint id, a hash
 *    prefix, reaches the DB);
 *  - payloads carry only what WebhookEventPayload already carries
 *    (pass id/handle, seal, band — never a wallet or exact score);
 *  - nothing ever throws: DB down, unparseable payload, missing
 *    endpoint all degrade to a zeroed result / false / [];
 *  - emitWebhookEventDb enqueues only when delivery is enabled
 *    (disabled by default: no row, no HTTP).
 *
 * Run: bun scripts/test-webhook-queue-db.ts
 */
import { buildWebhookEvent, verifyWebhookSignature, type WebhookEventPayload } from "../lib/webhooks";
import {
  loadEndpointsFromEnv,
  WEBHOOK_RETRY_DELAYS_MS,
  type WebhookEndpoint,
} from "../lib/webhooks-delivery";
import {
  emitWebhookEventDb,
  enqueueDeliveryDb,
  listDeadLetteredDb,
  MAX_PENDING_AGE_MS,
  processDueDeliveriesDb,
} from "../lib/webhooks-queue-db";

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, extra = "") {
  total++;
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else process.exitCode = 1;
}

const SECRET = "whsec_test_only_never_a_real_secret";
const NOW_MS = 1_800_000_000_000; // fixed clock for determinism
const ENDPOINT_URL = "https://receiver.example/hooks/spiral";

const endpoint: WebhookEndpoint = loadEndpointsFromEnv(
  JSON.stringify([{ url: ENDPOINT_URL, secret: SECRET }]),
)[0];
const otherEndpoint: WebhookEndpoint = loadEndpointsFromEnv(
  JSON.stringify([{ url: "https://other.example/hooks/spiral", secret: "whsec_other_test_secret" }]),
)[0];

function demoPayload(): WebhookEventPayload {
  return buildWebhookEvent("verification.granted", {
    passId: "spiral_demo",
    handle: "demo",
    seal: "verified-human",
    scoreBand: "75-100",
  });
}

// --- Fake pool: emulates the exact SQL guards, in memory ---
// Stored rows mirror what pg returns: snake_case columns,
// TIMESTAMPTZ as Date, JSONB as a parsed object.
interface StoredRow {
  id: string;
  endpoint_id: string;
  event_id: string;
  event_type: string;
  payload: WebhookEventPayload;
  attempts: number;
  next_attempt_at: Date | null;
  status: string;
  last_status: number | null;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
}

class FakeWebhookQueueDb {
  rows = new Map<string, StoredRow>();
  queries: { sql: string; params: unknown[] }[] = [];
  failNext = false;

  rowById(id: string): StoredRow | undefined {
    for (const row of this.rows.values()) if (row.id === id) return row;
    return undefined;
  }

  async query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }> {
    this.queries.push({ sql, params: params ?? [] });
    if (this.failNext) {
      this.failNext = false;
      throw new Error("fake db down");
    }
    if (sql.includes("INTO v2_webhook_deliveries")) {
      const [id, endpointId, eventId, eventType, payloadJson, nextAttemptAt] = params as [
        string,
        string,
        string,
        string,
        string,
        Date,
      ];
      const key = `${endpointId}:${eventId}`;
      if (this.rows.has(key)) return { rows: [], rowCount: 0 };
      const at = nextAttemptAt instanceof Date ? nextAttemptAt : new Date(nextAttemptAt);
      this.rows.set(key, {
        id,
        endpoint_id: endpointId,
        event_id: eventId,
        event_type: eventType,
        payload: JSON.parse(payloadJson) as WebhookEventPayload,
        attempts: 0,
        next_attempt_at: at,
        status: "pending",
        last_status: null,
        last_error: null,
        created_at: at,
        updated_at: at,
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("created_at <")) {
      const [now, cutoff] = params as [Date, Date];
      const old = [...this.rows.values()].filter((r) => r.status === "pending" && r.created_at < cutoff);
      for (const r of old) Object.assign(r, { status: "dead-lettered", last_error: "expired", next_attempt_at: null, updated_at: now });
      return { rows: [], rowCount: old.length };
    }
    if (sql.includes("COUNT(*)")) {
      const n = [...this.rows.values()].filter((r) => r.status === "pending").length;
      return { rows: [{ count: String(n) } as T], rowCount: 1 };
    }
    if (sql.includes("status = 'dead-lettered'")) {
      const dead = [...this.rows.values()]
        .filter((r) => r.status === "dead-lettered")
        .sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime());
      return { rows: dead as T[], rowCount: dead.length };
    }
    if (sql.includes("FOR UPDATE SKIP LOCKED")) {
      const [now, leaseUntil] = params as [Date, Date];
      const [next] = [...this.rows.values()]
        .filter(
          (r) =>
            r.status === "pending" &&
            (r.next_attempt_at === null || r.next_attempt_at.getTime() <= now.getTime()),
        )
        .sort((a, b) => (a.next_attempt_at?.getTime() ?? 0) - (b.next_attempt_at?.getTime() ?? 0));
      if (!next) return { rows: [], rowCount: 0 };
      next.next_attempt_at = leaseUntil;
      return { rows: [{ ...next } as T], rowCount: 1 };
    }
    if (sql.includes("UPDATE v2_webhook_deliveries")) {
      const [id, attempts, status, lastStatus, lastError, nextAttemptAt, updatedAt] = params as [
        string,
        number,
        string,
        number | null,
        string | null,
        Date | null,
        Date,
      ];
      const row = this.rowById(id);
      if (!row) return { rows: [], rowCount: 0 };
      row.attempts = attempts;
      row.status = status;
      row.last_status = lastStatus;
      row.last_error = lastError;
      row.next_attempt_at = nextAttemptAt;
      row.updated_at = updatedAt;
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`fake db: unhandled SQL: ${sql.slice(0, 80)}`);
  }
}

const allParamsJson = (db: FakeWebhookQueueDb) => JSON.stringify(db.queries.flatMap((q) => q.params));

interface CapturedCall {
  url: string;
  headers: Record<string, string>;
  body: string;
}
function capturingFetch(status: number, calls: CapturedCall[]) {
  return async (url: string, init: RequestInit) => {
    calls.push({ url, headers: (init.headers ?? {}) as Record<string, string>, body: String(init.body ?? "") });
    return { status } as unknown as Response;
  };
}
const throwingFetch = async (): Promise<Response> => {
  throw new TypeError("fetch failed");
};

// --- 1. Idempotent enqueue ---
const dbA = new FakeWebhookQueueDb();
const payloadA = demoPayload();
check("enqueue inserts the delivery", (await enqueueDeliveryDb(dbA, endpoint, payloadA, NOW_MS)) === true);
check(
  "repeat enqueue of the same (endpoint, event) is a no-op",
  (await enqueueDeliveryDb(dbA, endpoint, payloadA, NOW_MS)) === false && dbA.rows.size === 1,
);
check(
  "enqueue uses ON CONFLICT (endpoint_id, event_id) DO NOTHING",
  dbA.queries.some((q) => q.sql.includes("ON CONFLICT (endpoint_id, event_id) DO NOTHING")),
);
check(
  "same event for a different endpoint is a separate delivery",
  (await enqueueDeliveryDb(dbA, otherEndpoint, payloadA, NOW_MS)) === true && dbA.rows.size === 2,
);
check(
  "no raw secret ever reaches the DB (only the endpoint id)",
  !allParamsJson(dbA).includes(SECRET) && !allParamsJson(dbA).includes("whsec_other_test_secret"),
);

// --- 2. 2xx marks delivered (signed, verifiable) ---
const dbB = new FakeWebhookQueueDb();
const payloadB = demoPayload();
await enqueueDeliveryDb(dbB, endpoint, payloadB, NOW_MS);
const callsB: CapturedCall[] = [];
const resB = await processDueDeliveriesDb(dbB, [endpoint], capturingFetch(200, callsB), NOW_MS);
check("2xx: attempted 1, delivered 1", resB.attempted === 1 && resB.delivered === 1, JSON.stringify(resB));
const rowB = [...dbB.rows.values()][0];
check("2xx: row is delivered, attempts 1, no next attempt", rowB.status === "delivered" && rowB.attempts === 1 && rowB.next_attempt_at === null);
check("2xx: due claim uses FOR UPDATE SKIP LOCKED", dbB.queries.some((q) => q.sql.includes("FOR UPDATE SKIP LOCKED")));
check("2xx: exactly one HTTP call to the endpoint url", callsB.length === 1 && callsB[0].url === ENDPOINT_URL);
const sigB = callsB[0].headers["Spiral-Signature"];
check("2xx: request carries a v1 HMAC signature", typeof sigB === "string" && /^v1=[0-9a-f]{64}$/.test(sigB));
check(
  "2xx: the posted signature verifies under the endpoint secret",
  verifyWebhookSignature({
    secrets: SECRET,
    rawBody: callsB[0].body,
    timestamp: callsB[0].headers["Spiral-Timestamp"],
    signature: sigB,
  }).valid === true,
);
const postedB = JSON.parse(callsB[0].body) as Record<string, unknown>;
check(
  "2xx: posted payload carries pass id/handle, seal, band only",
  postedB.pass !== undefined &&
    (postedB.pass as Record<string, unknown>).id === "spiral_demo" &&
    postedB.seal === "verified-human" &&
    postedB.scoreBand === "75-100" &&
    !("wallet" in postedB) &&
    !("score" in postedB),
);

// --- 3. 5xx retries on the documented schedule, then dead-letters ---
const dbC = new FakeWebhookQueueDb();
const payloadC = demoPayload();
await enqueueDeliveryDb(dbC, endpoint, payloadC, NOW_MS);
let t = NOW_MS;
for (let i = 0; i < WEBHOOK_RETRY_DELAYS_MS.length - 1; i++) {
  const r = await processDueDeliveriesDb(dbC, [endpoint], capturingFetch(500, []), t);
  const row = [...dbC.rows.values()][0];
  check(
    `5xx attempt ${i + 1}: attempted 1, still pending (not dead yet)`,
    r.attempted === 1 && r.stillPending === 1 && r.deadLettered === 0,
    JSON.stringify(r),
  );
  check(
    `5xx attempt ${i + 1}: next attempt in ${WEBHOOK_RETRY_DELAYS_MS[i]}ms (documented schedule)`,
    row.next_attempt_at?.getTime() === t + WEBHOOK_RETRY_DELAYS_MS[i],
    `next=${row.next_attempt_at?.toISOString()}`,
  );
  check(`5xx attempt ${i + 1}: last error names the HTTP status`, row.last_error === "http-500" && row.last_status === 500);
  t += WEBHOOK_RETRY_DELAYS_MS[i];
  // Before the next attempt is due, nothing is attempted.
  const early = await processDueDeliveriesDb(dbC, [endpoint], capturingFetch(500, []), t - 1);
  check(`5xx attempt ${i + 1}: not-yet-due row is skipped, not attempted`, early.attempted === 0 && early.stillPending === 1);
}
const r5 = await processDueDeliveriesDb(dbC, [endpoint], capturingFetch(500, []), t);
const rowC = [...dbC.rows.values()][0];
check("5xx attempt 5: dead-lettered after WEBHOOK_MAX_ATTEMPTS", r5.attempted === 1 && r5.deadLettered === 1 && rowC.status === "dead-lettered");
check("5xx attempt 5: attempts counted", rowC.attempts === 5);
const dead = await listDeadLetteredDb(dbC);
check(
  "dead-lettered delivery is listed for inspection, payload intact",
  dead.length === 1 && dead[0].eventId === payloadC.id && dead[0].payload.pass.id === "spiral_demo",
);
check(
  "dead-lettered payload carries no wallet or exact score",
  !("wallet" in dead[0].payload) && !("score" in dead[0].payload),
);

// --- 4. Throwing fetch retries with the error name recorded ---
const dbD = new FakeWebhookQueueDb();
await enqueueDeliveryDb(dbD, endpoint, demoPayload(), NOW_MS);
const rD = await processDueDeliveriesDb(dbD, [endpoint], throwingFetch, NOW_MS);
const rowD = [...dbD.rows.values()][0];
check("throwing fetch: attempted, still pending with the error name", rD.attempted === 1 && rD.stillPending === 1 && rowD.last_error === "TypeError");

// --- 5. Missing endpoint dead-letters instead of retrying forever ---
const dbE = new FakeWebhookQueueDb();
await enqueueDeliveryDb(dbE, endpoint, demoPayload(), NOW_MS);
const rE = await processDueDeliveriesDb(dbE, [], capturingFetch(200, []), NOW_MS);
const rowE = [...dbE.rows.values()][0];
check(
  "missing endpoint: dead-lettered, never attempted",
  rE.attempted === 0 && rE.deadLettered === 1 && rowE.status === "dead-lettered" && rowE.last_error === "endpoint-or-payload-missing",
);

// --- 6. Bounded runs, no duplicates, no stale events ---
const dbBulk = new FakeWebhookQueueDb();
for (let i = 0; i < 12; i++) await enqueueDeliveryDb(dbBulk, endpoint, demoPayload(), NOW_MS + i);
const bulkCalls: CapturedCall[] = [];
const bulkNow = NOW_MS + 1000;
const limits = { maxDeliveries: 5, budgetMs: 60_000 };
const bulk1 = await processDueDeliveriesDb(dbBulk, [endpoint], capturingFetch(200, bulkCalls), bulkNow, limits);
check("a run stops at its limit and leaves the rest pending", bulk1.delivered === 5 && bulk1.stillPending === 7, JSON.stringify(bulk1));
await processDueDeliveriesDb(dbBulk, [endpoint], capturingFetch(200, bulkCalls), bulkNow, limits);
await processDueDeliveriesDb(dbBulk, [endpoint], capturingFetch(200, bulkCalls), bulkNow, limits);
const bulkIds = bulkCalls.map((call) => call.headers["Spiral-Idempotency-Key"]);
const queuedIds = [...dbBulk.rows.values()].map((row) => row.event_id);
check("the next runs send the rest, oldest first, each once", bulkIds.join() === queuedIds.join(), `sent=${bulkIds.length}`);

const dbBudget = new FakeWebhookQueueDb();
for (let i = 0; i < 3; i++) await enqueueDeliveryDb(dbBudget, endpoint, demoPayload(), NOW_MS);
const slowFetch = async () => {
  await new Promise((resolve) => setTimeout(resolve, 30));
  return new Response("{}");
};
const slow = await processDueDeliveriesDb(dbBudget, [endpoint], slowFetch, NOW_MS, { maxDeliveries: 100, budgetMs: 20 });
check("a run starts nothing new once its time is up", slow.attempted === 1 && slow.stillPending === 2, JSON.stringify(slow));

const dbTwo = new FakeWebhookQueueDb();
for (let i = 0; i < 6; i++) await enqueueDeliveryDb(dbTwo, endpoint, demoPayload(), NOW_MS);
const twoCalls: CapturedCall[] = [];
await Promise.all([
  processDueDeliveriesDb(dbTwo, [endpoint], capturingFetch(200, twoCalls), NOW_MS),
  processDueDeliveriesDb(dbTwo, [endpoint], capturingFetch(200, twoCalls), NOW_MS),
]);
check(
  "two workers at once send each delivery once",
  twoCalls.length === 6 && new Set(twoCalls.map((call) => call.headers["Spiral-Idempotency-Key"])).size === 6,
  `sent=${twoCalls.length}`,
);

const dbOld = new FakeWebhookQueueDb();
await enqueueDeliveryDb(dbOld, endpoint, demoPayload(), NOW_MS - MAX_PENDING_AGE_MS - 1);
await enqueueDeliveryDb(dbOld, endpoint, demoPayload(), NOW_MS - MAX_PENDING_AGE_MS + 1);
const oldCalls: CapturedCall[] = [];
const oldRun = await processDueDeliveriesDb(dbOld, [endpoint], capturingFetch(200, oldCalls), NOW_MS);
const oldRow = [...dbOld.rows.values()][0];
check(
  "an event older than the limit is set aside, not sent",
  oldCalls.length === 1 && oldRun.delivered === 1 && oldRun.deadLettered === 1 &&
    oldRow.status === "dead-lettered" && oldRow.last_error === "expired",
  JSON.stringify(oldRun),
);
check("and stays available for inspection", (await listDeadLetteredDb(dbOld)).length === 1);

// --- 6b. Never throws ---
const downDb = new FakeWebhookQueueDb();
downDb.failNext = true;
const rDown = await processDueDeliveriesDb(downDb, [endpoint], capturingFetch(200, []), NOW_MS);
check(
  "DB down during processing returns a zeroed result (never throws)",
  rDown.attempted === 0 && rDown.delivered === 0 && rDown.deadLettered === 0 && rDown.stillPending === 0,
);
const downDb2 = new FakeWebhookQueueDb();
downDb2.failNext = true;
check("DB down during enqueue returns false (never throws)", (await enqueueDeliveryDb(downDb2, endpoint, demoPayload(), NOW_MS)) === false);
const downDb3 = new FakeWebhookQueueDb();
downDb3.failNext = true;
check("DB down during dead-letter listing returns [] (never throws)", (await listDeadLetteredDb(downDb3)).length === 0);

// --- 7. emitWebhookEventDb: disabled by default, enqueues when enabled ---
delete process.env.SPIRALID_WEBHOOKS_ENABLED;
delete process.env.SPIRALID_WEBHOOK_ENDPOINTS;
delete process.env.SPIRALID_WEBHOOK_SIGNING_KEY;
const dbF = new FakeWebhookQueueDb();
const emittedOff = await emitWebhookEventDb(dbF, {
  type: "verification.granted",
  passId: "spiral_demo",
  handle: "demo",
  seal: "verified-human",
  scoreBand: "75-100",
  isPublic: true,
});
check("delivery disabled by default: emission returns, nothing enqueued", emittedOff !== null && dbF.rows.size === 0);

process.env.SPIRALID_WEBHOOKS_ENABLED = "1";
process.env.SPIRALID_WEBHOOK_ENDPOINTS = JSON.stringify([{ url: ENDPOINT_URL, secret: SECRET }]);
process.env.SPIRALID_WEBHOOK_SIGNING_KEY = "test_signing_key_only";
const dbG = new FakeWebhookQueueDb();
const emittedOn = await emitWebhookEventDb(dbG, {
  type: "verification.granted",
  passId: "spiral_demo",
  handle: "demo",
  seal: "verified-human",
  scoreBand: "75-100",
  isPublic: true,
});
check("delivery enabled: emission returns the signed event", emittedOn !== null && "body" in emittedOn);
check("delivery enabled: one row enqueued for the endpoint", dbG.rows.size === 1);
const rowG = [...dbG.rows.values()][0];
check(
  "delivery enabled: queued row carries the emitted event id and payload",
  emittedOn !== null && rowG.event_id === emittedOn.id && rowG.payload.pass.id === "spiral_demo",
);
check(
  "delivery enabled: no raw secret stored by the emission path either",
  !allParamsJson(dbG).includes(SECRET) && !allParamsJson(dbG).includes("test_signing_key_only"),
);
check(
  "delivery enabled: repeat emission of the same event id stays idempotent",
  (await enqueueDeliveryDb(dbG, endpoint, rowG.payload, NOW_MS)) === false && dbG.rows.size === 1,
);
const emittedNullDb = await emitWebhookEventDb(null, {
  type: "verification.revoked",
  passId: "spiral_demo",
  handle: "demo",
  seal: "none",
  scoreBand: null,
  isPublic: true,
});
check("null db with delivery enabled: emission returns, no throw", emittedNullDb !== null);
delete process.env.SPIRALID_WEBHOOKS_ENABLED;
delete process.env.SPIRALID_WEBHOOK_ENDPOINTS;
delete process.env.SPIRALID_WEBHOOK_SIGNING_KEY;

console.log(`\n${passed}/${total} passed — persistent webhook queue (DB)`);
if (passed !== total) process.exitCode = 1;
