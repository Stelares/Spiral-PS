import type { Metadata } from "next";
import Link from "next/link";
import Reveal from "@/components/Reveal";
import { APP_URL, DOCS_URL } from "@/lib/subdomains";

export const metadata: Metadata = {
  title: "Support",
  alternates: { canonical: "https://support.spiralid.com/" },
  openGraph: {
    title: "Support — Spiral ID",
    description:
      "How verification and the score work, plans and checkout, the Discord bot, and who to contact — suport@, legal@ and privacy@spiralid.com.",
    url: "https://support.spiralid.com/",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You're Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Support — Spiral ID",
    description:
      "How verification and the score work, plans and checkout, the Discord bot, and who to contact.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description:
    "How verification and the score work, plans and checkout, the Discord bot, and who to contact — suport@, legal@ and privacy@spiralid.com.",
};

const STEPS = [
  {
    title: "01 — Connect your wallet",
    text: "Open /verify and connect the wallet with your on-chain history. No account form, no password, no documents, no biometrics.",
  },
  {
    title: "02 — Sign one free message",
    text: "You sign a single message with a one-time nonce. Signing is free and moves no funds; the nonce can't be replayed.",
  },
  {
    title: "03 — Get your score and seal",
    text: "Our server reads your wallet's history on Ethereum, Polygon, Base, Arbitrum and Optimism. Score 50 or above, a fresh human check and a wallet active 90+ days earn the Verified Human seal — testnet activity is worth only a few points, so farming one cheap network never reaches it.",
  },
] as const;

const PLANS = [
  {
    title: "Free — $0, forever",
    text: "Humans never pay. Your Spiral Pass is free, and the Discord bot covers 1 server with up to 100 verified members a month.",
  },
  {
    title: "Community — $9 / month",
    text: "Unlimited verified members and a custom minimum score for your server. Checkout is by card in USD on Stripe.",
  },
  {
    title: "Campaign — $29 / campaign",
    text: "Everything in Community for a 30-day campaign window — airdrops and promotions with a deadline. It returns to Free when the window ends.",
  },
  {
    title: "Platform — $49 / month",
    text: "Unlimited members, custom score, and the public API at 600 requests a minute with API keys from your dashboard.",
  },
] as const;

const CONTACTS = [
  {
    title: "General & billing",
    email: "suport@spiralid.com",
    text: "Questions about verification, plans, checkout, or a payment that hasn't activated a plan yet.",
  },
  {
    title: "Legal",
    email: "legal@spiralid.com",
    text: "Terms of Service, takedowns, and anything legal — see also the Terms page.",
  },
  {
    title: "Privacy",
    email: "privacy@spiralid.com",
    text: "Questions about your data, what we collect (almost nothing), and what we never ask for.",
  },
] as const;

const FAQ = [
  {
    q: "My score is below 50. What do I do?",
    a: "The score reads real mainnet history, so it grows with real activity — transactions across several networks help more than farming one cheap one, and testnet activity is worth only a few points. Open your dashboard, check the per-network breakdown, and use Recheck Score after new activity.",
  },
  {
    q: "I paid but my server plan didn't activate.",
    a: "After checkout, open /pricing/success and claim the plan with your server ID and the email used at checkout — the plan is linked there. If the claim fails, email suport@spiralid.com with the server ID and the email from the receipt and we'll sort it out.",
  },
  {
    q: "The Discord bot didn't give me the Verified Human role.",
    a: "Run /check in the server first: it tells you whether your pass is linked and whether your score meets the server's minimum (50 on Free). If your score is below it, verify again after more on-chain activity; if it says you're linked and above the bar, ask an admin to run /setup again and check the bot role sits above the Verified Human role.",
  },
  {
    q: "My Spiral Pass isn't showing up / is private.",
    a: "Passes are private by default. In your dashboard, under Spiral Pass, turn visibility on and set a handle — then it lives at spiralid.com/@yourhandle. Turning it off again hides it immediately.",
  },
  {
    q: "I changed wallets. Can I move my pass?",
    a: "A Spiral Pass belongs to one wallet — the score is that wallet's history. Verify with the new wallet to create its own pass; the old one stays with the old wallet. If you linked the old pass to Discord, run /unlink there first.",
  },
  {
    q: "Do you take documents or biometrics?",
    a: "No. Verification is one wallet signature plus on-chain history. We never ask for a government document, a face scan, or a fingerprint — and no paid plan ever buys a seal or a score.",
  },
] as const;

export default function SupportPage() {
  return (
    <div className="page signature-page">
      <div className="wrap">
        <div className="page-hero rise">
          <div>
            <span className="eyebrow">Support</span>
            <h1>Help, <span className="accent">fast.</span></h1>
            <p className="lead">
              How verification works, what each plan covers, how the Discord
              bot behaves — and a real inbox for everything else. No ticket
              queue, no chatbot pretending to be a person.
            </p>
            <div className="trust-row mechanism-row" aria-label="Support facts">
              <span>seal at <b>50</b> / 100</span>
              <span><b>0</b> documents</span>
              <span><b>0</b> biometrics</span>
            </div>
          </div>
        </div>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">Verification &amp; Score</span>
              <h2>How it works</h2>
            </div>
            <div className="grid grid-2 signature-grid">
              {STEPS.map((step) => (
                <section className="card feature-card" key={step.title}>
                  <h3>{step.title}</h3>
                  <p>{step.text}</p>
                </section>
              ))}
              <section className="card feature-card">
                <h3>Your dashboard</h3>
                <p>
                  Score by network, Spiral Pass visibility and handle, API
                  keys, and security — all in one place at{" "}
                  <Link href={APP_URL}>your dashboard</Link>, or{" "}
                  <a href="https://app.spiralid.com">app.spiralid.com</a>.
                  Signed out, it shows the same &ldquo;Prove you&apos;re
                  human&rdquo; entry — never a dead end.
                </p>
              </section>
            </div>
            <p>
              Full detail: <Link href="/trust">Trust &amp; Safety</Link> and{" "}
              <Link href={DOCS_URL}>the Docs</Link>.
            </p>
          </section>
        </Reveal>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">Plans &amp; Checkout</span>
              <h2>What you pay for — and what you don&apos;t</h2>
            </div>
            <div className="grid grid-2 signature-grid">
              {PLANS.map((plan) => (
                <section className="card feature-card" key={plan.title}>
                  <h3>{plan.title}</h3>
                  <p>{plan.text}</p>
                </section>
              ))}
            </div>
            <p>
              Checkout is Stripe, in USD, by card. Pix only works in BRL, so
              it doesn&apos;t appear on USD checkout — that&apos;s a Stripe
              currency rule, not a bug. After paying, claim your plan at{" "}
              <Link href="/pricing/success">/pricing/success</Link> with your
              server ID and checkout email. Full prices on{" "}
              <Link href="/pricing">/pricing</Link>.
            </p>
          </section>
        </Reveal>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">Discord Bot</span>
              <h2>Verified Human, in your server</h2>
            </div>
            <div className="split signature-split">
              <section className="card">
                <span className="eyebrow">Setup</span>
                <h3>Two commands</h3>
                <p>
                  An admin installs the bot from{" "}
                  <Link href="/discord">/discord</Link> and runs{" "}
                  <code>/setup</code> to pick the Verified Human role and the
                  minimum score (50 on Free). Members run{" "}
                  <code>/verify</code>, sign once, and the role lands
                  automatically. <code>/stats</code> shows the plan and how
                  many members verified this month.
                </p>
                <p>
                  The bot asks for one permission only — Manage Roles — and
                  never reads your messages.
                </p>
              </section>
              <section className="card">
                <span className="eyebrow">Community</span>
                <h3>Talk to us on Discord</h3>
                <p>
                  The official Spiral ID server is where the bot lives and
                  where we answer fastest. Join it, run{" "}
                  <code>/verify</code> in #verify, and say hi in #general.
                </p>
                <div className="btn-row">
                  <a className="btn btn-outline" href="https://discord.com/channels/1582737720625860640">Open the Discord server</a>
                </div>
              </section>
            </div>
          </section>
        </Reveal>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">Contact</span>
              <h2>Write to a human</h2>
            </div>
            <div className="grid grid-2 signature-grid">
              {CONTACTS.map((contact) => (
                <section className="card feature-card" key={contact.email}>
                  <h3>{contact.title}</h3>
                  <p>{contact.text}</p>
                  <p>
                    <a href={`mailto:${contact.email}`}>{contact.email}</a>
                  </p>
                </section>
              ))}
            </div>
          </section>
        </Reveal>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">FAQ</span>
              <h2>Short answers</h2>
            </div>
            <div className="faq">
              {FAQ.map((item) => (
                <details key={item.q}>
                  <summary>{item.q}</summary>
                  <p>{item.a}</p>
                </details>
              ))}
            </div>
          </section>
        </Reveal>

        <Reveal>
          <div className="cta-band">
            <span className="eyebrow">Still Stuck?</span>
            <h2>Write to us.</h2>
            <p className="lead">
              Tell us what you tried and what you saw — wallet, server, or
              plan — and we&apos;ll answer from a real inbox.
            </p>
            <div className="btn-row">
              <a className="btn btn-primary" href="mailto:suport@spiralid.com">suport@spiralid.com</a>
              <Link className="btn btn-outline" href="/verify">Get Verified</Link>
            </div>
          </div>
        </Reveal>
      </div>
    </div>
  );
}
