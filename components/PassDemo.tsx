"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import PassMock from "@/components/PassMock";

// Seal bar, in points (0-100). Mirrors lib/score.ts VERIFIED_THRESHOLD
// (0.5 -> 50) as a literal on purpose: importing lib/score.ts from a
// client component pulls viem into the browser bundle (~144 KB dead
// code on first load of /, /verify, /dashboard, /explorer — proven by
// the 2026-12-20 build; tree-shaking does not drop it). Same documented
// mirror as lib/zk-prove.ts. If lib/score.ts ever splits its pure
// constants out of the viem module, import from there instead.
const THRESHOLD = 50;

/**
 * Interactive Spiral Pass demo. Drag the score and watch the seal light up
 * past the threshold. Demo data only — nothing here is a real person.
 */
export default function PassDemo({ qrDataUrl }: { qrDataUrl: string }) {
  const [score, setScore] = useState(24);
  const [touched, setTouched] = useState(false);
  const raf = useRef<number | null>(null);
  const verified = score >= THRESHOLD;

  // Gentle intro animation until the visitor takes over.
  useEffect(() => {
    if (touched) return;
    const start = performance.now();
    const from = 24;
    const to = 92;
    const duration = 2600;
    const tick = (now: number) => {
      const t = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      setScore(Math.round(from + (to - from) * eased));
      if (t < 1) raf.current = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            setScore(92);
          } else {
            raf.current = requestAnimationFrame(tick);
          }
          io.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    const el = document.getElementById("pass-demo");
    if (el) io.observe(el);
    return () => {
      io.disconnect();
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [touched]);

  return (
    <div className="demo-grid" id="pass-demo">
      <div className={`demo-card${verified ? " is-verified" : ""}`}>
        <PassMock interactive score={score / 100} verified={verified} qrDataUrl={qrDataUrl} />
      </div>

      <div className="demo-controls">
        <h3>Try the seal yourself</h3>
        <p>
          Your humanity score is computed on our server from on-chain
          activity. Reach <strong>{THRESHOLD}</strong> and the seal lights up
          in this demo — a real seal also needs a fresh human check and a
          wallet active 90+ days. Drag the score and see the moment it happens.
        </p>
        <label className="demo-label" htmlFor="demo-score">
          Humanity score <span className="mono">{score} / 100</span>
        </label>
        <input
          id="demo-score"
          className="demo-range"
          type="range"
          min={0}
          max={100}
          value={score}
          onChange={(e) => {
            setTouched(true);
            setScore(Number(e.target.value));
          }}
          aria-describedby="demo-threshold"
        />
        <div className="demo-scale" aria-hidden="true">
          <span>0</span>
          <span className="demo-threshold-mark">Seal at {THRESHOLD}</span>
          <span>100</span>
        </div>
        <p className="small" id="demo-threshold">
          {verified
            ? "Seal earned. This is what communities check before letting you in."
            : "Below the threshold, the seal stays dark — bots and fresh wallets land here."}
        </p>
        <div className="btn-row">
          <Link className="btn btn-primary" href="/verify">Get Your Real Score</Link>
          <Link className="btn btn-outline" href="/@demo">Open the Demo Pass</Link>
        </div>
      </div>
    </div>
  );
}
