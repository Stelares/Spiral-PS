#!/usr/bin/env bun
/**
 * ZK registration and verification through the real route handlers,
 * with real Groth16 proofs.
 *
 * - A commitment is accepted only for the audience it was made for.
 * - The proof's threshold is checked against the pass's own score, and
 *   the seal must still stand.
 * - One verified proof per person and audience, whatever the secret.
 * - Registrations made before audiences were fixed work until expiry.
 *
 * In CI the tables are a small in-memory stand-in for the statements in
 * lib/zk-registry.ts. The same checks run against a real local Postgres
 * with --db, which refuses any database that is not on this machine:
 *   bun scripts/test-zk-registry.ts
 *   DATABASE_URL=postgres://...@localhost/... bun scripts/test-zk-registry.ts --db
 */
import { mock } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { groth16 } from "snarkjs";
import * as realAuthIdentity from "../lib/auth-identity";
import { hashSubject } from "../lib/auth-identity";
import * as realPass from "../lib/pass";
import * as realSession from "../lib/session";
import * as realVerification from "../lib/verification";

const useDb = process.argv.includes("--db");
if (useDb) {
  const url = process.env.DATABASE_URL ?? "";
  if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
    console.error("Set DATABASE_URL to a Postgres on localhost.");
    process.exit(2);
  }
}
process.env.SESSION_SECRET ??= "test-only-session-secret-not-production";
process.env.SPIRALID_ENCRYPTION_KEY = "test-only-current-key";
// Each request below comes from its own address, so the per-IP limits stay out of the way.
process.env.VERCEL = "1";

interface Person {
  address: string;
  passId: string;
  identityId: string | null;
  score: number;
  sealed: boolean;
}
const people: Person[] = [];
let signedIn: Person | null = null;

mock.module("../lib/session", () => ({
  ...realSession,
  getSession: async () =>
    signedIn && {
      address: signedIn.address,
      createdAt: Date.now(),
      methods: ["wallet"],
      needsRotation: false,
      ...(signedIn.identityId ? { identityId: signedIn.identityId } : {}),
    },
}));

interface Row {
  commitment: string;
  pass_hash: string;
  expires_at: Date;
  audience: string | null;
  pass_sealed: string | null;
}
interface Spent {
  nullifier_hash: string;
  audience: string;
  pass_key: string | null;
  identity_key: string | null;
}
const commitments: Row[] = [];
const spent: Spent[] = [];

if (!useDb) {
  const byAddress = (address: string) => people.find((p) => p.address === address);
  const stateOf = (p: Person | undefined) => ({
    ...realVerification.emptyVerificationState(),
    verifiedHuman: p?.sealed ?? false,
  });
  mock.module("../lib/pass", () => ({
    ...realPass,
    getPassForAddress: async (address: string) => {
      const p = byAddress(address);
      return p ? { id: p.passId, score: p.score } : null;
    },
  }));
  mock.module("../lib/verification", () => ({
    ...realVerification,
    identityIdForWalletAddress: async (address: string) => byAddress(address)?.identityId ?? null,
    getVerificationState: async (id: string) => stateOf(people.find((p) => p.identityId === id)),
    getVerificationStateForWalletAddress: async (address: string) => stateOf(byAddress(address)),
  }));
  mock.module("../lib/auth-identity", () => ({
    ...realAuthIdentity,
    findIdentityByLinkedAccount: async (_provider: string, hash: string) => {
      const id = people.find((p) => hashSubject(p.address) === hash)?.identityId;
      return id ? { id, createdAt: "", updatedAt: "" } : null;
    },
  }));
  const reply = (rows: unknown[], rowCount = rows.length) => ({ rows, rowCount });
  const query = async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, " ").trim();
    const p = params as string[];
    if (s.startsWith("CREATE TABLE")) return reply([]);
    if (s.startsWith("SELECT p.address, u.score FROM v2_passes")) {
      return reply(people.filter((x) => x.passId === p[0]).map((x) => ({ address: x.address, score: x.score })));
    }
    if (s.startsWith("SELECT id FROM v2_passes WHERE encode(sha256(")) {
      return reply(people.filter((x) => passHash(x.passId) === p[0]).map((x) => ({ id: x.passId })));
    }
    if (s.startsWith("DELETE FROM v2_zk_commitments WHERE expires_at")) return reply([]);
    if (s.startsWith("SELECT id FROM v2_passes WHERE short_code IS NULL")) return reply([]);
    if (s.startsWith("SELECT audience, pass_sealed, pass_hash FROM v2_zk_commitments")) {
      return reply(commitments.filter((c) => c.commitment === p[0]));
    }
    if (s.startsWith("INSERT INTO v2_zk_commitments")) {
      const [commitment, pass_hash, expires_at, audience, pass_sealed] = params as [string, string, Date, string, string];
      const mine = commitments.find((c) => c.pass_hash === pass_hash);
      if (commitments.some((c) => c.commitment === commitment && c !== mine)) {
        throw Object.assign(new Error("duplicate key"), { code: "23505" });
      }
      const next = { commitment, pass_hash, expires_at, audience, pass_sealed };
      if (mine) Object.assign(mine, next);
      else commitments.push(next);
      return reply([], 1);
    }
    const known = (passKeys: string[], identityKeys: string[]) =>
      spent.some((n) => passKeys.includes(n.pass_key ?? "") || identityKeys.includes(n.identity_key ?? ""));
    if (s.startsWith("SELECT 1 FROM v2_zk_nullifiers WHERE pass_key")) {
      const [passKeys, identityKeys] = params as [string[], string[]];
      return reply(known(passKeys, identityKeys) ? [{}] : []);
    }
    if (s.startsWith("INSERT INTO v2_zk_nullifiers")) {
      const [nullifier_hash, audience, pass_key, identity_key, passKeys, identityKeys] = params as [
        string, string, string, string | null, string[], string[],
      ];
      const clash = spent.some((n) => n.nullifier_hash === nullifier_hash) || known(passKeys, identityKeys);
      if (!clash) spent.push({ nullifier_hash, audience, pass_key, identity_key });
      return reply([], clash ? 0 : 1);
    }
    if (s.includes("v2_rate_limits")) throw new Error("no shared limiter in this test");
    throw new Error(`unhandled SQL: ${s.slice(0, 90)}`);
  };
  process.env.DATABASE_URL = "postgres://test:test@localhost:5432/test";
  (globalThis as unknown as { spiralPool?: unknown }).spiralPool = { query };
}

