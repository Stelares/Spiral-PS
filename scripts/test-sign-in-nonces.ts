#!/usr/bin/env bun
/**
 * Wallet sign-in nonces — tests of the real POST handlers of
 * /api/auth/nonce and /api/auth/verify with real wallet signatures.
 *
 * The score read, the session cookie and the identity store are
 * stubbed; nonces, limits, users and passes go through SQL. By default
 * that SQL runs against the small in-memory store below (no server, no
 * database: this is what CI runs). To run the same checks on Postgres,
 * including the concurrent ones:
 *
 *   SIGN_IN_TEST_DATABASE_URL=postgres://…@localhost:5432/… \
 *     bun scripts/test-sign-in-nonces.ts
 *
 * Only a localhost URL is accepted.
 *
 * Run: bun scripts/test-sign-in-nonces.ts
 */
import { mock } from "bun:test";
import { Pool } from "pg";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const testUrl = process.env.SIGN_IN_TEST_DATABASE_URL;
if (testUrl && !["localhost", "127.0.0.1"].includes(new URL(testUrl).hostname)) {
  throw new Error("SIGN_IN_TEST_DATABASE_URL must point at localhost");
}
process.env.DATABASE_URL = testUrl ?? "postgres://test:test@localhost:5432/test";
process.env.SESSION_SECRET = "test-session-secret-not-production";
process.env.VERCEL = "1";
for (const name of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"]) {
  delete process.env[name];
}

const MINUTE = 60_000;

interface NonceRow { nonce_hash: string; address: string; nonce: string; requester: string; created_at: Date }
interface UserRow { address: string; nonce: string | null; nonce_created_at: Date | null; score: number; is_verified: boolean; created_at: Date; updated_at: Date }

/** The statements the two routes issue, over in-memory rows. */
class MemoryDb {
  nonces: NonceRow[] = [];
  users = new Map<string, UserRow>();
  passes = new Map<string, Record<string, unknown>>();
  limits = new Map<string, number>();
  private clock = 0;

  on() { return this; }

