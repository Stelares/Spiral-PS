import type { Metadata } from "next";
import Link from "next/link";
import DiscordInstallButton from "@/components/DiscordInstallButton";
import { discordConfigured, discordInstallUrl } from "@/lib/discord";
import { DOCS_URL } from "@/lib/subdomains";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Spiral ID for Giveaways",
  alternates: { canonical: "https://www.spiralid.com/giveaway" },
  openGraph: {
    title: "Spiral ID for Giveaways — Only humans win",
    description:
      "Giveaway bots farm entries for free. Spiral ID makes each entrant prove a real wallet history — or an aged Discord account — before they can enter. No documents, no biometrics.",
    url: "https://www.spiralid.com/giveaway",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You're Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Spiral ID for Giveaways — Only humans win",
    description:
      "Giveaway bots farm entries for free. Members prove they're human in a minute — with a wallet, or without one using Discord.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description:
    "Giveaway bots farm entries for free. Spiral ID makes each entrant prove a real wallet history — or an aged Discord account — before they can enter. No documents, no biometrics.",
};

const STEPS = [
  [
    "Add the bot, run /setup",
    "Install Spiral ID, then an admin runs /setup and picks the Verified Human role. On the Free plan the bar is fixed at 50 — the same bar as the seal; paid plans can set a custom minimum score. Add social:true to also let members verify without a wallet.",
  ],
  [
    "Members verify in a minute",
    "Each member connects a wallet, signs one free message, and gets a score from their real on-chain history — 50 or more, a fresh human check and a wallet active 90+ days earn the Verified Human seal. No wallet? If the server enabled it, they verify from their Discord account instead: up to 40 points, Community Verified seal at 28.",
  ],
  [
    "Draw from verified humans only",
    "Gate the giveaway channel or entry role to Verified Human members, and draw the winner from people who proved they're human. /stats shows how many members verified in your server.",
  ],
] as const;

const WAYS = [
  [
    "With a wallet — Verified Human",
    "Score 0–100 from on-chain history across 5 mainnets: account age, transactions, networks, time. 50 or more, a fresh human check and a wallet active 90+ days earn the Verified Human seal. The full-strength check — use it for any giveaway value.",
  ],
  [
    "Without a wallet — Community Verified",
    "Scores Discord account age, time in the server, roles and boosting: max 40, seal at 28, re-verified every 30 days. Weaker by design and clearly labelled — for low-value giveaways only (under about $10 per account). The server opts into it; it is never Verified Human.",
  ],
] as const;

const FAQ = [
  {
    q: "Do members need a wallet to enter?",
    a: "No. Members with a wallet verify with one free signature. Members without one can verify from their Discord account alone — if the admin enabled the no-wallet path with /setup social:true. The no-wallet seal is weaker and labelled Community Verified, so use it for small giveaways.",
  },
  {
    q: "What if a real member scores below 50?",
    a: "They don't get the role yet. Their score grows as their wallet history grows — age, activity and networks all count — and they can re-check any time. A brand-new wallet with no history scores low on purpose: that's the price bots pay too.",
  },
  {
    q: "Does the bot read our messages?",
    a: "No. The bot asks for Manage Roles only — never Administrator — and cannot read messages. It grants the role, nothing else. A member's score is never posted in your channels.",
  },
  {
    q: "What does it cost?",
    a: "Free for members, always. For the server, the Free plan covers 1 server and up to 100 verified members a month — enough for most small giveaways. Community ($9/month) is unlimited, with a custom minimum score.",
  },
] as const;

