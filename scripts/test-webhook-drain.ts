/**
 * Audit item 22 — webhook delivery drain tests (local only).
 *
 * A loopback HTTP server stands in for a receiver and a fake
 * in-memory pool stands in for Postgres: no network beyond
 * localhost, no real DB, no real secrets.
 *
 * Verifies, end to end through the drain the route calls:
 *  - an enqueued event is delivered to a local endpoint and the
 *    receiver can verify the HMAC signature on the raw body;
 *  - a second drain pass does not redeliver a delivered row;
 *  - drain auth accepts `Authorization: Bearer $CRON_SECRET` and
 *    `x-webhook-drain-secret: $SPIRALID_WEBHOOK_DRAIN_SECRET`,
 *    and rejects anything else — fail closed when the env var is
 *    unset;
 *  - the route answers GET (Vercel Cron) and POST, both behind the
 *    same secret check;
 *  - the fire-and-forget trigger delivers without being awaited;
 *  - the drain never throws: delivery disabled or DB down returns
 *    a zeroed result and makes no HTTP call.
 *
 * Note: loadEndpointsFromEnv accepts HTTPS only, so the test
 * builds the loopback endpoint object directly and passes it to
 * drainWebhookQueueDb — the drain accepts an explicit endpoint
 * list for exactly this reason. The route itself always uses the
 * env-configured list.
 *
 * Run: bun scripts/test-webhook-drain.ts
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import {
  buildWebhookEvent,
  hashWebhookSecret,
  verifyWebhookSignature,
  type WebhookEventPayload,
} from "../lib/webhooks";
import {
  drainAuthorized,
  drainWebhookQueueDb,
  triggerWebhookDrainFireAndForget,
} from "../lib/webhooks-drain";
import { loadEndpointsFromEnv, type WebhookEndpoint } from "../lib/webhooks-delivery";
import { enqueueDeliveryDb } from "../lib/webhooks-queue-db";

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

// --- Local receiver: captures every POST, always answers 200 ---
interface ReceivedCall {
  url: string;
  headers: Record<string, string>;
  body: string;
}
const received: ReceivedCall[] = [];
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk) => chunks.push(chunk as Buffer));
  req.on("end", () => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = String(v ?? "");
    received.push({ url: req.url ?? "", headers, body: Buffer.concat(chunks).toString("utf8") });
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as { port: number }).port;

// Loopback endpoint, built directly (see header note).
const endpoint: WebhookEndpoint = {
  id: `whend_${hashWebhookSecret(SECRET).slice(0, 16)}`,
  url: `http://127.0.0.1:${port}/hooks/spiral`,
  secretHash: hashWebhookSecret(SECRET),
  secret: SECRET,
  active: true,
};

function demoPayload(): WebhookEventPayload {
  return buildWebhookEvent("verification.granted", {
    passId: "spiral_demo",
    handle: "demo",
    seal: "verified-human",
    scoreBand: "75-100",
  });
}

// --- Fake pool: same shape as scripts/test-webhook-queue-db.ts ---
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
  failNext = false;
  failAlways = false;

  rowById(id: string): StoredRow | undefined {
    for (const row of this.rows.values()) if (row.id === id) return row;
    return undefined;
  }

  async query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }> {
    if (this.failAlways) throw new Error("fake db down");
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
    // Reached only through the route: schema setup and the rate limit.
    if (sql.includes("INSERT INTO v2_rate_limits")) return { rows: [{ count: 1 } as T], rowCount: 1 };
    if (/^\s*(CREATE|ALTER|--)/.test(sql) || sql.includes("v2_passes") || sql.includes("v2_rate_limits")) {
      return { rows: [], rowCount: 0 };
    }
    throw new Error(`fake db: unhandled SQL: ${sql.slice(0, 80)}`);
  }
}

process.env.SPIRALID_WEBHOOKS_ENABLED = "1";

// --- 1. The drain delivers to a local endpoint, signature verifies ---
const dbA = new FakeWebhookQueueDb();
const payloadA = demoPayload();
check("drain: enqueue inserts the delivery", (await enqueueDeliveryDb(dbA, endpoint, payloadA, NOW_MS)) === true);
const resA = await drainWebhookQueueDb(dbA, [endpoint], fetch, NOW_MS);
check(
  "drain: attempted 1, delivered 1",
  resA.attempted === 1 && resA.delivered === 1 && resA.deadLettered === 0,
  JSON.stringify(resA),
);
check("drain: local endpoint received exactly one POST", received.length === 1, `received=${received.length}`);
const callA = received[0];
check("drain: POST went to the endpoint url", callA.url === "/hooks/spiral");
const sigA = callA.headers["spiral-signature"];
check("drain: request carries a v1 HMAC signature", typeof sigA === "string" && /^v1=[0-9a-f]{64}$/.test(sigA));
check(
  "drain: the posted signature verifies under the endpoint secret",
  verifyWebhookSignature({
    secrets: SECRET,
    rawBody: callA.body,
    timestamp: callA.headers["spiral-timestamp"],
    signature: sigA,
  }).valid === true,
);
const postedA = JSON.parse(callA.body) as Record<string, unknown>;
check(
  "drain: posted payload carries pass id/handle, seal, band only",
  postedA.type === "verification.granted" &&
    (postedA.pass as Record<string, unknown>).id === "spiral_demo" &&
    (postedA.pass as Record<string, unknown>).handle === "demo" &&
    postedA.seal === "verified-human" &&
    postedA.scoreBand === "75-100" &&
    !("wallet" in postedA) &&
    !("score" in postedA),
);
check(
  "drain: idempotency key header matches the event id",
  callA.headers["spiral-idempotency-key"] === payloadA.id,
);
const rowA = [...dbA.rows.values()][0];
check("drain: row is delivered, attempts 1, no next attempt", rowA.status === "delivered" && rowA.attempts === 1 && rowA.next_attempt_at === null);
const resA2 = await drainWebhookQueueDb(dbA, [endpoint], fetch, NOW_MS);
check(
  "drain: second pass does not redeliver a delivered row",
  resA2.attempted === 0 && resA2.delivered === 0 && received.length === 1,
  JSON.stringify(resA2),
);

// --- 2. Drain auth: both credentials, fail closed ---
const cronEnv = { CRON_SECRET: "cron_test_secret_at_least_16_chars" } as unknown as NodeJS.ProcessEnv;
const drainEnv = { SPIRALID_WEBHOOK_DRAIN_SECRET: "drain_test_secret_only" } as unknown as NodeJS.ProcessEnv;
check(
  "auth: Bearer CRON_SECRET accepted",
  drainAuthorized(new Headers({ authorization: "Bearer cron_test_secret_at_least_16_chars" }), cronEnv) === true,
);
check(
  "auth: wrong Bearer rejected",
  drainAuthorized(new Headers({ authorization: "Bearer wrong-secret" }), cronEnv) === false,
);
check(
  "auth: no credential rejected",
  drainAuthorized(new Headers(), cronEnv) === false,
);
check(
  "auth: x-webhook-drain-secret accepted",
  drainAuthorized(new Headers({ "x-webhook-drain-secret": "drain_test_secret_only" }), drainEnv) === true,
);
check(
  "auth: wrong drain secret rejected",
  drainAuthorized(new Headers({ "x-webhook-drain-secret": "wrong-secret" }), drainEnv) === false,
);
check(
  "auth: fail closed — Bearer presented but CRON_SECRET unset",
  drainAuthorized(new Headers({ authorization: "Bearer anything" }), {} as unknown as NodeJS.ProcessEnv) === false,
);
check(
  "auth: fail closed — drain secret presented but its env var unset",
  drainAuthorized(new Headers({ "x-webhook-drain-secret": "anything" }), {} as unknown as NodeJS.ProcessEnv) === false,
);
check(
  "auth: one credential does not unlock the other (cron secret as drain header)",
  drainAuthorized(new Headers({ "x-webhook-drain-secret": "cron_test_secret_at_least_16_chars" }), cronEnv) === false,
);

// --- 3. Fire-and-forget trigger delivers without being awaited ---
// (Enqueued at the real clock: the trigger drains with Date.now(),
// so a row enqueued at the fixed test clock would not be due yet.)
const dbB = new FakeWebhookQueueDb();
await enqueueDeliveryDb(dbB, endpoint, demoPayload(), Date.now());
const beforeB = received.length;
triggerWebhookDrainFireAndForget(dbB, [endpoint]);
await new Promise((resolve) => setTimeout(resolve, 500));
check(
  "fire-and-forget: local endpoint received the delivery",
  received.length === beforeB + 1,
  `received=${received.length} (was ${beforeB})`,
);
const rowB = [...dbB.rows.values()][0];
check("fire-and-forget: row is delivered", rowB.status === "delivered");

// --- 4. Never throws: disabled, no db, db down ---
const dbC = new FakeWebhookQueueDb();
await enqueueDeliveryDb(dbC, endpoint, demoPayload(), NOW_MS);
const beforeC = received.length;
delete process.env.SPIRALID_WEBHOOKS_ENABLED;
const resC = await drainWebhookQueueDb(dbC, [endpoint], fetch, NOW_MS);
check(
  "disabled: drain returns a zeroed result and makes no HTTP call",
  resC.attempted === 0 && resC.delivered === 0 && resC.deadLettered === 0 && resC.stillPending === 0 && received.length === beforeC,
  JSON.stringify(resC),
);
process.env.SPIRALID_WEBHOOKS_ENABLED = "1";
const resNull = await drainWebhookQueueDb(null, [endpoint], fetch, NOW_MS);
check(
  "null db: drain returns a zeroed result (never throws)",
  resNull.attempted === 0 && resNull.delivered === 0 && resNull.deadLettered === 0 && resNull.stillPending === 0,
);
const downDb = new FakeWebhookQueueDb();
await enqueueDeliveryDb(downDb, endpoint, demoPayload(), NOW_MS);
// failAlways, not failNext: the drain's informational COUNT query
// runs first and would consume a single failure, leaving the due
// SELECT to succeed — a real outage fails every query.
downDb.failAlways = true;
const beforeDown = received.length;
const resDown = await drainWebhookQueueDb(downDb, [endpoint], fetch, NOW_MS);
check(
  "DB down: drain returns a zeroed result and makes no HTTP call (never throws)",
  resDown.attempted === 0 && resDown.delivered === 0 && resDown.deadLettered === 0 && resDown.stillPending === 0 && received.length === beforeDown,
  JSON.stringify(resDown),
);

// --- 5. No secret ever reaches the receiver or the logs path ---
const allBodies = JSON.stringify(received.map((c) => c.body));
check("no raw secret in any delivered body", !allBodies.includes(SECRET));

// --- 6. The route: Vercel Cron calls with GET ---
const { GET, POST } = await import("../app/api/webhooks/drain/route");
type RouteHandler = (request: Request) => Promise<Response>;
const routeDb = new FakeWebhookQueueDb();
process.env.DATABASE_URL = "postgres://test:test@localhost:5432/test";
(globalThis as unknown as { spiralPool?: unknown }).spiralPool = routeDb;
process.env.CRON_SECRET = "cron_test_secret_at_least_16_chars";
process.env.SPIRALID_WEBHOOK_ENDPOINTS = JSON.stringify([{ url: "https://receiver.example/hooks", secret: SECRET }]);
const [routeEndpoint] = loadEndpointsFromEnv();
const posted: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: unknown) => {
  posted.push(String(url));
  return new Response("{}");
}) as typeof fetch;
const callRoute = (handler: RouteHandler, method: string, headers: Record<string, string>) =>
  handler(new Request("https://app.test/api/webhooks/drain", { method, headers }));
const cronHeaders = { authorization: "Bearer cron_test_secret_at_least_16_chars", "user-agent": "vercel-cron/1.0" };

await enqueueDeliveryDb(routeDb, routeEndpoint, demoPayload());
check("route: GET without the cron secret is 401", (await callRoute(GET, "GET", {})).status === 401 && posted.length === 0);
const wrongCron = await callRoute(GET, "GET", { authorization: "Bearer wrong" });
check("route: GET with a wrong secret is 401", wrongCron.status === 401 && posted.length === 0);
const cronRun = await callRoute(GET, "GET", cronHeaders);
const cronJson = (await cronRun.json()) as { success?: boolean; delivered?: number };
check(
  "route: GET with the cron secret delivers the queue",
  cronRun.status === 200 && cronJson.delivered === 1 && posted.join() === "https://receiver.example/hooks",
  JSON.stringify(cronJson),
);
await enqueueDeliveryDb(routeDb, routeEndpoint, demoPayload());
const manualRun = (await (await callRoute(POST, "POST", cronHeaders)).json()) as { delivered?: number };
check("route: POST still works", manualRun.delivered === 1);
globalThis.fetch = realFetch;

server.close();
delete process.env.SPIRALID_WEBHOOKS_ENABLED;

console.log(`\n${passed}/${total} passed — webhook delivery drain (audit item 22)`);
if (passed !== total) process.exitCode = 1;
