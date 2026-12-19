/**
 * Discord install deep links.
 *
 * Honest limit: no website can *detect* whether the Discord app is
 * installed — browsers deliberately do not expose the list of installed
 * apps.
 *
 *  - iOS: plain https `https://discord.com/oauth2/authorize?...` and
 *    NOTHING else. That URL is Discord's Universal Link: iOS opens the
 *    Discord app by itself when it is installed, and loads the OAuth
 *    page in Safari when it is not. Do NOT navigate to the `discord://`
 *    scheme on iOS: on Dev's iPhone (2026-12-17) Safari showed "O Safari
 *    não pode abrir a página porque o endereço é inválido" instead of
 *    ignoring an unhandled scheme, and the 1.8s https fallback timer
 *    never saved it — the error dialog appeared first. Any
 *    `window.location` to a custom scheme is banned on iOS for this
 *    button.
 *  - Android: an `intent://` URL with `package=com.discord` and a
 *    `browser_fallback_url`. Chrome opens the app when installed and
 *    falls back to the https URL by itself when it is not. The intent
 *    fallback is built into Chrome, not a JS timer, so it cannot show
 *    a Safari-style "invalid address" error.
 *  - Desktop: no deep link at all — the plain https OAuth URL, as before.
 *
 * The https URL stays the anchor's href, so no-JS, long-press/copy
 * and right-click all still work.
 */

export function isMobileUserAgent(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
}

export function isAndroidUserAgent(userAgent: string): boolean {
  return /Android/i.test(userAgent);
}

export function isIOSUserAgent(userAgent: string): boolean {
  return /iPhone|iPad|iPod/i.test(userAgent);
}

/**
 * Only Android gets an intercepted deep link. iOS and desktop follow
 * the plain https href: iOS relies on Discord's Universal Link, and
 * desktop has no app to open.
 */
export function shouldInterceptInstallClick(userAgent: string): boolean {
  return isAndroidUserAgent(userAgent);
}

/** The Discord OAuth authorize URL must stay on discord.com. */
function parseInstallUrl(installUrl: string): URL {
  const url = new URL(installUrl);
  if (url.protocol !== "https:" || url.hostname !== "discord.com") {
    throw new Error("Discord install URL must be https://discord.com/…");
  }
  if (!url.pathname.startsWith("/oauth2/authorize")) {
    throw new Error("Discord install URL must be an oauth2 authorize URL");
  }
  return url;
}

/**
 * Android intent URL. Chrome opens com.discord when installed;
 * otherwise it loads `browser_fallback_url` (the https OAuth URL).
 */
export function buildAndroidIntentUrl(installUrl: string): string {
  const url = parseInstallUrl(installUrl);
  const fallback = encodeURIComponent(installUrl);
  return (
    `intent://${url.host}${url.pathname}${url.search}` +
    `#Intent;scheme=https;package=com.discord;S.browser_fallback_url=${fallback};end`
  );
}
