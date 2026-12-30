import { randomInt } from "node:crypto";
import type { Pool } from "pg";

/**
 * Short public pass codes: spiralid.com/p/<code>.
 * 8 base62 characters from a CSPRNG — short enough to share and scan,
 * with ~2×10^14 combinations so codes cannot be enumerated in practice.
 * Uniqueness is enforced by a database unique index; callers retry on
 * collision. A code must also differ from every pass name, which no
 * index can enforce: newShortCode() checks that here, and
 * isShortCodeOfAnotherPass() checks it when a name is chosen.
 */
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const SHORT_CODE_LENGTH = 8;
export const SHORT_CODE_RE = /^[0-9a-zA-Z]{8}$/;

function randomShortCode(): string {
  let code = "";
  for (let i = 0; i < SHORT_CODE_LENGTH; i++) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return code;
}

/** Names are lowercase, so codes and names are compared in lowercase. */
export async function newShortCode(db: Pick<Pool, "query">): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomShortCode();
    const { rows } = await db.query("SELECT 1 FROM v2_passes WHERE handle = $1 LIMIT 1", [code.toLowerCase()]);
    if (!rows.length) return code;
  }
  throw new Error("No free short code after 5 attempts");
}

/** True when `handle` equals, ignoring case, the short code of a pass
 *  that does not belong to `ownerAddress`. */
export async function isShortCodeOfAnotherPass(
  db: Pick<Pool, "query">,
  handle: string,
  ownerAddress: string,
): Promise<boolean> {
  if (!SHORT_CODE_RE.test(handle)) return false;
  const { rows } = await db.query(
    "SELECT 1 FROM v2_passes WHERE lower(short_code) = $1 AND address <> $2 LIMIT 1",
    [handle.toLowerCase(), ownerAddress],
  );
  return rows.length > 0;
}
