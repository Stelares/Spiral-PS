import type { EthereumProvider } from "@/lib/wallet-sign";

export type { EthereumProvider } from "@/lib/wallet-sign";

/**
 * Wallet detection + dedupe (EIP-6963 announcements + window.ethereum).
 *
 * Root cause of the duplicate-MetaMask bug (2026-12-18, Dev's screenshot):
 * `discoverWallets` in VerifyFlow deduped only by provider *object*
 * identity (a Map keyed by the provider object). The same wallet can
 * surface through two different objects:
 *
 *  - MetaMask announces itself via EIP-6963 (`eip6963:announceProvider`,
 *    rdns `io.metamask`) with one provider object, and
 *  - MetaMask *also* injects `window.ethereum`, which in Dev's browser
 *    is a different provider object (a wrapper/proxy) carrying the
 *    same `isMetaMask` flag.
 *
 * Object identity said "two providers", so the page rendered two
 * identical "Verify with MetaMask" buttons and counted "3 wallets
 * detected". The same happens for any wallet that injects both ways.
 *
 * The fix dedupes by provider *identity*, not object:
 *   1. EIP-6963 `rdns` (normalized) when present — the strongest key.
 *   2. The well-known rdns implied by the provider flags
 *      (`isMetaMask` -> `io.metamask`, `isPhantom` -> `app.phantom`),
 *      so a flag-only `window.ethereum` entry merges with the
 *      EIP-6963 entry for the same wallet.
 *   3. Otherwise, object identity within one discovery pass — two
 *      entries that carry no rdns and no flags stay distinct, and get
 *      disambiguated labels instead of two identical buttons.
 *
 * Pure functions (no window access) so the logic is unit-testable in
 * Node; the browser glue lives in `discoverWallets` in VerifyFlow.
 */

export interface DetectedWalletEntry {
  /** Display name from the EIP-6963 announcement or the provider flags. */
  name: string;
  provider: EthereumProvider;
  /** EIP-6963 reverse-domain identifier, e.g. "io.metamask". */
  rdns?: string;
}

export interface WalletOption {
  /** Display label — disambiguated when two wallets share a name. */
  name: string;
  provider: EthereumProvider;
  /** Stable identity key (rdns or generated); safe as a React key. */
  key: string;
}

/** Well-known rdns for wallets that only expose a flag on window.ethereum. */
const FLAG_RDNS: Array<[flag: "isMetaMask" | "isPhantom", rdns: string]> = [
  ["isMetaMask", "io.metamask"],
  ["isPhantom", "app.phantom"],
];

/**
 * Known rdns variants that identify the same wallet as their canonical
 * rdns. The MetaMask in-app browser announces EIP-6963 with rdns
 * `io.metamask.mobile` (its registered rdns — wagmi's `metaMask()`
 * connector lists `['io.metamask', 'io.metamask.mobile']` for the same
 * wallet; see wagmi issue #4404), while `window.ethereum` with the
 * `isMetaMask` flag maps to `io.metamask`. Without this alias the two
 * entries get different identity keys and render "MetaMask" and
 * "MetaMask (2)". Only add entries here with equivalent vendor
 * evidence; never merge by display name alone.
 */
const RDNS_ALIASES: Record<string, string> = {
  "io.metamask.mobile": "io.metamask",
};

function nameFromFlags(provider: EthereumProvider): string {
  if (provider.isMetaMask) return "MetaMask";
  if (provider.isPhantom) return "Phantom";
  return "Browser Wallet";
}

/** Canonical identity key for one detected entry, or null when unknowable. */
function identityKey(
  entry: DetectedWalletEntry,
  objectIds: Map<EthereumProvider, number>,
): string {
  const rawRdns = entry.rdns?.trim().toLowerCase();
  const rdns = rawRdns ? (RDNS_ALIASES[rawRdns] ?? rawRdns) : undefined;
  if (rdns) return `rdns:${rdns}`;
  for (const [flag, known] of FLAG_RDNS) {
    if (entry.provider[flag]) return `rdns:${known}`;
  }
  let id = objectIds.get(entry.provider);
  if (id === undefined) {
    id = objectIds.size;
    objectIds.set(entry.provider, id);
  }
  return `obj:${id}`;
}

/**
 * Merge duplicate detections of the same wallet into one option.
 * Entries are expected with EIP-6963 announcements first and the
 * window.ethereum fallback last, so the announcement's name wins.
 * Two genuinely different wallets that share a display name keep
 * separate options, but their labels are made distinct
 * ("MetaMask", "MetaMask (2)") — never two identical buttons.
 */
export function dedupeWalletOptions(entries: DetectedWalletEntry[]): WalletOption[] {
  const objectIds = new Map<EthereumProvider, number>();
  const byKey = new Map<string, WalletOption>();
  for (const entry of entries) {
    const key = identityKey(entry, objectIds);
    const existing = byKey.get(key);
    if (existing) continue;
    const name = entry.name.trim() || nameFromFlags(entry.provider);
    byKey.set(key, { name, provider: entry.provider, key });
  }
  const options = [...byKey.values()];
  const nameCounts = new Map<string, number>();
  for (const option of options) {
    const seen = nameCounts.get(option.name) ?? 0;
    nameCounts.set(option.name, seen + 1);
    if (seen > 0) option.name = `${option.name} (${seen + 1})`;
  }
  return options;
}

/** Display name for a raw injected provider (window.ethereum fallback). */
export function fallbackWalletName(provider: EthereumProvider): string {
  return nameFromFlags(provider);
}
