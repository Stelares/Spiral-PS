import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import Reveal from "@/components/Reveal";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";
import { DOCS_URL } from "@/lib/subdomains";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return pageMeta({
    title: dict.trust.metaTitle,
    description: dict.trust.metaDescription,
    locale,
    canonical: localizePath("/trust", locale),
    ogUrl: `${SITE_URL}${localizePath("/trust", locale)}`,
    languages: hreflangAlternates("/trust"),
  });
}

export default async function TrustPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.trust;
  return (
    <div className="page signature-page trust-page">
      <div className="wrap">
        <div className="page-hero trust-hero rise">
          <div>
            <span className="eyebrow">{d.eyebrow}</span>
            <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
            <p className="lead">{d.lead}</p>
            <div className="trust-row mechanism-row" aria-label={d.factsAria}>
              <span><b>0</b>{d.factDocs}</span>
              <span><b>0</b>{d.factBio}</span>
              <span>{d.factSeal}<b>50</b>{d.factSealB}</span>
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
              <span className="eyebrow">{d.scoreEyebrow}</span>
              <h2>{d.scoreTitle}</h2>
            </div>
            <div className="grid grid-2 signature-grid">
              {d.scorePoints.map((point) => (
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
                <span className="eyebrow">{d.privacyEyebrow}</span>
                <h3>{d.privacyTitle}</h3>
                <ul className="check-list">
                  {d.never.map((item) => (
                    <li key={item}>
                      <span className="tick" aria-hidden="true">✓</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                <p>
                  {d.privacyQuestionsA}
                  <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>
                  {d.privacyQuestionsB}
                  <Link href={loc("/privacy")}>{dict.common.privacy}</Link>
                  {d.privacyQuestionsC}
                </p>
                <p>{d.passIdNote}</p>
              </section>
              <section className="card">
                <span className="eyebrow">{d.platformsEyebrow}</span>
                <h3>{d.platformsTitle}</h3>
                <p>{d.platformsTextA}</p>
                <p>{d.platformsTextB}</p>
                <div className="btn-row">
                  <Link className="btn btn-outline" href={DOCS_URL}>{d.platformsDocs}</Link>
                </div>
              </section>
            </div>
          </section>
        </Reveal>

        <Reveal>
          <section className="trust-section">
            <div className="section-head">
              <span className="eyebrow">{d.securityEyebrow}</span>
              <h2>{d.securityTitle}</h2>
            </div>
            <div className="grid grid-2 signature-grid">
              {d.securityPoints.map((point) => (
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
            <span className="eyebrow">{d.ctaEyebrow}</span>
            <h2>{d.ctaTitle}</h2>
            <p className="lead">
              {d.ctaTextA}
              <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>
              {d.ctaTextB}
              <a href="mailto:legal@spiralid.com">legal@spiralid.com</a>
              {d.ctaTextC}
            </p>
            <div className="btn-row">
              <Link className="btn btn-primary" href={loc("/verify")}>{dict.common.getVerified}</Link>
              <Link className="btn btn-outline" href={loc("/about")}>{d.ctaAbout}</Link>
              <Link className="btn btn-outline" href={loc("/transparency")}>{dict.footer.transparency}</Link>
            </div>
          </div>
        </Reveal>
      </div>
    </div>
  );
}
