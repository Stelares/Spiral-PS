import { getDictionary } from "@/lib/i18n-server";
import { DEMO_SCORE_BREAKDOWN } from "@/lib/pass";
import { humanityScore, scoreToPct, type HumanityResult } from "@/lib/score";
import {
  explorerLinksFor,
  improvementItems,
  networkHeadroom,
  networkWhy,
  type ImproveItem,
} from "@/lib/score-explain";
import type { Dictionary } from "@/lib/i18n";

// Same "{name}" placeholder fill as DashboardClient: templates keep
// word order per language; values are numbers, never copy.
function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.split(`{${key}}`).join(String(value)),
    template,
  );
}

/**
 * Public score breakdown for a wallet Spiral Pass, rendered inside
 * PassCard (public /p/<code>, /@handle, /pass/<id> and the demo on
 * /pass). Same signals as the owner dashboard breakdown
 * (components/DashboardClient.tsx, "Score breakdown" panel): points
 * per network, breadth + balance bonuses, total, and points remaining
 * to the 50-point seal bar.
 *
 * Honesty rules, same as lib/score.ts: a network that could not be
 * read shows "unavailable" — never as zero activity — and a partial
 * read never lowers the stored score shown on the pass. The live read
 * is served from lib/score.ts's short cache, so it costs no extra RPC
 * round trip when the pass page already refreshed the score.
 *
 * Demo passes have no wallet to read, so they show the
 * clearly-labelled demo breakdown (DEMO_SCORE_BREAKDOWN in
 * lib/pass.ts, sums to the demo score of 92) instead of a live
 * read. Social (Discord-only) passes get a plain explanation
 * instead of a breakdown.
 *
 * Explorer links contain the full wallet address, so they are built
 * only when the signed-in viewer owns the pass. Everyone else gets
 * the masked wallet on the card and nothing here that completes it.
 */
export default async function ScoreBreakdown({
  ownerAddress,
  isOwner = false,
  scorePct,
  method,
  demo = false,
}: {
  ownerAddress: string | null;
  /** Only the owner gets links that contain the full address. */
  isOwner?: boolean;
  /** Score shown on the pass, 0-100 (the stored score). */
  scorePct: number;
  method?: "wallet" | "social";
  demo?: boolean;
}) {
  const dict = await getDictionary();
  const d = dict.passCard;
  if (method === "social") {
    return (
      <section className="pass-score-breakdown" aria-labelledby="score-breakdown-title">
        <h3 id="score-breakdown-title">{d.breakdownTitle}</h3>
        <p className="dash-row-note">{d.breakdownSocial}</p>
      </section>
    );
  }
  // The demo pass has no wallet to read, so it shows the
  // clearly-labelled demo breakdown (DEMO_SCORE_BREAKDOWN, sums to
  // the demo score of 92) instead of a live read. Real wallet
  // passes always show their live breakdown below.
  if (demo) {
    return (
      <BreakdownView scorePct={scorePct} result={DEMO_SCORE_BREAKDOWN} demo dict={dict} evidenceAddress={null} />
    );
  }
  if (!ownerAddress) {
    return (
      <section className="pass-score-breakdown" aria-labelledby="score-breakdown-title">
        <h3 id="score-breakdown-title">{d.breakdownTitle}</h3>
        <p className="dash-row-note">{d.breakdownNoWallet}</p>
      </section>
    );
  }

  const result = await humanityScore(ownerAddress).catch(() => null);
  if (!result || result.checkedNetworks === 0) {
    return (
      <section className="pass-score-breakdown" aria-labelledby="score-breakdown-title">
        <h3 id="score-breakdown-title">{d.breakdownTitle}</h3>
        <p className="dash-row-note">{d.breakdownUnavailable}</p>
      </section>
    );
  }

  return <BreakdownView scorePct={scorePct} result={result} demo={false} dict={dict} evidenceAddress={isOwner ? ownerAddress : null} />;
}

