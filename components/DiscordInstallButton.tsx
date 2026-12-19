"use client";

import {
  buildAndroidIntentUrl,
  shouldInterceptInstallClick,
} from "@/lib/discord-deep-link";

/**
 * "Add Spiral ID to Discord" — on Android it opens the installed
 * Discord app when possible (intent:// with a built-in https fallback);
 * on iOS and desktop it is the plain https OAuth link, as before.
 *
 * iOS deliberately gets NO custom-scheme navigation: the https URL is
 * Discord's Universal Link, so iOS opens the app by itself when
 * installed and loads the OAuth page in Safari when not. Navigating
 * to `discord://` broke Safari on Dev's iPhone (2026-12-17: "O Safari
 * não pode abrir a página porque o endereço é inválido") and no JS
 * timer fallback can rescue that error dialog.
 */
export default function DiscordInstallButton({
  installUrl,
  label,
  className,
}: {
  installUrl: string;
  label: string;
  className?: string;
}) {
  function onClick(event: React.MouseEvent<HTMLAnchorElement>) {
    if (typeof window === "undefined") return;
    if (!shouldInterceptInstallClick(navigator.userAgent || "")) return;
    // Android only: Chrome opens com.discord, or the https fallback URL.
    event.preventDefault();
    window.location.href = buildAndroidIntentUrl(installUrl);
  }

  return (
    <a className={className} href={installUrl} onClick={onClick}>
      {label}
    </a>
  );
}
