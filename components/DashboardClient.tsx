"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ScoreRing from "./ScoreRing";
import NotificationsBell, { type NotificationItem } from "./NotificationsBell";
import { DOCS_URL } from "@/lib/subdomains";
import { formatDateShortForLocale } from "@/lib/date";
import {
  improvementItems,
  networkHeadroom,
  networkWhy,
  type ImproveItem,
} from "@/lib/score-explain";
import type { Dictionary, Locale } from "@/lib/i18n";
import type { SessionVerificationState } from "@/lib/verification";
import {
  ZK_SECRET_STORAGE_KEY,
  ZkProveError,
  computeCommitment,
  preloadZkArtifacts,
  proveHuman,
  randomZkSecret,
  scoreBandIndex,
} from "@/lib/zk-prove";
import { composeScopedAudience, isPlainAudience } from "@/lib/zk-audience";

interface NetworkSignal {
  id: string;
  label: string;
  testnet: boolean;
  txCount: number | null;
  hasBalance: boolean | null;
  points: number;
  maxPoints: number;
  /** Why the read failed, when txCount is null (from lib/score.ts). */
  error?: "timeout" | "unreachable" | null;
}

interface PassInfo {
  id: string;
  handle: string | null;
  shortCode?: string | null;
  path?: string;
  isPublic: boolean;
  score: number;
  isVerified: boolean;
  txCount: number | null;
  breakdown?: NetworkSignal[];
  activeNetworks?: number;
  breadthPoints?: number;
  balancePoints?: number;
  checkedNetworks?: number;
  totalNetworks?: number;
  scoreComplete?: boolean;
  /** True when the last score read is older than 90 days (lib/pass.ts). */
  needsRevalidation?: boolean;
  explorerLinks?: Record<string, string>;
  createdAt: string | null;
  updatedAt: string | null;
  scoreUpdatedAt: string | null;
}

interface PassUpdate {
  id: string;
  handle: string | null;
  shortCode: string | null;
  isPublic: boolean;
  path: string;
}

type BusyAction = "public" | "handle" | "remove" | "logout" | "recheck" | "api-key" | "credential" | "basic-credential" | "zk" | null;

interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  useCount: number;
  revokedAt: string | null;
}

const SITE = "https://www.spiralid.com";
const HANDLE_RE = /^[a-z0-9_]{3,24}$/;
const SESSION_DAYS = 30;

type SectionId = "overview" | "spiral-pass" | "score" | "developers" | "security";

// Fill "{name}" placeholders in a dictionary template. Templates keep
// word order per language; the values are numbers, dates or
// identifiers — never user-visible copy — so they stay out of the
// dictionary.
function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.split(`{${key}}`).join(String(value)),
    template,
  );
}

