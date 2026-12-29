import { createHmac, hkdfSync } from "node:crypto";
import type { Pool } from "pg";
import { findIdentityByLinkedAccount, hashSubject } from "./auth-identity";
import { decryptField, encryptField, secretCandidates } from "./crypto";
import { scoreBandIndex } from "./score";
import { getVerificationStateForWalletAddress } from "./verification";
import { ZK_COMMITMENT_TTL_DAYS, nullifierHash } from "./zk";

/**
 * What the circuit leaves to the server. A Groth16 proof only shows
 * that its maker knows a secret and a band behind `commitment`. Who
 * that is, whether the band is true, which audience the commitment
 * is for and whether they already used it there are decided here.
 *
 * - One commitment per pass AND audience. `commitment` is a public
 *   signal, so a commitment used in two communities would let them
 *   match its owner; the audience is fixed at registration.
 * - The band inside the commitment is never trusted: verification
 *   compares the threshold with the pass's own current score.
 * - A verified proof is recorded against the pass and its identity,
 *   not only the nullifier, so a new secret is not a new person.
 *
 * Rows hold keyed hashes and ciphertext, never a pass id: someone who
 * only reads the tables cannot tell whose row it is, or that two rows
 * in different audiences are the same person's. The server can.
 */

type ScopeLabel = "commitment" | "spent-pass" | "spent-identity";

/** Keyed hash of (owner, audience); current key first, older keys for lookups. */
export function zkScopeKeys(label: ScopeLabel, ownerId: string, audience: string): string[] {
  const secrets = secretCandidates("field-encryption");
  if (secrets.length === 0) {
    throw new Error("SPIRALID_ENCRYPTION_KEY or SESSION_SECRET is required");
  }
  return secrets.map((secret) =>
    createHmac("sha256", Buffer.from(hkdfSync("sha256", secret, "spiral-id", "zk-scope-v1", 32)))
      .update(`${label}\n${ownerId}\n${audience}`)
      .digest("hex"),
  );
}

export interface ZkOwner {
  passId: string;
  identityId: string | null;
  /** Current band of the pass's score; 0 when the seal does not stand. */
  band: 0 | 1 | 2;
}

/** The pass's current standing. Null when the pass no longer exists. */
export async function readZkOwner(db: Pool, passId: string): Promise<ZkOwner | null> {
  const { rows } = await db.query<{ address: string; score: number }>(
    `SELECT p.address, u.score FROM v2_passes p JOIN v2_users u ON u.address = p.address
     WHERE p.id = $1`,
    [passId],
  );
  const pass = rows[0];
  if (!pass) return null;
  const identity = await findIdentityByLinkedAccount("wallet", hashSubject(pass.address));
  const state = await getVerificationStateForWalletAddress(pass.address);
  return {
    passId,
    identityId: identity?.id ?? null,
    band: state.verifiedHuman ? scoreBandIndex(Number(pass.score)) : 0,
  };
}

/** Has this person already had a proof verified for this audience? */
export async function hasSpentAudience(db: Pool, owner: ZkOwner, audience: string): Promise<boolean> {
  const { rows } = await db.query(
    "SELECT 1 FROM v2_zk_nullifiers WHERE pass_key = ANY($1) OR identity_key = ANY($2) LIMIT 1",
    [
      zkScopeKeys("spent-pass", owner.passId, audience),
      owner.identityId ? zkScopeKeys("spent-identity", owner.identityId, audience) : [],
    ],
  );
  return rows.length > 0;
}

/** Registers a commitment, replacing the pass's previous one for this audience. */
export async function registerZkCommitment(
  db: Pool,
  input: { commitment: string; passId: string; audience: string },
): Promise<{ expiresAt: Date }> {
  const expiresAt = new Date(Date.now() + ZK_COMMITMENT_TTL_DAYS * 24 * 60 * 60 * 1000);
  await db.query("DELETE FROM v2_zk_commitments WHERE expires_at <= now()");
  // pass_hash holds the keyed (pass, audience) hash here, so its unique
  // index is what keeps one live commitment per pass and audience.
  await db.query(
    `INSERT INTO v2_zk_commitments (commitment, pass_hash, expires_at, audience, pass_sealed)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (pass_hash) DO UPDATE
       SET commitment = EXCLUDED.commitment,
           expires_at = EXCLUDED.expires_at,
           pass_sealed = EXCLUDED.pass_sealed,
           created_at = now()`,
    [
      input.commitment,
      zkScopeKeys("commitment", input.passId, input.audience)[0],
      expiresAt,
      input.audience,
      encryptField(input.passId),
    ],
  );
  return { expiresAt };
}

export interface RegisteredCommitment {
  /** Null for a commitment registered before audiences were fixed. */
  audience: string | null;
  passSealed: string | null;
  passHash: string;
}

/** A live registration, or null when unknown or expired. */
export async function findZkCommitment(db: Pool, commitment: string): Promise<RegisteredCommitment | null> {
  const { rows } = await db.query<{
    audience: string | null;
    pass_sealed: string | null;
    pass_hash: string;
  }>(
    "SELECT audience, pass_sealed, pass_hash FROM v2_zk_commitments WHERE commitment = $1 AND expires_at > now()",
    [commitment],
  );
  const row = rows[0];
  return row ? { audience: row.audience, passSealed: row.pass_sealed, passHash: row.pass_hash } : null;
}

/** The pass behind a registration. Null when it no longer exists. */
export async function commitmentPassId(db: Pool, row: RegisteredCommitment): Promise<string | null> {
  if (row.passSealed) return decryptField(row.passSealed);
  // Registrations without a sealed pass hold passHash() of lib/zk.ts.
  // They last 30 days at most, so this scan disappears with them.
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM v2_passes
     WHERE encode(sha256(convert_to('spiral-id-zk-pass-v1' || chr(10) || id, 'UTF8')), 'hex') = $1`,
    [row.passHash],
  );
  return rows[0]?.id ?? null;
}

/**
 * Records a verified proof. True for the first one, false when the
 * nullifier, the pass or its identity was already used for this
 * audience. One statement: the unique indexes decide between
 * concurrent calls, and NOT EXISTS covers rows keyed before a secret
 * rotation.
 */
export async function spendZkProof(
  db: Pool,
  input: { nullifier: string; audience: string; owner: ZkOwner },
): Promise<boolean> {
  const passKeys = zkScopeKeys("spent-pass", input.owner.passId, input.audience);
  const identityKeys = input.owner.identityId
    ? zkScopeKeys("spent-identity", input.owner.identityId, input.audience)
    : [];
  const { rowCount } = await db.query(
    `INSERT INTO v2_zk_nullifiers (nullifier_hash, audience, pass_key, identity_key)
     SELECT $1, $2, $3, $4
     WHERE NOT EXISTS (
       SELECT 1 FROM v2_zk_nullifiers WHERE pass_key = ANY($5) OR identity_key = ANY($6)
     )
     ON CONFLICT DO NOTHING`,
    [
      nullifierHash(input.nullifier),
      input.audience,
      passKeys[0],
      identityKeys[0] ?? null,
      passKeys,
      identityKeys,
    ],
  );
  return (rowCount ?? 0) > 0;
}
