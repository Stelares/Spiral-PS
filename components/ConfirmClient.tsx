"use client";

import { useEffect, useState } from "react";
import { PasskeyLoginButton } from "@/components/PasskeyButtons";
import RecoverClient from "@/components/RecoverClient";
import type { Dictionary } from "@/lib/i18n";
import { safeLocalPath } from "@/lib/safe-path";
import type { WalletOption } from "@/lib/wallet-detect";
import { discoverWallets } from "@/lib/wallet-discovery";
import { connectAccount, errorCode, errorMessage, signWithFallbacks } from "@/lib/wallet-sign";

const WALLET_TIMEOUT_MS = 120_000;

class ConfirmError extends Error {}

/**
 * Sign in again without signing out first, so nobody loses the session
 * they have when a method turns out not to work. Offers only methods
 * already linked to this account, then goes back to `?return=`.
 */
export default function ConfirmClient({
  methods,
  identityId,
  walletAddress,
  accountHref,
  dict,
}: {
  methods: { wallet: boolean; google: boolean; passkey: boolean; recovery: boolean };
  /** Null for a wallet-only session. */
  identityId: string | null;
  walletAddress: string;
  accountHref: string;
  dict: Dictionary;
}) {
  const d = dict.auth.confirm;
  const [wallets, setWallets] = useState<WalletOption[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (methods.wallet) void discoverWallets().then(setWallets);
  }, [methods.wallet]);

  // Read in the browser: the address bar keeps the query on every locale.
  const returnTo = () =>
    safeLocalPath(new URLSearchParams(window.location.search).get("return")) ?? accountHref;
  const goBack = () => window.location.assign(returnTo());

  function confirmWithGoogle() {
    const start = new URL("/api/auth/oidc/google/start", window.location.origin);
    start.searchParams.set("next", returnTo());
    window.location.assign(start);
  }

  async function post(path: string, body: unknown) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await response.json().catch(() => null);
    if (response.ok && json?.success) return json.data;
    // An unlinked wallet is refused as a new method, or as someone else's.
    const code = json?.error?.code;
    const other = code === "RECENT_AUTH_REQUIRED" || code === "ALREADY_LINKED";
    throw new ConfirmError(other ? d.otherAccount : (json?.error?.message ?? d.failed));
  }

  async function confirmWithWallet({ name, provider }: WalletOption) {
    setBusy(true);
    setError(null);
    const timed = <T,>(promise: Promise<T>) =>
      Promise.race([
        promise,
        new Promise<never>((_, reject) => setTimeout(() => reject(new ConfirmError(d.failed)), WALLET_TIMEOUT_MS)),
      ]);
    try {
      const rawAddress = await connectAccount(provider, timed);
      const address = rawAddress.toLowerCase();
      // Without an identity, another wallet would sign in to another account.
      if (!identityId && address !== walletAddress) throw new ConfirmError(d.otherAccount);
      const [ask, answer] = identityId
        ? ["/api/auth/link/wallet", "/api/auth/link/wallet"]
        : ["/api/auth/nonce", "/api/auth/verify"];
      const { message, nonce } = await post(ask, { address });
      const { signature, method } = await signWithFallbacks(provider, message, rawAddress, nonce, timed);
      await post(answer, { address, signature, method });
      goBack();
    } catch (err) {
      setError(
        err instanceof ConfirmError
          ? err.message
          : errorCode(err) === 4001
            ? d.walletCancelled
            : `${name}: ${errorMessage(err).slice(0, 160) || d.failed}`,
      );
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card rise rise-1">
      {error ? <p className="auth-error" role="alert">{error}</p> : null}
      <div className="auth-methods">
        {methods.passkey ? <PasskeyLoginButton dict={dict} onConfirmed={goBack} /> : null}
        {methods.wallet
          ? wallets?.map((wallet) => (
              <button
                key={wallet.key}
                type="button"
                className="btn btn-primary auth-btn"
                disabled={busy}
                onClick={() => void confirmWithWallet(wallet)}
              >
                {busy ? <span className="spinner" aria-hidden="true" /> : null}
                {d.walletWith}{wallet.name}
              </button>
            ))
          : null}
        {methods.wallet && wallets?.length === 0 ? <p className="auth-method-note">{d.noWallet}</p> : null}
        {methods.google ? (
          <button
            type="button"
            className="btn btn-outline auth-btn"
            onClick={confirmWithGoogle}
          >
            {dict.googleButton.continue}
          </button>
        ) : null}
        {!Object.values(methods).some(Boolean) ? <p className="auth-method-note">{d.noMethods}</p> : null}
      </div>
      {methods.recovery && identityId ? (
        <details className="auth-confirm-recovery">
          <summary>{d.recovery}</summary>
          <RecoverClient
            dict={dict}
            accountHref={accountHref}
            signInHref={accountHref}
            confirm={{ identityId, onConfirmed: goBack }}
          />
        </details>
      ) : null}
      <button type="button" className="auth-text-button" onClick={goBack}>{d.back}</button>
    </div>
  );
}
