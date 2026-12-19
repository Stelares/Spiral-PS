import type { Metadata } from "next";
import Link from "next/link";
import { DOCS_URL } from "@/lib/subdomains";

export const metadata: Metadata = {
  title: "About",
  alternates: { canonical: "https://www.spiralid.com/about" },
  openGraph: {
    title: "About — Spiral ID",
    description: "Spiral ID is proof of humanity for the age of AI: prove you're human without documents or biometrics, and share your Spiral Pass seal anywhere.",
    url: "https://www.spiralid.com/about",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You\'re Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "About — Spiral ID",
    description: "Spiral ID is proof of humanity for the age of AI: prove you're human without documents or biometrics, and share your Spiral Pass seal anywhere.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description: "Spiral ID is proof of humanity for the age of AI: prove you're human without documents or biometrics, and share your Spiral Pass seal anywhere.",
};

const HOW = [
  ["Connect & Sign", "Connect your wallet and sign one free message. No documents, no face scan, no personal data."],
  ["Humanity Score", "We look at your on-chain activity and compute a score on our server. Bots have no history; humans do."],
  ["Verified Human Seal", "Reach the threshold and the spiral is yours: the Verified Human seal on your Spiral Pass."],
  ["Share Anywhere", "Your pass lives at spiralid.com/@yourhandle, with a QR code and a badge any site can embed."],
] as const;

const DIFFERENT = [
  ["No Documents", "We never ask for passports, IDs, or government documents."],
  ["No Biometrics", "No fingerprints, facial recognition, or iris scans."],
  ["Private by Design", "Your pass shows a score and a masked wallet — never who you are."],
  ["Open to Everyone", "Anyone with a wallet can participate, anywhere in the world."],
  ["A Seal People Recognize", "The spiral means Verified Human, wherever it appears."],
] as const;

export default function AboutPage() {
  return (
    <div className="wrap page signature-page about-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">About Spiral ID</span>
        <h1>Prove you&apos;re <span className="accent">human.</span></h1>
        <p className="lead">
          Proof of humanity for the age of AI — without documents, without
          biometrics, and without giving up who you are.
        </p>
        <div className="btn-row">
          <Link className="btn btn-primary" href="/verify">Get Verified</Link>
          <Link className="btn btn-outline" href="/@demo">See a Spiral Pass</Link>
        </div>
        <div className="trust-row mechanism-row" aria-label="How the mechanism works">
          <span><b>50</b> points + a human check earns the seal</span>
          <span><b>5</b> mainnets counted</span>
          <span>testnet farming ≈ <b>5</b> pts, max</span>
        </div>
      </div>

      <div className="prose signature-prose">
        <h2>The problem</h2>
        <p>
          In the age of AI, anyone can fake a person: bots write, post, vote,
          claim rewards, and flood communities. The old answer — upload your
          passport, scan your face — trades your privacy for access and still
          leaves billions of people out.
        </p>
        <h2>Our answer</h2>
        <p>
          Spiral ID lets you prove you&apos;re human without documents and
          without biometrics. Once verified, you get a <strong>Spiral Pass</strong>:
          a public page with your Verified Human seal, your humanity score,
          and a QR code that you can share anywhere — in your bio, your
          community, or any product that needs to know a real person is on
          the other side.
        </p>
      </div>

      <section className="signature-section">
        <div className="section-head compact-head">
          <span className="eyebrow">How It Works</span>
          <h2>From wallet to seal</h2>
        </div>
        <div className="grid grid-2 signature-steps">
          {HOW.map(([title, text], i) => (
            <section className="card feature-card" key={title}>
              <span className="step-num">0{i + 1}</span>
              <h3>{title}</h3>
              <p>{text}</p>
            </section>
          ))}
        </div>
      </section>

      <div className="prose signature-prose">
        <h2>What makes us different</h2>
        <ul className="check-list">
          {DIFFERENT.map(([title, text]) => (
            <li key={title}>
              <span className="tick" aria-hidden="true">✓</span>
              <span><strong>{title}.</strong> {text}</span>
            </li>
          ))}
        </ul>
        <h2>Join us</h2>
        <p>
          Real people deserve a way to stand out from the machines — without
          giving up who they are. Get verified, earn your seal, and carry it
          anywhere.
        </p>
        <div className="btn-row">
          <Link className="btn btn-primary" href="/verify">Get Started</Link>
          <Link className="btn btn-outline" href={DOCS_URL}>Read Docs</Link>
        </div>
      </div>
    </div>
  );
}
