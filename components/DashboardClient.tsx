"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import HumanCheck from "./HumanCheck";
import NotificationsBell, { type NotificationItem } from "./NotificationsBell";
import { apiPost } from "./dashboard/api";
import ApiKeysPanel from "./dashboard/ApiKeysPanel";
import { attentionCopy } from "./dashboard/attention";
import CredentialForm from "./dashboard/CredentialForm";
import { AttentionPanel, SealChecklist, SealHero, SummaryTiles, activeApiKeys } from "./dashboard/Overview";
import PassSection from "./dashboard/PassSection";
import ScoreSection from "./dashboard/ScoreSection";
import SecuritySection from "./dashboard/SecuritySection";
import type { BusyAction, DashTools, NetworkSignal, PassInfo, SectionId } from "./dashboard/types";
import { Panel, SectionIcon, Spinner, fill } from "./dashboard/ui";
import { useAccountData, type Loadable } from "./dashboard/useAccountData";
import ZkPanel from "./dashboard/ZkPanel";
import { formatDateShortForLocale } from "@/lib/date";
import { attentionItems, sealRequirements } from "@/lib/dashboard-status";
import { localizePath, type Dictionary, type Locale } from "@/lib/i18n";
import { DOCS_URL } from "@/lib/subdomains";
import type { SessionVerificationState } from "@/lib/verification";

const SITE = "https://www.spiralid.com";
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const NOTICE_MS = 6000;

/**
 * Mobile-only top bar (≤960px): brand, seal/score + masked wallet and
 * Sign Out. The public site header is hidden on /dashboard at this width
 * and the sidebar is replaced by the bottom tab bar — app chrome, not a
 * squeezed sidebar. Desktop never sees this (display:none above 960px).
 */
function DashMobileTop({ children, homeAria, homeHref }: { children?: ReactNode; homeAria: string; homeHref: string }) {
  return (
    <div className="dash-mobile-top">
      <Link className="dash-mobile-brand" href={homeHref} aria-label={homeAria}>
        <Image src="/favicon.png" alt="" width={30} height={30} priority />
        <strong>Spiral ID</strong>
      </Link>
      <div className="dash-mobile-top-actions">{children}</div>
    </div>
  );
}

