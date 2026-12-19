import { randomInt } from "node:crypto";

/**
 * Short public pass codes: spiralid.com/p/<code>.
 * 8 base62 characters from a CSPRNG — short enough to share and scan,
 * with ~2×10^14 combinations so codes cannot be enumerated in practice.
 * Uniqueness is enforced by a database unique index; callers retry on
 * collision.
 */
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const SHORT_CODE_LENGTH = 8;
export const SHORT_CODE_RE = /^[0-9a-zA-Z]{8}$/;

export function newShortCode(): string {
  let code = "";
  for (let i = 0; i < SHORT_CODE_LENGTH; i++) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return code;
}
