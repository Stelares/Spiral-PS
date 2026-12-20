/**
 * Pure byte-to-hex encoding, with no node imports, so it can be used
 * by browser code too (lib/zk-prove.ts, lib/fingerprint.ts,
 * lib/wallet-sign.ts) as well as by server code (lib/social.ts).
 * Lowercase hex, two chars per byte, no "0x" prefix.
 */
export function bytesToHex(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
