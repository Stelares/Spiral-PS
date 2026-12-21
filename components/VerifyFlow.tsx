"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { NO_DOCS_BIOMETRICS, NO_DOCS_BIOMETRICS_CAP } from "@/lib/copy";
import { APP_URL } from "@/lib/subdomains";
import {
  connectAccount,
  errorCode,
  errorMessage,
  signWithFallbacks,
  type EthereumProvider,
} from "@/lib/wallet-sign";

import {
  dedupeWalletOptions,
  fallbackWalletName,
  type DetectedWalletEntry,
  type WalletOption,
} from "@/lib/wallet-detect";

interface Eip6963Detail {
  info?: { name?: string; rdns?: string };
  provider?: EthereumProvider;
}

/**
 * Discover every injected wallet (EIP-6963 announcements + window.ethereum).
 * When several wallets are installed, silently picking one is a classic
 * failure: the site talks to a wallet the user isn't looking at, and both
 * "MetaMask" and "Phantom" appear to fail identically. So we list them and
 * let the user choose.
 *
 * Dedupe lives in lib/wallet-detect (by provider identity, not object):
 * the same wallet can surface as both an EIP-6963 announcement and
 * window.ethereum through different objects — deduping by object alone
 * rendered two identical "Verify with MetaMask" buttons (2026-12-18).
 * window.ethereum may also carry a `providers` array (multi-wallet
 * injection); each entry is discovered separately.
 */
async function discoverWallets(timeoutMs = 1200): Promise<WalletOption[]> {
  if (typeof window === "undefined") return [];
  const entries: DetectedWalletEntry[] = [];
  const onAnnounce = (event: Event) => {
    const detail = (event as CustomEvent<Eip6963Detail>).detail;
    if (detail?.provider) {
      entries.push({
        name: detail.info?.name || "Wallet",
        provider: detail.provider,
        rdns: detail.info?.rdns,
      });
    }
  };
  window.addEventListener("eip6963:announceProvider", onAnnounce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    if (entries.length > 0 && Date.now() > deadline - timeoutMs + 350) break;
  }
  window.removeEventListener("eip6963:announceProvider", onAnnounce);

  const injected = (window as unknown as { ethereum?: EthereumProvider & { providers?: EthereumProvider[] } }).ethereum;
  if (injected) {
    const providers = Array.isArray(injected.providers) && injected.providers.length > 0
      ? injected.providers
      : [injected];
    for (const provider of providers) {
      entries.push({ name: fallbackWalletName(provider), provider });
    }
  }
  return dedupeWalletOptions(entries);
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.success) {
      throw new Error(json?.error?.message || `Request failed (${response.status}). Please try again.`);
    }
    return json.data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("The server took too long to respond. Check your connection and try again.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

type Stage = "connect" | "nonce" | "sign" | "verify";

// --- Human check (Cloudflare Turnstile, review §2.3) -----------------------
// A passed challenge proves a browser session passed Cloudflare's
// checks at that moment — not humanity, not uniqueness. The honest
// label is "Human check passed". The token is verified server-side
// (POST /api/auth/human-check); the widget only collects it. When the
// site key is not configured, the option shows as unavailable —
// never a fake pass, never a client-side bypass.

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          action?: string;
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        },
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("No window."));
  if (window.turnstile) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load the human-check script."));
    document.head.appendChild(script);
  });
}

type HumanCheckStatus = "loading" | "unavailable" | "ready" | "passed" | "failed";

/** Identity session without a wallet: the human-check branch of the
 *  /verify flow. Renders the Turnstile widget only when the server
 *  says it is configured; otherwise says so plainly. */
