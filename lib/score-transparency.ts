/**
 * Score-transparency helpers for the dashboard and the public pass.
 * Pure, client-safe: no RPC, no DB, no viem.
 *
 * The UI uses these to explain *why* a score is what it is and what
 * the owner can do next. Copy lives in the i18n dictionaries; this
 * module only decides which guidance keys apply.
 */

import {
  ACTIVE_TX_THRESHOLD,
  BALANCE_POINTS_CAP,
  BALANCE_POINTS_PER_NETWORK,
  BREADTH_POINTS,
  SCORE_NETWORK_WEIGHTS,
  SEAL_SCORE_POINTS,
  explorerAddressUrl,
  networkWeight,
} from "./score-weights";

export {
  ACTIVE_TX_THRESHOLD,
  BALANCE_POINTS_CAP,
  BALANCE_POINTS_PER_NETWORK,
  BREADTH_POINTS,
  SCORE_NETWORK_WEIGHTS,
  SEAL_SCORE_POINTS,
  explorerAddressUrl,
  networkWeight,
};

export interface TransparentSignal {
  id: string;
  label: string;
  testnet: boolean;
  txCount: number | null;
  hasBalance: boolean | null;
  points: number;
  maxPoints: number;
}

export interface TransparentScoreInput {
  scorePct: number;
  breakdown: readonly TransparentSignal[];
  activeNetworks?: number;
  breadthPoints?: number;
  balancePoints?: number;
  complete?: boolean;
}

export type ImproveHintId =
  | "ethereum-activity"
  | "second-mainnet"
  | "hold-balance"
  | "avoid-testnet-only"
  | "recheck"
  | "human-check"
  | "wallet-age"
  | "seal-met";

export interface ImproveHint {
  id: ImproveHintId;
  /** Networks this hint is about, when relevant. */
  networkIds: string[];
}

/**
 * Actionable next steps, most useful first. Never invents a path
 * that the engine does not actually reward.
 */
export function improveHints(input: TransparentScoreInput): ImproveHint[] {
  const hints: ImproveHint[] = [];
  const byId = new Map(input.breakdown.map((s) => [s.id, s]));
  const eth = byId.get("ethereum");
  const mainnets = input.breakdown.filter((s) => !s.testnet);
  const active =
    input.activeNetworks ??
    mainnets.filter((s) => (s.txCount ?? 0) >= ACTIVE_TX_THRESHOLD).length;
  const unread = input.breakdown.filter((s) => s.txCount === null);
  const testnet = byId.get("polygon-amoy");
  const mainnetTx = mainnets.reduce((sum, s) => sum + (s.txCount ?? 0), 0);

  if (unread.length > 0 || input.complete === false) {
    hints.push({ id: "recheck", networkIds: unread.map((s) => s.id) });
  }
  if (!eth || eth.txCount === null || eth.txCount < 8 || eth.points < eth.maxPoints * 0.5) {
    hints.push({ id: "ethereum-activity", networkIds: ["ethereum"] });
  }
  if (active < 2) {
    const idle = mainnets
      .filter((s) => s.id !== "ethereum" && (s.txCount ?? 0) < ACTIVE_TX_THRESHOLD)
      .map((s) => s.id);
    hints.push({ id: "second-mainnet", networkIds: idle });
  }
  const held = mainnets.filter((s) => s.hasBalance === true).length;
  if (held * BALANCE_POINTS_PER_NETWORK < BALANCE_POINTS_CAP) {
    hints.push({
      id: "hold-balance",
      networkIds: mainnets.filter((s) => s.hasBalance !== true).map((s) => s.id),
    });
  }
  if ((testnet?.txCount ?? 0) > 0 && mainnetTx < ACTIVE_TX_THRESHOLD) {
    hints.push({ id: "avoid-testnet-only", networkIds: ["polygon-amoy"] });
  }
  if (input.scorePct < SEAL_SCORE_POINTS) {
    hints.push({ id: "human-check", networkIds: [] });
    hints.push({ id: "wallet-age", networkIds: [] });
  } else {
    hints.push({ id: "human-check", networkIds: [] });
    hints.push({ id: "wallet-age", networkIds: [] });
  }
  if (hints.length === 0) hints.push({ id: "seal-met", networkIds: [] });
  return hints;
}

/** Explorer links for every readable network, keyed by network id. */
export function explorerLinksFor(
  address: string | null | undefined,
  breakdown: readonly { id: string }[],
): Record<string, string> {
  if (!address) return {};
  const out: Record<string, string> = {};
  for (const signal of breakdown) {
    const url = explorerAddressUrl(signal.id, address);
    if (url) out[signal.id] = url;
  }
  return out;
}

/** Max breadth bonus the engine can award. */
export const MAX_BREADTH_POINTS = BREADTH_POINTS[BREADTH_POINTS.length - 1];
