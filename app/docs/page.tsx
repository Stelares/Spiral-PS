import type { Metadata } from "next";
import Link from "next/link";
import DevTabs from "@/components/DevTabs";
import { getDictionary, getLocale } from "@/lib/i18n-server";
import { hreflangAlternates, localizedCanonicalUrl, localizePath } from "@/lib/i18n";
import { pageMeta } from "@/lib/page-meta";
import { APP_URL, DOCS_URL } from "@/lib/subdomains";

export async function generateMetadata(): Promise<Metadata> {
  const dict = await getDictionary();
  const locale = await getLocale();
  // Canonical is the subdomain root in its own locale; the hreflang
  // set lives on the subdomain too (F2) — the www /docs URL
  // canonicalizes here and must not appear in the alternates.
  return pageMeta({
    title: dict.docs.metaTitle,
    description: dict.docs.metaDescription,
    locale,
    canonical: localizedCanonicalUrl("/", locale, DOCS_URL),
    ogUrl: localizedCanonicalUrl("/", locale, DOCS_URL),
    languages: hreflangAlternates("/", DOCS_URL),
  });
}

const VERIFY_PASS = `curl https://api.spiralid.com/api/verify/YOUR_SHORT_CODE

{
  "success": true,
  "data": {
    "id": "spiral_YOUR_PASS_ID",
    "shortCode": "a1B2c3D4",
    "handle": "yourhandle",
    "score": 92,
    "isVerified": true,
    "verifiedHuman": true,
    "wallet": "0x742d…f44e",
    "memberSince": "2026-01-15T12:00:00.000Z",
    "passUrl": "https://www.spiralid.com/@yourhandle"
  }
}`;

const VERIFY_WALLET = `curl https://api.spiralid.com/api/verify/0x742d35Cc6634C0532925a3b844Bc9e7595f0bEb0

{
  "success": true,
  "data": {
    "address": "0x742d35cc6634c0532925a3b844bc9e7595f0beb0",
    "score": 92,
    "isVerified": true,
    "verifiedHuman": true
  }
}`;

const BADGE = `<a href="https://www.spiralid.com/@yourhandle">
  <img src="https://www.spiralid.com/p/a1B2c3D4/badge"
       alt="Verified Human — Spiral Pass" height="28">
</a>`;

