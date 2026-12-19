import QRCode from "qrcode";
import { passUrl, type SpiralPass } from "./pass";

/**
 * Spiral Pass — verifiable QR payload (Roadmap §2).
 *
 * The QR encodes ONLY the canonical public pass URL
 * (spiralid.com/@handle, /p/<code> or /pass/<id>). It carries no wallet
 * address, no exact score, no handle beyond what the public URL already
 * shows, and no credential material. A verifier scans it, opens the
 * public pass page, and checks the seal there — or verifies the signed
 * Ed25519 credential offline via the JWKS (see lib/credential.ts).
 *
 * This module is pure (no DB, no network, no secrets). The QR image
 * itself is rendered with the same `qrcode` options as PassCard so the
 * card visuals do not change.
 */

/** Canonical pass URLs only: exact host, pass path, no query/fragment. */
export const PASS_QR_URL_RE =
  /^https:\/\/www\.spiralid\.com\/(?:@[A-Za-z0-9._-]+|p\/[A-Za-z0-9_-]+|pass\/spiral_[0-9a-f]{32})$/;

/** The minimal QR payload for a pass: its canonical public URL. */
export function passQrUrl(
  pass: Pick<SpiralPass, "id" | "handle"> & { shortCode?: string | null },
): string {
  return passUrl(pass);
}

/**
 * What a QR payload exposes, by data class. For a canonical pass URL
 * this is only the public pass page itself — never wallet, score,
 * credential or private data.
 */
export function qrPayloadExposes(url: string): string[] {
  if (!PASS_QR_URL_RE.test(url)) return ["unrecognized-payload"];
  return ["public-pass-page"];
}

/** Strict validation of a scanned QR payload. */
export function parseQrPayload(
  text: string,
): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = text.trim();
  if (!PASS_QR_URL_RE.test(trimmed)) {
    if (/0x[0-9a-fA-F]{6,}/.test(trimmed)) return { ok: false, reason: "payload-contains-wallet" };
    if (/[?&](score|wallet|address)=/i.test(trimmed)) {
      return { ok: false, reason: "payload-contains-private-param" };
    }
    if (trimmed.includes("#")) return { ok: false, reason: "payload-has-fragment" };
    if (trimmed.includes("?")) return { ok: false, reason: "payload-has-query" };
    return { ok: false, reason: "not-a-spiral-pass-url" };
  }
  return { ok: true, url: trimmed };
}

/** True only for a canonical, minimal Spiral Pass URL payload. */
export function isMinimalQrPayload(text: string): boolean {
  return parseQrPayload(text).ok && qrPayloadExposes(text.trim()).length === 1;
}

/**
 * QR image for a pass, same rendering as PassCard (black modules on
 * lime, 256px). Returns a data URL, or null when rendering fails.
 * Server-side only — callers in client components should receive the
 * data URL as a prop, not import this module.
 */
export async function passQrDataUrl(
  pass: Pick<SpiralPass, "id" | "handle"> & { shortCode?: string | null },
): Promise<string | null> {
  return QRCode.toDataURL(passQrUrl(pass), {
    width: 256,
    margin: 1,
    color: { dark: "#000000", light: "#bef264" },
  }).catch(() => null);
}
