"use client";

import Image from "next/image";
import { useRef, type PointerEvent } from "react";
import ScoreRing from "@/components/ScoreRing";

/** Hero Spiral Pass mock with a subtle 3D tilt on desktop pointers. */
export default function HeroPass() {
  const ref = useRef<HTMLDivElement>(null);

  function onMove(e: PointerEvent<HTMLDivElement>) {
    const el = ref.current;
    if (!el || e.pointerType !== "mouse") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const rect = el.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    el.style.transform = `perspective(900px) rotateY(${(x * 10).toFixed(2)}deg) rotateX(${(-y * 8).toFixed(2)}deg) translateY(-4px)`;
    el.style.setProperty("--shine-x", `${((x + 0.5) * 100).toFixed(1)}%`);
    el.style.setProperty("--shine-y", `${((y + 0.5) * 100).toFixed(1)}%`);
  }

  function onLeave() {
    const el = ref.current;
    if (el) el.style.transform = "";
  }

  return (
    <div
      ref={ref}
      className="pass-mock tilt"
      aria-label="Example Spiral Pass"
      onPointerMove={onMove}
      onPointerLeave={onLeave}
    >
      <div className="pass-mock-top">
        <span className="pass-mock-brand">Spiral Pass</span>
        <span className="badge">Demo</span>
      </div>
      <Image
        className="pass-mock-seal seal-breathe"
        src="/logo.png"
        alt="Spiral ID seal"
        width={220}
        height={328}
        priority
      />
      <p className="pass-mock-state">
        <span className="check" aria-hidden="true">✓</span> Verified Human
      </p>
      <p className="pass-mock-handle">spiralid.com/@demo</p>
      <div className="pass-mock-foot">
        <ScoreRing score={0.92} size={92} />
        <div className="pass-mock-meta">
          <span className="mono">0x742d…f44e</span>
          <p>Humanity score, computed on our server.</p>
        </div>
      </div>
    </div>
  );
}
