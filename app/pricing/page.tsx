import type { Metadata } from "next";
import Link from "next/link";
import { stripePaymentLink } from "@/lib/stripe";
import PricingGrid from "./pricing-grid";

export const metadata: Metadata = {
  title: "Pricing",
  alternates: { canonical: "https://www.spiralid.com/pricing" },
  openGraph: {
    title: "Spiral ID Pricing — Humans are free",
    description:
      "Proving you're human is always free. Communities and platforms that suffer from bots pay launch pricing from $9/month.",
    url: "https://www.spiralid.com/pricing",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You're Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Spiral ID Pricing — Humans are free",
    description: "Humans never pay to prove they're human. Communities pay from $9/month to keep bots out.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description:
    "Proving you're human is always free. Communities and platforms that suffer from bots pay launch pricing from $9/month.",
};

const PLANS = [
  {
    name: "Free",
    price: "$0",
    period: "forever",
    tagline: "For humans, and communities getting started.",
    features: [
      "Spiral Pass with Verified Human seal (50 points + human check)",
      "Discord bot for 1 server",
      "Up to 100 verified members / month",
      "Public API — 60 requests / minute",
    ],
    cta: "Add the Discord Bot",
    href: "/discord",
    primary: false,
  },
  {
    name: "Community",
    price: "$9",
    period: "/ month",
    tagline: "For Discord communities that live on giveaways and whitelists.",
    features: [
      "Unlimited verified members",
      "Custom minimum score for your server",
      "/stats — see who actually verified",
      "Email support",
    ],
    cta: "Start Community",
    href:
      stripePaymentLink("community") ??
      "mailto:suport@spiralid.com?subject=Spiral%20ID%20Community%20plan",
    planId: "community",
    primary: true,
  },
  {
    name: "Campaign",
    price: "$29",
    period: "/ campaign",
    tagline: "For airdrops and promotions with a deadline.",
    features: [
      "Everything in Community, for a 30-day campaign window",
      "One pass per person, enforced",
      "End-of-campaign verified count via /stats",
      "Email support",
    ],
    cta: "Run a Campaign",
    href:
      stripePaymentLink("campaign") ??
      "mailto:suport@spiralid.com?subject=Spiral%20ID%20Campaign%20plan",
    planId: "campaign",
    primary: false,
  },
  {
    name: "Platform",
    price: "$49",
    period: "/ month",
    tagline: "For games, marketplaces, and voting that need proof at API scale.",
    features: [
      "API key — 600 requests / minute",
      "Signed selective-disclosure credentials",
      "Verified Human checks without seeing wallets",
      "Priority support",
    ],
    cta: "Start Platform",
    href:
      stripePaymentLink("platform") ??
      "mailto:suport@spiralid.com?subject=Spiral%20ID%20Platform%20plan",
    planId: "platform",
    primary: false,
  },
] as const;

const FAQ = [
  [
    "Do humans ever pay?",
    "No. Proving you're human is free, and the Spiral Pass is free. The people who pay are the ones with a bot problem — communities and platforms.",
  ],
  [
    "Can I buy the seal or a higher score?",
    "No, and you never will. The seal is earned by real on-chain history. Selling it would destroy the only thing we sell: trust.",
  ],
  [
    "How do paid plans start?",
    "Pick your Discord server first — we check you're an admin of it — then pay securely with Stripe in USD. After paying, the plan activates on that server right away. If you skip the server step, you point the plan at your server on the confirmation page instead."
  ],
  [
    "Can I pay with Pix?",
    "Pix doesn't apply to these prices: Pix only works in Brazilian reais, and our prices are in USD. Our Stripe account already has Pix enabled — it would only show up with BRL pricing, which we don't offer yet. Card checkout in USD for now."
  ],
  [
    "Is there a Telegram bot?",
    "Not yet — the bot is for Discord today. Telegram is a later phase, not something you can buy now.",
  ],
] as const;

export default function PricingPage() {
  return (
    <div className="wrap page signature-page pricing-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Pricing</span>
        <h1>Humans are free. <span className="accent">Bots pay the price.</span></h1>
        <p className="lead">
          Nobody should pay to prove they&apos;re a person. Communities and
          platforms pay a little to make fake people expensive — launch
          pricing while we grow with our first servers.
        </p>
        <div className="trust-row mechanism-row" aria-label="Pricing principles">
          <span><b>$0</b> for humans, always</span>
          <span><b>50</b> points + a human check earns the seal</span>
          <span><b>No</b> seal for sale, ever</span>
        </div>
      </div>

      <PricingGrid plans={PLANS} />

      <p className="pricing-note">
        Paid plans check out securely with Stripe in USD — monthly plans
        renew through Stripe and cancel anytime. Questions? Write to{" "}
        <a href="mailto:suport@spiralid.com">suport@spiralid.com</a>. No checkout
        theater, no invented customer logos.
      </p>

      <section className="signature-section pricing-faq">
        <div className="section-head compact-head">
          <span className="eyebrow">Straight answers</span>
          <h2>What money can&apos;t buy here.</h2>
        </div>
        <div className="card discord-command-card">
          {FAQ.map(([question, answer]) => (
            <div className="pricing-faq-row" key={question}>
              <h3>{question}</h3>
              <p>{answer}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section section-compact">
        <div className="home-strip">
          <div>
            <span className="eyebrow">Start free</span>
            <h2>Be expensive to fake.</h2>
            <p>
              Get your Spiral Pass in one free signature, or add the bot to
              your server and watch the first real humans verify.
            </p>
          </div>
          <div className="btn-row home-strip-ctas">
            <Link className="btn btn-primary" href="/discord">Add to Discord</Link>
            <Link className="btn btn-outline" href="/verify">Get Verified</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
