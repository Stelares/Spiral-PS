import type { Metadata } from "next";
import Link from "next/link";
import Reveal from "@/components/Reveal";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizedCanonicalUrl, localizePath } from "@/lib/i18n";
import { APP_URL, DOCS_URL, SUPPORT_URL } from "@/lib/subdomains";
import { pageMeta } from "@/lib/page-meta";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  // Canonical is the subdomain root in its own locale; the hreflang
  // set lives on the subdomain too (F2).
  return pageMeta({
    title: dict.support.metaTitle,
    description: dict.support.metaDescription,
    locale,
    canonical: localizedCanonicalUrl("/", locale, SUPPORT_URL),
    ogUrl: localizedCanonicalUrl("/", locale, SUPPORT_URL),
    twitterDescription: dict.support.metaTwitterDescription,
    languages: hreflangAlternates("/", SUPPORT_URL),
  });
}

export default async function SupportPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.support;
  return (
    <div className="page signature-page">
      <div className="wrap">
        <div className="page-hero rise">
          <div>
            <span className="eyebrow">{d.eyebrow}</span>
            <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
            <p className="lead">{d.lead}</p>
            <div className="trust-row mechanism-row" aria-label={d.factsAria}>
              <span>{d.factSeal}<b>50</b> / 100</span>
              <span><b>0</b>{d.factDocs}</span>
              <span><b>0</b>{d.factBio}</span>
            </div>
          </div>
        </div>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">{d.howEyebrow}</span>
              <h2>{d.howTitle}</h2>
            </div>
            <div className="grid grid-2 signature-grid">
              {d.steps.map((step) => (
                <section className="card feature-card" key={step.title}>
                  <h3>{step.title}</h3>
                  <p>{step.text}</p>
                </section>
              ))}
              <section className="card feature-card">
                <h3>{d.dashboardTitle}</h3>
                <p>
                  {d.dashboardTextA}
                  <Link href={APP_URL}>{d.dashboardLink}</Link>
                  {d.dashboardTextB}
                </p>
              </section>
            </div>
            <p>
              {d.detailPrefix}<Link href={loc("/trust")}>{dict.footer.trustSafety}</Link>{d.detailAnd}
              <Link href={DOCS_URL}>{dict.footer.documentation}</Link>{d.detailSuffix}
            </p>
          </section>
        </Reveal>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">{d.plansEyebrow}</span>
              <h2>{d.plansTitle}</h2>
            </div>
            <div className="grid grid-2 signature-grid">
              {d.plans.map((plan) => (
                <section className="card feature-card" key={plan.title}>
                  <h3>{plan.title}</h3>
                  <p>{plan.text}</p>
                </section>
              ))}
            </div>
            <p>
              {d.checkoutNoteA}
              <Link href={loc("/pricing/success")}>/pricing/success</Link>
              {d.checkoutNoteB}
              <Link href={loc("/pricing")}>/pricing</Link>
              {d.checkoutNoteC}
            </p>
          </section>
        </Reveal>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">{d.discordEyebrow}</span>
              <h2>{d.discordTitle}</h2>
            </div>
            <div className="split signature-split">
              <section className="card">
                <span className="eyebrow">{d.setupEyebrow}</span>
                <h3>{d.setupTitle}</h3>
                <p>
                  {d.setupTextA}
                  <Link href={loc("/discord")}>/discord</Link>
                  {d.setupTextB}
                  <code>/setup</code>
                  {d.setupTextC}
                  <code>/verify</code>
                  {d.setupTextD}
                  <code>/stats</code>
                  {d.setupTextE}
                </p>
                <p>{d.setupTextF}</p>
              </section>
              <section className="card">
                <span className="eyebrow">{d.communityEyebrow}</span>
                <h3>{d.communityTitle}</h3>
                <p>{d.communityText}</p>
                <div className="btn-row">
                  <a className="btn btn-outline" href="https://discord.com/channels/1582737720625860640">{d.openDiscord}</a>
                </div>
              </section>
            </div>
          </section>
        </Reveal>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">{d.contactEyebrow}</span>
              <h2>{d.contactTitle}</h2>
            </div>
            <div className="grid grid-2 signature-grid">
              {d.contacts.map((contact) => (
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
              <span className="eyebrow">{d.faqEyebrow}</span>
              <h2>{d.faqTitle}</h2>
            </div>
            <div className="faq">
              {d.faq.map((item) => (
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
            <span className="eyebrow">{d.ctaEyebrow}</span>
            <h2>{d.ctaTitle}</h2>
            <p className="lead">{d.ctaText}</p>
            <div className="btn-row">
              <a className="btn btn-primary" href="mailto:support@spiralid.com">support@spiralid.com</a>
              <Link className="btn btn-outline" href={loc("/verify")}>{dict.common.getVerified}</Link>
            </div>
          </div>
        </Reveal>
      </div>
    </div>
  );
}
