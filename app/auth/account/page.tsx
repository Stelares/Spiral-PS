import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AccountClient from "@/components/AccountClient";
import { hasRecoveryCodes, listLinkedAccounts } from "@/lib/auth-identity";
import { getProviderStatus } from "@/lib/oidc";
import { pageMeta } from "@/lib/page-meta";
import { maskAddress } from "@/lib/pass";
import { getSession } from "@/lib/session";

export const metadata: Metadata = {
  // The root layout template appends " — Spiral ID": a title that
  // already ends with it renders "Account — Spiral ID — Spiral ID"
  // in the tab (same bug as /auth/sign-in, mobile review 2026-12-19).
  ...pageMeta({
    title: "Account",
    description: "Your Spiral ID account: linked sign-in methods, recovery codes, and sign-out.",
    canonical: "/auth/account",
    openGraph: false,
    twitter: false,
  }),
  robots: { index: false, follow: false },
};

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const { notice } = await searchParams;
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
        <span className="eyebrow">Account</span>
        <h1>
          Your <span className="accent">account.</span>
        </h1>
        <p className="lead">
          Every way you can sign in to this Spiral identity — and how to get
          back in if you lose them all.
        </p>
      </div>

      {notice === "email-exists" ? (
        <p className="auth-notice" role="status">
          An account with this email already exists under a different sign-in
          method. We created a separate Spiral identity for this sign-in —
          your accounts were not merged. Link your wallet below if this is
          the same person.
        </p>
      ) : null}

      <AccountClient
        linked={linked}
        isIdentity={isIdentity}
        hasRecoveryCodes={hasCodes}
        googleConfigured={getProviderStatus("google").configured}
      />
    </div>
  );
}
