import { passQrDataUrl, passQrUrl } from "@/lib/pass-qr";
import type { SpiralPass } from "@/lib/pass";

/**
 * Reusable verifiable-QR block for a Spiral Pass. Same look as the QR
 * inside PassCard (`.pass-qr-wrap` / `.pass-qr`: black modules on lime)
 * — it only renders the minimal payload from lib/pass-qr.ts, never
 * wallet, score or credential data. Server component.
 */
export default async function PassQrCode({ pass }: { pass: SpiralPass }) {
  const url = passQrUrl(pass);
  const qr = pass.isPublic || pass.demo ? await passQrDataUrl(pass) : null;
  if (!qr) return null;
  return (
    <div className="pass-qr-block">
      <span className="pass-qr-wrap">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="pass-qr" src={qr} alt={`QR code linking to this Spiral Pass: ${url}`} width={96} height={96} />
      </span>
      <p className="pass-qr-caption">Scan to verify this Spiral Pass. The QR opens the public pass page only.</p>
    </div>
  );
}
