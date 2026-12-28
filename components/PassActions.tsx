"use client";

import { useState } from "react";
import type { Dictionary } from "@/lib/i18n";
import { en } from "@/lib/i18n/en";

export default function PassActions({ url, dict = en }: { url: string; dict?: Dictionary }) {
  const d = dict.passCard;
  const [notice, setNotice] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNotice(d.copied);
    } catch {
      setNotice(url);
    }
  }

  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ title: d.shareTitle, text: d.shareText, url });
        return;
      } catch {
        /* cancelled — fall through to copy */
      }
    }
    await copy();
  }

  return (
    <div>
      <div className="btn-row" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn btn-primary" onClick={share}>{d.shareBtn}</button>
        <button type="button" className="btn btn-outline" onClick={copy}>{d.copyBtn}</button>
      </div>
      <p className="status" aria-live="polite" style={{ textAlign: "left" }}>{notice}</p>
    </div>
  );
}
