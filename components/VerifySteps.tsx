"use client";

import { useEffect, useState } from "react";
import type { Dictionary } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

/**
 * Mobile-only 3-step progress for /verify (Area 3): 1 choose a
 * method → 2 verify → 3 done. Coarser than VerifyFlow's own
 * Connect/Sign/Score/Seal steps — this is the page-level "where
 * am I" for a small screen, where the two cards plus the Discord
 * section otherwise read as one long scroll with no sense of
 * progress.
 *
 * State comes from the real session (/api/auth/session), the same
 * source the dashboard reads: signed in = step 1 done; a pass, a
 * passed human check or a community verification = done. Until
 * the fetch answers, the signed-in prop alone decides (step 1
 * done, step 2 active) — never a wrong "done". The human-check
 * section dispatches `spiralid:verified` when it passes, so the
 * indicator flips to done without a reload.
 *
 * Desktop never sees this (CSS: display:none above 640px).
 */
export default function VerifySteps({ dict = en, signedIn }: { dict?: Dictionary; signedIn: boolean }) {
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    const onVerified = () => {
      if (!cancelled) setVerified(true);
    };
    window.addEventListener("spiralid:verified", onVerified);
    fetch("/api/auth/session", { signal: AbortSignal.timeout(20_000) })
      .then((res) => res.json().catch(() => null))
      .then((json) => {
        if (cancelled) return;
        const state = json?.data?.session?.verification?.state as string | undefined;
        const hasPass = json?.data?.pass !== null && json?.data?.pass !== undefined;
        setVerified(
          hasPass || (state !== undefined && state !== "account" && state !== "wallet-linked"),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      window.removeEventListener("spiralid:verified", onVerified);
    };
  }, [signedIn]);

  const labels = dict.verifyFlow.mobileSteps;
  // Step index: 0 = choose a method, 1 = verify, 2 = done.
  // 3 means every step is done.
  const activeStep = verified ? 3 : signedIn ? 1 : 0;
  return (
    <ol className="flow-steps verify-steps" aria-label={dict.verifyFlow.mobileStepsAria}>
      {labels.map((label, i) => {
        const cls = i < activeStep ? "done" : i === activeStep ? "active" : "";
        return (
          <li key={label} className={cls} aria-current={i === activeStep ? "step" : undefined}>
            {label}
          </li>
        );
      })}
    </ol>
  );
}
