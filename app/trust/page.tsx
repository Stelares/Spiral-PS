import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import Reveal from "@/components/Reveal";
import { DOCS_URL } from "@/lib/subdomains";

export const metadata: Metadata = {
  title: "Trust & Safety",
  alternates: { canonical: "https://www.spiralid.com/trust" },
  openGraph: {
    title: "Trust & Safety — Spiral ID",
    description: "How the Spiral ID humanity score works, what we never collect, and how your Spiral Pass stays private — no documents, no biometrics.",
    url: "https://www.spiralid.com/trust",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You\'re Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Trust & Safety — Spiral ID",
    description: "How the Spiral ID humanity score works, what we never collect, and how your Spiral Pass stays private — no documents, no biometrics.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description:
    "How the Spiral ID humanity score works, what we never collect, and how your Spiral Pass stays private — no documents, no biometrics.",
};

const SCORE_POINTS = [
  {
    title: "Computed on our server",
    text: "Your score is calculated by Spiral ID, never by your browser. Nobody can inflate their own score by editing a page or an API call.",
  },
  {
    title: "Based on real mainnet activity",
    text: "Your score reads your wallet's transaction history on Ethereum, Polygon, Base, Arbitrum and Optimism from public blockchain endpoints. Each network has a point cap with diminishing returns — Ethereum weighs most, testnet activity only a few points — and activity across several networks earns a bonus. Farming one cheap network saturates far below the seal; a wallet with real history reaches it.",
  },
  {
    title: "A clear threshold, shown in full",
    text: "The Verified Human seal needs three things together: a score of 50 or above, a fresh human check (a browser check, valid 30 days), and a wallet whose first activity is 90+ days old. Below any of them, the seal stays dark. Your dashboard shows the exact per-network breakdown behind your score and what is still missing, and communities can require the seal, the score, or both. A wallet first verified before this bar existed keeps its seal while its score is fresh — at the next 90-day revalidation, the human check is required.",
  },
  {
    title: "Basic Verified, without a wallet",
    text: "Signing in with Google or a passkey and passing the human check earns Basic Verified: an authenticated account plus a passed antibot check, valid 30 days. It is a lower, honestly named level — not the Verified Human seal, and it never claims a unique identity. You can share it as a signed credential or through Spiral Connect, and a server can grant a Basic Verified role for it. Linking a wallet stays optional, and is the only way toward the Verified Human seal.",
  },
  {
    title: "Honest about the tech",
    text: "The score itself is an activity signal computed on our server — not a ZK proof by itself, and not proof of humanity on its own: a bought wallet carries its history. But you can now also prove you hold the Verified Human seal in zero knowledge: a Groth16 proof (circuit in our repo, verification key published) shows you hold the seal for one community without revealing your wallet, handle or exact score — and a nullifier stops that proof being reused there. Honest caveat: the Groth16 setup was a single-operator local ceremony, so a multi-party ceremony is still the production-grade next step; and the server remains the score oracle that registers commitments.",
  },
] as const;

const NEVER = [
  "Government documents or ID numbers",
  "Fingerprints, face scans, or iris scans",
  "Your name, email, or phone number to verify",
  "Your funds — signing is free and nothing moves",
  "A public profile you didn't opt into",
] as const;

const SECURITY = [
  {
    title: "You prove the wallet is yours",
    text: "Verification is one free message signature with a one-time nonce. No password to leak, no account form to breach.",
  },
  {
    title: "Sessions that expire",
    text: "Sign-in uses a signed, http-only session cookie. Nonces are single-use and short-lived, so a captured signature can't be replayed.",
  },
  {
    title: "API keys, hashed and revocable",
    text: "Platforms integrate with API keys created in the dashboard. A key is shown in full exactly once and stored only as a salted hash, so a database leak never leaks usable keys — and revoking one stops it immediately.",
  },
  {
    title: "Rate limits everywhere",
    text: "Verification, sign-in, and the public API are rate-limited, so brute-forcing scores or scraping passes doesn't scale.",
  },
  {
    title: "Encrypted at rest",
    text: "Sensitive fields such as sign-in nonces are encrypted in our database with AES-256-GCM envelope encryption — a fresh data key per value, wrapped by a master key held outside the database. Traffic is TLS with HSTS, the same baseline the big platforms use.",
  },
  {
    title: "Minimal data, masked by default",
    text: "A public Spiral Pass shows only your seal, score, masked wallet, and member-since date. Visibility is opt-in and reversible from your dashboard at any time.",
  },
] as const;

export default function TrustPage() {
  return (
    <div className="page signature-page trust-page">
      <div className="wrap">
        <div className="page-hero trust-hero rise">
          <div>
            <span className="eyebrow">Trust &amp; Safety</span>
            <h1>Proof without <span className="accent">exposure.</span></h1>
            <p className="lead">
              Spiral ID exists so real people can prove they&apos;re human
              without handing over documents, biometrics, or personal data.
              Here is exactly how that works — and what we never do.
            </p>
            <div className="trust-row mechanism-row" aria-label="Trust facts">
              <span><b>0</b> documents</span>
              <span><b>0</b> biometrics</span>
              <span>seal at <b>50</b> + a human check</span>
            </div>
          </div>
          <div className="trust-hero-visual" aria-hidden="true">
            <Image
              className="trust-seal seal-breathe"
              src="/logo.png"
              alt=""
              width={220}
              height={328}
              priority
            />
          </div>
        </div>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">The Score</span>
              <h2>How your humanity score works</h2>
            </div>
            <div className="grid grid-2 signature-grid">
              {SCORE_POINTS.map((point) => (
                <section className="card feature-card" key={point.title}>
                  <h3>{point.title}</h3>
                  <p>{point.text}</p>
                </section>
              ))}
            </div>
          </section>
        </Reveal>

        <Reveal>
          <section className="trust-section">
            <div className="split signature-split">
              <section className="card">
                <span className="eyebrow">Privacy</span>
                <h3>What we never ask for</h3>
                <ul className="check-list">
                  {NEVER.map((item) => (
                    <li key={item}>
                      <span className="tick" aria-hidden="true">✓</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                <p>
                  Questions about your data? Write to{" "}
                  <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>{" "}
                  or read the <Link href="/privacy">Privacy Policy</Link>.
                </p>
              </section>
              <section className="card">
                <span className="eyebrow">For Platforms</span>
                <h3>What your users give up: nothing</h3>
                <p>
                  When a community checks a Spiral Pass, it learns one thing —
                  whether a verified human is on the other side, and their
                  score. No documents to collect, no biometrics to store, no
                  sensitive database to protect.
                </p>
                <p>
                  That is the whole point: bot resistance without becoming a
                  custodian of people&apos;s identities.
                </p>
                <div className="btn-row">
                  <Link className="btn btn-outline" href={DOCS_URL}>Integration Docs</Link>
                </div>
              </section>
            </div>
          </section>
        </Reveal>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">Security</span>
              <h2>Built to be hard to fake</h2>
            </div>
            <div className="grid grid-2 signature-grid">
              {SECURITY.map((point) => (
                <section className="card feature-card" key={point.title}>
                  <h3>{point.title}</h3>
                  <p>{point.text}</p>
                </section>
              ))}
            </div>
          </section>
        </Reveal>

        <Reveal>
          <div className="cta-band trust-cta">
            <span className="eyebrow">Talk to Us</span>
            <h2>Questions about trust?</h2>
            <p className="lead">
              Privacy questions go to{" "}
              <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>,
              legal matters to{" "}
              <a href="mailto:legal@spiralid.com">legal@spiralid.com</a>.
            </p>
            <div className="btn-row">
              <Link className="btn btn-primary" href="/verify">Get Verified</Link>
              <Link className="btn btn-outline" href="/about">About Spiral ID</Link>
            </div>
          </div>
        </Reveal>
      </div>
    </div>
  );
}
