import Image from "next/image";
import Link from "next/link";
import ScoreRing from "../ScoreRing";
import type {
  AccountStatus,
  AttentionItem,
  HumanCheckFacts,
  Requirement,
  RequirementState,
} from "@/lib/dashboard-status";
import type { SessionVerificationState } from "@/lib/verification";
import { attentionCopy } from "./attention";
import type { ApiKeyInfo, DashTools, PassInfo, SectionId } from "./types";
import { LoadFailed, Panel, Pill, SectionIcon, Spinner, fill, type PillTone } from "./ui";
import type { AccountData, Loadable } from "./useAccountData";

export interface OverviewLinks {
  account: string;
  linkWallet: string;
}

export function SealHero({
  tools,
  pass,
  verification,
  verifiedHuman,
  scorePct,
  wallet,
  missingText,
  passHref,
  checkFirst,
  checkLabel,
  onTakeCheck,
  onRecheck,
}: {
  tools: DashTools;
  pass: PassInfo;
  verification: SessionVerificationState | null;
  verifiedHuman: boolean;
  scorePct: number;
  wallet: string | null;
  missingText: string;
  passHref: string;
  /** The human check is the only thing between this account and the seal. */
  checkFirst: boolean;
  checkLabel: string;
  onTakeCheck: () => void;
  onRecheck: () => void;
}) {
  const d = tools.dict.dashboard;
  const { busy, formatDate } = tools;
  const pointsMissing = Math.max(0, 50 - scorePct);
  const grandfatheredUntil = formatDate(verification?.grandfatheredUntil);
  return (
    <div className="card dash-hero">
      <Image className="dash-hero-spiral" src="/logo.png" alt="" aria-hidden="true" width={420} height={420} />
      <div className="dash-hero-score">
        <ScoreRing score={pass.score} size={124} ariaLabel={fill(d.scoreAria, { n: scorePct })} />
        <span className={`state-pill${verifiedHuman ? " verified" : ""}`}>
          {verifiedHuman ? `✓ ${d.sealStates.verifiedHuman}` : d.sealStates.notVerified}
        </span>
      </div>
      <div className="dash-hero-main">
        <h2>
          {verifiedHuman ? d.overview.sealActiveTitle : fill(d.overview.scoreTitle, { n: scorePct })}
        </h2>
        <p>
          {verifiedHuman
            ? d.overview.sealActiveText
            : pass.isVerified
              ? fill(d.overview.score50Text, { missing: missingText })
              : fill(
                  pointsMissing === 1 ? d.overview.needPointsOne : d.overview.needPointsOther,
                  { n: pointsMissing },
                )}
        </p>
        {verification?.grandfathered ? (
          <p className="dash-row-note">
            {grandfatheredUntil
              ? fill(d.overview.grandfatheredNoteWithDate, { date: grandfatheredUntil })
              : d.overview.grandfatheredNote}
          </p>
        ) : null}
        <div className="dash-hero-actions">
          {checkFirst ? (
            <button type="button" className="btn btn-primary btn-sm" onClick={onTakeCheck}>
              {checkLabel}
            </button>
          ) : null}
          <button
            type="button"
            className={`btn btn-sm ${checkFirst ? "btn-outline" : "btn-primary"}`}
            disabled={busy !== null}
            onClick={onRecheck}
          >
            <Spinner on={busy === "recheck"} />
            {d.overview.recheckScore}
          </button>
          <Link className="btn btn-outline btn-sm" href={passHref}>
            {pass.isPublic ? d.overview.viewPublicPass : d.overview.previewPrivate}
          </Link>
        </div>
      </div>
      <dl className="dash-hero-facts">
        <div>
          <dt>{d.overview.walletLabel}</dt>
          <dd><code>{wallet ?? "—"}</code></dd>
        </div>
        <div>
          <dt>{d.overview.activeNetworks}</dt>
          <dd>
            {pass.activeNetworks ?? "—"}{" "}
            {pass.activeNetworks === 1 ? d.overview.mainnetOne : d.overview.mainnetOther}
          </dd>
        </div>
        <div>
          <dt>{d.overview.txCounted}</dt>
          <dd>{pass.txCount === null ? "—" : pass.txCount.toLocaleString(tools.locale)}</dd>
        </div>
        <div>
          <dt>{d.overview.lastChecked}</dt>
          <dd>{formatDate(pass.scoreUpdatedAt) ?? "—"}</dd>
        </div>
      </dl>
    </div>
  );
}

