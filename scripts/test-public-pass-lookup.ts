#!/usr/bin/env bun
/**
 * Public passes: which pass a link or an API value resolves to, what
 * the pages and the API show to a visitor, and how names and short
 * codes stay apart. Runs the real getPass, the real route handlers and
 * the real page component; the session, the score read and the
 * verification state are stubbed.
 *
 * By default the SQL runs against the small in-memory store below (no
 * server, no database: this is what CI runs). The same checks run on
 * Postgres with a localhost URL:
 *
 *   PASS_TEST_DATABASE_URL=postgres://…@localhost:5432/… \
 *     bun scripts/test-public-pass-lookup.ts
 *
 * Run: bun scripts/test-public-pass-lookup.ts
 */
import { mock } from "bun:test";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";

const testUrl = process.env.PASS_TEST_DATABASE_URL;
if (testUrl && !["localhost", "127.0.0.1"].includes(new URL(testUrl).hostname)) {
  throw new Error("PASS_TEST_DATABASE_URL must point at localhost");
}
process.env.DATABASE_URL = testUrl ?? "postgres://test:test@localhost:5432/test";
for (const name of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"]) {
  delete process.env[name];
}

interface PassRow { id: string; address: string; handle: string | null; short_code: string | null; is_public: boolean; created_at: Date }

/** The statements the code under test issues, over in-memory rows. */
class MemoryDb {
  passes: PassRow[] = [];

  on() { return this; }

  async query(sql: string, params: unknown[] = []) {
    const s = sql.replace(/\s+/g, " ").trim();
    const p = params as string[];
    const result = (rows: unknown[]) => ({ rows, rowCount: rows.length });
    const joined = (row: PassRow) => ({ ...row, pass_updated_at: row.created_at, score_updated_at: new Date(), score: 0.8, is_verified: true });
    if (/^(CREATE|ALTER)/.test(s) || s.startsWith("SELECT id FROM v2_passes WHERE short_code IS NULL") || s.startsWith("DELETE FROM v2_rate_limits")) return result([]);
    if (s.startsWith("INSERT INTO v2_rate_limits")) return result([{ count: 1 }]);
    if (s.startsWith("INSERT INTO v2_users")) return result([]);
    if (s.includes("FROM v2_social_passes WHERE id")) return result([]);
    if (s.includes("FROM v2_passes p JOIN v2_users u") && s.includes("WHERE p.address = $1")) {
      return result(this.passes.filter((row) => row.address === p[0]).map(joined));
    }
    if (s.includes("FROM v2_passes p JOIN v2_users u") && s.includes("p.short_code = $1")) {
      const rows = this.passes.filter((row) => row.id === p[0] || row.handle === p[1] || row.short_code === p[0]);
      if (s.includes("ORDER BY CASE")) {
        const rank = (row: PassRow) => (params[2] && row.handle === p[1] ? 0 : row.id === p[0] ? 1 : row.short_code === p[0] ? 2 : 3);
        rows.sort((a, b) => rank(a) - rank(b));
      }
      return result(rows.slice(0, 1).map(joined));
    }
    if (s.startsWith("INSERT INTO v2_passes (id, address, short_code)")) {
      const row = this.passes.find((r) => r.address === p[1]) ?? { id: p[0], address: p[1], handle: null, short_code: p[2], is_public: false, created_at: new Date() };
      if (!this.passes.includes(row)) this.passes.push(row);
      return result([row]);
    }
    if (s.startsWith("SELECT 1 FROM v2_passes WHERE handle = $1")) return result(this.passes.filter((r) => r.handle === p[0]).slice(0, 1));
    if (s.startsWith("SELECT 1 FROM v2_passes WHERE lower(short_code) = $1")) {
      return result(this.passes.filter((r) => r.short_code?.toLowerCase() === p[0] && r.address !== p[1]).slice(0, 1));
    }
    if (s.startsWith("SELECT 1 FROM v2_passes WHERE address = $1 AND handle")) return result(this.passes.filter((r) => r.address === p[0] && r.handle === p[1]));
    if (s.startsWith("UPDATE v2_passes SET is_public = COALESCE")) {
      const row = this.passes.find((r) => r.address === p[0]);
      if (!row) return result([]);
      if (params[1] !== null) row.is_public = Boolean(params[1]);
      if (params[2]) row.handle = p[3];
      return result([row]);
    }
    if (s.startsWith("UPDATE v2_passes SET handle = $2, short_code = $3, is_public = $4")) {
      const row = this.passes.find((r) => r.address === p[0]);
      if (row) Object.assign(row, { handle: params[1], short_code: params[2], is_public: params[3] });
      return result([]);
    }
    throw new Error(`memory db: unhandled SQL: ${s.slice(0, 110)}`);
  }
}

