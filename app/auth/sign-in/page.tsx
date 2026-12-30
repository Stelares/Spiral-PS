import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import GoogleSignInButton from "@/components/GoogleSignInButton";
import { PasskeyLoginButton, PasskeySignupButton } from "@/components/PasskeyButtons";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { localizePath } from "@/lib/i18n";
import { isSafeConnectReturn } from "@/lib/oidc";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";
import { getSession } from "@/lib/session";
import { APP_URL } from "@/lib/subdomains";

export async function generateMetadata({ searchParams }: {
  searchParams: Promise<{ mode?: string }>;
}): Promise<Metadata> {
  const { mode } = await searchParams;
  const dict = await getDictionary();
  const locale = await getLocale();
  const isCreate = mode === "create";
  return {
    // The root layout template appends " — Spiral ID": a title that
    // already ends with it renders "Sign In — Spiral ID — Spiral ID"
    // in the tab (mobile review 2026-12-19).
    ...pageMeta({
      title: isCreate ? dict.auth.metaCreateTitle : dict.auth.metaSignInTitle,
      description: isCreate ? dict.auth.metaCreateDescription : dict.auth.metaSignInDescription,
      canonical: localizePath("/auth/sign-in", locale),
      openGraph: false,
      twitter: false,
      // No hreflang (F7): this page is noindex and lives under the
      // disallowed /auth/ path — alternates would contradict it.
    }),
    robots: { index: false, follow: false },
  };
}

/**
 * Sign-in / create-account entry point.
 *
 * - `mode=create`: the Create Account view — passkey signup with no
 *   wallet, no email. Before the signup routes existed, a wallet-less
 *   new user could not create an account at all (passkey registration
 *   required a session; Google was unconfigured).
 * - `return` is either a Spiral Connect authorize URL (same origin,
 *   known params only — session exists → continue there; no session
 *   → wallet sign-in at /verify, which returns there after signing)
 *   or a same-site dashboard destination (`/dashboard`,
 *   `/auth/account`, `/`): after passkey/Google login the
 *   browser goes there; wallet login always lands on the dashboard
 *   (its home). Anything else is ignored — never an open redirect.
 * - No `return`: signed-in users go to /dashboard; everyone else
 *   gets the sign-in page (wallet / Google / passkey).
 * - `error` (from an OIDC callback failure) shows a plain message.
 */

/** Same-site post-login destinations. `/dashboard` is the app root.
 *  `/verify` is allowlisted too: the wallet-free card there links to
 *  passkey signup with return=/verify, so a brand-new passkey user
 *  comes back to /verify for the human check instead of landing on
 *  the dashboard. Fixed allowlist — never an open redirect. */
function resolveDashboardReturn(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value === "/dashboard") return APP_URL;
  if (value === "/auth/account") return `${SITE_URL}/auth/account`;
  if (value === "/verify") return "/verify";
  if (value === "/") return "/";
  return null;
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ return?: string; error?: string; mode?: string }>;
}) {
  const { return: ret, error, mode } = await searchParams;
  const isCreate = mode === "create";
  const safeReturn = isSafeConnectReturn(ret) ? ret : null;
  const dashboardReturn = resolveDashboardReturn(ret);
  const session = await getSession().catch(() => null);
  if (session && safeReturn) redirect(safeReturn);
  if (session && dashboardReturn) redirect(dashboardReturn);
  if (session) redirect("/dashboard");
  if (safeReturn) redirect(`/verify?next=${encodeURIComponent(safeReturn)}`);

  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.auth;
  const errorMessage = error ? d.errors[error as keyof typeof d.errors] ?? d.errors.default : null;

  return (
    <div className="wrap page signature-page auth-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{isCreate ? d.createEyebrow : d.signInEyebrow}</span>
        <h1>
          {isCreate ? (
            <>
              {d.createTitleA}<span className="accent">{d.createTitleB}</span>
            </>
          ) : (
            <>
              {d.signInTitleA}<span className="accent">{d.signInTitleB}</span>
            </>
          )}
        </h1>
        <p className="lead">{isCreate ? d.createLead : d.signInLead}</p>
      </div>

      <div className="card auth-card rise rise-1">
        {errorMessage ? (
          <p className="auth-error" role="alert">{errorMessage}</p>
        ) : null}

        <div className="auth-methods">
          {isCreate ? (
            <>
              <PasskeySignupButton returnTo={dashboardReturn ?? undefined} dict={dict} />
              <p className="auth-method-note">{d.passkeyNote}</p>
            </>
          ) : null}

          <Link className="btn btn-primary auth-btn" href={loc("/verify")}>
            {d.walletButton}
          </Link>
          <p className="auth-method-note">{d.walletNote}</p>

          <GoogleSignInButton />
          <p className="auth-method-note">{d.googleNote}</p>

          <PasskeyLoginButton returnTo={dashboardReturn ?? undefined} dict={dict} />
          <p className="auth-method-note">{d.passkeyNoteShort}</p>

          {/* One shared note for both methods above (D8): signing in
              — with Google or a passkey — is not proof of humanity. */}
          <p className="auth-method-note">{dict.common.notProofOfHuman}</p>
        </div>

        {isCreate ? null : (
          <p className="auth-recover-link">
            <Link href={loc("/auth/recover")}>{d.recover.link}</Link>
          </p>
        )}

        <p className="legal-note">
          {d.legalPrefix}<Link href={loc("/terms")}>{dict.common.terms}</Link>{d.legalAnd}
          <Link href={loc("/privacy")}>{dict.common.privacy}</Link>{d.legalSuffix}
        </p>
      </div>

      <p className="auth-alt">
        {isCreate ? (
          <>
            {d.altCreatePrefix}<Link href={loc("/sign-in")}>{d.altCreateSignIn}</Link>{d.altCreateMid}
            <Link href={loc("/verify")}>{d.altCreateVerify}</Link>{d.altCreateSuffix}
          </>
        ) : (
          <>
            {d.altSignInPrefix}<Link href={loc("/sign-in?mode=create")}>{d.altSignInCreate}</Link>{d.altSignInMid}
            <Link href={loc("/verify")}>{d.altSignInVerify}</Link>{d.altSignInSuffix}
          </>
        )}
      </p>
    </div>
  );
}