export function AttentionPanel({
  tools,
  items,
  partial,
  canCheck,
  links,
  onRetry,
  onTakeCheck,
  onRecheck,
  onSection,
}: {
  tools: DashTools;
  items: AttentionItem[];
  /** Some account checks failed, so this list may be incomplete. */
  partial: boolean;
  canCheck: boolean;
  links: OverviewLinks;
  onRetry: () => void;
  onTakeCheck: () => void;
  onRecheck: () => void;
  onSection: (id: SectionId) => void;
}) {
  const d = tools.dict.dashboard;
  const button = (label: string, onClick: () => void, disabled = false) => (
    <button type="button" className="btn btn-outline btn-sm dash-mini" disabled={disabled} onClick={onClick}>
      {label}
    </button>
  );
  const link = (label: string, href: string) => (
    <Link className="btn btn-outline btn-sm dash-mini" href={href}>{label}</Link>
  );
  const action = (item: AttentionItem) => {
    switch (item.kind) {
      case "human-check-expired":
      case "human-check-expiring":
        return button(d.humanCheck.renew, onTakeCheck);
      case "seal-grandfathered":
        return canCheck ? button(d.humanCheck.take, onTakeCheck) : link(d.accountLink, links.account);
      case "score-stale":
      case "score-partial":
        return button(d.attention.recheck, onRecheck, tools.busy !== null);
      case "recovery-none":
      case "recovery-low":
        return link(d.attention.generate, links.account);
      case "single-method":
        return link(d.attention.addMethod, links.account);
      case "pass-private":
      case "pass-no-handle":
        return button(d.attention.openPass, () => onSection("spiral-pass"));
      case "session-expiring":
        return null;
    }
  };
  return (
    <Panel title={d.attention.title}>
      <ul className="dash-list">
        {items.map((item) => {
          const copy = attentionCopy(item, d, tools.formatDate);
          return (
            <li key={copy.id}>
              <span className={`dash-mark ${item.tone}`} aria-hidden="true">
                {item.tone === "warn" ? "!" : "i"}
              </span>
              <div className="dash-list-main">
                <strong>
                  <span className="sr-only">
                    {item.tone === "warn" ? d.attention.important : d.attention.suggestion}:{" "}
                  </span>
                  {copy.title}
                </strong>
                <p>{copy.body}</p>
              </div>
              {action(item)}
            </li>
          );
        })}
      </ul>
      {partial ? <LoadFailed tools={tools} text={d.attention.partial} onRetry={onRetry} /> : null}
    </Panel>
  );
}

const STATE_TONE: Record<RequirementState, PillTone> = {
  done: "ok",
  expiring: "warn",
  expired: "warn",
  todo: "muted",
  unknown: "muted",
};

export function SealChecklist({
  tools,
  requirements,
  verification,
  humanCheck,
  scorePct,
  canCheck,
  links,
  wide,
  onTakeCheck,
  onSection,
}: {
  tools: DashTools;
  requirements: Requirement[];
  verification: SessionVerificationState;
  humanCheck: HumanCheckFacts | null;
  /** null when there is no pass, so no score. */
  scorePct: number | null;
  canCheck: boolean;
  links: OverviewLinks;
  wide: boolean;
  onTakeCheck: () => void;
  onSection: (id: SectionId) => void;
}) {
  const d = tools.dict.dashboard;
  const c = d.checklist;
  const done = requirements.filter((r) => r.state === "done" || r.state === "expiring").length;

  const row = ({ id, state }: Requirement) => {
    const met = state === "done" || state === "expiring";
    switch (id) {
      case "wallet":
        return {
          label: c.wallet,
          text: met ? null : verification.walletLinked ? c.walletRevoked : c.walletTodo,
          action: met || verification.walletLinked ? null : (
            <Link className="btn btn-outline btn-sm dash-mini" href={links.linkWallet}>{d.noPass.linkWallet}</Link>
          ),
        };
      case "score":
        return {
          label: c.score,
          text:
            scorePct === null
              ? c.scoreNoWallet
              : met
                ? fill(c.scoreDone, { n: scorePct })
                : fill(c.scoreTodo, { n: scorePct, m: Math.max(0, 50 - scorePct) }),
          action: met || scorePct === null ? null : (
            <button type="button" className="btn btn-outline btn-sm dash-mini" onClick={() => onSection("score")}>
              {c.scoreAction}
            </button>
          ),
        };
      case "human-check": {
        const until = tools.formatDate(verification.humanCheckExpiresAt);
        const endedOn = tools.formatDate(humanCheck?.expiresAt);
        return {
          label: c.check,
          text: met
            ? until ? fill(c.checkDone, { date: until }) : null
            : !canCheck
              ? c.checkNoIdentity
              : state === "expired" && endedOn
                ? fill(c.checkExpired, { date: endedOn })
                : c.checkTodo,
          // Expired and expiring checks already have their button in the attention list.
          action: state !== "todo" ? null : canCheck ? (
            <button type="button" className="btn btn-outline btn-sm dash-mini" onClick={onTakeCheck}>
              {d.humanCheck.take}
            </button>
          ) : (
            <Link className="btn btn-outline btn-sm dash-mini" href={links.account}>{d.accountLink}</Link>
          ),
        };
      }
      case "wallet-age":
        return {
          label: c.age,
          text:
            state === "unknown"
              ? c.ageUnknown
              : verification.walletAgeDays === null
                ? c.ageNoWallet
                : fill(c.ageDays, { n: Math.floor(verification.walletAgeDays) }),
          action: null,
        };
    }
  };

  return (
    <Panel
      title={c.title}
      aside={<span className="dash-count">{fill(c.progress, { n: done })}</span>}
    >
      <ul className={`dash-list dash-checklist${wide ? " wide" : ""}`}>
        {requirements.map((requirement) => {
          const { label, text, action } = row(requirement);
          const met = requirement.state === "done" || requirement.state === "expiring";
          return (
            <li key={requirement.id}>
              <span className={`dash-mark ${met ? "ok" : "empty"}`} aria-hidden="true">{met ? "✓" : ""}</span>
              <div className="dash-list-main">
                <strong>
                  {label}
                  <Pill tone={STATE_TONE[requirement.state]}>{c.states[requirement.state]}</Pill>
                </strong>
                {text ? <p>{text}</p> : null}
              </div>
              {action}
            </li>
          );
        })}
      </ul>
      {verification.communityVerified ? <p className="dash-row-note">{c.community}</p> : null}
    </Panel>
  );
}

