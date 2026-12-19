/**
 * Device/browser fingerprint for abuse velocity — client side.
 *
 * This is NOT an identity and NOT a MAC address (browsers never expose
 * the MAC). It is a hash of ordinary browser attributes, used only to
 * count how many no-wallet verifications come from one browser in a
 * day. It changes with browser updates, it can be spoofed by anyone
 * who tries, and the server treats it as a weak velocity signal:
 * exceeding the cap blocks the fast path and points at the wallet
 * path, nothing more. Collected in the browser, hashed there, sent as
 * a 64-hex SHA-256; the server rejects any other shape.
 */

export function fingerprintParts(): string[] {
  if (typeof window === "undefined" || typeof navigator === "undefined") return [];
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    userAgentData?: { platform?: string };
  };
  return [
    navigator.userAgent ?? "",
    navigator.language ?? "",
    nav.userAgentData?.platform ?? "",
    `${window.screen?.width ?? 0}x${window.screen?.height ?? 0}x${window.screen?.colorDepth ?? 0}`,
    String(new Date().getTimezoneOffset()),
    String(navigator.hardwareConcurrency ?? 0),
    String(nav.deviceMemory ?? 0),
    String(navigator.maxTouchPoints ?? 0),
  ];
}

/** SHA-256 hex of the joined parts (browser subtle crypto). */
export async function collectFingerprint(): Promise<string | null> {
  try {
    const parts = fingerprintParts();
    if (parts.length === 0 || !window.crypto?.subtle) return null;
    const digest = await window.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(parts.join("|")),
    );
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}
