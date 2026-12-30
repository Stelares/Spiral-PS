import type { Metadata } from "next";
import Link from "next/link";
import Reveal from "@/components/Reveal";
import StatusClient from "./StatusClient";
import { getDb } from "@/lib/db";
import { publicHealthView, runHealthCheck } from "@/lib/health-check";
import { getHealthHistory, type HealthHistory } from "@/lib/health-samples";
import { DOCS_URL, STATUS_URL, SUPPORT_URL } from "@/lib/subdomains";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizedCanonicalUrl, type Dictionary } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  // Canonical is the subdomain root in its own locale; the hreflang
  // set lives on the subdomain too (F2).
  return pageMeta({
    title: dict.status.metaTitle,
    description: dict.status.metaDescription,
    locale,
    canonical: localizedCanonicalUrl("/", locale, STATUS_URL),
    ogUrl: localizedCanonicalUrl("/", locale, STATUS_URL),
    languages: hreflangAlternates("/", STATUS_URL),
  });
}

function formatUtc(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale === "en" ? "en-US" : locale, { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
}

/**
 * Uptime + incident history, rendered on the server from the
 * health samples /api/health records (lib/health-samples.ts).
 * No samples yet means sampling just started — the page says so
 * instead of inventing a percentage.
 */
function HistorySection({ history, dict, locale }: { history: HealthHistory | null; dict: Dictionary; locale: string }) {
  const d = dict.status;
  return (
    <section className="card feature-card" aria-label="Uptime history">
      <span className="eyebrow">{d.historyEyebrow}</span>
      <h3>
        {history && history.uptimePercent !== null
          ? `${history.uptimePercent}${d.historyUptimeSuffix}`
          : d.historyTitle}
      </h3>
      {history === null ? (
        <p>{d.historyUnavailable}</p>
      ) : history.samples === 0 ? (
        <p>{d.historyEmpty}</p>
      ) : (
        <>
          <p>
            {history.uptimePercent}
            {d.historyTextA}
            {history.samples}
            {d.historyTextB}
            {history.windowDays}
            {d.historyTextC}
            {formatUtc(history.oldestSampleAt ?? "", locale)}{d.historyTextD}
            {formatUtc(history.newestSampleAt ?? "", locale)}
            {d.historyTextE}
          </p>
          {history.incidents.length === 0 ? (
            <p>{d.noIncidents}{history.windowDays}{d.noIncidentsSuffix}</p>
          ) : (
            <ul>
              {history.incidents.map((incident) => (
                <li key={incident.startedAt}>
                  {formatUtc(incident.startedAt, locale)} UTC —{" "}
                  {incident.endedAt
                    ? `${d.incidentRecovered}${formatUtc(incident.endedAt, locale)} UTC`
                    : d.incidentOngoing}{" "}
                  ({incident.samples}
                  {incident.samples === 1 ? d.incidentSamples : d.incidentSamplesPlural})
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

export default async function StatusPage() {
  // Server-rendered first paint (audit 2026-12-26 §7.5): the real
  // health state is in the HTML, so a visitor without JS — or a
  // crawler — sees the state instead of "Checking…". StatusClient
  // below keeps the 30-second live refresh from the same check.
  // P2-10 — the initial health passed to the client is the same
  // trimmed public view /api/health returns: the full check names
  // infrastructure internals (store, chains, webhooks, history)
  // and must not ride into the page's serialized props either.
  const [health, history] = await Promise.all([
    runHealthCheck().catch(() => null),
    getHealthHistory(getDb()).catch(() => null),
  ]);
  const dict = await getDictionary();
  const locale = await getLocale();
  const d = dict.status;
  return (
    <div className="page signature-page">
      <div className="wrap">
        <div className="page-hero rise">
          <div>
            <span className="eyebrow">{d.eyebrow}</span>
            <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
            <p className="lead">{d.lead}</p>
          </div>
        </div>

        <Reveal>
          <section className="trust-section">
            <StatusClient initialHealth={health ? publicHealthView(health) : null} dict={dict} />
          </section>
        </Reveal>

        <Reveal>
          <HistorySection history={history} dict={dict} locale={locale} />
        </Reveal>

        <Reveal>
          <div className="cta-band">
            <span className="eyebrow">{d.ctaEyebrow}</span>
            <h2>{d.ctaTitle}</h2>
            <p className="lead">
              {d.ctaTextA}
              <a href="mailto:support@spiralid.com">support@spiralid.com</a>
              {d.ctaTextB}
            </p>
            <div className="btn-row">
              <Link className="btn btn-primary" href={SUPPORT_URL}>{d.ctaSupport}</Link>
              <Link className="btn btn-outline" href={DOCS_URL}>{d.ctaDocs}</Link>
            </div>
          </div>
        </Reveal>
      </div>
    </div>
  );
}
