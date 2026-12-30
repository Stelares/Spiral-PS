/**
 * Identity model + session tests (functional auth, slice A).
 * Run: bun scripts/test-auth-identity.ts
 *
 * Pure tests always run. DB tests run only when a database URL is
 * configured (DATABASE_URL / POSTGRES_URL) and clean up after
 * themselves; without a DB they are reported as skipped, not failed.
 */
import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import {
  consumeRecoveryCode,
  createIdentity,
  consumeIdentityNonce,
  findIdentityByLinkedAccount,
  generateRecoveryCodePlaintexts,
  generateRecoveryCodes,
  getIdentityById,
  hashRecoveryCode,
  hashRecoveryCodeLegacy,
  hashSubject,
  hasRecoveryCodes,
  IdentityError,
  isLastLoginMethod,
  issueIdentityNonce,
  linkAccount,
  listLinkedAccounts,
  newRecoveryCode,
  normalizeRecoveryCode,
  RECOVERY_CODE_TTL_MS,
  unlinkAccount,
  unlinkProvider,
  verifyRecoveryCode,
} from "../lib/auth-identity";
import { getDb } from "../lib/db";
import { deletePasskey, ensurePasskeySchema, maskCredentialId } from "../lib/passkey";
import {
  identityRevocationKey,
  parseSessionToken,
  revokeAllIdentitySessions,
  sessionNeedsRotation,
  signSessionToken,
} from "../lib/session";

const TEST_SECRET = new TextEncoder().encode("test-secret-not-for-production");

let passed = 0;
let failed = 0;
let skipped = 0;

async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL - ${name}:`, err instanceof Error ? err.message : err);
  }
}

function skip(name: string) {
  skipped++;
  console.log(`skip - ${name} (no database configured)`);
}

function assert(cond: boolean, label: string): asserts cond {
  if (!cond) throw new Error(label);
}

function assertThrowsCode(fn: () => Promise<unknown>, code: string) {
  return fn().then(
    () => {
      throw new Error(`expected ${code} error, got success`);
    },
    (err: unknown) => {
      if (!(err instanceof IdentityError) || err.code !== code) {
        throw new Error(`expected ${code}, got ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  );
}

// --- Pure: subject hashing --------------------------------------------------
await check("hashSubject is deterministic and case-insensitive", () => {
  const a = hashSubject("0xABCDEF1234567890abcdef1234567890ABCDEF12");
  const b = hashSubject("0xabcdef1234567890abcdef1234567890abcdef12");
  assert(a === b, "same subject, different case must hash equal");
  assert(a.length === 64, "sha256 hex length");
  assert(hashSubject("alice@example.com") !== hashSubject("bob@example.com"), "different subjects differ");
  assert(hashSubject("google-sub-123") !== hashSubject("wallet-sub-123"), "provider subjects differ");
});

// --- Pure: recovery codes ---------------------------------------------------
await check("recovery code normalization + hashing", () => {
  assert(normalizeRecoveryCode("A3F9-41BC 88d2") === "a3f941bc88d2", "normalize strips dashes/spaces/case");
  assert(
    hashRecoveryCode("a3f9-41bc-88d2-0e71") === hashRecoveryCode("A3F941BC88D20E71"),
    "same code, different formatting must hash equal",
  );
  assert(hashRecoveryCode("aaaa-0000-0000-0000") !== hashRecoveryCode("bbbb-0000-0000-0000"), "different codes differ");
  // P2-5: the stored hash is a peppered HMAC, not the plain SHA-256
  // of the code — a DB leak alone must not enable offline brute-force.
  assert(hashRecoveryCode("a3f9-41bc-88d2-0e71") !== hashRecoveryCodeLegacy("a3f9-41bc-88d2-0e71"), "HMAC hash differs from legacy plain hash");
  assert(hashRecoveryCodeLegacy("a3f9-41bc-88d2-0e71") === hashRecoveryCodeLegacy("A3F941BC88D20E71"), "legacy hash is still deterministic + case-insensitive");
  assert(RECOVERY_CODE_TTL_MS === 365 * 24 * 60 * 60_000, "recovery codes expire after 1 year");
});

