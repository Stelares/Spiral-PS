import { randomBytes } from "node:crypto";
import { ensureSchema, getDb } from "./db";
import { humanityScore, type HumanityResult } from "./score";
import { normalizeAddress } from "./address";
import { newShortCode } from "./short-code";

/**
 * Spiral Pass — the public, shareable proof-of-humanity page.
 *
 * Identified by an unguessable id (`spiral_<32 hex>`) or an optional handle
 * chosen by the owner (spiralid.com/@handle). Visibility is opt-in from the
 * dashboard; private passes return 404 to everyone except the signed-in
 * owner. Only public-by-design data is exposed: verification state, humanity
 * score, masked wallet and member-since date.
 */

export const SITE_URL = "https://www.spiralid.com";

/**
 * P2-9 — pass revalidation (read-only flag, no DB migration).
 * A Spiral Pass seal is only as fresh as its last score read. After
 * this many days without a recheck, the pass is flagged
 * `needsRevalidation` (surfaced on the pass object and the session
 * endpoint) so the UI can nudge the owner to Recheck — the seal
 * itself is NOT revoked automatically here; automatic expiry is a
 * product decision for Dev (revoking seals silently would lock
 * members out of servers). 90 days matches the audit's suggestion.
 */
export const PASS_REVALIDATION_DAYS = 90;

/** Pure: does a pass last scored at `scoreUpdatedAt` need revalidation? */
export function passNeedsRevalidation(
  scoreUpdatedAt: Date | string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!scoreUpdatedAt) return true;
  const updatedMs = new Date(scoreUpdatedAt).getTime();
  if (Number.isNaN(updatedMs)) return true;
  return nowMs - updatedMs >= PASS_REVALIDATION_DAYS * 24 * 60 * 60 * 1000;
}

export interface SpiralPass {
  id: string;
  handle: string | null;
  shortCode: string | null;
  isVerified: boolean;
  score: number;
  maskedWallet: string | null;
  createdAt: string | null;
  updatedAt?: string | null;
  scoreUpdatedAt?: string | null;
  /** P2-9: true when the last score read is older than
   *  PASS_REVALIDATION_DAYS — the owner should Recheck. Read-only
   *  flag; the seal is not revoked automatically. */
  needsRevalidation?: boolean;
  isPublic: boolean;
  ownerAddress: string | null;
  demo?: boolean;
  /** "wallet" = on-chain proof (default). "social" = Discord-only proof. */
  method?: "wallet" | "social";
  /** Social seal: Community Verified (28/40). Never implies Verified Human. */
  socialSealed?: boolean;
  /**
   * Advanced trust level (Roadmap §2): Verified Human + a fresh ZK
   * proof on record for the audience. Not set by score alone — see
   * trustLevelForPass(). Absent means "not Advanced", never a failure.
   */
  zkVerified?: boolean;
}

/**
 * Trust levels (Roadmap §2) — meaning of a pass, separated from the
 * reputation score. A level is NEVER granted by a high score alone:
 * it describes what was proven, not how active the wallet is.
 * - unverified: no seal yet.
 * - community-verified: Discord-only proof (max 40 pts, seal at 28).
 *   Weaker by design, low-value use only, never Verified Human.
 * - verified-human: wallet proof, score >= 50. This is the WALLET
 *   seal (the v2_users.is_verified activity seal). The public
 *   "Verified Human" label is gated one level up, by the
 *   verification state machine (lib/verification.ts, option A:
 *   score >= 50 + fresh human check + wallet active 90+ days, or
 *   the grandfathered legacy seal) — a pass page / badge / API
 *   must not present this level as Verified Human on its own.
 * - advanced: Verified Human + a fresh ZK proof on record. Reserved:
 *   no pass reaches it from score/history alone; the ZK-on-record
 *   signal does not exist yet, so nothing is Advanced today.
 */
export type TrustLevel = "unverified" | "community-verified" | "verified-human" | "advanced";

export const TRUST_LEVEL_LABELS: Record<TrustLevel, string> = {
  unverified: "Unverified",
  "community-verified": "Community Verified",
  "verified-human": "Verified Human",
  advanced: "Advanced",
};

export function trustLevelForPass(pass: Pick<SpiralPass, "isVerified" | "method" | "socialSealed" | "zkVerified">): TrustLevel {
  if (pass.method === "social" && pass.socialSealed) return "community-verified";
  if (!pass.isVerified) return "unverified";
  if (pass.zkVerified) return "advanced";
  return "verified-human";
}

export const DEMO_PASS: SpiralPass = {
  id: "demo",
  handle: "demo",
  shortCode: "demo",
  isVerified: true,
  score: 0.92,
  maskedWallet: "0x742d…f44e",
  createdAt: "2026-01-15T12:00:00.000Z",
  isPublic: true,
  ownerAddress: null,
  demo: true,
};

