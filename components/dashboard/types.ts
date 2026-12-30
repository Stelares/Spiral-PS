import type { Dictionary, Locale } from "@/lib/i18n";

export interface NetworkSignal {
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

export interface PassInfo {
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

export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  useCount: number;
  revokedAt: string | null;
}

export interface LinkedAccountInfo {
  provider: string;
  display: string | null;
  createdAt: string;
}

export interface PasskeyInfo {
  id: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export type SectionId = "overview" | "spiral-pass" | "score" | "developers" | "security";

export type BusyAction =
  | "public"
  | "handle"
  | "remove"
  | "logout"
  | "recheck"
  | "api-key"
  | "credential"
  | "basic-credential"
  | "zk"
  | null;

/** What every dashboard section needs from the shell. */
export interface DashTools {
  dict: Dictionary;
  locale: Locale;
  busy: BusyAction;
  /** Key of the last copied value, for two seconds. */
  copied: string | null;
  /** Without `failed`, a blocked clipboard shows the text itself to be copied by hand. */
  copyText: (text: string, key: string, done: string, failed?: string) => Promise<void>;
  /** Runs one action at a time; a returned string becomes the notice. */
  run: (
    action: Exclude<BusyAction, null>,
    work: () => Promise<string>,
    fallbackError: string,
  ) => Promise<void>;
  showError: (message: string) => void;
  formatDate: (value: string | number | null | undefined) => string | null;
  /** Same-site path in the visitor's language. */
  path: (path: string) => string;
}
