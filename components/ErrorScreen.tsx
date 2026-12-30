"use client";

import Image from "next/image";
import { usePathname } from "next/navigation";
import { DEFAULT_LOCALE, localeFromPath, localizePath } from "@/lib/i18n";
import { ERROR_PAGE } from "@/lib/i18n/error-page";

/**
 * Shared body of the error screens. It deliberately takes no error:
 * in the browser an error can carry its original message, and none of
 * it belongs on screen. Server errors are already logged by
 * instrumentation.ts. "Home" is a full page load, so it also recovers
 * from a broken client state.
 */
export default function ErrorScreen({ retry }: { retry: () => void }) {
  const locale = localeFromPath(usePathname() ?? "/") ?? DEFAULT_LOCALE;
  const copy = ERROR_PAGE[locale];
  return (
    <div className="wrap not-found signature-page" role="alert" lang={locale}>
      <Image src="/logo.png" alt="" width={200} height={298} priority />
      <p className="code">{copy.eyebrow}</p>
      <h1>{copy.titleA}<span className="accent">{copy.titleB}</span></h1>
      <p className="lead">{copy.lead}</p>
      <div className="btn-row">
        <button type="button" className="btn btn-primary" onClick={() => retry()}>{copy.retry}</button>
        <a className="btn btn-outline" href={localizePath("/", locale)}>{copy.home}</a>
      </div>
      <p>
        {copy.help}
        <a href="mailto:support@spiralid.com">support@spiralid.com</a>.
      </p>
    </div>
  );
}
