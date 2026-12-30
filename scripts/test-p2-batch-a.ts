#!/usr/bin/env bun
/**
 * P2-3 / P2-4 / P2-9 / P2-10 tests (2026-12-28 vuln assessment,
 * group A batch). In-process, no network, no real database — the
 * fake pool (scripts/test-fake-db.ts) stands in where a route
 * needs one. The one exception is the live /api/health shape
 * check, which runs the real probe (RPC attempts included, the
 * same cost the existing stage1-stage2 health test already pays).
 *
 * Run: bun scripts/test-p2-batch-a.ts
 */
import { createHash } from "node:crypto";
import { installFakeDb } from "./test-fake-db";
import type { HealthCheckResult } from "../lib/health-check";

// P2-3 — simulate requests arriving through the Vercel edge, so
// x-real-ip / x-forwarded-for are trusted (see lib/http.ts
// clientIp). Without both VERCEL=1 and x-vercel-id, the helper
// must answer "unknown".
process.env.VERCEL = "1";
process.env.SESSION_SECRET = "test-only-session-secret-not-production";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "ok" : "FAIL"} - ${name} ${extra}`);
  if (cond) passed++;
  else failed++;
}

/** A request that provably came through the trusted platform. */
function trustedReq(ip: string, path = "https://www.spiralid.com/api/health"): Request {
  return new Request(path, {
    headers: { "x-real-ip": ip, "x-vercel-id": "dpl_test-only" },
  });
}

const HASH64 = "a".repeat(64);
const HASH64_B = "0123456789abcdef".repeat(4);
const WALLET = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e";
const PASS_ID = "spiral_0123456789abcdef0123456789abcdef";

// Install the fake DB before importing any route that calls getDb().
const db = installFakeDb();

// ---------- P2-3: one client-IP rule, trust-boundary checked ----------
const { clientIp, clientKey, isTrustedProxyRequest } = await import("../lib/http");
const { clientIp: abuseClientIp, logAbuse } = await import("../lib/abuse");

check(
  "trusted request: x-real-ip is honored",
  clientIp(trustedReq("203.0.113.10")) === "203.0.113.10",
);
check(
  "trusted request without x-real-ip: FIRST x-forwarded-for entry is the client",
  clientIp(
    new Request("https://www.spiralid.com/api/health", {
      headers: {
        "x-forwarded-for": "203.0.113.11, 198.51.100.1, 192.0.2.1",
        "x-vercel-id": "dpl_test-only",
      },
    }),
  ) === "203.0.113.11",
);
check(
  "trusted request: x-real-ip wins over x-forwarded-for",
  clientIp(
    new Request("https://www.spiralid.com/api/health", {
      headers: {
        "x-real-ip": "203.0.113.12",
        "x-forwarded-for": "203.0.113.99",
        "x-vercel-id": "dpl_test-only",
      },
    }),
  ) === "203.0.113.12",
);
check(
  "untrusted request (no Vercel env): client-sent x-real-ip is ignored",
  (() => {
    delete process.env.VERCEL;
    const ip = clientIp(new Request("https://www.spiralid.com/api/health", { headers: { "x-real-ip": "203.0.113.13" } }));
    process.env.VERCEL = "1";
    return ip === "unknown";
  })(),
);
check(
  "untrusted request (VERCEL=1 but no x-vercel-id): headers ignored",
  clientIp(new Request("https://www.spiralid.com/api/health", { headers: { "x-real-ip": "203.0.113.14" } })) ===
    "unknown",
);
check(
  "untrusted request: x-forwarded-for is ignored too",
  clientIp(
    new Request("https://www.spiralid.com/api/health", {
      headers: { "x-forwarded-for": "203.0.113.15, 198.51.100.1" },
    }),
  ) === "unknown",
);
check(
  "isTrustedProxyRequest needs both VERCEL=1 and x-vercel-id",
  isTrustedProxyRequest(trustedReq("203.0.113.10")) === true &&
    isTrustedProxyRequest(new Request("https://www.spiralid.com/api/health")) === false,
);
check(
  "spoofed x-real-ip without trust collapses to one shared bucket",
  clientKey(new Request("https://www.spiralid.com/api/health", { headers: { "x-real-ip": "1.1.1.1" } }), "s") ===
    clientKey(new Request("https://www.spiralid.com/api/health", { headers: { "x-real-ip": "2.2.2.2" } }), "s") &&
    clientKey(new Request("https://www.spiralid.com/api/health", { headers: { "x-real-ip": "1.1.1.1" } }), "s") ===
      "s:unknown",
);
check(
  "trusted distinct IPs get distinct keys",
  clientKey(trustedReq("203.0.113.20"), "s") !== clientKey(trustedReq("203.0.113.21"), "s"),
);
check(
  "lib/abuse clientIp is the same shared helper",
  abuseClientIp(trustedReq("203.0.113.22")) === clientIp(trustedReq("203.0.113.22")) &&
    abuseClientIp(new Request("https://www.spiralid.com/api/health", { headers: { "x-real-ip": "203.0.113.22" } })) ===
      "unknown",
);

// logAbuse: ipHash follows the shared helper (distinct trusted IPs
// hash differently; untrusted requests hash "unknown").
{
  const lines: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  logAbuse("api-key", trustedReq("203.0.113.30"), "repeated invalid API keys");
  logAbuse("api-key", trustedReq("203.0.113.31"), "repeated invalid API keys");
  logAbuse(
    "api-key",
    new Request("https://www.spiralid.com/api/health", { headers: { "x-real-ip": "203.0.113.30" } }),
    "repeated invalid API keys",
  );
  console.warn = origWarn;
  const parsed = lines.map((l) => {
    try {
      return JSON.parse(l) as Record<string, unknown>;
    } catch {
      return null;
    }
  });
  const unknownHash = createHash("sha256").update("abuse-log:unknown").digest("hex").slice(0, 16);
  check(
    "logAbuse ipHash differs per trusted IP",
    parsed[0]?.ipHash !== parsed[1]?.ipHash,
  );
  check(
    "logAbuse ipHash for an untrusted request is the hash of 'unknown'",
    parsed[2]?.ipHash === unknownHash,
  );
  check(
    "logAbuse never includes the raw IP",
    parsed.every((p) => p !== null && !JSON.stringify(p).includes("203.0.113.")),
  );
}

// logAdminAction (lib/admin.ts) uses the same helper: the stored
// ipHash must be the hash of the trusted client IP, not "unknown".
{
  const { logAdminAction } = await import("../lib/admin");
  await logAdminAction({
    identityId: "test-identity",
    action: "test",
    target: "test",
    request: trustedReq("203.0.113.40"),
  });
  const expected = createHash("sha256").update("spiral-admin-audit:203.0.113.40").digest("hex").slice(0, 16);
  check(
    "logAdminAction ipHash is the hash of the trusted client IP",
    db.adminAudit.length === 1 && db.adminAudit[0]?.ipHash === expected,
    `got=${db.adminAudit[0]?.ipHash} want=${expected}`,
  );
}

// ---------- P2-4: 64-hex masking in URLs and error messages ----------
const { maskSensitiveInText, maskSensitiveInUrl } = await import("../lib/mask");

check(
  "maskSensitiveInText masks a bare 64-hex hash",
  maskSensitiveInText(`nullifier ${HASH64} spent`) === "nullifier …masked-64-hex spent",
);
check(
  "maskSensitiveInText masks a 0x-prefixed 64-hex hash as one run (no 24-char tail leak)",
  maskSensitiveInText(`hash 0x${HASH64_B} end`) === "hash 0x…masked-64-hex end",
);
check(
  "maskSensitiveInText still masks a wallet address and a Pass id",
  maskSensitiveInText(`addr ${WALLET} pass ${PASS_ID}`) === "addr 0x…masked pass spiral_…masked",
);
check(
  "maskSensitiveInText leaves the approved 16-hex truncated hashes alone",
  maskSensitiveInText("ipHash abcdef0123456789 guild 0123456789abcdef") ===
    "ipHash abcdef0123456789 guild 0123456789abcdef",
);
check(
  "maskSensitiveInText masks a 64-hex run inside a longer hex run",
  maskSensitiveInText(`x${"b".repeat(128)}y`) === "x…masked-64-hex" + "y",
);
check(
  "maskSensitiveInUrl masks a nullifier hash in the path",
  maskSensitiveInUrl(`https://www.spiralid.com/api/zk/nullifiers/${HASH64}`) ===
    "https://www.spiralid.com/api/zk/nullifiers/…masked-64-hex",
);
check(
  "maskSensitiveInUrl masks a commitment hash in the path and strips the query",
  maskSensitiveInUrl(`https://www.spiralid.com/api/zk/commitment/${HASH64_B}?x=1`) ===
    "https://www.spiralid.com/api/zk/commitment/…masked-64-hex",
);
check(
  "maskSensitiveInUrl leaves a clean path alone",
  maskSensitiveInUrl("https://www.spiralid.com/api/health") === "https://www.spiralid.com/api/health",
);