export default function DashboardClient({ dict, locale }: { dict: Dictionary; locale: Locale }) {
  const d = dict.dashboard;
  const router = useRouter();
  // undefined until the session answered; null for a session without a
  // wallet. Already masked by /api/auth/session.
  const [wallet, setWallet] = useState<string | null | undefined>(undefined);
  const [hasIdentity, setHasIdentity] = useState(false);
  const [sessionCreatedAt, setSessionCreatedAt] = useState<number | null>(null);
  // Fresh verification state from the DB (see /api/auth/session) —
  // the dashboard branches on THIS, never on wallet presence. The
  // session JWT carries no verification snapshot (P1).
  const [verification, setVerification] = useState<SessionVerificationState | null>(null);
  const [sessionMethods, setSessionMethods] = useState<string[]>([]);
  const [pass, setPass] = useState<PassInfo | null>(null);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>("overview");
  const [checkOpen, setCheckOpen] = useState(false);
  const [qrFor, setQrFor] = useState<{ url: string; data: string } | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const account = useAccountData(sessionLoaded);

  const SECTIONS: { id: SectionId; label: string; short: string; hint: string; lead: string }[] = [
    { id: "overview", ...d.sections.overview, lead: "" },
    { id: "spiral-pass", ...d.sections.spiralPass, lead: d.leads.pass },
    { id: "score", ...d.sections.score, lead: d.leads.score },
    { id: "developers", ...d.sections.developers, lead: d.leads.developers },
    { id: "security", ...d.sections.security, lead: d.leads.security },
  ];

  // Short dates in the visitor's locale (en-US output is identical to
  // the old formatDateShort for English).
  const formatDate = (value: string | number | null | undefined): string | null => {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return formatDateShortForLocale(date, locale);
  };
  const path = (to: string) => localizePath(to, locale);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const response = await fetch("/api/auth/session", {
        signal: AbortSignal.timeout(20_000),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) throw new Error("session");
      const session = json.data?.session;
      setWallet(session?.maskedWallet || null);
      setHasIdentity(Boolean(session?.identityId));
      setSessionCreatedAt(session?.createdAt ?? null);
      setVerification(session?.verification ?? null);
      setSessionMethods(session?.methods ?? []);
      setPass(json.data?.pass ?? null);
      setSessionLoaded(true);
    } catch {
      setLoadError(true);
      setWallet((current) => (current === undefined ? null : current));
    }
  }, []);

  useEffect(() => {
    // Initial session fetch on mount; setState happens after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNowMs(Date.now());
    load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const [isAppHost] = useState(
    () => typeof window !== "undefined" && window.location.hostname === "app.spiralid.com",
  );
  // Verification lives on www (/verify is out of the app subdomain's
  // scope), so "Get Verified" from the app carries ?return=app and the
  // flow sends the user back to app.spiralid.com afterwards.
  const verifyHref = isAppHost ? `${SITE}${path("/verify")}?return=app` : path("/verify");
  const links = {
    account: path("/auth/account"),
    linkWallet: `${verifyHref}${isAppHost ? "&" : "?"}mode=link-wallet`,
  };

  // One panel at a time: the hash picks the section, so anchors stay
  // shareable and the dashboard is never one long scroll.
  useEffect(() => {
    const fromHash = () => {
      const raw = window.location.hash.replace("#", "");
      const id = (raw === "pass" ? "spiral-pass" : raw) as SectionId;
      if (SECTIONS.some((section) => section.id === id)) setActiveSection(id);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    window.addEventListener("popstate", fromHash);
    return () => {
      window.removeEventListener("hashchange", fromHash);
      window.removeEventListener("popstate", fromHash);
    };
    // SECTIONS labels come from the dict prop (stable per render);
    // the ids they carry never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectSection = useCallback((id: SectionId) => {
    setActiveSection(id);
    setError("");
    window.history.pushState(null, "", `#${id}`);
    window.scrollTo({ top: 0 });
    // Move focus to the panel so keyboard/screen-reader users land on the
    // section they picked instead of staying on the nav link.
    requestAnimationFrame(() => {
      document.getElementById(id)?.focus({ preventScroll: true });
    });
  }, []);

  const goToSection = (section: string) => {
    if (SECTIONS.some((entry) => entry.id === section)) selectSection(section as SectionId);
  };

  const openHumanCheck = () => {
    if (activeSection !== "overview") selectSection("overview");
    setCheckOpen(true);
    // After selectSection's own focus move, and once the panel exists.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const panel = document.getElementById("human-check");
        panel?.scrollIntoView({ block: "center" });
        panel?.focus({ preventScroll: true });
      }),
    );
  };

  const passPath = pass
    ? pass.handle
      ? `/@${pass.handle}`
      : pass.shortCode
        ? `/p/${pass.shortCode}`
        : `/pass/${pass.id}`
    : null;
  const shareUrl = passPath ? `${SITE}${passPath}` : null;

  // QR only makes sense once the pass is public.
  useEffect(() => {
    let cancelled = false;
    if (!shareUrl || !pass?.isPublic) return;
    import("qrcode")
      .then((QRCode) =>
        QRCode.toDataURL(shareUrl, {
          width: 224,
          margin: 1,
          color: { dark: "#000000", light: "#bef264" },
        }),
      )
      .then((data) => {
        if (!cancelled) setQrFor({ url: shareUrl, data });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [shareUrl, pass?.isPublic]);

  const qr = qrFor && qrFor.url === shareUrl && pass?.isPublic ? qrFor.data : null;

  const run: DashTools["run"] = async (action, work, fallbackError) => {
    setBusy(action);
    setError("");
    setNotice("");
    try {
      setNotice(await work());
    } catch (err) {
      setError((err instanceof Error && err.message) || fallbackError);
    } finally {
      setBusy(null);
    }
  };

  const tools: DashTools = {
    dict,
    locale,
    busy,
    copied,
    run,
    formatDate,
    path,
    showError: setError,
    copyText: async (text, key, done, failed) => {
      setError("");
      try {
        await navigator.clipboard.writeText(text);
        setCopied(key);
        setNotice(done);
        if (copyTimer.current) clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopied(null), 2000);
      } catch {
        if (failed) setError(failed);
        else setNotice(text);
      }
    },
  };

  const recheckScore = () =>
    run(
      "recheck",
      async () => {
        const result = await apiPost<{
          score: number;
          isVerified: boolean;
          txCount: number | null;
          breakdown: NetworkSignal[];
          activeNetworks: number;
          breadthPoints: number;
          balancePoints: number;
          checkedNetworks: number;
          totalNetworks: number;
          scoreComplete: boolean;
          scoreUpdatedAt: string;
          needsRevalidation: boolean;
          explorerLinks?: Record<string, string>;
        }>("/api/pass/recheck", {});
        setPass((current) =>
          current
            ? { ...current, ...result, explorerLinks: result.explorerLinks ?? current.explorerLinks }
            : current,
        );
        // The seal may have changed with the score — refresh the
        // verification state from the server.
        void load();
        // Local Math.round on purpose: scoreToPct lives in lib/score.ts,
        // and importing that module from a client component pulls viem
        // into the browser bundle (~144 KB dead code — proven by the
        // 2026-12-20 build). Documented mirror; server components use
        // scoreToPct directly.
        return fill(d.scoreUpdated, { n: Math.round(result.score * 100) });
      },
      d.recheckFailed,
    );

  async function signOut() {
    setBusy("logout");
    await apiPost("/api/auth/logout", {}).catch(() => null);
    router.push(path("/"));
  }

  const sessionExpiresMs = sessionCreatedAt ? sessionCreatedAt + SESSION_MS : null;
  // Ways to get back into the account; each passkey is one device.
  const signInMethods = useMemo((): Loadable<number> => {
    const { linked, passkeys } = account;
    if (linked.status === "error" || passkeys.status === "error") return { status: "error" };
    if (linked.status === "loading" || passkeys.status === "loading") return { status: "loading" };
    const others = hasIdentity ? linked.data.filter((m) => m.provider !== "passkey").length : 1;
    return { status: "ready", data: others + passkeys.data.length };
  }, [account, hasIdentity]);

  const homeHref = path("/");

  if (wallet === undefined) {
    return (
      <>
        <DashMobileTop homeAria={dict.header.homeAria} homeHref={homeHref}>
          <span className="skeleton dash-mobile-skeleton" aria-hidden="true" />
        </DashMobileTop>
        <div className="dash-shell" aria-busy="true">
          <h1 className="sr-only">{dict.common.dashboard}</h1>
          <p className="sr-only" role="status">{d.loading}</p>
          <div className="skeleton dash-skeleton-side" />
          <div className="dash-stack">
            <div className="skeleton dash-skeleton-head" />
            <div className="skeleton dash-skeleton-hero" />
            <div className="dash-duo">
              <div className="skeleton dash-skeleton-card" />
              <div className="skeleton dash-skeleton-card" />
            </div>
          </div>
        </div>
      </>
    );
  }

  if (loadError && !sessionLoaded) {
    return (
      <>
        <DashMobileTop homeAria={dict.header.homeAria} homeHref={homeHref} />
        <div className="card dash-empty">
          <Image src="/logo.png" alt="" width={56} height={83} priority />
          <h1>{d.loadErrorTitle}</h1>
          <p role="alert">{d.loadErrorText}</p>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={reloading}
              onClick={async () => {
                setReloading(true);
                try {
                  await load();
                } finally {
                  setReloading(false);
                }
              }}
            >
              <Spinner on={reloading} />
              {reloading ? d.loading : d.tryAgain}
            </button>
            {/* The sidebar and top bar actions need a loaded session, so
                this is the only way out of the account from here. */}
            <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={signOut}>
              <Spinner on={busy === "logout"} />
              {dict.common.signOut}
            </button>
          </div>
        </div>
      </>
    );
  }

  // P1: the home-like empty state for sessions without a wallet is
  // deleted. An identity session without a wallet is signed in — it
  // branches on its verification state below (choose a verification
  // path), never on wallet presence. That empty state is what the
  // /verify <-> dashboard loop showed, and it must never come back.

  // The honest seal: fresh verification state, never the wallet score
  // alone. Falls back to the legacy wallet seal only when the state
  // failed to load (verification null).
  const verifiedHuman = verification?.verifiedHuman ?? pass?.isVerified ?? false;
  const missingLabels = (verification?.missing ?? []).map((m) =>
    m === "wallet"
      ? d.missing.wallet
      : m === "score"
        ? d.missing.score
        : m === "human-check"
          ? d.missing.humanCheck
          : m === "wallet-age"
            ? d.missing.walletAge
            : m,
  );
  const missingText = missingLabels.join(d.joinAnd) || d.missing.humanCheck;
  // Same documented mirror of scoreToPct as in recheckScore.
  const scorePct = pass ? Math.round(pass.score * 100) : 0;
  const pointsMissing = Math.max(0, 50 - scorePct);
  const state = verification?.state;

  const status = account.account.status === "ready" ? account.account.data : null;
  const attention = attentionItems({
    verification,
    account: status,
    linkedMethods: signInMethods.status === "ready" ? signInMethods.data : null,
    pass,
    sessionExpiresAt: sessionExpiresMs,
    nowMs,
  });
  const attentionPartial =
    account.account.status === "error" ||
    signInMethods.status === "error" ||
    Boolean(status?.unavailable.some((part) => part === "verifications" || part === "recovery"));
  const requirements = verification
    ? sealRequirements(verification, pass?.isVerified ?? false, status?.humanCheck ?? null, nowMs)
    : null;

  // Bell items come from the real, current account state only: where
  // the account stands, then the same list the overview shows.
  const notifications: NotificationItem[] = [];
  if (!pass) {
    // No pass yet: the next action depends on the verification state,
    // not on wallet presence.
    if (state === "human-check-passed") {
      notifications.push({
        id: "basic-verified",
        title: dict.common.basicVerified,
        body: d.notifications.basicVerifiedBody,
        section: "overview",
      });
    } else if (state === "wallet-linked") {
      notifications.push({
        id: "no-pass",
        title: d.notifications.createPassTitle,
        body: d.notifications.createPassBody,
        href: verifyHref,
      });
    } else {
      notifications.push({
        id: "verify-choice",
        title: d.notifications.verifyChoiceTitle,
        body: d.notifications.verifyChoiceBody,
        section: "overview",
      });
    }
  } else if (verifiedHuman) {
    notifications.push({
      id: `seal-active-${scorePct}`,
      title: d.notifications.sealActiveTitle,
      body: fill(d.notifications.sealActiveBody, { n: scorePct }),
      section: "overview",
    });
  } else if (pass.isVerified) {
    notifications.push({
      id: `seal-missing-${verification?.missing.join("-") ?? "check"}`,
      title: d.notifications.humanCheckNeededTitle,
      body: fill(d.notifications.humanCheckNeededBody, { n: scorePct, missing: missingText }),
      section: "overview",
    });
  } else {
    notifications.push({
      id: `seal-missing-${pointsMissing}`,
      title: fill(
        pointsMissing === 1 ? d.notifications.pointsToSealOne : d.notifications.pointsToSealOther,
        { n: pointsMissing },
      ),
      body: fill(d.notifications.pointsToSealBody, { n: scorePct }),
      section: "score",
    });
  }
  for (const item of attention) {
    notifications.push({
      ...attentionCopy(item, d, formatDate),
      ...(item.tone === "info" ? { tone: "muted" as const } : {}),
    });
  }
  if (pass?.isPublic && pass.handle) {
    notifications.push({
      id: "pass-live",
      title: d.notifications.passLiveTitle,
      body: fill(d.notifications.passLiveBody, { handle: pass.handle }),
      section: "spiral-pass",
      tone: "muted",
    });
  }
  const activeKeys = activeApiKeys(account.apiKeys).length;
  if (activeKeys > 0) {
    notifications.push({
      id: `api-keys-active-${activeKeys}`,
      title: fill(
        activeKeys === 1 ? d.notifications.apiKeysActiveOne : d.notifications.apiKeysActiveOther,
        { n: activeKeys },
      ),
      body: d.notifications.apiKeysActiveBody,
      section: "developers",
      tone: "muted",
    });
  }

  const section = SECTIONS.find((entry) => entry.id === activeSection) ?? SECTIONS[0];
  const overviewTitle = pass
    ? verifiedHuman
      ? d.welcomeBack
      : d.almostThere
    : state === "human-check-passed"
      ? d.basicVerifiedHeading
      : state === "wallet-linked"
        ? d.almostThere
        : d.chooseHow;
  const overviewLead = pass
    ? verifiedHuman
      ? d.subSealActive
      : d.subPassExists
    : state === "human-check-passed"
      ? d.subBasicVerified
      : state === "wallet-linked"
        ? d.subWalletLinked
        : d.subSignedIn;
  const stateLabel = pass
    ? verifiedHuman ? `✓ ${d.sealStates.verifiedHuman}` : d.sealStates.notVerified
    : state === "account"
      ? d.sealStates.accountVerified
      : state === "human-check-passed"
        ? d.sealStates.basicVerified
        : state === "wallet-linked"
          ? d.sealStates.walletLinked
          : state === "community-verified"
            ? d.sealStates.communityVerified
            : state
              ? d.sealStates.verifiedHuman
              : null;

  // Verification evidence hangs on an identity: a wallet-only session
  // has none to attach a check to.
  const canCheck = hasIdentity;
  const checkState = requirements?.find((r) => r.id === "human-check")?.state;
  const checkLabel = checkState === "todo" ? d.humanCheck.take : d.humanCheck.renew;
  const checkFirst =
    canCheck &&
    !verifiedHuman &&
    pass?.isVerified === true &&
    (checkState === "todo" || checkState === "expired");

  const humanCheckPanel = checkOpen ? (
    <Panel
      id="human-check"
      title={d.humanCheck.title}
      aside={
        <button type="button" className="btn btn-ghost btn-sm dash-mini" onClick={() => setCheckOpen(false)}>
          {d.close}
        </button>
      }
    >
      <p className="dash-row-note">{d.humanCheck.intro}</p>
      <HumanCheck
        dict={dict}
        variant="panel"
        onPassed={() => {
          // The result shows in the seal card, so close the panel there.
          setCheckOpen(false);
          setError("");
          setNotice(d.humanCheck.passed);
          window.scrollTo({ top: 0 });
          document.getElementById("overview")?.focus({ preventScroll: true });
          void load();
          account.reload("account");
        }}
      />
    </Panel>
  ) : null;

  const attentionPanel =
    attention.length > 0 || attentionPartial ? (
      <AttentionPanel
        tools={tools}
        items={attention}
        partial={attentionPartial}
        canCheck={canCheck}
        links={links}
        onRetry={() => account.reload("account", "linked", "passkeys")}
        onTakeCheck={openHumanCheck}
        onRecheck={recheckScore}
        onSection={selectSection}
      />
    ) : null;

  const statusPanels = (
    <>
      <div className={attentionPanel && requirements ? "dash-duo" : "dash-stack"}>
        {attentionPanel}
        {verification && requirements ? (
          <SealChecklist
            tools={tools}
            requirements={requirements}
            verification={verification}
            humanCheck={status?.humanCheck ?? null}
            scorePct={pass ? scorePct : null}
            canCheck={canCheck}
            links={links}
            wide={!attentionPanel}
            onTakeCheck={openHumanCheck}
            onSection={selectSection}
          />
        ) : null}
      </div>
      <SummaryTiles
        tools={tools}
        pass={pass}
        account={account}
        signInMethods={signInMethods}
        onSection={selectSection}
      />
    </>
  );

  const securitySection = (
    <SecuritySection
      tools={tools}
      pass={pass}
      account={account}
      hasIdentity={hasIdentity}
      wallet={wallet}
      sessionMethods={sessionMethods}
      sessionSince={formatDate(sessionCreatedAt)}
      sessionExpires={formatDate(sessionExpiresMs)}
    />
  );

  const checkOrVerify = canCheck ? (
    <button type="button" className="btn btn-primary btn-sm" onClick={openHumanCheck}>
      {d.noPass.takeHumanCheck}
    </button>
  ) : (
    <Link className="btn btn-primary btn-sm" href={verifyHref}>{dict.common.getVerified}</Link>
  );
  const linkWallet = (
    <Link className="btn btn-outline btn-sm" href={links.linkWallet}>{d.noPass.linkWallet}</Link>
  );
  const humanCheckExpires = formatDate(verification?.humanCheckExpiresAt);

  const apiExample = pass ? `curl ${SITE}/api/verify/${pass.handle ? `@${pass.handle}` : pass.id}` : "";
  const badgeSnippet = pass
    ? `<a href="${shareUrl}"><img src="${SITE}${pass.shortCode ? `/p/${pass.shortCode}` : `/pass/${pass.id}`}/badge" alt="Verified Human — Spiral Pass" height="28"></a>`
    : "";

  return (
    <>
      <DashMobileTop homeAria={dict.header.homeAria} homeHref={homeHref}>
        <NotificationsBell items={notifications} onNavigate={goToSection} labels={d.bell} />
        {pass ? (
          <span
            className={`dash-mobile-score${verifiedHuman ? " verified" : ""}`}
            role="img"
            aria-label={verifiedHuman ? fill(d.mobileScoreVerified, { n: scorePct }) : fill(d.mobileScoreUnverified, { n: scorePct })}
          >
            {verifiedHuman ? "✓ " : ""}{scorePct}<span className="dash-mobile-score-max">/100</span>
          </span>
        ) : null}
        {wallet ? (
          <span className="wallet-chip dash-mobile-wallet" title={wallet}>{wallet}</span>
        ) : null}
        <button
          type="button"
          className="btn btn-ghost btn-sm dash-mobile-signout"
          disabled={busy !== null}
          onClick={signOut}
        >
          <Spinner on={busy === "logout"} />
          {dict.common.signOut}
        </button>
      </DashMobileTop>
      <div className="dash-shell">
      <aside className="dash-side">
        <div className="dash-side-brand">
          <Image src="/favicon.png" alt="" width={30} height={30} />
          <div>
            <strong>Spiral ID</strong>
            <span>{dict.common.dashboard}</span>
          </div>
        </div>
        <nav className="dash-side-nav" aria-label={d.navAria}>
          {SECTIONS.map((entry) => (
            <a
              key={entry.id}
              href={`#${entry.id}`}
              className={activeSection === entry.id ? "active" : undefined}
              aria-current={activeSection === entry.id ? "true" : undefined}
              onClick={(e) => { e.preventDefault(); selectSection(entry.id); }}
            >
              <SectionIcon id={entry.id} />
              <span className="dash-side-nav-text">
                <span>{entry.label}</span>
                <small>{entry.hint}</small>
              </span>
            </a>
          ))}
        </nav>
        <div className="dash-side-foot">
          {stateLabel ? (
            <div className="dash-side-status">
              <span className={`state-pill${verifiedHuman ? " verified" : ""}`}>{stateLabel}</span>
              {pass ? <span className="mono">{scorePct} / 100</span> : null}
            </div>
          ) : null}
          {wallet ? (
            <span className="wallet-chip" title={wallet}>{wallet}</span>
          ) : null}
          <div className="dash-side-links">
            <Link href={links.account}>{d.accountLink}</Link>
            <button type="button" disabled={busy !== null} onClick={signOut}>
              <Spinner on={busy === "logout"} />
              {dict.common.signOut}
            </button>
          </div>
        </div>
      </aside>

      <div className="dash-main">
        <div className="dash-title-row">
          <div>
            <h1 id="dash-title">{activeSection === "overview" ? overviewTitle : section.label}</h1>
            <p className="dash-sub">{activeSection === "overview" ? overviewLead : section.lead}</p>
          </div>
          <span className="dash-head-bell">
            <NotificationsBell items={notifications} onNavigate={goToSection} labels={d.bell} />
          </span>
        </div>

        <div className="dash-messages">
          <div role="status">
            {notice ? <p className="dash-message">{notice}</p> : null}
          </div>
          {error ? (
            <p className="dash-message error" role="alert">
              {error}{" "}
              <button type="button" className="dash-inline-retry" onClick={() => setError("")}>{d.close}</button>
            </p>
          ) : null}
          {/* A background refresh can fail after the session already
              loaded (e.g. the reload at the end of a recheck): the
              full-page load error never renders then, so the failure
              was silent. Show it here, with a retry that re-runs load. */}
          {loadError ? (
            <p className="dash-message error" role="alert">
              {d.loadErrorText}{" "}
              <button
                type="button"
                className="dash-inline-retry"
                onClick={() => {
                  void load();
                }}
              >
                {d.tryAgain}
              </button>
            </p>
          ) : null}
        </div>

      {!pass ? (
        <>
        <section id="overview" hidden={activeSection !== "overview"} tabIndex={-1} className="dash-section dash-stack dash-panel" aria-labelledby="dash-title">
          <div className="card dash-hero dash-hero-start">
            <Image className="dash-hero-spiral" src="/logo.png" alt="" aria-hidden="true" width={420} height={420} />
            <Image className="dash-hero-seal" src="/logo.png" alt="" width={64} height={95} />
            <div className="dash-hero-main">
              {state === "human-check-passed" ? (
                <>
                  <h2>{dict.common.basicVerified}</h2>
                  <p>
                    {d.noPass.basicIntroA}
                    {humanCheckExpires
                      ? fill(d.noPass.basicIntroValidUntil, { date: humanCheckExpires })
                      : ""}
                    {d.noPass.basicIntroB}
                  </p>
                  <div className="dash-hero-actions">
                    <Link className="btn btn-primary btn-sm" href={links.linkWallet}>
                      {d.noPass.linkWalletOptional}
                    </Link>
                  </div>
                  <p className="dash-row-note">{d.noPass.linkWalletNote}</p>
                </>
              ) : state === "wallet-linked" ? (
                <>
                  <h2>{d.noPass.walletLinkedTitle}</h2>
                  <p>{d.noPass.walletLinkedText}</p>
                  <div className="dash-hero-actions">
                    <Link className="btn btn-primary btn-sm" href={verifyHref}>
                      {dict.common.getVerified}
                    </Link>
                  </div>
                </>
              ) : (
                <>
                  <h2>{d.noPass.signedInTitle}</h2>
                  <p>{d.noPass.signedInText}</p>
                  <div className="dash-hero-actions">
                    {checkOrVerify}
                    {linkWallet}
                    <Link className="btn btn-outline btn-sm" href={path("/discord")}>
                      {dict.verify.discordTitle}
                    </Link>
                  </div>
                  <p className="dash-row-note">{d.noPass.humanCheckNote}</p>
                </>
              )}
            </div>
          </div>
          {humanCheckPanel}
          {statusPanels}
          {state === "human-check-passed" ? <CredentialForm tools={tools} kind="basic-credential" /> : null}
        </section>

        {/* No pass yet: the other four panels still exist, so every menu
            item opens something. Before this fix only #overview was
            rendered without a pass, so Pass / Score / Devs / Security
            changed the nav highlight and nothing else — the menus
            looked dead. */}
        <section id="spiral-pass" hidden={activeSection !== "spiral-pass"} tabIndex={-1} className="dash-section dash-stack dash-panel" aria-labelledby="dash-title">
          <Panel title={d.noPass.noPassYet}>
            <p>{d.noPass.passPanelText}</p>
            <div className="dash-row-actions">{linkWallet}{checkOrVerify}</div>
          </Panel>
        </section>

        <section id="score" hidden={activeSection !== "score"} tabIndex={-1} className="dash-section dash-stack dash-panel" aria-labelledby="dash-title">
          <Panel title={d.noPass.noScoreYet}>
            <p>{d.noPass.scorePanelText}</p>
            <dl className="pass-facts dash-facts">
              <div>
                <dt>{d.noPass.sealThreshold}</dt>
                <dd>{d.noPass.sealThresholdValue}</dd>
              </div>
              <div>
                <dt>{d.noPass.stillNeeded}</dt>
                <dd>{d.noPass.stillNeededWallet}</dd>
              </div>
            </dl>
            <div className="dash-row-actions">{linkWallet}{checkOrVerify}</div>
          </Panel>
        </section>

        <section id="developers" hidden={activeSection !== "developers"} tabIndex={-1} className="dash-section dash-stack dash-panel" aria-labelledby="dash-title">
          <Panel
            title={d.devTitle}
            aside={<Link className="dash-card-link" href={DOCS_URL}>{d.docsLink}</Link>}
          >
            <p>{d.noPass.devPanelText}</p>
            <div className="dash-row-actions">
              <Link className="btn btn-primary btn-sm" href={verifyHref}>
                {d.noPass.verifyToCreate}
              </Link>
              <Link className="btn btn-ghost btn-sm" href={path("/trust")}>
                {dict.support.howTitle}
              </Link>
            </div>
          </Panel>
        </section>

        <section id="security" hidden={activeSection !== "security"} tabIndex={-1} className="dash-section dash-stack dash-panel" aria-labelledby="dash-title">
          {securitySection}
        </section>
        </>
      ) : (
        <>
          {/* 1 · Overview */}
          <section id="overview" hidden={activeSection !== "overview"} tabIndex={-1} className="dash-section dash-stack dash-panel" aria-labelledby="dash-title">
            <SealHero
              tools={tools}
              pass={pass}
              verification={verification}
              verifiedHuman={verifiedHuman}
              scorePct={scorePct}
              wallet={wallet}
              missingText={missingText}
              passHref={path(passPath ?? "/pass")}
              checkFirst={checkFirst}
              checkLabel={checkLabel}
              onTakeCheck={openHumanCheck}
              onRecheck={recheckScore}
            />
            {humanCheckPanel}
            {statusPanels}
          </section>

          {/* 2 · Spiral Pass */}
          <section id="spiral-pass" hidden={activeSection !== "spiral-pass"} tabIndex={-1} className="dash-section dash-stack dash-panel" aria-labelledby="dash-title">
            <PassSection
              tools={tools}
              pass={pass}
              onPassChange={(change) => setPass((current) => (current ? { ...current, ...change } : current))}
              verifiedHuman={verifiedHuman}
              scorePct={scorePct}
              wallet={wallet}
              shareUrl={shareUrl ?? ""}
              passHref={path(passPath ?? "/pass")}
              qr={qr}
              badgeSnippet={badgeSnippet}
            />
          </section>

          {/* 3 · Score breakdown */}
          <section id="score" hidden={activeSection !== "score"} tabIndex={-1} className="dash-section dash-stack dash-panel" aria-labelledby="dash-title">
            <ScoreSection
              tools={tools}
              pass={pass}
              scorePct={scorePct}
              verifiedHuman={verifiedHuman}
              missingLabels={missingLabels}
              onRecheck={recheckScore}
            />
          </section>

          {/* 4 · Developers */}
          <section id="developers" hidden={activeSection !== "developers"} tabIndex={-1} className="dash-section dash-stack dash-panel" aria-labelledby="dash-title">
            <Panel
              title={d.devPanel.checkTitle}
              aside={<Link className="dash-card-link" href={DOCS_URL}>{d.docsLink}</Link>}
            >
              <p className="dash-row-note">
                {d.devPanel.introA}
                {pass.isPublic ? d.devPanel.introPublic : d.devPanel.introPrivate}
              </p>
              <div className="dash-code-window">
                <div className="dash-code-bar"><span className="method">GET</span><span className="mono">/api/verify — {d.devPanel.checkThisPass}</span></div>
                <pre className="dash-code" tabIndex={0}>{apiExample}</pre>
              </div>
              <div className="dash-row-actions">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => tools.copyText(apiExample, "api", d.devPanel.apiExampleCopied)}
                >
                  {copied === "api" ? d.copied : d.devPanel.copyExample}
                </button>
                <Link className="btn btn-ghost btn-sm" href={path("/trust")}>
                  {dict.support.howTitle}
                </Link>
              </div>
              <p className="dash-row-note">{d.devPanel.apiNote}</p>
            </Panel>
            <ApiKeysPanel tools={tools} account={account} />
            <CredentialForm tools={tools} kind="credential" />
            <ZkPanel tools={tools} score={pass.score} verifiedHuman={verifiedHuman} />
          </section>

          {/* 5 · Security & activity */}
          <section id="security" hidden={activeSection !== "security"} tabIndex={-1} className="dash-section dash-stack dash-panel" aria-labelledby="dash-title">
            {securitySection}
          </section>
        </>
      )}
      </div>
      </div>
      {/* Mobile bottom tab bar (≤960px): the five panels, app-style.
          Desktop keeps the sidebar; this nav is display:none there. */}
      <nav className="dash-tabbar" aria-label={d.navAria}>
        <div className="dash-tabbar-inner">
          {SECTIONS.map((entry) => (
            <a
              key={entry.id}
              href={`#${entry.id}`}
              className={activeSection === entry.id ? "active" : undefined}
              aria-current={activeSection === entry.id ? "true" : undefined}
              aria-label={entry.label}
              onClick={(e) => { e.preventDefault(); selectSection(entry.id); }}
            >
              <SectionIcon id={entry.id} />
              <span>{entry.short}</span>
            </a>
          ))}
        </div>
      </nav>
    </>
  );
}
