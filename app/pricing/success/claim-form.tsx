"use client";

import { useState } from "react";
import type { Dictionary, Locale } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

type ClaimResult = { plan: string; guildId: string; endsAt: string | null };

/** Activate a paid plan on a Discord server after Stripe checkout. */
export default function ClaimForm({
  sessionId,
  dict = en,
  locale = "en",
}: {
  sessionId: string;
  dict?: Dictionary;
  locale?: Locale;
}) {
  const d = dict.pricingSuccess;
  const [guildId, setGuildId] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ClaimResult | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/stripe/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, guild_id: guildId.trim(), email: email.trim() }),
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: ClaimResult;
        error?: { message?: string };
      };
      if (!json.success) {
        setError(json.error?.message ?? d.claimErrorDefault);
        return;
      }
      if (json.data) setDone(json.data);
    } catch {
      setError(d.claimErrorNetwork);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="card discord-command-card">
        <h3>{d.claimDoneTitle}</h3>
        <p>
          {d.claimDoneA}
          <b>{done.plan}</b>
          {d.claimDoneB}
          <b>/verify</b>
          {d.claimDoneC}
          {done.endsAt
            ? `${d.claimEndsA}${new Date(done.endsAt).toLocaleDateString(locale === "en" ? "en-US" : locale, { year: "numeric", month: "long", day: "numeric" })}${d.claimEndsB}`
            : ""}
        </p>
        <p>
          {d.claimStatsA}
          <b>/stats</b>
          {d.claimStatsB}
          <a href="mailto:support@spiralid.com">support@spiralid.com</a>
        </p>
      </div>
    );
  }

  return (
    <form className="card discord-command-card" onSubmit={submit}>
      <h3>{d.claimTitle}</h3>
      <p>{d.claimText}</p>
      <label htmlFor="claim-guild">{d.claimGuildLabel}</label>
      <input
        id="claim-guild"
        inputMode="numeric"
        autoComplete="off"
        placeholder={d.claimGuildPlaceholder}
        value={guildId}
        onChange={(event) => setGuildId(event.target.value)}
        required
      />
      <label htmlFor="claim-email">{d.claimEmailLabel}</label>
      <input
        id="claim-email"
        type="email"
        autoComplete="email"
        placeholder={d.claimEmailPlaceholder}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        required
      />
      {error ? (
        <p role="alert" style={{ color: "var(--danger, #f87171)" }}>
          {error}
        </p>
      ) : null}
      <button className="btn btn-primary" type="submit" disabled={busy}>
        {busy ? d.claimActivating : d.claimActivate}
      </button>
    </form>
  );
}