/**
 * Demo score breakdown for the @demo pass — clearly-labelled demo
 * data, not a real wallet read (the demo pass has no wallet, so
 * there is nothing to read on-chain). The per-network points sum
 * consistently with the demo score of 92/100: 74.0 activity points
 * (Ethereum 42 + Polygon 12 + Base 11 + Arbitrum 7 + Optimism 1 +
 * Amoy 1) + 12 breadth points (4 active mainnets) + 6 balance
 * points (native balance on 3 mainnets) = 92. Real wallet passes
 * never use this — they always show their live breakdown.
 */
export const DEMO_SCORE_BREAKDOWN: HumanityResult = {
  score: 0.92,
  isVerified: true,
  txCount: 71,
  breakdown: [
    { id: "ethereum", label: "Ethereum", testnet: false, txCount: 24, hasBalance: true, points: 42, maxPoints: 55 },
    { id: "polygon", label: "Polygon", testnet: false, txCount: 18, hasBalance: true, points: 12, maxPoints: 22 },
    { id: "base", label: "Base", testnet: false, txCount: 16, hasBalance: true, points: 11, maxPoints: 22 },
    { id: "arbitrum", label: "Arbitrum", testnet: false, txCount: 9, hasBalance: false, points: 7, maxPoints: 18 },
    { id: "optimism", label: "Optimism", testnet: false, txCount: 1, hasBalance: false, points: 1, maxPoints: 18 },
    { id: "polygon-amoy", label: "Polygon Amoy (testnet)", testnet: true, txCount: 3, hasBalance: false, points: 1, maxPoints: 5 },
  ],
  activeNetworks: 4,
  breadthPoints: 12,
  balancePoints: 6,
  checkedNetworks: 6,
  totalNetworks: 6,
  complete: true,
};

/** Canonical share path: handle first, then the short code, then the long id. */
export function passPath(
  pass: Pick<SpiralPass, "id" | "handle"> & { shortCode?: string | null },
): string {
  if (pass.handle) return `/@${pass.handle}`;
  if (pass.shortCode) return `/p/${pass.shortCode}`;
  return `/pass/${pass.id}`;
}

export function passUrl(
  pass: Pick<SpiralPass, "id" | "handle"> & { shortCode?: string | null },
): string {
  return `${SITE_URL}${passPath(pass)}`;
}

/** Short badge/OG base path, stable even when the handle changes. */
export function passAssetPath(
  pass: Pick<SpiralPass, "id"> & { shortCode?: string | null },
): string {
  return pass.shortCode ? `/p/${pass.shortCode}` : `/pass/${pass.id}`;
}

/**
 * Generic middle-mask: first `head` chars, an ellipsis, last `tail`
 * chars (M4). `maskAddress` (canonical, 6…4) and `maskCredentialId`
 * (lib/passkey.ts, same 6…4 with a shorter short-case) both build on
 * this; the per-function short-input behaviour is preserved in each
 * caller, not here.
 */
