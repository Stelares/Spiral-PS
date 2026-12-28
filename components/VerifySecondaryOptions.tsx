"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * Secondary choices behind one disclosure on mobile (Area 3):
 * open on desktop (wider than 640px) so nothing changes there,
 * closed on phones so the primary path stands alone and the
 * secondary options are one tap away. The summary is hidden on
 * desktop by CSS — the content just renders inline.
 *
 * Used for the extra detected wallets in VerifyFlow and for the
 * passkey sign-in in VerifyWithoutWallet.
 */
export default function VerifySecondaryOptions({
  summary,
  children,
}: {
  summary: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth > 640,
  );

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const apply = () => setOpen(!mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  return (
    <details
      className="verify-more"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{summary}</summary>
      {children}
    </details>
  );
}
