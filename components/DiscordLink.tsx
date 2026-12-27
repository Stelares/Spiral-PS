"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { APP_URL } from "@/lib/subdomains";
import { collectFingerprint } from "@/lib/fingerprint";
import type { Dictionary } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

type State =
  | { kind: "checking" }
  | { kind: "no-code" }
  | { kind: "signed-out"; code: string }
  | { kind: "linking"; code: string }
  | { kind: "basic"; code: string }
  | {
      kind: "done";
      method: "wallet" | "social" | "basic";
      score: number;
      scoreMax: number;
      minScore: number;
      meetsThreshold: boolean;
      roleGranted: boolean;
      roleError: string | null;
    }
  | { kind: "error"; code: string; message: string };

/**
 * Landing page for the single-use link Discord issues on /verify.
 * Signed in: one tap links the pass and grants the role if the score
 * meets the server bar. Signed out: sign with the wallet first, then
 * come straight back here (the code rides in the URL).
 */
export default function DiscordLink({ dict = en }: { dict?: Dictionary }) {
  const d = dict.discordLink;
  const [state, setState] = useState<State>({ kind: "checking" });

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("code")?.trim() ?? "";
    let cancelled = false;
    fetch("/api/auth/session", { credentials: "same-origin" })
      .then(async (response) => {
        if (cancelled) return;
        if (!code) {
          setState({ kind: "no-code" });
        } else if (!response.ok) {
          setState({ kind: "signed-out", code });
        } else {
          // Identity signed in without a wallet (Google/passkey):
          // the basic path — human check, then link as Basic Verified.
          const data = (await response.json().catch(() => null)) as {
            session?: { identityId?: string; maskedWallet?: string } | null;
          } | null;
          const session = data?.session ?? null;
          if (session?.identityId && !session.maskedWallet) {
            setState({ kind: "basic", code });
          } else {
            setState({ kind: "linking", code });
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState(code ? { kind: "signed-out", code } : { kind: "no-code" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function link(code: string, method: "wallet" | "social" | "basic" = "wallet") {
    setState({ kind: "linking", code });
    try {
      // Device fingerprint for abuse velocity on the no-wallet path
      // only: a hash of browser attributes, never a MAC address
      // (browsers do not expose one) and never an identity.
      const fp = method === "social" ? await collectFingerprint() : null;
      const response = await fetch("/api/discord/link", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, method, ...(fp ? { fp } : {}) }),
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: {
          method?: "wallet" | "social" | "basic";
          score: number;
          scoreMax?: number;
          minScore: number;
          meetsThreshold: boolean;
          roleGranted: boolean;
          roleError: string | null;
        };
        error?: { message?: string };
      } | null;
      if (!response.ok || !payload?.success || !payload.data) {
        setState({
          kind: "error",
          code,
          message: payload?.error?.message ?? d.linkErrorDefault,
        });
        return;
      }
      setState({
        kind: "done",
        method: payload.data.method ?? method,
        scoreMax: payload.data.scoreMax ?? (method === "social" ? 40 : 100),
        ...payload.data,
      });
    } catch {
      setState({
        kind: "error",
        code,
        message: d.linkErrorNetwork,
      });
    }
  }

  if (state.kind === "checking") {
    return <p className="discord-link-status">{d.checking}</p>;
  }
  if (state.kind === "no-code") {
    return (
      <div className="discord-link-box">
        <p>
          {d.noCodeText}
          <code>/verify</code>
          {d.noCodeTextB}
        </p>
        <Link className="btn btn-outline" href="/discord">{d.noCodeBtn}</Link>
      </div>
    );
  }
  if (state.kind === "signed-out") {
    return (
      <div className="discord-link-box">
        <p>{d.signedOutIntro}</p>
        <p>
          <strong>{d.walletTitle}</strong>
          {d.walletText}
        </p>
        <Link
          className="btn btn-primary"
          href={`/verify?next=${encodeURIComponent(`/discord/link?code=${state.code}`)}`}
        >
          {d.verifyWalletBtn}
        </Link>
        <p style={{ marginTop: "1rem" }}>
          <strong>{d.noWalletTitle}</strong>
          {d.noWalletText}
          {dict.common.noDocsCap}.
        </p>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => link(state.code, "social")}
        >
          {d.verifyWithoutBtn}
        </button>
        <p style={{ marginTop: "1rem" }}>
          <strong>{d.googleTitle}</strong>
          {d.googleText}
          <strong>{dict.common.basicVerified}</strong>
          {d.googleTextB}
        </p>
        <Link
          className="btn btn-outline"
          href={`/verify?next=${encodeURIComponent(`/discord/link?code=${state.code}`)}`}
        >
          {d.googleBtn}
        </Link>
      </div>
    );
  }
  if (state.kind === "basic") {
    return (
      <div className="discord-link-box">
        <p>
          {d.basicIntroA}
          <strong>{dict.common.basicVerified}</strong>
          {d.basicIntroB}
        </p>
        <Link
          className="btn btn-primary"
          href={`/verify?next=${encodeURIComponent(`/discord/link?code=${state.code}`)}`}
        >
          {d.humanCheckBtn}
        </Link>
        <p style={{ marginTop: "1rem" }}>
          {d.alreadyPassed}
        </p>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => link(state.code, "basic")}
        >
          {d.linkBasicBtn}
        </button>
      </div>
    );
  }
  if (state.kind === "done") {
    const social = state.method === "social";
    const basic = state.method === "basic";
    return (
      <div className="discord-link-box">
        {state.roleGranted ? (
          <p>
            ✅ <strong>{social ? d.grantedTitleSocial : basic ? d.grantedTitleBasic : d.grantedTitleWallet}{d.grantedSuffix}</strong>{" "}
            {basic
              ? d.grantedBasicText
              : `${d.grantedWalletA}${state.score}/${state.scoreMax}${d.grantedWalletB}`}
            {social ? d.grantedSocialNote : ""}
          </p>
        ) : state.roleError ? (
          <p>{state.roleError}</p>
        ) : (
          <p>
            <strong>{d.linkedTitle}</strong>{" "}
            {basic
              ? d.linkedBasicText
              : `${d.linkedScoreA}${state.score}/${state.scoreMax}${d.linkedScoreB}${state.minScore}${d.linkedScoreC}`}{" "}
            {social
              ? d.linkedSocialRaise
              : basic
                ? ""
                : d.linkedWalletRaise}
          </p>
        )}
        <Link className="btn btn-outline" href={APP_URL}>{d.openDashboard}</Link>
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="discord-link-box">
        <p>{state.message}</p>
        <button type="button" className="btn btn-outline" onClick={() => link(state.code)}>
          {d.tryAgain}
        </button>
      </div>
    );
  }
  return (
    <div className="discord-link-box">
      <p>{d.linkConfirmText}</p>
      <button type="button" className="btn btn-primary" onClick={() => link(state.code)}>
        {d.linkClaimBtn}
      </button>
    </div>
  );
}
