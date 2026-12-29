#!/usr/bin/env bun
/**
 * Verify-API audit fixes — handler tests (audit D3 / D7, §4.2).
 *
 * - "@demo" resolves exactly like "demo" (leading "@" stripped).
 * - The demo API score is 92 (0–100), matching the /@demo page.
 * - The wallet branch answers the same 0–100 scale: a stubbed
 *   0.87 internal score comes back as 87 — wallet and demo on one
 *   scale (v0.2.0 breaking change, 2026-12-27).
 * - No-DB wallet branch is fail-closed: a 50+ score wallet answers
 *   verifiedHuman: false with no `verification` block — never the
 *   legacy score seal.
 *
 * No network, no database: the live score read (humanityScore) is
 * stubbed with mock.module, and the test asserts getDb() is null
 * before calling the handler. The demo pass needs no database and
 * keeps working (and keeps its demo seal) in this mode.
 *
 * Run: bun scripts/test-verify-api-fixes.ts
 */
import { mock } from "bun:test";
import * as realScore from "../lib/score";
import { getDb } from "../lib/db";

// P2-3 — simulate requests arriving through the Vercel edge so
// x-real-ip is trusted (see lib/http.ts clientIp).
process.env.VERCEL = "1";

// --- Guarantee the no-DB precondition, whatever the shell carries. ---
for (const name of [
  "DATABASE_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
]) {
  delete process.env[name];
}

// --- Stub the live RPC score read: a 50+ wallet (0.87), no network. ---
const stubbedScore: realScore.HumanityResult = {
  score: 0.87,
  isVerified: true,
  txCount: 120,
  breakdown: [],
  activeNetworks: 4,
  breadthPoints: 12,
  balancePoints: 6,
  checkedNetworks: 6,
  totalNetworks: 6,
  complete: true,
};
mock.module("@/lib/score", () => ({
  ...realScore,
  humanityScore: async () => stubbedScore,
}));

// The route (and its transitive lib imports) must load AFTER the mock.
const { GET } = await import("../app/api/verify/[id]/route");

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
): Promise<Response> {
  const req = new Request(`https://www.spiralid.com/api/verify/${encodeURIComponent(id)}`, {
    headers: { "x-real-ip": ip, "x-vercel-id": "dpl_test-only" },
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

// Precondition: there really is no database in this run.
check("no database is configured (getDb() is null)", getDb() === null);

const wallet = "0x000000000000000000000000000000000000dEaD";

// ---------- 1. no-DB wallet branch, 50+ score: fail-closed ----------
{
  const res = await get(wallet, "10.0.1.1");
  const b = await body(res);
  check("no-DB wallet → 200", res.status === 200, ` (${res.status})`);
  // The stub proves the score read ran and saw 50+: a live RPC read
  // of this dead address would answer 0, never 0.87 — and the API
  // converts the internal 0–1 score to 0–100 points (87).
  check("stubbed score read is 87 on the 0–100 API scale (isVerified true)", b.data?.score === 87 && b.data?.isVerified === true);
  check(
    "no-DB wallet with 50+ score → verifiedHuman is false (fail-closed)",
    b.data?.verifiedHuman === false,
  );
  check(
    "no-DB wallet omits the verification block",
    b.data !== undefined && !("verification" in b.data),
  );
  check("address is lowercased", b.data?.address === wallet.toLowerCase());
}

// ---------- 2. @wallet reaches the wallet branch too ----------
{
  const res = await get(`@${wallet}`, "10.0.1.2");
  const b = await body(res);
  check(
    "@wallet → 200, fail-closed verifiedHuman false",
    res.status === 200 && b.data?.verifiedHuman === false && b.data?.score === 87,
    ` (${res.status})`,
  );
}

// ---------- 3. demo keeps working without a DB ----------
{
  const res = await get("demo", "10.0.1.3");
  const b = await body(res);
  check("no-DB demo → 200", res.status === 200, ` (${res.status})`);
  check("no-DB demo score is 92", b.data?.score === 92);
  check("no-DB demo keeps demo: true", b.data?.demo === true);
  check("no-DB demo keeps its demo seal", b.data?.verifiedHuman === true);
}

// ---------- 4. @demo keeps working without a DB ----------
{
  const res = await get("@demo", "10.0.1.4");
  const b = await body(res);
  check(
    "no-DB @demo → 200, score 92, demo: true",
    res.status === 200 && b.data?.score === 92 && b.data?.demo === true,
    ` (${res.status})`,
  );
}

// ---------- 5. wallet and demo branches return the same scale ----------
{
  const walletRes = await get(wallet, "10.0.1.5");
  const walletBody = await body(walletRes);
  const demoRes = await get("demo", "10.0.1.6");
  const demoBody = await body(demoRes);
  const walletScore = walletBody.data?.score as number | undefined;
  const demoScore = demoBody.data?.score as number | undefined;
  check(
    "wallet and demo scores are both whole numbers on the 0–100 scale",
    typeof walletScore === "number" &&
      Number.isInteger(walletScore) &&
      walletScore >= 0 &&
      walletScore <= 100 &&
      typeof demoScore === "number" &&
      Number.isInteger(demoScore) &&
      demoScore >= 0 &&
      demoScore <= 100,
    ` (wallet=${walletScore}, demo=${demoScore})`,
  );
  check(
    "wallet (87) and demo (92) agree on one scale — no 0–1 vs 0–100 split",
    walletScore === 87 && demoScore === 92,
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
