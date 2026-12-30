import type { Metadata } from "next";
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
    title: dict.transparency.metaTitle,
    description: dict.transparency.metaDescription,
    locale,
    canonical: localizePath("/transparency", locale),
    ogUrl: `${SITE_URL}${localizePath("/transparency", locale)}`,
    languages: hreflangAlternates("/transparency"),
  });
}

/** Transparency: who runs Spiral ID and how to hold us to account.
 *
 *  Nothing here is invented. Fields we do not have a verified answer
 *  for say "To be confirmed" instead of guessing — jurisdiction,
 *  registered address, team names and a dedicated security contact are
 *  all still to be confirmed. No legal entity name is published: the
 *  operator is shown as Spiral ID, per Dev's decision 2026-12-28. The
 *  Stripe account's legal entity is unchanged and is not named here. */
export default async function TransparencyPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.transparency;
  return (
    <div className="wrap page signature-page transparency-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>
          {d.heroTitleA}<span className="accent">{d.heroTitleB}</span>
        </h1>
        <p className="lead">{d.lead}</p>
      </div>

      <Reveal>
        <section className="trust-section">
          <div className="section-head">
            <span className="eyebrow">{d.legalEyebrow}</span>
            <h2>{d.legalTitle}</h2>
          </div>
          <div className="grid grid-2 signature-grid">
            <section className="card feature-card">
              <h3>{d.legalName}</h3>
              <p>{d.legalNameText}</p>
            </section>
            <section className="card feature-card">
              <h3>{d.jurisdiction}</h3>
              <p>{d.tbc}</p>
            </section>
            <section className="card feature-card">
              <h3>{d.address}</h3>
              <p>{d.tbc}</p>
            </section>
            <section className="card feature-card">
              <h3>{d.contact}</h3>
              <p>
                {d.contactTextA}
                <a href="mailto:legal@spiralid.com">legal@spiralid.com</a>
                {d.contactTextB}
                <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>
                {d.contactTextC}
              </p>
            </section>
          </div>
        </section>
      </Reveal>

      <Reveal>
        <section className="trust-section">
          <div className="section-head">
            <span className="eyebrow">{d.teamEyebrow}</span>
            <h2>{d.teamTitle}</h2>
          </div>
          <div className="grid grid-2 signature-grid">
            <section className="card feature-card">
              <h3>{d.teamCard}</h3>
              <p>{d.teamText}</p>
            </section>
            <section className="card feature-card">
              <h3>{d.openSource}</h3>
              <p>
                {d.openSourceText}
                <a href="https://github.com/Stelares/Spiral-PS">github.com/Stelares/Spiral-PS</a>.
              </p>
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
            <section className="card feature-card">
              <h3>{d.securityContact}</h3>
              <p>
                {d.securityContactTextA}
                <a href="mailto:legal@spiralid.com">legal@spiralid.com</a>
                {d.securityContactTextB}
              </p>
            </section>
            <section className="card feature-card">
              <h3>{d.bounty}</h3>
              <p>{d.bountyText}</p>
            </section>
          </div>
        </section>
      </Reveal>

      <Reveal>
        <section className="trust-section">
          <div className="section-head">
            <span className="eyebrow">{d.auditEyebrow}</span>
            <h2>{d.auditTitle}</h2>
          </div>
          <div className="grid grid-2 signature-grid">
            <section className="card feature-card">
              <h3>{d.independentAudit}</h3>
              <p>{d.independentAuditText}</p>
            </section>
            <section className="card feature-card">
              <h3>{d.howItWorks}</h3>
              <p>
                {d.howItWorksTextA}
                <Link href={loc("/trust")}>{dict.footer.trustSafety}</Link>
                {d.howItWorksTextB}
                <Link href={DOCS_URL}>{dict.footer.documentation}</Link>
                {d.howItWorksTextC}
              </p>
            </section>
            <section className="card feature-card">
              <h3>{d.zkHonest}</h3>
              <p>{d.zkHonestText}</p>
            </section>
            <section className="card feature-card">
              <h3>{d.scoreIsNot}</h3>
              <p>{d.scoreIsNotText}</p>
            </section>
          </div>
        </section>
      </Reveal>

      <Reveal>
        <section className="trust-section">
          <div className="section-head">
            <span className="eyebrow">{d.sealEyebrow}</span>
            <h2>{d.sealTitle}</h2>
          </div>
          <div className="grid grid-2 signature-grid">
            <section className="card feature-card">
              <h3>{d.fourLegs}</h3>
              <p>{d.fourLegsText}</p>
            </section>
            <section className="card feature-card">
              <h3>{d.grandfathering}</h3>
              <p>{d.grandfatheringText}</p>
            </section>
          </div>
          <p className="pricing-note">
            {d.sealNoteA}
            <Link href={DOCS_URL}>{dict.footer.documentation}</Link>
            {d.sealNoteB}
            <Link href={loc("/trust")}>{dict.footer.trustSafety}</Link>
            {d.sealNoteC}
          </p>
        </section>
      </Reveal>

      <Reveal>
        <div className="cta-band trust-cta">
          <span className="eyebrow">{d.ctaEyebrow}</span>
          <h2>{d.ctaTitle}</h2>
          <p className="lead">
            {d.ctaTextA}
            <a href="mailto:legal@spiralid.com">legal@spiralid.com</a>
            {d.ctaTextB}
            <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>
            {d.ctaTextC}
          </p>
          <div className="btn-row">
            <Link className="btn btn-primary" href={loc("/trust")}>{d.ctaTrust}</Link>
            <Link className="btn btn-outline" href={loc("/about")}>{d.ctaAbout}</Link>
          </div>
        </div>
      </Reveal>
    </div>
  );
}
