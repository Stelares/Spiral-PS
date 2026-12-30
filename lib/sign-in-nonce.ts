import { createHmac, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { decryptField, encryptField, secretCandidates, sha256Scoped } from "./crypto";

/**
 * Wallet sign-in nonces: one row per nonce.
 *
 * Anyone may request a nonce for any address, so a request must never
 * affect a nonce issued earlier to somebody else:
 * - The live-nonce cap is per address AND requester. A requester over
 *   the cap drops its own oldest nonce, never another requester's.
 * - Issuing writes only this table. The wallet's row in v2_users
 *   (score, score date, first-verified date) is written after a valid
 *   signature, never before.
 *
 * A nonce is bound to its address, lives SIGN_IN_NONCE_TTL_MINUTES by
 * the database clock and is spent by a single DELETE, so of two
 * concurrent uses exactly one succeeds.
 *
 * The table is additive and lives here, like the ones in
 * lib/verification.ts, so lib/db.ts stays untouched.
 */
export const SIGN_IN_NONCE_TTL_MINUTES = 10;
export const LIVE_NONCES_PER_REQUESTER = 10;

/** Nonces tried when the client does not say which one it signed. */
export const MAX_UNNAMED_CANDIDATES = 20;

export const SIGN_IN_NONCE_RE = /^[a-f0-9]{32}$/;

const DDL = `
CREATE TABLE IF NOT EXISTS v2_sign_in_nonces (
  nonce_hash TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  nonce TEXT NOT NULL,
  requester TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS v2_sign_in_nonces_address_idx
  ON v2_sign_in_nonces (address, created_at DESC);
CREATE INDEX IF NOT EXISTS v2_sign_in_nonces_created_idx
  ON v2_sign_in_nonces (created_at);
`;

type Db = Pick<Pool, "query">;

let schemaReady: Promise<void> | null = null;

async function ensureNonceSchema(db: Db): Promise<void> {
  schemaReady ??= db.query(DDL).then(() => undefined);
  try {
    await schemaReady;
  } catch (error) {
    schemaReady = null;
    throw error;
  }
}

const nonceHash = (nonce: string) => sha256Scoped("sign-in-nonce", nonce);

/** Keyed, so the stored value cannot be turned back into an IP. */
function requesterHash(address: string, ip: string): string {
  const [secret] = secretCandidates("field-encryption");
  if (!secret) throw new Error("No secret configured for sign-in nonces");
  return createHmac("sha256", secret).update(`sign-in-nonce-requester:${address}:${ip}`).digest("hex");
}

export interface IssuedNonce {
  nonce: string;
  /** Stored creation time: the signed message is rebuilt from it. */
  issuedAt: Date;
}

export async function issueSignInNonce(db: Db, address: string, ip: string): Promise<IssuedNonce> {
  await ensureNonceSchema(db);
  const nonce = randomBytes(16).toString("hex");
  const requester = requesterHash(address, ip);
  const { rows } = await db.query<{ created_at: Date }>(
    `INSERT INTO v2_sign_in_nonces (nonce_hash, address, nonce, requester)
     VALUES ($1, $2, $3, $4) RETURNING created_at`,
    [nonceHash(nonce), address, encryptField(nonce), requester],
  );
  await db.query(
    `DELETE FROM v2_sign_in_nonces WHERE nonce_hash IN (
       SELECT nonce_hash FROM v2_sign_in_nonces
       WHERE address = $1 AND requester = $2
       ORDER BY created_at DESC OFFSET $3)`,
    [address, requester, LIVE_NONCES_PER_REQUESTER],
  );
  // Expired rows stay for an hour so a late signature is answered
  // "expired", not "request a nonce first".
  await db.query("DELETE FROM v2_sign_in_nonces WHERE created_at < now() - interval '1 hour'");
  return { nonce, issuedAt: new Date(rows[0].created_at) };
}

export interface NonceCandidate extends IssuedNonce {
  /** Spends this nonce. False when it was already spent or has expired. */
  consume: () => Promise<boolean>;
}

export type NonceLookup =
  | { status: "live"; candidates: NonceCandidate[] }
  | { status: "expired" }
  | { status: "missing" };

/**
 * The live nonces a signature for `address` may have been made over.
 * `named` is the nonce the client says it signed; it only selects a
 * row, the signature still has to match it. Pages loaded before the
 * client sent it name none: the caller's own nonces are tried first,
 * then the newest others.
 */
export async function findSignInNonces(
  db: Db,
  address: string,
  ip: string,
  named?: string,
): Promise<NonceLookup> {
  await ensureNonceSchema(db);
  const { rows } = await db.query<{ nonce_hash: string; nonce: string; created_at: Date; live: boolean }>(
    `SELECT nonce_hash, nonce, created_at,
            created_at > now() - make_interval(mins => $1) AS live
     FROM v2_sign_in_nonces
     WHERE address = $2 AND ($3::text IS NULL OR nonce_hash = $3)
     ORDER BY (requester = $4) DESC, created_at DESC LIMIT $5`,
    [
      SIGN_IN_NONCE_TTL_MINUTES,
      address,
      named ? nonceHash(named) : null,
      requesterHash(address, ip),
      MAX_UNNAMED_CANDIDATES,
    ],
  );
  const candidates: NonceCandidate[] = rows
    .filter((row) => row.live)
    .map((row) => ({
      nonce: decryptField(row.nonce),
      issuedAt: new Date(row.created_at),
      consume: async () => {
        const { rowCount } = await db.query(
          `DELETE FROM v2_sign_in_nonces
           WHERE nonce_hash = $1 AND address = $2
             AND created_at > now() - make_interval(mins => $3)`,
          [row.nonce_hash, address, SIGN_IN_NONCE_TTL_MINUTES],
        );
        return rowCount === 1;
      },
    }));
  const legacy = await legacyNonce(db, address, named);
  if (legacy?.live) candidates.push(legacy.candidate);
  if (candidates.length > 0) return { status: "live", candidates };
  return { status: rows.length > 0 || legacy ? "expired" : "missing" };
}

/**
 * The nonce the previous version kept in v2_users. Nothing writes it
 * any more; it is still read so a sign-in that started before a deploy
 * finishes after it. Removable once no deployment writes the column.
 */
async function legacyNonce(
  db: Db,
  address: string,
  named?: string,
): Promise<{ live: boolean; candidate: NonceCandidate } | null> {
  const { rows } = await db.query<{ nonce: string | null; nonce_created_at: Date | null; live: boolean | null }>(
    `SELECT nonce, nonce_created_at,
            nonce_created_at > now() - make_interval(mins => $2) AS live
     FROM v2_users WHERE address = $1`,
    [address, SIGN_IN_NONCE_TTL_MINUTES],
  );
  const row = rows[0];
  if (!row?.nonce || !row.nonce_created_at) return null;
  const stored = row.nonce;
  let nonce: string;
  try {
    nonce = decryptField(stored);
  } catch {
    return null;
  }
  if (named && named !== nonce) return null;
  return {
    live: row.live === true,
    candidate: {
      nonce,
      issuedAt: new Date(row.nonce_created_at),
      consume: async () => {
        const { rowCount } = await db.query(
          "UPDATE v2_users SET nonce = NULL, nonce_created_at = NULL WHERE address = $1 AND nonce = $2",
          [address, stored],
        );
        return rowCount === 1;
      },
    },
  };
}
