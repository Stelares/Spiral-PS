"use client";

import { useState, type FormEvent } from "react";
import type { ApiKeyInfo } from "@/lib/api-keys";
import type { AdminAuditRow, UsageCounts } from "@/lib/admin";
import type { GuildPlanRow } from "@/lib/plans";

// Client-safe copy of PLAN_IDS from lib/plans.ts (validated
// server-side by isPlanId). Importing lib/plans.ts here would pull
// lib/db.ts (pg) into the browser bundle.
const PLAN_IDS = ["free", "community", "growth", "campaign", "platform"] as const;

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

async function readError(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    const message = (body as { error?: unknown } | null)?.error;
    return typeof message === "string" && message ? message : `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

export default function AdminClient({
  initialPlans,
  initialKeys,
  usage,
  initialAudit,
}: {
  initialPlans: GuildPlanRow[] | null;
  initialKeys: ApiKeyInfo[] | null;
  usage: UsageCounts | null;
  initialAudit: AdminAuditRow[] | null;
}) {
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
        setPlanMessage(await readError(response));
        return;
      }
      const body = (await response.json()) as { plan: GuildPlanRow; effectivePlan: string };
      setPlans((current) => {
        const next = (current ?? []).filter((row) => row.guildId !== body.plan.guildId);
        return [body.plan, ...next];
      });
      setPlanMessage(
        `Guild ${body.plan.guildId} → ${body.plan.plan}` +
          (body.plan.endsAt ? ` until ${fmtDate(body.plan.endsAt)}` : "") +
          (body.effectivePlan !== body.plan.plan ? ` (effective: ${body.effectivePlan})` : ""),
      );
      setGuildId("");
      setEndsAt("");
      void refreshAudit();
    } catch {
      setPlanMessage("Request failed — check your connection and try again.");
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
        setKeyMessage(await readError(response));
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
      setKeyMessage("Request failed — check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeKey(id: string, name: string) {
    if (!window.confirm(`Revoke API key "${name}"? This is immediate and cannot be undone.`)) return;
    setBusy(true);
    setKeyMessage(null);
    try {
      const response = await fetch("/api/admin/api-keys", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!response.ok) {
        setKeyMessage(await readError(response));
        return;
      }
      setKeys((current) =>
        (current ?? []).map((row) =>
          row.id === id ? { ...row, revokedAt: new Date().toISOString() } : row,
        ),
      );
      setKeyMessage(`Key "${name}" revoked.`);
      void refreshAudit();
    } catch {
      setKeyMessage("Request failed — check your connection and try again.");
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
        ["Users", usage.users],
        ["Identities", usage.identities],
        ["Passes", usage.passes],
        ["Verifications", usage.verifications],
        ["Discord grants", usage.discordGrants],
        ["Guild plans", usage.guildPlans],
        ["Stripe orders", usage.stripeOrders],
      ]
    : [];

  return (
    <>
      <div className="dash-head dash-head-compact">
        <div>
          <span className="eyebrow">Owner only</span>
          <h1>Admin</h1>
          <p className="dash-sub">
            Guild plans, API keys and usage — checked server-side, 404 to everyone else.
          </p>
        </div>
      </div>

      <section className="card dash-card" aria-labelledby="admin-usage">
        <div className="dash-card-head">
          <h2 id="admin-usage">Usage</h2>
        </div>
        {usage === null ? (
          <p>Database not configured — counts are unavailable.</p>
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
        <p className="dash-row-note">Counts only — no row contents, no personal data on this screen.</p>
      </section>

      <section className="card dash-card" aria-labelledby="admin-plans">
        <div className="dash-card-head">
          <h2 id="admin-plans">Guild plans</h2>
        </div>
        <form onSubmit={submitPlan}>
          <div className="admin-form-row">
            <div>
              <label htmlFor="admin-guild-id">Guild ID</label>
              <input
                id="admin-guild-id"
                type="text"
                value={guildId}
                onChange={(event) => setGuildId(event.target.value)}
                placeholder="Discord server (guild) ID"
                autoComplete="off"
                required
              />
            </div>
            <div>
              <label htmlFor="admin-plan">Plan</label>
              <select id="admin-plan" value={plan} onChange={(event) => setPlan(event.target.value)}>
                {PLAN_IDS.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="admin-ends-at">Ends at (optional — required for campaign)</label>
              <input
                id="admin-ends-at"
                type="datetime-local"
                value={endsAt}
                onChange={(event) => setEndsAt(event.target.value)}
              />
            </div>
            <div className="btn-row">
              <button className="btn btn-primary" type="submit" disabled={busy || !guildId.trim()}>
                Set plan
              </button>
            </div>
          </div>
        </form>
        {planMessage ? <p role="status">{planMessage}</p> : null}
        {plans === null ? (
          <p>Database not configured — plans are unavailable.</p>
        ) : plans.length === 0 ? (
          <p>No guild plans stored yet. Every guild without a row is on the Free plan.</p>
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
                    <dt>Ends at</dt>
                    <dd>{fmtDate(row.endsAt)}</dd>
                  </div>
                  <div>
                    <dt>Updated</dt>
                    <dd>{fmtDate(row.updatedAt)}</dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card dash-card" aria-labelledby="admin-keys">
        <div className="dash-card-head">
          <h2 id="admin-keys">API keys</h2>
        </div>
        <form onSubmit={submitKey}>
          <label htmlFor="admin-key-name">Label for the new key</label>
          <div className="explorer-lookup-row admin-key-row">
            <input
              id="admin-key-name"
              type="text"
              value={keyName}
              onChange={(event) => setKeyName(event.target.value)}
              placeholder="e.g. Prize Cabin — platform"
              autoComplete="off"
              required
            />
            <button className="btn btn-primary" type="submit" disabled={busy || !keyName.trim()}>
              Issue key
            </button>
          </div>
        </form>
        {keyMessage ? <p role="status">{keyMessage}</p> : null}
        {newKey ? (
          <div className="admin-newkey" role="status">
            <p>
              <strong>New key for “{newKeyName}” — shown once, copy it now:</strong>
            </p>
            <p>
              <code>{newKey}</code>
            </p>
            <div className="btn-row">
              <button className="btn btn-outline btn-sm" type="button" onClick={copyNewKey}>
                {keyCopied ? "Copied" : "Copy key"}
              </button>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                onClick={() => setNewKey(null)}
              >
                Hide
              </button>
            </div>
          </div>
        ) : null}
        {keys === null ? (
          <p>Database not configured — keys are unavailable.</p>
        ) : keys.length === 0 ? (
          <p>No API keys issued yet.</p>
        ) : (
          <div className="admin-rows">
            {keys.map((row) => (
              <div className="admin-row" key={row.id}>
                <div className="admin-row-top">
                  <strong>{row.name}</strong>
                  <span className="admin-row-actions">
                    {row.revokedAt ? (
                      <span className="state-pill">Revoked</span>
                    ) : (
                      <span className="badge">Active</span>
                    )}
                    {!row.revokedAt ? (
                      <button
                        className="btn btn-outline btn-sm"
                        type="button"
                        disabled={busy}
                        onClick={() => revokeKey(row.id, row.name)}
                      >
                        Revoke
                      </button>
                    ) : null}
                  </span>
                </div>
                <dl className="pass-facts">
                  <div>
                    <dt>Prefix</dt>
                    <dd>
                      <code>{row.prefix}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Created</dt>
                    <dd>{fmtDate(row.createdAt)}</dd>
                  </div>
                  <div>
                    <dt>Uses</dt>
                    <dd>{row.useCount.toLocaleString("en-US")}</dd>
                  </div>
                  <div>
                    <dt>Last used</dt>
                    <dd>{fmtDate(row.lastUsedAt)}</dd>
                  </div>
                  {row.revokedAt ? (
                    <div>
                      <dt>Revoked</dt>
                      <dd>{fmtDate(row.revokedAt)}</dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card dash-card" aria-labelledby="admin-audit">
        <div className="dash-card-head">
          <h2 id="admin-audit">Audit log</h2>
          <span className="small">Latest 50</span>
        </div>
        {audit === null ? (
          <p>Database not configured — audit entries are unavailable.</p>
        ) : audit.length === 0 ? (
          <p>No admin actions recorded yet. Issuing or revoking a key and setting a guild plan each write one entry here.</p>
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
                    <dt>Target</dt>
                    <dd>
                      <code>{row.target}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Change</dt>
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
        <p className="dash-row-note">Append-only: entries are never edited or deleted by the code. The request IP is stored only as a truncated hash.</p>
      </section>

      <p className="notice admin-note">
        Setup: access is an allowlist of one identity id, set as the{" "}
        <code>SPIRALID_ADMIN_IDENTITY_ID</code> environment variable. It takes the
        owner&apos;s identity id from the session — while signed in as Dev,{" "}
        <code>GET /api/auth/session</code> returns it as <code>identityId</code>.
        When the variable is unset, nobody can open this panel. Sessions without an
        identity (wallet-only) never pass. Guild plans here do exactly what{" "}
        <code>bun scripts/set-guild-plan.ts &lt;guildId&gt; &lt;plan&gt; [endsAt]</code>{" "}
        does. API keys use the same issuance and HMAC-SHA256 storage as before —
        the full key is shown once, at creation, and never again.
      </p>
    </>
  );
}
