import type { Metadata } from "next";
import Link from "next/link";
import DiscordInstallButton from "@/components/DiscordInstallButton";
import FaqSection from "@/components/FaqSection";
import { discordConfigured, discordInstallUrl } from "@/lib/discord";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";
import { DOCS_URL } from "@/lib/subdomains";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  const d = dict.giveaway;
  return pageMeta({
    title: d.metaTitle,
    description: d.metaDescription,
    locale,
    canonical: localizePath("/giveaway", locale),
    ogUrl: `${SITE_URL}${localizePath("/giveaway", locale)}`,
    ogTitle: d.metaOgTitle,
    twitterDescription: d.metaTwitterDescription,
    languages: hreflangAlternates("/giveaway"),
  });
}

export default async function GiveawayPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.giveaway;
  const installUrl = discordInstallUrl();
  const configured = discordConfigured();
  const STEPS = [
    { title: dict.discordPage.setupStepTitle, text: dict.discordPage.setupStepText },
    { title: d.step2Title, text: d.step2Text },
    { title: d.step3Title, text: d.step3Text },
  ];
  return (
    <div className="wrap page signature-page discord-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
        <p className="lead">{d.lead}</p>
        <div className="btn-row">
          {configured && installUrl ? (
            <DiscordInstallButton
              className="btn btn-primary"
              installUrl={installUrl}
              label={d.addBot}
            />
          ) : (
            <span className="btn btn-primary discord-soon" aria-disabled="true">
              {d.botSoon}
            </span>
          )}
          <Link className="btn btn-outline" href={loc("/pricing")}>{d.seePricing}</Link>
        </div>
        {configured && installUrl ? (
          <p className="discord-status-note">{dict.discordPage.phoneNote}</p>
        ) : null}
        <div className="trust-row mechanism-row" aria-label={d.mechAria}>
          <span><b>1</b>{d.mech1}</span>
          <span><b>50</b>{d.mech2}</span>
          <span><b>100</b>{d.mech3}</span>
        </div>
      </div>

      <div className="grid signature-steps discord-steps">
        {STEPS.map((step, index) => (
          <section className="card feature-card" key={step.title}>
            <span className="step-num">0{index + 1}</span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </section>
        ))}
      </div>

      <section className="signature-section discord-commands">
        <div className="section-head compact-head">
          <span className="eyebrow">{d.waysEyebrow}</span>
          <h2>{d.waysTitle}</h2>
        </div>
        <div className="grid signature-steps">
          {d.ways.map((way) => (
            <section className="card feature-card" key={way.title}>
              <h3>{way.title}</h3>
              <p>{way.text}</p>
            </section>
          ))}
        </div>
        <p className="discord-permissions">
          {d.onePassA}
          <Link href={`${DOCS_URL}/#discord-bot`}>{d.onePassDocs}</Link>
          {d.onePassB}
        </p>
      </section>

      <section className="section section-compact">
        <div className="home-strip">
          <div>
            <span className="eyebrow">{d.honestEyebrow}</span>
            <h2>{d.honestTitle}</h2>
            <p>{d.honestText}</p>
          </div>
          <div className="btn-row home-strip-ctas">
            {configured && installUrl ? (
              <DiscordInstallButton
                className="btn btn-primary"
                installUrl={installUrl}
                label={d.addBot}
              />
            ) : (
              <Link className="btn btn-primary" href={`${DOCS_URL}/#discord-bot`}>{d.readDocs}</Link>
            )}
            <Link className="btn btn-outline" href={loc("/trust")}>{d.trustSafety}</Link>
          </div>
        </div>
      </section>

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
              {configured && installUrl ? (
                <DiscordInstallButton
                  className="btn btn-primary"
                  installUrl={installUrl}
                  label={d.addBot}
                />
              ) : (
                <Link className="btn btn-primary" href={loc("/discord")}>{d.discordBtn}</Link>
              )}
              <Link className="btn btn-outline" href={loc("/pricing")}>{d.seePricing}</Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
