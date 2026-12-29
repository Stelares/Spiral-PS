"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { APP_URL } from "@/lib/subdomains";
import { linkEntryForSession } from "@/lib/discord-link-view";
import { collectFingerprint } from "@/lib/fingerprint";
import type { Dictionary } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

type Method = "wallet" | "social" | "basic";
type Account = { username: string; displayName: string | null } | null;
interface LinkInfo {
  request: { account: Account; guildName: string | null } | null;
  otherLink: { account: Account } | null;
}

type State =
  | { kind: "checking" }
  | { kind: "no-code" }
  | { kind: "signed-out"; code: string }
  | { kind: "wallet"; code: string }
  | { kind: "linking" }
  | { kind: "basic"; code: string }
  | {
      kind: "done";
      method: Method;
      score: number;
      scoreMax: number;
      minScore: number;
      meetsThreshold: boolean;
      roleGranted: boolean;
      roleError: string | null;
    }
  | { kind: "error"; code: string; method: Method; message: string };

function accountName(account: NonNullable<Account>): string {
  return account.displayName && account.displayName !== account.username
    ? `${account.displayName} (@${account.username})`
    : `@${account.username}`;
}

async function loadInfo(code: string): Promise<LinkInfo | null> {
  try {
    const response = await fetch(`/api/discord/link?code=${encodeURIComponent(code)}`, {
      credentials: "same-origin",
    });
    const payload = (await response.json().catch(() => null)) as { success?: boolean; data?: LinkInfo } | null;
    return response.ok && payload?.success ? (payload.data ?? null) : null;
  } catch {
    return null;
  }
}

/**
 * Landing page for the single-use link Discord issues on /verify.
 * The Discord account and server behind the link are shown before
 * anything can be confirmed, because the link may have come from someone
 * else. Signed in: one tap links the pass and grants the role if the
 * score meets the server bar. Signed out: sign with the wallet first, then
 * come straight back here (the code rides in the URL).
 */
export default function DiscordLink({ dict = en }: { dict?: Dictionary }) {
  const d = dict.discordLink;
  const [state, setState] = useState<State>({ kind: "checking" });
  const [info, setInfo] = useState<LinkInfo | null>(null);
  const [infoLoaded, setInfoLoaded] = useState(false);
  const [unlinkState, setUnlinkState] = useState<"idle" | "busy" | "done" | "roles-left" | "error">("idle");

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("code")?.trim() ?? "";
    let cancelled = false;
    fetch("/api/auth/session", { credentials: "same-origin" })
      .then(async (response) => {
        if (cancelled) return;
        if (!code) {
          setState({ kind: "no-code" });
          return;
        }
        const payload: unknown = await response.json().catch(() => null);
        if (!cancelled) setState({ kind: linkEntryForSession(response.ok, payload), code });
      })
      .catch(() => {
        if (!cancelled) {
          setState(code ? { kind: "signed-out", code } : { kind: "no-code" });
        }
      })
      .then(() => loadInfo(code))
      .then((loaded) => {
        if (cancelled) return;
        setInfo(loaded);
        setInfoLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function link(code: string, method: Method) {
    setState({ kind: "linking" });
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
          method?: Method;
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
          method,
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
        method,
        message: d.linkErrorNetwork,
      });
    }
  }

  async function unlinkOther() {
    setUnlinkState("busy");
    try {
      const response = await fetch("/api/discord/link", { method: "DELETE", credentials: "same-origin" });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { serversFailed?: number };
      } | null;
      if (!response.ok || !payload?.success) {
        setUnlinkState("error");
        return;
      }
      setUnlinkState(payload.data?.serversFailed ? "roles-left" : "done");
    } catch {
      setUnlinkState("error");
    }
  }

  const account = info?.request?.account ?? null;
  const about = (
    <p role="status">
      {!infoLoaded ? (
        d.aboutLoading
      ) : account ? (
        <>
          {d.aboutAccount}
          <strong>{accountName(account)}</strong>
          {info?.request?.guildName ? (
            <>
              {d.aboutServer}
              <strong>{info.request.guildName}</strong>
            </>
          ) : null}
          {d.aboutEnd}
        </>
      ) : (
        d.aboutUnknown
      )}
    </p>
  );
  const unlinked = unlinkState === "done" || unlinkState === "roles-left";
  const otherLink = info?.otherLink ? (
    unlinked ? (
      <p role="status">{unlinkState === "done" ? d.unlinked : d.unlinkedRolesLeft}</p>
    ) : (
      <>
        <p>
          {d.otherLinkA}
          {info.otherLink.account ? <strong>{accountName(info.otherLink.account)}</strong> : d.otherLinkUnknown}
          {d.otherLinkB}
        </p>
        <p>
          <button type="button" className="btn btn-outline" disabled={unlinkState === "busy"} onClick={unlinkOther}>
            {unlinkState === "busy" ? d.unlinking : d.unlinkBtn}
          </button>
        </p>
        {unlinkState === "error" ? <p role="alert">{d.unlinkError}</p> : null}
      </>
    )
  ) : null;

  if (state.kind === "checking") {
    return <p className="discord-link-status">{d.checking}</p>;
  }
  if (state.kind === "linking") {
    return <p className="discord-link-status" role="status">{d.linking}</p>;
  }
  if (state.kind === "no-code") {
    return (
      <div className="discord-link-box">
        {otherLink}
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
        {about}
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
          disabled={!infoLoaded}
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
        {about}
        {otherLink}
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
          disabled={!infoLoaded}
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
        {unlinked ? null : <p role="alert">{state.message}</p>}
        {otherLink}
        <button type="button" className="btn btn-outline" onClick={() => link(state.code, state.method)}>
          {d.tryAgain}
        </button>
      </div>
    );
  }
  return (
    <div className="discord-link-box">
      {about}
      {otherLink}
      <p>{d.linkConfirmText}</p>
      <button
        type="button"
        className="btn btn-primary"
        disabled={!infoLoaded}
        onClick={() => link(state.code, "wallet")}
      >
        {d.linkClaimBtn}
      </button>
    </div>
  );
}
