import Link from "next/link";
import { PasskeyLoginButton } from "@/components/PasskeyButtons";
import { getProviderStatus } from "@/lib/oidc";

/**
 * Wallet-free verification entry point on /verify, for anonymous
 * visitors. Server-rendered so the buttons are in the HTML on first
 * load — before this card existed, an anonymous visitor's only
 * actionable verification on /verify was the wallet flow: the
 * Discord and Basic sections were text only, and the HumanCheckSection
 * inside VerifyFlow only renders for an existing identity session
 * (see VerifyFlow: `{identityLinked ? <HumanCheckSection /> : null}`).
 *
 * - "Continue with Google" starts the OIDC flow with next=/verify:
 *   the start route accepts any same-site non-API path
 *   (lib/oidc sanitizeNext) and the callback redirects to saved.next,
 *   so the user lands back on /verify with an identity session.
 * - "Continue with Passkey" signs in with an existing passkey and
 *   navigates to /verify (PasskeyLoginButton returnTo).
 * - "Create one" is for visitors with no passkey yet: passkey signup
 *   with return=/verify (the sign-in page allowlists /verify as a
 *   post-login destination).
 *
 * After the sign-in, /verify does NOT redirect an identity session
 * without a wallet (see app/verify/page.tsx — the loop fix), and
 * VerifyFlow renders the HumanCheckSection, so the human check and
 * Basic Verified complete without a wallet at any step. The wallet
 * flow above stays untouched: it is the only path to the Verified
 * Human seal. No Apple anywhere (removed entirely by Dev's order).
 */
export default function VerifyWithoutWallet() {
  const google = getProviderStatus("google");
  return (
    <section className="card feature-card verify-without-wallet" aria-label="Verify without a wallet with Google or passkey">
      <h3>No wallet? Verify without one.</h3>
      <p>
        Sign in with Google or a passkey, then take a quick human check —
        no wallet, no documents, no biometrics. That earns{" "}
        <strong>Basic Verified</strong>: your authenticated account plus a
        passed antibot check, valid for 30 days. You can share it as a
        signed credential or through Spiral Connect, and a server can
        grant you its Basic Verified role for it. It is not the Verified
        Human seal and never implies a unique identity — the seal needs a
        wallet, 50+ points, and a wallet active 90+ days.
      </p>
      <div className="btn-row" style={{ justifyContent: "center", marginBottom: "0.8rem" }}>
        {google.configured ? (
          <a className="btn btn-outline auth-btn" href="/api/auth/oidc/google/start?next=/verify">
            Continue with Google
          </a>
        ) : (
          <button className="btn btn-outline auth-btn" type="button" disabled>
            Continue with Google — not configured yet
          </button>
        )}
        <PasskeyLoginButton returnTo="/verify" />
      </div>
      <p className="small" style={{ textAlign: "center", marginBottom: 0 }}>
        No passkey yet? <Link href="/sign-in?mode=create&return=/verify">Create one</Link> — no
        wallet needed. After signing in you come right back here for the human check.
      </p>
    </section>
  );
}
