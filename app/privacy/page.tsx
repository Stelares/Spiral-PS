import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy",
  alternates: { canonical: "https://www.spiralid.com/privacy" },
  openGraph: {
    title: "Privacy Policy — Spiral ID",
    description: "How Spiral ID handles your data: proof of humanity without documents or biometrics.",
    url: "https://www.spiralid.com/privacy",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You\'re Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Privacy Policy — Spiral ID",
    description: "How Spiral ID handles your data: proof of humanity without documents or biometrics.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description: "How Spiral ID handles your data: proof of humanity without documents or biometrics.",
};

export default function PrivacyPage() {
  return (
    <div className="wrap-text page prose signature-page legal-page">
      <span className="eyebrow">Privacy</span>
      <h1>Privacy Policy</h1>
      <p className="updated">Last updated: December 15, 2026</p>
      <p>
        Spiral ID lets you prove you&apos;re human without documents or
        biometrics. This policy explains, in plain language, the small amount
        of data we do handle, why, and the choices you have. For privacy
        questions or requests, contact{" "}
        <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>.
      </p>

      <h2>What we never collect</h2>
      <ul>
        <li>No government documents, passports or ID numbers.</li>
        <li>No biometrics: no fingerprints, facial recognition or iris scans.</li>
        <li>No password, seed phrase or private key — never enter them anywhere that claims to be Spiral ID.</li>
        <li>No name, e-mail address or phone number is required to verify or hold a Spiral Pass.</li>
        <li>We never take custody of your funds. Signing a sign-in message is free and moves nothing.</li>
      </ul>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Wallet address:</strong> the public address you connect and sign with. A wallet address is public on-chain, but it can still be personal data when it can be linked to a person, and we treat it that way.</li>
        <li><strong>Humanity score:</strong> a 0–100 score and seal state computed on our server from your wallet&apos;s public on-chain activity (transaction counts and native-balance presence) across networks such as Ethereum, Polygon, Base, Arbitrum and Optimism, plus limited testnet activity.</li>
        <li><strong>Spiral Pass settings:</strong> your optional handle, short pass code, visibility choice (private by default) and member-since date.</li>
        <li><strong>Sign-in data:</strong> a one-time nonce (a random value you sign to prove control of the wallet), stored encrypted and valid for about 10 minutes, and a session cookie described below.</li>
        <li><strong>API keys, if you create them:</strong> only a salted hash of each key — never the key itself — plus a label you choose, a usage count and last-used time.</li>
        <li><strong>Technical and security data:</strong> standard server logs and rate-limit records used to run and protect the service. Rate-limit buckets are stored under hashed identifiers, not as plain IP addresses or wallet addresses.</li>
        <li><strong>If you e-mail us:</strong> your e-mail address and whatever you include in the message.</li>
      </ul>

      <h2>Cookies</h2>
      <p>
        We use a signed, http-only, Secure session cookie to keep you signed
        in for up to 30 days. Signing out clears it and revokes that session on
        our server. We do not use this cookie for advertising.
      </p>

      <h2>Why we use this data</h2>
      <p>
        Only to operate Spiral ID: proving you control your wallet, computing
        your score, issuing and displaying your Spiral Pass, answering
        verification requests, providing the API, and preventing bots, abuse
        and attacks. Depending on where you live, the legal bases are
        performing the service you asked for, our legitimate interest in
        security and anti-abuse, your consent where you opt in (for example,
        making your pass public), and legal obligations where they apply. We
        do not sell personal data.
      </p>

      <h2>What is public, and what is shared</h2>
      <ul>
        <li><strong>Your Spiral Pass is private by default.</strong> Private passes return &quot;not found&quot; on the pass page, the API and the badge. If you make your pass public, anyone with the link can see your seal, score, masked wallet address, handle or short code, and member-since date. You can make it private again at any time.</li>
        <li><strong>Wallet lookups:</strong> because a score is derived from public on-chain activity, our public API can return the score and seal state for any wallet address someone queries — including a wallet whose pass is private. It does not reveal a private pass, handle or member-since date.</li>
        <li><strong>Blockchain endpoints:</strong> to read public activity, we send the wallet address being scored to public RPC endpoints for the relevant networks. Those operators can see the address queried, as anyone can on a block explorer.</li>
        <li><strong>Infrastructure providers:</strong> hosting, database, rate-limiting and e-mail providers process data on our behalf so the service can run. They may operate in other countries, so data may be processed outside your country.</li>
        <li><strong>Human check:</strong> if you take the optional human check, Cloudflare Turnstile runs its client-side checks in your browser. We only receive whether the check passed, and we store a hash of the challenge token to prevent reuse — no documents and no biometric data.</li>
        <li><strong>Legal requests:</strong> we may disclose the limited data we hold if required by law or a valid legal process.</li>
      </ul>

      <h2>Public blockchain data</h2>
      <p>
        On-chain activity is public by nature and outside our control. Anyone
        can see transactions linked to a wallet address on a block explorer,
        and we cannot delete or change blockchain records. Deleting your
        Spiral ID data does not erase your on-chain history, and a score can
        always be recomputed from that public activity.
      </p>

      <h2>How long we keep data</h2>
      <p>
        Your wallet address, score, pass settings and API key hashes are kept
        while your Spiral ID exists, until you delete them or ask us to.
        Nonces expire within minutes and sessions within 30 days; revoked
        session records and rate-limit data are kept only as long as needed
        for security. Server logs and any backups are kept only as long as
        reasonably needed for operations and security, then deleted or
        overwritten in the ordinary course.
      </p>

      <h2>Your choices and rights</h2>
      <p>
        From your dashboard you can make your pass private, change or remove
        your handle, revoke API keys and sign out. To request access to,
        correction of, or deletion of your Spiral ID data — or to object to
        or restrict a use, or withdraw consent where consent was the basis —
        e-mail{" "}
        <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>. So we
        do not act on someone else&apos;s data, we may ask you to sign a
        message with your wallet to prove you control it; we will not ask for
        documents, your seed phrase or your private key. We will respond
        within the timeframe required by the law that applies to you.
      </p>
      <p>
        Laws such as Brazil&apos;s LGPD and the EU/UK GDPR may give you
        additional rights, including complaining to your local data
        protection authority (in Brazil, the ANPD). Deletion has limits we
        cannot override: public blockchain records, copies of a pass you made
        public that others saved, and data we must keep for security or legal
        reasons. If you sign in again after deletion, a new Spiral ID record
        will be created.
      </p>

      <h2>Security</h2>
      <p>
        Traffic is encrypted with TLS and HSTS. Sign-in uses a single-use,
        short-lived nonce stored with AES-256-GCM envelope encryption, so a
        captured signature cannot be replayed. API keys are shown once, stored
        only as hashes and revocable immediately. We apply rate limits,
        security headers and input validation across the service. No system
        is perfectly secure; if you find a vulnerability, please tell us at{" "}
        <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>.
      </p>

      <h2>Children</h2>
      <p>
        Spiral ID is not directed to children and is intended for adults (see
        our Terms). If you believe a child has provided us data, contact us
        and we will delete it.
      </p>

      <h2>Changes</h2>
      <p>
        If this policy changes, we will update this page and its date, and
        highlight material changes here. Continued use of Spiral ID after a
        change takes effect means you accept the updated policy.
      </p>
    </div>
  );
}
