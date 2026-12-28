import type { Metadata } from "next";
import Link from "next/link";
import PassCard from "@/components/PassCard";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { DEMO_PASS, SITE_URL } from "@/lib/pass";
import { APP_URL } from "@/lib/subdomains";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const d = dict.passIndex;
  // Same localized-image rule as passMetadata: a prefixed /pass page
  // points crawlers at the demo OG image under the prefix; the
  // canonical is locale-aware too (2026-12-28), so the PT/ES page
  // canonicalizes to its own prefixed URL and keeps its own image.
  const locale = await getLocale();
  const ogImagePath = `${locale === "en" ? "" : `/${locale}`}/pass/demo/opengraph-image`;
  return pageMeta({
    title: d.metaTitle,
    description: d.metaDescription,
    canonical: localizePath("/pass", locale),
    ogUrl: `${SITE_URL}${localizePath("/pass", locale)}`,
    ogTitle: d.metaOgTitle,
    ogDescription: d.metaOgDescription,
    image: { url: ogImagePath, width: 1200, height: 630, alt: d.metaOgAlt },
    siteName: null,
    type: null,
    twitter: false,
    languages: hreflangAlternates("/pass"),
  });
}

export default async function PassIndexPage() {
  const dict = await getDictionary();
  const d = dict.passIndex;
  return (
    <div className="wrap page signature-page pass-index-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
        <p className="lead">
          {d.leadA}
          {dict.common.noDocsCap}
          {d.leadB}
        </p>
        <div className="btn-row">
          <Link className="btn btn-primary" href="/verify">{dict.common.getVerified}</Link>
          <Link className="btn btn-outline" href={APP_URL}>{d.myPass}</Link>
        </div>
      </div>

      <div className="rise rise-1">
        <PassCard pass={DEMO_PASS} />
        <p className="center small">{d.demoNote}</p>
      </div>

      <section className="signature-section">
        <div className="section-head compact-head">
          <span className="eyebrow">{d.howEyebrow}</span>
          <h2>{d.howTitle}</h2>
        </div>
        <div className="grid signature-steps">
          {d.steps.map((step, i) => (
            <section className="card feature-card" key={step.title}>
              <span className="step-num">0{i + 1}</span>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </section>
          ))}
        </div>
        <div className="notice signature-notice">{d.notice}</div>
      </section>
    </div>
  );
}
