import type { Metadata } from "next";
import Link from "next/link";
import Reveal from "@/components/Reveal";
import StatusClient from "./StatusClient";
import { getDb } from "@/lib/db";
import { runHealthCheck } from "@/lib/health-check";
import { getHealthHistory, type HealthHistory } from "@/lib/health-samples";
import { DOCS_URL, STATUS_URL, SUPPORT_URL } from "@/lib/subdomains";
import { pageMeta } from "@/lib/page-meta";

export const metadata: Metadata = pageMeta({
  title: "Status",
  description: "Live status of Spiral ID: database, blockchain RPCs, rate limiting and the Discord bot.",
  canonical: `${STATUS_URL}/`,
  ogUrl: `${STATUS_URL}/`,
});

function formatUtc(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
}

/**
 * Uptime + incident history, rendered on the server from the
 * health samples /api/health records (lib/health-samples.ts).
 * No samples yet means sampling just started — the page says so
 * instead of inventing a percentage.
 */
function HistorySection({ history }: { history: HealthHistory | null }) {
  return (
    <section className="card feature-card" aria-label="Uptime history">
      <span className="eyebrow">History · Last 30 days</span>
      <h3>
        {history && history.uptimePercent !== null
          ? `${history.uptimePercent}% uptime`
          : "Uptime history"}
      </h3>
      {history === null ? (
        <p>
          History is unavailable right now (no database connected in this
          environment). The live status above still works.
        </p>
      ) : history.samples === 0 ? (
        <p>
          No health samples recorded yet — sampling started with this
          release, so uptime and incidents appear here as samples
          accumulate (one sample per health probe, at most every 5 minutes).
        </p>
      ) : (
        <>
          <p>
            {history.uptimePercent}% of {history.samples} sampled health
            checks in the last {history.windowDays} days reported healthy.
            Samples run from {formatUtc(history.oldestSampleAt ?? "")} to{" "}
            {formatUtc(history.newestSampleAt ?? "")} UTC.
          </p>
          {history.incidents.length === 0 ? (
            <p>No incidents in the last {history.windowDays} days.</p>
          ) : (
            <ul>
              {history.incidents.map((incident) => (
                <li key={incident.startedAt}>
                  {formatUtc(incident.startedAt)} UTC —{" "}
                  {incident.endedAt
                    ? `recovered ${formatUtc(incident.endedAt)} UTC`
                    : "still ongoing"}{" "}
                  ({incident.samples} degraded sample{incident.samples === 1 ? "" : "s"})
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
  const [health, history] = await Promise.all([
    runHealthCheck().catch(() => null),
    getHealthHistory(getDb()).catch(() => null),
  ]);
  return (
    <div className="page signature-page">
      <div className="wrap">
        <div className="page-hero rise">
          <div>
            <span className="eyebrow">Status</span>
            <h1>Is Spiral ID <span className="accent">up?</span></h1>
            <p className="lead">
              Live, from the same health check our uptime monitor uses —
              database, blockchain RPCs and rate limiting, plus the Discord
              bot. No green lights faked by a static page.
            </p>
          </div>
        </div>

        <Reveal>
          <section className="trust-section">
            <StatusClient initialHealth={health} />
          </section>
        </Reveal>

        <Reveal>
          <HistorySection history={history} />
        </Reveal>

        <Reveal>
          <div className="cta-band">
            <span className="eyebrow">Something Down?</span>
            <h2>Tell us.</h2>
            <p className="lead">
              If this page says degraded and you can&apos;t verify, write to{" "}
              <a href="mailto:support@spiralid.com">support@spiralid.com</a> with
              what you tried and what you saw.
            </p>
            <div className="btn-row">
              <Link className="btn btn-primary" href={SUPPORT_URL}>Support</Link>
              <Link className="btn btn-outline" href={DOCS_URL}>Docs</Link>
            </div>
          </div>
        </Reveal>
      </div>
    </div>
  );
}
