"use client";

import { useState } from "react";

export default function PassActions({ url }: { url: string }) {
  const [notice, setNotice] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Link copied.");
    } catch {
      setNotice(url);
    }
  }

  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ title: "Spiral Pass — Verified Human", text: "Proof of humanity, verified with Spiral ID.", url });
        return;
      } catch {
        /* cancelled — fall through to copy */
      }
    }
    await copy();
  }

  return (
    <div>
      <div className="btn-row" style={{ justifyContent: "center" }}>
        <button type="button" className="btn btn-primary" onClick={share}>Share</button>
        <button type="button" className="btn btn-outline" onClick={copy}>Copy Link</button>
      </div>
      <p className="status" aria-live="polite" style={{ textAlign: "center" }}>{notice}</p>
    </div>
  );
}
