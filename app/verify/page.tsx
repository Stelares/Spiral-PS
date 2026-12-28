import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import VerifyFlow from "@/components/VerifyFlow";
import VerifySteps from "@/components/VerifySteps";
import VerifyWithoutWallet from "@/components/VerifyWithoutWallet";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizePath } from "@/lib/i18n";
import { isSafeConnectReturn } from "@/lib/oidc";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";
import { getSession } from "@/lib/session";
import { APP_URL } from "@/lib/subdomains";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return pageMeta({
    title: dict.verify.metaTitle,
    description: dict.verify.metaDescription,
    locale,
    canonical: localizePath("/verify", locale),
    ogUrl: `${SITE_URL}${localizePath("/verify", locale)}`,
    languages: hreflangAlternates("/verify"),
  });
}

/** Allowlist for post-sign-in destinations: Discord linking, or a
 * Spiral Connect authorize URL (same origin, known params only —
 * see lib/oidc `isSafeConnectReturn`). */
function isSafeVerifyNext(value: string): boolean {
  if (/^\/discord\/link\?code=[A-Za-z0-9]{8,32}$/.test(value)) return true;
  return isSafeConnectReturn(value);
}

export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; return?: string; mode?: string }>;
}) {
  // Only the Discord link flow may redirect after signing — an
  // allowlist, never an open redirect. `return=app` is honoured:
  // the post-verification destination is the app dashboard
  // (VerifyFlow defaults there), so an app-hosted visit returns to
  // app.spiralid.com. Spiral Connect may also return here:
  // /api/connect/authorize with only the known authorize parameters
  // (see /auth/sign-in). `mode=link-wallet` (from the account page's
  // "Link a wallet") re-labels the flow as a wallet link.
  const { next, mode } = await searchParams;
  const nextPath = next && isSafeVerifyNext(next) ? next : undefined;
  const linkMode = mode === "link-wallet";
  // Auto-login: a wallet that already has a valid session never needs
  // to sign again. Without this, every return to /verify demanded a
  // fresh signature even though the user was already signed in —
  // the "always asks to verify" bug. The Discord link flow still
  // keeps its own destination when one is present.
  //
  // Only redirect when the session actually has a wallet. An identity
  // session without a wallet (e.g. signed in with Google only) has
  // NOT verified yet: redirecting it to the dashboard showed the
  // empty logged-out-looking state with a Get Verified button that
  // led right back here — an infinite /verify <-> dashboard loop
  // with no error. Identity sessions fall through to VerifyFlow,
  // which links the wallet to the identity (see /api/auth/verify)
  // instead of replacing the session.
  const session = await getSession().catch(() => null);
  if (session?.address) redirect(nextPath ?? APP_URL);
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.verify;
  return (
    <div className="wrap page signature-page verify-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
        <p className="lead">{d.lead}</p>
        <div className="trust-row mechanism-row" aria-label={d.mechanismAria}>
          <span><b>1</b>{d.mechanism1}</span>
          <span><b>50</b>{d.mechanism2}</span>
          <span><b>0</b>{d.mechanism3}</span>
        </div>
      </div>

      {/* Mobile-only 3-step progress (Area 3): choose a method →
          verify → done, from the real session state. Desktop keeps
          the hero + cards with no extra chrome. */}
      <VerifySteps dict={dict} signedIn={Boolean(session)} />

      {/* The two verification entries share one wrapper so their
          visual order can swap by viewport without duplicating either
          card in the DOM (see .verify-choices in globals.css):
          wallet first on desktop, wallet-free first on mobile.
          Server-rendered for anonymous visitors only: once signed
          in, the identity session gets the human check inside
          VerifyFlow instead. Hidden in link-wallet mode (the account
          page's "Link a wallet" flow is wallet-only by definition). */}
      <div className="verify-choices">
        <div className="rise rise-1">
          <VerifyFlow nextPath={nextPath} mode={linkMode ? "link-wallet" : undefined} dict={dict} />
        </div>

        {!session && !linkMode ? <VerifyWithoutWallet /> : null}
      </div>

      <section className="card feature-card" aria-label={d.discordTitle}>
        <span className="eyebrow" style={{ marginBottom: "0.7rem" }}>{d.discordEyebrow}</span>
        <h3>{d.discordTitle}</h3>
        <p>
          {d.discordTextA}
          <code>/verify</code>
          {d.discordTextB}
          <strong>{d.discordChoice}</strong>
          {d.discordTextC}
          <strong>{dict.common.communityVerified}</strong>
          {d.discordTextD}
        </p>
      </section>

      {/* The Basic Verified explanation used to live in a third card
          here ("Signed in? Basic Verified needs no wallet.") — it
          repeated the wallet-free card above almost verbatim, for
          anonymous visitors and signed-in ones alike (signed-in
          visitors get the same explanation inside VerifyFlow's
          human-check section). Removed 2026-12-19; its one detail
          the first card lacked — sharing Basic as a credential or
          through Spiral Connect — moved into that card. */}
      <div className="grid signature-steps verify-steps">
        {d.steps.map(([title, text], index) => (
          <section className="card feature-card" key={title}>
            <span className="step-num">0{index + 1}</span>
            <h3>{title}</h3>
            <p>{text}</p>
          </section>
        ))}
      </div>

      <p className="verify-demo-link">
        {d.demoPrefix}<Link href={loc("/@demo")}>{d.demoLink}</Link>{d.demoSuffix}
      </p>
    </div>
  );
}
