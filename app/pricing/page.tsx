import type { Metadata } from "next";
import Link from "next/link";
import FaqSection from "@/components/FaqSection";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";
import { stripePaymentLink } from "@/lib/stripe";
import PricingGrid from "./pricing-grid";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return pageMeta({
    title: dict.pricing.metaTitle,
    description: dict.pricing.metaDescription,
    locale,
    canonical: localizePath("/pricing", locale),
    ogUrl: `${SITE_URL}${localizePath("/pricing", locale)}`,
    ogTitle: dict.pricing.metaOgTitle,
    twitterDescription: dict.pricing.metaTwitterDescription,
    languages: hreflangAlternates("/pricing"),
  });
}

export default async function PricingPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.pricing;
  // Plan structure (prices, Stripe links, checkout logic) is unchanged;
  // only the user-visible copy comes from the dictionary.
  const PLANS = d.plans.map((plan, i) => ({
    ...plan,
    href:
      i === 0
        ? "/discord"
        : (stripePaymentLink(plan.name.toLowerCase() as "community" | "growth" | "campaign" | "platform") ??
          `mailto:support@spiralid.com?subject=Spiral%20ID%20${plan.name}%20plan`),
    planId: i === 0 ? undefined : plan.name.toLowerCase(),
    primary: i === 1,
  }));

  return (
    <div className="wrap page signature-page pricing-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
        <p className="lead">{d.lead}</p>
        <div className="trust-row mechanism-row" aria-label={d.mechanismAria}>
          <span><b>$0</b>{d.mechanism1}</span>
          <span><b>50</b>{d.mechanism2}</span>
          <span><b>{d.mechanism3Bold}</b>{d.mechanism3}</span>
        </div>
      </div>

      <PricingGrid plans={PLANS} dict={dict} />

      <p className="pricing-note">
        {d.noteA}
        <a href="mailto:support@spiralid.com">support@spiralid.com</a>
        {d.noteB}
      </p>

      <section className="signature-section pricing-faq">
        <div className="section-head compact-head">
          <span className="eyebrow">{d.faqEyebrow}</span>
          <h2>{d.faqTitle}</h2>
        </div>
        <FaqSection items={d.faq} variant="rows" />
      </section>

      <section className="section section-compact">
        <div className="home-strip">
          <div>
            <span className="eyebrow">{d.stripEyebrow}</span>
            <h2>{d.stripTitle}</h2>
            <p>{d.stripText}</p>
          </div>
          <div className="btn-row home-strip-ctas">
            <Link className="btn btn-primary" href={loc("/discord")}>{d.addDiscord}</Link>
            <Link className="btn btn-outline" href={loc("/verify")}>{dict.common.getVerified}</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
