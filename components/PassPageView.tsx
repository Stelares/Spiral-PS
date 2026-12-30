import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import PassCard from "./PassCard";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { localizedCanonicalUrl } from "@/lib/i18n";
import { getPass, passAssetPath, passPath, passUrl, SITE_URL } from "@/lib/pass";
import { scoreToPct } from "@/lib/score";
import { getVerificationStateForWalletAddress } from "@/lib/verification";
import { getSession } from "@/lib/session";
import { APP_URL } from "@/lib/subdomains";

/** Metadata for a Spiral Pass page, shared by /p/<code>, /@handle and the
 *  legacy /pass/<id> route. Canonical URL is always the short link.
 *  P1: the "Verified Human" title follows the verification state
 *  (lib/verification.ts), not the wallet score alone. */
export async function passMetadata(idOrCode: string): Promise<Metadata> {
  const dict = await getDictionary();
  const d = dict.passPage;
  const pass = await getPass(idOrCode).catch(() => null);
  if (!pass || (!pass.isPublic && !pass.demo)) {
    return { title: d.metaNotFoundTitle, description: d.metaNotFoundDescription, robots: { index: false } };
  }
  const scorePct = scoreToPct(pass.score);
  const verifiedHuman = pass.demo
    ? pass.isVerified
    : pass.ownerAddress
      ? (await getVerificationStateForWalletAddress(pass.ownerAddress).catch(() => null))?.verifiedHuman ?? false
      : false;
  const title = verifiedHuman ? `${dict.common.verifiedHuman} — Spiral Pass` : "Spiral Pass";
  const description = verifiedHuman
    ? `${d.metaVerifiedA}${scorePct}${d.metaVerifiedB}${dict.common.withoutDocs}${d.metaVerifiedC}`
    : d.metaPlainDescription;
  // Localized OG image: a prefixed pass page (/pt-BR/…, /es/…) points
  // crawlers at the same image route under the prefix, so the proxy
  // rewrite carries x-spiral-locale and the image renders in the page
  // locale. The canonical is locale-aware too (2026-12-28): the PT/ES
  // page canonicalizes to its own prefixed URL and keeps its own
  // image, with hreflang across the three versions.
  const locale = await getLocale();
  const ogImage = `${SITE_URL}${locale === "en" ? "" : `/${locale}`}${passAssetPath(pass)}/opengraph-image?v=2`;
  return {
    title,
    description,
    alternates: {
      canonical: localizedCanonicalUrl(passPath(pass), locale),
      languages: {
        en: passUrl(pass),
        "pt-BR": `${SITE_URL}/pt-BR${passPath(pass)}`,
        es: `${SITE_URL}/es${passPath(pass)}`,
        "x-default": passUrl(pass),
      },
    },
    openGraph: {
      title,
      description,
      url: passUrl(pass),
      siteName: "Spiral ID",
      type: "profile",
      images: [{ url: ogImage, width: 1200, height: 630, alt: d.metaOgAlt }],
    },
    twitter: { card: "summary_large_image", title, description, images: [ogImage] },
  };
}

/** The Spiral Pass page itself. Private passes 404 for everyone except the
 *  signed-in owner (private preview), on every route shape. */
export default async function PassPageView({ idOrCode }: { idOrCode: string }) {
  const dict = await getDictionary();
  const d = dict.passPage;
  const pass = await getPass(idOrCode).catch(() => null);
  if (!pass) notFound();

  const session = pass.ownerAddress ? await getSession().catch(() => null) : null;
  const isOwner = Boolean(session?.address && session.address === pass.ownerAddress);
  if (!pass.isPublic && !isOwner) notFound();
  const privatePreview = !pass.isPublic;
  const verifiedHuman = pass.demo
    ? pass.isVerified
    : pass.ownerAddress
      ? (await getVerificationStateForWalletAddress(pass.ownerAddress).catch(() => null))?.verifiedHuman ?? false
      : false;

  return (
    <div className="wrap page signature-page pass-page">
      <div className="page-hero page-hero-left pass-page-hero rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>{verifiedHuman ? <>{d.verifiedTitleA}<span className="accent">{d.verifiedTitleB}</span></> : <>{d.passTitleA}<span className="accent">{d.passTitleB}</span></>}</h1>
        <p className="lead">{d.leadA}{dict.common.noDocs}{d.leadB}</p>
      </div>
      {/* Private preview is signalled at the top of the page, before
          the card — the note below the card alone is easy to miss
          after the long score breakdown. Same strings, moved up. */}
      {privatePreview ? (
        <p className="pass-private-note pass-page-private">
          {d.privateNoteA}
          <Link href={APP_URL}>{d.dashboardLink}</Link>
          {d.privateNoteB}
        </p>
      ) : null}
      <div className="rise rise-1">
        <PassCard pass={pass} privatePreview={privatePreview} isOwner={isOwner} />
      </div>
      <div className="btn-row pass-page-actions">
        <Link className="btn btn-primary" href="/verify">{dict.common.getVerified}</Link>
        <Link className="btn btn-outline" href="/pass">{d.aboutPass}</Link>
      </div>
    </div>
  );
}