const { audienceToField, computeCommitment, passHash, randomZkSecret } = await import("../lib/zk");
const { zkScopeKeys } = await import("../lib/zk-registry");
const { ensureSchema, getDb } = await import("../lib/db");
const register = (await import("../app/api/zk/commitment/route")).POST;
const lookup = (await import("../app/api/zk/commitment/[commitment]/route")).GET;
const verify = (await import("../app/api/zk/verify/route")).POST;

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) passed++;
  else failed++;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}`, cond ? "" : (detail ?? ""));
}

const db = getDb();
if (!db) throw new Error("no database");
if (useDb) {
  await ensureSchema(db);
  await realAuthIdentity.ensureIdentitySchema();
}

async function person(score: number, sameIdentityAs?: Person): Promise<Person> {
  const p: Person = {
    address: `0x${randomBytes(20).toString("hex")}`,
    passId: `test-${randomUUID()}`,
    identityId: sameIdentityAs?.identityId ?? `test-${randomUUID()}`,
    score,
    sealed: true,
  };
  people.push(p);
  if (useDb && db) {
    await db.query("INSERT INTO v2_users (address, score, is_verified) VALUES ($1, $2, true)", [p.address, score]);
    await db.query("INSERT INTO v2_passes (id, address) VALUES ($1, $2)", [p.passId, p.address]);
    if (!sameIdentityAs) await db.query("INSERT INTO v2_identities (id) VALUES ($1)", [p.identityId]);
    await realAuthIdentity.linkAccount(p.identityId as string, "wallet", hashSubject(p.address), null, { secret: p.address });
    if (!sameIdentityAs) {
      await realVerification.recordVerification(p.identityId as string, { method: "wallet", evidence: { ageDays: 400 } });
      await realVerification.recordVerification(p.identityId as string, {
        method: "antibot",
        expiresAt: new Date(Date.now() + 86_400_000),
      });
    }
  }
  return p;
}

let ip = 0;
const headers = () => ({
  "content-type": "application/json",
  origin: "http://localhost:3000",
  "x-real-ip": `10.0.${ip >> 8}.${ip++ & 255}`,
});
interface Reply {
  status: number;
  code?: string;
  data?: Record<string, unknown>;
}
async function read(res: Response): Promise<Reply> {
  const body = (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: res.status, code: body.error?.code, data: body.data };
}
async function registerAs(p: Person, body: Record<string, unknown>): Promise<Reply> {
  signedIn = p;
  // `band` is what earlier clients sent; it must not be believed.
  const payload = JSON.stringify({ band: Math.min(2, Math.max(1, p.score >= 0.75 ? 2 : 1)), ...body });
  return read(await register(new Request("http://localhost:3000/api/zk/commitment", { method: "POST", headers: headers(), body: payload })));
}
async function verifyProof(proof: { proof: unknown; publicSignals: unknown }, scope: Record<string, string>): Promise<Reply> {
  return read(
    await verify(
      new Request("http://localhost:3000/api/zk/verify", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ proof: proof.proof, publicSignals: proof.publicSignals, ...scope }),
      }),
    ),
  );
}
async function lookupFor(commitment: string, query = ""): Promise<Reply> {
  return read(
    await lookup(new Request(`http://localhost:3000/api/zk/commitment/${commitment}${query}`, { headers: headers() }), {
      params: Promise.resolve({ commitment }),
    }),
  );
}
const zkDir = join(process.cwd(), "public", "zk");
const prove = (secret: string, band: number, thresholdBand: number, audience: string) =>
  groth16.fullProve(
    { secret, band, thresholdBand, audience: audienceToField(audience) },
    join(zkDir, "spiral-human.wasm"),
    join(zkDir, "spiral-human.zkey"),
  );