function HumanCheckSection() {
  const [status, setStatus] = useState<HumanCheckStatus>("loading");
  const [message, setMessage] = useState("");
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const widgetRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const nonceRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Declared before renderWidget: the widget callback posts the token
  // the challenge produced. On failure it resets the widget and leaves
  // a Try Again button (which fetches a fresh server nonce) — it never
  // re-renders itself, so there is no circular reference.
  const submitToken = useCallback(async (token: string) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setMessage("");
    try {
      const result = await apiPost<{
        verification: { humanCheckPassed: boolean; expiresAt: string | null };
      }>("/api/auth/human-check", {
        turnstileToken: token,
        ...(nonceRef.current ? { nonce: nonceRef.current } : {}),
      });
      if (!mountedRef.current) return;
      if (result.verification.humanCheckPassed) {
        setExpiresAt(result.verification.expiresAt);
        setStatus("passed");
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
      } else {
        setStatus("failed");
        setMessage("The human check did not pass. Try again, or verify with a wallet instead.");
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const text = err instanceof Error ? err.message : "";
      setStatus("failed");
      setMessage(
        text ||
          "The human check is temporarily unavailable. Try again in a little while, or verify with a wallet instead.",
      );
      // A fresh attempt needs a fresh nonce; the Try Again button
      // below fetches one and re-renders the widget.
      if (widgetIdRef.current && window.turnstile) window.turnstile.reset(widgetIdRef.current);
      nonceRef.current = null;
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  }, []);

  const renderWidget = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/human-check", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!json?.success || !json.data?.configured || !json.data?.siteKey) {
        setStatus("unavailable");
        return;
      }
      nonceRef.current = typeof json.data.nonce === "string" ? json.data.nonce : null;
      await loadTurnstileScript();
      if (!mountedRef.current || !window.turnstile || !widgetRef.current) return;
      if (widgetIdRef.current) window.turnstile.remove(widgetIdRef.current);
      widgetIdRef.current = window.turnstile.render(widgetRef.current, {
        sitekey: json.data.siteKey,
        action: "human-check",
        callback: (token: string) => void submitToken(token),
        "expired-callback": () => {
          // The token expired before it was used: reset the widget;
          // the Try Again button fetches a fresh nonce.
          if (widgetIdRef.current && window.turnstile) window.turnstile.reset(widgetIdRef.current);
          nonceRef.current = null;
          if (mountedRef.current) {
            setStatus("failed");
            setMessage("The challenge expired before it was used. Tap Try Again for a new one.");
          }
        },
        "error-callback": () => {
          if (mountedRef.current) {
            setStatus("failed");
            setMessage("The human check failed to load. Try again, or verify with a wallet instead.");
          }
        },
      });
      setStatus("ready");
    } catch {
      if (mountedRef.current) {
        setStatus("failed");
        setMessage("The human check could not load. Try again, or verify with a wallet instead.");
      }
    }
  }, [submitToken]);

  useEffect(() => {
    // Initial human-check load on mount; setState happens after the
    // awaited config fetch / script load inside renderWidget.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void renderWidget();
    return () => {
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Widget already gone (e.g. after a pass) — nothing to do.
        }
        widgetIdRef.current = null;
      }
    };
  }, [renderWidget]);

  if (status === "passed") {
    return (
      <div className="card" style={{ marginTop: "1.4rem" }}>
        <h3 style={{ fontSize: "1.15rem" }}>Basic Verified</h3>
        <p>
          Your signed-in account passed the human check
          {expiresAt
            ? ` — valid until ${new Date(expiresAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}.`
            : "."}{" "}
          That is what Basic Verified means: an authenticated account plus
          a passed antibot check. It is not the Verified Human seal and
          never implies a unique identity. Your dashboard can issue a
          signed Basic Verified credential for one community — and
          linking a wallet is optional, adding on-chain evidence toward
          the Verified Human seal.
        </p>
        <div className="btn-row" style={{ justifyContent: "center", marginBottom: 0 }}>
          <a className="btn btn-primary" href={APP_URL}>
            Open Dashboard
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="card" style={{ marginTop: "1.4rem" }}>
      <span className="eyebrow" style={{ marginBottom: "0.7rem" }}>Wallet-free · Basic Verified</span>
      <h3 style={{ fontSize: "1.15rem" }}>Take the human check</h3>
      <p>
        A quick browser check — {NO_DOCS_BIOMETRICS}. Passing it
        earns <strong>Basic Verified</strong>: your signed-in account
        plus a passed antibot check, valid for 30 days. It is not the
        Verified Human seal and never implies a unique identity — the
        seal needs a wallet, 50+ points, and a wallet active 90+ days.
      </p>
      {status === "unavailable" ? (
        <p className="small" role="status">
          Human check isn&apos;t configured yet — verify with a wallet below
          instead.
        </p>
      ) : null}
      {status === "loading" ? (
        <p className="small" role="status">Loading the human check…</p>
      ) : null}
      <div
        ref={widgetRef}
        style={{ display: "flex", justifyContent: "center", minHeight: status === "ready" ? undefined : 0 }}
      />
      {submitting ? <p className="status" aria-live="polite">Checking…</p> : null}
      {status === "failed" && message ? (
        <p className="status status-error" role="alert">{message}</p>
      ) : null}
      {status === "failed" ? (
        <div className="btn-row" style={{ justifyContent: "center", marginBottom: 0 }}>
          <button
            type="button"
            className="btn btn-outline"
            disabled={submitting}
            onClick={() => {
              setStatus("loading");
              void renderWidget();
            }}
          >
            Try Again
          </button>
        </div>
      ) : null}
      <p className="small">
        The check runs in your browser via Cloudflare Turnstile. We only
        receive whether it passed.
      </p>
    </div>
  );
}

