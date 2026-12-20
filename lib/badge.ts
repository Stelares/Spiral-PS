import { getPass, SITE_URL } from "./pass";
import { scoreToPct } from "./score";
import { getVerificationStateForWalletAddress } from "./verification";

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c] ?? c);
}

/** Embeddable seal badge (SVG), public passes and demo only.
 *  Served from both /p/<code>/badge and the legacy /pass/<id>/badge.
 *  The label names the verification state (lib/verification.ts) —
 *  a 50+ wallet score alone never renders "Verified Human". */
export async function badgeResponse(idOrCode: string): Promise<Response> {
  const pass = await getPass(idOrCode).catch(() => null);
  if (!pass || (!pass.isPublic && !pass.demo)) {
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });
  }
  const scorePct = scoreToPct(pass.score);
  let label: string;
  if (pass.method === "social" && pass.socialSealed) {
    label = `✓ Community Verified · ${scorePct}`;
  } else if (pass.ownerAddress) {
    const state = await getVerificationStateForWalletAddress(pass.ownerAddress).catch(() => null);
    label = state?.verifiedHuman
      ? `✓ Verified Human · ${scorePct}`
      : state?.humanCheckPassed
        ? `Human Check Passed · ${scorePct}`
        : state?.walletLinked
          ? `Wallet Linked · ${scorePct}`
          : `Spiral Pass · ${scorePct}`;
  } else {
    label = pass.isVerified ? `✓ Verified Human · ${scorePct}` : `Spiral Pass · ${scorePct}`;
  }
  const width = 190 + label.length * 7;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="28" viewBox="0 0 ${width} 28" role="img" aria-label="${escapeXml(label)} — Spiral Pass">
  <rect width="${width}" height="28" rx="14" fill="#000000" stroke="#bef264" stroke-opacity="0.45"/>
  <image href="${SITE_URL}/favicon.png" x="7" y="6" width="16" height="16"/>
  <text x="30" y="19" font-family="-apple-system, Segoe UI, Inter, Roboto, sans-serif" font-size="13" font-weight="700" fill="#bef264">${escapeXml(label)}</text>
</svg>`;
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=300",
    },
  });
}
