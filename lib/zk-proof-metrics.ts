/**
 * Anonymous ZK proving-latency aggregates (audit 2026-12-28 §9).
 *
 * In-memory rolling window per instance: the last 200 reported
 * durations + counters. No PII is ever recorded — the beacon from
 * lib/zk-prove.ts carries only { ms, ok }. Serverless instances
 * keep separate windows, so the aggregates are approximate by
 * design; the window is big enough to show p50/p95 and the failure
 * rate, small enough that a spam burst cannot grow memory (200
 * numbers, capped, plus two counters).
 */
const WINDOW = 200;
const samples: number[] = [];
let total = 0;
let failures = 0;

export function recordZkProofSample(ms: number, ok: boolean): void {
  total += 1;
  if (!ok) failures += 1;
  samples.push(ms);
  if (samples.length > WINDOW) samples.shift();
}

export interface ZkProofStats {
  /** Reports in the current window (at most 200). */
  count: number;
  /** Reports since this instance started. */
  total: number;
  /** Failed proofs since this instance started. */
  failures: number;
  failureRate: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
}

export function zkProofStats(): ZkProofStats {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p: number): number | null =>
    sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return {
    count: samples.length,
    total,
    failures,
    failureRate: total === 0 ? null : failures / total,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
  };
}