const db = (testUrl ? new Pool({ connectionString: testUrl }) : new MemoryDb()) as Pool;
(globalThis as unknown as { spiralPool?: Pool }).spiralPool = db;

const real = {
  session: await import("../lib/session"),
  score: await import("../lib/score"),
  verification: await import("../lib/verification"),
};
let sessionAddress: string | null = null;
mock.module("@/lib/session", () => ({
  ...real.session,
  getSession: async () => (sessionAddress ? { address: sessionAddress, createdAt: Date.now() } : null),
}));
const live = {
  score: 0.8,
  isVerified: true,
  txCount: 90,
  breakdown: [
    { id: "ethereum", label: "Ethereum", testnet: false, txCount: 60, hasBalance: true, points: 50, maxPoints: 55 },
    { id: "base", label: "Base", testnet: false, txCount: 30, hasBalance: true, points: 18, maxPoints: 22 },
  ],
  activeNetworks: 2,
  breadthPoints: 6,
  balancePoints: 4,
  checkedNetworks: 2,
  totalNetworks: 2,
  complete: true,
};
const scoreModule = { ...real.score, humanityScore: async () => live };
mock.module("@/lib/score", () => scoreModule);
mock.module("../lib/score", () => scoreModule);
const state = {
  accountVerified: true,
  walletLinked: true,
  humanCheckPassed: true,
  humanCheckExpiresAt: null,
  basicVerified: true,
  communityVerified: false,
  verifiedHuman: false,
};
mock.module("@/lib/verification", () => ({ ...real.verification, getVerificationStateForWalletAddress: async () => state }));
class NotFound extends Error {}
mock.module("next/navigation", () => ({
  notFound: () => { throw new NotFound(); },
  redirect: (to: string) => { throw new Error(`redirect ${to}`); },
  usePathname: () => "/",
  useRouter: () => ({}),
}));
const { en } = await import("../lib/i18n/en");
mock.module("@/lib/i18n-server", () => ({ getLocale: async () => "en", getDictionary: async () => en }));

const { ensureSchema } = await import("../lib/db");
await ensureSchema(db);
const { ensurePassForAddress, getPass } = await import("../lib/pass");
const { isShortCodeOfAnotherPass, newShortCode } = await import("../lib/short-code");
const { POST: passPost } = await import("../app/api/pass/route");
const { GET: verifyGet } = await import("../app/api/verify/[id]/route");
const { default: PassPageView, passMetadata } = await import("../components/PassPageView");
const { default: nextConfig } = await import("../next.config");
const { renderToReadableStream } = await import("react-dom/server");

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

const newAddress = () => `0x${randomBytes(20).toString("hex")}`;
const newName = () => `n${randomBytes(4).toString("hex").slice(0, 7)}`;
async function seed(input: { handle?: string | null; code?: string; isPublic?: boolean }) {
  const address = newAddress();
  await db.query("INSERT INTO v2_users (address) VALUES ($1)", [address]);
  const pass = await ensurePassForAddress(address);
  await db.query("UPDATE v2_passes SET handle = $2, short_code = $3, is_public = $4 WHERE address = $1", [
    address, input.handle ?? null, input.code ?? pass?.shortCode, input.isPublic ?? true,
  ]);
  return { address, id: String(pass?.id), code: input.code ?? String(pass?.shortCode) };
}
async function savePass(address: string, body: unknown) {
  sessionAddress = address;
  const response = await passPost(
    new Request("https://www.spiralid.com/api/pass", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://www.spiralid.com" },
      body: JSON.stringify(body),
    }),
  );
  sessionAddress = null;
  return { status: response.status, body: (await response.json()) as { error?: { message: string; code: string } } };
}
async function api(id: string) {
  const response = await verifyGet(new Request(`https://api.spiralid.com/api/verify/${id}`), { params: Promise.resolve({ id }) });
  const headers = [...response.headers].filter(([name]) => !name.startsWith("ratelimit")).sort().map((h) => h.join(": ")).join("\n");
  return { status: response.status, headers, text: await response.text() };
}
async function page(idOrCode: string, viewer: string | null) {
  sessionAddress = viewer;
  try {
    const stream = await renderToReadableStream(await PassPageView({ idOrCode }));
    await stream.allReady;
    return await new Response(stream).text();
  } catch (error) {
    if (error instanceof NotFound) return "404";
    throw error;
  } finally {
    sessionAddress = null;
  }
}