// handleError: the logged line must not carry the hash.
{
  const { handleError } = await import("../lib/http");
  const lines: string[] = [];
  const origErr = console.error;
  console.error = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  const res = handleError(
    new Error(`duplicate key value violates unique constraint "v2_zk_nullifiers_pkey" Key (nullifier_hash)=(${HASH64}) already exists.`),
  );
  console.error = origErr;
  check("handleError still answers a generic 500", res.status === 500);
  check(
    "handleError log line has no 64-hex hash",
    lines.length === 1 && !lines[0]!.includes(HASH64) && lines[0]!.includes("…masked-64-hex"),
    lines[0] ?? "(no log line)",
  );
}

// onRequestError: masked URL + masked message.
{
  const { onRequestError } = await import("../instrumentation");
  const lines: string[] = [];
  const origErr = console.error;
  console.error = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  onRequestError(
    Object.assign(new Error(`boom for nullifier ${HASH64_B}`), { digest: "abc" }),
    { method: "GET", url: `https://www.spiralid.com/api/zk/nullifiers/${HASH64}` },
  );
  console.error = origErr;
  check(
    "onRequestError log line has no commitment/nullifier hash",
    lines.length === 1 && !lines[0]!.includes(HASH64) && !lines[0]!.includes(HASH64_B) &&
      lines[0]!.includes("…masked-64-hex"),
    lines[0] ?? "(no log line)",
  );
}

