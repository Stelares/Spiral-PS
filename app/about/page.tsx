import type { Metadata } from "next";
import Link from "next/link";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";
import { DOCS_URL } from "@/lib/subdomains";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return pageMeta({
    title: dict.about.metaTitle,
    description: dict.about.metaDescription,
    locale,
    canonical: localizePath("/about", locale),
    ogUrl: `${SITE_URL}${localizePath("/about", locale)}`,
    languages: hreflangAlternates("/about"),
  });
}

export default async function AboutPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.about;
  return (
    <div className="wrap page signature-page about-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
        <p className="lead">{d.lead}</p>
        <div className="btn-row">
          <Link className="btn btn-primary" href={loc("/verify")}>{dict.common.getVerified}</Link>
          <Link className="btn btn-outline" href={loc("/@demo")}>{d.seePass}</Link>
        </div>
        <div className="trust-row mechanism-row" aria-label={d.mechanismAria}>
          <span><b>50</b>{d.mech1}</span>
          <span><b>5</b>{d.mech2}</span>
          <span>{d.mech3A}<b>5</b>{d.mech3B}</span>
        </div>
      </div>

      <div className="prose signature-prose">
        <h2>{d.problemTitle}</h2>
        <p>{d.problemText}</p>
        <h2>{d.answerTitle}</h2>
        <p>
          {d.answerTextA}
          <strong>Spiral Pass</strong>
          {d.answerTextB}
        </p>
      </div>

      <section className="signature-section">
        <div className="section-head compact-head">
          <span className="eyebrow">{d.howEyebrow}</span>
          <h2>{d.howTitle}</h2>
        </div>
        <div className="grid grid-2 signature-steps">
          {d.steps.map((step, i) => (
            <section className="card feature-card" key={step.title}>
              <span className="step-num">0{i + 1}</span>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </section>
          ))}
        </div>
      </section>

      <div className="prose signature-prose">
        <h2>{d.differentTitle}</h2>
        <ul className="check-list">
          {d.different.map((item) => (
            <li key={item.title}>
              <span className="tick" aria-hidden="true">✓</span>
              <span><strong>{item.title}.</strong> {item.text}</span>
            </li>
          ))}
        </ul>
        <h2>{d.joinTitle}</h2>
        <p>{d.joinText}</p>
        <div className="btn-row">
          <Link className="btn btn-primary" href={loc("/verify")}>{d.getStarted}</Link>
          <Link className="btn btn-outline" href={DOCS_URL}>{d.readDocs}</Link>
        </div>
      </div>
    </div>
  );
}
