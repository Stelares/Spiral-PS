import type { Metadata } from "next";
import { redirect } from "next/navigation";
import RecoverClient from "@/components/RecoverClient";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { getSession } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return {
    ...pageMeta({
      title: dict.auth.recover.metaTitle,
      description: dict.auth.recover.metaDescription,
      canonical: localizePath("/auth/recover", locale),
      openGraph: false,
      twitter: false,
    }),
    robots: { index: false, follow: false },
  };
}

/** Sign in with a recovery code, for people who lost every other method. */
export default async function RecoverPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const accountHref = localizePath("/auth/account", locale);
  if (await getSession().catch(() => null)) redirect(accountHref);

  const d = dict.auth.recover;
  return (
    <div className="wrap page signature-page auth-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>
          {d.titleA}<span className="accent">{d.titleB}</span>
        </h1>
        <p className="lead">{d.lead}</p>
      </div>
      <RecoverClient dict={dict} accountHref={accountHref} signInHref={localizePath("/auth/sign-in", locale)} />
    </div>
  );
}
