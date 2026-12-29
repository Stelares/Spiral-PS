#!/usr/bin/env bun
/**
 * Developer API route tests — run in-process against the real
 * GET /api/verify/:id handler (no network, no database).
 *
 * Covers what the SDK stub tests cannot: the route's own error
 * codes, the public 60/min limit, the keyed 600/min limit, and
 * that the demo pass answers with a masked wallet (never the full
 * address). The wallet branch (live RPC score) is NOT exercised
 * here — it needs live RPCs; the SDK test covers its URL building.
 *
 * Run: bun scripts/test-verify-api.ts
 */
import { GET } from "../app/api/verify/[id]/route";

// P2-3 — simulate requests arriving through the Vercel edge so
// x-real-ip is trusted (see lib/http.ts clientIp).
process.env.VERCEL = "1";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, extra = "") {
  if (ok) {
    passed++;
    console.log(`  ok  ${name}${extra}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${extra}`);
  }
}

async function get(
  id: string,
  ip: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  const req = new Request(`https://www.spiralid.com/api/verify/${id}`, {
    headers: { "x-real-ip": ip, "x-vercel-id": "dpl_test-only", ...headers },
  });
  return GET(req, { params: Promise.resolve({ id }) });
}

async function body(res: Response): Promise<{
  success?: boolean;
  data?: Record<string, unknown>;
  error?: { message?: string; code?: string };
}> {
  return (await res.json().catch(() => null)) as {
    success?: boolean;
    data?: Record<string, unknown>;
    error?: { message?: string; code?: string };
  };
}

// ---------- 1. demo pass: 200 envelope, masked wallet ----------
// The demo API score is 0–100 (92), matching the /@demo page —
// every branch answers the same 0–100 scale (v0.2.0, 2026-12-27).
{
  const res = await get("demo", "10.0.0.1");
  const b = await body(res);
  check("GET /api/verify/demo → 200", res.status === 200, ` (${res.status})`);
  check("envelope is { success: true, data }", b.success === true && typeof b.data === "object");
  check("demo verifiedHuman is true", b.data?.verifiedHuman === true);
  check("demo score is 92 (0–100, like the /@demo page)", b.data?.score === 92);
  check("demo response carries demo: true", b.data?.demo === true);
  check("demo handle is demo", b.data?.handle === "demo");
  check(
    "demo wallet is masked, never the full address",
    b.data?.wallet === "0x742d…f44e" && typeof b.data?.wallet === "string" && !(b.data.wallet as string).includes("35Cc"),
  );
  check("demo response carries RateLimit-Limit: 60", res.headers.get("RateLimit-Limit") === "60");
}

// ---------- 1b. @demo resolves exactly like demo (audit D3) ----------
{
  const res = await get("@demo", "10.0.0.11");
  const b = await body(res);
  check("GET /api/verify/@demo → 200", res.status === 200, ` (${res.status})`);
  check("@demo score is 92", b.data?.score === 92);
  check("@demo carries demo: true", b.data?.demo === true);
  check("@demo handle is demo", b.data?.handle === "demo");
  check("@demo verifiedHuman is true", b.data?.verifiedHuman === true);
  check("@demo wallet is masked", b.data?.wallet === "0x742d…f44e");
}

// ---------- 1c. @unknown still 404s (the @ strip must not mask misses) ----------
{
  const res = await get("@no-such-pass-xyz", "10.0.0.12");
  const b = await body(res);
  check(
    "@unknown pass → 404 NOT_FOUND",
    res.status === 404 && b.error?.code === "NOT_FOUND",
    ` (${res.status} ${b.error?.code ?? ""})`,
  );
}

// ---------- 2. unknown pass: 404 NOT_FOUND ----------
{
  const res = await get("no-such-pass-xyz", "10.0.0.2");
  const b = await body(res);
  check(
    "unknown pass → 404 NOT_FOUND",
    res.status === 404 && b.error?.code === "NOT_FOUND",
    ` (${res.status} ${b.error?.code ?? ""})`,
  );
}

// ---------- 3. presented but invalid key: 401 INVALID_API_KEY ----------
{
  const res = await get("demo", "10.0.0.3", {
    "x-api-key": "spiral_live_bogus-key-that-is-not-registered",
  });
  const b = await body(res);
  check(
    "invalid API key → 401 INVALID_API_KEY",
    res.status === 401 && b.error?.code === "INVALID_API_KEY",
    ` (${res.status} ${b.error?.code ?? ""})`,
  );
}

// ---------- 4. public limit: 60/min per IP ----------
{
  const ip = "10.0.0.4";
  let okCount = 0;
  let last: Response | null = null;
  for (let i = 0; i < 61; i++) {
    last = await get("demo", ip);
    if (last.status === 200) okCount++;
  }
  const b = await body(last!);
  check("public limit allows exactly 60 requests", okCount === 60, ` (allowed ${okCount})`);
  check(
    "61st public request → 429 RATE_LIMITED with Retry-After",
    last!.status === 429 &&
      b.error?.code === "RATE_LIMITED" &&
      last!.headers.get("Retry-After") !== null,
    ` (${last!.status} ${b.error?.code ?? ""})`,
  );
}

// ---------- 5. keyed limit: 600/min per IP with a key ----------
// The legacy env key path (SPIRALID_API_KEY) exercises the same
// authenticated branch as spiral_live_ keys: ipLimit 600. The
// per-key bucket for spiral_live_ keys needs a database, so it is
// covered by code inspection (lib/api-keys.ts API_KEY_RATE_LIMIT)
// plus the e2e dashboard check against a deployed host.
{
  process.env.SPIRALID_API_KEY = "test-legacy-key-for-rate-limit";
  const ip = "10.0.0.5";
  let okCount = 0;
  let last: Response | null = null;
  for (let i = 0; i < 601; i++) {
    last = await get("demo", ip, { "x-api-key": "test-legacy-key-for-rate-limit" });
    if (last.status === 200) okCount++;
    if (last.status === 429) break;
  }
  const b = await body(last!);
  check("keyed limit allows exactly 600 requests", okCount === 600, ` (allowed ${okCount})`);
  check(
    "601st keyed request → 429 RATE_LIMITED",
    last!.status === 429 && b.error?.code === "RATE_LIMITED",
    ` (${last!.status} ${b.error?.code ?? ""})`,
  );
  delete process.env.SPIRALID_API_KEY;
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
