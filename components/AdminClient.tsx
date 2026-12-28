"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import type { ApiKeyInfo } from "@/lib/api-keys";
import type { AdminAuditRow, UsageCounts } from "@/lib/admin";
import type { GuildPlanRow } from "@/lib/plans";
import type { Dictionary } from "@/lib/i18n";

// Client-safe copy of PLAN_IDS from lib/plans.ts (validated
// server-side by isPlanId). Importing lib/plans.ts here would pull
// lib/db.ts (pg) into the browser bundle.
const PLAN_IDS = ["free", "community", "growth", "campaign", "platform"] as const;

type AdminSectionId = "usage" | "plans" | "keys" | "audit";

// Same placeholder filler as the client dashboard (DashboardClient):
// replaces {name} tokens in a dictionary template.
function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.split(`{${key}}`).join(String(value)),
    template,
  );
}

function AdminSectionIcon({ id }: { id: AdminSectionId }) {
  // Same stroke style/size as the dashboard's SectionIcon (18px in
  // the sidebar; the tab bar CSS scales it to 22px).
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
  } as const;
  switch (id) {
    case "usage":
      return (<svg {...common}><path d="M4 20V10" /><path d="M10 20V4" /><path d="M16 20v-7" /><path d="M22 20H2" /></svg>);
    case "plans":
      return (<svg {...common}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5" /><circle cx="17" cy="9" r="2.5" /><path d="M16.5 14.6c2.3.5 4 2.1 4.5 4.4" /></svg>);
    case "keys":
      return (<svg {...common}><circle cx="7.5" cy="15.5" r="4.5" /><path d="m11 12 9-9" /><path d="m17 6 2.5 2.5" /><path d="m14.5 8.5 2 2" /></svg>);
    case "audit":
      return (<svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>);
  }
}

// Mobile-only top bar (≤960px): same .dash-mobile-top as the client
// dashboard — brand + Admin badge. The public site header is hidden
// on /admin at this width (see Header.tsx: onAdmin), so the page
// never shows two headers.
function AdminMobileTop({ homeAria, badge }: { homeAria: string; badge: string }) {
  return (
    <div className="dash-mobile-top">
      <Link className="dash-mobile-brand" href="/" aria-label={homeAria}>
        <Image src="/favicon.png" alt="" width={30} height={30} priority />
        <strong>Spiral ID</strong>
      </Link>
      <div className="dash-mobile-top-actions">
        <span className="badge">{badge}</span>
      </div>
    </div>
  );
}

function fmtDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtCount(value: number | null): string {
  return value === null ? "—" : value.toLocaleString("en-US");
}

async function readError(response: Response, template: string): Promise<string> {
  try {
    const body: unknown = await response.json();
    const message = (body as { error?: unknown } | null)?.error;
    return typeof message === "string" && message ? message : fill(template, { status: response.status });
  } catch {
    return fill(template, { status: response.status });
  }
}

