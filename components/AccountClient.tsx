"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import SignInAgain from "@/components/SignInAgain";
import type { Dictionary } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

export interface LinkedMethod {
  provider: string;
  display: string | null;
  createdAt: string | null;
}

/**
 * Account management (slice D). Server component loads the linked
 * methods; this client piece does the state-changing calls: unlink a
 * method, sign out everywhere, and generate recovery codes (shown
 * once — the server stores only hashes).
 */
export default function AccountClient({
  linked,
  isIdentity,
  hasRecoveryCodes,
  googleConfigured,
  needsSignIn = false,
  dict = en,
}: {
  linked: LinkedMethod[];
  isIdentity: boolean;
  hasRecoveryCodes: boolean;
  googleConfigured: boolean;
  /** Start with the "sign in again" prompt open. */
  needsSignIn?: boolean;
  dict?: Dictionary;
}) {
  const d = dict.account;
  const router = useRouter();
  const [methods, setMethods] = useState(linked);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [signInAgain, setSignInAgain] = useState(needsSignIn);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  const linkedProviders = new Set(methods.map((method) => method.provider));
  // Unlinking works per provider, so several passkeys are one row.
  const rows = methods.filter(
    (method, index) => methods.findIndex((other) => other.provider === method.provider) === index,
  );
  const canUnlink = rows.length > 1;

  function providerLabel(provider: string): string {
    switch (provider) {
      case "wallet":
        return d.providerWallet;
      case "google":
        return d.providerGoogle;
      case "passkey":
        return d.providerPasskey;
      case "recovery":
        return d.providerRecovery;
      default:
        return provider;
    }
  }

  async function unlink(provider: string) {
    setBusy(`unlink:${provider}`);
    setMessage(null);
    setSignInAgain(false);
    try {
      const response = await fetch(`/api/auth/linked?provider=${encodeURIComponent(provider)}`, {
        method: "DELETE",
      });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: { message?: string; code?: string };
      } | null;
      const code = body?.error?.code;
      if (code === "RECENT_AUTH_REQUIRED") {
        setSignInAgain(true);
        return;
      }
      // REVOKE_UNAVAILABLE: the method is gone, the sessions are not.
      if (!response.ok && code !== "REVOKE_UNAVAILABLE") {
        setMessage(body?.error?.message ?? d.unlinkError);
        return;
      }
      setMethods(methods.filter((method) => method.provider !== provider));
      // The unlink confirmation appends a gendered suffix to the
      // provider label. Feminine labels: wallet ("Carteira" /
      // "Cartera") and passkey ("Chave de acesso" / "Clave de acceso").
      // Masculine: google ("o/el Google") and recovery ("Código de
      // recuperação" / "Código de recuperación"). English is
      // unaffected (both suffixes are " unlinked.").
      if (!response.ok) {
        setMessage(d.unlinkSessionsRemain);
        return;
      }
      const feminine = provider === "wallet" || provider === "passkey";
      setMessage(
        `${providerLabel(provider)}${feminine ? d.unlinkedSuffixF : d.unlinkedSuffixM}`,
      );
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  }

  async function signOutEverywhere() {
    setBusy("revoke-all");
    setMessage(null);
    try {
      const response = await fetch("/api/auth/oidc/revoke-all", { method: "POST" });
      if (!response.ok) {
        setMessage(d.signOutEverywhereError);
        return;
      }
      router.refresh();
      router.push("/auth/sign-in");
    } finally {
      setBusy(null);
    }
  }

  async function signOut() {
    setBusy("logout");
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.refresh();
      router.push("/auth/sign-in");
    } finally {
      setBusy(null);
    }
  }

  async function generateCodes() {
    setBusy("codes");
    setMessage(null);
    setSignInAgain(false);
    try {
      const response = await fetch("/api/auth/recovery-codes", { method: "POST" });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { codes?: string[] };
        error?: { message?: string; code?: string };
      } | null;
      if (body?.error?.code === "RECENT_AUTH_REQUIRED") {
        setSignInAgain(true);
        return;
      }
      if (!response.ok || !body?.data?.codes) {
        setMessage(body?.error?.message ?? d.codesError);
        return;
      }
      setCodes(body.data.codes);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="rise rise-1">
      {message ? <p className="auth-notice" role="status">{message}</p> : null}
      {signInAgain ? <SignInAgain dict={dict} /> : null}

      <section className="card auth-card" aria-label={d.linkedTitle}>
        <h2>{d.linkedTitle}</h2>
        <p>{d.linkedText}</p>
        <ul className="auth-linked-list">
          {rows.map((method) => (
            <li key={method.provider}>
              <span>
                <strong>{providerLabel(method.provider)}</strong>
                {method.display ? <span className="auth-linked-display"> {method.display}</span> : null}
              </span>
              {canUnlink && isIdentity && confirming !== method.provider ? (
                <button
                  type="button"
                  className="btn btn-outline auth-unlink"
                  disabled={busy !== null}
                  onClick={() => setConfirming(method.provider)}
                >
                  {d.unlinkBtn}
                </button>
              ) : null}
              {confirming === method.provider ? (
                <div className="auth-unlink-confirm" role="group" aria-label={d.unlinkBtn}>
                  <p>{d.unlinkWarning}</p>
                  <button
                    type="button"
                    className="btn btn-primary auth-unlink"
                    disabled={busy !== null}
                    onClick={() => void unlink(method.provider)}
                  >
                    {d.unlinkConfirmBtn}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline auth-unlink"
                    disabled={busy !== null}
                    onClick={() => setConfirming(null)}
                  >
                    {d.unlinkKeepBtn}
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {!canUnlink ? (
          <p className="auth-method-note">{d.onlyMethodNote}</p>
        ) : null}

        <div className="btn-row auth-link-row">
          {!linkedProviders.has("wallet") ? (
            <Link className="btn btn-outline" href="/verify?mode=link-wallet">{d.linkWallet}</Link>
          ) : null}
          {!linkedProviders.has("google") && googleConfigured ? (
            <a className="btn btn-outline" href="/api/auth/oidc/google/start?next=/auth/account">
              {d.linkGoogle}
            </a>
          ) : null}
          {!linkedProviders.has("google") && !googleConfigured ? (
            <button className="btn btn-outline" type="button" disabled title={d.linkGoogleDisabledTitle}>
              {d.linkGoogleDisabled}
            </button>
          ) : null}
        </div>
        {!isIdentity ? (
          <p className="auth-method-note">{d.walletOnlyNote}</p>
        ) : null}
      </section>

      <section className="card auth-card" aria-label={d.recoveryTitle}>
        <h2>{d.recoveryTitle}</h2>
        {isIdentity ? (
          <>
            <p>{d.recoveryText}</p>
            {codes ? (
              <div className="auth-codes">
                <p><strong>{d.saveNow}</strong></p>
                <ul>
                  {codes.map((code) => (
                    <li key={code}><code>{code}</code></li>
                  ))}
                </ul>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-outline"
                disabled={busy === "codes"}
                onClick={() => void generateCodes()}
              >
                {hasRecoveryCodes ? d.generateNewBtn : d.generateBtn}
              </button>
            )}
          </>
        ) : (
          <p>{d.recoveryNoIdentity}</p>
        )}
      </section>

      <section className="card auth-card" aria-label={d.signOutTitle}>
        <h2>{d.signOutTitle}</h2>
        <p>{d.signOutText}</p>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-outline"
            disabled={busy === "revoke-all"}
            onClick={() => void signOutEverywhere()}
          >
            {d.signOutEverywhere}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={busy === "logout"}
            onClick={() => void signOut()}
          >
            {d.signOutHere}
          </button>
        </div>
      </section>
    </div>
  );
}
