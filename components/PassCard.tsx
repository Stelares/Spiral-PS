import Image from "next/image";
import Link from "next/link";
import PassActions from "./PassActions";
import ScoreBreakdown from "./ScoreBreakdown";
import ScoreRing from "./ScoreRing";
import { WITHOUT_DOCS_BIOMETRICS } from "@/lib/copy";
import { formatDateShort } from "@/lib/date";
import { passAssetPath, passUrl, SITE_URL, type SpiralPass } from "@/lib/pass";
import { passQrDataUrl } from "@/lib/pass-qr";
import { scoreToPct } from "@/lib/score";
import { SEAL_STATE_LABELS } from "@/lib/seal-copy";
import { getVerificationStateForWalletAddress } from "@/lib/verification";
import { APP_URL } from "@/lib/subdomains";

/** The Spiral Pass card: compact premium card with the spiral seal,
 *  verification state, humanity score, masked wallet, QR code and share
 *  actions. Private previews show no share actions — sharing requires
 *  making the pass public first. Server component.
 *
 *  P1: the seal label names the verification state
 *  (lib/verification.ts) — a 50+ wallet score alone never renders
 *  "Verified Human". */
export default async function PassCard({ pass, privatePreview = false }: { pass: SpiralPass; privatePreview?: boolean }) {
  const url = passUrl(pass);
  const isPublic = pass.isPublic || pass.demo;
  const qr = isPublic ? await passQrDataUrl(pass) : null;
  const scorePct = scoreToPct(pass.score);
  const isSocial = pass.method === "social";
  const verification =
    !isSocial && pass.ownerAddress
      ? await getVerificationStateForWalletAddress(pass.ownerAddress).catch(() => null)
      : null;
  const verifiedHuman = verification?.verifiedHuman ?? (pass.demo ? pass.isVerified : false);
  const sealLabel = isSocial
    ? pass.socialSealed
      ? SEAL_STATE_LABELS.communityVerified
      : SEAL_STATE_LABELS.inProgress
    : verifiedHuman
      ? "Verified" // badge only: the dashboard pill says "✓ Verified Human" instead — divergent on purpose, kept literal
      : verification?.humanCheckPassed
        ? SEAL_STATE_LABELS.humanCheckPassed
        : verification?.walletLinked
          ? SEAL_STATE_LABELS.walletLinked
          : SEAL_STATE_LABELS.inProgress;
  const badgeSnippet = `<a href="${url}"><img src="${SITE_URL}${passAssetPath(pass)}/badge" alt="Spiral Pass" height="28"></a>`;
  const created = pass.createdAt ? formatDateShort(pass.createdAt) : null;

  return (
    <section className="card pass-card" aria-label="Spiral Pass">
      <div className="pass-card-top">
        <span className="pass-card-brand">Spiral Pass</span>
        {pass.demo ? <span className="badge">Demo Pass</span> : null}
        {privatePreview ? <span className="badge">Private Preview</span> : null}
        {!pass.demo && !privatePreview ? (
          <span className="badge">{sealLabel}</span>
        ) : null}
      </div>

      <div className="pass-main">
        <Image className="pass-seal" src="/logo.png" alt="Spiral ID seal" width={110} height={164} priority />
        <div className="pass-main-text">
          {isSocial && pass.socialSealed ? (
            <p className="pass-state">
              <span className="check" aria-hidden="true">✓</span> {SEAL_STATE_LABELS.communityVerified}
            </p>
          ) : verifiedHuman ? (
            <p className="pass-state">
              <span className="check" aria-hidden="true">✓</span> {SEAL_STATE_LABELS.verifiedHuman}
            </p>
          ) : verification?.humanCheckPassed ? (
            <p className="pass-state">{SEAL_STATE_LABELS.humanCheckPassed}</p>
          ) : verification?.walletLinked ? (
            <p className="pass-state">{SEAL_STATE_LABELS.walletLinked}</p>
          ) : (
            <p className="pass-state unverified">{SEAL_STATE_LABELS.notVerified}</p>
          )}
          <p className="pass-sub">
            {isSocial
              ? "Discord account proof, without a wallet — weaker than the wallet seal, and labelled as such."
              : `Proof of humanity, ${WITHOUT_DOCS_BIOMETRICS}.`}
          </p>
          <p className="pass-url">
            <a href={url}>{url.replace("https://www.", "")}</a>
          </p>
        </div>
        <div className="pass-score">
          <ScoreRing score={pass.score} size={84} />
          <div className="pass-threshold">{isSocial ? "Seal at 30 / 40" : "Seal at 50 / 100"}</div>
        </div>
      </div>

      <div className="pass-bar" role="presentation">
        <div className="pass-bar-fill" style={{ width: `${scorePct}%` }} />
      </div>

      <dl className="pass-facts">
        {pass.maskedWallet ? <div><dt>Wallet</dt><dd><code>{pass.maskedWallet}</code></dd></div> : null}
        {isSocial ? <div><dt>Method</dt><dd>Discord — no wallet</dd></div> : null}
        {created ? <div><dt>Member since</dt><dd>{created}</dd></div> : null}
        <div><dt>Visibility</dt><dd>{isPublic ? "Public" : "Private"}</dd></div>
        <div><dt>Score</dt><dd>{scorePct} / 100</dd></div>
      </dl>

      <ScoreBreakdown
        ownerAddress={pass.ownerAddress}
        scorePct={scorePct}
        method={pass.method}
        demo={pass.demo}
      />

      {privatePreview ? (
        <p className="pass-private-note">
          This is a private preview — only you can see it. Make your pass
          public in the <Link href={APP_URL}>dashboard</Link> to share it.
        </p>
      ) : (
        <div className="pass-share">
          {qr ? (
            <span className="pass-qr-wrap">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="pass-qr" src={qr} alt={`QR code linking to this Spiral Pass: ${url}`} width={96} height={96} />
            </span>
          ) : null}
          <div className="pass-share-actions">
            <PassActions url={url} />
          </div>
        </div>
      )}

      {isPublic ? (
        <details className="pass-embed">
          <summary>Embed this badge on your site</summary>
          <p>Show your seal anywhere with this snippet:</p>
          <pre>{badgeSnippet}</pre>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`${passAssetPath(pass)}/badge`} alt="Spiral Pass badge preview" height={28} />
        </details>
      ) : null}
    </section>
  );
}
