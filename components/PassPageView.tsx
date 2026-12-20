import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import PassCard from "./PassCard";
import { NO_DOCS_BIOMETRICS, WITHOUT_DOCS_BIOMETRICS } from "@/lib/copy";
import { getPass, passAssetPath, passUrl, SITE_URL } from "@/lib/pass";
import { scoreToPct } from "@/lib/score";
import { getVerificationStateForWalletAddress } from "@/lib/verification";
import { getSession } from "@/lib/session";
import { APP_URL } from "@/lib/subdomains";

/** Metadata for a Spiral Pass page, shared by /p/<code>, /@handle and the
 *  legacy /pass/<id> route. Canonical URL is always the short link.
 *  P1: the "Verified Human" title follows the verification state
 *  (lib/verification.ts), not the wallet score alone. */
export async function passMetadata(idOrCode: string): Promise<Metadata> {
  const pass = await getPass(idOrCode).catch(() => null);
  if (!pass || (!pass.isPublic && !pass.demo)) {
    return { title: "Spiral Pass", description: "Proof of humanity, verified with Spiral ID.", robots: { index: false } };
  }
  const scorePct = scoreToPct(pass.score);
  const verifiedHuman = pass.demo
    ? pass.isVerified
    : pass.ownerAddress
      ? (await getVerificationStateForWalletAddress(pass.ownerAddress).catch(() => null))?.verifiedHuman ?? false
      : false;
  const title = verifiedHuman ? "Verified Human — Spiral Pass" : "Spiral Pass";
  const description = verifiedHuman
    ? `Verified human with a humanity score of ${scorePct}/100. Proof of humanity, ${WITHOUT_DOCS_BIOMETRICS}.`
    : "Proof of humanity, verified with Spiral ID.";
  const ogImage = `${SITE_URL}${passAssetPath(pass)}/opengraph-image?v=2`;
  return {
    title,
    description,
    alternates: { canonical: passUrl(pass) },
    openGraph: {
      title,
      description,
      url: passUrl(pass),
      siteName: "Spiral ID",
      type: "profile",
      images: [{ url: ogImage, width: 1200, height: 630, alt: "Spiral ID logo — Spiral Pass" }],
    },
    twitter: { card: "summary_large_image", title, description, images: [ogImage] },
  };
}

/** The Spiral Pass page itself. Private passes 404 for everyone except the
 *  signed-in owner (private preview), on every route shape. */
export default async function PassPageView({ idOrCode }: { idOrCode: string }) {
  const pass = await getPass(idOrCode).catch(() => null);
  if (!pass) notFound();

  let privatePreview = false;
  if (!pass.isPublic) {
    const session = await getSession().catch(() => null);
    if (!session || !pass.ownerAddress || session.address !== pass.ownerAddress) notFound();
    privatePreview = true;
  }
  const verifiedHuman = pass.demo
    ? pass.isVerified
    : pass.ownerAddress
      ? (await getVerificationStateForWalletAddress(pass.ownerAddress).catch(() => null))?.verifiedHuman ?? false
      : false;

  return (
    <div className="wrap page signature-page pass-page">
      <div className="page-hero page-hero-left pass-page-hero rise">
        <span className="eyebrow">Spiral Pass</span>
        <h1>{verifiedHuman ? <>Verified <span className="accent">Human</span></> : <>Spiral <span className="accent">Pass</span></>}</h1>
        <p className="lead">Proof of humanity — {NO_DOCS_BIOMETRICS}, no personal data.</p>
      </div>
      <div className="rise rise-1">
        <PassCard pass={pass} privatePreview={privatePreview} />
      </div>
      {privatePreview ? (
        <p className="center">
          This pass is private. Make it public in your <Link href={APP_URL}>dashboard</Link> to share it.
        </p>
      ) : null}
      <div className="btn-row pass-page-actions">
        <Link className="btn btn-primary" href="/verify">Get Verified</Link>
        <Link className="btn btn-outline" href="/pass">About Spiral Pass</Link>
      </div>
    </div>
  );
}
