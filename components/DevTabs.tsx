"use client";

import { useRef, useState } from "react";

const SNIPPETS = {
  cURL: `curl https://api.spiralid.com/api/verify/demo`,
  JavaScript: `const response = await fetch(
  "https://api.spiralid.com/api/verify/" + passId
);
const { data } = await response.json();

if (data.verifiedHuman) {
  // A real person. Let them in.
}`,
  Python: `import requests

r = requests.get(
    f"https://api.spiralid.com/api/verify/{pass_id}"
)
data = r.json()["data"]

if data["verifiedHuman"]:
    # A real person. Let them in.
    pass`,
} as const;

type Tab = keyof typeof SNIPPETS;

const RESPONSE = `{
  "success": true,
  "data": {
    "id": "demo",
    "handle": "demo",
    "demo": true,
    "score": 0.92,
    "isVerified": true,
    "verifiedHuman": true,
    "wallet": "0x742d…f44e",
    "memberSince": "2026-01-15T12:00:00.000Z",
    "passUrl": "https://www.spiralid.com/@demo"
  }
}`;

/** Stripe-style developer block: language tabs, copy button, real response. */
export default function DevTabs() {
  const [tab, setTab] = useState<Tab>("cURL");
  const [copied, setCopied] = useState(false);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabNames = Object.keys(SNIPPETS) as Tab[];

  function onTabKeyDown(event: React.KeyboardEvent, index: number) {
    let next: number | null = null;
    if (event.key === "ArrowRight") next = (index + 1) % tabNames.length;
    if (event.key === "ArrowLeft") next = (index - 1 + tabNames.length) % tabNames.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = tabNames.length - 1;
    if (next === null) return;
    event.preventDefault();
    setTab(tabNames[next]);
    tabRefs.current[next]?.focus();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(SNIPPETS[tab]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="dev-block">
      <div className="code-window dev-code">
        <div className="code-window-bar dev-bar">
          <i aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" />
          <div className="dev-tabs" role="tablist" aria-label="Code language">
            {tabNames.map((name, index) => (
              <button
                key={name}
                ref={(el) => { tabRefs.current[index] = el; }}
                type="button"
                role="tab"
                id={`dev-tab-${name}`}
                aria-selected={tab === name}
                aria-controls="dev-tabpanel"
                tabIndex={tab === name ? 0 : -1}
                className={`dev-tab${tab === name ? " active" : ""}`}
                onClick={() => setTab(name)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
              >
                {name}
              </button>
            ))}
          </div>
          <button type="button" className="dev-copy" onClick={copy} aria-live="polite">
            {copied ? "Copied ✓" : "Copy"}
          </button>
        </div>
        <pre role="tabpanel" id="dev-tabpanel" aria-labelledby={`dev-tab-${tab}`} aria-label={`${tab} example`}><code>{SNIPPETS[tab]}</code></pre>
      </div>
      <div className="code-window dev-response">
        <div className="code-window-bar">
          <span className="method">GET</span>
          <span>/api/verify/demo — live response</span>
        </div>
        <pre aria-label="Example API response"><code>{RESPONSE}</code></pre>
      </div>
    </div>
  );
}
