import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import QRCode from "qrcode";
import FaqSection from "@/components/FaqSection";
import dynamic from "next/dynamic";

// Interactive demo sits below the fold: split it out of the initial
// home bundle (SSR HTML is unchanged).
const PassDemo = dynamic(() => import("@/components/PassDemo"));
import Reveal from "@/components/Reveal";
import { NO_DOCS_BIOMETRICS_CAP } from "@/lib/copy";
import { SITE_URL } from "@/lib/pass";
import { APP_URL, DOCS_URL } from "@/lib/subdomains";
import { getSession } from "@/lib/session";

export const metadata: Metadata = {
  alternates: { canonical: SITE_URL },
};

const STEPS = [
  {
    title: "Connect your wallet",
    text: "Any EVM wallet. Nothing to install, no funds move, no approval to sign away.",
  },
  {
    title: "Sign one message",
    text: "One free signature proves the wallet is yours. That is the entire sign-up — there is no form after it.",
  },
  {
    title: "Earn your seal",
    text: "We read your public on-chain history and score it. The Verified Human seal needs 50 points, a fresh human check, and a wallet active 90+ days.",
  },
] as const;

const FAQ = [
  {
    q: "What is Spiral ID?",
    a: "Proof of humanity for the age of AI: real people prove they're human — without documents and without biometrics — and carry that proof anywhere with a Spiral Pass.",
  },
  {
    q: "What does my Spiral Pass show?",
    a: "Only your verification state, humanity score, a masked wallet, and your member-since date. Visibility is opt-in; you can make it private again anytime.",
  },
  {
    q: "Can a bot fake this?",
    a: "It can try — that is the point of the design. Each fake identity needs a wallet with real history across mainnets, a fresh human check, and 90+ days of activity, which costs time and gas. Testnet farming is worth almost nothing, and caps per network mean one cheap chain never reaches the seal. A bought wallet carries its history, and we say so plainly: Spiral ID makes fake humans expensive, not impossible.",
  },
  {
    q: "Is this zero-knowledge?",
    a: "Yes, now — with honest limits. You can prove you hold the Verified Human seal with a real Groth16 zero-knowledge proof that reveals no wallet, handle or exact score, and can't be reused for the same community. The score itself is still computed on our server, which registers your commitment, and the Groth16 setup was a single-operator local ceremony — a multi-party ceremony is the next step. The signed credential (selective disclosure) still works too.",
  },
  {
    q: "Does it cost anything?",
    a: "Getting verified is free: signing a message costs nothing and no funds ever move.",
  },
] as const;

