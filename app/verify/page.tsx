import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import VerifyFlow from "@/components/VerifyFlow";
import VerifyWithoutWallet from "@/components/VerifyWithoutWallet";
import { getSession } from "@/lib/session";
import { APP_URL } from "@/lib/subdomains";

export const metadata: Metadata = {
  title: "Get Verified",
  alternates: { canonical: "https://www.spiralid.com/verify" },
  openGraph: {
    title: "Get Verified — Spiral ID",
    description: "Prove you're human with Spiral ID: connect your wallet, sign one message, and get your Spiral Pass. No documents, no biometrics.",
    url: "https://www.spiralid.com/verify",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You\'re Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Get Verified — Spiral ID",
    description: "Prove you're human with Spiral ID: connect your wallet, sign one message, and get your Spiral Pass. No documents, no biometrics.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description: "Prove you're human with Spiral ID: connect your wallet, sign one message, and get your Spiral Pass. No documents, no biometrics.",
};

const STEPS = [
  ["Connect your wallet", "Any EVM wallet works. Nothing is installed and no funds move."],
  ["Sign one message", "A free signature proves the wallet is yours. That is the whole sign-up."],
  ["Get your humanity score", "We read your on-chain activity and compute your score on our server."],
  ["Share your Spiral Pass", "Earn the Verified Human seal — score 50+, a fresh human check, and a wallet active 90+ days — and share it anywhere with your link or QR code."],
] as const;

const CONNECT_RETURN_PARAM_KEYS = new Set([
  "response_type",
  "client_id",
  "redirect_uri",
  "scope",
  "state",
  "nonce",
  "code_challenge",
  "code_challenge_method",
]);

/** Allowlist for post-sign-in destinations: Discord linking, or a
 * Spiral Connect authorize URL (same origin, known params only). */
function isSafeVerifyNext(value: string): boolean {
  if (/^\/discord\/link\?code=[A-Za-z0-9]{8,32}$/.test(value)) return true;
  try {
    const url = new URL(value, "https://www.spiralid.com");
    if (url.pathname !== "/api/connect/authorize") return false;
    if (!url.searchParams.has("client_id") || !url.searchParams.has("redirect_uri")) return false;
    return [...url.searchParams.keys()].every((key) => CONNECT_RETURN_PARAM_KEYS.has(key));
  } catch {
    return false;
  }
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
  return (
    <div className="wrap page signature-page verify-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Proof of Humanity</span>
        <h1>Prove you&apos;re <span className="accent">human.</span></h1>
        <p className="lead">
          In the age of AI, anyone can fake a person. Spiral ID gives real
          people a seal that says otherwise — without documents and without
          biometrics.
        </p>
        <div className="trust-row mechanism-row" aria-label="How the mechanism works">
          <span><b>1</b> free signature</span>
          <span><b>50</b> points + a human check + a 90-day wallet earns the seal</span>
          <span><b>0</b> funds move</span>
        </div>
      </div>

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
          <VerifyFlow nextPath={nextPath} mode={linkMode ? "link-wallet" : undefined} />
        </div>

        {!session && !linkMode ? <VerifyWithoutWallet /> : null}
      </div>

      {/* One-line seal map (B6 copy honesty): the wallet-free card
          above explains Basic Verified in full; this line keeps the
          page itself stating that Basic Verified is not the Verified
          Human seal, so the distinction survives without a third
          card repeating the whole explanation. */}
      <p className="small" style={{ textAlign: "center", marginTop: "1.2rem" }}>
        The wallet-free path earns <strong>Basic Verified</strong> — it is
        not the Verified Human seal, which needs a wallet, 50+ points,
        and a wallet active 90+ days.
      </p>

      <section className="card feature-card" aria-label="Verify without a wallet">
        <h3>No wallet? Verify with Discord instead.</h3>
        <p>
          Gamers and members without a wallet can verify with their Discord
          account alone: run <code>/verify</code> in a server with the bot,
          open the private link, and choose <strong>Verify without a wallet</strong>.
          We score what Discord itself can prove — account age, time in the
          server, roles, and boosting — up to 40 points, with a separate{" "}
          <strong>Community Verified</strong> seal at 28. It never earns the
          Verified Human seal, never reaches 50, and only works in servers
          whose admin enabled it. A verification lasts 30 days, then you
          re-verify. No documents, no biometrics.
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
        {STEPS.map(([title, text], index) => (
          <section className="card feature-card" key={title}>
            <span className="step-num">0{index + 1}</span>
            <h3>{title}</h3>
            <p>{text}</p>
          </section>
        ))}
      </div>

      <p className="verify-demo-link">
        Curious first? <Link href="/@demo">See a demo Spiral Pass</Link>.
      </p>
    </div>
  );
}