await check("generateRecoveryCodePlaintexts returns 10 unique formatted codes", () => {
  const codes = generateRecoveryCodePlaintexts();
  assert(codes.length === 10, `expected 10, got ${codes.length}`);
  assert(new Set(codes).size === 10, "codes must be unique");
  for (const code of codes) {
    // P2-5: 8 groups of 4 hex chars = 16 random bytes = 128-bit entropy (was 4 groups / 64-bit).
    assert(/^[0-9a-f]{4}(-[0-9a-f]{4}){7}$/.test(code), `bad format: ${code}`);
    assert(normalizeRecoveryCode(code).length === 32, "code is 32 hex chars (128-bit entropy)");
  }
  assert(newRecoveryCode() !== newRecoveryCode(), "fresh codes differ");
});

await check("isLastLoginMethod refuses unlinking the only method", () => {
  assert(isLastLoginMethod(1) === true, "1 method is last");
  assert(isLastLoginMethod(0) === true, "0 methods is last");
  assert(isLastLoginMethod(2) === false, "2 methods is not last");
});

await check("identityRevocationKey namespaces identity rows", () => {
  assert(identityRevocationKey("identity_abc") === "identity:identity_abc", "key format");
  assert(!identityRevocationKey("0xabc").startsWith("0x"), "never collides with a wallet address key");
});

// --- Pure: session tokens ---------------------------------------------------
const walletAddress = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e";
// Legacy HS256 tokens simulated below must carry an iat before the
// JWE-rollout legacy cutoff (2026-12-31), or parseSessionToken
// rejects them as not-minted-by-us.
const LEGACY_IAT = Math.floor(Date.UTC(2026, 11, 18) / 1000);

await check("old wallet token (no methods/identityId) still parses as wallet-only", async () => {
  // Minted exactly the way createSession did before slice A.
  const oldToken = await new SignJWT({ address: walletAddress.toLowerCase(), createdAt: Date.now() })
    .setProtectedHeader({ alg: "HS256" })
    .setJti("old-jti-for-test")
    .setIssuedAt(LEGACY_IAT)
    .setExpirationTime("30d")
    .sign(TEST_SECRET);
  const parsed = await parseSessionToken(oldToken, TEST_SECRET);
  assert(parsed !== null, "old token must parse");
  assert(parsed.claims.address === walletAddress.toLowerCase(), "address preserved");
  assert(parsed.claims.identityId === undefined, "no identityId on old token");
  assert(JSON.stringify(parsed.claims.methods) === JSON.stringify(["wallet"]), "methods default to ['wallet']");
});

await check("old token with legacy isHumanVerified claim still parses (claim ignored)", async () => {
  // P1: verification is read fresh from the DB, never from the JWT.
  // Tokens minted before the removal still parse; the stale claim is
  // ignored by every reader.
  const oldToken = await new SignJWT({
    address: walletAddress.toLowerCase(),
    createdAt: Date.now(),
    isHumanVerified: true,
  } as Record<string, unknown>)
    .setProtectedHeader({ alg: "HS256" })
    .setJti("old-jti-with-legacy-claim")
    .setIssuedAt(LEGACY_IAT)
    .setExpirationTime("30d")
    .sign(TEST_SECRET);
  const parsed = await parseSessionToken(oldToken, TEST_SECRET);
  assert(parsed !== null, "old token must parse");
  assert(parsed.claims.address === walletAddress.toLowerCase(), "address preserved");
  assert((parsed.claims as unknown as Record<string, unknown>).isHumanVerified === undefined, "legacy claim is dropped on parse");
});

await check("identity session carries methods and no verification snapshot", async () => {
  const token = await signSessionToken(
    {
      address: walletAddress.toLowerCase(),
      createdAt: Date.now(),
      identityId: "identity_test123",
      methods: ["google", "wallet"],
    },
    TEST_SECRET,
  );
  const parsed = await parseSessionToken(token, TEST_SECRET);
  assert(parsed !== null, "identity token must parse");
  assert(parsed.claims.identityId === "identity_test123", "identityId carried");
  assert(JSON.stringify(parsed.claims.methods) === JSON.stringify(["google", "wallet"]), "methods carried");
  assert((parsed.claims as unknown as Record<string, unknown>).isHumanVerified === undefined, "no isHumanVerified snapshot in new tokens");
});