export function maskMiddle(value: string, head = 6, tail = 4): string {
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function maskAddress(address: string | null | undefined): string | null {
  if (!address || address.length < 10) return null;
  return maskMiddle(address, 6, 4);
}

export function newPassId(): string {
  return `spiral_${randomBytes(16).toString("hex")}`;
}

interface PassRow {
  id: string;
  address: string;
  handle: string | null;
  short_code: string | null;
  is_public: boolean;
  created_at: Date;
  pass_updated_at?: Date;
  score_updated_at?: Date;
  score: number;
  is_verified: boolean;
}

async function rowToPass(row: PassRow, refreshScore: boolean): Promise<SpiralPass> {
  let score = Number(row.score) || 0;
  let isVerified = Boolean(row.is_verified);
  let justRefreshed = false;
  if (refreshScore) {
    const live = await humanityScore(row.address).catch(() => null);
    // A partial read (some RPCs down) must never lower the stored score.
    if (live && live.checkedNetworks > 0 && (live.complete || live.score > score)) {
      score = live.score;
      isVerified = live.isVerified;
      justRefreshed = true;
    }
  }
  return {
    id: row.id,
    handle: row.handle,
    shortCode: row.short_code,
    isVerified,
    score: Math.max(0, Math.min(1, score)),
    maskedWallet: maskAddress(row.address),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: row.pass_updated_at ? new Date(row.pass_updated_at).toISOString() : null,
    scoreUpdatedAt: row.score_updated_at ? new Date(row.score_updated_at).toISOString() : null,
    // P2-9: read-only revalidation flag from the stored score age.
    // A just-completed live read counts as a revalidation.
    needsRevalidation: justRefreshed ? false : passNeedsRevalidation(row.score_updated_at),
    isPublic: Boolean(row.is_public),
    ownerAddress: normalizeAddress(row.address),
  };
}

/** The part after "@" in a name lookup, or null for a plain value.
 *  Dynamic route params can arrive with the "@" still encoded. */
export function nameLookup(value: string): string | null {
  return /^(?:@|%40)(.+)$/i.exec(value)?.[1] ?? null;
}

/** Loads a pass by id, short code or handle. Visibility is enforced by
 *  callers. One value can be the short code of one pass and the handle
 *  of another, so the form decides which one answers: "@value" is the
 *  handle first, a plain value is the id or the exact short code first.
 *  Wallet passes first; a social pass (no wallet, no handle) is found
 *  by its id as a fallback — it is never a Verified Human pass. */
export async function getPass(idOrHandle: string): Promise<SpiralPass | null> {
  const name = nameLookup(idOrHandle);
  const value = name ?? idOrHandle;
  if (value === "demo") return DEMO_PASS;
  const db = getDb();
  if (!db) return null;
  try {
    await ensureSchema(db);
    const { rows } = await db.query<PassRow>(
      `SELECT p.id, p.address, p.handle, p.short_code, p.is_public, p.created_at, p.updated_at AS pass_updated_at, u.updated_at AS score_updated_at, u.score, u.is_verified
       FROM v2_passes p JOIN v2_users u ON u.address = p.address
       WHERE p.id = $1 OR p.handle = $2 OR p.short_code = $1
       ORDER BY CASE
         WHEN $3 AND p.handle = $2 THEN 0
         WHEN p.id = $1 THEN 1
         WHEN p.short_code = $1 THEN 2
         ELSE 3
       END
       LIMIT 1`,
      [value, value.toLowerCase(), name !== null],
    );
    if (rows[0]) return rowToPass(rows[0], true);
    // Social pass: looked up by id only (no handle / short code).
    const { getSocialPassById } = await import("./social");
    const social = await getSocialPassById(value);
    if (!social) return null;
    return {
      id: social.id,
      handle: null,
      shortCode: null,
      isVerified: false,
      score: Math.max(0, Math.min(1, social.score)),
      maskedWallet: null,
      createdAt: social.createdAt,
      updatedAt: social.updatedAt,
      isPublic: social.isPublic,
      ownerAddress: null,
      method: "social",
      socialSealed: social.sealed,
    };
  } catch {
    return null;
  }
}

export async function getPassForAddress(address: string): Promise<SpiralPass | null> {
  const db = getDb();
  if (!db) return null;
  try {
    await ensureSchema(db);
    const { rows } = await db.query<PassRow>(
      `SELECT p.id, p.address, p.handle, p.short_code, p.is_public, p.created_at, p.updated_at AS pass_updated_at, u.updated_at AS score_updated_at, u.score, u.is_verified
       FROM v2_passes p JOIN v2_users u ON u.address = p.address
       WHERE p.address = $1 LIMIT 1`,
      [normalizeAddress(address)],
    );
    if (!rows[0]) return null;
    return rowToPass(rows[0], false);
  } catch {
    return null;
  }
}

/**
 * Creates the pass row for a wallet address when it does not exist
 * yet (link + verify in one signature — see
 * app/api/auth/link/wallet/route.ts), or returns the existing row.
 * Same upsert as POST /api/auth/verify: one pass per address, the
 * short code kept when one already exists. Returns null when there
 * is no database.
 */
export async function ensurePassForAddress(
  address: string,
): Promise<{ id: string; handle: string | null; shortCode: string | null; isPublic: boolean } | null> {
  const db = getDb();
  if (!db) return null;
  await ensureSchema(db);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { rows } = await db.query<{
        id: string;
        handle: string | null;
        short_code: string | null;
        is_public: boolean;
      }>(
        `INSERT INTO v2_passes (id, address, short_code) VALUES ($1, $2, $3)
         ON CONFLICT (address) DO UPDATE
           SET updated_at = now(),
               short_code = COALESCE(v2_passes.short_code, EXCLUDED.short_code)
         RETURNING id, handle, short_code, is_public`,
        [newPassId(), normalizeAddress(address), await newShortCode(db)],
      );
      if (!rows[0]) return null;
      return {
        id: rows[0].id,
        handle: rows[0].handle,
        shortCode: rows[0].short_code,
        isPublic: rows[0].is_public,
      };
    } catch (error) {
      if ((error as { code?: string }).code !== "23505" || attempt === 4) throw error;
      // Short-code collision: generate another one.
    }
  }
  return null;
}