const tag = randomBytes(4).toString("hex");
const A = `community-a-${tag}`;
const B = `community-b-${tag}`;

// --- Audience binding ----------------------------------------------
const ana = await person(0.6);
const s1 = randomZkSecret();
const c1 = await computeCommitment(s1, 1);
check("registration without an audience is refused", (await registerAs(ana, { commitment: c1 })).status === 400);
check("registration for an audience works", (await registerAs(ana, { commitment: c1, audience: A })).status === 201);
const elsewhere = await verifyProof(await prove(s1, 1, 1, B), { audience: B });
check("a commitment is refused for another audience", elsewhere.code === "COMMITMENT_NOT_REGISTERED", elsewhere);
check("lookup confirms the right audience", (await lookupFor(c1, `?audience=${A}`)).data?.registered === true);
check("lookup denies another audience", (await lookupFor(c1, `?audience=${B}`)).data?.registered === false);
const bare = await lookupFor(c1);
check("lookup without an audience does not confirm", bare.data?.registered === false && bare.data?.audienceRequired === true, bare);
const sB = randomZkSecret();
const cB = await computeCommitment(sB, 1);
check("a second audience gets its own commitment", (await registerAs(ana, { commitment: cB, audience: B })).status === 201);
check("the first one stays registered", (await lookupFor(c1, `?audience=${A}`)).data?.registered === true);
const stored = await db.query<Row>("SELECT audience, pass_sealed, pass_hash FROM v2_zk_commitments WHERE commitment = $1 AND expires_at > now()", [c1]);
const storedB = await db.query<Row>("SELECT audience, pass_sealed, pass_hash FROM v2_zk_commitments WHERE commitment = $1 AND expires_at > now()", [cB]);
check(
  "stored rows share nothing that ties the two audiences together",
  stored.rows[0].pass_hash !== storedB.rows[0].pass_hash &&
    stored.rows[0].pass_sealed !== storedB.rows[0].pass_sealed &&
    ![...stored.rows, ...storedB.rows].some((r) => r.pass_hash === passHash(ana.passId) || r.pass_sealed?.includes(ana.passId)),
);

// --- Single use ----------------------------------------------------
const first = await prove(s1, 1, 1, A);
const ok1 = await verifyProof(first, { audience: A });
check("a good proof verifies", ok1.status === 200 && ok1.data?.verifiedHuman === true, ok1);
check("the same proof is refused the second time", (await verifyProof(first, { audience: A })).code === "NULLIFIER_REUSED");
const s2 = randomZkSecret();
const again = await registerAs(ana, { commitment: await computeCommitment(s2, 1), audience: A });
check("a new secret cannot be registered for a used audience", again.code === "AUDIENCE_ALREADY_USED", again);
check("another audience still works", (await verifyProof(await prove(sB, 1, 1, B), { audience: B })).status === 200);

