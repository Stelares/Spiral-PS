import type { Metadata } from "next";
import ConnectDemo from "@/components/ConnectDemo";

export const metadata: Metadata = {
  title: "Spiral Connect — Demo",
  description:
    "Demo of Continue with Spiral ID: the real Authorization Code flow with PKCE against this site — sign in, consent, and see the verified ID-token claims. Dev/test only.",
  alternates: { canonical: "https://www.spiralid.com/connect/demo" },
  robots: { index: false, follow: false },
};

/**
 * Spiral Connect demo page (dev/test only). The only interactive
 * elements are the exactly two buttons in ConnectDemo. "Continue
 * with Spiral ID" runs the real flow for the public demo client
 * `spiral-demo`; Google remains an integrator placeholder. (Apple
 * was removed 2026-12-18 — Dev decision, no budget for Apple's
 * paid Developer Program; the Apple OIDC code is preserved.)
 */
export default function ConnectDemoPage() {
  return (
    <div className="wrap page signature-page connect-demo-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Spiral Connect — Demo</span>
        <h1>
          Continue with <span className="accent">Spiral ID.</span>
        </h1>
        <p className="lead">
          One login for any app, proving you are human — without documents,
          without biometrics, and without handing the app your wallet or
          your exact score. This demo runs the real flow against this site
          for the public demo client <code>spiral-demo</code>.
        </p>
      </div>

      <ConnectDemo />

      <div className="card connect-demo-explainer">
        <h2>How the demo flow works</h2>
        <ol>
          <li>
            <strong>PKCE (S256).</strong> Your browser generates a secret
            code verifier and sends only its SHA-256 challenge with the
            login request — so a stolen authorization code is useless on
            its own.
          </li>
          <li>
            <strong>State &amp; nonce.</strong> Fresh random values bind
            this login to this browser and stop replay and CSRF.
          </li>
          <li>
            <strong>Sign in &amp; consent.</strong> You sign in with your
            wallet (or identity) and approve the requested scopes on the
            consent page — the app only learns what you approve.
          </li>
          <li>
            <strong>Code exchange.</strong> The callback page exchanges
            the single-use authorization code for access, ID and refresh
            tokens, and shows the verified ID-token claims.
          </li>
          <li>
            <strong>Granular scopes.</strong> The demo asks for{" "}
            <code>openid</code> + <code>verified_human</code> +{" "}
            <code>score_band</code> only. The app learns a pairwise
            pseudonym and whether you are verified — never your wallet
            address or your exact score.
          </li>
          <li>
            <strong>Registered redirects only.</strong> The authorization
            code can only return to a redirect URI the app registered in
            advance (localhost here, spiralid.com subdomains in production).
          </li>
        </ol>
        <p>
          Google appears as an option because integrators may offer
          it alongside Spiral ID — each integrator configures its own
          Google provider. Spiral ID builds no Google provider and
          calls no Google API. Passkeys/WebAuthn are a future step, pending a
          browser/platform support decision.
        </p>
      </div>
    </div>
  );
}
