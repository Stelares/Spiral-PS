"use client";

import { useEffect, useRef, useState } from "react";
import type { PlanId } from "@/lib/plans";

type GuildCheckData = {
  status: "verified" | "needs_link";
  guildId: string;
  guildName?: string | null;
  plan: string;
  checkoutUrl: string;
  expiresAt?: string;
};

type GuildCheckResponse = {
  success: boolean;
  data?: GuildCheckData;
  error?: { message?: string; code?: string };
};

const GUILD_ID_HINT = "1582737720625860640";

/**
 * Paid-plan checkout with a Discord server step (guild_id decision,
 * 2026-12-18). The buyer picks the server BEFORE paying: the server
 * proves they are an admin of it (POST /api/stripe/guild-check) and
 * the Stripe Payment Link is opened with a signed guild token, so
 * the plan auto-activates on that server when the payment lands.
 * Skipping the step (or an unprovable identity) still checks out on
 * the plain link — the plan is then picked on the confirmation page
 * via the claim flow. A mailto fallback (no Payment Link
 * configured) renders as a plain link with no guild step.
 *
 * There is exactly ONE dialog, shared by all paid plans and rendered
 * as a centered viewport overlay — never inline inside a pricing
 * card. The step used to live once per paid card, so opening all
 * three cards showed the same step three times side by side, each
 * one clipped by its narrow (~225px) column.
 */
export function GuildStepDialog({
  plan,
  planName,
  planPrice,
  planPeriod,
  href,
  primary,
  onClose,
}: {
  plan: Exclude<PlanId, "free">;
  planName: string;
  planPrice: string;
  planPeriod: string;
  href: string;
  primary: boolean;
  onClose: () => void;
}) {
  const [guildId, setGuildId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Escape closes; lock body scroll while open; focus the input.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    inputRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  function continueWithoutGuild() {
    window.location.href = href;
  }

  async function verifyAndCheckout(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/stripe/guild-check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ guild_id: guildId.trim(), plan }),
      });
      const json = (await res.json()) as GuildCheckResponse;
      if (json.success && json.data?.status === "verified") {
        window.location.href = json.data.checkoutUrl;
        return;
      }
      if (json.success && json.data?.status === "needs_link") {
        setNotice(
          "We couldn't tell which Discord account is yours — sign in and link your Discord account first (run /verify in your server), or continue without picking a server and choose it after paying.",
        );
        return;
      }
      if (!json.success && json.error?.code === "DISCORD_UNAVAILABLE") {
        setNotice(
          "The Discord check is unavailable right now. You can still check out — pick the server after paying.",
        );
        return;
      }
      setError(json.error?.message ?? "Could not check that server");
    } catch {
      setError("Network error — try again, or continue without picking a server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="pricing-modal-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="pricing-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="guild-step-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="pricing-guild-step">
          <p className="pricing-modal-plan">
            {planName} · {planPrice} {planPeriod}
          </p>
          <h3 id="guild-step-title">Which server is this for?</h3>
          <p>
            Enter the Discord server ID — we check you&apos;re an admin before
            checkout, so the plan lands on the right server. In Discord: turn
            on Developer Mode, right-click the server, Copy Server ID.
          </p>
          <form onSubmit={verifyAndCheckout}>
            <label htmlFor={`guild-${plan}`}>Discord server ID</label>
            <input
              ref={inputRef}
              id={`guild-${plan}`}
              inputMode="numeric"
              autoComplete="off"
              placeholder={GUILD_ID_HINT}
              value={guildId}
              onChange={(event) => setGuildId(event.target.value)}
              required
            />
            {error ? (
              <p role="alert" style={{ color: "var(--danger, #f87171)" }}>
                {error}
              </p>
            ) : null}
            {notice ? <p>{notice}</p> : null}
            <button className={primary ? "btn btn-primary pricing-cta" : "btn btn-outline pricing-cta"} type="submit" disabled={busy}>
              {busy ? "Checking…" : "Verify & continue to Stripe"}
            </button>
          </form>
          <button className="btn btn-outline pricing-cta" type="button" onClick={continueWithoutGuild}>
            Skip — pick the server later
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setNotice(null);
              onClose();
            }}
            style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer", font: "inherit", textDecoration: "underline" }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