await check("identity session without a wallet address parses", async () => {
  const token = await signSessionToken(
    { address: "", createdAt: Date.now(), identityId: "identity_nowallet", methods: ["google"] },
    TEST_SECRET,
  );
  const parsed = await parseSessionToken(token, TEST_SECRET);
  assert(parsed !== null, "address-less identity token must parse");
  assert(parsed.claims.identityId === "identity_nowallet", "identityId carried");
});

await check("rotation preserves identity claims (re-mint with same claims)", async () => {
  const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
  assert(sessionNeedsRotation(eightDaysAgo) === true, "8-day-old token needs rotation");
  assert(sessionNeedsRotation(Date.now()) === false, "fresh token does not need rotation");
  const oldToken = await signSessionToken(
    {
      address: walletAddress.toLowerCase(),
      createdAt: eightDaysAgo,
      identityId: "identity_rotate",
      methods: ["wallet", "passkey"],
    },
    TEST_SECRET,
  );
  const oldParsed = await parseSessionToken(oldToken, TEST_SECRET);
  assert(oldParsed !== null, "old identity token parses");
  // What rotateSessionIfDue does: re-issue the same claims, fresh createdAt.
  const freshToken = await signSessionToken(
    { ...oldParsed.claims, createdAt: Date.now() },
    TEST_SECRET,
  );
  const fresh = await parseSessionToken(freshToken, TEST_SECRET);
  assert(fresh !== null, "rotated token parses");
  assert(fresh.claims.identityId === "identity_rotate", "identityId preserved across rotation");
  assert(JSON.stringify(fresh.claims.methods) === JSON.stringify(["wallet", "passkey"]), "methods preserved");
  assert((fresh.claims as unknown as Record<string, unknown>).isHumanVerified === undefined, "no verification snapshot after rotation");
  assert(fresh.claims.address === walletAddress.toLowerCase(), "address preserved");
  assert(sessionNeedsRotation(fresh.claims.createdAt) === false, "rotated token is fresh");
});

await check("tampered token and wrong-secret token are rejected", async () => {
  const token = await signSessionToken(
    { address: walletAddress.toLowerCase(), createdAt: Date.now(), methods: ["wallet"] },
    TEST_SECRET,
  );
  const wrongSecret = new TextEncoder().encode("a-different-secret");
  assert((await parseSessionToken(token, wrongSecret)) === null, "wrong secret must fail");
  // Flip the first character of the JWE tag. The last base64url
  // character of a 16-byte GCM tag carries only 2 data bits, so
  // rewriting the suffix to "aa" can decode to the original tag.
  const parts = token.split(".");
  const tag = parts[parts.length - 1] ?? "";
  parts[parts.length - 1] = `${tag[0] === "A" ? "B" : "A"}${tag.slice(1)}`;
  const tampered = parts.join(".");
  assert(tampered !== token, "tamper must change the token");
  assert((await parseSessionToken(tampered, TEST_SECRET)) === null, "tampered token must fail");
  assert((await parseSessionToken("not-a-token", TEST_SECRET)) === null, "garbage must fail");
});

await check("token with neither address nor identityId is rejected", async () => {
  const token = await new SignJWT({ createdAt: Date.now() })
    .setProtectedHeader({ alg: "HS256" })
    .setJti("empty-jti")
    .setIssuedAt(LEGACY_IAT)
    .setExpirationTime("30d")
    .sign(TEST_SECRET);
  assert((await parseSessionToken(token, TEST_SECRET)) === null, "address-less wallet token must fail");
});

await check("new tokens are JWE: address not readable from the cookie value", async () => {
  const token = await signSessionToken(
    { address: walletAddress.toLowerCase(), createdAt: Date.now(), methods: ["wallet"] },
    TEST_SECRET,
  );
  // JWE compact serialization has 5 parts (a JWS has 3).
  assert(token.split(".").length === 5, "new token must be a 5-part JWE");
  const segments = token
    .split(".")
    .map((part) => Buffer.from(part, "base64url").toString("utf8"))
    .join("|");
  assert(!segments.toLowerCase().includes(walletAddress.toLowerCase()), "address must not appear in any token segment");
  const parsed = await parseSessionToken(token, TEST_SECRET);
  assert(parsed !== null, "JWE token must still parse");
  assert(parsed.claims.address === walletAddress.toLowerCase(), "claims intact after decryption");
});

