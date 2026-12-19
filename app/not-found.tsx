import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="wrap not-found signature-page">
      <Image src="/logo.png" alt="" width={200} height={298} priority />
      <p className="code">404</p>
      <h1>Page not <span className="accent">found.</span></h1>
      <p className="lead">
        This page does not exist — but real humans do. Prove you&apos;re one of them.
      </p>
      <div className="btn-row">
        <Link className="btn btn-primary" href="/verify">Get Verified</Link>
        <Link className="btn btn-outline" href="/">Back to Home</Link>
      </div>
    </div>
  );
}
