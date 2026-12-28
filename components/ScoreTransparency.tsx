import type { Dictionary } from "@/lib/i18n";
import {
  BALANCE_POINTS_CAP,
  BALANCE_POINTS_PER_NETWORK,
  BREADTH_POINTS,
  SCORE_NETWORK_WEIGHTS,
  improveHints,
  type ImproveHintId,
  type TransparentSignal,
} from "@/lib/score-transparency";

export interface FundingClusterView {
  known: boolean;
  firstFunderHash: string | null;
  clusterSize: number;
  risk: "low" | "medium" | "high" | null;
  flagged: boolean;
  adjustmentPoints: number;
  adjustedScore: number;
  reason: string;
}

function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.split(`{${key}}`).join(String(value)),
    template,
  );
}

function hintText(id: ImproveHintId, dict: Dictionary): string {
  return dict.dashboard.scoreTransparency.hints[id];
}

/**
 * Weights, on-chain evidence links, improvement guidance, and the
 * funding-cluster signal. Shared by the owner dashboard and the
 * public pass breakdown. Copy comes from the dictionary.
 */
export default function ScoreTransparency({
  dict,
  scorePct,
  breakdown,
  activeNetworks,
  breadthPoints,
  balancePoints,
  complete,
  explorerLinks,
  fundingCluster,
  showCluster = false,
}: {
  dict: Dictionary;
  scorePct: number;
  breakdown: readonly TransparentSignal[];
  activeNetworks?: number;
  breadthPoints?: number;
  balancePoints?: number;
  complete?: boolean;
  explorerLinks?: Record<string, string>;
  /** Owner dashboard only. Omit on the public pass. */
  fundingCluster?: FundingClusterView | null;
  showCluster?: boolean;
}) {
  const t = dict.dashboard.scoreTransparency;
  const hints = improveHints({
    scorePct,
    breakdown,
    activeNetworks,
    breadthPoints,
    balancePoints,
    complete,
  });

  return (
    <div className="score-transparency">
      <section className="score-transparency-block" aria-labelledby="score-weights-title">
        <h3 id="score-weights-title">{t.weightsTitle}</h3>
        <p className="dash-row-note">{t.weightsIntro}</p>
        <div className="score-weights-table-wrap">
          <table className="score-weights-table">
            <thead>
              <tr>
                <th scope="col">{t.colNetwork}</th>
                <th scope="col">{t.colCap}</th>
                <th scope="col">{t.colScale}</th>
                <th scope="col">{t.colEarned}</th>
              </tr>
            </thead>
            <tbody>
              {SCORE_NETWORK_WEIGHTS.map((weight) => {
                const signal = breakdown.find((s) => s.id === weight.id);
                return (
                  <tr key={weight.id}>
                    <th scope="row">
                      {weight.label}
                      {weight.testnet ? ` · ${t.testnet}` : ""}
                    </th>
                    <td className="mono">{weight.cap}</td>
                    <td className="mono">{weight.scale}</td>
                    <td className="mono">
                      {signal?.txCount === null || signal === undefined
                        ? t.unavailable
                        : `${signal.points} / ${weight.cap}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="dash-row-note">
          {fill(t.bonusWeights, {
            breadth: BREADTH_POINTS.filter((n) => n > 0).join(" / "),
            perBalance: BALANCE_POINTS_PER_NETWORK,
            balanceCap: BALANCE_POINTS_CAP,
            breadthEarned: breadthPoints ?? 0,
            balanceEarned: balancePoints ?? 0,
          })}
        </p>
        <p className="dash-row-note">{t.formula}</p>
      </section>

      {explorerLinks && Object.keys(explorerLinks).length > 0 ? (
        <section className="score-transparency-block" aria-labelledby="score-evidence-title">
          <h3 id="score-evidence-title">{t.evidenceTitle}</h3>
          <p className="dash-row-note">{t.evidenceIntro}</p>
          <ul className="score-evidence-list">
            {breakdown.map((signal) => {
              const href = explorerLinks[signal.id];
              if (!href) return null;
              return (
                <li key={signal.id}>
                  <a href={href} target="_blank" rel="noreferrer">
                    {fill(t.evidenceLink, { network: signal.label })}
                  </a>
                  <span className="dash-row-note">
                    {signal.txCount === null
                      ? t.unavailable
                      : fill(t.evidenceDetail, {
                          n: signal.txCount,
                          balance: signal.hasBalance ? t.holdsBalance : t.noBalance,
                        })}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="score-transparency-block" aria-labelledby="score-improve-title">
        <h3 id="score-improve-title">{t.improveTitle}</h3>
        <ol className="score-improve-list">
          {hints.map((hint) => (
            <li key={hint.id}>{hintText(hint.id, dict)}</li>
          ))}
        </ol>
      </section>

      {showCluster ? (
        <section className="score-transparency-block" aria-labelledby="score-cluster-title">
          <h3 id="score-cluster-title">{t.clusterTitle}</h3>
          {!fundingCluster || !fundingCluster.known ? (
            <p className="dash-row-note">{t.clusterUnknown}</p>
          ) : fundingCluster.flagged ? (
            <>
              <p className="dash-row-note">
                {fill(t.clusterFlagged, {
                  size: fundingCluster.clusterSize,
                  risk: fundingCluster.risk ?? "low",
                  adjustment: fundingCluster.adjustmentPoints,
                })}
              </p>
              <p className="dash-row-note">{t.clusterCaveat}</p>
              {fundingCluster.adjustmentPoints > 0 ? (
                <p className="dash-row-note">
                  {fill(t.clusterAdjusted, {
                    score: Math.round(fundingCluster.adjustedScore * 100),
                    adjustment: fundingCluster.adjustmentPoints,
                  })}
                </p>
              ) : (
                <p className="dash-row-note">{t.clusterNoPenalty}</p>
              )}
            </>
          ) : (
            <p className="dash-row-note">
              {fill(t.clusterClear, { size: fundingCluster.clusterSize })}
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}
