import type { Metadata } from "next";
import { redirect } from "next/navigation";
import DashboardClient from "@/components/DashboardClient";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { getSession } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  return {
    ...pageMeta({
      title: dict.dashboard.metaTitle,
      description: dict.dashboard.metaDescription,
      openGraph: false,
      twitter: false,
    }),
    robots: { index: false },
  };
}

// The dashboard is personal: never serve it (or its shell) without a
// valid session. Before this guard the page rendered for everyone and
// only the client-side session fetch gated the content, so a
// logged-out visitor got HTTP 200 on app.spiralid.com with the
// dashboard title and shell — it looked like the dashboard was open
// without logging in. Unauthenticated visitors now go to /sign-in
// (the real login page — wallet, passkey, Google), which
// returns them to the dashboard after signing in. They used to be
// sent to /verify, which only offers the wallet humanity flow and
// has no passkey/Google login — a passkey-only user could
// never get in from there.
export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await getSession().catch(() => null);
  if (!session) {
    // Keep the visitor in their locale: the /sign-in alias reads
    // x-spiral-locale and forwards to /pt-BR/auth/sign-in (or /es/),
    // but only when the request itself carries the prefix — an
    // unprefixed /sign-in from a pt-BR dashboard visit would land
    // on the English login page.
    const locale = await getLocale();
    redirect(`${localizePath("/sign-in", locale)}?return=/dashboard`);
  }
  const [dict, locale] = await Promise.all([getDictionary(), getLocale()]);
  return (
    <div className="page dash-page">
      <DashboardClient dict={dict} locale={locale} />
    </div>
  );
}
