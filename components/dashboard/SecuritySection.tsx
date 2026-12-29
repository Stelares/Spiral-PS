import Link from "next/link";
import { PasskeyRegisterButton } from "../PasskeyButtons";
import type { AccountStatusPart, VerificationEvent } from "@/lib/dashboard-status";
import { discordStatus } from "./Overview";
import type { DashTools, PassInfo } from "./types";
import { LoadFailed, LoadingRows, Panel, Pill, Spinner, fill, type PillTone } from "./ui";
import type { AccountData } from "./useAccountData";

// Long identifiers stay discreet in the UI: start…end, copy for the full value.
function maskPassId(id: string): string {
  return id.length > 20 ? `${id.slice(0, 13)}…${id.slice(-6)}` : id;
}

const EVENT_TONE: Record<VerificationEvent["status"], PillTone> = {
  passed: "ok",
  expired: "muted",
  revoked: "warn",
};

export default function SecuritySection({
  tools,
  pass,
  account,
  hasIdentity,
  wallet,
  sessionMethods,
  sessionSince,
  sessionExpires,
  onSignOut,
}: {
  tools: DashTools;
  pass: PassInfo | null;
  account: AccountData;
  hasIdentity: boolean;
  wallet: string | null;
  sessionMethods: string[];
  sessionSince: string | null;
  sessionExpires: string | null;
  onSignOut: () => void;
}) {
  const d = tools.dict.dashboard;
  const s = d.securityPanel;
  const { busy, copied, formatDate } = tools;
  const accountHref = tools.path("/auth/account");
  const retryAccount = () => account.reload("account");

  const methodLabel = (method: string) =>
    method === "wallet"
      ? d.methodWallet
      : method === "google"
        ? d.methodGoogle
        : method === "passkey"
          ? d.methodPasskey
          : method === "recovery"
            ? d.methodRecovery
            : method;

  const status = account.account.status === "ready" ? account.account.data : null;
  const failed = (part: AccountStatusPart) =>
    account.account.status === "error" || Boolean(status?.unavailable.includes(part));
  const recovery = status?.recovery ?? null;
  const discord = discordStatus(account.account);
  const link = discord.status === "ready" ? discord.data : null;

  // A wallet-only session has no identity, so nothing is "linked" to it.
  const methods =
    account.linked.status !== "ready"
      ? []
      : hasIdentity
        ? account.linked.data.filter((method) => method.provider !== "passkey")
        : [{ provider: "wallet", display: wallet, createdAt: "" }];

  const eventDetail = (event: VerificationEvent) => {
    const end =
      event.status === "revoked"
        ? { template: s.historyRevokedOn, date: formatDate(event.revokedAt) }
        : event.status === "expired"
          ? { template: s.historyExpiredOn, date: formatDate(event.expiresAt) }
          : { template: s.historyValidUntil, date: formatDate(event.expiresAt) };
    return [
      formatDate(event.passedAt),
      end.date ? fill(end.template, { date: end.date }) : null,
    ].filter(Boolean).join(" · ");
  };
  const eventLabels: Record<string, string> = s.historyMethods;

  return (
    <>
      <div className="dash-duo">
        <Panel
          title={s.methodsTitle}
          aside={<Link className="dash-card-link" href={accountHref}>{s.manage}</Link>}
        >
          {account.linked.status === "loading" ? (
            <LoadingRows label={d.loading} />
          ) : account.linked.status === "error" ? (
            <LoadFailed tools={tools} onRetry={() => account.reload("linked")} />
          ) : (
            <ul className="dash-list">
              {methods.map((method) => (
                <li key={`${method.provider}-${method.createdAt}`}>
                  <div className="dash-list-main">
                    <strong>{methodLabel(method.provider)}</strong>
                    <p>
                      {method.display ? <code>{method.display}</code> : null}
                      {method.display && method.createdAt ? " · " : ""}
                      {method.createdAt
                        ? fill(s.linkedOn, { date: formatDate(method.createdAt) ?? "—" })
                        : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {!hasIdentity ? <p className="dash-row-note">{s.walletOnly}</p> : null}
        </Panel>

        <Panel title={s.passkeysTitle}>
          {account.passkeys.status === "loading" ? (
            <LoadingRows label={d.loading} />
          ) : account.passkeys.status === "error" ? (
            <LoadFailed tools={tools} onRetry={() => account.reload("passkeys")} />
          ) : account.passkeys.data.length === 0 ? (
            <p className="dash-row-note">{s.passkeysEmpty}</p>
          ) : (
            <ul className="dash-list">
              {account.passkeys.data.map((passkey) => (
                <li key={passkey.id}>
                  <div className="dash-list-main">
                    <strong><code>{passkey.id}</code></strong>
                    <p>
                      {fill(s.passkeyAdded, { date: formatDate(passkey.createdAt) ?? "—" })}
                      {" · "}
                      {passkey.lastUsedAt
                        ? fill(s.passkeyUsed, { date: formatDate(passkey.lastUsedAt) ?? "—" })
                        : s.passkeyNeverUsed}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <PasskeyRegisterButton
            dict={tools.dict}
            className="btn btn-outline btn-sm dash-panel-action"
            onRegistered={() => account.reload("passkeys", "linked")}
          />
        </Panel>

        {hasIdentity ? (
          <Panel
            title={s.recoveryTitle}
            aside={
              recovery ? (
                <Pill tone={recovery.remaining === 0 ? "warn" : "ok"}>
                  {recovery.remaining === 0
                    ? s.recoveryNone
                    : fill(recovery.remaining === 1 ? s.recoveryLeftOne : s.recoveryLeft, { n: recovery.remaining })}
                </Pill>
              ) : null
            }
          >
            {account.account.status === "loading" ? (
              <LoadingRows label={d.loading} rows={1} />
            ) : failed("recovery") || !recovery ? (
              <LoadFailed tools={tools} onRetry={retryAccount} />
            ) : (
              <>
                <p className="dash-row-note">
                  {recovery.remaining === 0
                    ? s.recoveryNoneText
                    : fill(s.recoveryGenerated, { date: formatDate(recovery.generatedAt) ?? "—" })}
                </p>
                <Link className="btn btn-outline btn-sm dash-panel-action" href={accountHref}>
                  {recovery.remaining === 0 ? s.recoveryGenerate : s.recoveryManage}
                </Link>
              </>
            )}
          </Panel>
        ) : null}

        <Panel
          title="Discord"
          aside={
            discord.status === "ready" ? (
              <Pill tone={link ? "ok" : "muted"}>
                {link ? d.discordCard.connected : d.discordCard.notConnected}
              </Pill>
            ) : null
          }
        >
          {discord.status === "loading" ? (
            <LoadingRows label={d.loading} rows={1} />
          ) : discord.status === "error" ? (
            <LoadFailed tools={tools} onRetry={retryAccount} />
          ) : (
            <>
              <p className="dash-row-note">
                {link
                  ? [
                      fill(d.discordCard.since, { date: formatDate(link.linkedAt) ?? "—" }),
                      fill(
                        link.activeRoles === 1 ? d.discordCard.rolesOne : d.discordCard.rolesOther,
                        { n: link.activeRoles },
                      ),
                    ].join(" · ")
                  : d.discordCard.text}
              </p>
              <Link className="btn btn-outline btn-sm dash-panel-action" href={tools.path("/discord")}>
                {d.discordCard.how}
              </Link>
            </>
          )}
        </Panel>
      </div>

      {hasIdentity ? (
        <Panel title={s.historyTitle}>
          {account.account.status === "loading" ? (
            <LoadingRows label={d.loading} rows={3} />
          ) : failed("verifications") || !status ? (
            <LoadFailed tools={tools} onRetry={retryAccount} />
          ) : status.history.length === 0 ? (
            <p className="dash-row-note">{s.historyEmpty}</p>
          ) : (
            <ul className="dash-list">
              {status.history.map((event) => (
                <li key={`${event.method}-${event.passedAt}`}>
                  <div className="dash-list-main">
                    <strong>{eventLabels[event.method] ?? event.method}</strong>
                    <p>{eventDetail(event)}</p>
                  </div>
                  <Pill tone={EVENT_TONE[event.status]}>{s.historyStates[event.status]}</Pill>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}

      <Panel
        title={s.sessionTitle}
        aside={<Link className="dash-card-link" href={tools.path("/trust")}>{d.trustLink}</Link>}
      >
        <dl className="pass-facts dash-facts">
          <div>
            <dt>{d.signInMethod}</dt>
            <dd>
              {sessionMethods.length > 0
                ? sessionMethods.map(methodLabel).join(", ")
                : hasIdentity ? d.methodGoogle : d.methodWallet}
            </dd>
          </div>
          <div>
            <dt>{d.sessionStarted}</dt>
            <dd>{sessionSince ?? "—"}</dd>
          </div>
          <div>
            <dt>{d.sessionExpires}</dt>
            <dd>{sessionExpires ?? "—"}</dd>
          </div>
          {pass ? (
            <>
              <div>
                <dt>{s.passCreated}</dt>
                <dd>{formatDate(pass.createdAt) ?? "—"}</dd>
              </div>
              <div>
                <dt>{s.passId}</dt>
                <dd className="dash-pass-id">
                  <code>{maskPassId(pass.id)}</code>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm dash-copy-id"
                    aria-label={s.copyPassIdAria}
                    onClick={() => tools.copyText(pass.id, "pass-id", d.passIdCopied, d.passIdCopyFailed)}
                  >
                    {copied === "pass-id" ? d.copied : d.copy}
                  </button>
                </dd>
              </div>
            </>
          ) : null}
        </dl>
        <p className="dash-row-note">{s.sessionNote} {s.privacyNote}</p>
        <button
          type="button"
          className="btn btn-outline btn-sm dash-panel-action"
          disabled={busy !== null}
          onClick={onSignOut}
        >
          <Spinner on={busy === "logout"} />
          {tools.dict.common.signOut}
        </button>
      </Panel>
    </>
  );
}
