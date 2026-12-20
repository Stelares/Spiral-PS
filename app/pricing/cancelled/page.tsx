import type { Metadata } from "next";
import Link from "next/link";
import { pageMeta } from "@/lib/page-meta";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Checkout cancelled",
    description: "Your Spiral ID checkout was cancelled — nothing was charged.",
    openGraph: false,
    twitter: false,
  }),
  robots: { index: false, follow: false },
};

export default function PricingCancelledPage() {
  return (
    <div className="wrap page signature-page pricing-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Checkout cancelled</span>
        <h1>
          No charge. <span className="accent">Nothing changed.</span>
        </h1>
        <p className="lead">
          You left checkout before paying, so nothing was charged and your
          plan did not change. Free still covers up to 100 verified members
          a month.
        </p>
      </div>
      <div className="btn-row home-strip-ctas">
        <Link className="btn btn-primary" href="/pricing">
          Back to Pricing
        </Link>
        <Link className="btn btn-outline" href="/discord">
          Add the Bot
        </Link>
      </div>
    </div>
  );
}
