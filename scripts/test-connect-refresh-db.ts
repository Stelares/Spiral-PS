#!/usr/bin/env bun
/**
 * Spiral Connect refresh against a real local Postgres: the owner is
 * stored encrypted, and a refresh reads the pass, the seal and the
 * human check from the tables. Not in CI (needs a database). Refuses
 * any database that is not on this machine.
 * Run: DATABASE_URL=postgres://...@localhost/... bun scripts/test-connect-refresh-db.ts
 */
import { randomBytes, randomUUID } from "node:crypto";
import { decodeJwt } from "jose";

const url = process.env.DATABASE_URL ?? "";
if (!url || !["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
  console.error("Set DATABASE_URL to a Postgres on localhost.");
  process.exit(2);
}
process.env.SESSION_SECRET ??= "test-only-session-secret-not-production";
process.env.SPIRALID_CREDENTIAL_SIGNING_KEY ??= "test-only-credential-secret-not-production";

const { ensureSchema, getDb } = await import("../lib/db");
const { ensureIdentitySchema } = await import("../lib/auth-identity");
const { codeChallengeS256 } = await import("../lib/connect");
const connect = await import("../lib/connect-server");

let failed = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (!cond) failed++;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}`, cond ? "" : (detail ?? ""));
}

const db = getDb();
if (!db) throw new Error("no database");
await ensureSchema(db);
await ensureIdentitySchema();
await connect.ensureConnectSchema();

const address = `0x${randomBytes(20).toString("hex")}`;
const passId = `test-${randomUUID()}`;
const handle = `t${randomBytes(6).toString("hex")}`;
const clientId = connect.DEMO_CLIENT_ID;
const subject = connect.connectSubjectForPass(passId, clientId);
const redirectUri = connect.demoRedirectUris()[0];
try {
  await db.query("INSERT INTO v2_users (address, score, is_verified) VALUES ($1, 0.9, true)", [address]);
  await db.query("INSERT INTO v2_passes (id, address, handle) VALUES ($1, $2, $3)", [passId, address, handle]);

  const verifier = randomBytes(32).toString("base64url");
  const { code } = await connect.issueCodeDB({
    clientId,
    subject,
    redirectUri,
    scopes: ["openid", "score_band", "profile-minimal"],
    codeChallenge: codeChallengeS256(verifier),
    profile: { verifiedHuman: false, basicVerified: false, scoreBand: "75-100", handle, authTime: 5 },
    owner: { passId },
  });
  const grant = await connect.redeemCodeDB(code, { codeVerifier: verifier, redirectUri });
  const first = await connect.issueTokens(grant);

  const stored = await db.query<{ claims: unknown }>("SELECT claims FROM v2_refresh_tokens WHERE subject = $1", [subject]);
  check("the stored row does not name the pass in plaintext", !JSON.stringify(stored.rows).includes(passId));

  await db.query("UPDATE v2_users SET score = 0.55 WHERE address = $1", [address]);
  await db.query("UPDATE v2_passes SET handle = $2 WHERE id = $1", [passId, `${handle}x`]);
  const second = await connect.refreshTokens(first.refresh_token, clientId);
  const claims = decodeJwt(second.access_token);
  check("refresh carries the current score band", claims.score_band === "50-74", claims);
  check("refresh carries the current handle", claims.preferred_handle === `${handle}x`, claims);
  check("refresh keeps the original auth_time", decodeJwt(second.id_token).auth_time === 5);

  await db.query("DELETE FROM v2_passes WHERE id = $1", [passId]);
  const reason = await connect.refreshTokens(second.refresh_token, clientId).then(
    () => "accepted",
    (error: Error) => error.message,
  );
  check("a removed pass cannot refresh", reason === "invalid_grant", reason);
} finally {
  await db.query("DELETE FROM v2_refresh_tokens WHERE subject = $1", [subject]);
  await db.query("DELETE FROM v2_passes WHERE id = $1", [passId]);
  await db.query("DELETE FROM v2_users WHERE address = $1", [address]);
}
console.log(failed === 0 ? "\nAll passed" : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
