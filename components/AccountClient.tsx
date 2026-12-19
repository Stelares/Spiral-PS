"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export interface LinkedMethod {
  provider: string;
  display: string | null;
  createdAt: string | null;
}

const PROVIDER_LABELS: Record<string, string> = {
  wallet: "Wallet",
  google: "Google",
  // "Apple" stays as a label only: an identity that linked Apple
  // before the button was hidden (2026-12-18, no budget for the
  // paid program) still displays correctly. The Apple OIDC code in
  // lib/oidc.ts is preserved untouched for future activation.
  apple: "Apple",
  passkey: "Passkey",
  recovery: "Recovery code",
};

function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider;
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
}: {
  linked: LinkedMethod[];
  isIdentity: boolean;
  hasRecoveryCodes: boolean;
  googleConfigured: boolean;
}) {
  const router = useRouter();
  const [methods, setMethods] = useState(linked);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  const linkedProviders = new Set(methods.map((method) => method.provider));
  const canUnlink = methods.length > 1;

  async function unlink(provider: string) {
    setBusy(`unlink:${provider}`);
    setMessage(null);
    try {
      const response = await fetch(`/api/auth/linked?provider=${encodeURIComponent(provider)}`, {
        method: "DELETE",
      });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: { message?: string };
      } | null;
      if (!response.ok) {
        setMessage(body?.error?.message ?? "Could not unlink that sign-in method.");
        return;
      }
      setMethods(methods.filter((method) => method.provider !== provider));
      setMessage(`${providerLabel(provider)} unlinked.`);
    } finally {
      setBusy(null);
    }
  }

  async function signOutEverywhere() {
    setBusy("revoke-all");
    setMessage(null);
    try {
      const response = await fetch("/api/auth/oidc/revoke-all", { method: "POST" });
      if (!response.ok) {
        setMessage("Could not sign out everywhere. Please try again.");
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
    try {
      const response = await fetch("/api/auth/recovery-codes", { method: "POST" });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        data?: { codes?: string[] };
        error?: { message?: string };
      } | null;
      if (!response.ok || !body?.data?.codes) {
        setMessage(body?.error?.message ?? "Could not generate recovery codes.");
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

      <section className="card auth-card" aria-label="Linked sign-in methods">
        <h2>Linked sign-in methods</h2>
        <p>
          Each method below opens this same Spiral identity. Linking is
          explicit — signing in with a new provider never merges two
          identities on its own.
        </p>
        <ul className="auth-linked-list">
          {methods.map((method) => (
            <li key={method.provider}>
              <span>
                <strong>{providerLabel(method.provider)}</strong>
                {method.display ? <span className="auth-linked-display"> {method.display}</span> : null}
              </span>
              {canUnlink && isIdentity ? (
                <button
                  type="button"
                  className="btn btn-outline auth-unlink"
                  disabled={busy === `unlink:${method.provider}`}
                  onClick={() => void unlink(method.provider)}
                >
                  Unlink
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {!canUnlink ? (
          <p className="auth-method-note">
            This is your only sign-in method. Link another one below before
            unlinking it — an identity with no way back in is locked out.
          </p>
        ) : null}

        <div className="btn-row auth-link-row">
          {!linkedProviders.has("wallet") ? (
            <Link className="btn btn-outline" href="/verify?mode=link-wallet">Link a wallet</Link>
          ) : null}
          {!linkedProviders.has("google") && googleConfigured ? (
            <a className="btn btn-outline" href="/api/auth/oidc/google/start?next=/auth/account">
              Link Google
            </a>
          ) : null}
          {!linkedProviders.has("google") && !googleConfigured ? (
            <button className="btn btn-outline" type="button" disabled title="Google sign-in is not configured yet">
              Link Google — not configured
            </button>
          ) : null}
        </div>
        {!isIdentity ? (
          <p className="auth-method-note">
            You are signed in with your wallet only, so there is no Spiral
            identity to link to yet. Linking Google here creates
            one and binds your wallet to it.
          </p>
        ) : null}
      </section>

      <section className="card auth-card" aria-label="Recovery codes">
        <h2>Recovery codes</h2>
        {isIdentity ? (
          <>
            <p>
              Ten single-use codes that sign you back in if you lose every
              other method. Generating new ones invalidates the old unused
              ones. Save them somewhere safe — we store only hashes, so they
              can never be shown again.
            </p>
            {codes ? (
              <div className="auth-codes">
                <p><strong>Save these now — they will not be shown again.</strong></p>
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
                {hasRecoveryCodes ? "Generate new recovery codes" : "Generate recovery codes"}
              </button>
            )}
          </>
        ) : (
          <p>
            Recovery codes belong to a Spiral identity. Link Google
            above (or sign in with an identity) to set them up.
          </p>
        )}
      </section>

      <section className="card auth-card" aria-label="Sign out">
        <h2>Sign out</h2>
        <p>
          Signing out everywhere ends this identity&apos;s sessions on every
          device and browser — including wallet sessions linked to it.
        </p>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-outline"
            disabled={busy === "revoke-all"}
            onClick={() => void signOutEverywhere()}
          >
            Sign out everywhere
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={busy === "logout"}
            onClick={() => void signOut()}
          >
            Sign out here
          </button>
        </div>
      </section>
    </div>
  );
}