export default function GiveawayPage() {
  const installUrl = discordInstallUrl();
  const configured = discordConfigured();
  return (
    <div className="wrap page signature-page discord-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Spiral ID for giveaways</span>
        <h1>Your giveaway. <span className="accent">Only humans win.</span></h1>
        <p className="lead">
          Giveaway bots farm entries for free — one person, a hundred
          accounts, and your real members never had a chance. Spiral ID
          makes each entrant prove a real history before they can enter:
          one wallet signature, or an aged Discord account. No documents,
          no face scan, nothing to leak.
        </p>
        <div className="btn-row">
          {configured && installUrl ? (
            <DiscordInstallButton
              className="btn btn-primary"
              installUrl={installUrl}
              label="Add Spiral ID to Discord"
            />
          ) : (
            <span className="btn btn-primary discord-soon" aria-disabled="true">
              Bot launching soon
            </span>
          )}
          <Link className="btn btn-outline" href="/pricing">See Pricing</Link>
        </div>
        {configured && installUrl ? (
          <p className="discord-status-note">
            On your phone, this opens the Discord app if it&apos;s installed —
            otherwise it opens in your browser.
          </p>
        ) : null}
        <div className="trust-row mechanism-row" aria-label="Giveaway facts">
          <span><b>1</b> free signature</span>
          <span><b>50</b> points bar on Free</span>
          <span><b>100</b> verified / month on Free</span>
        </div>
      </div>

      <div className="grid signature-steps discord-steps">
        {STEPS.map(([title, text], index) => (
          <section className="card feature-card" key={title}>
            <span className="step-num">0{index + 1}</span>
            <h3>{title}</h3>
            <p>{text}</p>
          </section>
        ))}
      </div>

      <section className="signature-section discord-commands">
        <div className="section-head compact-head">
          <span className="eyebrow">Two ways to prove</span>
          <h2>One bar for wallets. A lower one for Discord alone.</h2>
        </div>
        <div className="grid signature-steps">
          {WAYS.map(([title, text]) => (
            <section className="card feature-card" key={title}>
              <h3>{title}</h3>
              <p>{text}</p>
            </section>
          ))}
        </div>
        <p className="discord-permissions">
          One pass links to one Discord account — farming a second entry
          means farming a second wallet history, or a second aged Discord
          account with months of membership and roles. Details in the{" "}
          <Link href={`${DOCS_URL}/#discord-bot`}>docs</Link>.
        </p>
      </section>

      <section className="section section-compact">
        <div className="home-strip">
          <div>
            <span className="eyebrow">Honest limits</span>
            <h2>Expensive to fake. Not magic.</h2>
            <p>
              A bought or aged wallet can still pass — no system is 100%
              bot-proof. What Spiral ID does is raise the price: every fake
              entry needs a wallet with real history, real time, and real
              fees. And the no-wallet path is weaker on purpose: a bought
              aged account that joined months ago and earned roles can
              still pass it, which is why it only fits low-value giveaways
              and the seal is labelled Community Verified, never Verified
              Human. At community scale, the difference between a flood
              and a trickle is the price of faking one more account.
            </p>
          </div>
          <div className="btn-row home-strip-ctas">
            {configured && installUrl ? (
              <DiscordInstallButton
                className="btn btn-primary"
                installUrl={installUrl}
                label="Add to Discord"
              />
            ) : (
              <Link className="btn btn-primary" href={`${DOCS_URL}/#discord-bot`}>Read the Docs</Link>
            )}
            <Link className="btn btn-outline" href="/trust">Trust &amp; Safety</Link>
          </div>
        </div>
      </section>

      <section className="section section-compact">
        <div className="wrap home-final">
          <div>
            <span className="eyebrow">FAQ</span>
            <h2>Questions, answered</h2>
            <div className="faq home-faq">
              {FAQ.map((item) => (
                <details key={item.q}>
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </div>
          <div className="home-final-cta">
            <h2>Be expensive to fake.</h2>
            <p className="lead">
              Set up the free test on your next giveaway — your members
              verify in a minute, and only humans can win.
            </p>
            <div className="btn-row">
              {configured && installUrl ? (
                <DiscordInstallButton
                  className="btn btn-primary"
                  installUrl={installUrl}
                  label="Add Spiral ID to Discord"
                />
              ) : (
                <Link className="btn btn-primary" href="/discord">Spiral ID for Discord</Link>
              )}
              <Link className="btn btn-outline" href="/pricing">See Pricing</Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
