"use client";

import { useState } from "react";
import Link from "next/link";
import { formatDateShortForLocale } from "@/lib/date";
import type { Dictionary, Locale } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

/**
 * Explorer lookup — client-side, read-only. Queries the existing
 * public GET /api/verify/:id, so the privacy rule is the API's own:
 * public passes render, private passes answer 404 (shown as "not
 * found", exactly like a missing pass — never "private"). Nothing
 * here ever asks for a wallet signature or a session.
 *
 * Deliberately imports nothing from @/lib: those modules pull in
 * the database driver, which cannot ship to the browser. The pass
 * URL comes from the API response itself.
 */

interface PublicPassResult {
  id: string;
  handle: string | null;
  shortCode: string | null;
  score: number;
  isVerified: boolean;
  verifiedHuman: boolean;
  method: "wallet" | "social";
  communityVerified: boolean;
  /** Same value as communityVerified — the API names it that way;
   *  the component reads it as socialSealed. */
  socialSealed?: boolean;
  wallet: string | null;
  memberSince: string | null;
  passUrl: string;
}

/**
 * The seal label for a pass the public API returned. The wallet
 * branch uses `verifiedHuman` (the new bar: score 50+ AND a fresh
 * human check AND a wallet active 90+ days), never `isVerified` —
 * the legacy score seal alone must not render "Verified Human"
 * (same P1 rule as components/PassCard.tsx). A social pass shows
 * Community Verified only when sealed.
 */
export function explorerSealLabel(
  pass: {
    method: "wallet" | "social";
    verifiedHuman: boolean;
    communityVerified: boolean;
  },
  d: Dictionary["explorer"] = en.explorer,
): string {
  if (pass.method === "social") {
    return pass.communityVerified ? d.statCommunityVerified : d.inProgress;
  }
  return pass.verifiedHuman ? d.statVerifiedHuman : d.inProgress;
}

export default function ExplorerLookup({
  dict = en,
  locale = "en",
}: {
  dict?: Dictionary;
  locale?: Locale;
}) {
  const d = dict.explorer;
  const [query, setQuery] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "found" | "not-found" | "error">("idle");
  const [pass, setPass] = useState<PublicPassResult | null>(null);

  async function lookup() {
    const id = query.trim();
    if (!id.replace(/^@/, "")) return;
    setState("loading");
    setPass(null);
    try {
      const res = await fetch(`/api/verify/${encodeURIComponent(id)}`);
      if (res.status === 404) {
        setState("not-found");
        return;
      }
      if (!res.ok) {
        setState("error");
        return;
      }
      const body = (await res.json()) as {
        success: boolean;
        data?: PublicPassResult;
      };
      if (!body.success || !body.data) {
        setState("error");
        return;
      }
      const data = body.data;
      setPass({
        ...data,
        method: data.method ?? "wallet",
        communityVerified: data.communityVerified ?? false,
        socialSealed: data.communityVerified ?? data.socialSealed ?? false,
      });
      setState("found");
    } catch {
      setState("error");
    }
  }

  const sealLabel = explorerSealLabel(
    {
      method: pass?.method ?? "wallet",
      verifiedHuman: pass?.verifiedHuman ?? false,
      communityVerified: pass?.communityVerified ?? false,
    },
    d,
  );

  return (
    <div className="rise rise-1">
      <form
        className="explorer-lookup"
        onSubmit={(e) => {
          e.preventDefault();
          void lookup();
        }}
      >
        <label className="small" htmlFor="explorer-query">
          {d.lookupLabel}
        </label>
        <div className="explorer-lookup-row">
          <input
            id="explorer-query"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={d.lookupPlaceholder}
            autoComplete="off"
            spellCheck={false}
          />
          <button className="btn btn-primary" type="submit" disabled={state === "loading" || !query.trim()}>
            {state === "loading" ? d.lookupLoading : d.lookupButton}
          </button>
        </div>
      </form>

      {state === "not-found" ? <p className="notice">{d.lookupNotFound}</p> : null}
      {state === "error" ? <p className="notice">{d.lookupError}</p> : null}
      {state === "found" && pass ? (
        <section className="card pass-card" aria-label={d.resultAria}>
          <div className="pass-card-top">
            <span className="pass-card-brand">Spiral Pass</span>
            <span className="badge">{sealLabel}</span>
          </div>
          <p className="pass-state">
            {pass.verifiedHuman || pass.communityVerified ? (
              <>
                <span className="check" aria-hidden="true">✓</span> {sealLabel}
              </>
            ) : (
              d.notVerifiedYet
            )}
          </p>
          <p>
            {d.scoreLabel}
            <strong>{Math.round(pass.score)}</strong>
            {/* The API exposes every score 0–100 (whole points) —
                wallet, pass, social (0–40) and demo (92) alike, so
                the value renders as-is. Local Math.round on purpose:
                scoreToPct lives in lib/score.ts, and importing that
                module from a client component pulls viem into the
                browser bundle (~144 KB dead code — proven by the
                2026-12-20 build). Documented mirror; server
                components use scoreToPct directly. */}
            {pass.method === "social" ? d.scoreSuffixSocial : d.scoreSuffixWallet}
            {pass.wallet ? (
              <>
                {d.walletPrefix}
                <span>{pass.wallet}</span>
              </>
            ) : null}
            {pass.memberSince ? (
              <>
                {d.memberSincePrefix}
                {formatDateShortForLocale(pass.memberSince, locale)}
              </>
            ) : null}
          </p>
          <p className="small">
            <Link href={pass.passUrl}>{d.openPass}</Link>
          </p>
        </section>
      ) : null}
    </div>
  );
}
