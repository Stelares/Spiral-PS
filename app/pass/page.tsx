import type { Metadata } from "next";
import Link from "next/link";
import PassCard from "@/components/PassCard";
import { NO_DOCS_BIOMETRICS, NO_DOCS_BIOMETRICS_CAP } from "@/lib/copy";
import { pageMeta } from "@/lib/page-meta";
import { DEMO_PASS, SITE_URL } from "@/lib/pass";
import { APP_URL } from "@/lib/subdomains";

export const metadata: Metadata = pageMeta({
  title: "Spiral Pass",
  description: `Spiral Pass is your shareable proof of humanity: a public page with your Verified Human seal, humanity score and QR code — ${NO_DOCS_BIOMETRICS}.`,
  canonical: "/pass",
  ogUrl: `${SITE_URL}/pass`,
  ogTitle: "Spiral Pass — Verified Human",
  ogDescription: "Proof of humanity you can share anywhere.",
  image: { url: "/pass/demo/opengraph-image", width: 1200, height: 630, alt: "Spiral Pass — Verified Human" },
  siteName: null,
  type: null,
  twitter: false,
});

const HOW = [
  ["Connect & sign", "Connect your wallet and sign one free message to prove it is yours."],
  ["Get your score", "We compute your humanity score from your on-chain activity, on our server."],
  ["Share anywhere", "Make your pass public and share spiralid.com/@yourhandle or your QR code in any bio, community, or checkout."],
] as const;

export default function PassIndexPage() {
  return (
    <div className="wrap page signature-page pass-index-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Spiral Pass</span>
        <h1>Verified human, <span className="accent">anywhere.</span></h1>
        <p className="lead">
          Your Spiral Pass is a public page that proves you are human — seal,
          humanity score, and QR code, ready to share. {NO_DOCS_BIOMETRICS_CAP},
          no personal data.
        </p>
        <div className="btn-row">
          <Link className="btn btn-primary" href="/verify">Get Verified</Link>
          <Link className="btn btn-outline" href={APP_URL}>My Spiral Pass</Link>
        </div>
      </div>

      <div className="rise rise-1">
        <PassCard pass={DEMO_PASS} />
        <p className="center small">Demonstration pass with sample data — yours will show your own score.</p>
      </div>

      <section className="signature-section">
        <div className="section-head compact-head">
          <span className="eyebrow">How It Works</span>
          <h2>Three steps to your seal</h2>
        </div>
        <div className="grid signature-steps">
          {HOW.map(([title, text], i) => (
            <section className="card feature-card" key={title}>
              <span className="step-num">0{i + 1}</span>
              <h3>{title}</h3>
              <p>{text}</p>
            </section>
          ))}
        </div>
        <div className="notice signature-notice">
          Your pass only shows your verification state, humanity score, a masked
          wallet address, and your member-since date. Visibility is opt-in —
          you can make it private again at any time from your dashboard.
        </div>
      </section>
    </div>
  );
}