/** Stage-specific, honest errors: what failed, the wallet's own code/reason,
 *  and the concrete next step. Never one generic message for everything. */
function friendlyError(err: unknown, stage: Stage, walletName: string): string {
  const code = errorCode(err);
  const detail = errorMessage(err).slice(0, 160);
  const suffix = code !== undefined ? ` (wallet error ${code}${detail ? `: ${detail}` : ""})` : "";
  if (code === 4001) {
    return stage === "sign"
      ? `You rejected the signature in ${walletName}. Tap Try Again and approve the free message to continue.`
      : `You rejected the connection in ${walletName}. Tap Try Again and approve it to continue.`;
  }
  if (code === -32002) {
    return `${walletName} already has a pending request. Open ${walletName}, approve or reject it there, then tap Try Again.`;
  }
  if (stage === "connect") {
    return `Could not connect to ${walletName}${suffix}. Unlock ${walletName}, select the account you want to verify, then tap Try Again.`;
  }
  if (stage === "sign") {
    return `${walletName} could not sign the message${suffix}. Make sure the account you connected is the active account in ${walletName}, then tap Try Again. Signing is free and works on any network — no network switch is needed.`;
  }
  if (err instanceof Error && err.message) return err.message;
  return `Verification failed at the ${stage} step${suffix}. Please tap Try Again.`;
}

const STEPS = ["Connect", "Sign", "Score", "Seal"] as const;

/** Connect wallet -> sign one message -> server computes the humanity score
 *  and issues the Spiral Pass. No documents, no biometrics, no funds moved,
 *  and no network switch: signing works on whatever chain the wallet is on.
 *
 *  Identity sessions (signed in without a wallet yet) link the wallet
 *  through the dedicated POST /api/auth/link/wallet endpoint (review
 *  §2.2) — not /api/auth/nonce + /api/auth/verify, which the server
 *  still accepts as a safety net. `mode="link-wallet"` (from
 *  /verify?mode=link-wallet, e.g. AccountClient's "Link a wallet")
 *  re-labels the card as a link action; the flow is the same.
 *  `?return=app` is honoured by the page: the post-verification
 *  destination is the app dashboard (APP_URL) unless a `next`
 *  allowlist destination is present. */
