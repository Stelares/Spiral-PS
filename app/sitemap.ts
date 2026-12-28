import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/pass";
import { DOCS_URL, STATUS_URL, SUPPORT_URL } from "@/lib/subdomains";

// Each surface lists its canonical host: Docs / Support / Status live
// on their own subdomains, everything else on www. The proxy serves
// exactly one route per subdomain, so the sitemap must not point a
// subdomain page back at www.
//
// One <url> entry per locale version (F3, 2026-12-28): every www page
// gets an en, a pt-BR and an es entry, each carrying the full hreflang
// alternates set; the three subdomain surfaces get one entry each,
// with alternates on their own subdomain host (their /pt-BR/ and
// /es/ versions exist there). /p/demo and /pass/demo stay out: their
// canonical is /@demo, which is listed.
//
// lastmod is per entry (a map, not one constant): the date of the last
// content/metadata pass that touched that page. This pass (2026-12-28,
// locale-aware canonical + hreflang on every listed page) touched
// them all, so every entry reads 2026-12-28 today; a later pass bumps
// only the entries it touches.
const LASTMOD = "2026-12-28";

const WWW: { path: string; priority: number }[] = [
  { path: "/", priority: 1 },
  { path: "/verify", priority: 0.7 },
  { path: "/pass", priority: 0.7 },
  { path: "/@demo", priority: 0.7 },
  { path: "/discord", priority: 0.7 },
  // /giveaway IS listed (Dev decision, 2026-12-19): the page is
  // live in production since 2026-12-18 (200 confirmed) and must
  // be discoverable. /explorer is listed since the 2026-12-26 audit
  // fix pass: it shows real aggregate stats via getExplorerStats()
  // (counts only, no profiles) and the page is server-rendered.
  { path: "/giveaway", priority: 0.7 },
  { path: "/explorer", priority: 0.7 },
  { path: "/pricing", priority: 0.7 },
  { path: "/about", priority: 0.7 },
  { path: "/transparency", priority: 0.7 },
  { path: "/trust", priority: 0.7 },
  { path: "/privacy", priority: 0.7 },
  { path: "/terms", priority: 0.7 },
];

const SUBDOMAINS: { base: string; priority: number }[] = [
  { base: SUPPORT_URL, priority: 0.7 },
  { base: STATUS_URL, priority: 0.7 },
  { base: DOCS_URL, priority: 0.7 },
];

function alternates(base: string, path: string) {
  return {
    languages: {
      en: `${base}${path}`,
      "pt-BR": `${base}/pt-BR${path === "/" ? "" : path}`,
      es: `${base}/es${path === "/" ? "" : path}`,
      "x-default": `${base}${path}`,
    },
  };
}

export default function sitemap(): MetadataRoute.Sitemap {
  const out: MetadataRoute.Sitemap = [];
  for (const { path, priority } of WWW) {
    for (const locale of ["en", "pt-BR", "es"] as const) {
      const url =
        locale === "en"
          ? path === "/"
            ? SITE_URL
            : `${SITE_URL}${path}`
          : `${SITE_URL}/${locale}${path === "/" ? "" : path}`;
      out.push({
        url,
        lastModified: new Date(LASTMOD),
        changeFrequency: "weekly" as const,
        priority,
        alternates: alternates(SITE_URL, path),
      });
    }
  }
  for (const { base, priority } of SUBDOMAINS) {
    out.push({
      url: `${base}/`,
      lastModified: new Date(LASTMOD),
      changeFrequency: "weekly" as const,
      priority,
      alternates: alternates(base, "/"),
    });
  }
  return out;
}
