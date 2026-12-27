import type { Metadata } from "next";
import Link from "next/link";
import ClaimForm from "./claim-form";
import { pageMeta } from "@/lib/page-meta";

export const metadata: Metadata = {
  ...pageMeta({
    title: "Payment successful",
    description: "Your Spiral ID plan payment went through — activate it on your Discord server.",
    openGraph: false,
    twitter: false,
  }),
  robots: { index: false, follow: false },
};

export default async function PricingSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string | string[] }>;
}) {
  const params = await searchParams;
  const sessionId = Array.isArray(params.session_id)
    ? params.session_id[0]
    : params.session_id;

  return (
    <div className="wrap page signature-page pricing-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Payment successful</span>
        <h1>
          Paid. <span className="accent">Now point it at your server.</span>
        </h1>
        <p className="lead">
          Stripe confirmed your payment. One last step: tell us which Discord
          server this plan belongs to, and it activates as soon as you claim
          it here. If you already picked your server before paying, the plan
          is active on it — no claim needed.
        </p>
      </div>

      {sessionId ? (
        <ClaimForm sessionId={sessionId} />
      ) : (
        <div className="card discord-command-card">
          <h3>Find your receipt</h3>
          <p>
            This page needs the checkout session from Stripe. Open the payment
            confirmation link from your receipt email, or write to{" "}
            <a href="mailto:support@spiralid.com">support@spiralid.com</a> with the
            email you paid with and your server name — we activate it by hand.
          </p>
        </div>
      )}

      <p className="pricing-note">
        Nothing is charged again automatically beyond your plan: monthly plans
        renew through Stripe, and you can cancel anytime from the Stripe
        receipt or by emailing{" "}
        <a href="mailto:support@spiralid.com">support@spiralid.com</a>.
      </p>
      <div className="btn-row home-strip-ctas">
        <Link className="btn btn-outline" href="/pricing">
          Back to Pricing
        </Link>
        <Link className="btn btn-primary" href="/discord">
          Add the Bot
        </Link>
      </div>
    </div>
  );
}