// logAbuse path masking covers the ZK routes too.
{
  const lines: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  logAbuse(
    "api-key",
    trustedReq("203.0.113.50", `https://www.spiralid.com/api/zk/nullifiers/${HASH64}`),
    "repeated invalid API keys",
  );
  console.warn = origWarn;
  const parsed = JSON.parse(lines[0] ?? "null") as Record<string, unknown> | null;
  check(
    "logAbuse masks the nullifier hash in the path",
    parsed !== null && typeof parsed.path === "string" && !parsed.path.includes(HASH64) &&
      parsed.path.includes("…masked-64-hex"),
  );
}

// Node handlers (instrumentation.node.ts): an unhandled rejection
// whose message carries a hash must log masked.
{
  const { registerNodeHandlers } = await import("../instrumentation.node");
  const lines: string[] = [];
  const origErr = console.error;
  console.error = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  registerNodeHandlers();
  process.emit("unhandledRejection", new Error(`rejected: ${HASH64}`), Promise.resolve());
  console.error = origErr;
  check(
    "unhandledRejection log line has no 64-hex hash",
    lines.some((l) => l.includes("[node] unhandledRejection") && !l.includes(HASH64) && l.includes("…masked-64-hex")),
    lines.join(" | "),
  );
}

// ---------- P2-9: RateLimit-* headers on the nullifier route ----------
// Keep the 61 calls inside one fixed window. Crossing a minute boundary
// starts a new bucket and the limit never trips.
const realNow = Date.now.bind(Date);
const frozenNow = realNow();
Date.now = () => frozenNow;
const { GET: nullifierGET } = await import("../app/api/zk/nullifiers/[hash]/route");

const nullifierIp = "203.0.113.60";
const nullifierReq = (hash: string, ip = nullifierIp) =>
  trustedReq(ip, `https://www.spiralid.com/api/zk/nullifiers/${hash}`);
{
  const res = await nullifierGET(nullifierReq(HASH64_B), { params: Promise.resolve({ hash: HASH64_B }) });
  const body = (await res.json().catch(() => null)) as { success?: boolean; data?: { used?: boolean } } | null;
  check("nullifier lookup answers 200 for an unspent hash", res.status === 200, `(${res.status})`);
  check("nullifier lookup answers used:false", body?.data?.used === false);
  check(
    "nullifier success carries RateLimit-Limit: 60",
    res.headers.get("RateLimit-Limit") === "60",
    `got=${res.headers.get("RateLimit-Limit")}`,
  );
  check(
    "nullifier success carries RateLimit-Remaining",
    res.headers.get("RateLimit-Remaining") === "59",
    `got=${res.headers.get("RateLimit-Remaining")}`,
  );
  check(
    "nullifier success carries RateLimit-Reset",
    Number(res.headers.get("RateLimit-Reset") ?? 0) > 0,
    `got=${res.headers.get("RateLimit-Reset")}`,
  );
}
{
  db.seedNullifier(HASH64);
  const res = await nullifierGET(nullifierReq(HASH64, "203.0.113.61"), {
    params: Promise.resolve({ hash: HASH64 }),
  });
  const body = (await res.json().catch(() => null)) as { success?: boolean; data?: { used?: boolean } } | null;
  check("nullifier lookup answers used:true for a spent hash", body?.data?.used === true);
  check(
    "nullifier spent answer still carries RateLimit headers",
    res.headers.get("RateLimit-Limit") === "60" && res.headers.get("RateLimit-Remaining") !== null,
  );
}
{
  // Trip the 60/min limit from one IP: 1 call already made from
  // this IP above, so 60 more calls make 61 total — the last one
  // must 429 with headers.
  let status = 0;
  let last: Response | null = null;
  for (let i = 0; i < 60; i++) {
    last = await nullifierGET(nullifierReq(HASH64_B), { params: Promise.resolve({ hash: HASH64_B }) });
    status = last.status;
  }
  check("nullifier route trips the 60/min limit on the 61st call", status === 429, `status=${status}`);
  check(
    "nullifier 429 carries RateLimit-Limit: 60 and Retry-After",
    last !== null &&
      last.headers.get("RateLimit-Limit") === "60" &&
      last.headers.get("RateLimit-Remaining") === "0" &&
      Number(last.headers.get("Retry-After") ?? 0) > 0,
  );
  const other = await nullifierGET(nullifierReq(HASH64_B, "203.0.113.62"), {
    params: Promise.resolve({ hash: HASH64_B }),
  });
  check("a different IP is unaffected by the nullifier limit trip", other.status === 200, `(${other.status})`);
}
Date.now = realNow;

