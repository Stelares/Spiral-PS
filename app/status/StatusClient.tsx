"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { API_URL, SUPPORT_URL } from "@/lib/subdomains";
import type { Dictionary } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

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

export default function StatusClient({
  initialHealth,
  dict = en,
}: {
  initialHealth?: Health | null;
  dict?: Dictionary;
}) {
  const SERVICES = dict.statusClient.services.map((service, i) => ({
    key: (["database", "rpc", "rateLimit"] as const)[i],
    label: service.label,
    text: service.text,
  }));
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

  const overall = error
    ? dict.statusClient.unreachable
    : health
      ? health.status === "healthy"
        ? dict.statusClient.allOperational
        : dict.statusClient.degraded
      : dict.statusClient.checking;

  return (
    <div>
      <section className="card feature-card">
        <span className="eyebrow">{dict.statusClient.liveEyebrow}</span>
        <h3>{overall}</h3>
        <p>
          {error
            ? dict.statusClient.unreachableText
            : health
              ? `${checkedAt ? `${dict.statusClient.checkedPrefix}${checkedAt} · ` : ""}${dict.statusClient.serverTimePrefix}${new Date(health.timestamp).toLocaleTimeString("en-US", { hour12: false })} · ${dict.statusClient.respondedIn}${health.responseTime}${dict.statusClient.refreshNote}`
              : dict.statusClient.asking}
        </p>
        <div className="btn-row">
          <button type="button" className="btn btn-outline" onClick={load}>{dict.statusClient.refreshNow}</button>
          <a className="btn btn-outline" href={`${API_URL}/api/health`}>{dict.statusClient.rawJson}</a>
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
                {service.label} — {error ? dict.statusClient.unknown : check ? check.status : "…"}
              </h3>
              <p>{service.text}</p>
              <p className="mono">{check?.latencyMs != null ? `${check.latencyMs} ms` : "—"}</p>
            </section>
          );
        })}
        <section className="card feature-card">
          <h3>{dict.statusClient.discordTitle}</h3>
          <p>
            {dict.statusClient.discordTextA}
            <a href={`${API_URL}/api/discord/status`}>/api/discord/status</a>
            {dict.statusClient.discordTextB}
            <code>configured: true</code>
            {dict.statusClient.discordTextC}
          </p>
          <p>
            <Link href="/discord">{dict.statusClient.installBot}</Link> ·{" "}
            <Link href={SUPPORT_URL}>{dict.statusClient.support}</Link>
          </p>
        </section>
      </div>
    </div>
  );
}