function CodeWindow({ title, children }: { title: string; children: string }) {
  return (
    <div className="code-window">
      <div className="code-window-bar" aria-hidden="true">
        <i /><i /><i />
        <span style={{ marginLeft: "0.6rem" }}>{title}</span>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

const TOC_HREFS = [
  "#introduction",
  "#quick-start",
  "#api-reference",
  "#how-the-score-works",
  "#api-keys",
  "#spiral-pass",
  "#signed-credential",
  "#zero-knowledge",
  "#discord-bot",
  "#health",
  "#need-help",
] as const;

export default async function DocsPage() {
  const dict = await getDictionary();
  const locale = await getLocale();
  const loc = (path: string) => localizePath(path, locale);
  const d = dict.docs;
  const TOC = TOC_HREFS.map((href, i) => ({ href, label: d.toc[i] }));
  return (
    <div className="wrap page signature-page docs-page">
      <div className="docs-hero rise">
        <span className="eyebrow">{d.eyebrow}</span>
        <h1>{d.heroTitleA}<span className="accent">{d.heroTitleB}</span></h1>
        <p className="lead">{d.lead}</p>
        <div className="btn-row">
          <a className="btn btn-primary" href="#quick-start">{d.quickStartBtn}</a>
          <a className="btn btn-outline" href="#api-reference">{d.apiRefBtn}</a>
        </div>
        <div className="trust-row mechanism-row" aria-label={d.factsAria}>
          <span><b>1</b>{d.fact1}</span>
          <span><b>60</b>{d.fact2}</span>
          <span><b>600</b>{d.fact3}</span>
        </div>
      </div>

      <div className="docs-layout">
        <aside className="docs-side">
          <p className="docs-side-title">{d.tocTitle}</p>
          <ul>
            {TOC.map((item) => (
              <li key={item.href}><a href={item.href}>{item.label}</a></li>
            ))}
          </ul>
          <p className="docs-side-title">{d.tocProduct}</p>
          <ul>
            <li><Link href={loc("/verify")}>{d.productGetVerified}</Link></li>
            <li><Link href={loc("/pass")}>{d.productPass}</Link></li>
            <li><Link href={loc("/@demo")}>{d.productDemo}</Link></li>
          </ul>
        </aside>

        <div className="docs-body">
          <section id="introduction">
            <h2>{d.introTitle}</h2>
            <p>{d.introText}</p>
            <p>{d.legacyNote}</p>
            <div className="grid docs-intro-grid">
              {d.introCards.map((card) => (
                <section className="card feature-card" key={card.title}>
                  <h3>{card.title}</h3>
                  <p>{card.text}</p>
                </section>
              ))}
            </div>
          </section>

          <section id="quick-start">
            <h2>{d.quickStartTitle}</h2>
            <p>{d.quickStartText}</p>
            <DevTabs />
          </section>

          <section id="api-reference">
            <h2>{d.apiRefTitle}</h2>

            <p className="endpoint">
              <span className="method">GET</span>
              <span>/api/verify/&lt;passId or handle&gt;</span>
            </p>
            <p>{d.apiPassText}</p>
            <CodeWindow title={d.response}>{VERIFY_PASS}</CodeWindow>

            <p className="endpoint">
              <span className="method">GET</span>
              <span>/api/verify/&lt;wallet address&gt;</span>
            </p>
            <p>{d.apiWalletText}</p>
            <CodeWindow title={d.response}>{VERIFY_WALLET}</CodeWindow>

            <h3>{d.responseFields}</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>{d.field}</th><th>{d.type}</th><th>{d.description}</th></tr>
                </thead>
                <tbody>
                  {d.fields.map(([field, type, desc]) => (
                    <tr key={field}><td><code>{field}</code></td><td>{type}</td><td>{desc}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              {d.rateLimitsNoteA}
              <a href="#api-keys">{d.toc[4]}</a>
              {d.rateLimitsNoteB}
            </p>
            <p>
              <code>verification.basicVerified</code>
              {d.basicNote}
              <code>verifiedHuman</code>
              {d.basicNoteB}
              <code>basicVerified</code>
              {d.basicNoteC}
            </p>
            <p>
              <code>id</code>
              {d.passIdNote}
            </p>
          </section>

          <section id="how-the-score-works">
            <h2>{d.scoreTitle}</h2>
            <p>{d.scoreText}</p>
            <ul>
              {d.scoreItems.map((item) => (
                <li key={item.label}>
                  <strong>{item.label}</strong>
                  {item.text}
                </li>
              ))}
            </ul>
          </section>

          <section id="api-keys">
            <h2>{d.keysTitle}</h2>
            <p>
              {d.keysTextA}
              <Link href={`${APP_URL}/#developers`}>dashboard</Link>
              {d.keysTextB}
              <code>spiral_live_…</code>
              {d.keysTextC}
            </p>
            <p>
              {d.keysSend}
              <code>Authorization: Bearer spiral_live_…</code>
              {d.keysSendB}
              <code>x-api-key: spiral_live_…</code>
              {d.keysSendC}
            </p>
            <CodeWindow title="cURL">{`curl https://api.spiralid.com/api/verify/a1B2c3D4 \
  -H "Authorization: Bearer spiral_live_YOUR_KEY"`}</CodeWindow>
            <CodeWindow title="JavaScript">{`const res = await fetch("https://api.spiralid.com/api/verify/a1B2c3D4", {
  headers: { Authorization: "Bearer spiral_live_YOUR_KEY" },
});
const { data } = await res.json();
if (data.verifiedHuman) { /* let them in */ }`}</CodeWindow>
            <CodeWindow title="Python">{`import requests

res = requests.get(
    "https://api.spiralid.com/api/verify/a1B2c3D4",
    headers={"Authorization": "Bearer spiral_live_YOUR_KEY"},
)
data = res.json()["data"]
if data["verifiedHuman"]:
    pass  # let them in`}</CodeWindow>
            <h3>{d.limitsTitle}</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>{d.limitCase}</th><th>{d.limitResponse}</th></tr>
                </thead>
                <tbody>
                  {d.limits.map(([c, r]) => (
                    <tr key={c}><td>{c}</td><td>{r}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>{d.keysUsage}</p>
          </section>

          <section id="spiral-pass">
            <h2>{d.passTitle}</h2>
            <p>
              {d.passTextA}
              <code>https://www.spiralid.com/@handle</code>
              {d.passTextB}
              <code>https://www.spiralid.com/p/&lt;code&gt;</code>
              {d.passTextC}
              <Link href={loc("/@demo")}>{d.productDemo}</Link>
              {d.passTextD}
            </p>
            <h3>{d.badgeTitle}</h3>
            <CodeWindow title="badge.html">{BADGE}</CodeWindow>
          </section>

          <section id="signed-credential">
            <h2>{d.credentialTitle}</h2>
            <p>
              {d.credentialTextA}
              <strong>{d.credentialStrong}</strong>
              {d.credentialTextB}
              <code>verifiedHuman</code>
              {d.credentialTextC}
            </p>
            <p>{d.credentialVerify}</p>
            <p>
              {d.basicCredentialTextA}
              <strong>{d.basicCredentialStrong}</strong>
              {d.basicCredentialTextB}
              <code>payload.level === &quot;basic&quot;</code>
              {d.basicCredentialTextC}
              <code>payload.basicVerified</code>
              {d.basicCredentialTextD}
            </p>
            <CodeWindow title="JavaScript">{`import { createRemoteJWKSet, jwtVerify } from "jose";

const jwks = createRemoteJWKSet(
  new URL("https://www.spiralid.com/.well-known/jwks.json"),
);
const { payload } = await jwtVerify(credential, jwks, {
  issuer: "https://www.spiralid.com",
  audience: "my-discord", // the audience the owner named
  algorithms: ["EdDSA"],
});
if (payload.verifiedHuman) { /* let them in */ }`}</CodeWindow>
            <p>
              {d.credentialScopeA}
              <strong>{d.selectiveDisclosure}</strong>
              {d.credentialScopeB}
              <code>verifiedHuman</code>
              {d.credentialScopeC}
            </p>
          </section>

          <section id="zero-knowledge">
            <h2>{d.zkTitle}</h2>
            <p>{d.zkText}</p>
            <CodeWindow title="bash">{`# 1. Check the commitment is registered
curl https://api.spiralid.com/api/zk/commitment/<commitment>

# 2. Verify a proof (also verifiable offline with snarkjs
#    against https://www.spiralid.com/.well-known/zk-vkey.json)
curl -X POST https://api.spiralid.com/api/zk/verify \\
  -H 'Content-Type: application/json' \\
  -d '{"proof": {...}, "publicSignals": ["...", "...", "1", "..."], "audience": "my-discord"}'`}</CodeWindow>
            <p>{d.zkScope}</p>
          </section>

          <section id="discord-bot">
            <h2>{d.discordTitle}</h2>
            <p>
              {d.discordTextA}
              <Link href={loc("/discord")}>{d.discordPageLink}</Link>
              {d.discordTextB}
            </p>
            <p>{d.discordTextC}</p>
            <p>{d.discordTextD}</p>
            <p>{d.discordTextE}</p>
          </section>

          <section id="discord-privacy">
            <h2>{d.discordPrivacyTitle}</h2>
            <p>{d.discordPrivacyText}</p>
          </section>

          <section id="health">
            <h2>{d.healthTitle}</h2>
            <p className="endpoint">
              <span className="method">GET</span>
              <span>/api/health</span>
            </p>
            <p>{d.healthText}</p>
          </section>

          <section id="need-help">
            <h2>{d.helpTitle}</h2>
            <p>{d.helpText}</p>
            <div className="btn-row">
              <Link className="btn btn-outline" href={loc("/pass")}>{d.helpAboutPass}</Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
