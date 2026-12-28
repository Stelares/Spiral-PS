import Link from "next/link";
import GoogleSignInButton from "@/components/GoogleSignInButton";
import { PasskeyLoginButton } from "@/components/PasskeyButtons";
import VerifySecondaryOptions from "@/components/VerifySecondaryOptions";
import { getDictionary } from "@/lib/i18n-server";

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
export default async function VerifyWithoutWallet() {
  const dict = await getDictionary();
  const d = dict.verifyWithoutWallet;
  return (
    <section className="card feature-card verify-without-wallet" aria-label={d.aria}>
      <h3>{d.title}</h3>
      <p>
        {d.textA}
        <strong>{dict.common.basicVerified}</strong>
        {d.textB}
      </p>
      {/* One clear primary path on mobile (Area 3): Google stays
          visible; the passkey sign-in and the create-one link
          collapse behind a disclosure on phones. On desktop the
          disclosure is open, so both options still show inline. */}
      <div className="btn-row" style={{ justifyContent: "center", marginBottom: "0.8rem" }}>
        <GoogleSignInButton next="/verify" />
      </div>
      <VerifySecondaryOptions summary={d.moreOptions}>
        <div className="btn-row" style={{ justifyContent: "center", marginBottom: "0.8rem" }}>
          <PasskeyLoginButton returnTo="/verify" dict={dict} />
        </div>
        <p className="small" style={{ textAlign: "center", marginBottom: 0 }}>
          {d.noPasskeyPrefix}
          <Link href="/sign-in?mode=create&return=/verify">{d.noPasskeyLink}</Link>
          {d.noPasskeySuffix}
        </p>
      </VerifySecondaryOptions>
    </section>
  );
}
