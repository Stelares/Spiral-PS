"use client";

import { useState } from "react";

/**
 * Spiral Connect demo. Exactly two buttons.
 *
 * - "Continue with Google": INTEGRATOR option. Spiral ID does NOT
 *   build a Google provider and makes NO call to Google's APIs — the
 *   note explains the integrator must configure their own Google
 *   provider.
 * - "Continue with Spiral ID": runs the REAL flow against this site
 *   for the public demo client `spiral-demo`: the browser generates
 *   a PKCE verifier/challenge + state + nonce (WebCrypto), stores
 *   the verifier/state for the callback, and navigates to
 *   /api/connect/authorize. The user signs in (wallet or identity),
 *   consents, and the callback page exchanges the code for tokens
 *   and shows the verified ID-token claims. No wallet address and
 *   no exact score is ever shown.
 *
 * Sign in with Apple was removed from the demo on 2026-12-18 (Dev
 * decision: no budget for Apple's paid Developer Program). The
 * Apple OIDC integration code in lib/oidc.ts is preserved untouched
 * for future activation — only the button was removed here.
 */

const DEMO_CLIENT_ID = "spiral-demo";
const DEMO_SCOPE = "openid verified_human score_band";

function randomBase64Url(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  let binary = "";
  for (const b of arr) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const bytes = new Uint8Array(digest);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export default function ConnectDemo() {
  const [note, setNote] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  async function runSpiralDemo() {
    setRunning(true);
    setNote(null);
    try {
      const verifier = randomBase64Url(32);
      const challenge = await sha256Base64Url(verifier);
      const state = randomBase64Url(32);
      const nonce = randomBase64Url(32);
      const redirectUri = `${window.location.origin}/connect/callback`;
      sessionStorage.setItem("spiral-connect-verifier", verifier);
      sessionStorage.setItem("spiral-connect-state", state);
      sessionStorage.setItem("spiral-connect-nonce", nonce);
      sessionStorage.setItem("spiral-connect-redirect-uri", redirectUri);
      const params = new URLSearchParams({
        response_type: "code",
        client_id: DEMO_CLIENT_ID,
        redirect_uri: redirectUri,
        scope: DEMO_SCOPE,
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      // Full navigation: /api/connect/authorize is a route handler,
      // not a page, so client-side routing cannot reach it.
      window.location.href = `/api/connect/authorize?${params.toString()}`;
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="card connect-demo-card">
      <div className="btn-row connect-demo-buttons">
        <button
          type="button"
          className="btn btn-outline"
          onClick={() =>
            setNote(
              "Google sign-in is an integrator option: Spiral ID does not provide a Google provider. The app integrating Spiral Connect configures its own Google OAuth client and redirect URI; Spiral ID never sees Google credentials.",
            )
          }
        >
          Continue with Google
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={running}
          onClick={() => void runSpiralDemo()}
        >
          {running ? "Starting sign-in…" : "Continue with Spiral ID"}
        </button>
      </div>

      {note ? <p className="connect-demo-note">{note}</p> : null}

      <p className="connect-demo-note">
        Continue with Spiral ID runs the real flow for the public demo
        client <code>spiral-demo</code>: your browser generates the PKCE
        verifier and challenge, you sign in with your wallet and approve
        the requested scopes, and the callback page shows the verified
        ID-token claims (your private ID for this app, Verified Human,
        score band). Scopes here: openid + verified_human + score_band —
        no wallet address, no exact score.
      </p>
    </div>
  );
}
