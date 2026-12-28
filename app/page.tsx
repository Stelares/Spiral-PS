import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import QRCode from "qrcode";
import FaqSection from "@/components/FaqSection";
import dynamic from "next/dynamic";

// Interactive demo sits below the fold: split it out of the initial
// home bundle (SSR HTML is unchanged).
const PassDemo = dynamic(() => import("@/components/PassDemo"));
import Reveal from "@/components/Reveal";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";
import { APP_URL, DOCS_URL } from "@/lib/subdomains";
import { getSession } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  // Tab title is the H1 claim ("Prove you're human."); the root
  // template appends " — Spiral ID". The full brand title stays on
  // the share card.
  return pageMeta({
    title: `${dict.home.heroTitleA}${dict.home.heroTitleB}`,
    description: dict.home.metaDescription,
    ogTitle: dict.home.metaTitle,
    ogDescription: dict.home.metaDescription,
    locale,
    canonical: localizePath("/", locale),
    languages: hreflangAlternates("/"),
    ogUrl: locale === "en" ? SITE_URL : `${SITE_URL}/${locale}`,
  });
}

export default async function HomePage() {
  // A signed-in visitor is not a stranger: show them the dashboard,
  // not another "Get Verified". The home never checked the session
  // before, so every return visit looked logged out.
  const session = await getSession().catch(() => null);
  const loggedIn = Boolean(session);
  const dict = await getDictionary();
  const d = dict.home;
  // Localized same-site links: keep the visitor in their locale.
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const demoQr = await QRCode.toDataURL("https://www.spiralid.com/@demo", {
    margin: 1,
    width: 208,
    color: { dark: "#0a0f04", light: "#bef264" },
  });
  return (
    <>
      {/* Hero */}
      <section className="hero hero-compact">
        <div className="wrap hero-grid">
          <div className="rise">
            <span className="eyebrow">{d.eyebrow}</span>
            <h1>
              {d.heroTitleA}<span className="accent">{d.heroTitleB}</span>
            </h1>
            {/* Proposed positioning tagline (2026-12-19, awaiting Dev's
                approval — NOT a decided rebrand): the H1 and the
                "Prove you're human." line stay exactly as they are. */}
            <p className="hero-tagline">{d.tagline}</p>
            <p className="lead">
              {d.leadA}
              <strong>{d.leadStrong}</strong>
              {d.leadB}
            </p>
            <div className="hero-ctas">
              {loggedIn ? (
                <Link className="btn btn-primary" href={APP_URL}>{dict.common.openDashboard}</Link>
              ) : (
                <Link className="btn btn-primary" href={loc("/verify")}>{dict.common.getVerified}</Link>
              )}
              <Link className="btn btn-outline" href={loc("/@demo")}>{d.seePass}</Link>
            </div>
            <div className="trust-row mechanism-row" aria-label={d.mechanismAria}>
              <span><b>50</b>{d.mechanism1}</span>
              <span><b>5</b>{d.mechanism2}</span>
              <span>{d.mechanism3}<b>5</b>{d.mechanism3b}</span>
            </div>
          </div>

          <div className="hero-visual rise rise-2">
            <Image
              className="hero-spiral"
              src="/logo.png"
              alt=""
              aria-hidden="true"
              width={640}
              height={640}
            />
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="section section-compact">
        <div className="wrap">
          <div className="section-head compact-head">
            <span className="eyebrow">{d.mechanismEyebrow}</span>
            <h2>{d.mechanismTitle}</h2>
          </div>
          <div className="grid home-steps">
            {d.steps.map((step, i) => (
              <section className="card feature-card" key={step.title}>
                <span className="step-num">0{i + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </section>
            ))}
          </div>
        </div>
      </section>

      {/* Where it works */}
      <section className="section section-compact">
        <div className="wrap">
          <div className="section-head compact-head">
            <span className="eyebrow">{d.whereEyebrow}</span>
            <h2>{d.whereTitle}</h2>
          </div>
          <div className="grid home-steps">
            {d.where.map((item, i) => (
              <section className="card feature-card" key={item.title}>
                <span className="step-num">0{i + 1}</span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </section>
            ))}
          </div>
          <div className="btn-row">
            <Link className="btn btn-primary" href={loc("/discord")}>{d.discordCta}</Link>
            <Link className="btn btn-outline" href={DOCS_URL}>{d.readDocs}</Link>
          </div>
        </div>
      </section>

      {/* Interactive demo, compact */}
      <section className="section section-compact home-demo">
        <div className="wrap">
          <Reveal>
            <div className="section-head compact-head">
              <span className="eyebrow">{d.demoEyebrow}</span>
              <h2>{d.demoTitle}</h2>
              <p className="lead">{d.demoLead}</p>
            </div>
          </Reveal>
          <Reveal delay={100}>
            <PassDemo qrDataUrl={demoQr} dict={dict} />
          </Reveal>
        </div>
      </section>

      {/* Communities & developers strip */}
      <section className="section section-compact">
        <div className="wrap">
          <Reveal>
            <div className="home-strip">
              <div>
                <span className="eyebrow">{d.stripEyebrow}</span>
                <h2>{d.stripTitle}</h2>
                <p>{d.stripText}</p>
                <p className="home-strip-code mono">
                  GET /api/verify/@you → {"{"} &quot;verifiedHuman&quot;: true {"}"}
                </p>
              </div>
              <div className="btn-row home-strip-ctas">
                <Link className="btn btn-primary" href={loc("/discord")}>{d.addDiscord}</Link>
                <Link className="btn btn-outline" href={DOCS_URL}>{d.readDocs}</Link>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* FAQ + final CTA */}
      <section className="section section-compact">
        <div className="wrap home-final">
          <div>
            <span className="eyebrow">{d.faqEyebrow}</span>
            <h2>{d.faqTitle}</h2>
            <FaqSection items={d.faq} />
          </div>
          <div className="home-final-cta">
            <h2>{d.finalTitle}</h2>
            <p className="lead">{d.finalText}</p>
            <div className="btn-row">
              {loggedIn ? (
                <Link className="btn btn-primary" href={APP_URL}>{dict.common.openDashboard}</Link>
              ) : (
                <Link className="btn btn-primary" href={loc("/verify")}>{dict.common.getVerified}</Link>
              )}
              <Link className="btn btn-outline" href={loc("/about")}>{d.aboutLink}</Link>
            </div>
            <p className="legal-note">
              {d.legalPrefix}<Link href={loc("/terms")}>{dict.common.terms}</Link>{d.legalAnd}
              <Link href={loc("/privacy")}>{dict.common.privacy}</Link>{d.legalSuffix}
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
