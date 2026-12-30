"use client";

import { useEffect, useRef } from "react";
import type { Dictionary } from "@/lib/i18n";

/** /auth/confirm, set to return to the page the user is on now. */
function confirmHref(): string {
  const { hostname, pathname, search, hash } = window.location;
  const locale = /^\/(?:pt-BR|es)(?=\/|$)/.exec(pathname)?.[0] ?? "";
  // The dashboard is the root of its own subdomain. /auth/confirm is
  // not served there, and www sends /dashboard back to that root.
  const here = hostname.startsWith("app.") ? `${locale}/dashboard` : `${pathname}${search}`;
  return `${locale}/auth/confirm?return=${encodeURIComponent(`${here}${hash}`)}`;
}

/** Shown when the server answers RECENT_AUTH_REQUIRED. */
export default function SignInAgain({ dict }: { dict: Dictionary }) {
  const ref = useRef<HTMLDivElement>(null);
  // The button that was refused can be a screen away from this prompt.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "center" });
    ref.current?.querySelector("button")?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="sign-in-again" role="alert" ref={ref}>
      <p>{dict.auth.confirm.prompt}</p>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => window.location.assign(confirmHref())}>
        {dict.auth.confirm.promptAction}
      </button>
    </div>
  );
}
