import ScoreTransparency from "@/components/ScoreTransparency";
import { getDictionary } from "@/lib/i18n-server";
import { DEMO_SCORE_BREAKDOWN } from "@/lib/pass";
import { humanityScore, scoreToPct, type HumanityResult } from "@/lib/score";
import { explorerLinksFor } from "@/lib/score-transparency";
import type { Dictionary } from "@/lib/i18n";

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
 */
export default async function ScoreBreakdown({
  ownerAddress,
  scorePct,
  method,
  demo = false,
}: {
  ownerAddress: string | null;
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
      <BreakdownView scorePct={scorePct} result={DEMO_SCORE_BREAKDOWN} demo dict={dict} ownerAddress={null} />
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

  return (
    <BreakdownView
      scorePct={scorePct}
      result={result}
      demo={false}
      dict={dict}
      ownerAddress={ownerAddress}
    />
  );
}

/** Shared breakdown rendering for a live read and for the demo pass. */
function BreakdownView({
  scorePct,
  result,
  demo,
  dict,
  ownerAddress,
}: {
  scorePct: number;
  result: HumanityResult;
  demo: boolean;
  dict: Dictionary;
  ownerAddress: string | null;
}) {
  const d = dict.passCard;
  const pointsToSeal = Math.max(0, 50 - scorePct);
  const totalThisRead = scoreToPct(result.score);

  return (
    <section className="pass-score-breakdown" aria-labelledby="score-breakdown-title">
      <h3 id="score-breakdown-title">{d.breakdownTitle}</h3>
      <p className="dash-row-note dash-breakdown-intro">
        {demo ? d.breakdownDemoIntro : d.breakdownLiveIntro}{" "}
        {d.breakdownSealNote}
      </p>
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
                ? d.breakdownCouldNotRead
                : `${signal.txCount}${signal.txCount === 1 ? d.breakdownTxSingular : d.breakdownTxPlural}${signal.hasBalance ? d.breakdownHoldsBalance : ""}${signal.testnet ? d.breakdownTestnet : ""}`}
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
        </div>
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
      <ScoreTransparency
        dict={dict}
        scorePct={scorePct}
        breakdown={result.breakdown}
        activeNetworks={result.activeNetworks}
        breadthPoints={result.breadthPoints}
        balancePoints={result.balancePoints}
        complete={result.complete}
        explorerLinks={demo ? undefined : explorerLinksFor(ownerAddress, result.breakdown)}
      />
    </section>
  );
}