function SectionIcon({ id }: { id: SectionId }) {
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
    case "overview":
      return (<svg {...common}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>);
    case "spiral-pass":
      return (<svg {...common}><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M2.5 10h19" /><path d="M6 15h4" /></svg>);
    case "score":
      return (<svg {...common}><path d="M4 20V10" /><path d="M10 20V4" /><path d="M16 20v-7" /><path d="M22 20H2" /></svg>);
    case "developers":
      return (<svg {...common}><path d="m8 8-4 4 4 4" /><path d="m16 8 4 4-4 4" /><path d="m13.5 5-3 14" /></svg>);
    case "security":
      return (<svg {...common}><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" /><path d="m9 12 2 2 4-4" /></svg>);
  }
}

// Long identifiers stay discreet in the UI: start…end, copy for the full value.
function maskPassId(id: string): string {
  return id.length > 20 ? `${id.slice(0, 13)}…${id.slice(-6)}` : id;
}

/**
 * Mobile-only top bar (≤960px): brand, seal/score + masked wallet and
 * Sign Out. The public site header is hidden on /dashboard at this width
 * and the sidebar is replaced by the bottom tab bar — app chrome, not a
 * squeezed sidebar. Desktop never sees this (display:none above 960px).
 */
function DashMobileTop({ children, homeAria }: { children?: ReactNode; homeAria: string }) {
  return (
    <div className="dash-mobile-top">
      <Link className="dash-mobile-brand" href="/" aria-label={homeAria}>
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
  const [address, setAddress] = useState<string | null | undefined>(undefined);
  const [sessionCreatedAt, setSessionCreatedAt] = useState<number | null>(null);
  // Fresh verification state from the DB (see /api/auth/session) —
  // the dashboard branches on THIS, never on wallet presence. The
  // session JWT carries no verification snapshot (P1).
  const [verification, setVerification] = useState<SessionVerificationState | null>(null);
  const [sessionMethods, setSessionMethods] = useState<string[]>([]);
  const [pass, setPass] = useState<PassInfo | null>(null);
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState<BusyAction>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>("overview");
  const [apiKeys, setApiKeys] = useState<ApiKeyInfo[] | null>(null);
  const [keyName, setKeyName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [credentialAudience, setCredentialAudience] = useState("");
  const [credential, setCredential] = useState<string | null>(null);
  // Basic Verified credential (wallet-free identity): same
  // selective-disclosure pattern, basic level only — never the seal.
  const [basicCredentialAudience, setBasicCredentialAudience] = useState("");
  const [basicCredential, setBasicCredential] = useState<string | null>(null);
  const [zkAudience, setZkAudience] = useState("");
  // Per-app / per-action scoping (Area 2): when both are filled
  // the proof is scoped to `<appId>.<actionId>` instead of the
  // plain audience above — same secret, separate nullifier per
  // app+action, so the proof can't be replayed elsewhere.
  const [zkAppId, setZkAppId] = useState("");
  const [zkActionId, setZkActionId] = useState("");
  const [zkSecret, setZkSecret] = useState<string | null>(() => {
    // Lazy initializer (not an effect): the secret lives in this
    // browser's localStorage so the same device can prove again.
    try {
      return typeof window === "undefined"
        ? null
        : window.localStorage.getItem(ZK_SECRET_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [zkCommitment, setZkCommitment] = useState<string | null>(null);
  const [zkProofJson, setZkProofJson] = useState<string | null>(null);
  const [zkVerified, setZkVerified] = useState(false);
  // Live preview of the scoped audience (null when app/action are
  // empty or invalid — the plain audience is used instead).
  const zkScopedPreview: string | null = (() => {
    const appId = zkAppId.trim();
    const actionId = zkActionId.trim();
    if (appId === "" || actionId === "") return null;
    try {
      return composeScopedAudience(appId, actionId);
    } catch {
      return null;
    }
  })();
  const [qrFor, setQrFor] = useState<{ url: string; data: string } | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const SECTIONS: { id: SectionId; label: string; short: string; hint: string }[] = [
    { id: "overview", label: d.sections.overview.label, short: d.sections.overview.short, hint: d.sections.overview.hint },
    { id: "spiral-pass", label: d.sections.spiralPass.label, short: d.sections.spiralPass.short, hint: d.sections.spiralPass.hint },
    { id: "score", label: d.sections.score.label, short: d.sections.score.short, hint: d.sections.score.hint },
    { id: "developers", label: d.sections.developers.label, short: d.sections.developers.short, hint: d.sections.developers.hint },
    { id: "security", label: d.sections.security.label, short: d.sections.security.short, hint: d.sections.security.hint },
  ];

  // Short dates in the visitor's locale (en-US output is identical to
  // the old formatDateShort for English).
  const formatDate = (value: string | number | null | undefined): string | null => {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return formatDateShortForLocale(date, locale);
  };

  async function apiPost<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.success) {
      throw new Error(json?.error?.message || d.actionFailed);
    }
    return json.data as T;
  }

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const response = await fetch("/api/auth/session", {
        signal: AbortSignal.timeout(20_000),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) throw new Error("session");
      // P2-12: /api/auth/session returns only the masked wallet now;
      // the dashboard never needed the full address (it only ever
      // displayed a masked chip).
      setAddress(json.data?.session?.maskedWallet ?? null);
      setSessionCreatedAt(json.data?.session?.createdAt ?? null);
      setVerification(json.data?.session?.verification ?? null);
      setSessionMethods(json.data?.session?.methods ?? []);
      setPass(json.data?.pass ?? null);
      setHandle(json.data?.pass?.handle ?? "");
    } catch {
      setLoadError(true);
      setAddress((current) => (current === undefined ? null : current));
    }
  }, []);

  useEffect(() => {
    // Initial session fetch on mount; setState happens after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNowMs(Date.now());
    load();
  }, [load]);

  const [isAppHost] = useState(
    () => typeof window !== "undefined" && window.location.hostname === "app.spiralid.com",
  );
  // Verification lives on www (/verify is out of the app subdomain's
  // scope), so "Get Verified" from the app carries ?return=app and the
  // flow sends the user back to app.spiralid.com afterwards.
  const verifyHref = isAppHost ? `${SITE}/verify?return=app` : "/verify";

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
    return () => window.removeEventListener("hashchange", fromHash);
    // SECTIONS labels come from the dict prop (stable per render);
    // the ids they carry never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectSection = useCallback((id: SectionId) => {
    setActiveSection(id);
    window.history.pushState(null, "", `#${id}`);
    window.scrollTo({ top: 0 });
    // Move focus to the panel so keyboard/screen-reader users land on the
    // section they picked instead of staying on the nav link.
    requestAnimationFrame(() => {
      document.getElementById(id)?.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    fetch("/api/api-keys", { signal: AbortSignal.timeout(20_000) })
      .then((res) => res.json().catch(() => null))
      .then((json) => {
        if (!cancelled && json?.success) setApiKeys(json.data.keys ?? []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [address]);

  const passPath = pass ? (pass.handle ? `/@${pass.handle}` : pass.shortCode ? `/p/${pass.shortCode}` : `/pass/${pass.id}`) : null;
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

  async function copyText(text: string, key: string, done: string) {
    setError("");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setNotice(done);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 2000);
    } catch {
      setNotice(text);
    }
  }

  async function copyPassId(id: string) {
    setError("");
    try {
      await navigator.clipboard.writeText(id);
      setCopied("pass-id");
      setNotice(d.passIdCopied);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 2000);
    } catch {
      setError(d.passIdCopyFailed);
    }
  }

  async function update(
    action: Exclude<BusyAction, "logout" | "recheck" | "api-key" | null>,
    body: { public?: boolean; handle?: string | null },
    done: string,
  ) {
    setBusy(action);
    setError("");
    setNotice("");
    try {
      const updated = await apiPost<PassUpdate>("/api/pass", body);
      setPass((current) =>
        current
          ? {
              ...current,
              handle: updated.handle,
              shortCode: updated.shortCode,
              path: updated.path,
              isPublic: updated.isPublic,
            }
          : current,
      );
      setHandle(updated.handle ?? "");
      setNotice(done);
    } catch (err) {
      setError(err instanceof Error ? err.message : d.actionFailed);
    } finally {
      setBusy(null);
    }
  }

  async function recheckScore() {
    setBusy("recheck");
    setError("");
    setNotice("");
    try {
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
          ? {
              ...current,
              score: result.score,
              isVerified: result.isVerified,
              txCount: result.txCount,
              breakdown: result.breakdown,
              activeNetworks: result.activeNetworks,
              breadthPoints: result.breadthPoints,
              balancePoints: result.balancePoints,
              checkedNetworks: result.checkedNetworks,
              totalNetworks: result.totalNetworks,
              scoreComplete: result.scoreComplete,
              scoreUpdatedAt: result.scoreUpdatedAt,
              needsRevalidation: result.needsRevalidation,
              explorerLinks: result.explorerLinks ?? current.explorerLinks,
            }
          : current,
      );
      // Local Math.round on purpose: scoreToPct lives in lib/score.ts,
      // and importing that module from a client component pulls viem
      // into the browser bundle (~144 KB dead code — proven by the
      // 2026-12-20 build). Documented mirror; server components use
      // scoreToPct directly.
      setNotice(fill(d.scoreUpdated, { n: Math.round(result.score * 100) }));
      // The seal may have changed with the score — refresh the
      // verification state from the server.
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : d.recheckFailed);
    } finally {
      setBusy(null);
    }
  }

  async function createKey() {
    const name = keyName.trim();
    if (!name) return;
    setBusy("api-key");
    setError("");
    setNotice("");
    try {
      const created = await apiPost<{ key: string; apiKey: ApiKeyInfo }>("/api/api-keys", { name });
      setNewKey(created.key);
      setApiKeys((current) => [created.apiKey, ...(current ?? [])]);
      setKeyName("");
      setNotice(d.apiKeyCreated);
    } catch (err) {
      setError(err instanceof Error ? err.message : d.apiKeyCreateFailed);
    } finally {
      setBusy(null);
    }
  }

  async function revokeKey(id: string) {
    setBusy("api-key");
    setError("");
    setNotice("");
    try {
      await apiPost("/api/api-keys/revoke", { id });
      setApiKeys((current) =>
        (current ?? []).map((key) =>
          key.id === id ? { ...key, revokedAt: new Date().toISOString() } : key,
        ),
      );
      setNotice(d.apiKeyRevoked);
    } catch (err) {
      setError(err instanceof Error ? err.message : d.apiKeyRevokeFailed);
    } finally {
      setBusy(null);
    }
  }

  async function issueCredential() {
    setBusy("credential");
    setError("");
    setNotice("");
    try {
      const audience = credentialAudience.trim();
      const issued = await apiPost<{ credential: string; expiresAt: string }>(
        "/api/pass/credential",
        audience ? { audience } : {},
      );
      setCredential(issued.credential);
      setNotice(d.credentialIssued);
    } catch (err) {
      setError(err instanceof Error ? err.message : d.credentialFailed);
    } finally {
      setBusy(null);
    }
  }

  /** Basic Verified credential for a wallet-free identity: proves
   *  only "authenticated account + human check passed" to one
   *  audience, and dies when the human check expires. */
  async function issueBasicCredential() {
    setBusy("basic-credential");
    setError("");
    setNotice("");
    try {
      const audience = basicCredentialAudience.trim();
      const issued = await apiPost<{ credential: string; expiresAt: string }>(
        "/api/pass/basic-credential",
        audience ? { audience } : {},
      );
      setBasicCredential(issued.credential);
      setNotice(d.basicCredentialIssued);
    } catch (err) {
      setError(err instanceof Error ? err.message : d.basicCredentialFailed);
    } finally {
      setBusy(null);
    }
  }

  /** Step 1 — create a ZK commitment. The secret is generated here, in
   *  the browser, and never sent anywhere: only the commitment goes to
   *  the server for registration. */
  async function createZkCommitment() {
    if (!pass) return;
    if (!verifiedHuman) {
      setError(d.zkNeedsSeal);
      return;
    }
    const band = scoreBandIndex(Number(pass.score));
    setBusy("zk");
    setError("");
    setNotice("");
    try {
      const secret = randomZkSecret();
      const commitment = await computeCommitment(secret, band);
      const registered = await apiPost<{ commitment: string; expiresAt: string }>(
        "/api/zk/commitment",
        { commitment, band },
      );
      try {
        window.localStorage.setItem(ZK_SECRET_STORAGE_KEY, secret);
      } catch {
        // Private mode: keep it in memory for this session only.
      }
      setZkSecret(secret);
      setZkCommitment(registered.commitment);
      setZkProofJson(null);
      setZkVerified(false);
      // The user proves next: warm the 2.2 MB artifacts + snarkjs in
      // the background now, so the prove click is a cache hit.
      void preloadZkArtifacts();
      setNotice(d.zkCommitmentRegistered);
    } catch (err) {
      setError(err instanceof Error ? err.message : d.zkCommitmentFailed);
    } finally {
      setBusy(null);
    }
  }

  /** Step 2 — prove in the browser for one audience, then verify via
   *  the API. Verifying consumes the proof for that audience (the
   *  nullifier is recorded), so only verify a proof you mean to use.
   *  When app + action are both filled, the audience is the scoped
   *  `<appId>.<actionId>` form; otherwise the plain audience above.
   *  Either way the secret never leaves the browser — the proof is
   *  computed here and only the proof + public signals are sent. */
  async function proveZk() {
    if (!pass || !zkSecret || !zkCommitment) return;
    const appId = zkAppId.trim();
    const actionId = zkActionId.trim();
    let audience: string;
    if (appId !== "" || actionId !== "") {
      try {
        audience = composeScopedAudience(appId, actionId);
      } catch {
        setError(d.zkScopedInvalid);
        return;
      }
    } else {
      audience = zkAudience.trim();
      if (!isPlainAudience(audience)) {
        setError(d.zkAudienceInvalid);
        return;
      }
    }
    setBusy("zk");
    setError("");
    setNotice("");
    try {
      const { proof, publicSignals } = await proveHuman(zkSecret, scoreBandIndex(Number(pass.score)), 1, audience);
      setZkProofJson(JSON.stringify({ proof, publicSignals }, null, 2));
      const result = await apiPost<{ verifiedHuman: boolean }>(
        "/api/zk/verify",
        { proof, publicSignals, audience },
      );
      setZkVerified(result.verifiedHuman);
      setNotice(d.zkProofVerified);
    } catch (err) {
      // proveHuman throws a coded ZkProveError: show the localized
      // message for the failure mode the user can act on (missing
      // files, timeout) instead of the prover's raw error. Anything
      // else — including a proof the circuit rejected — falls back
      // to the generic message.
      if (err instanceof ZkProveError && err.code === "artifact-load") {
        setError(d.zkProofArtifactFailed);
      } else if (err instanceof ZkProveError && err.code === "proof-timeout") {
        setError(d.zkProofTimeout);
      } else {
        setError(d.zkProofFailed);
      }
    } finally {
      setBusy(null);
    }
  }

  async function signOut() {
    setBusy("logout");
    await apiPost("/api/auth/logout", {}).catch(() => null);
    router.push("/");
  }

  if (address === undefined) {
    return (
      <>
        <DashMobileTop homeAria={dict.header.homeAria}>
          <span className="skeleton dash-mobile-skeleton" aria-hidden="true" />
        </DashMobileTop>
        <div className="dash-shell" aria-live="polite">
          <h1 className="sr-only">{dict.common.dashboard}</h1>
          <div className="skeleton dash-skeleton-side" />
          <div>
            <div className="skeleton dash-skeleton-head" />
            <div className="skeleton dash-skeleton-panel" />
            <div className="skeleton dash-skeleton-card" />
          </div>
        </div>
      </>
    );
  }

  if (loadError && !address) {
    return (
      <>
        <DashMobileTop homeAria={dict.header.homeAria} />
        <div className="card empty-state dash-empty dash-empty-premium">
        <span className="eyebrow">{dict.common.dashboard}</span>
        <Image src="/logo.png" alt="" width={84} height={125} priority />
        <h1 className="dash-empty-title">{d.loadErrorTitle}</h1>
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
            {reloading ? <span className="spinner" aria-hidden="true" /> : null}
            {reloading ? d.loading : d.tryAgain}
          </button>
          <Link className="btn btn-outline" href={verifyHref}>
            {dict.common.getVerified}
          </Link>
        </div>
        </div>
      </>
    );
  }

  // P1: the home-like `!address` empty state is deleted. An identity
  // session without a wallet is signed in — it branches on its
  // verification state below (choose a verification path), never on
  // wallet presence. That empty state is what the /verify <-> dashboard
  // loop showed, and it must never come back.

  // `address` here is already the masked wallet from /api/auth/session.
  const masked = address;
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
  // Local Math.round on purpose: scoreToPct lives in lib/score.ts,
  // and importing that module from a client component pulls viem into
  // the browser bundle (~144 KB dead code — proven by the 2026-12-20
  // build; tree-shaking does not drop it). Documented mirror, same as
  // lib/zk-prove.ts. Server components use scoreToPct directly.
  const scorePct = pass ? Math.round(pass.score * 100) : 0;
  const txCount = pass?.txCount ?? null;
  const breakdown = pass?.breakdown ?? [];
  // Area 1 — score transparency: actionable guidance derived from
  // the actual breakdown (lib/score-explain.ts), never invented.
  const improveList = improvementItems({
    breakdown,
    activeNetworks: pass?.activeNetworks ?? 0,
    breadthPoints: pass?.breadthPoints ?? 0,
    balancePoints: pass?.balancePoints ?? 0,
  });
  const improveText = (item: ImproveItem): string => {
    switch (item.kind) {
      case "network":
        return fill(d.scorePanel.improveNetwork, {
          label: item.label,
          n: item.points,
          m: item.maxPoints,
          h: item.headroom,
        });
      case "breadth":
        return fill(d.scorePanel.improveBreadth, {
          n: item.breadthPoints,
          a: item.activeNetworks,
          h: item.availablePoints,
        });
      case "balance":
        return fill(d.scorePanel.improveBalance, {
          n: item.balancePoints,
          h: item.availablePoints,
        });
    }
  };
  // Why one network scored what it did, from its visible numbers.
  const signalWhy = (signal: NetworkSignal): string => {
    const why = networkWhy(signal);
    if (why === "near-cap") {
      return fill(d.scorePanel.whyNearCap, { n: networkHeadroom(signal) });
    }
    if (why === "no-activity") return d.scorePanel.whyNoActivity;
    if (why === "below-active") return d.scorePanel.whyBelowActive;
    return d.scorePanel.whyDiminishing;
  };
  const pointsMissing = Math.max(0, 50 - scorePct);
  const handleChanged = pass ? handle !== (pass.handle ?? "") : false;
  const handleValid = HANDLE_RE.test(handle);
  const memberSince = formatDate(pass?.createdAt);
  const lastChecked = formatDate(pass?.scoreUpdatedAt);
  const sessionSince = formatDate(sessionCreatedAt);
  const sessionExpires = sessionCreatedAt
    ? formatDate(sessionCreatedAt + SESSION_DAYS * 24 * 60 * 60 * 1000)
    : null;
  const humanCheckExpires = verification?.humanCheckExpiresAt
    ? formatDate(verification.humanCheckExpiresAt)
    : null;
  const grandfatheredUntil = verification?.grandfatheredUntil
    ? formatDate(verification.grandfatheredUntil)
    : null;
  const apiId = pass ? (pass.handle ?? pass.id) : null;
  const apiExample = apiId ? `curl ${SITE}/api/verify/${apiId}` : "";
  const badgeSnippet = pass
    ? `<a href="${shareUrl}"><img src="${SITE}${pass.shortCode ? `/p/${pass.shortCode}` : `/pass/${pass.id}`}/badge" alt="Verified Human — Spiral Pass" height="28"></a>`
    : "";

  const methodLabel = (m: string) =>
    m === "wallet"
      ? d.methodWallet
      : m === "google"
        ? d.methodGoogle
        : m === "passkey"
          ? d.methodPasskey
          : m === "recovery"
            ? d.methodRecovery
            : m;

  // Notification items are derived from the real, current account state
  // only — no history, no invented events. Ids change when the state
  // changes, which is what makes an item "new" again.
  const notifications: NotificationItem[] = [];
  if (!pass) {
    // No pass yet: the next action depends on the verification state,
    // not on wallet presence.
    if (verification?.state === "human-check-passed") {
      notifications.push({
        id: "basic-verified",
        title: dict.common.basicVerified,
        body: d.notifications.basicVerifiedBody,
        section: "overview",
      });
    } else if (verification?.state === "wallet-linked") {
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
        href: verifyHref,
      });
    }
  } else {
    if (verifiedHuman) {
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
        body: fill(d.notifications.humanCheckNeededBody, {
          n: scorePct,
          missing: missingLabels.join(d.joinAnd) || d.missing.humanCheck,
        }),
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
    if (verification?.grandfathered) {
      notifications.push({
        id: `seal-grandfathered-${verification.grandfatheredUntil ?? "soon"}`,
        title: d.notifications.grandfatheredTitle,
        body: grandfatheredUntil
          ? fill(d.notifications.grandfatheredBodyWithDate, { date: grandfatheredUntil })
          : d.notifications.grandfatheredBody,
        section: "overview",
      });
    }
    if (pass.scoreComplete === false) {
      notifications.push({
        id: "score-partial",
        title: d.notifications.scorePartialTitle,
        body: d.notifications.scorePartialBody,
        section: "score",
        tone: "muted",
      });
    }
    if (!pass.isPublic) {
      notifications.push({
        id: "pass-private",
        title: d.notifications.passPrivateTitle,
        body: d.notifications.passPrivateBody,
        section: "spiral-pass",
      });
    } else if (!pass.handle) {
      notifications.push({
        id: "pass-no-handle",
        title: d.notifications.passNoHandleTitle,
        body: d.notifications.passNoHandleBody,
        section: "spiral-pass",
      });
    } else {
      notifications.push({
        id: "pass-live",
        title: d.notifications.passLiveTitle,
        body: fill(d.notifications.passLiveBody, { handle: pass.handle }),
        section: "spiral-pass",
        tone: "muted",
      });
    }
  }
  const activeKeys = (apiKeys ?? []).filter((key) => !key.revokedAt).length;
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
  const sessionExpiresMs = sessionCreatedAt
    ? sessionCreatedAt + SESSION_DAYS * 24 * 60 * 60 * 1000
    : null;
  if (sessionExpiresMs && nowMs !== null && sessionExpiresMs - nowMs < 48 * 60 * 60 * 1000) {
    notifications.push({
      id: `session-expiring-${sessionExpires ?? "soon"}`,
      title: d.notifications.sessionExpiringTitle,
      body: fill(d.notifications.sessionExpiringBody, {
        date: sessionExpires ?? d.notifications.soon,
      }),
      section: "security",
    });
  }
  const goToSection = (section: string) => {
    const id = section as SectionId;
    if (SECTIONS.some((entry) => entry.id === id)) selectSection(id);
  };

  // Onboarding checklist (Area 3): verify → pass → seal, each from
  // real account state, each linking where the work happens (the
  // seal step opens the Score panel, which says exactly what is
  // still missing). Rendered only while something is pending — a
  // finished account never sees it.
  type OnboardingItem = {
    id: string;
    label: string;
    hint: string;
    done: boolean;
    href?: string;
    section?: SectionId;
  };
  const onboardingItems: OnboardingItem[] = [
    {
      id: "verify",
      label: d.onboarding.verifyLabel,
      hint: d.onboarding.verifyHint,
      done: verification ? verification.state !== "account" : pass !== null,
      href: verifyHref,
    },
    {
      id: "pass",
      label: d.onboarding.passLabel,
      hint: d.onboarding.passHint,
      done: pass !== null,
      href: verifyHref,
    },
    {
      id: "seal",
      label: d.onboarding.sealLabel,
      hint: d.onboarding.sealHint,
      done: verifiedHuman,
      section: "score",
    },
  ];
  const onboardingIncomplete = onboardingItems.some((item) => !item.done);

  const renderOnboarding = () =>
    onboardingIncomplete ? (
      <div className="dash-onboarding">
        <h3>{d.onboarding.title}</h3>
        <ol>
          {onboardingItems.map((item, index) => (
            <li key={item.id} className={item.done ? "done" : ""}>
              <a
                href={item.section ? `#${item.section}` : item.href}
                aria-label={`${item.label} — ${item.done ? d.done : d.onboarding.pending}`}
                onClick={
                  item.section
                    ? (e) => {
                        e.preventDefault();
                        selectSection(item.section as SectionId);
                      }
                    : undefined
                }
              >
                <span className="dash-onboarding-dot" aria-hidden="true">
                  {item.done ? "✓" : index + 1}
                </span>
                <span>
                  <strong>{item.label}</strong>
                  <small>{item.hint}</small>
                </span>
              </a>
            </li>
          ))}
        </ol>
      </div>
    ) : null;

  const steps = pass
    ? d.passPanel.steps.map((label, i) => ({
        label,
        done: i === 0 ? Boolean(pass.handle) : i === 1 ? pass.isPublic : false,
      }))
    : [];
  const activeStep = steps.findIndex((step) => !step.done);

  return (
    <>
      <DashMobileTop homeAria={dict.header.homeAria}>
        <NotificationsBell items={notifications} onNavigate={goToSection} labels={d.bell} />
        {pass ? (
          <span
            className={`dash-mobile-score${verifiedHuman ? " verified" : ""}`}
            aria-label={verifiedHuman ? fill(d.mobileScoreVerified, { n: scorePct }) : fill(d.mobileScoreUnverified, { n: scorePct })}
          >
            {verifiedHuman ? "✓ " : ""}{scorePct}<span className="dash-mobile-score-max">/100</span>
          </span>
        ) : null}
        {address ? (
          <span className="wallet-chip dash-mobile-wallet" title={address}>{masked}</span>
        ) : null}
        <button
          type="button"
          className="btn btn-ghost btn-sm dash-mobile-signout"
          disabled={busy !== null}
          onClick={signOut}
        >
          {busy === "logout" ? <span className="spinner" aria-hidden="true" /> : null}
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
          {SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className={activeSection === section.id ? "active" : undefined}
              aria-current={activeSection === section.id ? "true" : undefined}
              onClick={(e) => { e.preventDefault(); selectSection(section.id); }}
            >
              <SectionIcon id={section.id} />
              <span className="dash-side-nav-text">
                <span>{section.label}</span>
                <small>{section.hint}</small>
              </span>
            </a>
          ))}
        </nav>
        <div className="dash-side-foot">
          {pass ? (
            <div className="dash-side-status">
              <span className={`state-pill${verifiedHuman ? " verified" : ""}`}>
                {verifiedHuman ? `✓ ${d.sealStates.verifiedHuman}` : d.sealStates.notVerified}
              </span>
              <span className="mono">{scorePct} / 100</span>
            </div>
          ) : verification ? (
            <div className="dash-side-status">
              <span className="state-pill">
                {verification.state === "account"
                  ? d.sealStates.accountVerified
                  : verification.state === "human-check-passed"
                    ? d.sealStates.basicVerified
                    : verification.state === "wallet-linked"
                      ? d.sealStates.walletLinked
                      : verification.state === "community-verified"
                        ? d.sealStates.communityVerified
                        : d.sealStates.verifiedHuman}
              </span>
            </div>
          ) : null}
          {address ? (
            <span className="wallet-chip" title={address}>{masked}</span>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost btn-sm dash-side-signout"
            disabled={busy !== null}
            onClick={signOut}
          >
            {busy === "logout" ? <span className="spinner" aria-hidden="true" /> : null}
            {dict.common.signOut}
          </button>
        </div>
      </aside>

      <div className="dash-main">
        <div className="dash-head dash-head-compact">
          <div>
            <span className="eyebrow dash-eyebrow">{d.eyebrow}</span>
            <h1>
              {pass
                ? verifiedHuman
                  ? d.welcomeBack
                  : d.almostThere
                : verification?.state === "human-check-passed"
                  ? d.basicVerifiedHeading
                  : verification?.state === "wallet-linked"
                    ? d.almostThere
                    : d.chooseHow}
            </h1>
            <p className="dash-sub">
              {pass
                ? verifiedHuman
                  ? d.subSealActive
                  : d.subPassExists
                : verification?.state === "human-check-passed"
                  ? d.subBasicVerified
                  : verification?.state === "wallet-linked"
                    ? d.subWalletLinked
                    : d.subSignedIn}
            </p>
          </div>
          <span className="dash-head-bell">
            <NotificationsBell items={notifications} onNavigate={goToSection} labels={d.bell} />
          </span>
        </div>

        {notice ? (
          <p className="status status-ok dash-status" aria-live="polite">{notice}</p>
        ) : null}
        {error ? (
          <p className="status status-error dash-status" role="alert">{error}</p>
        ) : null}
        {/* A background refresh can fail after the session already
            loaded (e.g. the reload at the end of a recheck): the
            full-page load error never renders then, so the failure
            was silent. Show it here, with a retry that re-runs load. */}
        {loadError ? (
          <p className="status status-error dash-status" role="alert">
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

      {!pass ? (
        <>
        <section id="overview" hidden={activeSection !== "overview"} tabIndex={-1} className="card empty-state dash-empty dash-empty-premium dash-section">
          <Image src="/logo.png" alt="" width={84} height={125} />
          {verification?.state === "human-check-passed" ? (
            <>
              <h2 className="dash-empty-title">{dict.common.basicVerified}</h2>
              <p>
                {d.noPass.basicIntroA}
                {humanCheckExpires
                  ? fill(d.noPass.basicIntroValidUntil, { date: humanCheckExpires })
                  : ""}
                {d.noPass.basicIntroB}
              </p>
              <div className="dash-row dash-keys" style={{ textAlign: "left", width: "100%", maxWidth: 440 }}>
                <h3>{d.noPass.basicCredTitle}</h3>
                <p className="dash-row-note">
                  {d.noPass.basicCredText}
                </p>
                {basicCredential ? (
                  <div className="dash-new-key" role="alert">
                    <p>
                      <strong>{d.noPass.basicCredIssuedTitle}</strong>
                      {d.noPass.basicCredIssuedNote}
                    </p>
                    <code className="dash-new-key-value">{basicCredential}</code>
                    <div className="dash-row-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => copyText(basicCredential, "basic-credential", d.basicCredentialCopied)}
                      >
                        {copied === "basic-credential" ? d.copied : d.copyCredential}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setBasicCredential(null)}
                      >
                        {d.done}
                      </button>
                    </div>
                  </div>
                ) : null}
                <label htmlFor="basic-credential-audience">{d.noPass.audienceLabel}</label>
                <div className="dash-handle-controls dash-key-create">
                  <input
                    id="basic-credential-audience"
                    value={basicCredentialAudience}
                    onChange={(e) => setBasicCredentialAudience(e.target.value)}
                    placeholder={d.noPass.audiencePlaceholder}
                    maxLength={64}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") issueBasicCredential();
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm dash-save"
                    disabled={busy !== null}
                    onClick={issueBasicCredential}
                  >
                    {busy === "basic-credential" ? <span className="spinner" aria-hidden="true" /> : null}
                    {d.issueCredential}
                  </button>
                </div>
              </div>
              <div className="btn-row">
                <Link className="btn btn-outline" href={`${verifyHref.includes("?") ? `${verifyHref}&mode=link-wallet` : "/verify?mode=link-wallet"}`}>
                  {d.noPass.linkWalletOptional}
                </Link>
              </div>
              <p className="dash-row-note">
                {d.noPass.linkWalletNote}
              </p>
            </>
          ) : verification?.state === "wallet-linked" ? (
            <>
              <h2 className="dash-empty-title">{d.noPass.walletLinkedTitle}</h2>
              <p>{d.noPass.walletLinkedText}</p>
              <div className="btn-row">
                <Link className="btn btn-primary" href={verifyHref}>
                  {dict.common.getVerified}
                </Link>
              </div>
            </>
          ) : (
            <>
              <h2 className="dash-empty-title">{d.noPass.signedInTitle}</h2>
              <p>
                {d.noPass.signedInText}
              </p>
              <div className="btn-row">
                <Link className="btn btn-primary" href={verifyHref}>
                  {d.noPass.takeHumanCheck}
                </Link>
                <Link className="btn btn-outline" href={`${verifyHref.includes("?") ? `${verifyHref}&mode=link-wallet` : "/verify?mode=link-wallet"}`}>
                  {d.noPass.linkWallet}
                </Link>
                <Link className="btn btn-outline" href="/discord">
                  {dict.verify.discordTitle}
                </Link>
              </div>
              <p className="dash-row-note">
                {d.noPass.humanCheckNote}
              </p>
            </>
          )}
          {renderOnboarding()}
        </section>

        {/* No pass yet: the other four panels still exist, so every menu
            item opens something. Before this fix only #overview was
            rendered without a pass, so Pass / Score / Devs / Security
            changed the nav highlight and nothing else — the menus
            looked dead. */}
        <section id="spiral-pass" hidden={activeSection !== "spiral-pass"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="spiral-pass-title">
          <div className="dash-card-head">
            <div><span className="eyebrow dash-panel-eyebrow">{d.panelEyebrows.pass}</span><h2 id="spiral-pass-title">{d.passTitle}</h2></div>
            <span className="badge">{d.noPass.noPassYet}</span>
          </div>
          <p className="dash-row-note dash-breakdown-intro">
            {d.noPass.passPanelText}
          </p>
          <div className="btn-row">
            <Link className="btn btn-primary" href={verifyHref}>
              {d.noPass.takeHumanCheck}
            </Link>
            <Link className="btn btn-outline" href={`${verifyHref.includes("?") ? `${verifyHref}&mode=link-wallet` : "/verify?mode=link-wallet"}`}>
              {d.noPass.linkWallet}
            </Link>
          </div>
        </section>

        <section id="score" hidden={activeSection !== "score"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="score-title">
          <div className="dash-card-head">
            <div><span className="eyebrow dash-panel-eyebrow">{d.panelEyebrows.score}</span><h2 id="score-title">{d.scoreTitle}</h2></div>
            <span className="badge">{d.noPass.noScoreYet}</span>
          </div>
          <p className="dash-row-note dash-breakdown-intro">
            {d.noPass.scorePanelText}
          </p>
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
          <div className="btn-row">
            <Link className="btn btn-primary" href={`${verifyHref.includes("?") ? `${verifyHref}&mode=link-wallet` : "/verify?mode=link-wallet"}`}>
              {d.noPass.linkWallet}
            </Link>
            <Link className="btn btn-outline" href={verifyHref}>
              {d.noPass.takeHumanCheck}
            </Link>
          </div>
        </section>

        <section id="developers" hidden={activeSection !== "developers"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="developers-title">
          <div className="dash-card-head">
            <div><span className="eyebrow dash-panel-eyebrow">{d.panelEyebrows.developers}</span><h2 id="developers-title">{d.devTitle}</h2></div>
            <Link className="dash-card-link" href={DOCS_URL}>{d.docsLink}</Link>
          </div>
          <p className="dash-row-note dash-breakdown-intro">
            {d.noPass.devPanelText}
          </p>
          <div className="btn-row">
            <Link className="btn btn-primary" href={verifyHref}>
              {d.noPass.verifyToCreate}
            </Link>
            <Link className="btn btn-ghost btn-sm" href="/trust">
              {dict.support.howTitle}
            </Link>
          </div>
        </section>

        <section id="security" hidden={activeSection !== "security"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="security-title">
          <div className="dash-card-head">
            <div><span className="eyebrow dash-panel-eyebrow">{d.panelEyebrows.security}</span><h2 id="security-title">{d.securityTitle}</h2></div>
            <Link className="dash-card-link" href="/trust">{d.trustLink}</Link>
          </div>
          <dl className="pass-facts dash-facts">
            <div>
              <dt>{d.signInMethod}</dt>
              <dd>
                {sessionMethods.length > 0
                  ? sessionMethods.map((m) => methodLabel(m)).join(", ")
                  : d.methodGoogle}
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
          </dl>
          <p className="dash-row-note">
            {d.noPass.securityNoteNoPass}
          </p>
          <button
            type="button"
            className="btn btn-ghost btn-sm dash-signout"
            disabled={busy !== null}
            onClick={signOut}
          >
            {busy === "logout" ? <span className="spinner" aria-hidden="true" /> : null}
            {dict.common.signOut}
          </button>
        </section>
        </>
      ) : (
        <>
          {/* 1 · Overview */}
          <section id="overview" hidden={activeSection !== "overview"} tabIndex={-1} className="card dash-overview dash-section dash-panel" aria-labelledby="overview-title">
            <Image className="dash-overview-spiral" src="/logo.png" alt="" aria-hidden="true" width={420} height={420} />
            <div className="dash-overview-score">
              <ScoreRing score={pass.score} size={84} />
              <span className={`state-pill${verifiedHuman ? " verified" : ""}`}>
                {verifiedHuman ? `✓ ${d.sealStates.verifiedHuman}` : d.sealStates.notVerified}
              </span>
              <div className="dash-threshold" aria-hidden="true">
                <div className="dash-threshold-track">
                  <div className="dash-threshold-fill" style={{ width: `${scorePct}%` }} />
                  <span className="dash-threshold-mark" />
                </div>
                <div className="dash-threshold-labels mono"><span>0</span><span>{d.overview.thresholdSeal}</span><span>100</span></div>
              </div>
            </div>
            <div className="dash-overview-main">
              <h2 id="overview-title">
                {verifiedHuman
                  ? d.overview.sealActiveTitle
                  : fill(d.overview.scoreTitle, { n: scorePct })}
              </h2>
              <p>
                {verifiedHuman
                  ? d.overview.sealActiveText
                  : pass.isVerified
                    ? fill(d.overview.score50Text, {
                        missing: missingLabels.join(d.joinAnd) || d.missing.humanCheck,
                      })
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
              <dl className="dash-facts-row">
                <div>
                  <dt>{d.overview.walletLabel}</dt>
                  <dd><code>{masked}</code></dd>
                </div>
                <div>
                  <dt>{d.overview.activeNetworks}</dt>
                  <dd>{pass.activeNetworks ?? "—"} {(pass.activeNetworks ?? 0) === 1 ? d.overview.mainnetOne : d.overview.mainnetOther}</dd>
                </div>
                <div>
                  <dt>{d.overview.txCounted}</dt>
                  <dd>{txCount === null ? "—" : txCount}</dd>
                </div>
                <div>
                  <dt>{d.overview.lastChecked}</dt>
                  <dd>{lastChecked ?? "—"}</dd>
                </div>
              </dl>
            </div>
            <div className="dash-overview-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy !== null}
                onClick={recheckScore}
              >
                {busy === "recheck" ? <span className="spinner" aria-hidden="true" /> : null}
                {d.overview.recheckScore}
              </button>
              <Link className="btn btn-outline btn-sm" href={passPath ?? "/pass"}>
                {pass.isPublic ? d.overview.viewPublicPass : d.overview.previewPrivate}
              </Link>
            </div>
            {renderOnboarding()}
          </section>

          {/* 2 · Spiral Pass */}
          <section id="spiral-pass" hidden={activeSection !== "spiral-pass"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="spiral-pass-title">
              <div className="dash-card-head">
                <div><span className="eyebrow dash-panel-eyebrow">{d.panelEyebrows.pass}</span><h2 id="spiral-pass-title">{d.passTitle}</h2></div>
                <span className="badge">{pass.isPublic ? d.passPanel.publicBadge : d.passPanel.privateBadge}</span>
              </div>

              <div className={`dash-preview${pass.isPublic ? "" : " is-private"}`}>
                <Image
                  className={`dash-preview-seal${verifiedHuman ? "" : " seal-dim"}`}
                  src="/logo.png"
                  alt=""
                  width={44}
                  height={65}
                />
                <div className="dash-preview-main">
                  <p className="dash-preview-state">
                    {verifiedHuman ? d.overview.verifiedState : d.overview.notVerifiedState}
                  </p>
                  <p className="mono dash-preview-link">
                    {shareUrl?.replace("https://www.", "")}
                  </p>
                  <p className="dash-row-note">
                    {d.passPanel.previewScoreA}{scorePct}{d.passPanel.previewScoreB}<code>{masked}</code>
                    {pass.isPublic ? "" : d.passPanel.previewPrivateSuffix}
                  </p>
                </div>
                {pass.isPublic && qr ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    className="dash-qr"
                    src={qr}
                    alt={shareUrl ? fill(d.passPanel.qrAlt, { url: shareUrl }) : ""}
                    width={84}
                    height={84}
                  />
                ) : null}
              </div>

              <ol className="dash-steps" aria-label={d.passPanel.sharingSetupAria}>
                {steps.map((step, index) => (
                  <li
                    key={step.label}
                    className={step.done ? "done" : index === activeStep ? "active" : ""}
                    aria-current={index === activeStep ? "step" : undefined}
                  >
                    <span className="dash-step-dot" aria-hidden="true">
                      {step.done ? "✓" : index + 1}
                    </span>
                    {step.label}
                  </li>
                ))}
              </ol>

              <div className="dash-row dash-handle-row">
                <label htmlFor="handle">{d.passPanel.handleLabel}</label>
                <div className="dash-handle-controls">
                  <div className="input-prefix dash-input-prefix">
                    <span aria-hidden="true">spiralid.com/@</span>
                    <input
                      id="handle"
                      value={handle}
                      onChange={(e) =>
                        setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))
                      }
                      placeholder={d.passPanel.handlePlaceholder}
                      maxLength={24}
                      autoComplete="off"
                      aria-describedby="handle-hint"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm dash-save"
                    disabled={busy !== null || !handleValid || !handleChanged}
                    onClick={() =>
                      update("handle", { handle }, fill(d.passPanel.handleSaved, { handle }))
                    }
                  >
                    {busy === "handle" ? <span className="spinner" aria-hidden="true" /> : null}
                    {d.passPanel.save}
                  </button>
                </div>
                <div className="dash-handle-foot">
                  <p className="dash-row-note" id="handle-hint">
                    {d.passPanel.handleHint}
                  </p>
                  {pass.handle ? (
                    <button
                      type="button"
                      className="dash-remove"
                      disabled={busy !== null}
                      onClick={() => update("remove", { handle: null }, d.passPanel.handleRemoved)}
                    >
                      {busy === "remove" ? d.passPanel.removing : d.passPanel.removeHandle}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="dash-row switch-row dash-switch-row">
                <div>
                  <strong>{d.passPanel.publicLabel}</strong>
                  <p>
                    {pass.isPublic
                      ? d.passPanel.publicText
                      : d.passPanel.privateText}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={pass.isPublic}
                  aria-label={d.passPanel.makePublicAria}
                  className="switch"
                  disabled={busy !== null}
                  onClick={() =>
                    update(
                      "public",
                      { public: !pass.isPublic },
                      pass.isPublic
                        ? d.passPanel.nowPrivate
                        : d.passPanel.nowPublic,
                    )
                  }
                />
              </div>

              <div className="dash-row dash-share-row">
                <div className="dash-row-main">
                  <h3>{d.passPanel.shareLabel}</h3>
                  <p className="dash-share-url mono">
                    {shareUrl?.replace("https://www.", "")}
                  </p>
                  <div className="dash-row-actions">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={!pass.isPublic}
                      title={pass.isPublic ? undefined : d.passPanel.makePublicFirstTitle}
                      onClick={() =>
                        shareUrl && copyText(shareUrl, "link", d.passPanel.passLinkCopied)
                      }
                    >
                      {copied === "link" ? d.copied : d.passPanel.copyPassLink}
                    </button>
                    <Link className="btn btn-ghost btn-sm" href={passPath ?? "/pass"}>
                      {pass.isPublic ? d.passPanel.viewPass : d.passPanel.previewPrivateLink}
                    </Link>
                  </div>
                  {!pass.isPublic ? (
                    <p className="dash-row-note">{d.passPanel.makePublicFirstNote}</p>
                  ) : null}
                </div>
              </div>

              <details className="dash-details">
                <summary>{d.passPanel.embedBadge}</summary>
                <p className="dash-row-note">
                  {pass.isPublic
                    ? d.passPanel.embedPublicText
                    : d.passPanel.embedPrivateText}
                </p>
                <pre className="dash-code">{badgeSnippet}</pre>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={!pass.isPublic}
                  onClick={() => copyText(badgeSnippet, "badge", d.passPanel.badgeCopied)}
                >
                  {copied === "badge" ? d.copied : d.passPanel.copyBadgeCode}
                </button>
              </details>
            </section>

          {/* 3 · Score breakdown */}
          <section id="score" hidden={activeSection !== "score"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="score-title">
            <div className="dash-card-head">
              <div><span className="eyebrow dash-panel-eyebrow">{d.panelEyebrows.score}</span><h2 id="score-title">{d.scoreTitle}</h2></div>
              <span className="badge">{scorePct} / 100</span>
            </div>
            <p className="dash-row-note dash-breakdown-intro">
              {d.scorePanel.intro}
            </p>
            <div className="dash-score-how">
              <h3>{d.scorePanel.howTitle}</h3>
              <p className="dash-row-note">{d.scorePanel.howFormula}</p>
              <ul>
                <li>{d.scorePanel.howCaps}</li>
                <li>{d.scorePanel.howBreadth}</li>
                <li>{d.scorePanel.howBalance}</li>
              </ul>
              <p className="dash-row-note">{d.scorePanel.howHonesty}</p>
            </div>
            {breakdown.length === 0 ? (
              <>
                <p className="dash-row-note">
                  {d.scorePanel.signalsUnavailable}
                </p>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={busy !== null}
                    onClick={recheckScore}
                  >
                    {busy === "recheck" ? <span className="spinner" aria-hidden="true" /> : null}
                    {d.overview.recheckScore}
                  </button>
                </div>
              </>
            ) : (
              <div className="dash-signals">
                {breakdown.map((signal, signalIndex) => (
                  <div className="dash-signal" key={signal.id}>
                    <div className="dash-signal-head">
                      <strong><span className="dash-signal-index mono">0{signalIndex + 1}</span>{signal.label}{signal.testnet ? <span className="badge dash-testnet-badge">{d.scorePanel.testnetBadge}</span> : null}</strong>
                      <span className="mono">
                        {signal.txCount === null
                          ? d.scorePanel.signalUnavailable
                          : fill(d.scorePanel.signalPoints, { n: signal.points, m: signal.maxPoints })}
                      </span>
                    </div>
                    <div className="pass-bar" role="presentation">
                      <div
                        className="pass-bar-fill"
                        style={{
                          width: `${signal.maxPoints ? Math.min(100, (signal.points / signal.maxPoints) * 100) : 0}%`,
                        }}
                      />
                    </div>
                    <p className="dash-row-note">
                      {signal.txCount === null
                        ? [
                            d.scorePanel.signalUnavailableDetail,
                            signal.error === "timeout"
                              ? d.scorePanel.signalErrorTimeout
                              : d.scorePanel.signalErrorUnreachable,
                          ].join(" · ")
                        : [
                            fill(
                              signal.txCount === 1 ? d.scorePanel.txSentOne : d.scorePanel.txSentOther,
                              { n: signal.txCount },
                            ),
                            signal.hasBalance === true
                              ? d.scorePanel.holdsBalance
                              : signal.hasBalance === false
                                ? d.scorePanel.noBalance
                                : null,
                            ...(signal.testnet ? [d.scorePanel.testnetWeight] : []),
                            signalWhy(signal),
                          ]
                            .filter((part): part is string => part !== null)
                            .join(" · ")}
                    </p>
                  </div>
                ))}
                <div className="dash-signal dash-signal-bonus">
                  <div className="dash-signal-head">
                    <strong>{d.scorePanel.bonuses}</strong>
                    <span className="mono">
                      {fill(d.scorePanel.bonusPoints, { n: (pass.breadthPoints ?? 0) + (pass.balancePoints ?? 0) })}
                    </span>
                  </div>
                  <p className="dash-row-note">
                    {fill(d.scorePanel.bonusDetail, { a: pass.breadthPoints ?? 0, b: pass.balancePoints ?? 0, n: pass.activeNetworks ?? 0 })}
                  </p>
                </div>
              </div>
            )}
            {breakdown.length > 0 ? (
              <div className="dash-improve">
                <h3>{d.scorePanel.improveTitle}</h3>
                {improveList.length === 0 ? (
                  <p className="dash-row-note">{d.scorePanel.improveCeiling}</p>
                ) : (
                  <ul>
                    {improveList.map((item, index) => (
                      <li key={`${item.kind}-${index}`}>{improveText(item)}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
            <dl className="pass-facts dash-facts">
              <div>
                <dt>{d.noPass.sealThreshold}</dt>
                <dd>{d.noPass.sealThresholdValue}</dd>
              </div>
              <div>
                <dt>{d.noPass.stillNeeded}</dt>
                <dd>
                  {verifiedHuman
                    ? d.scorePanel.stillNeededSealActive
                    : missingLabels.length > 0
                      ? missingLabels.join(", ")
                      : fill(
                          pointsMissing === 1 ? d.scorePanel.pointsOne : d.scorePanel.pointsOther,
                          { n: pointsMissing },
                        )}
                </dd>
              </div>
              <div>
                <dt>{d.scorePanel.networksRead}</dt>
                <dd>
                  {pass.checkedNetworks ?? "—"} / {pass.totalNetworks ?? "—"}
                  {pass.scoreComplete === false ? d.scorePanel.networksReadPartial : ""}
                </dd>
              </div>
              <div>
                <dt>{d.overview.lastChecked}</dt>
                <dd>{lastChecked ?? "—"}</dd>
              </div>
            </dl>
            <p className="dash-row-note">
              {pass.needsRevalidation ? d.scorePanel.scoreStale : d.scorePanel.scoreFresh}
            </p>
            {!verifiedHuman ? (
              <p className="dash-row-note">
                {d.scorePanel.nextStep}{" "}
                {missingLabels.length > 0
                  ? fill(d.scorePanel.nextStepMissing, { missing: missingLabels.join(", ") })
                  : d.scorePanel.nextStepDefault}
              </p>
            ) : null}
            {pass.explorerLinks && Object.keys(pass.explorerLinks).length > 0 ? (
              <div className="dash-improve">
                <h3>{d.scorePanel.evidenceTitle}</h3>
                <ul>
                  {breakdown.map((signal) => {
                    const href = pass.explorerLinks?.[signal.id];
                    if (!href) return null;
                    return (
                      <li key={signal.id}>
                        <a href={href} target="_blank" rel="noreferrer">
                          {fill(d.scorePanel.evidenceLink, { network: signal.label })}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </section>

              {/* 4 · Developers */}
              <section id="developers" hidden={activeSection !== "developers"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="developers-title">
                <div className="dash-card-head">
                  <div><span className="eyebrow dash-panel-eyebrow">{d.panelEyebrows.developers}</span><h2 id="developers-title">{d.devTitle}</h2></div>
                  <Link className="dash-card-link" href={DOCS_URL}>{d.docsLink}</Link>
                </div>
                <p className="dash-row-note dash-breakdown-intro">
                  {d.devPanel.introA}
                  {pass.isPublic ? d.devPanel.introPublic : d.devPanel.introPrivate}
                </p>
                <div className="dash-code-window">
                  <div className="dash-code-bar"><span className="method">GET</span><span className="mono">/api/verify — {d.devPanel.checkThisPass}</span></div>
                  <pre className="dash-code">{apiExample}</pre>
                </div>
                <div className="dash-row-actions">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => copyText(apiExample, "api", d.devPanel.apiExampleCopied)}
                  >
                    {copied === "api" ? d.copied : d.devPanel.copyExample}
                  </button>
                  <Link className="btn btn-ghost btn-sm" href="/trust">
                    {dict.support.howTitle}
                  </Link>
                </div>
                <p className="dash-row-note">
                  {d.devPanel.apiNote}
                </p>

                <div className="dash-row dash-keys">
                  <h3>{d.devPanel.apiKeysTitle}</h3>
                  <p className="dash-row-note">
                    {d.devPanel.apiKeysText}
                  </p>
                  {newKey ? (
                    <div className="dash-new-key" role="alert">
                      <p>
                        <strong>{d.devPanel.newKeyTitle}</strong>
                        {d.devPanel.newKeyNote}
                      </p>
                      <code className="dash-new-key-value">{newKey}</code>
                      <div className="dash-row-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => copyText(newKey, "newkey", d.devPanel.apiKeyCopied)}
                        >
                          {copied === "newkey" ? d.copied : d.devPanel.copyKey}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setNewKey(null)}
                        >
                          {d.devPanel.savedIt}
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <label htmlFor="api-key-name">{d.devPanel.keyNameLabel}</label>
                  <div className="dash-handle-controls dash-key-create">
                    <input
                      id="api-key-name"
                      value={keyName}
                      onChange={(e) => setKeyName(e.target.value)}
                      placeholder={d.devPanel.keyNamePlaceholder}
                      maxLength={60}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") createKey();
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm dash-save"
                      disabled={busy !== null || !keyName.trim()}
                      onClick={createKey}
                    >
                      {busy === "api-key" ? <span className="spinner" aria-hidden="true" /> : null}
                      {d.devPanel.createKey}
                    </button>
                  </div>
                  {apiKeys === null ? (
                    <p className="dash-row-note">{d.devPanel.loadingKeys}</p>
                  ) : apiKeys.length === 0 ? (
                    <p className="dash-row-note">{d.devPanel.noKeys}</p>
                  ) : (
                    <ul className="dash-key-list">
                      {apiKeys.map((key) => (
                        <li key={key.id} className={key.revokedAt ? "revoked" : undefined}>
                          <div className="dash-key-main">
                            <strong>{key.name}</strong>
                            <code>{key.prefix}…</code>
                            <span className="dash-row-note">
                              {fill(d.devPanel.keyCreated, { date: formatDate(key.createdAt) ?? "—" })} ·{" "}
                              {fill(key.useCount === 1 ? d.devPanel.keyUsesOne : d.devPanel.keyUsesOther, { n: key.useCount })}
                              {key.lastUsedAt
                                ? ` · ${fill(d.devPanel.keyLastUsed, { date: formatDate(key.lastUsedAt) ?? "—" })}`
                                : ` · ${d.devPanel.keyNeverUsed}`}
                              {key.revokedAt ? ` · ${d.devPanel.keyRevoked}` : ""}
                            </span>
                          </div>
                          {!key.revokedAt ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={busy !== null}
                              onClick={() => revokeKey(key.id)}
                            >
                              {d.devPanel.revoke}
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="dash-row dash-keys">
                  <h3>{d.devPanel.credentialTitle}</h3>
                  <p className="dash-row-note">
                    {d.devPanel.credentialText}
                  </p>
                  {credential ? (
                    <div className="dash-new-key" role="alert">
                      <p>
                        <strong>{d.devPanel.credentialIssuedTitle}</strong>
                        {d.devPanel.credentialIssuedNote}
                      </p>
                      <code className="dash-new-key-value">{credential}</code>
                      <div className="dash-row-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => copyText(credential, "credential", d.devPanel.credentialCopied)}
                        >
                          {copied === "credential" ? d.copied : d.copyCredential}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setCredential(null)}
                        >
                          {d.done}
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <label htmlFor="credential-audience">{d.noPass.audienceLabel}</label>
                  <div className="dash-handle-controls dash-key-create">
                    <input
                      id="credential-audience"
                      value={credentialAudience}
                      onChange={(e) => setCredentialAudience(e.target.value)}
                      placeholder={d.noPass.audiencePlaceholder}
                      maxLength={64}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") issueCredential();
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm dash-save"
                      disabled={busy !== null}
                      onClick={issueCredential}
                    >
                      {busy === "credential" ? <span className="spinner" aria-hidden="true" /> : null}
                      {d.issueCredential}
                    </button>
                  </div>
                </div>
                <div className="dash-row dash-keys">
                  <h3>{d.devPanel.zkTitle}</h3>
                  <p className="dash-row-note">
                    {d.devPanel.zkText}
                  </p>
                  {!verifiedHuman ? (
                    <p className="dash-row-note">{d.devPanel.zkNeedsSealNote}</p>
                  ) : (
                    <>
                      {zkSecret ? (
                        <div className="dash-new-key" role="alert">
                          <p>
                            <strong>{d.devPanel.zkSecretTitle}</strong>
                            {d.devPanel.zkSecretNote}
                          </p>
                          <code className="dash-new-key-value">{zkSecret}</code>
                          <div className="dash-row-actions">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => copyText(zkSecret, "zk-secret", d.devPanel.zkSecretCopied)}
                            >
                              {copied === "zk-secret" ? d.copied : d.devPanel.copySecret}
                            </button>
                          </div>
                          {zkCommitment ? (
                            <p>
                              <strong>{d.devPanel.commitmentLabel}</strong>{" "}
                              <code className="dash-new-key-value">{zkCommitment.slice(0, 24)}…</code>
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="dash-row-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy !== null}
                          onClick={createZkCommitment}
                        >
                          {busy === "zk" ? <span className="spinner" aria-hidden="true" /> : null}
                          {zkCommitment ? d.devPanel.rotateCommitment : d.devPanel.createCommitment}
                        </button>
                      </div>
                      {zkCommitment ? (
                        <>
                          <label htmlFor="zk-audience">{d.noPass.audienceLabel}</label>
                          <div className="dash-handle-controls dash-key-create">
                            <input
                              id="zk-audience"
                              value={zkAudience}
                              onChange={(e) => setZkAudience(e.target.value)}
                              placeholder={d.noPass.audiencePlaceholder}
                              maxLength={64}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") proveZk();
                              }}
                            />
                            <button
                              type="button"
                              className="btn btn-primary btn-sm dash-save"
                              disabled={busy !== null}
                              onClick={proveZk}
                            >
                              {busy === "zk" ? <span className="spinner" aria-hidden="true" /> : null}
                              {d.devPanel.proveVerify}
                            </button>
                          </div>
                          <p className="dash-row-note">{d.zkScopedNote}</p>
                          <div className="dash-handle-controls dash-key-create">
                            <label htmlFor="zk-app-id" className="sr-only">{d.zkAppLabel}</label>
                            <input
                              id="zk-app-id"
                              value={zkAppId}
                              onChange={(e) => setZkAppId(e.target.value)}
                              placeholder={d.zkAppPlaceholder}
                              maxLength={32}
                              autoComplete="off"
                            />
                            <label htmlFor="zk-action-id" className="sr-only">{d.zkActionLabel}</label>
                            <input
                              id="zk-action-id"
                              value={zkActionId}
                              onChange={(e) => setZkActionId(e.target.value)}
                              placeholder={d.zkActionPlaceholder}
                              maxLength={32}
                              autoComplete="off"
                              onKeyDown={(e) => {
                                if (e.key === "Enter") proveZk();
                              }}
                            />
                          </div>
                          {zkScopedPreview ? (
                            <p className="dash-row-note">
                              {d.zkScopedAudienceLabel}: <code>{zkScopedPreview}</code>
                            </p>
                          ) : null}
                          {zkVerified ? (
                            <p className="dash-row-note">{d.devPanel.zkVerifiedNote}</p>
                          ) : null}
                          {zkProofJson ? (
                            <div className="dash-new-key">
                              <code className="dash-new-key-value">{zkProofJson.slice(0, 600)}…</code>
                            </div>
                          ) : null}
                        </>
                      ) : null}
                    </>
                  )}
                </div>
              </section>

              {/* 5 · Security & activity */}
              <section id="security" hidden={activeSection !== "security"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="security-title">
                <div className="dash-card-head">
                  <div><span className="eyebrow dash-panel-eyebrow">{d.panelEyebrows.security}</span><h2 id="security-title">{d.securityTitle}</h2></div>
                  <Link className="dash-card-link" href="/trust">{d.trustLink}</Link>
                </div>
                <dl className="pass-facts dash-facts">
                  <div>
                    <dt>{d.signInMethod}</dt>
                    <dd>
                      {sessionMethods.length > 0
                        ? sessionMethods.map((m) => methodLabel(m)).join(", ")
                        : d.methodWallet}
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
                  <div>
                    <dt>{d.securityPanel.passCreated}</dt>
                    <dd>{memberSince ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>{d.securityPanel.passId}</dt>
                    <dd className="dash-pass-id">
                      <code>{maskPassId(pass.id)}</code>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm dash-copy-id"
                        aria-label={d.securityPanel.copyPassIdAria}
                        onClick={() => copyPassId(pass.id)}
                      >
                        {copied === "pass-id" ? d.copied : d.copy}
                      </button>
                    </dd>
                  </div>
                </dl>
                <p className="dash-row-note">
                  {d.securityPanel.securityNotePass}
                </p>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm dash-signout"
                  disabled={busy !== null}
                  onClick={signOut}
                >
                  {busy === "logout" ? <span className="spinner" aria-hidden="true" /> : null}
                  {dict.common.signOut}
                </button>
              </section>
        </>
      )}
      </div>
      </div>
      {/* Mobile bottom tab bar (≤960px): the five panels, app-style.
          Desktop keeps the sidebar; this nav is display:none there. */}
      <nav className="dash-tabbar" aria-label={d.navAria}>
        <div className="dash-tabbar-inner">
          {SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className={activeSection === section.id ? "active" : undefined}
              aria-current={activeSection === section.id ? "true" : undefined}
              aria-label={section.label}
              onClick={(e) => { e.preventDefault(); selectSection(section.id); }}
            >
              <SectionIcon id={section.id} />
              <span>{section.short}</span>
            </a>
          ))}
        </div>
      </nav>
    </>
  );
}
