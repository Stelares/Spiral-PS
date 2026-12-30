/**
 * Unlinking, passkey links and recovery codes, against a small
 * in-memory stand-in for the four tables involved. No database, no
 * server. The same rules run on a real Postgres in
 * scripts/test-auth-identity.ts when DATABASE_URL is set.
 *
 * Run: bun scripts/test-sign-in-methods.ts
 */
process.env.DATABASE_URL = "postgres://test:test@localhost:5432/unused";
process.env.SESSION_SECRET = "unit-test-secret";
process.env.SPIRALID_RECOVERY_CODE_PEPPER = "current-pepper";
process.env.SPIRALID_RECOVERY_CODE_PEPPER_PREVIOUS = "previous-pepper";

interface Link { id: string; identity_id: string; provider: string; provider_subject_hash: string; secret_encrypted: string | null; display: null; created_at: Date }
interface Credential { credential_id: string; identity_id: string; public_key_jwk: object; sign_count: number; transports: null; aaguid: null; created_at: Date; last_used_at: null }
interface Code { id: string; identity_id: string; code_hash: string; used_at: Date | null; created_at: Date }

let links: Link[] = [];
let credentials: Credential[] = [];
let codes: Code[] = [];

function run(sql: string, p: unknown[] = []): { rows: unknown[]; rowCount: number } {
  const s = sql.replace(/\s+/g, " ").trim();
  const result = (rows: unknown[]) => ({ rows, rowCount: rows.length });
  if (/^(CREATE|ALTER|BEGIN|COMMIT|ROLLBACK|UPDATE v2_identities)/.test(s)) return result([]);
  if (s.startsWith("SELECT id FROM v2_identities")) return result([{ id: p[0] }]);
  if (s.startsWith("SELECT id FROM v2_passes")) return result([]);
  if (s.startsWith("SELECT provider_subject_hash FROM v2_linked_accounts")) {
    return result(links.filter((l) => l.identity_id === p[0] && l.provider === "passkey"));
  }
  if (s.includes("FROM v2_linked_accounts WHERE identity_id = $1") && s.startsWith("SELECT")) {
    return result(links.filter((l) => l.identity_id === p[0]));
  }
  if (s.startsWith("DELETE FROM v2_linked_accounts WHERE id = ANY")) {
    links = links.filter((l) => !(p[0] as string[]).includes(l.id));
    return result([]);
  }
  if (s.startsWith("SELECT") && s.includes("FROM v2_passkeys WHERE identity_id = $1")) {
    return result(credentials.filter((c) => c.identity_id === p[0]));
  }
  if (s.startsWith("DELETE FROM v2_passkeys WHERE identity_id = ANY")) {
    credentials = credentials.filter((c) => !(p[0] as string[]).includes(c.identity_id));
    return result([]);
  }
  if (s.startsWith("SELECT id, identity_id FROM v2_recovery_codes")) {
    return result(codes.filter((c) => (p[0] as string[]).includes(c.code_hash) && !c.used_at && c.created_at > (p[1] as Date)).slice(0, 2));
  }
  if (s.startsWith("UPDATE v2_recovery_codes SET used_at")) {
    const row = codes.find((c) => c.id === p[0] && !c.used_at);
    if (row) row.used_at = new Date();
    return result(row ? [row] : []);
  }
  throw new Error(`unexpected query: ${s}`);
}
const pool = {
  query: async (sql: string, p?: unknown[]) => run(sql, p),
  connect: async () => ({ query: async (sql: string, p?: unknown[]) => run(sql, p), release: () => undefined }),
  on: () => pool,
};
(globalThis as unknown as { spiralPool: unknown }).spiralPool = pool;

const { consumeRecoveryCode, hashRecoveryCode, hashRecoveryCodeLegacy, hashSubject, isRecoveryCodeFormat, newRecoveryCode, unlinkProvider, RECOVERY_CODE_TTL_MS } =
  await import("../lib/auth-identity");
const { encryptField } = await import("../lib/crypto");
const { defaultStores } = await import("../lib/passkey");

const ID = "identity_test";
const WALLET = "0x1234567890abcdef1234567890abcdef12345678";
let n = 0;
function link(provider: string, subject: string, secret: string | null = null) {
  links.push({ id: `link-${++n}`, identity_id: ID, provider, provider_subject_hash: hashSubject(subject), secret_encrypted: secret, display: null, created_at: new Date() });
}
function credential(id: string, owner = ID) {
  credentials.push({ credential_id: id, identity_id: owner, public_key_jwk: {}, sign_count: 0, transports: null, aaguid: null, created_at: new Date(), last_used_at: null });
}
function storeCode(hash: string, age = 0) {
  codes.push({ id: `code-${++n}`, identity_id: ID, code_hash: hash, used_at: null, created_at: new Date(Date.now() - age) });
}

