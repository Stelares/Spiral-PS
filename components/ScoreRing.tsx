/** Humanity score ring (SVG). Purely presentational. */
export default function ScoreRing({
  score,
  size = 118,
  label = "Humanity Score",
  ariaLabel,
}: {
  score: number;
  size?: number;
  label?: string;
  /** Full localized label; replaces the English "{label}: n out of 100". */
  ariaLabel?: string;
}) {
  const pct = Math.round(Math.max(0, Math.min(1, score)) * 100);
  const stroke = Math.max(6, Math.round(size * 0.07));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div
      className="score-ring"
      style={{ width: size, height: size }}
      role="img"
      aria-label={ariaLabel ?? `${label}: ${pct} out of 100`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="ring-bg" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
        <circle
          className="ring-fg"
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeDasharray={c}
          strokeDashoffset={c - (pct / 100) * c}
        />
      </svg>
      <div className="score-ring-center" aria-hidden="true">
        <b>{pct}</b>
        <small>/ 100</small>
      </div>
    </div>
  );
}
