import type { Pool } from "pg";
import { maskSensitiveInText } from "./mask";

/**
 * Health history for /status (audit 2026-12-26 §7.5).
 *
 * The uptime monitor calls /api/health, but nothing was ever
 * recorded — so the status page could only show the current
 * instant. Every health probe now leaves one sample row behind
 * (status + latencies only — no secrets, no IPs, no user data),
 * and /status renders uptime % and incident history from it.
 *
 * Sampling guard — at most one write per 5 minutes: the INSERT
 * is a single atomic statement whose WHERE NOT EXISTS checks the
 * latest row's timestamp first, so even concurrent health calls
 * cannot both write. A sampling failure is best-effort and never
 * fails the health response (recordHealthSample never throws).
 */

export const HEALTH_SAMPLE_MIN_INTERVAL_MS = 5 * 60 * 1000;
export const HEALTH_HISTORY_WINDOW_DAYS = 30;

export interface HealthSampleInput {
  status: "healthy" | "degraded";
  databaseMs: number | null;
  rpcMs: number | null;
  rateLimitMs: number | null;
}

/** Returns true when a row was written, false when skipped or failed. Never throws. */
export async function recordHealthSample(db: Pool, sample: HealthSampleInput): Promise<boolean> {
  try {
    const { rowCount } = await db.query(
      `INSERT INTO v2_health_samples (status, database_ms, rpc_ms, rate_limit_ms)
       SELECT $1, $2, $3, $4
       WHERE NOT EXISTS (
         SELECT 1 FROM v2_health_samples
         WHERE sampled_at > now() - interval '5 minutes'
       )`,
      [sample.status, sample.databaseMs, sample.rpcMs, sample.rateLimitMs],
    );
    return (rowCount ?? 0) > 0;
  } catch (error) {
    console.error("[health] sample write failed", maskSensitiveInText((error as Error)?.message ?? String(error)));
    return false;
  }
}

export interface HealthIncident {
  /** First degraded sample of the run. */
  startedAt: string;
  /** Last degraded sample of the run; null while the incident is still open (latest sample degraded). */
  endedAt: string | null;
  /** Degraded samples in the run (each sample covers up to ~5 minutes). */
  samples: number;
}

export interface HealthHistory {
  windowDays: number;
  /** Samples inside the window. */
  samples: number;
  /** Healthy samples / total samples, 0–100 with one decimal; null until the first sample exists. */
  uptimePercent: number | null;
  incidents: HealthIncident[];
  oldestSampleAt: string | null;
  newestSampleAt: string | null;
}

/**
 * Uptime % + incident history over the last 30 days, computed from
 * v2_health_samples. Returns null when there is no database or the
 * read fails — the page then says history is unavailable instead of
 * inventing numbers. A history with zero samples is a real result
 * (uptimePercent null, no incidents), not an error: sampling only
 * starts once this code is live.
 */
export async function getHealthHistory(
  db: Pool | null,
  windowDays: number = HEALTH_HISTORY_WINDOW_DAYS,
): Promise<HealthHistory | null> {
  if (!db) return null;
  try {
    const { rows } = await db.query<{ sampled_at: string; status: string }>(
      `SELECT sampled_at, status FROM v2_health_samples
       WHERE sampled_at > now() - ($1 || ' days')::interval
       ORDER BY sampled_at ASC`,
      [String(windowDays)],
    );
    if (rows.length === 0) {
      return {
        windowDays,
        samples: 0,
        uptimePercent: null,
        incidents: [],
        oldestSampleAt: null,
        newestSampleAt: null,
      };
    }
    const healthy = rows.filter((row) => row.status === "healthy").length;
    const uptimePercent = Math.round((healthy / rows.length) * 1000) / 10;
    // Incidents are runs of consecutive degraded samples.
    const incidents: HealthIncident[] = [];
    let current: HealthIncident | null = null;
    for (const row of rows) {
      if (row.status !== "healthy") {
        if (!current) current = { startedAt: row.sampled_at, endedAt: null, samples: 0 };
        current.samples += 1;
        current.endedAt = row.sampled_at;
      } else if (current) {
        incidents.push(current);
        current = null;
      }
    }
    if (current) {
      // The run reaches the newest sample: still open.
      current.endedAt = null;
      incidents.push(current);
    }
    return {
      windowDays,
      samples: rows.length,
      uptimePercent,
      incidents,
      oldestSampleAt: rows[0].sampled_at,
      newestSampleAt: rows[rows.length - 1].sampled_at,
    };
  } catch (error) {
    console.error("[health] history read failed", maskSensitiveInText((error as Error)?.message ?? String(error)));
    return null;
  }
}