  async query(sql: string, params: unknown[] = []) {
    const s = sql.replace(/\s+/g, " ").trim();
    const p = params as string[];
    const result = (rows: unknown[], rowCount = rows.length) => ({ rows, rowCount });
    const live = (at: Date | null, minutes: number) => at !== null && at.getTime() > Date.now() - minutes * MINUTE;
    if (/^(CREATE|ALTER)/.test(s) || s.startsWith("SELECT id FROM v2_passes WHERE short_code IS NULL") || s.startsWith("DELETE FROM v2_rate_limits")) return result([]);
    if (s.startsWith("INSERT INTO v2_rate_limits")) {
      const count = (this.limits.get(p[0]) ?? 0) + 1;
      this.limits.set(p[0], count);
      return result([{ count }]);
    }
    if (s.startsWith("INSERT INTO v2_sign_in_nonces")) {
      // Strictly increasing, like separate statements on Postgres.
      this.clock = Math.max(this.clock + 1, Date.now());
      const row = { nonce_hash: p[0], address: p[1], nonce: p[2], requester: p[3], created_at: new Date(this.clock) };
      this.nonces.push(row);
      return result([{ created_at: row.created_at }]);
    }
    if (s.startsWith("DELETE FROM v2_sign_in_nonces WHERE nonce_hash IN")) {
      const own = this.nonces
        .filter((n) => n.address === p[0] && n.requester === p[1])
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
      const drop = new Set(own.slice(Number(p[2])));
      this.nonces = this.nonces.filter((n) => !drop.has(n));
      return result([], drop.size);
    }
    if (s.startsWith("DELETE FROM v2_sign_in_nonces WHERE created_at <")) {
      this.nonces = this.nonces.filter((n) => live(n.created_at, 60));
      return result([]);
    }
    if (s.startsWith("DELETE FROM v2_sign_in_nonces WHERE nonce_hash = $1")) {
      const index = this.nonces.findIndex((n) => n.nonce_hash === p[0] && n.address === p[1] && live(n.created_at, Number(p[2])));
      if (index < 0) return result([]);
      this.nonces.splice(index, 1);
      return result([], 1);
    }
    if (s.startsWith("SELECT nonce_hash, nonce, created_at,")) {
      return result(
        this.nonces
          .filter((n) => n.address === p[1] && (p[2] === null || n.nonce_hash === p[2]))
          .sort((a, b) => Number(b.requester === p[3]) - Number(a.requester === p[3]) || b.created_at.getTime() - a.created_at.getTime())
          .slice(0, Number(p[4]))
          .map((n) => ({ ...n, live: live(n.created_at, Number(p[0])) })),
      );
    }
    if (s.startsWith("UPDATE v2_sign_in_nonces SET created_at")) {
      for (const n of this.nonces) if (n.address === p[0]) n.created_at = new Date(Date.now() - 11 * MINUTE);
      return result([]);
    }
    if (s.startsWith("SELECT count(*)::int AS n FROM v2_sign_in_nonces")) {
      return result([{ n: this.nonces.filter((n) => n.address === p[0]).length }]);
    }
    const user = this.users.get(p[0]);
    if (s.startsWith("INSERT INTO v2_users (address) VALUES")) {
      if (user) return result([]);
      this.users.set(p[0], { address: p[0], nonce: null, nonce_created_at: null, score: 0, is_verified: false, created_at: new Date(), updated_at: new Date() });
      return result([], 1);
    }
    if (s.startsWith("INSERT INTO v2_users (address, nonce, nonce_created_at)")) {
      this.users.set(p[0], { address: p[0], nonce: p[1], nonce_created_at: new Date(p[2]), score: 0, is_verified: false, created_at: new Date(), updated_at: new Date() });
      return result([], 1);
    }
    if (s.startsWith("SELECT nonce, nonce_created_at,")) {
      return result(user ? [{ ...user, live: live(user.nonce_created_at, Number(p[1])) }] : []);
    }
    if (s.startsWith("SELECT score, is_verified, created_at, updated_at FROM v2_users")) return result(user ? [{ ...user }] : []);
    if (s.startsWith("UPDATE v2_users SET nonce = NULL")) {
      if (!user || user.nonce !== p[1]) return result([]);
      user.nonce = null;
      user.nonce_created_at = null;
      return result([], 1);
    }
    if (s.startsWith("UPDATE v2_users SET score")) {
      if (user) Object.assign(user, { score: params[1], is_verified: params[2], updated_at: new Date() });
      return result([], user ? 1 : 0);
    }
    if (s.startsWith("UPDATE v2_users SET updated_at")) {
      if (user) user.updated_at = new Date(p[1]);
      return result([], user ? 1 : 0);
    }
    if (s.startsWith("INSERT INTO v2_passes")) {
      const pass = this.passes.get(p[1]) ?? { id: p[0], handle: null, short_code: p[2], is_public: false };
      this.passes.set(p[1], pass);
      return result([pass]);
    }
    if (s.startsWith("SELECT 1 FROM v2_passes WHERE handle")) return result([]);
    throw new Error(`memory db: unhandled SQL: ${s.slice(0, 110)}`);
  }
}

const db = (testUrl ? new Pool({ connectionString: testUrl }) : new MemoryDb()) as Pool;
(globalThis as unknown as { spiralPool?: Pool }).spiralPool = db;

