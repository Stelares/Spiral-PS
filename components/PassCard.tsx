import Image from "next/image";
import Link from "next/link";
import PassActions from "./PassActions";
import ScoreBreakdown from "./ScoreBreakdown";
import ScoreRing from "./ScoreRing";
import { formatDateShortForLocale } from "@/lib/date";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { passAssetPath, passUrl, SITE_URL, type SpiralPass } from "@/lib/pass";
import { passQrDataUrl } from "@/lib/pass-qr";
import { scoreToPct } from "@/lib/score";
import { getVerificationStateForWalletAddress } from "@/lib/verification";
import { APP_URL } from "@/lib/subdomains";

// Same "{name}" placeholder fill as ScoreBreakdown / DashboardClient:
// templates keep word order per language; values are numbers, never copy.
function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce(
    (out, [key, value]) => out.split(`{${key}}`).join(String(value)),
    template,
  );
}

/** The Spiral Pass card: compact premium card with the spiral seal,
 *  verification state, humanity score, masked wallet, QR code and share
 *  actions. Private previews show no share actions — sharing requires
 *  making the pass public first. Server component.
 *
 *  P1: the seal label names the verification state
 *  (lib/verification.ts) — a 50+ wallet score alone never renders
 *  "Verified Human". */
export default async function PassCard({
  pass,
  privatePreview = false,
  isOwner = false,
}: {
  pass: SpiralPass;
  privatePreview?: boolean;
  /** The signed-in viewer owns this pass, checked on the server. */
  isOwner?: boolean;
}) {
  const dict = await getDictionary();
  const locale = await getLocale();
  const d = dict.passCard;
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
      ? dict.common.communityVerified
      : d.inProgress
    : verifiedHuman
      ? d.verifiedBadge // badge only: the dashboard pill says "✓ Verified Human" instead — divergent on purpose, kept literal
      : verification?.humanCheckPassed
        ? d.humanCheckPassed
        : verification?.walletLinked
          ? d.walletLinked
          : d.inProgress;
  const badgeSnippet = `<a href="${url}"><img src="${SITE_URL}${passAssetPath(pass)}/badge" alt="Spiral Pass" height="28"></a>`;
  const created = pass.createdAt ? formatDateShortForLocale(pass.createdAt, locale) : null;

  return (
    <section className="card pass-card" aria-label={d.passAria}>
      <div className="pass-card-top">
        <span className="pass-card-brand">Spiral Pass</span>
        {pass.demo ? <span className="badge">{d.demoBadge}</span> : null}
        {privatePreview ? <span className="badge">{d.privateBadge}</span> : null}
        {!pass.demo && !privatePreview ? (
          <span className="badge">{sealLabel}</span>
        ) : null}
      </div>

      <div className="pass-main">
        <Image className="pass-seal" src="/logo.png" alt="Spiral ID seal" width={110} height={164} priority />
        <div className="pass-main-text">
          {isSocial && pass.socialSealed ? (
            <p className="pass-state">
              <span className="check" aria-hidden="true">✓</span> {dict.common.communityVerified}
            </p>
          ) : verifiedHuman ? (
            <p className="pass-state">
              <span className="check" aria-hidden="true">✓</span> {dict.common.verifiedHuman}
            </p>
          ) : verification?.humanCheckPassed ? (
            <p className="pass-state">{d.humanCheckPassed}</p>
          ) : verification?.walletLinked ? (
            <p className="pass-state">{d.walletLinked}</p>
          ) : (
            <p className="pass-state unverified">{d.notVerified}</p>
          )}
          <p className="pass-sub">
            {isSocial
              ? d.socialSub
              : `${d.passSubA}${dict.common.noDocs}${d.passSubB}`}
          </p>
          <p className="pass-url">
            <a href={url}>{url.replace("https://www.", "")}</a>
          </p>
        </div>
        <div className="pass-score">
          <ScoreRing score={pass.score} size={84} />
          <div className="pass-threshold">{isSocial ? d.sealAtSocial : d.sealAtWallet}</div>
        </div>
      </div>

      {/* Seal bar: a labelled progressbar (not presentation) with a
          visible 50-point tick (.pass-bar-seal::after) — the ring
          alone never says where the seal starts. */}
      <div
        className="pass-bar pass-bar-seal"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={scorePct}
        aria-label={fill(d.scoreBarAria, { n: scorePct })}
      >
        <div className="pass-bar-fill" style={{ width: `${scorePct}%` }} />
      </div>

      <dl className="pass-facts">
        {pass.maskedWallet ? <div><dt>{d.walletLabel}</dt><dd><code>{pass.maskedWallet}</code></dd></div> : null}
        {isSocial ? <div><dt>{d.methodLabel}</dt><dd>{d.methodSocial}</dd></div> : null}
        {created ? <div><dt>{d.memberSince}</dt><dd>{created}</dd></div> : null}
        <div><dt>{d.visibility}</dt><dd>{isPublic ? d.publicLabel : d.privateLabel}</dd></div>
        <div><dt>{d.scoreLabel}</dt><dd>{scorePct} / 100</dd></div>
      </dl>

      <ScoreBreakdown
        ownerAddress={pass.ownerAddress}
        isOwner={isOwner}
        scorePct={scorePct}
        method={pass.method}
        demo={pass.demo}
      />

      {privatePreview ? (
        <p className="pass-private-note">
          {d.privateNoteA}
          <Link href={APP_URL}>{d.dashboardLink}</Link>
          {d.privateNoteB}
        </p>
      ) : (
        <div className="pass-share">
          {qr ? (
            <span className="pass-qr-col">
              <span className="pass-qr-wrap">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="pass-qr" src={qr} alt={`${d.qrAltA}${url}`} width={96} height={96} />
              </span>
              <span className="pass-qr-caption">{d.qrCaption}</span>
            </span>
          ) : null}
          <div className="pass-share-actions">
            <h3 className="pass-share-heading">{d.shareHeading}</h3>
            <PassActions url={url} dict={dict} />
          </div>
        </div>
      )}

      {isPublic ? (
        <details className="pass-embed">
          <summary>{d.embedSummary}</summary>
          <p>{d.embedText}</p>
          <pre>{badgeSnippet}</pre>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`${passAssetPath(pass)}/badge`} alt={d.badgeAlt} height={28} />
        </details>
      ) : null}
    </section>
  );
}
