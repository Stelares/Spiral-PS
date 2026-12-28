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
    title: dict.terms.metaTitle,
    description: dict.terms.metaDescription,
    locale,
    canonical: localizePath("/terms", locale),
    ogUrl: `${SITE_URL}${localizePath("/terms", locale)}`,
    languages: hreflangAlternates("/terms"),
  });
}

export default async function TermsPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const d = dict.terms;
  return (
    <div className="wrap-text page prose signature-page legal-page">
      <span className="eyebrow">{d.eyebrow}</span>
      <h1>{d.title}</h1>
      <p className="updated">{d.updated}</p>
      {locale !== "en" ? <p className="notice">{d.divergenceNote}</p> : null}
      <p>
        {d.intro.pre}
        <a href={`mailto:${d.intro.link}`}>{d.intro.link}</a>
        {d.intro.post}
      </p>

      <LegalSections sections={d.sections} />
    </div>
  );
}
