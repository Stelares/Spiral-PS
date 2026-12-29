import ScoreRing from "../ScoreRing";
import {
  improvementItems,
  networkHeadroom,
  networkWhy,
  type ImproveItem,
} from "@/lib/score-explain";
import type { DashTools, NetworkSignal, PassInfo } from "./types";
import { Panel, Spinner, fill } from "./ui";

export default function ScoreSection({
  tools,
  pass,
  scorePct,
  verifiedHuman,
  missingLabels,
  onRecheck,
}: {
  tools: DashTools;
  pass: PassInfo;
  scorePct: number;
  verifiedHuman: boolean;
  missingLabels: string[];
  onRecheck: () => void;
}) {
  const d = tools.dict.dashboard;
  const s = d.scorePanel;
  const { busy } = tools;
  const breakdown = pass.breakdown ?? [];
  const pointsMissing = Math.max(0, 50 - scorePct);
  // Area 1 — score transparency: actionable guidance derived from
  // the actual breakdown (lib/score-explain.ts), never invented.
  const improveList = improvementItems({
    breakdown,
    activeNetworks: pass.activeNetworks ?? 0,
    breadthPoints: pass.breadthPoints ?? 0,
    balancePoints: pass.balancePoints ?? 0,
  });
  const improveText = (item: ImproveItem): string => {
    switch (item.kind) {
      case "network":
        return fill(s.improveNetwork, { label: item.label, n: item.points, m: item.maxPoints, h: item.headroom });
      case "breadth":
        return fill(s.improveBreadth, { n: item.breadthPoints, a: item.activeNetworks, h: item.availablePoints });
      case "balance":
        return fill(s.improveBalance, { n: item.balancePoints, h: item.availablePoints });
    }
  };
  // Why one network scored what it did, from its visible numbers.
  const signalWhy = (signal: NetworkSignal): string => {
    const why = networkWhy(signal);
    const headroom = networkHeadroom(signal);
    if (why === "near-cap") return headroom > 0 ? fill(s.whyNearCap, { n: headroom }) : s.whyAtCap;
    if (why === "no-activity") return s.whyNoActivity;
    if (why === "below-active") return s.whyBelowActive;
    return s.whyDiminishing;
  };
  const signalDetail = (signal: NetworkSignal): string =>
    (signal.txCount === null
      ? [
          s.signalUnavailableDetail,
          signal.error === "timeout" ? s.signalErrorTimeout : s.signalErrorUnreachable,
        ]
      : [
          fill(signal.txCount === 1 ? s.txSentOne : s.txSentOther, { n: signal.txCount }),
          signal.hasBalance === true ? s.holdsBalance : signal.hasBalance === false ? s.noBalance : null,
          signal.testnet ? s.testnetWeight : null,
          signalWhy(signal),
        ]
    )
      .filter((part): part is string => part !== null)
      .join(" · ");

  return (
    <>
      <Panel
        title={s.summaryTitle}
        aside={
          <button
            type="button"
            className="btn btn-primary btn-sm dash-mini"
            disabled={busy !== null}
            onClick={onRecheck}
          >
            <Spinner on={busy === "recheck"} />
            {d.overview.recheckScore}
          </button>
        }
      >
        <div className="dash-score-summary">
          <ScoreRing score={pass.score} size={104} ariaLabel={fill(d.scoreAria, { n: scorePct })} />
          <dl className="pass-facts dash-facts">
            <div>
              <dt>{d.noPass.sealThreshold}</dt>
              <dd>{d.noPass.sealThresholdValue}</dd>
            </div>
            <div>
              <dt>{d.noPass.stillNeeded}</dt>
              <dd>
                {verifiedHuman
                  ? s.stillNeededSealActive
                  : missingLabels.length > 0
                    ? missingLabels.join(", ")
                    : fill(pointsMissing === 1 ? s.pointsOne : s.pointsOther, { n: pointsMissing })}
              </dd>
            </div>
            <div>
              <dt>{s.networksRead}</dt>
              <dd>
                {pass.checkedNetworks ?? "—"} / {pass.totalNetworks ?? "—"}
                {pass.scoreComplete === false ? s.networksReadPartial : ""}
              </dd>
            </div>
            <div>
              <dt>{d.overview.lastChecked}</dt>
              <dd>{tools.formatDate(pass.scoreUpdatedAt) ?? "—"}</dd>
            </div>
          </dl>
        </div>
        <p className="dash-row-note">{pass.needsRevalidation ? s.scoreStale : s.scoreFresh}</p>
      </Panel>

      <Panel title={s.networksTitle}>
        {breakdown.length === 0 ? (
          <p className="dash-row-note">{s.signalsUnavailable}</p>
        ) : (
          <div className="dash-signals">
            {breakdown.map((signal) => {
              const href = pass.explorerLinks?.[signal.id];
              return (
                <div className="dash-signal" key={signal.id}>
                  <div className="dash-signal-head">
                    <strong>
                      {signal.label}
                      {signal.testnet ? <span className="badge dash-testnet-badge">{s.testnetBadge}</span> : null}
                    </strong>
                    <span className="mono">
                      {signal.txCount === null
                        ? s.signalUnavailable
                        : fill(s.signalPoints, { n: signal.points, m: signal.maxPoints })}
                    </span>
                  </div>
                  <div className="pass-bar" role="presentation">
                    <div
                      className="pass-bar-fill"
                      style={{
                        width: `${signal.maxPoints ? Math.min(100, (signal.points / signal.maxPoints) * 100) : 0}%`,
                      }}
                    />
                  </div>
                  <p className="dash-row-note">{signalDetail(signal)}</p>
                  {href ? (
                    <a className="dash-signal-link" href={href} target="_blank" rel="noreferrer">
                      {fill(s.evidenceLink, { network: signal.label })} ↗
                    </a>
                  ) : null}
                </div>
              );
            })}
            <div className="dash-signal dash-signal-bonus">
              <div className="dash-signal-head">
                <strong>{s.bonuses}</strong>
                <span className="mono">
                  {fill(s.bonusPoints, { n: (pass.breadthPoints ?? 0) + (pass.balancePoints ?? 0) })}
                </span>
              </div>
              <p className="dash-row-note">
                {fill(s.bonusDetail, {
                  a: pass.breadthPoints ?? 0,
                  b: pass.balancePoints ?? 0,
                  n: pass.activeNetworks ?? 0,
                })}
              </p>
            </div>
          </div>
        )}
      </Panel>

      {breakdown.length > 0 ? (
        <Panel title={s.improveTitle}>
          {improveList.length === 0 ? (
            <p className="dash-row-note">{s.improveCeiling}</p>
          ) : (
            <ul className="dash-bullets">
              {improveList.map((item, index) => (
                <li key={`${item.kind}-${index}`}>{improveText(item)}</li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}

      <details className="card dash-card dash-block dash-details">
        <summary>{s.howTitle}</summary>
        <p>{s.intro}</p>
        <p>{s.howFormula}</p>
        <ul className="dash-bullets">
          <li>{s.howCaps}</li>
          <li>{s.howBreadth}</li>
          <li>{s.howBalance}</li>
        </ul>
        <p>{s.howHonesty}</p>
      </details>
    </>
  );
}
