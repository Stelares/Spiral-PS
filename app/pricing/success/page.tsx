import type { Metadata } from "next";
import Link from "next/link";
import ClaimForm from "./claim-form";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const d = dict.pricingSuccess;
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

export default async function PricingSuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string | string[] }>;
}) {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.pricingSuccess;
  const params = await searchParams;
  const sessionId = Array.isArray(params.session_id)
    ? params.session_id[0]
    : params.session_id;

  return (
    <div className="wrap page signature-page pricing-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>
          {d.heroTitleA}<span className="accent">{d.heroTitleB}</span>
        </h1>
        <p className="lead">{d.lead}</p>
      </div>

      {sessionId ? (
        <ClaimForm sessionId={sessionId} dict={dict} locale={locale} />
      ) : (
        <div className="card discord-command-card">
          <h3>{d.receiptTitle}</h3>
          <p>
            {d.receiptTextA}
            <a href="mailto:support@spiralid.com">support@spiralid.com</a>
            {d.receiptTextB}
          </p>
        </div>
      )}

      <p className="pricing-note">
        {d.noteA}
        <a href="mailto:support@spiralid.com">support@spiralid.com</a>
        {d.noteB}
      </p>
      <div className="btn-row home-strip-ctas">
        <Link className="btn btn-outline" href={loc("/pricing")}>
          {d.backPricing}
        </Link>
        <Link className="btn btn-primary" href={loc("/discord")}>
          {d.addBot}
        </Link>
      </div>
    </div>
  );
}
