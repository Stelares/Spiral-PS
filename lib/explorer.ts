import { ensureSchema, getDb } from "./db";

/**
 * Explorer stats — AGGREGATE COUNTS ONLY.
 *
 * The Explorer shows how many public passes exist and how many
 * carry each seal. It never lists profiles, never exposes a wallet
 * address, a handle list, or any per-user row: the queries below
 * are COUNT(*) only, and the lookup path goes through the public
 * /api/verify API (private passes 404 there, exactly as elsewhere).
 * Returns null when no database is configured — the page then says
 * the stats are unavailable instead of inventing numbers.
 */

export interface ExplorerStats {
  /** Public wallet passes (is_public = true). */
  publicPasses: number;
  /** Of those, carrying the Verified Human seal. */
  verifiedHuman: number;
  /** Public social passes carrying the Community Verified seal. */
  communityVerified: number;
  /** When the counts were read. */
  asOf: string;
}

export async function getExplorerStats(): Promise<ExplorerStats | null> {
  const db = getDb();
  if (!db) return null;
  try {
    await ensureSchema(db);
    const [passes, verified, social] = await Promise.all([
      db.query<{ count: string }>("SELECT count(*)::text AS count FROM v2_passes WHERE is_public = TRUE"),
      db.query<{ count: string }>(
        `SELECT count(*)::text AS count
         FROM v2_passes p JOIN v2_users u ON u.address = p.address
         WHERE p.is_public = TRUE AND u.is_verified = TRUE`,
      ),
      db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM v2_social_passes WHERE is_public = TRUE AND is_sealed = TRUE",
      ),
    ]);
    return {
      publicPasses: Number(passes.rows[0]?.count ?? 0),
      verifiedHuman: Number(verified.rows[0]?.count ?? 0),
      communityVerified: Number(social.rows[0]?.count ?? 0),
      asOf: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
