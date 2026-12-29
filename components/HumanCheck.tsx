"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Dictionary } from "@/lib/i18n";
import { APP_URL } from "@/lib/subdomains";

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

/** Thrown with a message that is already safe to show. */
async function postToken(
  body: { turnstileToken: string; nonce?: string },
  f: Dictionary["verifyFlow"],
): Promise<{ humanCheckPassed: boolean; expiresAt: string | null }> {
  let response: Response;
  try {
    response = await fetch("/api/auth/human-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    const slow = err instanceof DOMException && err.name === "TimeoutError";
    throw new Error(slow ? f.serverSlow : "");
  }
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) {
    throw new Error(
      json?.error?.message || `${f.requestFailedPrefix}${response.status}${f.requestFailedSuffix}`,
    );
  }
  return json.data.verification;
}

type HumanCheckStatus = "loading" | "unavailable" | "ready" | "passed" | "failed";

/**
 * The human check for an identity session, shared by /verify ("card")
 * and the dashboard ("panel", which brings its own heading and speaks
 * to people who may already have a wallet). Renders the Turnstile
 * widget only when the server says it is configured; otherwise says
 * so plainly.
 */
export default function HumanCheck({
  dict,
  variant = "card",
  onPassed,
}: {
  dict: Dictionary;
  variant?: "card" | "panel";
  onPassed?: () => void;
}) {
  const panel = variant === "panel";
  const copy = panel
    ? dict.dashboard.humanCheck
    : {
        failed: dict.verifyFlow.humanCheckFailed,
        unavailable: dict.verifyFlow.humanCheckUnavailable,
        loadFailed: dict.verifyFlow.humanCheckLoadFailed,
        couldNotLoad: dict.verifyFlow.humanCheckCouldNotLoad,
        notConfigured: dict.verifyFlow.humanCheckUnavailableNote,
      };
  const [status, setStatus] = useState<HumanCheckStatus>("loading");
  const [message, setMessage] = useState("");
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const widgetRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const nonceRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const onPassedRef = useRef(onPassed);

  useEffect(() => {
    onPassedRef.current = onPassed;
  }, [onPassed]);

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
      const result = await postToken(
        { turnstileToken: token, ...(nonceRef.current ? { nonce: nonceRef.current } : {}) },
        dict.verifyFlow,
      );
      if (!mountedRef.current) return;
      if (result.humanCheckPassed) {
        setExpiresAt(result.expiresAt);
        setStatus("passed");
        // The /verify step indicator listens for this — it flips
        // to done without a reload.
        window.dispatchEvent(new Event("spiralid:verified"));
        onPassedRef.current?.();
        if (widgetIdRef.current && window.turnstile) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
      } else {
        setStatus("failed");
        setMessage(copy.failed);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const text = err instanceof Error ? err.message : "";
      setStatus("failed");
      setMessage(text || copy.unavailable);
      // A fresh attempt needs a fresh nonce; the Try Again button
      // below fetches one and re-renders the widget.
      if (widgetIdRef.current && window.turnstile) window.turnstile.reset(widgetIdRef.current);
      nonceRef.current = null;
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  }, [copy.failed, copy.unavailable, dict.verifyFlow]);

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
            setMessage(dict.verifyFlow.challengeExpired);
          }
        },
        "error-callback": () => {
          if (mountedRef.current) {
            setStatus("failed");
            setMessage(copy.loadFailed);
          }
        },
      });
      setStatus("ready");
    } catch {
      if (mountedRef.current) {
        setStatus("failed");
        setMessage(copy.couldNotLoad);
      }
    }
  }, [submitToken, dict.verifyFlow.challengeExpired, copy.couldNotLoad, copy.loadFailed]);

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

  // The dashboard closes the panel and reports the result itself.
  if (status === "passed" && panel) return null;

  if (status === "passed") {
    return (
      <div className="card" style={{ marginTop: "1.4rem" }}>
        <h3 style={{ fontSize: "1.15rem" }}>{dict.verifyFlow.basicTitle}</h3>
        <p>
          {dict.verifyFlow.passedTextA}
          {expiresAt
            ? `${dict.verifyFlow.passedValidUntil}${new Date(expiresAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}.`
            : "."}
          {dict.verifyFlow.passedTextB}
        </p>
        <div className="btn-row" style={{ justifyContent: "center", marginBottom: 0 }}>
          <a className="btn btn-primary" href={APP_URL}>
            {dict.common.openDashboard}
          </a>
        </div>
      </div>
    );
  }

  const widget = (
    <>
      {status === "unavailable" ? (
        <p className="small" role="status">
          {copy.notConfigured}
        </p>
      ) : null}
      {status === "loading" ? (
        <p className="small" role="status">{dict.verifyFlow.loadingHumanCheck}</p>
      ) : null}
      <div
        ref={widgetRef}
        style={{ display: "flex", justifyContent: panel ? "flex-start" : "center", minHeight: status === "ready" ? undefined : 0 }}
      />
      {submitting ? <p className="status" aria-live="polite">{dict.verifyFlow.checking}</p> : null}
      {status === "failed" && message ? (
        <p className="status status-error" role="alert">{message}</p>
      ) : null}
      {status === "failed" ? (
        <div className="btn-row" style={{ justifyContent: panel ? "flex-start" : "center", marginBottom: 0 }}>
          <button
            type="button"
            className="btn btn-outline"
            disabled={submitting}
            onClick={() => {
              setStatus("loading");
              void renderWidget();
            }}
          >
            {dict.verifyFlow.tryAgain}
          </button>
        </div>
      ) : null}
      <p className="small">{dict.verifyFlow.turnstileNote}</p>
    </>
  );

  if (panel) return <div className="dash-check">{widget}</div>;

  return (
    <div className="card" style={{ marginTop: "1.4rem" }}>
      <span className="eyebrow" style={{ marginBottom: "0.7rem" }}>{dict.verifyFlow.basicEyebrow}</span>
      <h3 style={{ fontSize: "1.15rem" }}>{dict.verifyFlow.humanCheckTitle}</h3>
      <p>
        {dict.verifyFlow.humanCheckIntroA}
        {dict.verifyFlow.humanCheckTextA}
        <strong>{dict.verifyFlow.basicTitle}</strong>
        {dict.verifyFlow.humanCheckTextB}
      </p>
      {widget}
    </div>
  );
}
