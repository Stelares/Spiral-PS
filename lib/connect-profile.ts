import type { ConnectProfile } from "./connect-server";
import { scoreBand } from "./credential";
import { decryptField, encryptField } from "./crypto";
import { ensureSchema, getDb } from "./db";
import { getVerificationState, getVerificationStateForWalletAddress } from "./verification";

/**
 * Who a Connect grant belongs to: the same pass (or, before a pass
 * exists, identity) its pairwise subject was derived from. The subject
 * cannot be turned back into a person, so without this a refresh has no
 * way to read current state. Never a claim, never sent to a client.
 */
export type ConnectOwner = { passId: string } | { identityId: string };

/** Current claims for an owner; null when that pass or identity no longer exists. */
export type ReadConnectProfile = (
  owner: ConnectOwner,
  authTime: number,
) => Promise<ConnectProfile | null>;

/**
 * Encrypted because the rows it sits in are otherwise pairwise: in
 * plaintext it would let anyone reading the table match one person's
 * subjects across clients.
 */
export function sealConnectOwner(owner: ConnectOwner): string {
  return encryptField(JSON.stringify(owner));
}

/** Null for a grant stored without an owner. Throws when it cannot be decrypted. */
export function openConnectOwner(sealed: unknown): ConnectOwner | null {
  if (typeof sealed !== "string" || !sealed) return null;
  const obj = JSON.parse(decryptField(sealed)) as { passId?: unknown; identityId?: unknown };
  if (typeof obj.passId === "string" && obj.passId) return { passId: obj.passId };
  if (typeof obj.identityId === "string" && obj.identityId) return { identityId: obj.identityId };
  return null;
}

/** Throws when the state cannot be read, so the caller can answer "try again". */
export const readConnectProfile: ReadConnectProfile = async (owner, authTime) => {
  const db = getDb();
  if (!db) throw new Error("no database to read the Connect profile from");
  await ensureSchema(db);
  if ("identityId" in owner) {
    const { rows } = await db.query("SELECT 1 FROM v2_identities WHERE id = $1", [owner.identityId]);
    if (!rows[0]) return null;
    const state = await getVerificationState(owner.identityId);
    return {
      verifiedHuman: state.verifiedHuman,
      basicVerified: state.basicVerified,
      scoreBand: "below-50",
      handle: null,
      authTime,
    };
  }
  const { rows } = await db.query<{ address: string; handle: string | null; score: number }>(
    `SELECT p.address, p.handle, u.score
     FROM v2_passes p JOIN v2_users u ON u.address = p.address
     WHERE p.id = $1`,
    [owner.passId],
  );
  const pass = rows[0];
  if (!pass) return null;
  const state = await getVerificationStateForWalletAddress(pass.address);
  return {
    verifiedHuman: state.verifiedHuman,
    basicVerified: state.basicVerified,
    scoreBand: scoreBand(Number(pass.score) || 0),
    handle: pass.handle,
    authTime,
  };
};
