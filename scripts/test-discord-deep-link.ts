/** Unit checks for lib/discord-deep-link.ts — run with `bun scripts/test-discord-deep-link.ts`. */
import {
  buildAndroidIntentUrl,
  isAndroidUserAgent,
  isIOSUserAgent,
  isMobileUserAgent,
  shouldInterceptInstallClick,
} from "../lib/discord-deep-link";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra?: string) {
  if (cond) {
    passed++;
    console.log(`  ok ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

const INSTALL =
  "https://discord.com/oauth2/authorize?client_id=1582722872365948940&permissions=268435456&scope=bot+applications.commands";
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

console.log("discord deep links");
check(
  "android intent has package + fallback",
  buildAndroidIntentUrl(INSTALL) ===
    "intent://discord.com/oauth2/authorize?client_id=1582722872365948940&permissions=268435456&scope=bot+applications.commands" +
      "#Intent;scheme=https;package=com.discord;S.browser_fallback_url=" +
      encodeURIComponent(INSTALL) +
      ";end",
  buildAndroidIntentUrl(INSTALL),
);
check("iphone UA is mobile", isMobileUserAgent(IPHONE_UA));
check("iphone UA is iOS", isIOSUserAgent(IPHONE_UA));
check("android UA is mobile + android", isMobileUserAgent(ANDROID_UA) && isAndroidUserAgent(ANDROID_UA));
check("desktop UA is not mobile", !isMobileUserAgent(DESKTOP_UA));
check("iphone UA is not android", !isAndroidUserAgent(IPHONE_UA));
// Regression for the 2026-12-17 iPhone breakage: iOS must NOT be
// intercepted — the button follows the plain https Universal Link, so
// Safari never navigates to a discord:// scheme ("endereço inválido").
check("iOS click is NOT intercepted", !shouldInterceptInstallClick(IPHONE_UA));
check("desktop click is NOT intercepted", !shouldInterceptInstallClick(DESKTOP_UA));
check("android click IS intercepted", shouldInterceptInstallClick(ANDROID_UA));
let threw = false;
try {
  buildAndroidIntentUrl("https://evil.com/oauth2/authorize?client_id=1");
} catch {
  threw = true;
}
check("non-discord URL rejected", threw);
threw = false;
try {
  buildAndroidIntentUrl("http://discord.com/oauth2/authorize?client_id=1");
} catch {
  threw = true;
}
check("non-https URL rejected", threw);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
