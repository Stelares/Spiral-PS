"use client";

import Image from "next/image";
import ScoreRing from "@/components/ScoreRing";

/**
 * Shared Spiral Pass mock (C1): the inner content of the demo card
 * used by the home hero (HeroPass, static) and the interactive demo
 * (PassDemo, `interactive`). Same mock handle (@demo), same masked
 * wallet (0x742d…f44e), same layout — only the badge, seal/state
 * styling, score, meta note and QR differ, and those come from the
 * `interactive` variant. The wrapper stays with the caller: HeroPass
 * keeps its tilt handlers on `.pass-mock`, PassDemo keeps its
 * `.demo-card` (+ `is-verified`) and slider.
 *
 * The REAL card (components/PassCard.tsx) is deliberately NOT this:
 * it renders a real pass (score, seal state, facts, QR, share) and
 * is reused by PassPageView and /pass — merging a mock into it would
 * blur demo and real.
 */
export default function PassMock({
  interactive = false,
  score,
  verified,
  qrDataUrl,
}: {
  interactive?: boolean;
  /** Humanity score 0–1. */
  score: number;
  /** Whether the seal lights up. Static hero mock is always verified. */
  verified: boolean;
  /** QR data URL — rendered only by the interactive demo. */
  qrDataUrl?: string;
}) {
  return (
    <>
      <div className="pass-mock-top">
        <span className="pass-mock-brand">Spiral Pass</span>
        <span className="badge">{interactive ? "Interactive Demo" : "Demo"}</span>
      </div>
      <Image
        className={
          interactive
            ? `demo-seal${verified ? " seal-breathe" : " seal-dim"}`
            : "pass-mock-seal seal-breathe"
        }
        src="/logo.png"
        alt="Spiral ID seal"
        width={220}
        height={328}
        priority={!interactive}
      />
      <p
        className={
          interactive
            ? `demo-state${verified ? " on" : ""}`
            : "pass-mock-state"
        }
        {...(interactive ? { "aria-live": "polite" as const } : {})}
      >
        <span className="check" aria-hidden="true">✓</span>{" "}
        {verified ? "Verified Human" : "Not verified yet"}
      </p>
      <p className="pass-mock-handle">spiralid.com/@demo</p>
      <div className="pass-mock-foot">
        <ScoreRing score={score} size={92} />
        <div className="pass-mock-meta">
          <span className="mono">0x742d…f44e</span>
          <p>
            {interactive
              ? "Demo wallet. No real person behind this pass."
              : "Humanity score, computed on our server."}
          </p>
        </div>
      </div>
      {interactive && qrDataUrl ? (
        <div className="demo-qr">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qrDataUrl} alt="QR code linking to the demo Spiral Pass" width={104} height={104} />
          <p>Scan it — it opens the demo pass.</p>
        </div>
      ) : null}
    </>
  );
}