const real = {
  session: await import("../lib/session"),
  identity: await import("../lib/auth-identity"),
  verification: await import("../lib/verification"),
  walletVerify: await import("../lib/wallet-verify"),
  shadow: await import("../lib/trust-shadow"),
};
let evidence: { revalidatedAfterStale?: boolean }[] = [];
let scoreReads = 0;
mock.module("@/lib/session", () => ({ ...real.session, getSession: async () => null, createIdentitySession: async () => undefined }));
mock.module("@/lib/auth-identity", () => ({
  ...real.identity,
  findIdentityByLinkedAccount: async () => null,
  createIdentity: async () => ({ id: "identity-test" }),
  linkAccount: async () => ({}),
}));
mock.module("@/lib/verification", () => ({
  ...real.verification,
  recordWalletVerification: async (_id: string, input: { revalidatedAfterStale?: boolean }) => {
    evidence.push(input);
    return "row";
  },
  getVerificationState: async () => null,
}));
mock.module("@/lib/wallet-verify", () => ({
  ...real.walletVerify,
  scoreWithAge: async () => {
    scoreReads++;
    return {
      live: { score: 0.8, isVerified: true, txCount: 90, breakdown: [], activeNetworks: 4, breadthPoints: 12, balancePoints: 6, checkedNetworks: 6, totalNetworks: 6, complete: true },
      agePromise: Promise.resolve(200),
      waitForAge: async () => 200,
    };
  },
}));
mock.module("@/lib/trust-shadow", () => ({
  ...real.shadow,
  recordTrustShadow: async () => ({ version: "v2", reputation: {}, trust: {}, sybilResistance: {}, labels: [] }),
}));

const { POST: noncePost } = await import("../app/api/auth/nonce/route");
const { POST: verifyPost } = await import("../app/api/auth/verify/route");

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, extra = "") {
  if (condition) passed++;
  else {
    failed++;
    process.exitCode = 1;
  }
  console.log(`${condition ? "ok" : "FAIL"} - ${name}${extra ? ` (${extra})` : ""}`);
}

