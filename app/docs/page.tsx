import type { Metadata } from "next";
import Link from "next/link";
import DevTabs from "@/components/DevTabs";
import { APP_URL } from "@/lib/subdomains";

export const metadata: Metadata = {
  title: "Documentation",
  alternates: { canonical: "https://docs.spiralid.com/" },
  openGraph: {
    title: "Documentation — Spiral ID",
    description: "Spiral ID developer documentation: add proof of humanity and the Verified Human seal to your product with a simple API.",
    url: "https://docs.spiralid.com/",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You\'re Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Documentation — Spiral ID",
    description: "Spiral ID developer documentation: add proof of humanity and the Verified Human seal to your product with a simple API.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description: "Spiral ID developer documentation: add proof of humanity and the Verified Human seal to your product with a simple API.",
};

const VERIFY_PASS = `curl https://api.spiralid.com/api/verify/YOUR_SHORT_CODE

{
  "success": true,
  "data": {
    "id": "spiral_YOUR_PASS_ID",
    "shortCode": "a1B2c3D4",
    "handle": "yourhandle",
    "score": 0.92,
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
    "score": 0.92,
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

const TOC = [
  { href: "#introduction", label: "Introduction" },
  { href: "#quick-start", label: "Quick Start" },
  { href: "#api-reference", label: "API Reference" },
  { href: "#how-the-score-works", label: "How the Score Works" },
  { href: "#api-keys", label: "API Keys" },
  { href: "#spiral-pass", label: "Spiral Pass & Badge" },
  { href: "#signed-credential", label: "Signed Credential" },
  { href: "#zero-knowledge", label: "Zero-Knowledge Proofs" },
  { href: "#discord-bot", label: "Discord Bot" },
  { href: "#health", label: "Health" },
  { href: "#need-help", label: "Need Help?" },
] as const;

export default function DocsPage() {
  return (
    <div className="wrap page signature-page docs-page">
      <div className="docs-hero rise">
        <span className="eyebrow">Developer Resources</span>
        <h1>Build with <span className="accent">Spiral ID.</span></h1>
        <p className="lead">
          Add proof of humanity to your
          product — let real people prove they&apos;re human, no documents, no
          biometrics.
        </p>
        <div className="btn-row">
          <a className="btn btn-primary" href="#quick-start">Quick Start</a>
          <a className="btn btn-outline" href="#api-reference">API Reference</a>
        </div>
        <div className="trust-row mechanism-row" aria-label="API facts">
          <span><b>1</b> API call</span>
          <span><b>60</b>/min without a key</span>
          <span><b>600</b>/min with a key</span>
        </div>
      </div>

      <div className="docs-layout">
        <aside className="docs-side">
          <p className="docs-side-title">On this page</p>
          <ul>
            {TOC.map((item) => (
              <li key={item.href}><a href={item.href}>{item.label}</a></li>
            ))}
          </ul>
          <p className="docs-side-title">Product</p>
          <ul>
            <li><Link href="/verify">Get Verified</Link></li>
            <li><Link href="/pass">Spiral Pass</Link></li>
            <li><Link href="/@demo">Demo Pass</Link></li>
          </ul>
        </aside>

        <div className="docs-body">
          <section id="introduction">
            <h2>Introduction</h2>
            <p>
              In the age of AI, your product needs to know a real person is on
              the other side. Spiral ID gives you that signal: a humanity
              score computed on our server from on-chain activity, and the
              Spiral Pass seal your users can share anywhere.
              The public score is an activity signal computed on our
              server — not a zero-knowledge proof by itself, and we say so
              plainly. Zero-knowledge proofs are part of the Spiral ID
              design; where they apply, we document it here.
            </p>
            <div className="grid docs-intro-grid">
              <section className="card feature-card">
                <h3>One API call</h3>
                <p>Check a Spiral Pass or a wallet over plain HTTP. No SDK install needed.</p>
              </section>
              <section className="card feature-card">
                <h3>Nothing sensitive</h3>
                <p>No documents or biometrics to collect, store, or leak. Ever.</p>
              </section>
              <section className="card feature-card">
                <h3>A seal users know</h3>
                <p>The spiral means Verified Human, in your product and everywhere else.</p>
              </section>
            </div>
          </section>

          <section id="quick-start">
            <h2>Quick Start</h2>
            <p>No SDK install needed — one HTTP call checks a Spiral Pass or a wallet:</p>
            <DevTabs />
          </section>

          <section id="api-reference">
            <h2>API Reference</h2>

            <p className="endpoint">
              <span className="method">GET</span>
              <span>/api/verify/&lt;passId or handle&gt;</span>
            </p>
            <p>Returns the verification state of a public Spiral Pass. Private passes return 404.</p>
            <CodeWindow title="Response">{VERIFY_PASS}</CodeWindow>

            <p className="endpoint">
              <span className="method">GET</span>
              <span>/api/verify/&lt;wallet address&gt;</span>
            </p>
            <p>
              Computes the live humanity score for any wallet address. A
              wallet score is public on-chain data, so this works whether
              or not that wallet has a public Spiral Pass; pass lookups by
              id, handle, or short code only ever return public passes.
            </p>
            <CodeWindow title="Response">{VERIFY_WALLET}</CodeWindow>

            <h3>Response fields</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Field</th><th>Type</th><th>Description</th></tr>
                </thead>
                <tbody>
                  <tr><td><code>score</code></td><td>number</td><td>Humanity score from 0 to 1, computed on our server.</td></tr>
                  <tr><td><code>isVerified</code></td><td>boolean</td><td>Whether the wallet score is 50 or above (activity seal, legacy field).</td></tr>
                  <tr><td><code>verifiedHuman</code></td><td>boolean</td><td>True when the identity holds the Verified Human seal: score 0.5+, a fresh human check, and a wallet active 90+ days — or the grandfathered legacy seal. The signal to gate on.</td></tr>
                  <tr><td><code>verification</code></td><td>object</td><td>Each piece of evidence, explicitly: <code>accountVerified</code>, <code>walletLinked</code>, <code>humanCheckPassed</code>, <code>humanCheckExpiresAt</code>, <code>basicVerified</code>, <code>communityVerified</code>.</td></tr>
                  <tr><td><code>passUrl</code></td><td>string</td><td>Public Spiral Pass page, when the pass is public.</td></tr>
                </tbody>
              </table>
            </div>
            <p>
              The score runs from 0 to 1; <code>verifiedHuman</code> is true
              when the identity holds the Verified Human seal (score 0.5+,
              a fresh human check, and a wallet active 90+ days — or the
              grandfathered legacy seal). The endpoint accepts a pass id, a
              handle, or the short code from a{" "}
              <code>spiralid.com/p/&lt;code&gt;</code> link. Requests are
              rate-limited — see <a href="#api-keys">API Keys</a> for higher
              limits. The response contract is unchanged by score-engine
              updates — the same fields, the same 0-to-1 scale, the same 0.5
              score leg.
            </p>
            <p>
              <code>verification.basicVerified</code> is the wallet-free
              level: true when the identity holds an authenticated account
              (Google or passkey sign-in) plus a fresh human check, valid
              30 days. It means exactly that — never the Verified Human
              seal, never a unique identity. Use it for low-friction
              gating (a signed-in account that passed the antibot check);
              gate anything with real value on{" "}
              <code>verifiedHuman</code>. A social pass is never{" "}
              <code>basicVerified</code> — Community Verified is its own,
              weaker seal.
            </p>
          </section>

          <section id="how-the-score-works">
            <h2>How the Score Works</h2>
            <p>
              The humanity score (0–100 points, exposed as 0–1) is computed on
              our server from a wallet&apos;s real on-chain activity, read
              from public blockchain endpoints — no documents, no biometrics,
              and the client never supplies a score.
            </p>
            <ul>
              <li>
                <strong>Networks:</strong> Ethereum, Polygon, Base, Arbitrum
                and Optimism count as mainnet signals; Polygon Amoy testnet
                activity is worth only a few points.
              </li>
              <li>
                <strong>Per-network caps with diminishing returns:</strong>{" "}
                Ethereum up to 55 points, Polygon and Base up to 22 each,
                Arbitrum and Optimism up to 18 each, Amoy up to 5. Each
                additional transaction is worth less than the one before, so
                farming one cheap network saturates far below the seal.
              </li>
              <li>
                <strong>Bonuses:</strong> activity across multiple mainnets
                adds up to 14 points, and holding a native balance adds up
                to 6.
              </li>
              <li>
                <strong>The seal:</strong> the Verified Human seal needs 50
                points (score 0.5), a fresh human check (a browser check,
                valid 30 days), and a wallet whose first activity is 90+
                days old. A fresh or empty wallet scores near 0; a wallet
                with real mainnet history — especially across networks —
                reaches the score leg without touching a testnet. Wallets
                first verified before this bar existed keep their seal while
                their score is fresh; at the next 90-day revalidation, the
                human check is required.
              </li>
              <li>
                <strong>Honest limits:</strong> this is an activity signal,
                not a zero-knowledge proof by itself, and not proof of
                humanity on its own — a bought wallet carries its history.
                Owners see the full per-network breakdown in their dashboard.
              </li>
            </ul>
          </section>

          <section id="api-keys">
            <h2>API Keys</h2>
            <p>
              Communities and platforms can create API keys in the{" "}
              <Link href={`${APP_URL}/#developers`}>dashboard</Link> (Developers section):
              name the key, copy it when it is shown — it appears in full
              exactly once — and revoke it anytime, effective immediately.
              Keys look like <code>spiral_live_…</code> and are stored only
              as a hash on our server.
            </p>
            <p>
              Send the key as <code>Authorization: Bearer spiral_live_…</code>{" "}
              (or <code>x-api-key: spiral_live_…</code>):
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
            <h3>Limits and errors</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Case</th><th>Limit / response</th></tr>
                </thead>
                <tbody>
                  <tr><td>No key</td><td>60 requests/minute per IP</td></tr>
                  <tr><td>Valid key</td><td>600 requests/minute per key and per IP</td></tr>
                  <tr><td>Invalid or revoked key</td><td><code>401</code> with code <code>INVALID_API_KEY</code></td></tr>
                  <tr><td>Over the limit</td><td><code>429</code> with code <code>RATE_LIMITED</code></td></tr>
                  <tr><td>Private or unknown pass</td><td><code>404</code> — private passes never leak</td></tr>
                </tbody>
              </table>
            </div>
            <p>
              Each key shows its real usage (count and last use) in the
              dashboard. Up to 10 active keys per wallet.
            </p>
          </section>

          <section id="spiral-pass">
            <h2>Spiral Pass &amp; Badge</h2>
            <p>
              Every verified person can publish a Spiral Pass at{" "}
              <code>https://www.spiralid.com/@handle</code> — or the short
              link <code>https://www.spiralid.com/p/&lt;code&gt;</code> when
              no handle is set — with the Verified
              Human seal, humanity score, and QR code. Visibility is opt-in
              from the dashboard. See the <Link href="/@demo">demo pass</Link>.
            </p>
            <h3>Embed the Verified Human badge</h3>
            <CodeWindow title="badge.html">{BADGE}</CodeWindow>
          </section>

          <section id="signed-credential">
            <h2>Signed Credential</h2>
            <p>
              A person can hand your community a <strong>signed humanity
              credential</strong> instead of a public pass link: an
              Ed25519-signed token (JWT) stating only{" "}
              <code>verifiedHuman</code>, a coarse score band (
              <code>below-50</code>, <code>50-74</code> or{" "}
              <code>75-100</code>), an expiry (30 days) and a pseudonym
              that is different for every audience — so it reveals no
              wallet address, no handle and no exact score, and
              credentials for two communities cannot be linked to each
              other. Owners issue one in the dashboard (Developers
              section), naming your community as the audience.
            </p>
            <p>
              Verify it offline against our public keys — no API call, and
              we never learn where a credential was presented:
            </p>
            <p>
              There is also a <strong>Basic Verified credential</strong>{" "}
              for people without a wallet: an Ed25519-signed token stating
              only <code>level: &quot;basic&quot;</code>,{" "}
              <code>basicVerified: true</code>,{" "}
              <code>verifiedHuman: false</code>, the human-check expiry,
              and a pairwise pseudonym for one audience. It expires with
              the human check (at most 30 days) and is revocable the same
              way. Check <code>payload.level === &quot;basic&quot;</code>{" "}
              and <code>payload.basicVerified</code> — never read it as
              the Verified Human seal.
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
              Honest scope: this is <strong>selective disclosure</strong>,
              not a zero-knowledge proof — Spiral ID still computes the
              score on its server and signs the result. The pseudonym (
              <code>sub</code>) is stable for your audience, so you can
              enforce one-account-per-person in your community without
              learning who the person is. <code>verifiedHuman</code> in a
              credential means the owner currently holds the Verified
              Human seal (score 50+, fresh human check, wallet active
              90+ days — or the grandfathered legacy seal). For a real
              zero-knowledge proof instead, see the Zero-Knowledge Proofs
              section below — the user proves they hold the seal with a
              Groth16 proof and a per-audience nullifier, revealing even
              less.
            </p>
          </section>

          <section id="zero-knowledge">
            <h2>Zero-Knowledge Proofs</h2>
            <p>
              A Spiral ID ZK proof is a real Groth16 proof (bn128,
              circuit <code>circuits/spiral-human.circom</code> in our
              repo). The user registers a commitment{" "}
              <code>Poseidon(secret, band)</code> after holding the
              Verified Human seal, then proves in the browser that the
              band meets your threshold — without revealing the wallet,
              the exact score, or the secret. The proof carries a
              nullifier <code>Poseidon(secret, audience)</code>, so it
              cannot be reused for your community.
            </p>
            <CodeWindow title="bash">{`# 1. Check the commitment is registered
curl https://api.spiralid.com/api/zk/commitment/<commitment>

# 2. Verify a proof (also verifiable offline with snarkjs
#    against https://www.spiralid.com/.well-known/zk-vkey.json)
curl -X POST https://api.spiralid.com/api/zk/verify \\
  -H 'Content-Type: application/json' \\
  -d '{"proof": {...}, "publicSignals": ["...", "...", "1", "..."], "audience": "my-discord"}'`}</CodeWindow>
            <p>
              Honest scope: the server is still the score oracle that
              registers commitments, and the Groth16 trusted setup was
              a single-operator local ceremony — a multi-party ceremony
              is the production-grade next step. ZK hides{" "}
              <em>which</em> wallet and score; it does not prove
              uniqueness of the human behind several wallets.
            </p>
          </section>

          <section id="discord-bot">
            <h2>Discord Bot</h2>
            <p>
              The Spiral ID bot grants a <strong>Verified Human</strong> role
              to members whose Spiral Pass meets the server&apos;s bar — no
              documents, no biometrics. A revoked verification never grants.
              Add it from the <Link href="/discord">Discord page</Link>, then
              an admin runs <code>/setup</code> to pick the role and the
              minimum score (50 by default, the same bar as the seal).
            </p>
            <p>
              Members run <code>/verify</code>, get a private single-use
              link (15 minutes, stored only as a hash), sign one free wallet
              message, and the role is granted automatically when their
              score meets your bar. Members without a wallet can verify
              from their Discord account instead — but only if the admin
              enabled it with <code>/setup social:true</code>: their
              Discord account age, time in the server, roles and boosting
              are scored live (max 40 points, Community Verified seal at
              28, re-verified every 30 days), and the seal is labelled as
              the weaker proof it is. A server can also pick a separate{" "}
              <strong>Basic Verified</strong> role with{" "}
              <code>/setup basic_role:@Basic-Verified</code> for members
              whose signed-in account passed the human check — that role
              is never the Verified Human role, and it is distinct from
              Community Verified. <code>/check</code> shows a member their
              status; <code>/unlink</code> removes the link and the role;
              admins get <code>/stats</code> with the verified count.
            </p>
            <p>
              Anti-Sybil: one Spiral Pass links to exactly one Discord
              account, and one Discord account to exactly one pass. The bot
              asks for <strong>Manage Roles</strong> only — never
              Administrator — and cannot read messages. Its own role must
              sit above the Verified Human role in Server Settings → Roles,
              or Discord refuses the grant. Replies are ephemeral: scores
              are never posted in your channels.
            </p>
            <p>
              Plans are enforced in the bot, not just on the pricing page:
              Free servers verify up to 100 members per calendar month
              (re-verifies don&apos;t count twice) and keep the 50-point
              bar; Community and above are unlimited with a custom minimum
              score, shown in <code>/stats</code> with this month&apos;s
              usage. Paid plans are assigned by hand after emailing{" "}
              <a href="mailto:suport@spiralid.com">suport@spiralid.com</a> — there
              is no checkout and no automatic billing yet.
            </p>
          </section>

          <section id="health">
            <h2>Health</h2>
            <p className="endpoint">
              <span className="method">GET</span>
              <span>/api/health</span>
            </p>
            <p>Reports database and RPC status for monitoring.</p>
          </section>

          <section id="need-help">
            <h2>Need Help?</h2>
            <p>Questions about integrating proof of humanity into your product?</p>
            <div className="btn-row">
              <a className="btn btn-outline" href="https://github.com/Spiral-ID">GitHub Repository</a>
              <Link className="btn btn-outline" href="/pass">About Spiral Pass</Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