export default function AdminClient({
  initialPlans,
  initialKeys,
  usage,
  initialAudit,
  dict,
}: {
  initialPlans: GuildPlanRow[] | null;
  initialKeys: ApiKeyInfo[] | null;
  usage: UsageCounts | null;
  initialAudit: AdminAuditRow[] | null;
  dict: Dictionary;
}) {
  const d = dict.admin;
  const [plans, setPlans] = useState<GuildPlanRow[] | null>(initialPlans);
  const [keys, setKeys] = useState<ApiKeyInfo[] | null>(initialKeys);
  const [audit, setAudit] = useState<AdminAuditRow[] | null>(initialAudit);
  const [guildId, setGuildId] = useState("");
  const [plan, setPlan] = useState("community");
  const [endsAt, setEndsAt] = useState("");
  const [keyName, setKeyName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [newKeyName, setNewKeyName] = useState("");
  const [keyCopied, setKeyCopied] = useState(false);
  const [planMessage, setPlanMessage] = useState<string | null>(null);
  const [keyMessage, setKeyMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [activeSection, setActiveSection] = useState<AdminSectionId>("usage");

  const SECTIONS: { id: AdminSectionId; label: string; short: string; hint: string }[] = [
    { id: "usage", label: d.sections.usage.label, short: d.sections.usage.short, hint: d.sections.usage.hint },
    { id: "plans", label: d.sections.plans.label, short: d.sections.plans.short, hint: d.sections.plans.hint },
    { id: "keys", label: d.sections.keys.label, short: d.sections.keys.short, hint: d.sections.keys.hint },
    { id: "audit", label: d.sections.audit.label, short: d.sections.audit.short, hint: d.sections.audit.hint },
  ];

  // One panel at a time, same as the client dashboard: the hash
  // picks the section, so anchors stay shareable and the admin page
  // is never one long scroll.
  useEffect(() => {
    const fromHash = () => {
      const raw = window.location.hash.replace("#", "") as AdminSectionId;
      if (SECTIONS.some((section) => section.id === raw)) setActiveSection(raw);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
    // SECTIONS ids never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectSection = useCallback((id: AdminSectionId) => {
    setActiveSection(id);
    window.history.pushState(null, "", `#${id}`);
    window.scrollTo({ top: 0 });
    // Move focus to the panel so keyboard/screen-reader users land on the
    // section they picked instead of staying on the nav link.
    requestAnimationFrame(() => {
      document.getElementById(id)?.focus({ preventScroll: true });
    });
  }, []);

  async function refreshAudit() {
    try {
      const response = await fetch("/api/admin/audit");
      if (!response.ok) return;
      const body = (await response.json()) as { entries?: AdminAuditRow[] };
      if (Array.isArray(body.entries)) setAudit(body.entries);
    } catch {
      // The audit list is informational; a failed refresh must
      // never surface as an error on the action just taken.
    }
  }

  async function submitPlan(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setPlanMessage(null);
    try {
      const response = await fetch("/api/admin/guild-plan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          guildId,
          plan,
          endsAt: endsAt ? new Date(endsAt).toISOString() : undefined,
        }),
      });
      if (!response.ok) {
        setPlanMessage(await readError(response, d.requestFailedStatus));
        return;
      }
      const body = (await response.json()) as { plan: GuildPlanRow; effectivePlan: string };
      setPlans((current) => {
        const next = (current ?? []).filter((row) => row.guildId !== body.plan.guildId);
        return [body.plan, ...next];
      });
      setPlanMessage(
        fill(d.plans.planSet, { guild: body.plan.guildId, plan: body.plan.plan }) +
          (body.plan.endsAt ? fill(d.plans.planSetUntil, { date: fmtDate(body.plan.endsAt) }) : "") +
          (body.effectivePlan !== body.plan.plan ? fill(d.plans.planSetEffective, { plan: body.effectivePlan }) : ""),
      );
      setGuildId("");
      setEndsAt("");
      void refreshAudit();
    } catch {
      setPlanMessage(d.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  async function submitKey(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setKeyMessage(null);
    setNewKey(null);
    try {
      const response = await fetch("/api/admin/api-keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: keyName }),
      });
      if (!response.ok) {
        setKeyMessage(await readError(response, d.requestFailedStatus));
        return;
      }
      const body = (await response.json()) as { key: string; info: ApiKeyInfo };
      setKeys((current) => [body.info, ...(current ?? [])]);
      setNewKey(body.key);
      setNewKeyName(body.info.name);
      setKeyCopied(false);
      setKeyName("");
      setKeyMessage(null);
      void refreshAudit();
    } catch {
      setKeyMessage(d.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  async function revokeKey(id: string, name: string) {
    if (!window.confirm(fill(d.keys.revokeConfirm, { name }))) return;
    setBusy(true);
    setKeyMessage(null);
    try {
      const response = await fetch("/api/admin/api-keys", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) {
        setKeyMessage(await readError(response, d.requestFailedStatus));
        return;
      }
      setKeys((current) =>
        (current ?? []).map((row) =>
          row.id === id ? { ...row, revokedAt: new Date().toISOString() } : row,
        ),
      );
      setKeyMessage(fill(d.keys.keyRevoked, { name }));
      void refreshAudit();
    } catch {
      setKeyMessage(d.requestFailed);
    } finally {
      setBusy(false);
    }
  }

  async function copyNewKey() {
    if (!newKey) return;
    try {
      await navigator.clipboard.writeText(newKey);
      setKeyCopied(true);
    } catch {
      setKeyCopied(false);
    }
  }

  const usageRows: [string, number | null][] = usage
    ? [
        [d.usage.stats.users, usage.users],
        [d.usage.stats.identities, usage.identities],
        [d.usage.stats.passes, usage.passes],
        [d.usage.stats.verifications, usage.verifications],
        [d.usage.stats.discordGrants, usage.discordGrants],
        [d.usage.stats.guildPlans, usage.guildPlans],
        [d.usage.stats.stripeOrders, usage.stripeOrders],
      ]
    : [];

  return (
    <>
      <AdminMobileTop homeAria={dict.header.homeAria} badge={d.title} />
      <div className="dash-shell">
        <aside className="dash-side">
          <div className="dash-side-brand">
            <Image src="/favicon.png" alt="" width={30} height={30} />
            <div>
              <strong>Spiral ID</strong>
              <span>{d.title}</span>
            </div>
          </div>
          <nav className="dash-side-nav" aria-label={d.navAria}>
            {SECTIONS.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className={activeSection === section.id ? "active" : undefined}
                aria-current={activeSection === section.id ? "true" : undefined}
                onClick={(e) => { e.preventDefault(); selectSection(section.id); }}
              >
                <AdminSectionIcon id={section.id} />
                <span className="dash-side-nav-text">
                  <span>{section.label}</span>
                  <small>{section.hint}</small>
                </span>
              </a>
            ))}
          </nav>
          <div className="dash-side-foot">
            <span className="state-pill verified">✓ {d.ownerOnly}</span>
          </div>
        </aside>

        <div className="dash-main">
          <div className="dash-head dash-head-compact">
            <div>
              <span className="eyebrow">{d.eyebrow}</span>
              <h1>{d.title}</h1>
              <p className="dash-sub">{d.subtitle}</p>
            </div>
          </div>

          <section id="usage" hidden={activeSection !== "usage"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="admin-usage">
            <div className="dash-card-head">
              <h2 id="admin-usage">{d.usage.title}</h2>
            </div>
            {usage === null ? (
              <p>{d.usage.dbMissing}</p>
            ) : (
              <div className="admin-stats">
                {usageRows.map(([label, count]) => (
                  <div className="admin-stat" key={label}>
                    <strong>{fmtCount(count)}</strong>
                    <span>{label}</span>
                  </div>
                ))}
              </div>
            )}
            <p className="dash-row-note">{d.usage.note}</p>
            <p className="notice admin-note">
              {d.usage.setupA}
              <code>SPIRALID_ADMIN_IDENTITY_ID</code>
              {d.usage.setupB}
              <code>GET /api/auth/session</code>
              {d.usage.setupC}
              <code>identityId</code>
              {d.usage.setupD}
              <code>bun scripts/set-guild-plan.ts &lt;guildId&gt; &lt;plan&gt; [endsAt]</code>
              {d.usage.setupE}
            </p>
          </section>

          <section id="plans" hidden={activeSection !== "plans"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="admin-plans">
            <div className="dash-card-head">
              <h2 id="admin-plans">{d.plans.title}</h2>
            </div>
            <form onSubmit={submitPlan}>
              <div className="admin-form-row">
                <div>
                  <label htmlFor="admin-guild-id">{d.plans.guildIdLabel}</label>
                  <input
                    id="admin-guild-id"
                    type="text"
                    value={guildId}
                    onChange={(event) => setGuildId(event.target.value)}
                    placeholder={d.plans.guildIdPlaceholder}
                    autoComplete="off"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="admin-plan">{d.plans.planLabel}</label>
                  <select id="admin-plan" value={plan} onChange={(event) => setPlan(event.target.value)}>
                    {PLAN_IDS.map((id) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="admin-ends-at">{d.plans.endsAtLabel}</label>
                  <input
                    id="admin-ends-at"
                    type="datetime-local"
                    value={endsAt}
                    onChange={(event) => setEndsAt(event.target.value)}
                  />
                </div>
                <div className="btn-row">
                  <button className="btn btn-primary" type="submit" disabled={busy || !guildId.trim()}>
                    {d.plans.setPlan}
                  </button>
                </div>
              </div>
            </form>
            {planMessage ? <p role="status">{planMessage}</p> : null}
            {plans === null ? (
              <p>{d.plans.dbMissing}</p>
            ) : plans.length === 0 ? (
              <p>{d.plans.empty}</p>
            ) : (
              <div className="admin-rows">
                {plans.map((row) => (
                  <div className="admin-row" key={row.guildId}>
                    <div className="admin-row-top">
                      <code>{row.guildId}</code>
                      <span className="badge">{row.plan}</span>
                    </div>
                    <dl className="pass-facts">
                      <div>
                        <dt>{d.plans.endsAt}</dt>
                        <dd>{fmtDate(row.endsAt)}</dd>
                      </div>
                      <div>
                        <dt>{d.plans.updated}</dt>
                        <dd>{fmtDate(row.updatedAt)}</dd>
                      </div>
                    </dl>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section id="keys" hidden={activeSection !== "keys"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="admin-keys">
            <div className="dash-card-head">
              <h2 id="admin-keys">{dict.dashboard.devPanel.apiKeysTitle}</h2>
            </div>
            <form onSubmit={submitKey}>
              <label htmlFor="admin-key-name">{d.keys.labelLabel}</label>
              <div className="explorer-lookup-row admin-key-row">
                <input
                  id="admin-key-name"
                  type="text"
                  value={keyName}
                  onChange={(event) => setKeyName(event.target.value)}
                  placeholder={d.keys.labelPlaceholder}
                  autoComplete="off"
                  required
                />
                <button className="btn btn-primary" type="submit" disabled={busy || !keyName.trim()}>
                  {d.keys.issueKey}
                </button>
              </div>
            </form>
            {keyMessage ? <p role="status">{keyMessage}</p> : null}
            {newKey ? (
              <div className="admin-newkey" role="status">
                <p>
                  <strong>{fill(d.keys.newKeyTitle, { name: newKeyName })}</strong>
                </p>
                <p>
                  <code>{newKey}</code>
                </p>
                <div className="btn-row">
                  <button className="btn btn-outline btn-sm" type="button" onClick={copyNewKey}>
                    {keyCopied ? d.keys.copied : d.keys.copyKey}
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    type="button"
                    onClick={() => setNewKey(null)}
                  >
                    {d.keys.hide}
                  </button>
                </div>
              </div>
            ) : null}
            {keys === null ? (
              <p>{d.keys.dbMissing}</p>
            ) : keys.length === 0 ? (
              <p>{d.keys.empty}</p>
            ) : (
              <div className="admin-rows">
                {keys.map((row) => (
                  <div className="admin-row" key={row.id}>
                    <div className="admin-row-top">
                      <strong>{row.name}</strong>
                      <span className="admin-row-actions">
                        {row.revokedAt ? (
                          <span className="state-pill">{d.keys.revoked}</span>
                        ) : (
                          <span className="badge">{d.keys.active}</span>
                        )}
                        {!row.revokedAt ? (
                          <button
                            className="btn btn-outline btn-sm"
                            type="button"
                            disabled={busy}
                            onClick={() => revokeKey(row.id, row.name)}
                          >
                            {dict.dashboard.devPanel.revoke}
                          </button>
                        ) : null}
                      </span>
                    </div>
                    <dl className="pass-facts">
                      <div>
                        <dt>{d.keys.prefix}</dt>
                        <dd>
                          <code>{row.prefix}</code>
                        </dd>
                      </div>
                      <div>
                        <dt>{d.keys.created}</dt>
                        <dd>{fmtDate(row.createdAt)}</dd>
                      </div>
                      <div>
                        <dt>{d.keys.uses}</dt>
                        <dd>{row.useCount.toLocaleString("en-US")}</dd>
                      </div>
                      <div>
                        <dt>{d.keys.lastUsed}</dt>
                        <dd>{fmtDate(row.lastUsedAt)}</dd>
                      </div>
                      {row.revokedAt ? (
                        <div>
                          <dt>{d.keys.revokedAt}</dt>
                          <dd>{fmtDate(row.revokedAt)}</dd>
                        </div>
                      ) : null}
                    </dl>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section id="audit" hidden={activeSection !== "audit"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="admin-audit">
            <div className="dash-card-head">
              <h2 id="admin-audit">{d.audit.title}</h2>
              <span className="small">{d.audit.latest}</span>
            </div>
            {audit === null ? (
              <p>{d.audit.dbMissing}</p>
            ) : audit.length === 0 ? (
              <p>{d.audit.empty}</p>
            ) : (
              <div className="admin-rows">
                {audit.map((row) => (
                  <div className="admin-row" key={row.id}>
                    <div className="admin-row-top">
                      <code>{row.action}</code>
                      <span className="small">{fmtDate(row.createdAt)}</span>
                    </div>
                    <dl className="pass-facts">
                      <div>
                        <dt>{d.audit.target}</dt>
                        <dd>
                          <code>{row.target}</code>
                        </dd>
                      </div>
                      <div>
                        <dt>{d.audit.change}</dt>
                        <dd>
                          <code>
                            {row.before !== null && row.before !== undefined
                              ? `${JSON.stringify(row.before)} → `
                              : ""}
                            {JSON.stringify(row.after)}
                          </code>
                        </dd>
                      </div>
                    </dl>
                  </div>
                ))}
              </div>
            )}
            <p className="dash-row-note">{d.audit.note}</p>
          </section>
        </div>
      </div>
      {/* Mobile bottom tab bar (≤960px): the four sections, app-style.
          Desktop keeps the sidebar; this nav is display:none there. */}
      <nav className="dash-tabbar" aria-label={d.navAria}>
        <div className="dash-tabbar-inner admin-tabbar-inner">
          {SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className={activeSection === section.id ? "active" : undefined}
              aria-current={activeSection === section.id ? "true" : undefined}
              aria-label={section.label}
              onClick={(e) => { e.preventDefault(); selectSection(section.id); }}
            >
              <AdminSectionIcon id={section.id} />
              <span>{section.short}</span>
            </a>
          ))}
        </div>
      </nav>
    </>
  );
}
