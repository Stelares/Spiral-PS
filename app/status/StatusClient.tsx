"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { API_URL, SUPPORT_URL } from "@/lib/subdomains";

interface Health {
  status: "healthy" | "degraded";
  timestamp: string;
  services: { database: string; rpc: string; rateLimit: string };
  checks: {
    database: { status: string; latencyMs: number | null };
    rpc: { status: string; latencyMs: number | null };
    rateLimit: { status: string; store?: string; latencyMs: number | null };
  };
  responseTime: string;
}

const SERVICES = [
  { key: "database", label: "Database", text: "Passes, scores, sessions and plans." },
  { key: "rpc", label: "Blockchain RPCs", text: "On-chain history behind the score." },
  { key: "rateLimit", label: "Rate limiting", text: "Abuse protection on verify and the API." },
] as const;

export default function StatusClient({ initialHealth }: { initialHealth?: Health | null }) {
  // First paint comes from the server (app/status/page.tsx runs the
  // same health check): no-JS visitors and crawlers see the real
  // state in the HTML, not "Checking…". The client refresh below
  // keeps it live; a failed refresh falls back to the error state.
  const [health, setHealth] = useState<Health | null>(initialHealth ?? null);
  const [error, setError] = useState(false);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.status) throw new Error("bad health");
      setHealth(json as Health);
      setError(false);
      setCheckedAt(new Date().toLocaleTimeString("en-US", { hour12: false }));
    } catch {
      setHealth(null);
      setError(true);
    }
  }, []);

  useEffect(() => {
    // Initial health check on mount: this is a genuine external sync
    // (fetch /api/health), not derived state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const timer = setInterval(load, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const overall = error ? "Unreachable" : health ? (health.status === "healthy" ? "All systems operational" : "Degraded") : "Checking…";

  return (
    <div>
      <section className="card feature-card">
        <span className="eyebrow">Live Status</span>
        <h3>{overall}</h3>
        <p>
          {error
            ? "The health endpoint did not answer. The site may be down — try reloading, or write to support@spiralid.com."
            : health
              ? `${checkedAt ? `Checked ${checkedAt} · ` : ""}server time ${new Date(health.timestamp).toLocaleTimeString("en-US", { hour12: false })} · responded in ${health.responseTime}. Refreshes every 30 seconds.`
              : "Asking /api/health…"}
        </p>
        <div className="btn-row">
          <button type="button" className="btn btn-outline" onClick={load}>Refresh now</button>
          <a className="btn btn-outline" href={`${API_URL}/api/health`}>Raw JSON: /api/health</a>
        </div>
      </section>

      <div className="grid grid-2 signature-grid" style={{ marginTop: "1rem" }}>
        {SERVICES.map((service) => {
          const check = health?.checks[service.key];
          const up = check?.status === "up";
          return (
            <section className="card feature-card" key={service.key}>
              <h3>
                <span aria-hidden="true">{up ? "● " : error ? "● " : "○ "}</span>
                {service.label} — {error ? "unknown" : check ? check.status : "…"}
              </h3>
              <p>{service.text}</p>
              <p className="mono">{check?.latencyMs != null ? `${check.latencyMs} ms` : "—"}</p>
            </section>
          );
        })}
        <section className="card feature-card">
          <h3>Discord bot</h3>
          <p>
            The bot answers through the same app. Its live state is{" "}
            <a href={`${API_URL}/api/discord/status`}>/api/discord/status</a> —{" "}
            <code>configured: true</code> means it can take commands.
          </p>
          <p>
            <Link href="/discord">Install the bot</Link> ·{" "}
            <Link href={SUPPORT_URL}>Support</Link>
          </p>
        </section>
      </div>
    </div>
  );
}
