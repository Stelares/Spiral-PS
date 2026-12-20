/**
 * Base64url helpers for the browser (C3).
 *
 * Pure: no Buffer, no node imports — safe to import from client
 * components. The server side (lib/connect.ts) keeps its own
 * Buffer/createHash implementation; the client/server split is
 * justified (different runtimes), so only the three client call
 * sites share this module: components/ConnectDemo.tsx,
 * components/PasskeyButtons.tsx and app/connect/callback/page.tsx.
 *
 * Behavior preserved exactly from the code these replace:
 * - bytesToB64url strips trailing "=" (RFC 7636 / WebAuthn style).
 * - b64urlToBytes re-adds the padding before atob.
 * - b64urlDecodeToString decodes the same way the Connect callback
 *   did (atob of the unpadded part) — padding is added first, which
 *   yields the identical string for every valid input.
 */

/** Bytes (ArrayBuffer or Uint8Array) -> unpadded base64url string. */
export function bytesToB64url(data: ArrayBuffer | Uint8Array): string {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Base64url string (padded or not) -> bytes. */
export function b64urlToBytes(value: string): ArrayBuffer {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return bytes.buffer as ArrayBuffer;
}

/** Base64url string (padded or not) -> decoded binary string (atob output). */
export function b64urlDecodeToString(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  return atob(padded);
}

/** SHA-256 of a string, as an unpadded base64url string (PKCE S256). */
export async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return bytesToB64url(new Uint8Array(digest));
}

/** `bytes` random bytes as an unpadded base64url string. */
export function randomB64url(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return bytesToB64url(arr);
}
