"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { b64urlDecodeToString } from "@/lib/b64url";

/**
 * Spiral Connect callback (demo client `spiral-demo`). Exchanges the
 * authorization code for tokens at /api/connect/token (public client,
 * PKCE) and shows the verified ID-token claims: sub, verified_human
 * and score_band. No wallet address and no exact score is ever shown
 * — those are not part of the flow at all.
 *
 * The ID-token payload shown here is decoded in the browser for
 * display only; a relying party must verify the signature against
 * /.well-known/jwks.json before trusting it.
 */

type Claims = {
  sub?: string;
  verified_human?: boolean;
  score_band?: string;
  iss?: string;
  aud?: string;
  nonce?: string;
};

function decodeJwtPayload(token: string): Claims {
  const part = token.split(".")[1];
  if (!part) throw new Error("Not a JWT");
  // Same decode as before (atob of the base64url part): the helper
  // pads first, which yields the identical string for valid JWTs.
  const json = b64urlDecodeToString(part);
  return JSON.parse(json) as Claims;
}

function CallbackInner() {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState("Exchanging the authorization code…");
  const [claims, setClaims] = useState<Claims | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // All state updates happen inside this async callback (never
    // synchronously in the effect body): the exchange reads the
    // browser-started PKCE data, validates the state round-trip and
    // trades the code for tokens.
    void (async () => {
      const code = searchParams.get("code");
      const state = searchParams.get("state");
      const oauthError = searchParams.get("error");
      const fail = (message: string) => {
        if (!cancelled) {
          setError(message);
          setStatus("");
        }
      };
      if (oauthError) return fail(`Sign-in was not completed: ${oauthError}`);
      if (!code || !state) return fail("No authorization code was returned.");
      const expectedState = sessionStorage.getItem("spiral-connect-state");
      const verifier = sessionStorage.getItem("spiral-connect-verifier");
      const redirectUri = sessionStorage.getItem("spiral-connect-redirect-uri");
      if (!expectedState || !verifier || !redirectUri) {
        return fail("This browser did not start the sign-in (missing PKCE data). Start again from the demo page.");
      }
      if (state !== expectedState) {
        return fail("State mismatch — this response does not belong to the sign-in this browser started.");
      }
      const body = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        client_id: "spiral-demo",
      });
      try {
        const response = await fetch("/api/connect/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
        });
        const data: unknown = await response.json().catch(() => null);
        if (!response.ok || !data || typeof data !== "object" || typeof (data as Record<string, unknown>).id_token !== "string") {
          const description =
            data && typeof data === "object"
              ? String((data as Record<string, unknown>).error_description ?? (data as Record<string, unknown>).error ?? "token exchange failed")
              : "token exchange failed";
          throw new Error(description);
        }
        const idToken = (data as Record<string, string>).id_token;
        sessionStorage.removeItem("spiral-connect-verifier");
        sessionStorage.removeItem("spiral-connect-state");
        sessionStorage.removeItem("spiral-connect-redirect-uri");
        if (!cancelled) {
          setClaims(decodeJwtPayload(idToken));
          setStatus("");
        }
      } catch (err: unknown) {
        fail(err instanceof Error ? err.message : "token exchange failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [searchParams]);

  return (
    <div className="wrap page signature-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Spiral Connect — Demo</span>
        <h1>
          Signed in with <span className="accent">Spiral ID.</span>
        </h1>
        {status ? <p className="lead">{status}</p> : null}
        {error ? <p className="lead">{error}</p> : null}
      </div>

      {claims ? (
        <div className="card rise rise-1">
          <h2>Verified ID-token claims</h2>
          <dl className="pass-facts">
            <div>
              <dt>Your ID for this app (sub)</dt>
              <dd><code>{claims.sub ?? "—"}</code></dd>
            </div>
            <div>
              <dt>Verified Human</dt>
              <dd>{claims.verified_human === true ? "Yes" : claims.verified_human === false ? "No" : "—"}</dd>
            </div>
            <div>
              <dt>Score band</dt>
              <dd>{claims.score_band ?? "—"}</dd>
            </div>
          </dl>
          <p>
            That is everything the app learned: a private ID, whether you
            hold the Verified Human seal, and a coarse score band. No
            wallet address, no exact score. In a real integration the app
            verifies this token&apos;s signature against{" "}
            <code>/.well-known/jwks.json</code> before trusting it.
          </p>
        </div>
      ) : null}
    </div>
  );
}

export default function ConnectCallbackPage() {
  return (
    <Suspense>
      <CallbackInner />
    </Suspense>
  );
}
