import type { Metadata } from "next";
import Link from "next/link";
import Reveal from "@/components/Reveal";
import { pageMeta } from "@/lib/page-meta";
import { SITE_URL } from "@/lib/pass";
import { DOCS_URL } from "@/lib/subdomains";

export const metadata: Metadata = pageMeta({
  title: "Transparency",
  description:
    "Who runs Spiral ID, where to report a security issue, and what has — and has not — been independently audited.",
  canonical: "/transparency",
  ogUrl: `${SITE_URL}/transparency`,
});

/** Transparency: who runs Spiral ID and how to hold us to account.
 *
 *  Nothing here is invented. Fields we do not have a verified answer
 *  for say "To be confirmed" instead of guessing — jurisdiction,
 *  registered address, team names and a dedicated security contact are
 *  all still to be confirmed. The only legal name on record is the one
 *  on the Stripe account: UPPE STORE LTDA. */
export default function TransparencyPage() {
  return (
    <div className="wrap page signature-page transparency-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Transparency</span>
        <h1>
          Who runs <span className="accent">Spiral ID.</span>
        </h1>
        <p className="lead">
          Trust needs a name behind it. This page says who operates Spiral
          ID, how to reach us about security, and what has — and has not —
          been independently checked. Where we do not have a verified
          answer yet, we say so instead of guessing.
        </p>
      </div>

      <Reveal>
        <section className="trust-section">
          <div className="section-head">
            <span className="eyebrow">Legal Entity</span>
            <h2>The operator</h2>
          </div>
          <div className="grid grid-2 signature-grid">
            <section className="card feature-card">
              <h3>Legal name</h3>
              <p>
                UPPE STORE LTDA — the legal name on record for the Stripe
                account.
              </p>
            </section>
            <section className="card feature-card">
              <h3>Jurisdiction</h3>
              <p>To be confirmed.</p>
            </section>
            <section className="card feature-card">
              <h3>Registered address</h3>
              <p>To be confirmed.</p>
            </section>
            <section className="card feature-card">
              <h3>Contact</h3>
              <p>
                Legal matters:{" "}
                <a href="mailto:legal@spiralid.com">legal@spiralid.com</a>.
                Privacy questions:{" "}
                <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>.
              </p>
            </section>
          </div>
        </section>
      </Reveal>

      <Reveal>
        <section className="trust-section">
          <div className="section-head">
            <span className="eyebrow">Team</span>
            <h2>Who builds it</h2>
          </div>
          <div className="grid grid-2 signature-grid">
            <section className="card feature-card">
              <h3>Team</h3>
              <p>
                To be confirmed — no team roster is published yet. The
                project is built and operated under the Spiral ID name.
              </p>
            </section>
            <section className="card feature-card">
              <h3>Open source</h3>
              <p>
                To be confirmed — the code and the zero-knowledge design
                are not published in a public repository yet.
              </p>
            </section>
          </div>
        </section>
      </Reveal>

      <Reveal>
        <section className="trust-section">
          <div className="section-head">
            <span className="eyebrow">Security</span>
            <h2>Report a vulnerability</h2>
          </div>
          <div className="grid grid-2 signature-grid">
            <section className="card feature-card">
              <h3>Security contact</h3>
              <p>
                To be confirmed — no dedicated security contact is published
                yet. Until one is, vulnerability reports can be sent to{" "}
                <a href="mailto:legal@spiralid.com">legal@spiralid.com</a>.
                Please do not exploit a vulnerability against real users;
                report it and give us time to fix it.
              </p>
            </section>
            <section className="card feature-card">
              <h3>Bug bounty</h3>
              <p>
                To be confirmed — there is no public bug bounty program yet.
              </p>
            </section>
          </div>
        </section>
      </Reveal>

      <Reveal>
        <section className="trust-section">
          <div className="section-head">
            <span className="eyebrow">Audit &amp; Technical Report</span>
            <h2>What has been checked</h2>
          </div>
          <div className="grid grid-2 signature-grid">
            <section className="card feature-card">
              <h3>Independent audit</h3>
              <p>
                To be confirmed — no independent third-party security audit
                has been published yet. We will list it here, with its
                scope and date, when one exists.
              </p>
            </section>
            <section className="card feature-card">
              <h3>How the system works</h3>
              <p>
                The mechanism is documented in public:{" "}
                <Link href="/trust">Trust &amp; Safety</Link> explains the
                score and what we never collect, and the{" "}
                <Link href={DOCS_URL}>developer docs</Link> describe the
                API and the zero-knowledge proof.
              </p>
            </section>
            <section className="card feature-card">
              <h3>Zero-knowledge, honestly</h3>
              <p>
                The ZK proof is a real Groth16 proof, with the circuit and
                verification key documented in <code>ZK-DESIGN.md</code> in
                the repository. Honest caveat, stated there and
                in the docs: the Groth16 setup was a single-operator local
                ceremony, so a multi-party ceremony is still the
                production-grade next step — and the server remains the
                score oracle that registers commitments.
              </p>
            </section>
            <section className="card feature-card">
              <h3>What the score is not</h3>
              <p>
                The humanity score is an activity signal computed on our
                server, not a zero-knowledge proof by itself and not proof
                of humanity on its own. Spiral ID makes fake humans
                expensive, not impossible — a bought wallet carries its
                history.
              </p>
            </section>
          </div>
        </section>
      </Reveal>

      <Reveal>
        <section className="trust-section">
          <div className="section-head">
            <span className="eyebrow">The Seal</span>
            <h2>What the Verified Human seal actually requires</h2>
          </div>
          <div className="grid grid-2 signature-grid">
            <section className="card feature-card">
              <h3>The four legs</h3>
              <p>
                The seal is earned only when all four hold at once: a wallet
                linked to the account, a humanity score of 50 or more, a
                fresh human check (valid 30 days), and a wallet active for
                90+ days. Score alone is never enough.
              </p>
            </section>
            <section className="card feature-card">
              <h3>Grandfathering</h3>
              <p>
                One exception exists: wallets first verified before
                2026-12-18 keep the seal while their score stays fresh,
                under the bar that applied then. It ends at the first
                90-day revalidation that crosses the 90-day boundary, and
                a revoked wallet loses the seal either way.
              </p>
            </section>
          </div>
          <p className="pricing-note">
            The full rule lives in the{" "}
            <Link href={DOCS_URL}>developer docs</Link> and on{" "}
            <Link href="/trust">Trust &amp; Safety</Link>. Note: the
            Discord role named &ldquo;Verified Human&rdquo; is granted on
            score alone today — it is not the same bar as the seal.
          </p>
        </section>
      </Reveal>

      <Reveal>
        <div className="cta-band trust-cta">
          <span className="eyebrow">Questions</span>
          <h2>Anything missing here?</h2>
          <p className="lead">
            Legal matters go to{" "}
            <a href="mailto:legal@spiralid.com">legal@spiralid.com</a>,
            privacy questions to{" "}
            <a href="mailto:privacy@spiralid.com">privacy@spiralid.com</a>.
          </p>
          <div className="btn-row">
            <Link className="btn btn-primary" href="/trust">Trust &amp; Safety</Link>
            <Link className="btn btn-outline" href="/about">About Spiral ID</Link>
          </div>
        </div>
      </Reveal>
    </div>
  );
}
