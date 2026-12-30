import {
  dedupeWalletOptions,
  fallbackWalletName,
  type DetectedWalletEntry,
  type WalletOption,
} from "./wallet-detect";
import type { EthereumProvider } from "./wallet-sign";

interface Eip6963Detail {
  info?: { name?: string; rdns?: string };
  provider?: EthereumProvider;
}

/**
 * Discover every injected wallet (EIP-6963 announcements + window.ethereum).
 * When several wallets are installed, silently picking one is a classic
 * failure: the site talks to a wallet the user isn't looking at, and both
 * "MetaMask" and "Phantom" appear to fail identically. So we list them and
 * let the user choose.
 *
 * Dedupe lives in lib/wallet-detect (by provider identity, not object):
 * the same wallet can surface as both an EIP-6963 announcement and
 * window.ethereum through different objects — deduping by object alone
 * rendered two identical "Verify with MetaMask" buttons (2026-12-18).
 * window.ethereum may also carry a `providers` array (multi-wallet
 * injection); each entry is discovered separately.
 */
export async function discoverWallets(timeoutMs = 1200): Promise<WalletOption[]> {
  if (typeof window === "undefined") return [];
  const entries: DetectedWalletEntry[] = [];
  const onAnnounce = (event: Event) => {
    const detail = (event as CustomEvent<Eip6963Detail>).detail;
    if (detail?.provider) {
      entries.push({
        name: detail.info?.name || "Wallet",
        provider: detail.provider,
        rdns: detail.info?.rdns,
      });
    }
  };
  window.addEventListener("eip6963:announceProvider", onAnnounce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    if (entries.length > 0 && Date.now() > deadline - timeoutMs + 350) break;
  }
  window.removeEventListener("eip6963:announceProvider", onAnnounce);

  const injected = (window as unknown as { ethereum?: EthereumProvider & { providers?: EthereumProvider[] } }).ethereum;
  if (injected) {
    const providers = Array.isArray(injected.providers) && injected.providers.length > 0
      ? injected.providers
      : [injected];
    for (const provider of providers) {
      entries.push({ name: fallbackWalletName(provider), provider });
    }
  }
  return dedupeWalletOptions(entries);
}