await check("legacy HS256 token with iat after the cutoff is rejected", async () => {
  const postCutoffIat = Math.floor(Date.UTC(2027, 0, 15) / 1000);
  const token = await new SignJWT({ address: walletAddress.toLowerCase(), createdAt: Date.now() })
    .setProtectedHeader({ alg: "HS256" })
    .setJti("post-cutoff-legacy-jti")
    .setIssuedAt(postCutoffIat)
    .setExpirationTime("30d")
    .sign(TEST_SECRET);
  assert((await parseSessionToken(token, TEST_SECRET)) === null, "post-cutoff legacy token must fail");
});

// --- DB tests (skipped without a database) ----------------------------------
const db = getDb();
if (!db) {
  for (const name of [
    "DB: create + get identity round-trip",
    "DB: no-email-merge — same provider subject cannot join two identities",
    "DB: same subject hash under a different provider is allowed",
    "DB: unlink last login method refused, unlink one of two succeeds",
    "DB: recovery codes single-use, wrong code rejected, regenerate invalidates old",
    "DB: identity nonce issue + consume-once",
    "DB: revokeAllIdentitySessions writes identity:<id> watermark",
  ]) {
    skip(name);
  }
} else {
  const createdIdentityIds: string[] = [];
  const cleanup = async () => {
    for (const id of createdIdentityIds) {
      await db.query("DELETE FROM v2_identity_nonces WHERE identity_id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_recovery_codes WHERE identity_id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_passkeys WHERE identity_id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_linked_accounts WHERE identity_id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_identities WHERE id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_session_revocations WHERE address = $1", [identityRevocationKey(id)]).catch(() => null);
    }
  };

  const addPasskey = async (identityId: string, credentialId: string) => {
    await ensurePasskeySchema(db);
    await db.query(
      "INSERT INTO v2_passkeys (credential_id, identity_id, public_key_jwk) VALUES ($1, $2, '{}')",
      [credentialId, identityId],
    );
    await linkAccount(identityId, "passkey", hashSubject(credentialId), "Passkey");
  };
  const credentials = async (owner: string) =>
    (await db.query("SELECT 1 FROM v2_passkeys WHERE identity_id = $1", [owner])).rows.length;

  await check("DB: create + get identity round-trip", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    assert(identity.id.startsWith("identity_"), "identity id prefix");
    const found = await getIdentityById(identity.id);
    assert(found?.id === identity.id, "getIdentityById round-trip");
    assert((await getIdentityById("identity_does-not-exist")) === null, "missing identity is null");
  });

  await check("DB: no-email-merge — same provider subject cannot join two identities", async () => {
    const a = await createIdentity();
    const b = await createIdentity();
    createdIdentityIds.push(a.id, b.id);
    // Same email, hashed, as the Google subject for both identities.
    const emailHash = hashSubject("same-person@example.com");
    await linkAccount(a.id, "google", emailHash, "s•••@•••.com");
    const found = await findIdentityByLinkedAccount("google", emailHash);
    assert(found?.id === a.id, "subject resolves to the first identity");
    await assertThrowsCode(() => linkAccount(b.id, "google", emailHash, "s•••@•••.com"), "ALREADY_LINKED");
    assert((await listLinkedAccounts(b.id)).length === 0, "second identity gained no link (no merge)");
    assert((await findIdentityByLinkedAccount("google", emailHash))?.id === a.id, "subject still resolves to first identity");
    // Idempotent re-link to the same identity is fine.
    const again = await linkAccount(a.id, "google", emailHash, "s•••@•••.com");
    assert(again.identityId === a.id, "re-link to same identity is idempotent");
  });

  await check("DB: same subject hash under a different provider is allowed", async () => {
    const a = await createIdentity();
    const b = await createIdentity();
    createdIdentityIds.push(a.id, b.id);
    const subjectHash = hashSubject("shared-subject-value");
    await linkAccount(a.id, "google", subjectHash, "g•••");
    const linked = await linkAccount(b.id, "passkey", subjectHash, "p•••");
    assert(linked.identityId === b.id && linked.provider === "passkey", "per-provider uniqueness");
  });

  await check("DB: unlink last login method refused, unlink one of two succeeds", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    await linkAccount(identity.id, "google", hashSubject("solo-google-sub"), "g•••");
    await assertThrowsCode(
      () => unlinkAccount(identity.id, "google", hashSubject("solo-google-sub")),
      "LAST_LOGIN_METHOD",
    );
    assert((await listLinkedAccounts(identity.id)).length === 1, "last method still linked");
    await addPasskey(identity.id, "passkey-sub");
    assert((await unlinkAccount(identity.id, "google", hashSubject("solo-google-sub"))) === true, "unlink one of two succeeds");
    assert((await listLinkedAccounts(identity.id)).length === 1, "one method remains");
    assert((await unlinkAccount(identity.id, "google", hashSubject("solo-google-sub"))) === false, "unlinking a missing link returns false");
  });

  await check("DB: unlinking passkeys removes every credential with its link", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const address = `0x${randomUUID().replaceAll("-", "").padEnd(40, "0")}`;
    await linkAccount(identity.id, "wallet", hashSubject(address), "0x…", { secret: address });
    await addPasskey(identity.id, `one-${identity.id}`);
    await addPasskey(identity.id, `two-${identity.id}`);
    // Left by an earlier unlink, and one from before the identity existed.
    await db.query("INSERT INTO v2_passkeys (credential_id, identity_id, public_key_jwk) VALUES ($1, $2, '{}'), ($3, $4, '{}')", [
      `orphan-${identity.id}`, identity.id, `wallet-${identity.id}`, address,
    ]);
    assert((await unlinkProvider(identity.id, "passkey")) === true, "unlinked");
    assert((await credentials(identity.id)) === 0, "no credential left under the identity");
    assert((await credentials(address)) === 0, "no credential left under its wallet");
    assert((await listLinkedAccounts(identity.id)).map((a) => a.provider).join() === "wallet", "only the wallet remains");
  });

  await check("DB: deleting one passkey removes its link and keeps the others", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const [first, second] = [`first-credential-${identity.id}`, `second-credential-${identity.id}`];
    await addPasskey(identity.id, first);
    await addPasskey(identity.id, second);
    assert((await deletePasskey(identity.id, maskCredentialId(first))).deleted, "deleted");
    assert((await credentials(identity.id)) === 1, "one credential left");
    assert((await listLinkedAccounts(identity.id)).length === 1, "one link left");
  });

  await check("DB: several passkeys and nothing else cannot all be unlinked", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    await addPasskey(identity.id, `a-${identity.id}`);
    await addPasskey(identity.id, `b-${identity.id}`);
    await assertThrowsCode(() => unlinkProvider(identity.id, "passkey"), "LAST_LOGIN_METHOD");
    assert((await credentials(identity.id)) === 2, "nothing was removed");
  });

  await check("DB: two unlinks at the same time leave one method", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    await linkAccount(identity.id, "google", hashSubject(`g-${identity.id}`), "g•••");
    await addPasskey(identity.id, `p-${identity.id}`);
    const results = await Promise.allSettled([
      unlinkProvider(identity.id, "google"),
      unlinkProvider(identity.id, "passkey"),
    ]);
    assert(results.filter((r) => r.status === "fulfilled").length === 1, "exactly one succeeds");
    assert((await listLinkedAccounts(identity.id)).length === 1, "one method remains");
  });

  await check("DB: a recovery code finds its identity once, even when used twice at once", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const [code, other] = await generateRecoveryCodes(identity.id);
    const both = await Promise.all([consumeRecoveryCode(code), consumeRecoveryCode(code)]);
    assert(both.filter((id) => id === identity.id).length === 1, "one of two wins");
    assert(both.filter((id) => id === null).length === 1, "the other gets nothing");
    assert((await consumeRecoveryCode(other.toUpperCase().replaceAll("-", " "))) === identity.id, "formatting is ignored");
  });

  await check("DB: recovery codes single-use, wrong code rejected, regenerate invalidates old", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    assert((await hasRecoveryCodes(identity.id)) === false, "no codes initially");
    assert((await verifyRecoveryCode(identity.id, "0000-0000-0000-0000-0000-0000-0000-0000")) === false, "wrong code rejected");
    const codes = await generateRecoveryCodes(identity.id);
    assert(codes.length === 10, "10 codes generated");
    assert((await hasRecoveryCodes(identity.id)) === true, "codes present after generate");
    assert((await verifyRecoveryCode(identity.id, codes[0])) === true, "first code verifies");
    assert((await verifyRecoveryCode(identity.id, codes[0])) === false, "same code cannot be reused");
    assert((await verifyRecoveryCode(identity.id, "zzzz-zzzz-zzzz-zzzz-zzzz-zzzz-zzzz-zzzz")) === false, "wrong code rejected after use");
    // Regenerate: old unused codes die, new ones work.
    const fresh = await generateRecoveryCodes(identity.id);
    assert((await verifyRecoveryCode(identity.id, codes[1])) === false, "old unused code invalidated by regenerate");
    assert((await verifyRecoveryCode(identity.id, fresh[0])) === true, "fresh code verifies");
    // Use the rest: no codes left.
    for (const code of fresh.slice(1)) assert((await verifyRecoveryCode(identity.id, code)) === true, "remaining codes verify");
    assert((await hasRecoveryCodes(identity.id)) === false, "no unused codes left");
  });

  await check("DB: P2-5 grandfathering — a pre-fix plain-SHA-256 code still verifies once", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    // Simulate a row stored before the fix: plain SHA-256, no pepper.
    const legacyCode = "aaaa-bbbb-cccc-dddd-eeee-ffff-0000-1111";
    await db.query(
      "INSERT INTO v2_recovery_codes (id, identity_id, code_hash) VALUES ($1, $2, $3)",
      [randomUUID(), identity.id, hashRecoveryCodeLegacy(legacyCode)],
    );
    assert((await hasRecoveryCodes(identity.id)) === true, "legacy code counts as present");
    assert((await verifyRecoveryCode(identity.id, legacyCode)) === true, "legacy code verifies (grandfathered)");
    assert((await verifyRecoveryCode(identity.id, legacyCode)) === false, "legacy code is single-use too");
  });

  await check("DB: P2-5 expiry — a code older than 1 year never verifies", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const codes = await generateRecoveryCodes(identity.id);
    // Age all of this identity's codes past the TTL via created_at.
    await db.query(
      "UPDATE v2_recovery_codes SET created_at = now() - interval '366 days' WHERE identity_id = $1",
      [identity.id],
    );
    assert((await hasRecoveryCodes(identity.id)) === false, "expired codes do not count as present");
    assert((await verifyRecoveryCode(identity.id, codes[0])) === false, "expired code rejected");
    assert((await verifyRecoveryCode(identity.id, codes[1])) === false, "second expired code rejected");
  });

  await check("DB: identity nonce issue + consume-once", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const address = walletAddress.toLowerCase();
    const { nonce } = await issueIdentityNonce(identity.id, address);
    assert(nonce.length === 32, "nonce is 32 hex chars");
    assert((await consumeIdentityNonce(identity.id, address)) === nonce, "consume returns the nonce");
    assert((await consumeIdentityNonce(identity.id, address)) === null, "nonce cannot be consumed twice");
  });

  await check("DB: revokeAllIdentitySessions writes identity:<id> watermark", async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    assert((await revokeAllIdentitySessions(identity.id)) === true, "revoke returns true with a DB");
    const { rows } = await db.query<{ address: string }>(
      "SELECT address FROM v2_session_revocations WHERE address = $1",
      [identityRevocationKey(identity.id)],
    );
    assert(rows[0]?.address === `identity:${identity.id}`, "watermark row keyed by identity:<id>");
  });

  await cleanup();
}

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
if (failed > 0) process.exitCode = 1;