function Tile({
  icon,
  label,
  status,
  value,
  note,
  tools,
  onClick,
  href,
}: {
  icon: SectionId;
  label: string;
  status: Loadable<unknown>["status"];
  value: string;
  note: string;
  tools: DashTools;
  onClick?: () => void;
  href?: string;
}) {
  const d = tools.dict.dashboard;
  const body = (
    <>
      <span className="dash-tile-label"><SectionIcon id={icon} />{label}</span>
      {status === "loading" ? (
        <>
          <span className="sr-only">{d.loading}</span>
          <span className="skeleton dash-tile-skeleton" aria-hidden="true" />
        </>
      ) : status === "error" ? (
        <><strong className="muted">{d.unavailable}</strong><small>{d.couldNotLoad}</small></>
      ) : (
        <><strong>{value}</strong><small>{note}</small></>
      )}
    </>
  );
  return href ? (
    <Link className="dash-tile" href={href}>{body}</Link>
  ) : (
    <button type="button" className="dash-tile" onClick={onClick}>{body}</button>
  );
}

export function activeApiKeys(keys: Loadable<ApiKeyInfo[]>): ApiKeyInfo[] {
  return keys.status === "ready" ? keys.data.filter((key) => !key.revokedAt) : [];
}

/** Discord is one part of the account read: it can fail on its own. */
export function discordStatus(account: Loadable<AccountStatus>): Loadable<AccountStatus["discord"]> {
  if (account.status !== "ready") return account;
  return account.data.unavailable.includes("discord")
    ? { status: "error" }
    : { status: "ready", data: account.data.discord };
}

export function SummaryTiles({
  tools,
  pass,
  account,
  signInMethods,
  onSection,
}: {
  tools: DashTools;
  pass: PassInfo | null;
  account: AccountData;
  signInMethods: Loadable<number>;
  onSection: (id: SectionId) => void;
}) {
  const d = tools.dict.dashboard;
  const s = d.summary;
  const methods = signInMethods.status === "ready" ? signInMethods.data : 0;
  const recovery = account.account.status === "ready" ? account.account.data.recovery : null;
  const discord = discordStatus(account.account);
  const link = discord.status === "ready" ? discord.data : null;
  const keys = activeApiKeys(account.apiKeys);
  const uses = keys.reduce((sum, key) => sum + key.useCount, 0);
  return (
    <div>
      <h2 className="dash-group-title">{s.title}</h2>
      <div className="dash-tiles">
        <Tile
          tools={tools}
          icon="spiral-pass"
          label={d.passTitle}
          status="ready"
          value={!pass ? s.passNone : pass.isPublic ? d.passPanel.publicBadge : d.passPanel.privateBadge}
          note={
            !pass
              ? s.passNoneNote
              : pass.handle
                ? `@${pass.handle}`
                : pass.isPublic ? s.passPublicNote : s.passPrivateNote
          }
          onClick={() => onSection("spiral-pass")}
        />
        <Tile
          tools={tools}
          icon="security"
          label={s.signIn}
          status={signInMethods.status}
          value={fill(methods === 1 ? s.methodsOne : s.methodsOther, { n: methods })}
          note={recovery ? fill(s.recoveryLeft, { n: recovery.remaining }) : d.sections.security.hint}
          onClick={() => onSection("security")}
        />
        <Tile
          tools={tools}
          icon="overview"
          label="Discord"
          status={discord.status}
          value={link ? d.discordCard.connected : d.discordCard.notConnected}
          note={
            link
              ? fill(link.activeRoles === 1 ? d.discordCard.rolesOne : d.discordCard.rolesOther, { n: link.activeRoles })
              : d.discordCard.emptyNote
          }
          {...(link ? { onClick: () => onSection("security") } : { href: tools.path("/discord") })}
        />
        <Tile
          tools={tools}
          icon="developers"
          label={s.keys}
          status={account.apiKeys.status}
          value={
            keys.length === 0
              ? s.keysNone
              : fill(keys.length === 1 ? s.keysActiveOne : s.keysActiveOther, { n: keys.length })
          }
          note={keys.length === 0 ? s.keysNoneNote : fill(s.keysUses, { n: uses })}
          onClick={() => onSection("developers")}
        />
      </div>
    </div>
  );
}