type Handler = (request: Request) => Promise<Response>;
interface Reply { status: number; code?: string; data: Record<string, unknown> }
async function call(handler: Handler, path: string, ip: string, body: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  const response = await handler(
    new Request(`https://www.spiralid.com${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://www.spiralid.com", "x-vercel-id": "test", "x-real-ip": ip, ...headers },
      body: JSON.stringify(body),
    }),
  );
  const json = (await response.json()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: response.status, code: json.error?.code, data: json.data ?? {} };
}
const requestNonce = (ip: string, address: string) => call(noncePost, "/api/auth/nonce", ip, { address });
const verify = (ip: string, body: Record<string, unknown>) => call(verifyPost, "/api/auth/verify", ip, body);

let ipCounter = Math.floor(Math.random() * 60_000);
/** A fresh documentation-range address, so checks never share a limit. */
const newIp = () => {
  ipCounter++;
  return `2001:db8::${(ipCounter >> 8).toString(16)}:${(ipCounter & 255).toString(16)}:${Math.floor(Math.random() * 65_535).toString(16)}`;
};
const newWallet = () => {
  const account = privateKeyToAccount(generatePrivateKey());
  return { account, address: account.address.toLowerCase() };
};
type Wallet = ReturnType<typeof newWallet>;
/** Requests a nonce and signs it, as the sign-in page does. */
async function signedRequest(wallet: Wallet, ip: string) {
  const issued = await requestNonce(ip, wallet.address);
  const signature = await wallet.account.signMessage({ message: String(issued.data.message) });
  return { address: wallet.address, signature, nonce: String(issued.data.nonce) };
}

/** Repeats a call until it is limited. Limit windows start on the clock,
 *  so a run may cross into a new one: `limit` allows for two windows. */
async function untilLimited(limit: number, attempt: () => Promise<Reply>): Promise<Reply> {
  let last = await attempt();
  for (let i = 0; i < limit * 2 && last.status !== 429; i++) last = await attempt();
  return last;
}

// --- The owner signs in whatever other callers request ----------------------
for (const named of [true, false]) {
  const wallet = newWallet();
  const ownerIp = newIp();
  const { nonce, ...unnamed } = await signedRequest(wallet, ownerIp);
  for (let i = 0; i < 4; i++) {
    const otherIp = newIp();
    for (let j = 0; j < 10; j++) await requestNonce(otherIp, wallet.address);
  }
  const result = await verify(ownerIp, named ? { ...unnamed, nonce } : unnamed);
  check(`owner signs in after 40 requests by others (nonce ${named ? "sent" : "not sent"})`, result.status === 200, `${result.status} ${result.code ?? ""}`);
}
{
  const wallet = newWallet();
  const otherIp = newIp();
  const last = await untilLimited(10, () => requestNonce(otherIp, wallet.address));
  check("one caller is still limited per wallet", last.status === 429, `${last.status}`);
  const badSignature = `0x${"1".repeat(128)}1b`;
  const bad = await untilLimited(10, () => verify(otherIp, { address: wallet.address, signature: badSignature }));
  check("one caller is still limited on verify", bad.status === 429, `${bad.status}`);
  const ownerIp = newIp();
  const result = await verify(ownerIp, await signedRequest(wallet, ownerIp));
  check("the owner's allowance is not used up by that caller", result.status === 200, `${result.status} ${result.code ?? ""}`);
}
{
  const wallet = newWallet();
  const signed = await signedRequest(wallet, newIp());
  const result = await verify(newIp(), signed);
  check("the owner may change network between nonce and verify", result.status === 200, `${result.status} ${result.code ?? ""}`);
}

// --- Single use, short-lived, bound to its address and message ---------------
{
  const wallet = newWallet();
  const ip = newIp();
  const signed = await signedRequest(wallet, ip);
  check("first use succeeds", (await verify(ip, signed)).status === 200);
  const { nonce: _nonce, ...unnamed } = signed;
  void _nonce;
  const replays = [await verify(ip, signed), await verify(ip, unnamed), await verify(newIp(), signed)];
  check("replay refused", replays.every((r) => r.status === 400), replays.map((r) => r.code).join(","));
  await requestNonce(ip, wallet.address);
  const afterNew = await verify(ip, unnamed);
  check("replay refused after a new nonce is issued", afterNew.status === 401, `${afterNew.status} ${afterNew.code ?? ""}`);
}
{
  const wallet = newWallet();
  const ip = newIp();
  const signed = await signedRequest(wallet, ip);
  await db.query("UPDATE v2_sign_in_nonces SET created_at = now() - interval '11 minutes' WHERE address = $1", [wallet.address]);
  const result = await verify(ip, signed);
  check("expired nonce refused", result.status === 400 && result.code === "NONCE_EXPIRED", `${result.status} ${result.code ?? ""}`);
}
{
  const wallet = newWallet();
  const ip = newIp();
  const signed = await signedRequest(wallet, ip);
  const reads = scoreReads;
  const results = await Promise.all(Array.from({ length: 6 }, () => verify(ip, signed)));
  check(
    "concurrent uses of one nonce give one success",
    results.filter((r) => r.status === 200).length === 1 && results.filter((r) => r.status === 400).length === 5 && scoreReads === reads + 1,
    results.map((r) => r.code ?? r.status).join(","),
  );
}
{
  const wallet = newWallet();
  const other = newWallet();
  const ip = newIp();
  const first = await signedRequest(wallet, ip);
  const second = await signedRequest(wallet, ip);
  const mixed = await verify(ip, { ...first, nonce: second.nonce });
  check("a signature over another nonce is refused", mixed.status === 401, `${mixed.status}`);
  const foreign = await signedRequest(other, ip);
  const crossed = await verify(ip, { ...foreign, address: wallet.address });
  check("a nonce issued for another address is refused", crossed.status === 400, `${crossed.status} ${crossed.code ?? ""}`);
  check("both nonces of the owner stay usable", (await verify(ip, first)).status === 200 && (await verify(ip, second)).status === 200);
}
{
  const wallet = newWallet();
  const last = await untilLimited(10, async () => {
    const ip = newIp();
    return verify(ip, await signedRequest(wallet, ip));
  });
  check("score reads stay limited per wallet across networks", last.status === 429, `${last.status}`);
}
{
  const wallet = newWallet();
  const last = await untilLimited(20, () => call(noncePost, "/api/auth/nonce", newIp(), { address: wallet.address }, { "x-vercel-id": "" }));
  check("an address header from outside the platform does not give a new allowance", last.status === 429, `${last.status}`);
}

// --- A nonce request writes nothing about the wallet --------------------------
{
  const wallet = newWallet();
  await requestNonce(newIp(), wallet.address);
  const { rows } = await db.query("SELECT score, is_verified, created_at, updated_at FROM v2_users WHERE address = $1", [wallet.address]);
  check("a nonce request creates no user row", rows.length === 0);
}
{
  const wallet = newWallet();
  const ip = newIp();
  await verify(ip, await signedRequest(wallet, ip));
  const scoredAt = new Date(Date.now() - 100 * 24 * 60 * MINUTE);
  await db.query("UPDATE v2_users SET updated_at = $2 WHERE address = $1", [wallet.address, scoredAt.toISOString()]);
  evidence = [];
  const signed = await signedRequest(wallet, ip);
  const { rows } = await db.query<{ updated_at: Date }>("SELECT score, is_verified, created_at, updated_at FROM v2_users WHERE address = $1", [wallet.address]);
  check("a nonce request leaves the score date as it was", new Date(rows[0].updated_at).getTime() === scoredAt.getTime());
  await verify(ip, signed);
  check("sign-in sees the score date from before it", evidence[0]?.revalidatedAfterStale === true);
  await verify(ip, await signedRequest(wallet, ip));
  check("a sign-in with a recent score does not", evidence[1]?.revalidatedAfterStale === false);
}

// --- The response is the documented one ---------------------------------------
{
  const wallet = newWallet();
  const ip = newIp();
  const result = await verify(ip, { ...(await signedRequest(wallet, ip)), experimentalTrustV2: true });
  check(
    "the sign-in response holds only the documented fields",
    result.status === 200 && Object.keys(result.data).sort().join() === "address,isVerified,pass,score",
    Object.keys(result.data).join(),
  );
}

// --- Deploys and storage -------------------------------------------------------
{
  const { encryptField } = await import("../lib/crypto");
  const { signInMessage, signInMessageTimes } = await import("../lib/auth-message");
  const wallet = newWallet();
  const ip = newIp();
  const nonce = "ab".repeat(16);
  const issuedAt = new Date(Date.now() - MINUTE);
  await db.query("INSERT INTO v2_users (address, nonce, nonce_created_at) VALUES ($1, $2, $3)", [wallet.address, encryptField(nonce), issuedAt.toISOString()]);
  const signature = await wallet.account.signMessage({ message: signInMessage(wallet.address, nonce, signInMessageTimes(issuedAt)) });
  for (let i = 0; i < 3; i++) await requestNonce(newIp(), wallet.address);
  const results = await Promise.all([verify(ip, { address: wallet.address, signature }), verify(ip, { address: wallet.address, signature })]);
  check("a sign-in started on the previous version finishes, once", results.filter((r) => r.status === 200).length === 1, results.map((r) => r.code ?? r.status).join(","));
}
{
  const { LIVE_NONCES_PER_REQUESTER, issueSignInNonce } = await import("../lib/sign-in-nonce");
  const wallet = newWallet();
  const ownerIp = newIp();
  const signed = await signedRequest(wallet, ownerIp);
  const otherIp = newIp();
  for (let i = 0; i < LIVE_NONCES_PER_REQUESTER + 5; i++) await issueSignInNonce(db, wallet.address, otherIp);
  const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM v2_sign_in_nonces WHERE address = $1", [wallet.address]);
  check("a caller over the cap drops only its own nonces", rows[0].n === LIVE_NONCES_PER_REQUESTER + 1, `${rows[0].n} stored`);
  check("the owner's nonce is still there", (await verify(ownerIp, signed)).status === 200);
}

console.log(`\n${passed} passed, ${failed} failed (${testUrl ? "Postgres" : "in-memory store"})`);
process.exit(failed ? 1 : 0);
