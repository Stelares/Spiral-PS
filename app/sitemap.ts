import type { MetadataRoute } from "next";

// Each surface lists its canonical host: Docs / Support / Status live
// on their own subdomains, everything else on www. The proxy serves
// exactly one route per subdomain, so the sitemap must not point a
// subdomain page back at www.
const ENTRIES: { url: string; priority: number }[] = [
  { url: "https://www.spiralid.com", priority: 1 },
  { url: "https://www.spiralid.com/verify", priority: 0.7 },
  { url: "https://www.spiralid.com/pass", priority: 0.7 },
  { url: "https://www.spiralid.com/@demo", priority: 0.7 },
  { url: "https://www.spiralid.com/discord", priority: 0.7 },
  // /giveaway IS listed (Dev decision, 2026-12-19): the page is
  // live in production since 2026-12-18 (200 confirmed) and must
  // be discoverable. /explorer stays OUT of the sitemap — no
  // approval from Dev yet.
  { url: "https://www.spiralid.com/giveaway", priority: 0.7 },
  { url: "https://www.spiralid.com/pricing", priority: 0.7 },
  { url: "https://support.spiralid.com/", priority: 0.7 },
  { url: "https://status.spiralid.com/", priority: 0.7 },
  { url: "https://www.spiralid.com/about", priority: 0.7 },
  { url: "https://www.spiralid.com/trust", priority: 0.7 },
  { url: "https://docs.spiralid.com/", priority: 0.7 },
  { url: "https://www.spiralid.com/privacy", priority: 0.7 },
  { url: "https://www.spiralid.com/terms", priority: 0.7 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  return ENTRIES.map((entry) => ({
    url: entry.url,
    changeFrequency: "weekly" as const,
    priority: entry.priority,
  }));
}
