"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { NO_DOCS_BIOMETRICS_CAP } from "@/lib/copy";
import { APP_URL } from "@/lib/subdomains";
import { collectFingerprint } from "@/lib/fingerprint";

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
export default function DiscordLink() {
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
          message: payload?.error?.message ?? "Linking failed. Run /verify in Discord for a fresh link.",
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
        message: "Network hiccup. Check your connection and try again.",
      });
    }
  }

  if (state.kind === "checking") {
    return <p className="discord-link-status">Checking your session…</p>;
  }
  if (state.kind === "no-code") {
    return (
      <div className="discord-link-box">
        <p>
          This page needs the private link Discord gives you. Run{" "}
          <code>/verify</code> in your server and tap the button it sends.
        </p>
        <Link className="btn btn-outline" href="/discord">How the bot works</Link>
      </div>
    );
  }
  if (state.kind === "signed-out") {
    return (
      <div className="discord-link-box">
        <p>
          Two ways to prove you&apos;re human — pick one. The link expires
          in 15 minutes, so don&apos;t leave this tab for long.
        </p>
        <p>
          <strong>With a wallet (stronger):</strong> connect your wallet and
          sign one free message — score 0–100, Verified Human seal at 50.
        </p>
        <Link
          className="btn btn-primary"
          href={`/verify?next=${encodeURIComponent(`/discord/link?code=${state.code}`)}`}
        >
          Verify with Wallet
        </Link>
        <p style={{ marginTop: "1rem" }}>
          <strong>Without a wallet:</strong> we score your Discord account
          itself — account age, time in this server, roles, boosting — up
          to 40 points, Community Verified seal at 28. Weaker proof, and
          only if this server enabled it. {NO_DOCS_BIOMETRICS_CAP}.
        </p>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => link(state.code, "social")}
        >
          Verify without a Wallet
        </button>
        <p style={{ marginTop: "1rem" }}>
          <strong>With Google or a passkey:</strong> sign in, pass the human
          check, and link as <strong>Basic Verified</strong> — authenticated
          account + antibot check passed. Not the Verified Human seal, and
          no wallet needed.
        </p>
        <Link
          className="btn btn-outline"
          href={`/verify?next=${encodeURIComponent(`/discord/link?code=${state.code}`)}`}
        >
          Continue with Google / Passkey
        </Link>
      </div>
    );
  }
  if (state.kind === "basic") {
    return (
      <div className="discord-link-box">
        <p>
          You&apos;re signed in without a wallet. Pass the human check, then
          link this Discord account as <strong>Basic Verified</strong> —
          authenticated account + antibot check passed. Not the Verified
          Human seal; linking a wallet later is optional.
        </p>
        <Link
          className="btn btn-primary"
          href={`/verify?next=${encodeURIComponent(`/discord/link?code=${state.code}`)}`}
        >
          Take the Human Check
        </Link>
        <p style={{ marginTop: "1rem" }}>
          Already passed the check? Link now.
        </p>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => link(state.code, "basic")}
        >
          Link as Basic Verified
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
            ✅ <strong>{social ? "Community Verified" : basic ? "Basic Verified" : "Verified human"} — role granted.</strong>{" "}
            {basic
              ? "Head back to Discord; the Basic Verified role is already on your profile. (Authenticated account + human check passed — not the Verified Human seal.)"
              : `Score ${state.score}/${state.scoreMax}. Head back to Discord; the Verified Human role is already on your profile.`}
            {social ? " (Discord-only proof — not the Verified Human seal.)" : ""}
          </p>
        ) : state.roleError ? (
          <p>{state.roleError}</p>
        ) : (
          <p>
            <strong>Linked.</strong>{" "}
            {basic
              ? "This server hasn't picked a Basic Verified role yet — ask an admin to run /setup with a basic_role."
              : `Your score is ${state.score}/${state.scoreMax} and this server asks for ${state.minScore}.`}{" "}
            {social
              ? "Older Discord accounts, longer membership here and more roles raise it — run /verify in Discord again later, or verify with a wallet for the full 0–100 score."
              : basic
                ? ""
                : "Grow your on-chain activity, hit Recheck Score in your dashboard, then run /verify in Discord again to claim the role."}
          </p>
        )}
        <Link className="btn btn-outline" href={APP_URL}>Open Dashboard</Link>
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="discord-link-box">
        <p>{state.message}</p>
        <button type="button" className="btn btn-outline" onClick={() => link(state.code)}>
          Try Again
        </button>
      </div>
    );
  }
  return (
    <div className="discord-link-box">
      <p>
        Link this Spiral Pass to your Discord account? One pass, one Discord
        account — that&apos;s what keeps the bots expensive.
      </p>
      <button type="button" className="btn btn-primary" onClick={() => link(state.code)}>
        Link &amp; Claim Role
      </button>
    </div>
  );
}
