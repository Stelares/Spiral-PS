import type { Metadata } from "next";
import LegalSections from "@/components/LegalSections";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return pageMeta({
    title: dict.privacy.metaTitle,
    description: dict.privacy.metaDescription,
    locale,
    canonical: localizePath("/privacy", locale),
    ogUrl: `${SITE_URL}${localizePath("/privacy", locale)}`,
    languages: hreflangAlternates("/privacy"),
  });
}

export default async function PrivacyPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const d = dict.privacy;
  return (
    <div className="wrap-text page prose signature-page legal-page">
      <span className="eyebrow">{d.eyebrow}</span>
      <h1>{d.title}</h1>
      <p className="updated">{d.updated}</p>
      {locale !== "en" ? <p className="notice">{d.divergenceNote}</p> : null}
      <p>
        {d.introA}
        {dict.common.withoutDocs}
        {d.introB}
        <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>
        {d.introC}
      </p>

      <LegalSections sections={d.sections} />
    </div>
  );
}
