"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { b64urlDecodeToString } from "@/lib/b64url";
import type { Dictionary } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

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

function CallbackInner({ dict = en }: { dict?: Dictionary }) {
  const d = dict.connectCallback;
  const searchParams = useSearchParams();
  const [status, setStatus] = useState(d.exchanging);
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
      if (oauthError) return fail(`${d.errorPrefix}${oauthError}`);
      if (!code || !state) return fail(d.noCode);
      const expectedState = sessionStorage.getItem("spiral-connect-state");
      const verifier = sessionStorage.getItem("spiral-connect-verifier");
      const redirectUri = sessionStorage.getItem("spiral-connect-redirect-uri");
      if (!expectedState || !verifier || !redirectUri) {
        return fail(d.noPkce);
      }
      if (state !== expectedState) {
        return fail(d.stateMismatch);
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
              ? String((data as Record<string, unknown>).error_description ?? (data as Record<string, unknown>).error ?? d.tokenFailed)
              : d.tokenFailed;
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
        fail(err instanceof Error ? err.message : d.tokenFailed);
      }
    })();
    return () => {
      cancelled = true;
    };
    // d.* strings are stable per locale; the effect runs once per
    // navigation, like the original (searchParams is the dep).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  return (
    <div className="wrap page signature-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>
          {d.heroTitleA}<span className="accent">{d.heroTitleB}</span>
        </h1>
        {status ? <p className="lead">{status}</p> : null}
        {error ? <p className="lead">{error}</p> : null}
      </div>

      {claims ? (
        <div className="card rise rise-1">
          <h2>{d.claimsTitle}</h2>
          <dl className="pass-facts">
            <div>
              <dt>{d.subLabel}</dt>
              <dd><code>{claims.sub ?? "—"}</code></dd>
            </div>
            <div>
              <dt>{d.verifiedHumanLabel}</dt>
              <dd>{claims.verified_human === true ? d.yes : claims.verified_human === false ? d.no : "—"}</dd>
            </div>
            <div>
              <dt>{d.scoreBandLabel}</dt>
              <dd>{claims.score_band ?? "—"}</dd>
            </div>
          </dl>
          <p>
            {d.claimsTextA}
            <code>{d.claimsJwks}</code>
            {d.claimsTextB}
          </p>
        </div>
      ) : null}
    </div>
  );
}

export default function ConnectCallback({ dict = en }: { dict?: Dictionary }) {
  return (
    <Suspense>
      <CallbackInner dict={dict} />
    </Suspense>
  );
}
