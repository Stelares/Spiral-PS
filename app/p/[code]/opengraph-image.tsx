import { ImageResponse } from "next/og";
import { getDictionary } from "@/lib/i18n-server";
import { getPass, SITE_URL } from "@/lib/pass";
import { scoreToPct } from "@/lib/score";
import { getVerificationStateForWalletAddress } from "@/lib/verification";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Spiral Pass";

interface Props { params: Promise<{ code: string }> }

export default async function OpenGraphImage({ params }: Props) {
  const { code } = await params;
  // Locale-aware: a crawler fetching /pt-BR/…/opengraph-image (or
  // /es/…) arrives via the proxy rewrite with x-spiral-locale set, so
  // the image renders in the page locale; the unprefixed canonical
  // URL has no header and stays English.
  const dict = await getDictionary();
  const d = dict.passPage;
  const pass = await getPass(code).catch(() => null);
  const visible = pass && (pass.isPublic || pass.demo);
  const scorePct = visible ? scoreToPct(pass.score) : null;
  // P1: the "Verified Human" state follows the verification state,
  // not the wallet score alone (demo keeps its label).
  const verifiedHuman = visible
    ? pass.demo
      ? pass.isVerified
      : pass.ownerAddress
        ? (await getVerificationStateForWalletAddress(pass.ownerAddress).catch(() => null))?.verifiedHuman ?? false
        : false
    : false;
  const state = verifiedHuman ? "Verified Human" : "Spiral Pass";

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 56,
          background:
            "radial-gradient(720px 420px at 50% -80px, rgba(190,242,100,0.16), transparent 65%), linear-gradient(to bottom, #12170a 0%, #000000 520px), #000000",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 52,
            width: "100%",
            height: "100%",
            border: "1px solid rgba(190,242,100,0.35)",
            borderRadius: 40,
            background: "linear-gradient(165deg, #131a0c, #0a0e06 55%)",
            padding: "48px 64px",
          }}
        >
          <img src={`${SITE_URL}/logo.png`} alt="" width={240} height={357} style={{ objectFit: "contain" }} />
          <div style={{ display: "flex", flexDirection: "column", gap: 20, maxWidth: 640 }}>
            <div
              style={{
                display: "flex",
                alignSelf: "flex-start",
                color: "#bef264",
                border: "1px solid rgba(190,242,100,0.35)",
                background: "rgba(190,242,100,0.08)",
                borderRadius: 999,
                padding: "8px 20px",
                fontSize: 24,
                letterSpacing: 4,
              }}
            >
              SPIRAL PASS
            </div>
            <div style={{ fontSize: 72, fontWeight: 800, lineHeight: 1.02, letterSpacing: -2 }}>{state}</div>
            <div style={{ color: "#c9cdd4", fontSize: 30, lineHeight: 1.4 }}>{d.ogTagline}</div>
            {scorePct !== null ? (
              <div style={{ display: "flex", alignItems: "baseline", gap: 18 }}>
                <span style={{ color: "#bef264", fontSize: 96, fontWeight: 800, letterSpacing: -3 }}>{scorePct}</span>
                <span style={{ color: "#9aa1ad", fontSize: 30 }}>{d.ogScoreLabel}</span>
              </div>
            ) : null}
            <div style={{ color: "#bef264", fontSize: 28, fontWeight: 700 }}>
              {visible ? (pass.handle ? `spiralid.com/@${pass.handle}` : pass.shortCode ? `spiralid.com/p/${pass.shortCode}` : "spiralid.com") : "spiralid.com"}
            </div>
          </div>
        </div>
      </div>
    ),
    size,
  );
}