export default async function HomePage() {
  // A signed-in visitor is not a stranger: show them the dashboard,
  // not another "Get Verified". The home never checked the session
  // before, so every return visit looked logged out.
  const session = await getSession().catch(() => null);
  const loggedIn = Boolean(session);
  const demoQr = await QRCode.toDataURL("https://www.spiralid.com/@demo", {
    margin: 1,
    width: 208,
    color: { dark: "#0a0f04", light: "#bef264" },
  });
  return (
    <>
      {/* Hero */}
      <section className="hero hero-compact">
        <div className="wrap hero-grid">
          <div className="rise">
            <span className="eyebrow">Bots are cheap. Humans aren&apos;t.</span>
            <h1>
              Prove you&apos;re <span className="accent">human.</span>
            </h1>
            {/* Proposed positioning tagline (2026-12-19, awaiting Dev's
                approval — NOT a decided rebrand): the H1 and the
                "Prove you're human." line stay exactly as they are. */}
            <p className="hero-tagline">The Trust Layer for the Internet</p>
            <p className="lead">
              AI made fake people free. Spiral ID makes them{" "}
              <strong>expensive</strong>: one signature, your real on-chain
              history, a seal you carry anywhere. {NO_DOCS_BIOMETRICS_CAP},
              nothing personal to leak.
            </p>
            <div className="hero-ctas">
              {loggedIn ? (
                <Link className="btn btn-primary" href={APP_URL}>Open Dashboard</Link>
              ) : (
                <Link className="btn btn-primary" href="/verify">Get Verified</Link>
              )}
              <Link className="btn btn-outline" href="/@demo">See a Spiral Pass</Link>
            </div>
            <div className="trust-row mechanism-row" aria-label="How the mechanism works">
              <span><b>50</b> points, a fresh human check, and a wallet 90+ days old earn the seal</span>
              <span><b>5</b> mainnets counted</span>
              <span>testnet farming ≈ <b>5</b> pts, max</span>
            </div>
          </div>

          <div className="hero-visual rise rise-2">
            <Image
              className="hero-spiral"
              src="/logo.png"
              alt=""
              aria-hidden="true"
              width={640}
              height={640}
            />
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="section section-compact">
        <div className="wrap">
          <div className="section-head compact-head">
            <span className="eyebrow">The Mechanism</span>
            <h2>One signature. That&apos;s the sign-up.</h2>
          </div>
          <div className="grid home-steps">
            {STEPS.map((step, i) => (
              <section className="card feature-card" key={step.title}>
                <span className="step-num">0{i + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </section>
            ))}
          </div>
        </div>
      </section>

      {/* Where it works */}
      <section className="section section-compact">
        <div className="wrap">
          <div className="section-head compact-head">
            <span className="eyebrow">Where It Works</span>
            <h2>One seal, wherever bots show up.</h2>
          </div>
          <div className="grid home-steps">
            <section className="card feature-card">
              <span className="step-num">01</span>
              <h3>Discord communities</h3>
              <p>
                Gate a channel, a role, or a whole server on the Verified
                Human seal — real members in, bot farms out.
              </p>
            </section>
            <section className="card feature-card">
              <span className="step-num">02</span>
              <h3>Airdrop allowlists</h3>
              <p>
                Let only verified humans claim. One wallet, one human check,
                90 days of history — Sybil gets expensive fast.
              </p>
            </section>
            <section className="card feature-card">
              <span className="step-num">03</span>
              <h3>Forums &amp; votes</h3>
              <p>
                Keep sign-ups, polls, and giveaways to people who can prove
                they are one — without collecting their documents.
              </p>
            </section>
          </div>
          <div className="btn-row">
            <Link className="btn btn-primary" href="/discord">Try on Discord in 30 seconds</Link>
            <Link className="btn btn-outline" href={DOCS_URL}>Read the Docs</Link>
          </div>
        </div>
      </section>

      {/* Interactive demo, compact */}
      <section className="section section-compact home-demo">
        <div className="wrap">
          <Reveal>
            <div className="section-head compact-head">
              <span className="eyebrow">Try It</span>
              <h2>Drag it. Watch where the seal turns on.</h2>
              <p className="lead">
                A demo pass. Below 50, no seal — no manual
                review, no document that fixes it. The one exception is
                grandfathering: wallets first verified before 2026-12-18
                keep the seal until their next 90-day revalidation.
              </p>
            </div>
          </Reveal>
          <Reveal delay={100}>
            <PassDemo qrDataUrl={demoQr} />
          </Reveal>
        </div>
      </section>

      {/* Communities & developers strip */}
      <section className="section section-compact">
        <div className="wrap">
          <Reveal>
            <div className="home-strip">
              <div>
                <span className="eyebrow">For Communities &amp; Platforms</span>
                <h2>Keep the bots out. Let the humans in.</h2>
                <p>
                  {NO_DOCS_BIOMETRICS_CAP}. One API call,
                  one boolean: is a verified human on the other side?
                </p>
                <p className="home-strip-code mono">
                  GET /api/verify/@you → {"{"} &quot;verifiedHuman&quot;: true {"}"}
                </p>
              </div>
              <div className="btn-row home-strip-ctas">
                <Link className="btn btn-primary" href="/discord">Add to Discord</Link>
                <Link className="btn btn-outline" href={DOCS_URL}>Read the Docs</Link>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* FAQ + final CTA */}
      <section className="section section-compact">
        <div className="wrap home-final">
          <div>
            <span className="eyebrow">FAQ</span>
            <h2>Questions, answered</h2>
            <FaqSection items={FAQ} />
          </div>
          <div className="home-final-cta">
            <h2>Be expensive to fake.</h2>
            <p className="lead">
              Get verified once, carry the seal anywhere, and give up
              nothing about who you are.
            </p>
            <div className="btn-row">
              {loggedIn ? (
                <Link className="btn btn-primary" href={APP_URL}>Open Dashboard</Link>
              ) : (
                <Link className="btn btn-primary" href="/verify">Get Verified</Link>
              )}
              <Link className="btn btn-outline" href="/about">About Spiral ID</Link>
            </div>
            <p className="legal-note">
              By signing up, you agree to our <Link href="/terms">Terms of Service</Link> and{" "}
              <Link href="/privacy">Privacy Policy</Link>.
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