const ben = await person(0.6);
const [r1, r2] = [randomZkSecret(), randomZkSecret()];
await registerAs(ben, { commitment: await computeCommitment(r1, 1), appId: `app${tag}`, actionId: "vote" });
const early = await prove(r1, 1, 1, `app${tag}.vote`);
await registerAs(ben, { commitment: await computeCommitment(r2, 1), appId: `app${tag}`, actionId: "vote" });
const scope = { appId: `app${tag}`, actionId: "vote" };
check("registering again replaces the earlier commitment", (await verifyProof(early, scope)).code === "COMMITMENT_NOT_REGISTERED");
const late = await prove(r2, 1, 1, `app${tag}.vote`);
const race = await Promise.all([verifyProof(late, scope), verifyProof(late, scope), verifyProof(late, scope)]);
check("of simultaneous uses exactly one succeeds", race.filter((r) => r.status === 200).length === 1, race);
const benToo = await person(0.6, ben);
const other = await registerAs(benToo, { commitment: await computeCommitment(randomZkSecret(), 1), ...scope });
check("a second wallet on the same account is the same person", other.code === "AUDIENCE_ALREADY_USED", other);

process.env.SPIRALID_ENCRYPTION_KEY_PREVIOUS = process.env.SPIRALID_ENCRYPTION_KEY;
process.env.SPIRALID_ENCRYPTION_KEY = "test-only-next-key";
const rotated = await registerAs(ana, { commitment: await computeCommitment(randomZkSecret(), 1), audience: A });
check("a used audience stays used after a key rotation", rotated.code === "AUDIENCE_ALREADY_USED", rotated);
check("scope keys differ by label", zkScopeKeys("commitment", "x", "y")[0] !== zkScopeKeys("spent-pass", "x", "y")[0]);

// --- Threshold and seal --------------------------------------------
const cid = await person(0.6);
const s3 = randomZkSecret();
await registerAs(cid, { commitment: await computeCommitment(s3, 2), audience: A });
const high = await verifyProof(await prove(s3, 2, 2, A), { audience: A });
check("a threshold above the pass's score is refused", high.code === "THRESHOLD_NOT_MET", high);
const low = await verifyProof(await prove(s3, 2, 1, A), { audience: A });
check("the refusal spent nothing: a met threshold verifies", low.status === 200, low);
const dee = await person(0.9);
const s4 = randomZkSecret();
await registerAs(dee, { commitment: await computeCommitment(s4, 2), audience: A });
check("a high score meets the high threshold", (await verifyProof(await prove(s4, 2, 2, A), { audience: A })).status === 200);
const eli = await person(0.9);
const s5 = randomZkSecret();
await registerAs(eli, { commitment: await computeCommitment(s5, 2), audience: A });
eli.sealed = false;
if (useDb) await db.query("UPDATE v2_verifications SET status = 'revoked', revoked_at = now() WHERE identity_id = $1", [eli.identityId]);
const lost = await verifyProof(await prove(s5, 2, 1, A), { audience: A });
check("a proof stops verifying when the seal is lost", lost.code === "NOT_VERIFIED_HUMAN", lost);

// --- Registrations made before audiences were fixed ----------------
const old = await person(0.6);
const s6 = randomZkSecret();
const c6 = await computeCommitment(s6, 2);
if (useDb) {
  await db.query("INSERT INTO v2_zk_commitments (commitment, pass_hash, expires_at) VALUES ($1, $2, now() + interval '5 days')", [c6, passHash(old.passId)]);
} else {
  commitments.push({ commitment: c6, pass_hash: passHash(old.passId), expires_at: new Date(Date.now() + 1e6), audience: null, pass_sealed: null });
}
check("an earlier registration is held to the pass's score", (await verifyProof(await prove(s6, 2, 2, A), { audience: A })).code === "THRESHOLD_NOT_MET");
check("an earlier registration still verifies", (await verifyProof(await prove(s6, 2, 1, A), { audience: A })).status === 200);
const oldAgain = await registerAs(old, { commitment: await computeCommitment(randomZkSecret(), 1), audience: A });
check("and counts as that person's use", oldAgain.code === "AUDIENCE_ALREADY_USED", oldAgain);

if (useDb) {
  await db.query("DELETE FROM v2_zk_commitments WHERE audience LIKE $1 OR commitment = $2", [`%${tag}%`, c6]);
  await db.query("DELETE FROM v2_zk_nullifiers WHERE audience LIKE $1", [`%${tag}%`]);
  const ids = people.map((p) => p.identityId);
  for (const table of ["v2_verifications", "v2_linked_accounts"]) {
    await db.query(`DELETE FROM ${table} WHERE identity_id = ANY($1)`, [ids]);
  }
  await db.query("DELETE FROM v2_identities WHERE id = ANY($1)", [ids]);
  await db.query("DELETE FROM v2_passes WHERE id = ANY($1)", [people.map((p) => p.passId)]);
  await db.query("DELETE FROM v2_users WHERE address = ANY($1)", [people.map((p) => p.address)]);
}
console.log(`\nZK registry (${useDb ? "Postgres" : "in memory"}): ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
