import type { Metadata } from "next";
import Link from "next/link";
import ExplorerLookup from "./ExplorerLookup";
import { getExplorerStats } from "@/lib/explorer";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localeTag, localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return pageMeta({
    title: dict.explorer.metaTitle,
    description: dict.explorer.metaDescription,
    canonical: localizePath("/explorer", locale),
    ogUrl: `${SITE_URL}${localizePath("/explorer", locale)}`,
    ogDescription: dict.explorer.metaOgDescription,
    image: null,
    siteName: null,
    type: null,
    twitter: false,
    languages: hreflangAlternates("/explorer"),
  });
}

/**
 * Explorer — read-only demo page. Public passes only: the lookup
 * goes through the existing public GET /api/verify/:id, so private
 * passes answer 404 exactly as the API does. Stats are aggregate
 * counts only (lib/explorer.ts) — no profiles, no per-user rows.
 * Listed in the sitemap since the 2026-12-26 audit fix pass.
 */
export default async function ExplorerPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const d = dict.explorer;
  const stats = await getExplorerStats();
  const dateTag = locale === "en" ? "en-US" : localeTag(locale);
  return (
    <div className="wrap page signature-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
        <p className="lead">{d.lead}</p>
      </div>

      <ExplorerLookup dict={dict} locale={locale} />

      <section className="signature-section">
        <div className="section-head compact-head">
          <span className="eyebrow">{d.networkEyebrow}</span>
          <h2>{d.networkTitle}</h2>
        </div>
        {stats ? (
          <>
            <div className="explorer-stats">
              <div className="card explorer-stat">
                <strong>{stats.publicPasses}</strong>
                <span>{d.statPublicPasses}</span>
              </div>
              <div className="card explorer-stat">
                <strong>{stats.verifiedHuman}</strong>
                <span>{d.statVerifiedHuman}</span>
              </div>
              <div className="card explorer-stat">
                <strong>{stats.communityVerified}</strong>
                <span>{d.statCommunityVerified}</span>
              </div>
            </div>
            <p className="small">
              {d.countsNoteA}
              {new Date(stats.asOf).toLocaleString(dateTag, { timeZone: "UTC" })}
              {d.countsNoteB}
            </p>
          </>
        ) : (
          <p className="notice">{d.statsUnavailable}</p>
        )}
        <div className="notice signature-notice">
          {d.socialNoteA}
          <code>verifiedHuman</code>
          {d.socialNoteB}
          <Link href="/docs">{d.socialNoteDocs}</Link>
          {d.socialNoteC}
        </div>
      </section>
    </div>
  );
}
