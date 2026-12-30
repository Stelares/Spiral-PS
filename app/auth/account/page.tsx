import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AccountClient from "@/components/AccountClient";
import { hasRecoveryCodes, listLinkedAccounts } from "@/lib/auth-identity";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { localizePath } from "@/lib/i18n";
import { getProviderStatus } from "@/lib/oidc";
import { pageMeta } from "@/lib/page-meta";
import { maskAddress } from "@/lib/pass";
import { getSession } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  return {
    // The root layout template appends " — Spiral ID": a title that
    // already ends with it renders "Account — Spiral ID — Spiral ID"
    // in the tab (same bug as /auth/sign-in, mobile review 2026-12-19).
    ...pageMeta({
      title: dict.account.metaTitle,
      description: dict.account.metaDescription,
      canonical: localizePath("/auth/account", locale),
      openGraph: false,
      twitter: false,
    }),
    robots: { index: false, follow: false },
  };
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const dict = await getDictionary();
  const d = dict.account;
  const { notice, error } = await searchParams;
  const session = await getSession().catch(() => null);
  if (!session) redirect("/auth/sign-in");

  const isIdentity = Boolean(session.identityId);
  const linked = session.identityId
    ? (await listLinkedAccounts(session.identityId).catch(() => [])).map((account) => ({
        provider: account.provider,
        display: account.display,
        createdAt: account.createdAt,
      }))
    : session.address
      ? [{ provider: "wallet", display: maskAddress(session.address), createdAt: null as string | null }]
      : [];
  const hasCodes = session.identityId
    ? await hasRecoveryCodes(session.identityId).catch(() => false)
    : false;

  return (
    <div className="wrap page signature-page auth-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>
          {d.heroTitleA}<span className="accent">{d.heroTitleB}</span>
        </h1>
        <p className="lead">{d.lead}</p>
      </div>

      {notice === "email-exists" ? (
        <p className="auth-notice" role="status">
          {d.emailExists}
        </p>
      ) : null}

      {error ? (
        <p className="auth-error" role="alert">
          {dict.auth.errors[error as keyof typeof dict.auth.errors] ?? dict.auth.errors.default}
        </p>
      ) : null}

      <AccountClient
        needsSignIn={error === "recent_auth"}
        linked={linked}
        isIdentity={isIdentity}
        hasRecoveryCodes={hasCodes}
        googleConfigured={getProviderStatus("google").configured}
        dict={dict}
      />
    </div>
  );
}
