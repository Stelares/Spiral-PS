"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ScoreRing from "./ScoreRing";
import NotificationsBell, { type NotificationItem } from "./NotificationsBell";
import { DOCS_URL } from "@/lib/subdomains";
import { formatDateShort } from "@/lib/date";
import { missingRequirementLabels, SEAL_STATE_LABELS } from "@/lib/seal-copy";
import type { SessionVerificationState } from "@/lib/verification";
import {
  ZK_SECRET_STORAGE_KEY,
  computeCommitment,
  preloadZkArtifacts,
  proveHuman,
  randomZkSecret,
  scoreBandIndex,
} from "@/lib/zk-prove";

interface NetworkSignal {
  id: string;
  label: string;
  testnet: boolean;
  txCount: number | null;
  hasBalance: boolean | null;
  points: number;
  maxPoints: number;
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

const SECTIONS = [
  { id: "overview", label: "Overview", short: "Overview", hint: "Seal & score" },
  { id: "spiral-pass", label: "Spiral Pass", short: "Pass", hint: "Share your proof" },
  { id: "score", label: "Score", short: "Score", hint: "Signals & caps" },
  { id: "developers", label: "Developers", short: "Devs", hint: "API & credential" },
  { id: "security", label: "Security", short: "Security", hint: "Session & access" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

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

async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.success) {
    throw new Error(json?.error?.message || "Action failed. Try again.");
  }
  return json.data as T;
}

// Long identifiers stay discreet in the UI: start…end, copy for the full value.
function maskPassId(id: string): string {
  return id.length > 20 ? `${id.slice(0, 13)}…${id.slice(-6)}` : id;
}

function formatDate(value: string | number | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return formatDateShort(date);
}

/**
 * Mobile-only top bar (≤960px): brand, seal/score + masked wallet and
 * Sign Out. The public site header is hidden on /dashboard at this width
 * and the sidebar is replaced by the bottom tab bar — app chrome, not a
 * squeezed sidebar. Desktop never sees this (display:none above 960px).
 */
function DashMobileTop({ children }: { children?: ReactNode }) {
  return (
    <div className="dash-mobile-top">
      <Link className="dash-mobile-brand" href="/" aria-label="Spiral ID — home">
        <Image src="/favicon.png" alt="" width={30} height={30} priority />
        <strong>Spiral ID</strong>
      </Link>
      <div className="dash-mobile-top-actions">{children}</div>
    </div>
  );
}

export default function DashboardClient() {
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
  const [qrFor, setQrFor] = useState<{ url: string; data: string } | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      setNotice("Pass ID copied.");
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(null), 2000);
    } catch {
      setError("Could not copy the Pass ID. Try again.");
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
      setError(err instanceof Error ? err.message : "Action failed. Try again.");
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
            }
          : current,
      );
      // Local Math.round on purpose: scoreToPct lives in lib/score.ts,
      // and importing that module from a client component pulls viem
      // into the browser bundle (~144 KB dead code — proven by the
      // 2026-12-20 build). Documented mirror; server components use
      // scoreToPct directly.
      setNotice(`Score updated: ${Math.round(result.score * 100)} / 100.`);
      // The seal may have changed with the score — refresh the
      // verification state from the server.
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not recheck your score. Try again.");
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
      setNotice("API key created. Copy it now — it won't be shown again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the API key.");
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
      setNotice("API key revoked. It stops working immediately.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke the API key.");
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
      setNotice("Signed credential issued. It reveals no wallet and no exact score.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not issue the credential.");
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
      setNotice("Basic Verified credential issued. It proves only that your account passed the human check — never the Verified Human seal.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not issue the Basic Verified credential.");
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
      setError("Zero-knowledge proofs need the Verified Human seal — score 50+, a fresh human check, and a wallet active 90+ days.");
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
      setNotice("ZK commitment registered for 30 days. Save your secret — losing it means this commitment can't be used.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not register the ZK commitment.");
    } finally {
      setBusy(null);
    }
  }

  /** Step 2 — prove in the browser for one audience, then verify via
   *  the API. Verifying consumes the proof for that audience (the
   *  nullifier is recorded), so only verify a proof you mean to use. */
  async function proveZk() {
    if (!pass || !zkSecret || !zkCommitment) return;
    const audience = zkAudience.trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(audience)) {
      setError("Audience must be 1–64 characters: letters, numbers, dot, dash or underscore.");
      return;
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
      setNotice("Zero-knowledge proof verified — no wallet or exact score was revealed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the ZK proof.");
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
        <DashMobileTop>
          <span className="skeleton dash-mobile-skeleton" aria-hidden="true" />
        </DashMobileTop>
        <div className="dash-shell" aria-live="polite">
          <h1 className="sr-only">Dashboard</h1>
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
        <DashMobileTop />
        <div className="card empty-state dash-empty dash-empty-premium">
        <span className="eyebrow">Dashboard</span>
        <Image src="/logo.png" alt="" width={84} height={125} priority />
        <h1 className="dash-empty-title">Couldn&apos;t load your dashboard</h1>
        <p>Check your connection and try again.</p>
        <div className="btn-row">
          <button type="button" className="btn btn-primary" onClick={load}>
            Try Again
          </button>
          <Link className="btn btn-outline" href={verifyHref}>
            Get Verified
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
  const missingLabels = missingRequirementLabels(verification?.missing);
  // Local Math.round on purpose: scoreToPct lives in lib/score.ts, and
  // importing that module from a client component pulls viem into the
  // browser bundle (~144 KB dead code — proven by the 2026-12-20
  // build; tree-shaking does not drop it). Documented mirror, same as
  // lib/zk-prove.ts. Server components use scoreToPct directly.
  const scorePct = pass ? Math.round(pass.score * 100) : 0;
  const txCount = pass?.txCount ?? null;
  const breakdown = pass?.breakdown ?? [];
  const pointsMissing = Math.max(0, 50 - scorePct);
  const handleChanged = pass ? handle !== (pass.handle ?? "") : false;
  const handleValid = HANDLE_RE.test(handle);
  const memberSince = formatDate(pass?.createdAt);
  const lastChecked = formatDate(pass?.scoreUpdatedAt);
  const sessionSince = formatDate(sessionCreatedAt);
  const sessionExpires = sessionCreatedAt
    ? formatDate(sessionCreatedAt + SESSION_DAYS * 24 * 60 * 60 * 1000)
    : null;
  const apiId = pass ? (pass.handle ?? pass.id) : null;
  const apiExample = apiId ? `curl ${SITE}/api/verify/${apiId}` : "";
  const badgeSnippet = pass
    ? `<a href="${shareUrl}"><img src="${SITE}${pass.shortCode ? `/p/${pass.shortCode}` : `/pass/${pass.id}`}/badge" alt="Verified Human — Spiral Pass" height="28"></a>`
    : "";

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
        title: "Basic Verified",
        body: "Your account passed the human check. Issue a signed Basic Verified credential here, or link a wallet toward the Verified Human seal.",
        section: "overview",
      });
    } else if (verification?.state === "wallet-linked") {
      notifications.push({
        id: "no-pass",
        title: "Create your Spiral Pass",
        body: "Your wallet is linked — verify once to create your pass.",
        href: verifyHref,
      });
    } else {
      notifications.push({
        id: "verify-choice",
        title: "Choose how to verify",
        body: "A human check needs no wallet; linking a wallet adds on-chain evidence.",
        href: verifyHref,
      });
    }
  } else {
    if (verifiedHuman) {
      notifications.push({
        id: `seal-active-${scorePct}`,
        title: "Verified Human seal is active",
        body: `Score ${scorePct} / 100. Share your Spiral Pass anywhere.`,
        section: "overview",
      });
    } else if (pass.isVerified) {
      notifications.push({
        id: `seal-missing-${verification?.missing.join("-") ?? "check"}`,
        title: "Human check needed for your seal",
        body: `Score ${scorePct} / 100 — the seal also needs ${missingLabels.join(" and ") || "a fresh human check"}.`,
        section: "overview",
      });
    } else {
      notifications.push({
        id: `seal-missing-${pointsMissing}`,
        title: `${pointsMissing} point${pointsMissing === 1 ? "" : "s"} to your seal`,
        body: `Score ${scorePct} / 100 — the seal starts at 50. Mainnet activity counts most.`,
        section: "score",
      });
    }
    if (verification?.grandfathered) {
      notifications.push({
        id: `seal-grandfathered-${verification.grandfatheredUntil ?? "soon"}`,
        title: "Seal from on-chain activity",
        body: `At your next revalidation${verification.grandfatheredUntil ? ` (${formatDate(verification.grandfatheredUntil)})` : ""}, a fresh human check is required to keep the Verified Human seal.`,
        section: "overview",
      });
    }
    if (pass.scoreComplete === false) {
      notifications.push({
        id: "score-partial",
        title: "Some networks couldn't be read",
        body: "Your stored score is protected. Recheck in a moment.",
        section: "score",
        tone: "muted",
      });
    }
    if (!pass.isPublic) {
      notifications.push({
        id: "pass-private",
        title: "Your pass is private",
        body: "Only you can see it. Make it public to share your link.",
        section: "spiral-pass",
      });
    } else if (!pass.handle) {
      notifications.push({
        id: "pass-no-handle",
        title: "Claim your @handle",
        body: "Your pass is public. A handle makes your link spiralid.com/@you.",
        section: "spiral-pass",
      });
    } else {
      notifications.push({
        id: "pass-live",
        title: "Your pass is live",
        body: `spiralid.com/@${pass.handle} — copy and share it anywhere.`,
        section: "spiral-pass",
        tone: "muted",
      });
    }
  }
  const activeKeys = (apiKeys ?? []).filter((key) => !key.revokedAt).length;
  if (activeKeys > 0) {
    notifications.push({
      id: `api-keys-active-${activeKeys}`,
      title: `${activeKeys} API key${activeKeys === 1 ? "" : "s"} active`,
      body: "Communities can verify with your key. Revoke anytime.",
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
      title: "Session expires soon",
      body: `This sign-in ends ${sessionExpires ?? "soon"}. Sign again to stay in.`,
      section: "security",
    });
  }
  const goToSection = (section: string) => {
    const id = section as SectionId;
    if (SECTIONS.some((entry) => entry.id === id)) selectSection(id);
  };

  const steps = pass
    ? [
        { label: "Choose your handle", done: Boolean(pass.handle) },
        { label: "Make your pass public", done: pass.isPublic },
        { label: "Copy and share your link", done: false },
      ]
    : [];
  const activeStep = steps.findIndex((step) => !step.done);

  return (
    <>
      <DashMobileTop>
        <NotificationsBell items={notifications} onNavigate={goToSection} />
        {pass ? (
          <span
            className={`dash-mobile-score${verifiedHuman ? " verified" : ""}`}
            aria-label={verifiedHuman ? `Verified Human, score ${scorePct} of 100` : `Score ${scorePct} of 100, not verified yet`}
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
          Sign Out
        </button>
      </DashMobileTop>
      <div className="dash-shell">
      <aside className="dash-side">
        <div className="dash-side-brand">
          <Image src="/favicon.png" alt="" width={30} height={30} />
          <div>
            <strong>Spiral ID</strong>
            <span>Dashboard</span>
          </div>
        </div>
        <nav className="dash-side-nav" aria-label="Dashboard sections">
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
                {verifiedHuman ? `✓ ${SEAL_STATE_LABELS.verifiedHuman}` : SEAL_STATE_LABELS.notVerified}
              </span>
              <span className="mono">{scorePct} / 100</span>
            </div>
          ) : verification ? (
            <div className="dash-side-status">
              <span className="state-pill">
                {verification.state === "account"
                  ? SEAL_STATE_LABELS.accountVerified
                  : verification.state === "human-check-passed"
                    ? SEAL_STATE_LABELS.basicVerified
                    : verification.state === "wallet-linked"
                      ? SEAL_STATE_LABELS.walletLinked
                      : verification.state === "community-verified"
                        ? SEAL_STATE_LABELS.communityVerified
                        : SEAL_STATE_LABELS.verifiedHuman}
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
            Sign Out
          </button>
        </div>
      </aside>

      <div className="dash-main">
        <div className="dash-head dash-head-compact">
          <div>
            <span className="eyebrow dash-eyebrow">Spiral ID — Dashboard</span>
            <h1>
              {pass
                ? verifiedHuman
                  ? "Welcome back, human."
                  : "Almost there."
                : verification?.state === "human-check-passed"
                  ? "Basic Verified."
                  : verification?.state === "wallet-linked"
                    ? "Almost there."
                    : "Choose how to verify."}
            </h1>
            <p className="dash-sub">
              {pass
                ? verifiedHuman
                  ? "Your seal is active. Manage your pass, score and sharing below."
                  : "Your pass exists — now earn the Verified Human seal."
                : verification?.state === "human-check-passed"
                  ? "Your account passed the human check. Issue a Basic Verified credential below, or link a wallet toward the Verified Human seal."
                  : verification?.state === "wallet-linked"
                    ? "Your wallet is linked — verify once to create your Spiral Pass."
                    : "You're signed in. Pick a verification path — no wallet needed."}
            </p>
          </div>
          <span className="dash-head-bell">
            <NotificationsBell items={notifications} onNavigate={goToSection} />
          </span>
        </div>

        {notice ? (
          <p className="status status-ok dash-status" aria-live="polite">{notice}</p>
        ) : null}
        {error ? (
          <p className="status status-error dash-status" role="alert">{error}</p>
        ) : null}

      {!pass ? (
        <>
        <section id="overview" hidden={activeSection !== "overview"} tabIndex={-1} className="card empty-state dash-empty dash-empty-premium dash-section">
          <Image src="/logo.png" alt="" width={84} height={125} />
          {verification?.state === "human-check-passed" ? (
            <>
              <h2 className="dash-empty-title">Basic Verified</h2>
              <p>
                Your signed-in account passed the human check
                {verification.humanCheckExpiresAt
                  ? ` — valid until ${formatDate(verification.humanCheckExpiresAt)}`
                  : ""}. That is what Basic Verified means: an authenticated
                account plus a passed antibot check. It is not the Verified
                Human seal and never implies a unique identity — the seal
                needs a wallet, 50+ points, and a wallet active 90+ days.
              </p>
              <div className="dash-row dash-keys" style={{ textAlign: "left", width: "100%", maxWidth: 440 }}>
                <h3>Signed Basic Verified credential</h3>
                <p className="dash-row-note">
                  Prove the basic level to one community without revealing
                  anything else. The community verifies the signature
                  offline. It dies when your human check expires.
                </p>
                {basicCredential ? (
                  <div className="dash-new-key" role="alert">
                    <p>
                      <strong>Your Basic Verified credential</strong> — share
                      it with that community only.
                    </p>
                    <code className="dash-new-key-value">{basicCredential}</code>
                    <div className="dash-row-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => copyText(basicCredential, "basic-credential", "Basic Verified credential copied.")}
                      >
                        {copied === "basic-credential" ? "Copied ✓" : "Copy Credential"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setBasicCredential(null)}
                      >
                        Done
                      </button>
                    </div>
                  </div>
                ) : null}
                <label htmlFor="basic-credential-audience">Audience</label>
                <div className="dash-handle-controls dash-key-create">
                  <input
                    id="basic-credential-audience"
                    value={basicCredentialAudience}
                    onChange={(e) => setBasicCredentialAudience(e.target.value)}
                    placeholder="Audience — e.g. my-discord"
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
                    Issue Credential
                  </button>
                </div>
              </div>
              <div className="btn-row">
                <Link className="btn btn-outline" href={`${verifyHref.includes("?") ? `${verifyHref}&mode=link-wallet` : "/verify?mode=link-wallet"}`}>
                  Link a Wallet (optional)
                </Link>
              </div>
              <p className="dash-row-note">
                Linking a wallet is optional — it adds on-chain evidence
                toward the Verified Human seal.
              </p>
            </>
          ) : verification?.state === "wallet-linked" ? (
            <>
              <h2 className="dash-empty-title">Your wallet is linked</h2>
              <p>Verify once to create your Spiral Pass and compute your score.</p>
              <div className="btn-row">
                <Link className="btn btn-primary" href={verifyHref}>
                  Get Verified
                </Link>
              </div>
            </>
          ) : (
            <>
              <p>
                You&apos;re signed in. A human check takes a minute and needs
                no wallet; linking a wallet adds your on-chain history as
                evidence; Discord works without a wallet too.
              </p>
              <div className="btn-row">
                <Link className="btn btn-primary" href={verifyHref}>
                  Take the Human Check
                </Link>
                <Link className="btn btn-outline" href={`${verifyHref.includes("?") ? `${verifyHref}&mode=link-wallet` : "/verify?mode=link-wallet"}`}>
                  Link a Wallet
                </Link>
                <Link className="btn btn-outline" href="/discord">
                  Verify with Discord
                </Link>
              </div>
              <p className="dash-row-note">
                Passing the human check is one piece of evidence. It does not
                by itself prove you are human.
              </p>
            </>
          )}
        </section>

        {/* No pass yet: the other four panels still exist, so every menu
            item opens something. Before this fix only #overview was
            rendered without a pass, so Pass / Score / Devs / Security
            changed the nav highlight and nothing else — the menus
            looked dead. */}
        <section id="spiral-pass" hidden={activeSection !== "spiral-pass"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="spiral-pass-title">
          <div className="dash-card-head">
            <div><span className="eyebrow dash-panel-eyebrow">01 — Your proof</span><h2 id="spiral-pass-title">Spiral Pass</h2></div>
            <span className="badge">No pass yet</span>
          </div>
          <p className="dash-row-note dash-breakdown-intro">
            Your Spiral Pass is created when you verify — it holds your seal
            and score, and you choose a handle and whether it is public.
            Until then there is nothing to share.
          </p>
          <div className="btn-row">
            <Link className="btn btn-primary" href={verifyHref}>
              Take the Human Check
            </Link>
            <Link className="btn btn-outline" href={`${verifyHref.includes("?") ? `${verifyHref}&mode=link-wallet` : "/verify?mode=link-wallet"}`}>
              Link a Wallet
            </Link>
          </div>
        </section>

        <section id="score" hidden={activeSection !== "score"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="score-title">
          <div className="dash-card-head">
            <div><span className="eyebrow dash-panel-eyebrow">02 — The mechanism</span><h2 id="score-title">Score breakdown</h2></div>
            <span className="badge">No score yet</span>
          </div>
          <p className="dash-row-note dash-breakdown-intro">
            The score is computed on the server from real on-chain activity
            once you link a wallet. Caps per network stop farming; testnet
            is worth little. The score is one part of the Verified Human
            seal — it also needs a fresh human check and a wallet active
            90+ days.
          </p>
          <dl className="pass-facts dash-facts">
            <div>
              <dt>Seal threshold</dt>
              <dd>50 / 100 points + human check + 90-day wallet</dd>
            </div>
            <div>
              <dt>Still needed</dt>
              <dd>A linked wallet — start on the Verify page.</dd>
            </div>
          </dl>
          <div className="btn-row">
            <Link className="btn btn-primary" href={`${verifyHref.includes("?") ? `${verifyHref}&mode=link-wallet` : "/verify?mode=link-wallet"}`}>
              Link a Wallet
            </Link>
            <Link className="btn btn-outline" href={verifyHref}>
              Take the Human Check
            </Link>
          </div>
        </section>

        <section id="developers" hidden={activeSection !== "developers"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="developers-title">
          <div className="dash-card-head">
            <div><span className="eyebrow dash-panel-eyebrow">03 — For communities</span><h2 id="developers-title">For developers</h2></div>
            <Link className="dash-card-link" href={DOCS_URL}>Docs →</Link>
          </div>
          <p className="dash-row-note dash-breakdown-intro">
            API keys and the signed seal credential need a Spiral Pass —
            they prove things about a pass, and there is no pass here yet.
            If you passed the human check, issue a Basic Verified
            credential from Overview instead: it proves only that your
            account passed the check, to one community.
          </p>
          <div className="btn-row">
            <Link className="btn btn-primary" href={verifyHref}>
              Verify to Create Your Pass
            </Link>
            <Link className="btn btn-ghost btn-sm" href="/trust">
              How it works
            </Link>
          </div>
        </section>

        <section id="security" hidden={activeSection !== "security"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="security-title">
          <div className="dash-card-head">
            <div><span className="eyebrow dash-panel-eyebrow">04 — No password to leak</span><h2 id="security-title">Security</h2></div>
            <Link className="dash-card-link" href="/trust">Trust →</Link>
          </div>
          <dl className="pass-facts dash-facts">
            <div>
              <dt>Sign-in method</dt>
              <dd>
                {sessionMethods.length > 0
                  ? sessionMethods
                      .map((m) =>
                        m === "wallet"
                          ? "Wallet signature"
                          : m === "google"
                            ? "Google"
                            : m === "passkey"
                              ? "Passkey"
                              : m === "recovery"
                                ? "Recovery code"
                                : m,
                      )
                      .join(", ")
                  : "Google"}
              </dd>
            </div>
            <div>
              <dt>Session started</dt>
              <dd>{sessionSince ?? "—"}</dd>
            </div>
            <div>
              <dt>Session expires</dt>
              <dd>{sessionExpires ?? "—"}</dd>
            </div>
          </dl>
          <p className="dash-row-note">
            No password, document or biometrics — your sign-in method is
            the key. Current state only; no activity history is recorded.
          </p>
          <button
            type="button"
            className="btn btn-ghost btn-sm dash-signout"
            disabled={busy !== null}
            onClick={signOut}
          >
            {busy === "logout" ? <span className="spinner" aria-hidden="true" /> : null}
            Sign Out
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
                {verifiedHuman ? `✓ ${SEAL_STATE_LABELS.verifiedHuman}` : SEAL_STATE_LABELS.notVerified}
              </span>
              <div className="dash-threshold" aria-hidden="true">
                <div className="dash-threshold-track">
                  <div className="dash-threshold-fill" style={{ width: `${scorePct}%` }} />
                  <span className="dash-threshold-mark" />
                </div>
                <div className="dash-threshold-labels mono"><span>0</span><span>seal 50</span><span>100</span></div>
              </div>
            </div>
            <div className="dash-overview-main">
              <h2 id="overview-title">
                {verifiedHuman
                  ? "Your Verified Human seal is active."
                  : `Score ${scorePct} of 100 — the seal starts at 50.`}
              </h2>
              <p>
                {verifiedHuman
                  ? "Share your Spiral Pass anywhere a human needs to stand behind the wallet."
                  : pass.isVerified
                    ? `Your wallet score is 50+, but the seal also needs ${missingLabels.join(" and ") || "a fresh human check"}. See Score for what's missing.`
                    : `You need ${pointsMissing} more point${pointsMissing === 1 ? "" : "s"} — mainnet activity counts most. See Score.`}
              </p>
              {verification?.grandfathered ? (
                <p className="dash-row-note">
                  Your seal is from on-chain activity alone. At your next
                  revalidation
                  {verification.grandfatheredUntil
                    ? ` (${formatDate(verification.grandfatheredUntil)})`
                    : ""}, a fresh human check is required to keep it.
                </p>
              ) : null}
              <dl className="dash-facts-row">
                <div>
                  <dt>Wallet</dt>
                  <dd><code>{masked}</code></dd>
                </div>
                <div>
                  <dt>Active networks</dt>
                  <dd>{pass.activeNetworks ?? "—"} mainnet{(pass.activeNetworks ?? 0) === 1 ? "" : "s"}</dd>
                </div>
                <div>
                  <dt>Transactions counted</dt>
                  <dd>{txCount === null ? "—" : txCount}</dd>
                </div>
                <div>
                  <dt>Last checked</dt>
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
                Recheck Score
              </button>
              <Link className="btn btn-outline btn-sm" href={passPath ?? "/pass"}>
                {pass.isPublic ? "View Public Pass" : "Preview Pass (private)"}
              </Link>
            </div>
          </section>

          {/* 2 · Spiral Pass */}
          <section id="spiral-pass" hidden={activeSection !== "spiral-pass"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="spiral-pass-title">
              <div className="dash-card-head">
                <div><span className="eyebrow dash-panel-eyebrow">01 — Your proof</span><h2 id="spiral-pass-title">Spiral Pass</h2></div>
                <span className="badge">{pass.isPublic ? "Public" : "Private"}</span>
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
                    {verifiedHuman ? "✓ Verified Human" : "Not Verified Yet"}
                  </p>
                  <p className="mono dash-preview-link">
                    {shareUrl?.replace("https://www.", "")}
                  </p>
                  <p className="dash-row-note">
                    Score {scorePct} / 100 · <code>{masked}</code>
                    {pass.isPublic ? "" : " · only you can see this preview"}
                  </p>
                </div>
                {pass.isPublic && qr ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    className="dash-qr"
                    src={qr}
                    alt={`QR code linking to your Spiral Pass: ${shareUrl}`}
                    width={84}
                    height={84}
                  />
                ) : null}
              </div>

              <ol className="dash-steps" aria-label="Sharing setup">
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
                <label htmlFor="handle">1 · Your handle</label>
                <div className="dash-handle-controls">
                  <div className="input-prefix dash-input-prefix">
                    <span aria-hidden="true">spiralid.com/@</span>
                    <input
                      id="handle"
                      value={handle}
                      onChange={(e) =>
                        setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))
                      }
                      placeholder="yourname"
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
                      update("handle", { handle }, `Handle saved: spiralid.com/@${handle}`)
                    }
                  >
                    {busy === "handle" ? <span className="spinner" aria-hidden="true" /> : null}
                    Save
                  </button>
                </div>
                <div className="dash-handle-foot">
                  <p className="dash-row-note" id="handle-hint">
                    3–24 lowercase letters, numbers or underscores.
                  </p>
                  {pass.handle ? (
                    <button
                      type="button"
                      className="dash-remove"
                      disabled={busy !== null}
                      onClick={() => update("remove", { handle: null }, "Handle removed.")}
                    >
                      {busy === "remove" ? "Removing…" : "Remove handle"}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="dash-row switch-row dash-switch-row">
                <div>
                  <strong>2 · Public pass</strong>
                  <p>
                    {pass.isPublic
                      ? "Anyone with your link can see your seal and score."
                      : "Only you can see your pass. Turn this on to share it."}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={pass.isPublic}
                  aria-label="Make Spiral Pass public"
                  className="switch"
                  disabled={busy !== null}
                  onClick={() =>
                    update(
                      "public",
                      { public: !pass.isPublic },
                      pass.isPublic
                        ? "Your Spiral Pass is now private."
                        : "Your Spiral Pass is public. Share your link!",
                    )
                  }
                />
              </div>

              <div className="dash-row dash-share-row">
                <div className="dash-row-main">
                  <h3>3 · Share</h3>
                  <p className="dash-share-url mono">
                    {shareUrl?.replace("https://www.", "")}
                  </p>
                  <div className="dash-row-actions">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={!pass.isPublic}
                      title={pass.isPublic ? undefined : "Make your pass public first"}
                      onClick={() =>
                        shareUrl && copyText(shareUrl, "link", "Spiral Pass link copied.")
                      }
                    >
                      {copied === "link" ? "Copied ✓" : "Copy Pass Link"}
                    </button>
                    <Link className="btn btn-ghost btn-sm" href={passPath ?? "/pass"}>
                      {pass.isPublic ? "View Pass →" : "Preview (private) →"}
                    </Link>
                  </div>
                  {!pass.isPublic ? (
                    <p className="dash-row-note">Make your pass public to copy and share the link.</p>
                  ) : null}
                </div>
              </div>

              <details className="dash-details">
                <summary>Embed badge</summary>
                <p className="dash-row-note">
                  {pass.isPublic
                    ? "Show your seal on your site or profile:"
                    : "Make your pass public first — the badge only loads for public passes."}
                </p>
                <pre className="dash-code">{badgeSnippet}</pre>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={!pass.isPublic}
                  onClick={() => copyText(badgeSnippet, "badge", "Badge code copied.")}
                >
                  {copied === "badge" ? "Copied ✓" : "Copy Badge Code"}
                </button>
              </details>
            </section>

          {/* 3 · Score breakdown */}
          <section id="score" hidden={activeSection !== "score"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="score-title">
            <div className="dash-card-head">
              <div><span className="eyebrow dash-panel-eyebrow">02 — The mechanism</span><h2 id="score-title">Score breakdown</h2></div>
              <span className="badge">{scorePct} / 100</span>
            </div>
            <p className="dash-row-note dash-breakdown-intro">
              Server-computed from real on-chain activity. Caps per network
              stop farming; testnet is worth little. The score is one part
              of the Verified Human seal — it also needs a fresh human check
              and a wallet active 90+ days.
            </p>
            {breakdown.length === 0 ? (
              <p className="dash-row-note">
                Network signals unavailable right now — your stored score is
                shown above. Recheck in a moment.
              </p>
            ) : (
              <div className="dash-signals">
                {breakdown.map((signal, signalIndex) => (
                  <div className="dash-signal" key={signal.id}>
                    <div className="dash-signal-head">
                      <strong><span className="dash-signal-index mono">0{signalIndex + 1}</span>{signal.label}{signal.testnet ? <span className="badge dash-testnet-badge">Testnet</span> : null}</strong>
                      <span className="mono">
                        {signal.txCount === null
                          ? "unavailable"
                          : `${signal.points} / ${signal.maxPoints} pts`}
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
                        ? "Could not be read just now — it never counts against you."
                        : `${signal.txCount} transaction${signal.txCount === 1 ? "" : "s"} sent${signal.hasBalance ? " · holds a balance" : ""}${signal.testnet ? " · testnet, small weight" : ""}`}
                    </p>
                  </div>
                ))}
                <div className="dash-signal dash-signal-bonus">
                  <div className="dash-signal-head">
                    <strong>Bonuses</strong>
                    <span className="mono">
                      +{(pass.breadthPoints ?? 0) + (pass.balancePoints ?? 0)} pts
                    </span>
                  </div>
                  <p className="dash-row-note">
                    Multi-network activity +{pass.breadthPoints ?? 0} pts ·
                    native balances +{pass.balancePoints ?? 0} pts
                  </p>
                </div>
              </div>
            )}
            <dl className="pass-facts dash-facts">
              <div>
                <dt>Seal threshold</dt>
                <dd>50 / 100 points + human check + 90-day wallet</dd>
              </div>
              <div>
                <dt>Still needed</dt>
                <dd>
                  {verifiedHuman
                    ? "Nothing — seal active"
                    : missingLabels.length > 0
                      ? missingLabels.join(", ")
                      : `${pointsMissing} point${pointsMissing === 1 ? "" : "s"}`}
                </dd>
              </div>
              <div>
                <dt>Networks read</dt>
                <dd>
                  {pass.checkedNetworks ?? "—"} / {pass.totalNetworks ?? "—"}
                  {pass.scoreComplete === false ? " · partial, stored score protected" : ""}
                </dd>
              </div>
              <div>
                <dt>Last checked</dt>
                <dd>{lastChecked ?? "—"}</dd>
              </div>
            </dl>
            {!verifiedHuman ? (
              <p className="dash-row-note">
                Next step:{" "}
                {missingLabels.length > 0
                  ? `${missingLabels.join(", ")} — start on the Verify page.`
                  : "mainnet activity (Ethereum weighs most), then Recheck Score."}
              </p>
            ) : null}
          </section>

              {/* 4 · Developers */}
              <section id="developers" hidden={activeSection !== "developers"} tabIndex={-1} className="card dash-card dash-section dash-panel" aria-labelledby="developers-title">
                <div className="dash-card-head">
                  <div><span className="eyebrow dash-panel-eyebrow">03 — For communities</span><h2 id="developers-title">For developers</h2></div>
                  <Link className="dash-card-link" href={DOCS_URL}>Docs →</Link>
                </div>
                <p className="dash-row-note dash-breakdown-intro">
                  Communities and platforms can check this pass with one request
                  {pass.isPublic ? ":" : " once it's public:"}
                </p>
                <div className="dash-code-window">
                  <div className="dash-code-bar"><span className="method">GET</span><span className="mono">/api/verify — check this pass</span></div>
                  <pre className="dash-code">{apiExample}</pre>
                </div>
                <div className="dash-row-actions">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => copyText(apiExample, "api", "API example copied.")}
                  >
                    {copied === "api" ? "Copied ✓" : "Copy Example"}
                  </button>
                  <Link className="btn btn-ghost btn-sm" href="/trust">
                    How it works
                  </Link>
                </div>
                <p className="dash-row-note">
                  Returns seal, score, masked wallet — and the verification
                  evidence behind the seal. Private passes
                  return 404. Limit: 60/min without a key, 600/min with one.
                </p>

                <div className="dash-row dash-keys">
                  <h3>API keys</h3>
                  <p className="dash-row-note">
                    For your community or platform. Keys are stored only as a
                    hash and shown in full exactly once, at creation.
                  </p>
                  {newKey ? (
                    <div className="dash-new-key" role="alert">
                      <p>
                        <strong>Copy your new key now</strong> — for security it
                        won&apos;t be shown again.
                      </p>
                      <code className="dash-new-key-value">{newKey}</code>
                      <div className="dash-row-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => copyText(newKey, "newkey", "API key copied.")}
                        >
                          {copied === "newkey" ? "Copied ✓" : "Copy Key"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setNewKey(null)}
                        >
                          I saved it
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <label htmlFor="api-key-name">Key name</label>
                  <div className="dash-handle-controls dash-key-create">
                    <input
                      id="api-key-name"
                      value={keyName}
                      onChange={(e) => setKeyName(e.target.value)}
                      placeholder="Key name — e.g. Discord bot"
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
                      Create Key
                    </button>
                  </div>
                  {apiKeys === null ? (
                    <p className="dash-row-note">Loading your keys…</p>
                  ) : apiKeys.length === 0 ? (
                    <p className="dash-row-note">No API keys yet.</p>
                  ) : (
                    <ul className="dash-key-list">
                      {apiKeys.map((key) => (
                        <li key={key.id} className={key.revokedAt ? "revoked" : undefined}>
                          <div className="dash-key-main">
                            <strong>{key.name}</strong>
                            <code>{key.prefix}…</code>
                            <span className="dash-row-note">
                              Created {formatDate(key.createdAt) ?? "—"} ·{" "}
                              {key.useCount} use{key.useCount === 1 ? "" : "s"}
                              {key.lastUsedAt
                                ? ` · last used ${formatDate(key.lastUsedAt)}`
                                : " · never used"}
                              {key.revokedAt ? " · revoked" : ""}
                            </span>
                          </div>
                          {!key.revokedAt ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              disabled={busy !== null}
                              onClick={() => revokeKey(key.id)}
                            >
                              Revoke
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="dash-row dash-keys">
                  <h3>Signed credential</h3>
                  <p className="dash-row-note">
                    Prove your seal to one community without revealing your
                    wallet, handle or exact score. The community verifies the
                    signature offline — no call back to Spiral ID. Valid 30
                    days; name the audience so credentials can&apos;t be
                    linked across communities.
                  </p>
                  {credential ? (
                    <div className="dash-new-key" role="alert">
                      <p>
                        <strong>Your signed credential</strong> — share it
                        with that community only.
                      </p>
                      <code className="dash-new-key-value">{credential}</code>
                      <div className="dash-row-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => copyText(credential, "credential", "Credential copied.")}
                        >
                          {copied === "credential" ? "Copied ✓" : "Copy Credential"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setCredential(null)}
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <label htmlFor="credential-audience">Audience</label>
                  <div className="dash-handle-controls dash-key-create">
                    <input
                      id="credential-audience"
                      value={credentialAudience}
                      onChange={(e) => setCredentialAudience(e.target.value)}
                      placeholder="Audience — e.g. my-discord"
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
                      Issue Credential
                    </button>
                  </div>
                </div>
                <div className="dash-row dash-keys">
                  <h3>Zero-knowledge proof</h3>
                  <p className="dash-row-note">
                    Real Groth16 proof: prove you hold the Verified Human
                    seal to one community without revealing your wallet,
                    handle or exact score. The secret is generated in your
                    browser and never leaves it; only the commitment is
                    registered with us for 30 days. Verifying a proof uses
                    it once for that community. Setup: single-operator
                    local ceremony — see Trust for the honest caveat.
                  </p>
                  {!verifiedHuman ? (
                    <p className="dash-row-note">Needs the Verified Human seal — score 50+, a fresh human check, and a wallet active 90+ days.</p>
                  ) : (
                    <>
                      {zkSecret ? (
                        <div className="dash-new-key" role="alert">
                          <p>
                            <strong>Your ZK secret</strong> — save it. Anyone
                            holding it can prove with your commitment until it
                            expires.
                          </p>
                          <code className="dash-new-key-value">{zkSecret}</code>
                          <div className="dash-row-actions">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => copyText(zkSecret, "zk-secret", "ZK secret copied.")}
                            >
                              {copied === "zk-secret" ? "Copied ✓" : "Copy Secret"}
                            </button>
                          </div>
                          {zkCommitment ? (
                            <p>
                              <strong>Commitment</strong>{" "}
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
                          {zkCommitment ? "Rotate ZK Commitment" : "Create ZK Commitment"}
                        </button>
                      </div>
                      {zkCommitment ? (
                        <>
                          <label htmlFor="zk-audience">Audience</label>
                          <div className="dash-handle-controls dash-key-create">
                            <input
                              id="zk-audience"
                              value={zkAudience}
                              onChange={(e) => setZkAudience(e.target.value)}
                              placeholder="Audience — e.g. my-discord"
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
                              Prove &amp; Verify
                            </button>
                          </div>
                          {zkVerified ? (
                            <p className="dash-row-note">✓ Proof verified for this audience — nullifier recorded, so this proof can&apos;t be reused there.</p>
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
                  <div><span className="eyebrow dash-panel-eyebrow">04 — No password to leak</span><h2 id="security-title">Security</h2></div>
                  <Link className="dash-card-link" href="/trust">Trust →</Link>
                </div>
                <dl className="pass-facts dash-facts">
                  <div>
                    <dt>Sign-in method</dt>
                    <dd>
                      {sessionMethods.length > 0
                        ? sessionMethods
                            .map((m) =>
                              m === "wallet"
                                ? "Wallet signature"
                                : m === "google"
                                  ? "Google"
                                  : m === "passkey"
                                    ? "Passkey"
                                    : m === "recovery"
                                      ? "Recovery code"
                                      : m,
                            )
                            .join(", ")
                        : "Wallet signature"}
                    </dd>
                  </div>
                  <div>
                    <dt>Session started</dt>
                    <dd>{sessionSince ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>Session expires</dt>
                    <dd>{sessionExpires ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>Pass created</dt>
                    <dd>{memberSince ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>Pass ID</dt>
                    <dd className="dash-pass-id">
                      <code>{maskPassId(pass.id)}</code>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm dash-copy-id"
                        aria-label="Copy full Pass ID"
                        onClick={() => copyPassId(pass.id)}
                      >
                        {copied === "pass-id" ? "Copied ✓" : "Copy"}
                      </button>
                    </dd>
                  </div>
                </dl>
                <p className="dash-row-note">
                  No password, document or biometrics — your wallet
                  signature is the key. Current state only; no activity
                  history is recorded.
                </p>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm dash-signout"
                  disabled={busy !== null}
                  onClick={signOut}
                >
                  {busy === "logout" ? <span className="spinner" aria-hidden="true" /> : null}
                  Sign Out
                </button>
              </section>
        </>
      )}
      </div>
      </div>
      {/* Mobile bottom tab bar (≤960px): the five panels, app-style.
          Desktop keeps the sidebar; this nav is display:none there. */}
      <nav className="dash-tabbar" aria-label="Dashboard sections">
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
