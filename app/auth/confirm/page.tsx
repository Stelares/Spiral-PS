import type { Metadata } from "next";
import { redirect } from "next/navigation";
import ConfirmClient from "@/components/ConfirmClient";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { usableSignInMethods } from "@/lib/recent-sign-in";
import { getSession } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return {
    ...pageMeta({
      title: dict.auth.confirm.metaTitle,
      description: dict.auth.confirm.metaDescription,
      canonical: localizePath("/auth/confirm", locale),
      openGraph: false,
      twitter: false,
    }),
    robots: { index: false, follow: false },
  };
}

/** Sign in again before changing sign-in methods (lib/recent-sign-in.ts). */
export default async function ConfirmPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const session = await getSession().catch(() => null);
  if (!session) redirect(localizePath("/auth/sign-in", locale));

  const d = dict.auth.confirm;
  return (
    <div className="wrap page signature-page auth-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>
          {d.titleA}<span className="accent">{d.titleB}</span>
        </h1>
        <p className="lead">{d.lead}</p>
      </div>
      <ConfirmClient
        methods={await usableSignInMethods(session)}
        identityId={session.identityId ?? null}
        walletAddress={session.address.toLowerCase()}
        accountHref={localizePath("/auth/account", locale)}
        dict={dict}
      />
    </div>
  );
}
