import type { Metadata } from "next";
import Link from "next/link";
import Reveal from "@/components/Reveal";
import StatusClient from "./StatusClient";
import { DOCS_URL, SUPPORT_URL } from "@/lib/subdomains";

export const metadata: Metadata = {
  title: "Status",
  alternates: { canonical: "https://status.spiralid.com/" },
  openGraph: {
    title: "Status — Spiral ID",
    description: "Live status of Spiral ID: database, blockchain RPCs, rate limiting and the Discord bot.",
    url: "https://status.spiralid.com/",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You're Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Status — Spiral ID",
    description: "Live status of Spiral ID: database, blockchain RPCs, rate limiting and the Discord bot.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description:
    "Live status of Spiral ID: database, blockchain RPCs, rate limiting and the Discord bot.",
};

export default function StatusPage() {
  return (
    <div className="page signature-page">
      <div className="wrap">
        <div className="page-hero rise">
          <div>
            <span className="eyebrow">Status</span>
            <h1>Is Spiral ID <span className="accent">up?</span></h1>
            <p className="lead">
              Live, from the same health check our uptime monitor uses —
              database, blockchain RPCs and rate limiting, plus the Discord
              bot. No green lights faked by a static page.
            </p>
          </div>
        </div>

        <Reveal>
          <section className="trust-section">
            <StatusClient />
          </section>
        </Reveal>

        <Reveal>
          <div className="cta-band">
            <span className="eyebrow">Something Down?</span>
            <h2>Tell us.</h2>
            <p className="lead">
              If this page says degraded and you can&apos;t verify, write to{" "}
              <a href="mailto:suport@spiralid.com">suport@spiralid.com</a> with
              what you tried and what you saw.
            </p>
            <div className="btn-row">
              <Link className="btn btn-primary" href={SUPPORT_URL}>Support</Link>
              <Link className="btn btn-outline" href={DOCS_URL}>Docs</Link>
            </div>
          </div>
        </Reveal>
      </div>
    </div>
  );
}