// --- One value, two passes: the form decides ---------------------------------
for (const codeOwnerFirst of [true, false]) {
  const shared = newName();
  const seedCode = () => seed({ code: shared });
  const seedName = () => seed({ handle: shared });
  const first = await (codeOwnerFirst ? seedCode() : seedName());
  const second = await (codeOwnerFirst ? seedName() : seedCode());
  const [codeOwner, nameOwner] = codeOwnerFirst ? [first, second] : [second, first];
  const order = codeOwnerFirst ? "code first" : "name first";
  const owner = async (value: string) => (await getPass(value))?.ownerAddress;
  check(`a short code opens the pass it belongs to (${order})`, (await owner(shared)) === codeOwner.address);
  check(`@name opens the pass with that name (${order})`, (await owner(`@${shared}`)) === nameOwner.address && (await owner(`%40${shared}`)) === nameOwner.address);
  check(`@NAME ignores case (${order})`, (await owner(`@${shared.toUpperCase()}`)) === nameOwner.address);
  check(`the pass id always opens its pass (${order})`, (await owner(codeOwner.id)) === codeOwner.address && (await owner(nameOwner.id)) === nameOwner.address);
  check(
    `the API follows the same rule (${order})`,
    (await api(shared)).text.includes(codeOwner.id) && (await api(`@${shared}`)).text.includes(nameOwner.id),
  );
  await db.query("UPDATE v2_passes SET handle = $2, short_code = $3, is_public = $4 WHERE address = $1", [codeOwner.address, null, shared, false]);
  check(`a private pass keeps its code: 404 (${order})`, (await api(shared)).status === 404 && (await page(shared, null)) === "404");
}
{
  const name = newName();
  const pass = await seed({ handle: name });
  check("a name still works without the @", (await getPass(name))?.id === pass.id);
  check("a short code still works after an @", (await getPass(`@${pass.code}`))?.id === pass.id);
  check("the demo pass answers with and without the @", (await getPass("demo"))?.demo === true && (await getPass("@demo"))?.demo === true);
  check("an unknown value finds nothing", (await getPass("@nobody_here")) === null && (await getPass("")) === null);
  const rewrites = (await nextConfig.rewrites?.()) as { source: string; destination: string }[];
  check("the /@name link keeps its @ for the lookup", rewrites.some((r) => r.source === "/@:handle" && r.destination === "/pass/@:handle"));
}

