import type { Metadata } from "next";
import Link from "next/link";
import DiscordInstallButton from "@/components/DiscordInstallButton";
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
  const d = dict.discordPage;
  return pageMeta({
    title: d.metaTitle,
    description: d.metaDescription,
    locale,
    canonical: localizePath("/discord", locale),
    ogUrl: `${SITE_URL}${localizePath("/discord", locale)}`,
    ogTitle: d.metaOgTitle,
    twitterDescription: d.metaTwitterDescription,
    languages: hreflangAlternates("/discord"),
  });
}

export default async function DiscordPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.discordPage;
  const installUrl = discordInstallUrl();
  const configured = discordConfigured();
  const STEPS = [
    { title: d.setupStepTitle, text: d.setupStepText },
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
          <Link className="btn btn-outline" href={loc("/verify")}>{d.getVerifiedFirst}</Link>
        </div>
        {configured && installUrl ? (
          <p className="discord-status-note">{d.phoneNote}</p>
        ) : null}
        {!configured ? (
          <p className="discord-status-note">{d.notConfiguredNote}</p>
        ) : null}
        <div className="trust-row mechanism-row" aria-label={d.mechAria}>
          <span><b>1</b>{d.mech1}</span>
          <span><b>50</b>{d.mech2}</span>
          <span><b>1</b>{d.mech3}</span>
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
          <span className="eyebrow">{d.commandsEyebrow}</span>
          <h2>{d.commandsTitle}</h2>
        </div>
        <div className="card discord-command-card">
          {d.commands.map((command) => (
            <div className="discord-command-row" key={command.cmd}>
              <code>{command.cmd}</code>
              <span>{command.text}</span>
            </div>
          ))}
        </div>
        <p className="discord-permissions">
          {d.permissionsA}
          <strong>{d.permissionsManageRoles}</strong>
          {d.permissionsB}
          <Link href={`${DOCS_URL}/#discord-bot`}>{d.permissionsDocs}</Link>
          {d.permissionsC}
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
                label={d.addBotShort}
              />
            ) : (
              <Link className="btn btn-primary" href={`${DOCS_URL}/#discord-bot`}>{d.readDocs}</Link>
            )}
            <Link className="btn btn-outline" href={loc("/trust")}>{d.trustSafety}</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