export default function VerifyFlow({ nextPath, mode }: { nextPath?: string; mode?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [wallets, setWallets] = useState<WalletOption[] | null>(null);
  // Identity session (e.g. signed in with Google) without a wallet
  // yet: verifying links the wallet to that identity instead of
  // replacing it. The server does the linking (see /api/auth/verify);
  // the UI just says so, so the user knows their Google login stays.
  const [identityLinked, setIdentityLinked] = useState<boolean | null>(null);
  const [isMobile] = useState(
    () => typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent),
  );

  useEffect(() => {
    void discoverWallets(800).then(setWallets);
    fetch("/api/auth/me")
      .then((res) => res.json().catch(() => null))
      .then((json) => {
        const session = json?.data?.session;
        setIdentityLinked(
          session?.identityId ? !session.maskedWallet : null,
        );
      })
      .catch(() => setIdentityLinked(null));
  }, []);

  async function verify(chosen?: WalletOption) {
    setBusy(true); setError(""); setStatus("Looking for your wallet…"); setStep(1);
    let stage: Stage = "connect";
    let walletName = chosen?.name ?? "your wallet";
    try {
      const options = wallets && wallets.length > 0 ? wallets : await discoverWallets();
      setWallets(options);
      if (options.length === 0) {
        throw new Error(
          isMobile
            ? "No wallet browser detected. Open this page inside your wallet app (button below) or install MetaMask."
            : "No wallet found in this browser. Install a wallet extension such as MetaMask or Phantom, unlock it, then tap Try Again.",
        );
      }
      const wallet = chosen ?? options[0];
      walletName = wallet.name;
      const provider = wallet.provider;
      const timed = <T,>(p: Promise<T>) =>
        withTimeout(p, 120_000, `${walletName} did not respond. Open ${walletName}, approve the request there, then tap Try Again.`);

      setStatus(`Connecting ${walletName} — approve the request in your wallet…`);
      const rawAddress = await connectAccount(provider, timed);
      const address = rawAddress.toLowerCase();

      stage = "nonce";
      setStatus("Preparing your verification…");
      // Identity session: the dedicated link endpoint (review §2.2).
      // Two phases on one endpoint: { address } -> { nonce, message }
      // to sign, then { address, signature } links the wallet — and
      // creates the pass + score when the wallet has none yet, so one
      // signature is the whole step. Logged-out visitors use the
      // classic nonce + verify flow below (which now binds the wallet
      // to a fresh identity server-side).
      const linkMode = identityLinked === true;
      const { message, nonce } = linkMode
        ? await apiPost<{ message: string; nonce: string }>(
            "/api/auth/link/wallet",
            { address },
          )
        : await apiPost<{ message: string; nonce: string }>(
            "/api/auth/nonce",
            { address },
          );

      stage = "sign";
      setStep(2);
      setStatus(`Sign the free message in ${walletName} to prove it's you…`);
      const { signature, method } = await signWithFallbacks(
        provider,
        message,
        rawAddress,
        nonce,
        timed,
      );

      stage = "verify";
      setStep(3);
      setStatus("Checking your humanity score…");
      const result = linkMode
        ? await apiPost<{
            score?: number;
            isVerified?: boolean;
            verification?: { verifiedHuman: boolean; missing?: string[] };
            pass?: { path: string };
          }>("/api/auth/link/wallet", { address, signature, method })
        : await apiPost<{
            score: number;
            isVerified: boolean;
            verification?: { verifiedHuman: boolean; missing?: string[] };
            pass: { path: string };
          }>("/api/auth/verify", { address, signature, method });
      setStep(4);
      // The honest seal comes from the fresh verification state, not
      // the wallet score alone: score >= 50 is one leg of the bar
      // (option A), and a new wallet also needs a fresh human check
      // and 90+ days of activity.
      // Local Math.round on purpose: scoreToPct lives in lib/score.ts,
      // and importing that module from a client component pulls viem
      // into the browser bundle (~144 KB dead code — proven by the
      // 2026-12-20 build). Documented mirror; server components use
      // scoreToPct directly.
      const scorePct = result.score !== undefined ? Math.round(result.score * 100) : null;
      const verifiedHuman = result.verification?.verifiedHuman ?? result.isVerified ?? false;
      const needsHumanCheck = (result.verification?.missing ?? []).includes("human-check");
      setStatus(
        verifiedHuman
          ? `Verified Human${scorePct !== null ? ` — score ${scorePct}/100` : ""}. ${nextPath ? "Back to Discord linking…" : "Opening your dashboard…"}`
          : needsHumanCheck
            ? `Wallet linked${scorePct !== null ? ` — score ${scorePct}/100` : ""}. Next: take the human check below to earn the Verified Human seal.`
            : `Score ${scorePct !== null ? `${scorePct}/100` : "—"} so far. ${nextPath ? "Back to Discord linking…" : "Opening your dashboard…"}`,
      );
      // Where to land after signing: Discord linking keeps its own
      // nextPath. `return=app` and the default both go to the app
      // dashboard, which lives on app.spiralid.com — never
      // www.spiralid.com/dashboard (the old address). A full
      // navigation, not router.push, forces a fresh page load that
      // reads the session cookie the verify call just set; a
      // client-side push to www/dashboard left users on the
      // logged-out empty state ("Prove you're human" + Get
      // Verified) even though the signature had verified and the
      // session existed.
      if (nextPath) {
        // A Connect authorize URL is a route handler, not a page:
        // client-side routing cannot navigate to it, so use a full
        // navigation (which also reads the fresh session cookie).
        if (nextPath.startsWith("/api/")) {
          window.location.assign(nextPath);
        } else {
          router.push(nextPath);
          router.refresh();
        }
      } else {
        window.location.assign(APP_URL);
      }
    } catch (err) {
      setError(friendlyError(err, stage, walletName));
      setStatus("");
      setStep(0);
    } finally {
      setBusy(false);
    }
  }

  const noWallet = wallets !== null && wallets.length === 0;
  const multiple = wallets !== null && wallets.length > 1;
  // Link mode (from /verify?mode=link-wallet): the same flow,
  // labelled as what it is — linking a wallet adds on-chain history
  // as evidence. It is optional and does not by itself prove
  // humanity (review §2.2).
  const linkMode = mode === "link-wallet" && identityLinked === true;

  return (
    <>
    <div className="card verify-card">
      <Image className="verify-seal seal-breathe" src="/logo.png" alt="" width={140} height={209} priority />
      <h2 style={{ fontSize: "1.7rem" }}>{linkMode ? "Link a wallet" : "Get your Spiral Pass"}</h2>
      <p style={{ maxWidth: 440, marginInline: "auto" }}>
        {linkMode
          ? "Linking a wallet adds your on-chain history as evidence to your profile. It is optional — it does not by itself prove you are human."
          : `Connect your wallet and sign one free message. ${NO_DOCS_BIOMETRICS_CAP}, no funds move — ever.`}
      </p>
      {identityLinked ? (
        <p className="small" style={{ maxWidth: 440, marginInline: "auto" }}>
          You&apos;re signed in — this wallet will be linked to your
          account. Your login stays as it is.
        </p>
      ) : null}

      <ol className="flow-steps" aria-label="Verification progress">
        {STEPS.map((label, i) => {
          const n = i + 1;
          const cls = step === n ? "active" : step > n ? "done" : "";
          return (
            <li key={label} className={cls} aria-current={step === n ? "step" : undefined}>
              {label}
            </li>
          );
        })}
      </ol>

      {multiple ? (
        <p className="small" style={{ marginTop: "1.4rem" }}>
          {wallets.length} wallets detected — choose the one to verify with:
        </p>
      ) : null}
      <div className="btn-row" style={{ justifyContent: "center", marginBottom: 0 }}>
        {multiple ? (
          wallets.map((wallet) => (
            <button
              key={wallet.key}
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => verify(wallet)}
            >
              {busy ? <span className="spinner" aria-hidden="true" /> : null}
              {busy ? "Verifying…" : `Verify with ${wallet.name}`}
            </button>
          ))
        ) : (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => verify()}>
            {busy ? <span className="spinner" aria-hidden="true" /> : null}
            {busy ? "Verifying…" : error ? "Try Again" : linkMode ? "Link Wallet" : "Connect Wallet & Verify"}
          </button>
        )}
        {noWallet && isMobile ? (
          <a className="btn btn-outline" href="https://metamask.app.link/dapp/www.spiralid.com/verify">
            Open in MetaMask App
          </a>
        ) : null}
        {noWallet && !isMobile ? (
          <a className="btn btn-outline" href="https://metamask.io/download/" target="_blank" rel="noreferrer">
            Install MetaMask
          </a>
        ) : null}
      </div>
      <p className="status" aria-live="polite" style={{ textAlign: "center" }}>{status}</p>
      {error ? <p className="status status-error" role="alert">{error}</p> : null}
      <p className="small" style={{ marginTop: "1.2rem" }}>
        Signing is free, moves no funds, and works on any network. We will
        never ask for your seed phrase or password. Your pass only ever shows
        a score and a masked wallet.
      </p>
    </div>
    {identityLinked ? <HumanCheckSection /> : null}
    </>
  );
}
