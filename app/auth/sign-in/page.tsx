import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PasskeyLoginButton, PasskeySignupButton } from "@/components/PasskeyButtons";
import { getProviderStatus } from "@/lib/oidc";
import { getSession } from "@/lib/session";
import { APP_URL } from "@/lib/subdomains";

export const metadata: Metadata = {
  // The root layout template appends " — Spiral ID": a title that
  // already ends with it renders "Sign In — Spiral ID — Spiral ID"
  // in the tab (mobile review 2026-12-19).
  title: "Sign In",
  description:
    "Sign in to Spiral ID with your wallet, Google, or a passkey. Signing in with Google creates a Spiral identity — it does not prove you are human.",
  alternates: { canonical: "https://www.spiralid.com/auth/sign-in" },
  robots: { index: false, follow: false },
};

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
const RETURN_PARAM_KEYS = new Set([
  "response_type",
  "client_id",
  "redirect_uri",
  "scope",
  "state",
  "nonce",
  "code_challenge",
  "code_challenge_method",
]);

function isSafeConnectReturn(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value, "https://www.spiralid.com");
    if (url.pathname !== "/api/connect/authorize") return false;
    if (!url.searchParams.has("client_id") || !url.searchParams.has("redirect_uri")) return false;
    return [...url.searchParams.keys()].every((key) => RETURN_PARAM_KEYS.has(key));
  } catch {
    return false;
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  state_mismatch: "That sign-in attempt expired or did not start here. Please try again.",
  provider_error: "The provider did not complete the sign-in. Please try again.",
  provider_taken: "That provider account is already linked to a different Spiral identity. Sign in with the other identity, or unlink it there first.",
  code_exchange_failed: "We could not finish the sign-in with the provider. Please try again.",
  invalid_token: "The provider returned a sign-in token we could not verify. Please try again.",
  discovery_failed: "We could not reach the provider to start sign-in. Please try again later.",
  identity_error: "We could not open or link your Spiral identity. Please try again.",
  rate_limited: "Too many sign-in attempts. Please wait a minute and try again.",
};

/** Same-site post-login destinations. `/dashboard` is the app root.
 *  `/verify` is allowlisted too: the wallet-free card there links to
 *  passkey signup with return=/verify, so a brand-new passkey user
 *  comes back to /verify for the human check instead of landing on
 *  the dashboard. Fixed allowlist — never an open redirect. */
function resolveDashboardReturn(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value === "/dashboard") return APP_URL;
  if (value === "/auth/account") return "https://www.spiralid.com/auth/account";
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

  const google = getProviderStatus("google");
  const errorMessage = error ? ERROR_MESSAGES[error] ?? "Sign-in failed. Please try again." : null;

  return (
    <div className="wrap page signature-page auth-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{isCreate ? "Create Account" : "Sign In"}</span>
        <h1>
          {isCreate ? (
            <>
              Create your <span className="accent">account.</span>
            </>
          ) : (
            <>
              Welcome <span className="accent">back.</span>
            </>
          )}
        </h1>
        <p className="lead">
          {isCreate
            ? "Create a Spiral identity with a passkey — no wallet, no email, no documents. You can link a wallet later to add on-chain evidence."
            : "Sign in to your Spiral identity. Your wallet adds on-chain history as evidence — Google only opens the door."}
        </p>
      </div>

      <div className="card auth-card rise rise-1">
        {errorMessage ? (
          <p className="auth-error" role="alert">{errorMessage}</p>
        ) : null}

        <div className="auth-methods">
          {isCreate ? (
            <>
              <PasskeySignupButton returnTo={dashboardReturn ?? undefined} />
              <p className="auth-method-note">
                A passkey lives on this device — face, fingerprint or PIN.
                No wallet, no email. It does NOT prove you are human —
                Verified Human needs a linked wallet with on-chain
                history, a fresh human check, and a wallet active 90+
                days. You will get one-time recovery codes to keep
                somewhere safe.
              </p>
            </>
          ) : null}

          <Link className="btn btn-primary auth-btn" href="/verify">
            Continue with Wallet
          </Link>
          <p className="auth-method-note">
            Connect your wallet and sign one free message. A wallet adds
            on-chain history as evidence — one part of earning the
            Verified Human seal, which also needs a fresh human check.
          </p>

          {google.configured ? (
            <a className="btn btn-outline auth-btn" href="/api/auth/oidc/google/start">
              Continue with Google
            </a>
          ) : (
            <button className="btn btn-outline auth-btn" type="button" disabled>
              Continue with Google — not configured yet
            </button>
          )}
          <p className="auth-method-note">
            Signing in with Google creates a Spiral identity. It
            does NOT prove you are human — Verified Human needs a linked
            wallet with on-chain history, a fresh human check, and a
            wallet active 90+ days.
          </p>

          <PasskeyLoginButton returnTo={dashboardReturn ?? undefined} />
          <p className="auth-method-note">
            A passkey signs you in on this device. It does NOT prove you
            are human — Verified Human needs a linked wallet with
            on-chain history, a fresh human check, and a wallet active
            90+ days.
          </p>
        </div>

        <p className="legal-note">
          By signing in, you agree to our <Link href="/terms">Terms of Service</Link> and{" "}
          <Link href="/privacy">Privacy Policy</Link>. We never see your Google
          password, and we store only a hash of your provider
          account — never your email address.
        </p>
      </div>

      <p className="auth-alt">
        {isCreate ? (
          <>
            Already have an account? <Link href="/sign-in">Sign in</Link> — or{" "}
            <Link href="/verify">get verified</Link> with your wallet.
          </>
        ) : (
          <>
            New here? <Link href="/sign-in?mode=create">Create your account</Link> with a
            passkey — no wallet needed. Or <Link href="/verify">get verified</Link> — one
            signature, no documents, no biometrics.
          </>
        )}
      </p>
    </div>
  );
}