// --- Names and short codes stay apart ------------------------------------------
{
  const code = `aB${randomBytes(3).toString("hex")}`;
  const other = await seed({ code });
  const own = await seed({});
  const refused = await savePass(own.address, { handle: code.toLowerCase() });
  check("a name equal to another pass's code is refused, in any case", refused.status === 409 && refused.body.error?.code === "CONFLICT", `${refused.status}`);
  check("with the usual message", refused.body.error?.message === "That handle is already taken");
  const name = newName();
  check("a free name is accepted", (await savePass(own.address, { handle: name })).status === 200);
  check("the owner of the code may use it as a name", (await savePass(other.address, { handle: code.toLowerCase() })).status === 200);
  await db.query("UPDATE v2_passes SET handle = $2, short_code = $3, is_public = $4 WHERE address = $1", [other.address, null, name, true]);
  check("an owner who already has such a name keeps it", (await savePass(own.address, { handle: name, public: true })).status === 200);
  check("visibility changes without a name", (await savePass(own.address, { public: false })).status === 200);
  check("only code-shaped names are compared", !(await isShortCodeOfAnotherPass(db, "long_name_here", own.address)));
}
{
  let queries: string[] = [];
  const takenFor = (n: number) => ({
    query: async (_sql: string, params: string[]) => {
      queries.push(params[0]);
      return { rows: queries.length <= n ? [{}] : [] };
    },
  }) as unknown as Pool;
  const code = await newShortCode(takenFor(2));
  check("a new code equal to a name is replaced", queries.length === 3 && code.toLowerCase() === queries[2] && /^[0-9a-zA-Z]{8}$/.test(code));
  check("codes are compared in lowercase, like names", queries.every((q) => q === q.toLowerCase()));
  queries = [];
  check("it stops after a few attempts", await newShortCode(takenFor(99)).then(() => false, () => queries.length === 5));
}
{
  const original = db.query.bind(db);
  const tried: string[] = [];
  (db as { query: unknown }).query = async (sql: string, params: string[]) => {
    if (sql.startsWith("SELECT 1 FROM v2_passes WHERE handle")) {
      tried.push(params[0]);
      if (tried.length === 1) return { rows: [{}], rowCount: 1 };
    }
    return original(sql, params);
  };
  const address = newAddress();
  await db.query("INSERT INTO v2_users (address) VALUES ($1)", [address]);
  const pass = await ensurePassForAddress(address);
  (db as { query: unknown }).query = original;
  check("a new pass gets a code that is no one's name", tried.length === 2 && pass?.shortCode?.toLowerCase() === tried[1]);
}

// --- What a visitor sees ----------------------------------------------------------
{
  const name = newName();
  const pass = await seed({ handle: name });
  const full = pass.address.slice(2);
  for (const value of [`@${name}`, pass.code]) {
    const html = await page(value, null);
    check(`a visitor sees the masked wallet only (${value === pass.code ? "code" : "name"})`, html.includes(`${pass.address.slice(0, 6)}…${pass.address.slice(-4)}`) && !html.toLowerCase().includes(full));
    check("the score breakdown is still there", html.includes("score-breakdown-title") && html.includes("Ethereum"));
  }
  check("another signed-in person sees the same", !(await page(pass.code, newAddress())).toLowerCase().includes(full));
  check("the owner sees their explorer links", (await page(pass.code, pass.address)).toLowerCase().includes(full));
  check("page metadata has no full wallet", !JSON.stringify(await passMetadata(pass.code)).toLowerCase().includes(full));
  check("the API has no full wallet", !(await api(pass.code)).text.toLowerCase().includes(full));
  await savePass(pass.address, { public: false });
  check("a private pass is 404 for a visitor and visible to its owner", (await page(pass.code, null)) === "404" && (await page(pass.code, pass.address)).toLowerCase().includes(full));
}

// --- Wallet lookups ------------------------------------------------------------------
{
  const isPrivate = await seed({ handle: newName(), isPublic: false });
  const isPublic = await seed({ isPublic: true });
  const none = newAddress();
  const [a, b, c] = [await api(isPrivate.address), await api(none), await api(isPublic.address)];
  check("private pass and no pass: same status and headers", a.status === 200 && a.status === b.status && a.headers === b.headers);
  check("private pass and no pass: same body but the address", a.text.replace(isPrivate.address, "") === b.text.replace(none, ""));
  check("neither has the verification block", !a.text.includes("verification") && !b.text.includes("verification"));
  check("a public pass keeps it", Object.keys((JSON.parse(c.text) as { data: object }).data).join() === "address,score,isVerified,verifiedHuman,verification");
  check("@0x… reaches the wallet lookup too", (await api(`@${isPrivate.address}`)).text === a.text);
  const missing = await api("nobody99");
  for (const value of [isPrivate.id, isPrivate.code]) {
    const hidden = await api(value);
    check("a private pass answers like an unknown one", hidden.status === 404 && hidden.status === missing.status && hidden.headers === missing.headers && hidden.text === missing.text);
  }
}

console.log(`\n${passed} passed, ${failed} failed (${testUrl ? "Postgres" : "in-memory store"})`);
process.exit(failed ? 1 : 0);
