import { z } from "zod";

/**
 * Wallet-address normalization and validation — the single source
 * for both. Every address stored or used as a lookup key is the
 * lowercase form; normalizing once at the edge (this zod schema)
 * plus `normalizeAddress()` at internal call sites keeps joins and
 * lookups from silently missing on a mixed-case address.
 */

export const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

/** Canonical form of a wallet address: lowercase. */
export function normalizeAddress(address: string): string {
  return address.toLowerCase();
}

export function isAddress(value: unknown): value is string {
  return typeof value === "string" && ADDRESS_RE.test(value);
}

/**
 * Shared zod schema for a wallet address (routes: nonce, verify,
 * link/wallet — see the routes agent). Same regex + lowercase
 * transform that those routes previously repeated inline.
 */
export const addressSchema = z
  .string()
  .regex(ADDRESS_RE, "Invalid wallet address")
  .transform((a) => a.toLowerCase());
