import type { Metadata } from "next";
import Link from "next/link";
import DiscordInstallButton from "@/components/DiscordInstallButton";
import { discordConfigured, discordInstallUrl } from "@/lib/discord";
import { DOCS_URL } from "@/lib/subdomains";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Spiral ID for Discord",
  alternates: { canonical: "https://www.spiralid.com/discord" },
  openGraph: {
    title: "Spiral ID for Discord — Keep the bots out",
    description:
      "Add Spiral ID to your Discord server: members prove they're human with one wallet signature — no documents, no biometrics — and get the Verified Human role automatically.",
    url: "https://www.spiralid.com/discord",
    siteName: "Spiral ID",
    type: "website",
    images: [{ url: "https://www.spiralid.com/og.png?v=2", width: 1200, height: 630, alt: "Spiral ID logo — Prove You're Human" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Spiral ID for Discord — Keep the bots out",
    description:
      "Members prove they're human with one wallet signature and get the Verified Human role automatically. No documents. No biometrics.",
    images: ["https://www.spiralid.com/og.png?v=2"],
  },
  description:
    "Add Spiral ID to your Discord server: members prove they're human with one wallet signature — no documents, no biometrics — and get the Verified Human role automatically.",
};

const STEPS = [
  [
    "Add the bot, run /setup",
    "Install Spiral ID, then an admin runs /setup and picks the Verified Human role. On the Free plan the bar is fixed at 50 — the same bar as the seal; paid plans can set a custom minimum score. Add social:true to also let members verify without a wallet."
  ],
  [
    "Members run /verify",
    "Each member gets a private, single-use link and signs one free wallet message on spiralid.com — or, if the server enabled it, verifies without a wallet from their Discord account alone (up to 40 points, Community Verified seal at 28). No documents, no face scan, nothing to leak.",
  ],
  [
    "The role lands automatically",
    "Score at or above your bar? The Verified Human role is granted on the spot. One pass links to one Discord account — farming a second identity means farming a second wallet history, or a second aged Discord account with months of membership and roles.",
  ],
] as const;

const COMMANDS = [
  ["/verify", "Member: link a Spiral Pass and claim the Verified Human role."],
  ["/check", "Member: see your score and whether you meet this server's bar."],
  ["/unlink", "Member: unlink your pass; the role Spiral ID granted is removed."],
  ["/setup", "Admin: choose the Verified Human role (minimum score is 50 on Free, custom on paid plans). Add social:true to allow no-wallet verification."],
  ["/stats", "Admin: how many members verified in this server."],
] as const;

export default function DiscordPage() {
  const installUrl = discordInstallUrl();
  const configured = discordConfigured();
  return (
    <div className="wrap page signature-page discord-page">
      <div className="page-hero page-hero-left rise">
        <span className="eyebrow">Spiral ID for Discord</span>
        <h1>Keep the bots out. <span className="accent">Let the humans in.</span></h1>
        <p className="lead">
          Airdrop farmers, giveaway bots, fake accounts — they all share one
          weakness: no history. Spiral ID makes each member prove a real
          wallet history before they get the Verified Human role. Members
          without a wallet can verify from their Discord account instead —
          a weaker, clearly labelled Community Verified seal, up to 40
          points, only where the admin enabled it.
        </p>
        <div className="btn-row">
          {configured && installUrl ? (
            <DiscordInstallButton
              className="btn btn-primary"
              installUrl={installUrl}
              label="Add Spiral ID to Discord"
            />
          ) : (
            <span className="btn btn-primary discord-soon" aria-disabled="true">
              Bot launching soon
            </span>
          )}
          <Link className="btn btn-outline" href="/verify">Get Verified First</Link>
        </div>
        {configured && installUrl ? (
          <p className="discord-status-note">
            On your phone, this opens the Discord app if it&apos;s installed —
            otherwise it opens in your browser.
          </p>
        ) : null}
        {!configured ? (
          <p className="discord-status-note">
            The bot is built and being switched on. Installation opens here
            as soon as it&apos;s live — no fake buttons in the meantime.
          </p>
        ) : null}
        <div className="trust-row mechanism-row" aria-label="How the bot works">
          <span><b>1</b> free signature</span>
          <span><b>50</b> points bar on Free</span>
          <span><b>1</b> pass per Discord account</span>
        </div>
      </div>

      <div className="grid signature-steps discord-steps">
        {STEPS.map(([title, text], index) => (
          <section className="card feature-card" key={title}>
            <span className="step-num">0{index + 1}</span>
            <h3>{title}</h3>
            <p>{text}</p>
          </section>
        ))}
      </div>

      <section className="signature-section discord-commands">
        <div className="section-head compact-head">
          <span className="eyebrow">Commands</span>
          <h2>Five commands. That&apos;s the whole bot.</h2>
        </div>
        <div className="card discord-command-card">
          {COMMANDS.map(([command, text]) => (
            <div className="discord-command-row" key={command}>
              <code>{command}</code>
              <span>{text}</span>
            </div>
          ))}
        </div>
        <p className="discord-permissions">
          Permissions: the bot asks for <strong>Manage Roles</strong> only —
          never Administrator. It cannot read your messages. Replies are
          private to each member, and a member&apos;s score is never posted
          in your channels. Details in the <Link href={`${DOCS_URL}/#discord-bot`}>docs</Link>.
        </p>
      </section>

      <section className="section section-compact">
        <div className="home-strip">
          <div>
            <span className="eyebrow">Honest limits</span>
            <h2>Expensive to fake. Not magic.</h2>
            <p>
              A bought or aged wallet can still pass — no system is 100%
              bot-proof. What Spiral ID does is raise the price: every fake
              member needs a wallet with real history, real time, and real
              fees. At community scale, that&apos;s the difference between a
              flood and a trickle. The no-wallet path is weaker by design:
              it scores Discord account age, time in the server, roles and
              boosting (max 40, seal at 28, re-verified every 30 days), and
              a bought aged account that joined months ago and earned roles
              can still pass it — which is why servers opt into it and the
              seal is labelled Community Verified, never Verified Human.
              Blocking by MAC address is not a thing on the web — browsers
              never expose it — so abuse control is rate limits per IP and
              per browser plus velocity caps, not a MAC list.
            </p>
          </div>
          <div className="btn-row home-strip-ctas">
            {configured && installUrl ? (
              <DiscordInstallButton
                className="btn btn-primary"
                installUrl={installUrl}
                label="Add to Discord"
              />
            ) : (
              <Link className="btn btn-primary" href={`${DOCS_URL}/#discord-bot`}>Read the Docs</Link>
            )}
            <Link className="btn btn-outline" href="/trust">Trust &amp; Safety</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
