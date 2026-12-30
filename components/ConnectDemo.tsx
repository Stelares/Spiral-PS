"use client";

import { useState } from "react";
import { randomB64url, sha256Base64Url } from "@/lib/b64url";
import type { Dictionary } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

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
 */

const DEMO_CLIENT_ID = "spiral-demo";
const DEMO_SCOPE = "openid verified_human score_band";

export default function ConnectDemo({ dict = en }: { dict?: Dictionary }) {
  const d = dict.connectDemo;
  const [note, setNote] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  async function runSpiralDemo() {
    setRunning(true);
    setNote(null);
    try {
      const verifier = randomB64url(32);
      const challenge = await sha256Base64Url(verifier);
      const state = randomB64url(32);
      const nonce = randomB64url(32);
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
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- OAuth authorize is a route handler
      window.location.assign(`/api/connect/authorize?${params.toString()}`);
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
          onClick={() => setNote(d.googleNote)}
        >
          {d.googleBtn}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={running}
          onClick={() => void runSpiralDemo()}
        >
          {running ? d.starting : d.spiralBtn}
        </button>
      </div>

      {note ? <p className="connect-demo-note">{note}</p> : null}

      <p className="connect-demo-note">
        {d.demoNoteA}
        <code>{d.leadClient}</code>
        {d.demoNoteB}
      </p>
    </div>
  );
}
