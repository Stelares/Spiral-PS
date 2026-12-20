"use client";

import { useRef, type PointerEvent } from "react";
import PassMock from "@/components/PassMock";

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
      <PassMock score={0.92} verified />
    </div>
  );
}