let passed = 0;
let failed = 0;
async function check(name: string, fn: () => Promise<void>) {
  links = [];
  credentials = [];
  codes = [];
  try {
    await fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL - ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
async function refusesLast(fn: () => Promise<unknown>) {
  const code = await fn().then(() => "no error", (error: { code?: string }) => error.code);
  assert(code === "LAST_LOGIN_METHOD", `expected LAST_LOGIN_METHOD, got ${code}`);
}

await check("unlinking passkeys removes the credentials, not only the links", async () => {
  link("google", "g");
  link("wallet", WALLET, encryptField(WALLET));
  link("passkey", "one");
  link("passkey", "two");
  credential("one");
  credential("two");
  credential("left-by-an-earlier-unlink");
  credential("from-before-the-identity", WALLET);
  credential("someone-else", "identity_other");
  assert(await unlinkProvider(ID, "passkey"), "unlink reported nothing removed");
  assert(links.map((l) => l.provider).join() === "google,wallet", "wrong links left");
  assert(credentials.map((c) => c.credential_id).join() === "someone-else", `left: ${credentials.map((c) => c.credential_id).join()}`);
});

await check("unlinking another method keeps the passkeys", async () => {
  link("google", "g");
  link("passkey", "one");
  credential("one");
  assert(await unlinkProvider(ID, "google"), "unlink reported nothing removed");
  assert(credentials.length === 1 && links.length === 1, "the passkey must stay");
});

await check("two passkeys and nothing else cannot be unlinked", async () => {
  link("passkey", "one");
  link("passkey", "two");
  credential("one");
  credential("two");
  await refusesLast(() => unlinkProvider(ID, "passkey"));
  assert(links.length === 2 && credentials.length === 2, "nothing may be removed");
});

await check("a passkey link without its credential does not count as a way back in", async () => {
  link("google", "g");
  link("passkey", "gone");
  await refusesLast(() => unlinkProvider(ID, "google"));
});

await check("unlinking a method that is not linked changes nothing", async () => {
  link("google", "g");
  assert((await unlinkProvider(ID, "passkey")) === false, "expected false");
});

await check("only passkeys that are still linked count", async () => {
  const { passkeys } = defaultStores();
  link("passkey", "linked");
  credential("linked");
  credential("stale");
  credential("wallet-key", WALLET);
  assert(await passkeys.isLinked({ credentialId: "linked", identityId: ID }), "linked passkey refused");
  assert(!(await passkeys.isLinked({ credentialId: "stale", identityId: ID })), "stale passkey accepted");
  assert(await passkeys.isLinked({ credentialId: "wallet-key", identityId: WALLET }), "wallet-keyed passkey refused");
  assert((await passkeys.list(ID)).map((c) => c.credentialId).join() === "linked", "stale passkey listed");
  assert((await passkeys.count(ID)) === 1, "stale passkey counted");
});

await check("a recovery code finds its identity, once, in any formatting", async () => {
  const code = newRecoveryCode();
  storeCode(hashRecoveryCode(code));
  assert((await consumeRecoveryCode(` ${code.toUpperCase().replaceAll("-", " ")} `)) === ID, "code not accepted");
  assert((await consumeRecoveryCode(code)) === null, "code accepted twice");
});

await check("older recovery codes still work", async () => {
  const [plain, short, rotated] = [newRecoveryCode(), "a3f9-41bc-88d2-0e71", newRecoveryCode()];
  storeCode(hashRecoveryCodeLegacy(plain));
  storeCode(hashRecoveryCodeLegacy(short));
  process.env.SPIRALID_RECOVERY_CODE_PEPPER = "previous-pepper";
  storeCode(hashRecoveryCode(rotated));
  process.env.SPIRALID_RECOVERY_CODE_PEPPER = "current-pepper";
  assert((await consumeRecoveryCode(plain)) === ID, "plain-hash code refused");
  assert((await consumeRecoveryCode(short)) === ID, "16-character code refused");
  assert((await consumeRecoveryCode(rotated)) === ID, "code from before a pepper rotation refused");
});

await check("unknown, malformed and expired recovery codes are refused", async () => {
  const expired = newRecoveryCode();
  storeCode(hashRecoveryCode(expired), RECOVERY_CODE_TTL_MS + 1000);
  assert((await consumeRecoveryCode(expired)) === null, "expired code accepted");
  assert((await consumeRecoveryCode(newRecoveryCode())) === null, "unknown code accepted");
  assert((await consumeRecoveryCode("hello")) === null, "malformed code accepted");
  assert(isRecoveryCodeFormat(newRecoveryCode()) && !isRecoveryCodeFormat("a3f9-41bc"), "format check");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);

export {};
