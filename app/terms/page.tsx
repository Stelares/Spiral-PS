import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms of Service",
  alternates: { canonical: "https://www.spiralid.com/terms" },
  openGraph: {
    title: "Terms of Service — Spiral ID",
    description: "Spiral ID terms of service: proof of humanity without documents or biometrics.",
    url: "https://www.spiralid.com/terms",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You\'re Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Terms of Service — Spiral ID",
    description: "Spiral ID terms of service: proof of humanity without documents or biometrics.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description: "Spiral ID terms of service: proof of humanity without documents or biometrics.",
};

export default function TermsPage() {
  return (
    <div className="wrap-text page prose signature-page legal-page">
      <span className="eyebrow">Terms</span>
      <h1>Terms of Service</h1>
      <p className="updated">Last updated: December 15, 2026</p>
      <p>
        By using Spiral ID — the website, Spiral Pass and public API — you
        agree to these terms and to our Privacy Policy. If you do not agree,
        do not use the service. Questions:{" "}
        <a href="mailto:legal@spiralid.com">legal@spiralid.com</a>.
      </p>

      <h2>1. Eligibility</h2>
      <p>
        You must be at least 18 years old and legally able to agree to these
        terms. If you use Spiral ID or its API for an organization, you
        confirm you are authorized to bind that organization. You are
        responsible for complying with the laws that apply to you.
      </p>

      <h2>2. The service</h2>
      <p>
        Spiral ID is a proof-of-humanity signal. You connect a wallet and sign
        a free message to prove you control it — no documents, no biometrics,
        no password, and no transaction or token approval. We compute a
        humanity score (0–100) on our server from the wallet&apos;s public
        on-chain activity across several networks; a score of 50 or above,
        together with a fresh human check and a wallet active 90+ days,
        earns the Verified Human seal, which you can share through a Spiral
        Pass at <code>spiralid.com/@handle</code> or a short{" "}
        <code>spiralid.com/p/&lt;code&gt;</code> link. We never take custody
        of your funds or keys.
      </p>

      <h2>3. What the score is — and is not</h2>
      <p>
        The score is an activity signal, not a guarantee. It does not prove
        legal identity, uniqueness, intent or trustworthiness, and it is not
        a zero-knowledge proof by itself: today it is computed on our server
        from public data, and we do not claim otherwise. Activity can be
        farmed or a wallet with history can change hands, so the seal raises
        the cost of fake humanity rather than eliminating it. Scores,
        thresholds and methodology can change as we improve the system, and
        your score can go up or down as activity and network data change.
        Communities and platforms decide for themselves how to use the signal.
      </p>

      <h2>4. Your responsibilities</h2>
      <ul>
        <li>Only verify wallets you control, and keep your wallet, keys and devices secure. We never ask for your seed phrase or private key.</li>
        <li>You are responsible for activity under your wallet, pass and API keys.</li>
        <li>Keep your pass visibility and handle settings as you intend them; a public pass is visible to anyone with the link.</li>
      </ul>

      <h2>5. Acceptable use</h2>
      <p>You must not:</p>
      <ul>
        <li>use bots, scripts or automation to create passes, farm scores or simulate human activity;</li>
        <li>operate multiple wallets or passes to evade one-person limits, bans, rate limits or eligibility rules, or to claim rewards meant for distinct people (Sybil abuse);</li>
        <li>buy, sell, rent or transfer a wallet, pass, handle or seal to misrepresent who is behind it;</li>
        <li>impersonate another person or organization, or use a handle that infringes trademarks or misleads others;</li>
        <li>scrape, enumerate or probe passes, handles or short codes, or try to access private passes or other users&apos; data;</li>
        <li>interfere with, overload or attack the service, bypass rate limits or security controls, or use Spiral ID to break the law or facilitate fraud.</li>
      </ul>
      <p>
        If you find a security vulnerability, please report it to{" "}
        <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>{" "}
        instead of exploiting it.
      </p>

      <h2>6. Spiral Pass and handles</h2>
      <p>
        Your pass is private until you make it public, and you can make it
        private or remove your handle at any time from your dashboard.
        Handles are first-come and may be reclaimed if they impersonate
        others, infringe rights, are reserved, or violate these terms. A pass
        is a signal about a wallet&apos;s activity, not an identity document,
        and must not be presented as one.
      </p>

      <h2>7. API and API keys</h2>
      <ul>
        <li>The public verification API lets communities and platforms check a public pass or a wallet&apos;s score. Private passes return &quot;not found&quot;.</li>
        <li>Rate limits apply: currently 60 requests/minute per IP without a key, and 600 requests/minute per key and per IP with a valid key. We may change limits to protect the service.</li>
        <li>API keys are shown in full once, stored by us only as hashes, and are your responsibility: keep them secret, do not share or embed them in public code, and revoke any key you suspect is exposed. Activity using your key is treated as yours. Up to 10 active keys per wallet.</li>
        <li>Do not use the API to build profiles of individuals beyond the verification state it returns, to enumerate passes or wallets at scale, or to resell raw API access. Cache respectfully and honor rate-limit responses.</li>
      </ul>

      <h2>8. Third-party services and networks</h2>
      <p>
        Spiral ID depends on your wallet provider, public blockchain networks
        and RPC endpoints, and infrastructure providers. We do not control
        them; their data can be delayed, incomplete or unavailable, and their
        own terms apply to your use of them. On-chain transactions you make
        elsewhere are your responsibility and are irreversible.
      </p>

      <h2>9. Ownership</h2>
      <p>
        Spiral ID, its name, logo, seal, website and software belong to Spiral
        ID or its licensors. These terms give you a limited, non-exclusive,
        revocable right to use the service and to display your own Spiral
        Pass and badge truthfully. Your wallet and on-chain activity remain
        yours. If you send us feedback, we may use it to improve the service
        without owing you anything.
      </p>

      <h2>10. Suspension and termination</h2>
      <p>
        We may suspend or terminate access, revoke API keys, reclaim handles
        or make a pass private if you violate these terms, abuse the service,
        or create risk for Spiral ID or others — immediately where needed to
        stop ongoing abuse. You may stop using Spiral ID at any time, make
        your pass private, revoke your keys, and request deletion of your
        data as described in the Privacy Policy. Sections that by nature
        should survive termination (ownership, liability, and these
        sentences) do so.
      </p>

      <h2>11. Availability and disclaimers</h2>
      <p>
        The service is provided &quot;as is&quot; and &quot;as
        available&quot;, without warranties of any kind. We do not promise
        that the service will be uninterrupted or error-free, that any score
        is accurate or complete, or that any community will accept a Spiral
        Pass. We may change, suspend or discontinue features, including score
        methodology and API behavior, while keeping the published API contract
        as stable as we reasonably can.
      </p>

      <h2>12. Limitation of liability</h2>
      <p>
        To the maximum extent permitted by law, Spiral ID is not liable for
        indirect, incidental or consequential damages, lost profits, lost
        rewards or airdrops, or losses from decisions you or third parties
        make based on a score or seal, from wallet or key compromise on your
        side, or from third-party networks and services. Nothing in these
        terms limits liability that cannot be limited by law, or rights you
        have under applicable consumer or data-protection law.
      </p>

      <h2>13. Changes to these terms</h2>
      <p>
        We may update these terms as the service evolves. The updated version
        will be posted here with a new date, and material changes will be
        highlighted here. Continued use after a change takes effect means you
        accept the updated terms; if you do not accept them, stop using the
        service.
      </p>

      <h2>14. Contact</h2>
      <p>
        Legal questions about these terms:{" "}
        <a href="mailto:legal@spiralid.com">legal@spiralid.com</a>. Privacy
        questions and data requests:{" "}
        <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>.
      </p>
    </div>
  );
}