// ---------- P2-10: trimmed public health body ----------
const { publicHealthView } = await import("../lib/health-check");
{
  const full: HealthCheckResult = {
    status: "healthy",
    timestamp: "2026-12-28T23:00:00.000Z",
    services: { database: "up", rpc: "up", rateLimit: "up" },
    checks: {
      database: { status: "up", latencyMs: 47 },
      rpc: {
        status: "up",
        latencyMs: 104,
        chains: { ethereum: { up: true, ms: 96 }, base: { up: true, ms: 76 } },
      },
      rateLimit: { status: "up", store: "redis", latencyMs: 6 },
      webhooks: { pending: 0, deadLettered: 0, delivered: 0 },
      history: { status: "up", provider: "alchemy", latencyMs: 315 },
    },
    databaseMs: 47,
    rpcMs: 104,
    rateLimitMs: 6,
    responseTime: "200ms",
  };
  const pub = publicHealthView(full);
  const flat = JSON.stringify(pub);
  check("public view keeps status + timestamp", pub.status === "healthy" && pub.timestamp === full.timestamp);
  check("public view keeps responseTime", pub.responseTime === "200ms");
  check(
    "public view keeps per-service status + latency",
    pub.checks.database.status === "up" &&
      pub.checks.database.latencyMs === 47 &&
      pub.checks.rpc.latencyMs === 104 &&
      pub.checks.rateLimit.latencyMs === 6,
  );
  check("public view drops the rate-limit store name", !flat.includes("redis") && !("store" in pub.checks.rateLimit));
  check("public view drops per-chain RPC detail", !flat.includes("ethereum") && !("chains" in pub.checks.rpc));
  check("public view drops webhook queue counts", !("webhooks" in pub.checks));
  check("public view drops the history provider name", !flat.includes("alchemy") && !("history" in pub.checks));
  check("public view has no version/environment", !("version" in pub) && !("environment" in pub));
}
{
  // Live route shape (runs the real probe once; no DB here, so the
  // status is degraded — the shape, not the status, is the point).
  // Un-install the fake pool first: with a DB present the route
  // would report database "up" and try to record a sample.
  delete (globalThis as unknown as { spiralPool?: unknown }).spiralPool;
  delete process.env.DATABASE_URL;
  const { GET: healthGET } = await import("../app/api/health/route");
  const res = await healthGET(trustedReq("203.0.113.70"));
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const flat = JSON.stringify(body);
  check("health route still answers (degraded without a DB)", res.status === 503, `(${res.status})`);
  check(
    "health body keys are exactly status/timestamp/services/checks/responseTime",
    body !== null &&
      JSON.stringify(Object.keys(body).sort()) ===
        JSON.stringify(["checks", "responseTime", "services", "status", "timestamp"]),
    `keys=${body ? Object.keys(body).sort().join(",") : "null"}`,
  );
  check(
    "health body names no store, provider, chain, webhook or environment",
    !flat.includes("redis") &&
      !flat.includes("alchemy") &&
      !flat.includes("chains") &&
      !flat.includes("webhooks") &&
      !flat.includes("history") &&
      !flat.includes("environment") &&
      !flat.includes("version"),
  );
  const checks = body?.checks as Record<string, Record<string, unknown>> | undefined;
  check(
    "health checks keep per-service status + latency for /status",
    checks !== undefined &&
      checks.database?.status === "down" &&
      checks.database?.latencyMs === null &&
      typeof checks.rpc?.status === "string" &&
      typeof checks.rpc?.latencyMs === "number" &&
      typeof checks.rateLimit?.status === "string" &&
      typeof checks.rateLimit?.latencyMs === "number",
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
