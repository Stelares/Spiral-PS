import { getDictionary } from "@/lib/i18n-server";
import { getProviderStatus } from "@/lib/oidc";

/**
 * The single "Continue with Google" button (C2). Was written out
 * verbatim in components/VerifyWithoutWallet.tsx and
 * app/auth/sign-in/page.tsx — same link, same disabled
 * "not configured yet" fallback; only `next` differs.
 *
 * `next` is a same-site path from our own code (e.g. "/verify") —
 * the start route validates it with lib/oidc `sanitizeNext` before
 * redirecting, so this never becomes an open redirect.
 *
 * Server component: it reads the provider status itself, so callers
 * do not need their own `getProviderStatus("google")`.
 */
export default async function GoogleSignInButton({ next }: { next?: string }) {
  const google = getProviderStatus("google");
  const dict = await getDictionary();
  if (!google.configured) {
    return (
      <button className="btn btn-outline auth-btn" type="button" disabled>
        {dict.googleButton.notConfigured}
      </button>
    );
  }
  return (
    <a
      className="btn btn-outline auth-btn"
      href={next ? `/api/auth/oidc/google/start?next=${next}` : "/api/auth/oidc/google/start"}
    >
      {dict.googleButton.continue}
    </a>
  );
}
