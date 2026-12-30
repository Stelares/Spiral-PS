import { ensureSchema, getDb } from "@/lib/db";
import { createAlchemyHistoryProvider } from "@/lib/history/alchemy";
import { rateLimitStore, rateLimitStoreHealthy } from "@/lib/rate-limit";
import { rpcHealthByChain, type ChainHealth } from "@/lib/score";
import { getWebhookQueueCounts, type WebhookQueueCounts } from "@/lib/webhooks-queue-db";

/**
 * Shared health probe — the single implementation behind both
 * GET /api/health and the server-rendered /status page, so the
 * status a visitor sees without JS is the same check the uptime
 * monitor calls. Never throws: every dependency is caught and
 * reported as "down" with its latency.
 *
 * Audit 2026-12-26 (§7.5): /status was client-side only — a
 * no-JS visitor (or a crawler) saw "Checking…" instead of the
 * real state. The page now runs this on the server for first
 * paint; StatusClient keeps the 30-second live refresh.
 *
 * Audit 2026-12-28 (§9): the RPC check is per-chain (a 4-of-5
 * outage used to read as "up"), the webhook queue depth is
 * exposed, and the Alchemy history provider is probed. The
 * overall status is "degraded" when any mainnet is down; a
 * dead-lettered webhook is exposed in checks.webhooks but does
 * not flip the overall status — webhooks are a delivery concern,
 * not site liveness — and a history-provider outage does not
 * flip it either (history feeds shadow signals only, never the
 * live score).
 */

export interface HistoryHealth {
  status: "up" | "down" | "unknown";
  provider: string;
  latencyMs: number | null;
}

export interface HealthCheckResult {
  status: "healthy" | "degraded";
  timestamp: string;
  services: { database: "up" | "down"; rpc: "up" | "down"; rateLimit: "up" | "down" };
  checks: {
    database: { status: "up" | "down"; latencyMs: number | null };
    rpc: { status: "up" | "down"; latencyMs: number | null; chains: Record<string, ChainHealth> };
    rateLimit: { status: "up" | "down"; store: string; latencyMs: number | null };
    webhooks: WebhookQueueCounts;
    history: HistoryHealth;
  };
  /** Raw latencies for the health-history sampler (lib/health-samples). */
  databaseMs: number | null;
  rpcMs: number | null;
  rateLimitMs: number | null;
  responseTime: string;
}

/**
 * P2-10 — the public shape of a health check: what /api/health
 * and the /status page's live refresh may show the world.
 *
 * The full HealthCheckResult names infrastructure internals
 * (the rate-limit store — "redis", the history provider —
 * "alchemy", per-chain RPC latencies, webhook queue counts).
 * Nothing live consumes those fields: the /status client reads
 * only status / timestamp / responseTime and each service's
 * up-down + latency, and the uptime monitor reads status. So
 * the public body keeps exactly that and drops the rest —
 * version, environment, rpc.chains, rateLimit.store, webhooks,
 * history. The full result stays available server-side
 * (runHealthCheck callers: /status first paint used to pass it
 * through, health-history sampling) — only the wire shape is
 * trimmed. No internal-header gate: a header anyone can send
 * would be theater, and a real gate needs a secret, which is
 * out of scope for this fix.
 */
export interface PublicHealthView {
  status: "healthy" | "degraded";
  timestamp: string;
  services: { database: "up" | "down"; rpc: "up" | "down"; rateLimit: "up" | "down" };
  checks: {
    database: { status: "up" | "down"; latencyMs: number | null };
    rpc: { status: "up" | "down"; latencyMs: number | null };
    rateLimit: { status: "up" | "down"; latencyMs: number | null };
  };
  responseTime: string;
}

export function publicHealthView(result: HealthCheckResult): PublicHealthView {
  return {
    status: result.status,
    timestamp: result.timestamp,
    services: result.services,
    checks: {
      database: { status: result.checks.database.status, latencyMs: result.checks.database.latencyMs },
      rpc: { status: result.checks.rpc.status, latencyMs: result.checks.rpc.latencyMs },
      rateLimit: { status: result.checks.rateLimit.status, latencyMs: result.checks.rateLimit.latencyMs },
    },
    responseTime: result.responseTime,
  };
}
const HISTORY_PROBE_ADDRESS = "0x0000000000000000000000000000000000000001";
const HISTORY_PROBE_TTL_MS = 300_000;
let historyProbeCache: { expires: number; result: HistoryHealth } | null = null;

async function probeHistory(): Promise<HistoryHealth> {
  if (historyProbeCache && historyProbeCache.expires > Date.now()) return historyProbeCache.result;
  const provider = createAlchemyHistoryProvider();
  if (!provider.available()) {
    const result: HistoryHealth = { status: "unknown", provider: provider.id, latencyMs: null };
    historyProbeCache = { expires: Date.now() + HISTORY_PROBE_TTL_MS, result };
    return result;
  }
  const started = Date.now();
  try {
    await Promise.race([
      provider.getTransfers(HISTORY_PROBE_ADDRESS, "ethereum"),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000)),
    ]);
    const result: HistoryHealth = { status: "up", provider: provider.id, latencyMs: Date.now() - started };
    historyProbeCache = { expires: Date.now() + HISTORY_PROBE_TTL_MS, result };
    return result;
  } catch {
    const result: HistoryHealth = { status: "down", provider: provider.id, latencyMs: Date.now() - started };
    historyProbeCache = { expires: Date.now() + HISTORY_PROBE_TTL_MS, result };
    return result;
  }
}

export async function runHealthCheck(): Promise<HealthCheckResult> {
  const started = Date.now();

  let database: "up" | "down" = "down";
  let databaseMs: number | null = null;
  const db = getDb();
  if (db) {
    const t0 = Date.now();
    try {
      await ensureSchema(db);
      await db.query("SELECT 1");
      database = "up";
    } catch {
      database = "down";
    }
    databaseMs = Date.now() - t0;
  }

  const rpcStarted = Date.now();
  const chains = await rpcHealthByChain().catch(() => ({} as Record<string, ChainHealth>));
  const rpc = Object.values(chains).length > 0 && Object.values(chains).every((c) => c.up) ? "up" : "down";
  const rpcMs = Date.now() - rpcStarted;

  const store = rateLimitStore();
  const storeStarted = Date.now();
  const storeUp = await rateLimitStoreHealthy().catch(() => false);
  const rateLimit = storeUp ? "up" : "down";
  const rateLimitMs = Date.now() - storeStarted;

  // Webhook queue depth (best-effort: nulls when the table cannot
  // be read — exposed as unknown, never an alarm by itself).
  const webhooks = await getWebhookQueueCounts(db);

  // Alchemy history provider (best-effort, 5-minute cache).
  const history = await probeHistory().catch<HistoryHealth>(() => ({
    status: "unknown",
    provider: "alchemy",
    latencyMs: null,
  }));

  const healthy = database === "up" && rpc === "up" && rateLimit === "up";
  return {
    status: healthy ? "healthy" : "degraded",
    timestamp: new Date().toISOString(),
    services: { database, rpc, rateLimit },
    checks: {
      database: { status: database, latencyMs: databaseMs },
      rpc: { status: rpc, latencyMs: rpcMs, chains },
      rateLimit: { status: rateLimit, store, latencyMs: rateLimitMs },
      webhooks,
      history,
    },
    databaseMs,
    rpcMs,
    rateLimitMs,
    responseTime: `${Date.now() - started}ms`,
  };
}
