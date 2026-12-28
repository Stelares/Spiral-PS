import type { Metadata } from "next";
import Link from "next/link";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const d = dict.pricingCancelled;
  return {
    ...pageMeta({
      title: d.metaTitle,
      description: d.metaDescription,
      openGraph: false,
      twitter: false,
      // No hreflang (F7): this page is noindex — alternates would
      // contradict it. (languages was also dead here: pageMeta only
      // emits alternates when a canonical is set.)
    }),
    robots: { index: false, follow: false },
  };
}

export default async function PricingCancelledPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.pricingCancelled;

  return (
    <div className="wrap page signature-page pricing-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>
          {d.heroTitleA}<span className="accent">{d.heroTitleB}</span>
        </h1>
        <p className="lead">{d.lead}</p>
      </div>
      <div className="btn-row home-strip-ctas">
        <Link className="btn btn-primary" href={loc("/pricing")}>
          {d.backPricing}
        </Link>
        <Link className="btn btn-outline" href={loc("/discord")}>
          {d.addBot}
        </Link>
      </div>
    </div>
  );
}
