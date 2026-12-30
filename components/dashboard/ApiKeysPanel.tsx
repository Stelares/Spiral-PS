import { useState } from "react";
import { apiPost } from "./api";
import type { ApiKeyInfo, DashTools } from "./types";
import { LoadFailed, LoadingRows, Panel, SecretBox, Spinner, fill } from "./ui";
import type { AccountData } from "./useAccountData";

export default function ApiKeysPanel({ tools, account }: { tools: DashTools; account: AccountData }) {
  const d = tools.dict.dashboard;
  const p = d.devPanel;
  const { busy, formatDate } = tools;
  const [name, setName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const keys = account.apiKeys;

  const create = () => {
    const trimmed = name.trim();
    if (!trimmed || busy !== null) return;
    void tools.run(
      "api-key",
      async () => {
        const created = await apiPost<{ key: string; apiKey: ApiKeyInfo }>("/api/api-keys", { name: trimmed });
        setNewKey(created.key);
        setName("");
        if (keys.status === "ready") account.updateApiKeys((current) => [created.apiKey, ...current]);
        else account.reload("apiKeys");
        return d.apiKeyCreated;
      },
      d.apiKeyCreateFailed,
    );
  };

  const revoke = (id: string) =>
    tools.run(
      "api-key",
      async () => {
        await apiPost("/api/api-keys/revoke", { id });
        account.updateApiKeys((current) =>
          current.map((key) => (key.id === id ? { ...key, revokedAt: new Date().toISOString() } : key)),
        );
        return d.apiKeyRevoked;
      },
      d.apiKeyRevokeFailed,
    );

  return (
    <Panel title={p.apiKeysTitle} className="dash-keys">
      <p className="dash-row-note">{p.apiKeysText}</p>
      {newKey ? (
        <SecretBox
          tools={tools}
          title={p.newKeyTitle}
          note={p.newKeyNote}
          value={newKey}
          copyKey="newkey"
          copyLabel={p.copyKey}
          copiedNotice={p.apiKeyCopied}
          doneLabel={p.savedIt}
          onDone={() => setNewKey(null)}
        />
      ) : null}
      <label htmlFor="api-key-name">{p.keyNameLabel}</label>
      <div className="dash-handle-controls dash-key-create">
        <input
          id="api-key-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={p.keyNamePlaceholder}
          maxLength={60}
          onKeyDown={(e) => {
            if (e.key === "Enter") create();
          }}
        />
        <button
          type="button"
          className="btn btn-primary btn-sm dash-save"
          disabled={busy !== null || !name.trim()}
          onClick={create}
        >
          <Spinner on={busy === "api-key"} />
          {p.createKey}
        </button>
      </div>
      {keys.status === "loading" ? (
        <LoadingRows label={p.loadingKeys} />
      ) : keys.status === "error" ? (
        <LoadFailed tools={tools} onRetry={() => account.reload("apiKeys")} />
      ) : keys.data.length === 0 ? (
        <p className="dash-row-note">{p.noKeys}</p>
      ) : (
        <ul className="dash-key-list">
          {keys.data.map((key) => (
            <li key={key.id} className={key.revokedAt ? "revoked" : undefined}>
              <div className="dash-key-main">
                <strong>{key.name}</strong>
                <code>{key.prefix}…</code>
                <span className="dash-row-note">
                  {[
                    fill(p.keyCreated, { date: formatDate(key.createdAt) ?? "—" }),
                    fill(key.useCount === 1 ? p.keyUsesOne : p.keyUsesOther, { n: key.useCount }),
                    key.lastUsedAt
                      ? fill(p.keyLastUsed, { date: formatDate(key.lastUsedAt) ?? "—" })
                      : p.keyNeverUsed,
                    ...(key.revokedAt ? [p.keyRevoked] : []),
                  ].join(" · ")}
                </span>
              </div>
              {!key.revokedAt ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy !== null}
                  aria-label={`${p.revoke}: ${key.name}`}
                  onClick={() => revoke(key.id)}
                >
                  {p.revoke}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
