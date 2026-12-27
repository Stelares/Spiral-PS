import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { localizePath } from "@/lib/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  return { title: `${dict.notFound.titleA}${dict.notFound.titleB}` };
}

export default async function NotFound() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  return (
    <div className="wrap not-found signature-page">
      <Image src="/logo.png" alt="" width={200} height={298} priority />
      <p className="code">404</p>
      <h1>{dict.notFound.titleA}<span className="accent">{dict.notFound.titleB}</span></h1>
      <p className="lead">{dict.notFound.lead}</p>
      <div className="btn-row">
        <Link className="btn btn-primary" href={loc("/verify")}>{dict.common.getVerified}</Link>
        <Link className="btn btn-outline" href={loc("/")}>{dict.common.backToHome}</Link>
      </div>
    </div>
  );
}
