"use client";

import { useState } from "react";

type ClaimResult = { plan: string; guildId: string; endsAt: string | null };

/** Activate a paid plan on a Discord server after Stripe checkout. */
export default function ClaimForm({ sessionId }: { sessionId: string }) {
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
        setError(json.error?.message ?? "Could not activate the plan");
        return;
      }
      if (json.data) setDone(json.data);
    } catch {
      setError("Network error — try again");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="card discord-command-card">
        <h3>Plan active</h3>
        <p>
          The <b>{done.plan}</b> plan is now active on your server. Members can
          verify with <b>/verify</b> and your limits update immediately.
          {done.endsAt
            ? ` This campaign runs until ${new Date(done.endsAt).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}.`
            : ""}
        </p>
        <p>
          Run <b>/stats</b> in your server to see the plan and usage. Questions?{" "}
          <a href="mailto:support@spiralid.com">support@spiralid.com</a>
        </p>
      </div>
    );
  }

  return (
    <form className="card discord-command-card" onSubmit={submit}>
      <h3>Activate it on your server</h3>
      <p>
        Paste your Discord server ID and the email you paid with. To copy the
        server ID: turn on Developer Mode in Discord, right-click your server
        name, Copy Server ID.
      </p>
      <label htmlFor="claim-guild">Discord server ID</label>
      <input
        id="claim-guild"
        inputMode="numeric"
        autoComplete="off"
        placeholder="1582737720625860640"
        value={guildId}
        onChange={(event) => setGuildId(event.target.value)}
        required
      />
      <label htmlFor="claim-email">Email used at checkout</label>
      <input
        id="claim-email"
        type="email"
        autoComplete="email"
        placeholder="you@community.com"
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
        {busy ? "Activating…" : "Activate plan"}
      </button>
    </form>
  );
}
