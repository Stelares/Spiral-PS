import { DEMO_SCORE_BREAKDOWN } from "@/lib/pass";
import { humanityScore, scoreToPct, type HumanityResult } from "@/lib/score";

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
  if (method === "social") {
    return (
      <section className="pass-score-breakdown" aria-labelledby="score-breakdown-title">
        <h3 id="score-breakdown-title">Score breakdown</h3>
        <p className="dash-row-note">
          Community Verified passes are scored from Discord signals, not
          on-chain networks, so there is no per-network breakdown for this
          pass. Wallet passes show theirs below the score.
        </p>
      </section>
    );
  }
  // The demo pass has no wallet to read, so it shows the
  // clearly-labelled demo breakdown (DEMO_SCORE_BREAKDOWN, sums to
  // the demo score of 92) instead of a live read. Real wallet
  // passes always show their live breakdown below.
  if (demo) {
    return (
      <BreakdownView scorePct={scorePct} result={DEMO_SCORE_BREAKDOWN} demo />
    );
  }
  if (!ownerAddress) {
    return (
      <section className="pass-score-breakdown" aria-labelledby="score-breakdown-title">
        <h3 id="score-breakdown-title">Score breakdown</h3>
        <p className="dash-row-note">
          No wallet is linked to this pass, so there is no per-network breakdown to show.
        </p>
      </section>
    );
  }

  const result = await humanityScore(ownerAddress).catch(() => null);
  if (!result || result.checkedNetworks === 0) {
    return (
      <section className="pass-score-breakdown" aria-labelledby="score-breakdown-title">
        <h3 id="score-breakdown-title">Score breakdown</h3>
        <p className="dash-row-note">
          Network signals are unavailable right now — the stored score above
          is shown. Recheck in a moment.
        </p>
      </section>
    );
  }

  return <BreakdownView scorePct={scorePct} result={result} demo={false} />;
}

/** Shared breakdown rendering for a live read and for the demo pass. */
function BreakdownView({
  scorePct,
  result,
  demo,
}: {
  scorePct: number;
  result: HumanityResult;
  demo: boolean;
}) {
  const pointsToSeal = Math.max(0, 50 - scorePct);
  const totalThisRead = scoreToPct(result.score);

  return (
    <section className="pass-score-breakdown" aria-labelledby="score-breakdown-title">
      <h3 id="score-breakdown-title">Score breakdown</h3>
      <p className="dash-row-note dash-breakdown-intro">
        {demo
          ? "Demo data — an illustrative breakdown for the demo pass, not a real wallet read. It sums to the demo score of 92."
          : "Server-computed from real on-chain activity. Caps per network stop farming; testnet is worth little."}{" "}
        The score is one part of the Verified Human seal — it also needs a
        fresh human check and a wallet active 90+ days.
      </p>
      {!result.complete ? (
        <p className="dash-row-note">
          Partial read — {result.checkedNetworks} of {result.totalNetworks}{" "}
          networks answered. A partial read never lowers the stored score.
        </p>
      ) : null}
      <div className="dash-signals">
        {result.breakdown.map((signal, signalIndex) => (
          <div className="dash-signal" key={signal.id}>
            <div className="dash-signal-head">
              <strong>
                <span className="dash-signal-index mono">0{signalIndex + 1}</span>
                {signal.label}
                {signal.testnet ? <span className="badge dash-testnet-badge">Testnet</span> : null}
              </strong>
              <span className="mono">
                {signal.txCount === null
                  ? "unavailable"
                  : `${signal.points} / ${signal.maxPoints} pts`}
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
                ? "Could not be read just now — it never counts against you."
                : `${signal.txCount} transaction${signal.txCount === 1 ? "" : "s"} sent${signal.hasBalance ? " · holds a balance" : ""}${signal.testnet ? " · testnet, small weight" : ""}`}
            </p>
          </div>
        ))}
        <div className="dash-signal dash-signal-bonus">
          <div className="dash-signal-head">
            <strong>Bonuses</strong>
            <span className="mono">+{result.breadthPoints + result.balancePoints} pts</span>
          </div>
          <p className="dash-row-note">
            Multi-network activity +{result.breadthPoints} pts · native
            balances +{result.balancePoints} pts
          </p>
        </div>
      </div>
      <dl className="pass-facts">
        <div>
          <dt>Total this read</dt>
          <dd>{totalThisRead} / 100</dd>
        </div>
        <div>
          <dt>Points to the seal</dt>
          <dd>
            {pointsToSeal === 0
              ? "0 — score bar met"
              : `${pointsToSeal} point${pointsToSeal === 1 ? "" : "s"} to 50`}
          </dd>
        </div>
        <div>
          <dt>Networks read</dt>
          <dd>
            {result.checkedNetworks} / {result.totalNetworks}
            {!result.complete ? " · partial, stored score protected" : ""}
          </dd>
        </div>
        <div>
          <dt>Seal threshold</dt>
          <dd>50 / 100 points + human check + 90-day wallet</dd>
        </div>
      </dl>
    </section>
  );
}
