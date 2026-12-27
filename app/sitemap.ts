import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/pass";
import { DOCS_URL, STATUS_URL, SUPPORT_URL } from "@/lib/subdomains";

// Each surface lists its canonical host: Docs / Support / Status live
// on their own subdomains, everything else on www. The proxy serves
// exactly one route per subdomain, so the sitemap must not point a
// subdomain page back at www.
//
// lastmod: one date for all entries — the sitemap has no per-page
// modification tracking, so it records the last pass that reviewed
// the listed pages (2026-12-26: audit fix pass — /explorer promoted,
// lastmod added) rather than inventing per-page dates.
const LASTMOD = new Date("2026-12-26");

const ENTRIES: { url: string; priority: number }[] = [
  { url: SITE_URL, priority: 1 },
  { url: `${SITE_URL}/verify`, priority: 0.7 },
  { url: `${SITE_URL}/pass`, priority: 0.7 },
  { url: `${SITE_URL}/@demo`, priority: 0.7 },
  { url: `${SITE_URL}/discord`, priority: 0.7 },
  // /giveaway IS listed (Dev decision, 2026-12-19): the page is
  // live in production since 2026-12-18 (200 confirmed) and must
  // be discoverable. /explorer is listed since the 2026-12-26 audit
  // fix pass: it shows real aggregate stats via getExplorerStats()
  // (counts only, no profiles) and the page is server-rendered.
  { url: `${SITE_URL}/giveaway`, priority: 0.7 },
  { url: `${SITE_URL}/explorer`, priority: 0.7 },
  { url: `${SITE_URL}/pricing`, priority: 0.7 },
  { url: `${SUPPORT_URL}/`, priority: 0.7 },
  { url: `${STATUS_URL}/`, priority: 0.7 },
  { url: `${SITE_URL}/about`, priority: 0.7 },
  { url: `${SITE_URL}/transparency`, priority: 0.7 },
  { url: `${SITE_URL}/trust`, priority: 0.7 },
  { url: `${DOCS_URL}/`, priority: 0.7 },
  { url: `${SITE_URL}/privacy`, priority: 0.7 },
  { url: `${SITE_URL}/terms`, priority: 0.7 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  return ENTRIES.map((entry) => {
    // hreflang alternates for www pages (en canonical, pt-BR, es,
    // x-default). Subdomain surfaces (docs/support/status) have no
    // locale-prefixed form, so they carry no alternates.
    const isWww = entry.url.startsWith(SITE_URL);
    const path = isWww ? entry.url.slice(SITE_URL.length) || "/" : null;
    return {
      url: entry.url,
      lastModified: LASTMOD,
      changeFrequency: "weekly" as const,
      priority: entry.priority,
      ...(path
        ? {
            alternates: {
              languages: {
                en: `${SITE_URL}${path}`,
                "pt-BR": `${SITE_URL}/pt-BR${path === "/" ? "" : path}`,
                es: `${SITE_URL}/es${path === "/" ? "" : path}`,
                "x-default": `${SITE_URL}${path}`,
              },
            },
          }
        : {}),
    };
  });
}
