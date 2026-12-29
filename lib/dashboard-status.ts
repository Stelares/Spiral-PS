/**
 * Pure rules behind the dashboard's checklist and "needs attention"
 * list. No I/O and no copy: the component maps these kinds to
 * dictionary strings, and the notification bell reads the same list,
 * so the two can never disagree.
 *
 * Safe to import from client components (type-only imports).
 */
import type { SessionVerificationState } from "./verification";

export type EventStatus = "passed" | "expired" | "revoked";

export interface HumanCheckFacts {
  status: "none" | EventStatus;
  passedAt: string | null;
  expiresAt: string | null;
}

export interface VerificationEvent {
  method: string;
  status: EventStatus;
  passedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

export type AccountStatusPart = "verifications" | "recovery" | "discord" | "zk";

/** Response of GET /api/auth/account-status. */
export interface AccountStatus {
  /** False for a wallet-only session, which has no identity to attach a check or codes to. */
  hasIdentity: boolean;
  humanCheck: HumanCheckFacts | null;
  history: VerificationEvent[];
  recovery: { remaining: number; generatedAt: string | null } | null;
  discord: { kind: "pass" | "identity"; linkedAt: string; activeRoles: number } | null;
  zkCommitment: { expiresAt: string } | null;
  unavailable: AccountStatusPart[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const EXPIRING_SOON_DAYS = 7;
export const FEW_RECOVERY_CODES = 2;
/** Mirrors VERIFIED_HUMAN_MIN_WALLET_AGE_DAYS in lib/score.ts, which
 *  would pull viem into the browser bundle. scripts/test-dashboard-status.ts
 *  fails when the two differ. */
export const SEAL_WALLET_AGE_DAYS = 90;
const SESSION_EXPIRING_MS = 2 * DAY_MS;

export function daysUntil(iso: string | null | undefined, nowMs: number | null): number | null {
  if (!iso || nowMs === null) return null;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : Math.ceil((at - nowMs) / DAY_MS);
}

export type RequirementId = "wallet" | "score" | "human-check" | "wallet-age";
export type RequirementState = "done" | "expiring" | "expired" | "todo" | "unknown";

export interface Requirement {
  id: RequirementId;
  state: RequirementState;
}

/**
 * The four public legs of the Verified Human seal, each from the
 * account's own state. `verification.missing` names only the first
 * missing leg, which is why this reads the fields instead.
 */
export function sealRequirements(
  verification: SessionVerificationState,
  scoreSealed: boolean,
  humanCheck: HumanCheckFacts | null,
  nowMs: number | null,
): Requirement[] {
  const walletRevoked = verification.revokedMethods.includes("wallet");
  const walletOk = verification.walletLinked && !walletRevoked;
  const left = daysUntil(verification.humanCheckExpiresAt, nowMs);
  const check: RequirementState = verification.humanCheckPassed
    ? left !== null && left <= EXPIRING_SOON_DAYS
      ? "expiring"
      : "done"
    : humanCheck?.status === "expired"
      ? "expired"
      : "todo";
  const age: RequirementState = !verification.walletLinked
    ? "todo"
    : verification.walletAgeDays === null
      ? "unknown"
      : verification.walletAgeDays >= SEAL_WALLET_AGE_DAYS
        ? "done"
        : "todo";
  return [
    { id: "wallet", state: walletOk ? "done" : "todo" },
    { id: "score", state: scoreSealed ? "done" : "todo" },
    { id: "human-check", state: check },
    { id: "wallet-age", state: age },
  ];
}

export type AttentionKind =
  | "human-check-expired"
  | "human-check-expiring"
  | "seal-grandfathered"
  | "score-stale"
  | "score-partial"
  | "session-expiring"
  | "recovery-none"
  | "recovery-low"
  | "single-method"
  | "pass-private"
  | "pass-no-handle";

export interface AttentionItem {
  kind: AttentionKind;
  /** "warn" needs action to keep something working; "info" is a suggestion. */
  tone: "warn" | "info";
  date?: string | null;
  count?: number;
}

export interface AttentionInput {
  verification: SessionVerificationState | null;
  /** null while loading or when the read failed: nothing is claimed from it. */
  account: AccountStatus | null;
  linkedMethods: number | null;
  pass: {
    isPublic: boolean;
    handle: string | null;
    needsRevalidation?: boolean;
    scoreComplete?: boolean;
  } | null;
  sessionExpiresAt: number | null;
  nowMs: number | null;
}

/** What the user should look at, most urgent first. */
export function attentionItems(input: AttentionInput): AttentionItem[] {
  const { verification, account, linkedMethods, pass, sessionExpiresAt, nowMs } = input;
  const items: AttentionItem[] = [];

  if (account?.humanCheck?.status === "expired") {
    items.push({ kind: "human-check-expired", tone: "warn", date: account.humanCheck.expiresAt });
  } else if (verification?.humanCheckPassed) {
    const left = daysUntil(verification.humanCheckExpiresAt, nowMs);
    if (left !== null && left <= EXPIRING_SOON_DAYS) {
      items.push({
        kind: "human-check-expiring",
        tone: "warn",
        date: verification.humanCheckExpiresAt,
      });
    }
  }
  // A fresh check already covers the lapse this item warns about.
  if (verification?.grandfathered && !verification.humanCheckPassed) {
    items.push({ kind: "seal-grandfathered", tone: "warn", date: verification.grandfatheredUntil });
  }
  if (pass?.needsRevalidation) items.push({ kind: "score-stale", tone: "warn" });
  if (sessionExpiresAt !== null && nowMs !== null && sessionExpiresAt - nowMs < SESSION_EXPIRING_MS) {
    items.push({
      kind: "session-expiring",
      tone: "warn",
      date: new Date(sessionExpiresAt).toISOString(),
    });
  }
  if (account?.hasIdentity && account.recovery) {
    const { remaining } = account.recovery;
    if (remaining === 0) items.push({ kind: "recovery-none", tone: "warn" });
    else if (remaining <= FEW_RECOVERY_CODES) {
      items.push({ kind: "recovery-low", tone: "warn", count: remaining });
    }
  }
  if (linkedMethods === 1) items.push({ kind: "single-method", tone: "info" });
  if (pass?.scoreComplete === false) items.push({ kind: "score-partial", tone: "info" });
  if (pass && !pass.isPublic) items.push({ kind: "pass-private", tone: "info" });
  else if (pass && !pass.handle) items.push({ kind: "pass-no-handle", tone: "info" });
  return items;
}