/** Shared breakdown rendering for a live read and for the demo pass. */
function BreakdownView({
  scorePct,
  result,
  demo,
  dict,
  evidenceAddress,
}: {
  scorePct: number;
  result: HumanityResult;
  demo: boolean;
  dict: Dictionary;
  /** Wallet to link to in block explorers; null shows no links. */
  evidenceAddress: string | null;
}) {
  const d = dict.passCard;
  // One lookup per render, not one per signal (was recomputed inside
  // the map below on the branch).
  const evidenceLinks = explorerLinksFor(evidenceAddress, result.breakdown);
  const pointsToSeal = Math.max(0, 50 - scorePct);
  const totalThisRead = scoreToPct(result.score);
  // Same transparency as the owner dashboard (Area 1): why each
  // network scored what it did, and what could still grow the score
  // — derived from this read, never invented. Demo data explains
  // itself the same way; it stays clearly labelled above.
  const improveList = improvementItems({
    breakdown: result.breakdown,
    activeNetworks: result.activeNetworks,
    breadthPoints: result.breadthPoints,
    balancePoints: result.balancePoints,
  });
  const improveText = (item: ImproveItem): string => {
    switch (item.kind) {
      case "network":
        return fill(d.breakdownImproveNetwork, {
          label: item.label,
          n: item.points,
          m: item.maxPoints,
          h: item.headroom,
        });
      case "breadth":
        return fill(d.breakdownImproveBreadth, {
          n: item.breadthPoints,
          a: item.activeNetworks,
          h: item.availablePoints,
        });
      case "balance":
        return fill(d.breakdownImproveBalance, {
          n: item.balancePoints,
          h: item.availablePoints,
        });
    }
  };
  const signalWhy = (signal: HumanityResult["breakdown"][number]): string => {
    const why = networkWhy(signal);
    if (why === "near-cap") {
      return fill(d.breakdownWhyNearCap, { n: networkHeadroom(signal) });
    }
    if (why === "no-activity") return d.breakdownWhyNoActivity;
    if (why === "below-active") return d.breakdownWhyBelowActive;
    return d.breakdownWhyDiminishing;
  };

  return (
    <section className="pass-score-breakdown" aria-labelledby="score-breakdown-title">
      <h3 id="score-breakdown-title">{d.breakdownTitle}</h3>
      <p className="dash-row-note dash-breakdown-intro">
        {demo ? d.breakdownDemoIntro : d.breakdownLiveIntro}{" "}
        {d.breakdownSealNote}
      </p>
      <p className="dash-row-note">{d.breakdownHow}</p>
      {!result.complete ? (
        <p className="dash-row-note">
          {d.breakdownPartialA}
          {result.checkedNetworks}
          {d.breakdownPartialB}
          {result.totalNetworks}
          {d.breakdownPartialC}
        </p>
      ) : null}
      <div className="dash-signals">
        {result.breakdown.map((signal, signalIndex) => (
          <div className="dash-signal" key={signal.id}>
            <div className="dash-signal-head">
              <strong>
                <span className="dash-signal-index mono">0{signalIndex + 1}</span>
                {signal.label}
                {signal.testnet ? <span className="badge dash-testnet-badge">{d.breakdownTestnetBadge}</span> : null}
              </strong>
              <span className="mono">
                {signal.txCount === null
                  ? d.breakdownUnavailableSignal
                  : `${signal.points} / ${signal.maxPoints}${d.breakdownPts}`}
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
            <p className="dash-row-note">
              {signal.txCount === null
                ? [
                    d.breakdownCouldNotRead,
                    signal.error === "timeout"
                      ? d.breakdownErrorTimeout
                      : d.breakdownErrorUnreachable,
                  ].join(" · ")
                : [
                    `${signal.txCount}${signal.txCount === 1 ? d.breakdownTxSingular : d.breakdownTxPlural}`,
                    signal.hasBalance === true
                      ? d.breakdownHoldsBalance
                      : signal.hasBalance === false
                        ? ` · ${d.breakdownNoBalance}`
                        : "",
                    signal.testnet ? d.breakdownTestnet : "",
                    ` · ${signalWhy(signal)}`,
                  ].join("")}
            </p>
          </div>
        ))}
        <div className="dash-signal dash-signal-bonus">
          <div className="dash-signal-head">
            <strong>{d.breakdownBonuses}</strong>
            <span className="mono">+{result.breadthPoints + result.balancePoints}{d.breakdownPts}</span>
          </div>
          <p className="dash-row-note">
            {d.breakdownBonusesTextA}
            {result.breadthPoints}
            {d.breakdownBonusesTextB}
            {result.balancePoints}
            {d.breakdownBonusesTextC}
          </p>
          <p className="dash-row-note">
            {fill(d.breakdownBonusesDetail, {
              n: result.activeNetworks,
              m: result.balancePoints / 2,
            })}
          </p>
        </div>
      </div>
      <div className="dash-improve">
        <h3>{d.breakdownImproveTitle}</h3>
        {improveList.length === 0 ? (
          <p className="dash-row-note">{d.breakdownImproveCeiling}</p>
        ) : (
          <ul>
            {improveList.map((item, index) => (
              <li key={`${item.kind}-${index}`}>{improveText(item)}</li>
            ))}
          </ul>
        )}
      </div>
      <dl className="pass-facts">
        <div>
          <dt>{d.breakdownTotal}</dt>
          <dd>{totalThisRead} / 100</dd>
        </div>
        <div>
          <dt>{d.breakdownPointsToSeal}</dt>
          <dd>
            {pointsToSeal === 0
              ? d.breakdownSealMet
              : `${pointsToSeal}${pointsToSeal === 1 ? d.breakdownPointsSingular : d.breakdownPointsPlural}`}
          </dd>
        </div>
        <div>
          <dt>{d.breakdownNetworks}</dt>
          <dd>
            {result.checkedNetworks} / {result.totalNetworks}
            {!result.complete ? d.breakdownPartialNote : ""}
          </dd>
        </div>
        <div>
          <dt>{d.breakdownThreshold}</dt>
          <dd>{d.breakdownThresholdValue}</dd>
        </div>
      </dl>
      {!demo && evidenceAddress ? (
        <div className="dash-improve">
          <h3>{d.breakdownEvidenceTitle}</h3>
          <ul>
            {result.breakdown.map((signal) => {
              const href = evidenceLinks[signal.id];
              if (!href) return null;
              return (
                <li key={signal.id}>
                  <a href={href} target="_blank" rel="noreferrer">
                    {fill(d.breakdownEvidenceLink, { network: signal.label })}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
