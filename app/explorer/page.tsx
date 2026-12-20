import type { Metadata } from "next";
import Link from "next/link";
import ExplorerLookup from "./ExplorerLookup";
import { getExplorerStats } from "@/lib/explorer";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";

export const metadata: Metadata = pageMeta({
  title: "Explorer",
  description: "Look up any public Spiral Pass and see aggregate verification stats. Private passes are never listed.",
  canonical: "/explorer",
  ogUrl: `${SITE_URL}/explorer`,
  ogDescription: "Look up public Spiral Passes. Private passes are never listed.",
  image: null,
  siteName: null,
  type: null,
  twitter: false,
});

/**
 * Explorer — read-only demo page. Public passes only: the lookup
 * goes through the existing public GET /api/verify/:id, so private
 * passes answer 404 exactly as the API does. Stats are aggregate
 * counts only (lib/explorer.ts) — no profiles, no per-user rows.
 * Local only for now: not in the sitemap until Dev approves the page.
 */
export default async function ExplorerPage() {
  const stats = await getExplorerStats();
  return (
    <div className="wrap page signature-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Explorer</span>
        <h1>Public passes, <span className="accent">in the open.</span></h1>
        <p className="lead">
          Look up any public Spiral Pass by id, @handle, or short code.
          Private passes are never listed — they answer the same 404
          as a pass that does not exist.
        </p>
      </div>

      <ExplorerLookup />

      <section className="signature-section">
        <div className="section-head compact-head">
          <span className="eyebrow">Network</span>
          <h2>Aggregate stats</h2>
        </div>
        {stats ? (
          <>
            <div className="explorer-stats">
              <div className="card explorer-stat">
                <strong>{stats.publicPasses}</strong>
                <span>Public passes</span>
              </div>
              <div className="card explorer-stat">
                <strong>{stats.verifiedHuman}</strong>
                <span>Verified Human</span>
              </div>
              <div className="card explorer-stat">
                <strong>{stats.communityVerified}</strong>
                <span>Community Verified</span>
              </div>
            </div>
            <p className="small">
              Counts only — no profiles, no wallet addresses. As of{" "}
              {new Date(stats.asOf).toLocaleString("en-US", { timeZone: "UTC" })} UTC.
            </p>
          </>
        ) : (
          <p className="notice">
            Aggregate stats are unavailable right now (no database
            connected in this environment). Pass lookup above still
            works through the public API.
          </p>
        )}
        <div className="notice signature-notice">
          A social pass is never Verified Human: Community Verified
          (max 40 points) fits low-value use only. Integrators should
          check <code>verifiedHuman</code> in the API response — see{" "}
          <Link href="/docs">the docs</Link>.
        </div>
      </section>
    </div>
  );
}
