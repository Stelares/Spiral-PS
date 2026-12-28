// en dictionary, part D (sections: discordLink, giveaway, pricingSuccess, connectAuthorize, connectCallback, connectDemo, account, privacy, terms, dashboard, admin).
// Split from lib/i18n/en.ts: a single file over ~98 KB cannot be
// uploaded by scripts/deploy-vercel.py (MAX_ARG_STRLEN on
// the upload_file argv). Keep every part well under it.
export const enD = {
  discordLink: {
    metaTitle: "Link Discord",
    metaDescription: "Link your Spiral Pass to your Discord account and claim the Verified Human role.",
    eyebrow: "Spiral ID × Discord",
    heroTitleA: "One signature. ",
    heroTitleB: "Role granted.",
    leadB: " — your wallet history speaks for you.",
    checking: "Checking your session…",
    noCodeText: "This page needs the private link Discord gives you. Run ",
    noCodeTextB: " in your server and tap the button it sends.",
    noCodeBtn: "How the bot works",
    signedOutIntro:
      "Two ways to prove you're human — pick one. The link expires in 15 minutes, so don't leave this tab for long.",
    walletTitle: "With a wallet (stronger):",
    walletText: " connect your wallet and sign one free message — score 0–100, Verified Human seal at 50.",
    verifyWalletBtn: "Verify with Wallet",
    noWalletTitle: "Without a wallet:",
    noWalletText:
      " we score your Discord account itself — account age, time in this server, roles, boosting — up to 40 points, Community Verified seal at 28. Weaker proof, and only if this server enabled it. ",
    verifyWithoutBtn: "Verify without a Wallet",
    googleTitle: "With Google or a passkey:",
    googleText: " sign in, pass the human check, and link as ",
    googleTextB:
      " — authenticated account + antibot check passed. Not the Verified Human seal, and no wallet needed.",
    googleBtn: "Continue with Google / Passkey",
    basicIntroA:
      "You're signed in without a wallet. Pass the human check, then link this Discord account as ",
    basicIntroB:
      " — authenticated account + antibot check passed. Not the Verified Human seal; linking a wallet later is optional.",
    humanCheckBtn: "Take the Human Check",
    alreadyPassed: "Already passed the check? Link now.",
    linkBasicBtn: "Link as Basic Verified",
    grantedTitleSocial: "Community Verified",
    grantedTitleBasic: "Basic Verified",
    grantedTitleWallet: "Verified human",
    grantedSuffix: " — role granted.",
    grantedBasicText:
      "Head back to Discord; the Basic Verified role is already on your profile. (Authenticated account + human check passed — not the Verified Human seal.)",
    grantedWalletA: "Score ",
    grantedWalletB: ". Head back to Discord; the Verified Human role is already on your profile.",
    grantedSocialNote: " (Discord-only proof — not the Verified Human seal.)",
    linkedTitle: "Linked.",
    linkedBasicText:
      "This server hasn't picked a Basic Verified role yet — ask an admin to run /setup with a basic_role.",
    linkedScoreA: "Your score is ",
    linkedScoreB: " and this server asks for ",
    linkedScoreC: ".",
    linkedSocialRaise:
      "Older Discord accounts, longer membership here and more roles raise it — run /verify in Discord again later, or verify with a wallet for the full 0–100 score.",
    linkedWalletRaise:
      "Grow your on-chain activity, hit Recheck Score in your dashboard, then run /verify in Discord again to claim the role.",
    openDashboard: "Open Dashboard",
    tryAgain: "Try Again",
    linkErrorDefault: "Linking failed. Run /verify in Discord for a fresh link.",
    linkErrorNetwork: "Network hiccup. Check your connection and try again.",
    linkConfirmText:
      "Link this Spiral Pass to your Discord account? One pass, one Discord account — that's what keeps the bots expensive.",
    linkClaimBtn: "Link & Claim Role",
  },
  giveaway: {
    metaTitle: "Spiral ID for Giveaways",
    metaDescription:
      "Giveaway bots farm entries for free. Spiral ID makes each entrant prove a real wallet history — or an aged Discord account — before they can enter. No documents, no biometrics.",
    metaOgTitle: "Spiral ID for Giveaways — Only humans win",
    metaTwitterDescription:
      "Giveaway bots farm entries for free. Members prove they're human in a minute — with a wallet, or without one using Discord.",
    eyebrow: "Spiral ID for giveaways",
    heroTitleA: "Your giveaway. ",
    heroTitleB: "Only humans win.",
    lead: "Giveaway bots farm entries for free — one person, a hundred accounts, and your real members never had a chance. Spiral ID makes each entrant prove a real history before they can enter: one wallet signature, or an aged Discord account. No documents, no face scan, nothing to leak.",
    addBot: "Add Spiral ID to Discord",
    botSoon: "Bot launching soon",
    seePricing: "See Pricing",
    mechAria: "Giveaway facts",
    mech1: " free signature",
    mech2: " points bar on Free",
    mech3: " verified / month on Free",
    step2Title: "Members verify in a minute",
    step2Text:
      "Each member connects a wallet, signs one free message, and gets a score from their real on-chain history — 50 or more, a fresh human check and a wallet active 90+ days earn the Verified Human seal. No wallet? See the no-wallet path below.",
    step3Title: "Draw from verified humans only",
    step3Text:
      "Gate the giveaway channel or entry role to Verified Human members, and draw the winner from people who proved they're human. /stats shows how many members verified in your server.",
    waysEyebrow: "Two ways to prove",
    waysTitle: "One bar for wallets. A lower one for Discord alone.",
    ways: [
      {
        title: "With a wallet — Verified Human",
        text: "Score 0–100 from on-chain history across 5 EVM mainnets: account age, transactions, networks, time. 50 or more, a fresh human check and a wallet active 90+ days earn the Verified Human seal. The full-strength check — use it for any giveaway value.",
      },
      {
        title: "Without a wallet — Community Verified",
        text: "Scores Discord account age, time in the server, roles and boosting: max 40, seal at 28, re-verified every 30 days. Weaker by design and clearly labelled — for low-value giveaways only (under about $10 per account). The server opts into it; it is never Verified Human.",
      },
    ],
    onePassA:
      "One pass links to one Discord account — farming a second entry means farming a second wallet history, or a second aged Discord account with months of membership and roles. Details in the ",
    onePassB: ".",
    onePassDocs: "docs",
    honestEyebrow: "Honest limits",
    honestTitle: "Expensive to fake. Not magic.",
    honestText:
      "A bought or aged wallet can still pass — no system is 100% bot-proof. What Spiral ID does is raise the price: every fake entry needs a wallet with real history, real time, and real fees. And the no-wallet path is weaker on purpose: a bought aged account that joined months ago and earned roles can still pass it, which is why it only fits low-value giveaways and the seal is labelled Community Verified, never Verified Human. At community scale, the difference between a flood and a trickle is the price of faking one more account.",
    readDocs: "Read the Docs",
    trustSafety: "Trust & Safety",
    faqEyebrow: "FAQ",
    faqTitle: "Questions, answered",
    faq: [
      {
        q: "Do members need a wallet to enter?",
        a: "No. Members with a wallet verify with one free signature. Members without one can verify from their Discord account alone — if the admin enabled the no-wallet path with /setup social:true. See \"Without a wallet — Community Verified\" above for how it works and its limits.",
      },
      {
        q: "What if a real member scores below 50?",
        a: "They don't get the role yet. Their score grows as their wallet history grows — age, activity and networks all count — and they can re-check any time. A brand-new wallet with no history scores low on purpose: that's the price bots pay too.",
      },
      {
        q: "Does the bot read our messages?",
        a: "No. The bot asks for Manage Roles only — never Administrator — and cannot read messages. It grants the role, nothing else. A member's score is never posted in your channels.",
      },
      {
        q: "What does it cost?",
        a: "Free for members, always. For the server, the Free plan covers 1 server and up to 100 verified members a month — enough for most small giveaways. Community ($9/month) is unlimited, with a custom minimum score.",
      },
    ],
    finalTitle: "Be expensive to fake.",
    finalText:
      "Set up the free test on your next giveaway — your members verify in a minute, and only humans can win.",
    discordBtn: "Spiral ID for Discord",
  },
  pricingSuccess: {
    metaTitle: "Payment successful",
    metaDescription: "Your Spiral ID plan payment went through — activate it on your Discord server.",
    eyebrow: "Payment successful",
    heroTitleA: "Paid. ",
    heroTitleB: "Now point it at your server.",
    lead: "Stripe confirmed your payment. One last step: tell us which Discord server this plan belongs to, and it activates as soon as you claim it here. If you already picked your server before paying, the plan is active on it — no claim needed.",
    receiptTitle: "Find your receipt",
    receiptTextA:
      "This page needs the checkout session from Stripe. Open the payment confirmation link from your receipt email, or write to ",
    receiptTextB: " with the email you paid with and your server name — we activate it by hand.",
    noteA:
      "Nothing is charged again automatically beyond your plan: monthly plans renew through Stripe, and you can cancel anytime from the Stripe receipt or by emailing ",
    noteB: ".",
    backPricing: "Back to Pricing",
    addBot: "Add the Bot",
    claimTitle: "Activate it on your server",
    claimText:
      "Paste your Discord server ID and the email you paid with. To copy the server ID: turn on Developer Mode in Discord, right-click your server name, Copy Server ID.",
    claimGuildLabel: "Discord server ID",
    claimGuildPlaceholder: "1582737720625860640",
    claimEmailLabel: "Email used at checkout",
    claimEmailPlaceholder: "you@community.com",
    claimActivate: "Activate plan",
    claimActivating: "Activating…",
    claimErrorDefault: "Could not activate the plan",
    claimErrorNetwork: "Network error — try again",
    claimDoneTitle: "Plan active",
    claimDoneA: "The ",
    claimDoneB: " plan is now active on your server. Members can verify with ",
    claimDoneC: " and your limits update immediately.",
    claimEndsA: " This campaign runs until ",
    claimEndsB: ".",
    claimStatsA: "Run ",
    claimStatsB: " in your server to see the plan and usage. Questions? ",
  },
  pricingCancelled: {
    metaTitle: "Checkout cancelled",
    metaDescription: "Your Spiral ID checkout was cancelled — nothing was charged.",
    eyebrow: "Checkout cancelled",
    heroTitleA: "No charge. ",
    heroTitleB: "Nothing changed.",
    lead: "You left checkout before paying, so nothing was charged and your plan did not change. Free still covers up to 100 verified members a month.",
    backPricing: "Back to Pricing",
    addBot: "Add the Bot",
  },
  connectAuthorize: {
    eyebrow: "Spiral Connect",
    invalidTitleA: "Sign-in request ",
    invalidTitleB: "not valid.",
    invalidDefault: "This authorization request could not be validated.",
    signInTitleA: "Sign in with ",
    signInTitleB: "Spiral ID?",
    leadA: " is asking to sign you in with your Spiral ID. Approve only if you recognize this app.",
    learnTitleA: "What ",
    learnTitleB: " will learn",
    learnText:
      "Uncheck anything you would rather not share — the app only gets what stays checked. Signing in itself is always included and cannot be unchecked.",
    notLearnText:
      "It will not learn your wallet address or your exact score — those are never shared. Your ID here is private to this app and cannot be linked to your ID in any other app.",
    requiredNote: " (Required — this is the sign-in itself.)",
    approveBtn: "Approve sign-in",
    denyBtn: "Deny",
    scopes: {
      openid: {
        title: "Sign you in",
        detail: "Required. The app learns a private ID for you that only it can use — not your wallet, not your name.",
      },
      "profile-minimal": {
        title: "Your Spiral Pass handle",
        detail: "Your public @handle, if you set one. Nothing else about your pass.",
      },
      verified_human: {
        title: "Whether you hold the Verified Human seal",
        detail: "A simple yes or no. The app never sees your wallet address.",
      },
      basic_verified: {
        title: "Whether you hold Basic Verified",
        detail:
          "A simple yes or no: your signed-in account passed the human check. It is not the Verified Human seal — that needs a wallet, 50+ points, and a wallet active 90+ days.",
      },
      score_band: {
        title: "Your score band",
        detail: "A coarse band — below 50, 50–74, or 75–100. Never your exact score.",
      },
    },
  },
  connectCallback: {
    eyebrow: "Spiral Connect — Demo",
    heroTitleA: "Signed in with ",
    heroTitleB: "Spiral ID.",
    exchanging: "Exchanging the authorization code…",
    errorPrefix: "Sign-in was not completed: ",
    noCode: "No authorization code was returned.",
    noPkce: "This browser did not start the sign-in (missing PKCE data). Start again from the demo page.",
    stateMismatch: "State mismatch — this response does not belong to the sign-in this browser started.",
    tokenFailed: "token exchange failed",
    claimsTitle: "Verified ID-token claims",
    subLabel: "Your ID for this app (sub)",
    verifiedHumanLabel: "Verified Human",
    scoreBandLabel: "Score band",
    yes: "Yes",
    no: "No",
    claimsTextA:
      "That is everything the app learned: a private ID, whether you hold the Verified Human seal, and a coarse score band. No wallet address, no exact score. In a real integration the app verifies this token's signature against ",
    claimsTextB: " before trusting it.",
    claimsJwks: "/.well-known/jwks.json",
  },
  connectDemo: {
    metaTitle: "Spiral Connect — Demo",
    metaDescription:
      "Demo of Continue with Spiral ID: the real Authorization Code flow with PKCE against this site — sign in, consent, and see the verified ID-token claims. Dev/test only.",
    eyebrow: "Spiral Connect — Demo",
    heroTitleA: "Continue with ",
    heroTitleB: "Spiral ID.",
    leadA:
      "One login for any app, proving you are human — without documents, without biometrics, and without handing the app your wallet or your exact score. This demo runs the real flow against this site for the public demo client ",
    leadB: ".",
    leadClient: "spiral-demo",
    googleBtn: "Continue with Google",
    spiralBtn: "Continue with Spiral ID",
    starting: "Starting sign-in…",
    googleNote:
      "Google sign-in is an integrator option: Spiral ID does not provide a Google provider. The app integrating Spiral Connect configures its own Google OAuth client and redirect URI; Spiral ID never sees Google credentials.",
    demoNoteA: "Continue with Spiral ID runs the real flow for the public demo client ",
    demoNoteB:
      ": your browser generates the PKCE verifier and challenge, you sign in with your wallet and approve the requested scopes, and the callback page shows the verified ID-token claims (your private ID for this app, Verified Human, score band). Scopes here: openid + verified_human + score_band — no wallet address, no exact score.",
    howTitle: "How the demo flow works",
    steps: [
      {
        title: "PKCE (S256).",
        text: "Your browser generates a secret code verifier and sends only its SHA-256 challenge with the login request — so a stolen authorization code is useless on its own.",
      },
      {
        title: "State & nonce.",
        text: "Fresh random values bind this login to this browser and stop replay and CSRF.",
      },
      {
        title: "Sign in & consent.",
        text: "You sign in with your wallet (or identity) and approve the requested scopes on the consent page — the app only learns what you approve.",
      },
      {
        title: "Code exchange.",
        text: "The callback page exchanges the single-use authorization code for access, ID and refresh tokens, and shows the verified ID-token claims.",
      },
      {
        title: "Granular scopes.",
        text: "The demo asks for openid + verified_human + score_band only. The app learns a pairwise pseudonym and whether you are verified — never your wallet address or your exact score.",
      },
      {
        title: "Registered redirects only.",
        text: "The authorization code can only return to a redirect URI the app registered in advance (localhost here, spiralid.com subdomains in production).",
      },
    ],
    googlePara:
      "Google appears as an option because integrators may offer it alongside Spiral ID — each integrator configures its own Google provider. Spiral ID builds no Google provider and calls no Google API. Passkeys/WebAuthn are a future step, pending a browser/platform support decision.",
  },
  account: {
    metaTitle: "Account",
    metaDescription: "Your Spiral ID account: linked sign-in methods, recovery codes, and sign-out.",
    eyebrow: "Account",
    heroTitleA: "Your ",
    heroTitleB: "account.",
    lead: "Every way you can sign in to this Spiral identity — and how to get back in if you lose them all.",
    emailExists:
      "An account with this email already exists under a different sign-in method. We created a separate Spiral identity for this sign-in — your accounts were not merged. Link your wallet below if this is the same person.",
    linkedTitle: "Linked sign-in methods",
    linkedText:
      "Each method below opens this same Spiral identity. Linking is explicit — signing in with a new provider never merges two identities on its own.",
    onlyMethodNote:
      "This is your only sign-in method. Link another one below before unlinking it — an identity with no way back in is locked out.",
    linkWallet: "Link a wallet",
    linkGoogle: "Link Google",
    linkGoogleDisabled: "Link Google — not configured",
    linkGoogleDisabledTitle: "Google sign-in is not configured yet",
    walletOnlyNote:
      "You are signed in with your wallet only, so there is no Spiral identity to link to yet. Linking Google here creates one and binds your wallet to it.",
    recoveryTitle: "Recovery codes",
    recoveryText:
      "Ten single-use codes that sign you back in if you lose every other method. Generating new ones invalidates the old unused ones. Save them somewhere safe — we store only hashes, so they can never be shown again.",
    recoveryNoIdentity:
      "Recovery codes belong to a Spiral identity. Link Google above (or sign in with an identity) to set them up.",
    saveNow: "Save these now — they will not be shown again.",
    generateBtn: "Generate recovery codes",
    generateNewBtn: "Generate new recovery codes",
    signOutTitle: "Sign out",
    signOutText:
      "Signing out everywhere ends this identity's sessions on every device and browser — including wallet sessions linked to it.",
    signOutEverywhere: "Sign out everywhere",
    signOutHere: "Sign out here",
    unlinkBtn: "Unlink",
    unlinkedSuffixM: " unlinked.",
    unlinkedSuffixF: " unlinked.",
    unlinkError: "Could not unlink that sign-in method.",
    signOutEverywhereError: "Could not sign out everywhere. Please try again.",
    codesError: "Could not generate recovery codes.",
    providerWallet: "Wallet",
    providerGoogle: "Google",
    providerPasskey: "Passkey",
    providerRecovery: "Recovery code",
  },
  privacy: {
    metaTitle: "Privacy Policy",
    metaDescription: "How Spiral ID handles your data: proof of humanity without documents or biometrics.",
    eyebrow: "Privacy",
    title: "Privacy Policy",
    updated: "Last updated: December 15, 2026",
    divergenceNote:
      "This page is a translation of the English original. In case of divergence, the English version prevails.",
    introA: "Spiral ID lets you prove you're human ",
    introB:
      ". This policy explains, in plain language, the small amount of data we do handle, why, and the choices you have. For privacy questions or requests, contact ",
    introC: ".",
    sections: [
      {
        heading: "What we never collect",
        paras: [],
        items: [
          "No government documents, passports or ID numbers.",
          "No biometrics: no fingerprints, facial recognition or iris scans.",
          "No password, seed phrase or private key — never enter them anywhere that claims to be Spiral ID.",
          "No name, e-mail address or phone number is required to verify or hold a Spiral Pass.",
          "We never take custody of your funds. Signing a sign-in message is free and moves nothing.",
        ],
        leaded: [],
      },
      {
        heading: "What we collect",
        paras: [],
        items: [],
        leaded: [
          {
            lead: "Wallet address:",
            text: "the public address you connect and sign with. A wallet address is public on-chain, but it can still be personal data when it can be linked to a person, and we treat it that way.",
          },
          {
            lead: "Humanity score:",
            text: "a 0–100 score and seal state computed on our server from your wallet's public on-chain activity (transaction counts and native-balance presence) across EVM networks such as Ethereum, Polygon, Base, Arbitrum and Optimism, plus limited testnet activity.",
          },
          {
            lead: "Spiral Pass settings:",
            text: "your optional handle, short pass code, visibility choice (private by default) and member-since date.",
          },
          {
            lead: "Sign-in data:",
            text: "a one-time nonce (a random value you sign to prove control of the wallet), stored encrypted and valid for about 10 minutes, and a session cookie described below.",
          },
          {
            lead: "API keys, if you create them:",
            text: "only a salted hash of each key — never the key itself — plus a label you choose, a usage count and last-used time.",
          },
          {
            lead: "Technical and security data:",
            text: "standard server logs and rate-limit records used to run and protect the service. Rate-limit buckets are stored under hashed identifiers, not as plain IP addresses or wallet addresses.",
          },
          {
            lead: "If you e-mail us:",
            text: "your e-mail address and whatever you include in the message.",
          },
        ],
      },
      {
        heading: "Cookies",
        paras: [
          "We use a signed, http-only, Secure session cookie to keep you signed in for up to 30 days. Signing out clears it and revokes that session on our server. We do not use this cookie for advertising.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Why we use this data",
        paras: [
          "Only to operate Spiral ID: proving you control your wallet, computing your score, issuing and displaying your Spiral Pass, answering verification requests, providing the API, and preventing bots, abuse and attacks. Depending on where you live, the legal bases are performing the service you asked for, our legitimate interest in security and anti-abuse, your consent where you opt in (for example, making your pass public), and legal obligations where they apply. We do not sell personal data.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "What is public, and what is shared",
        paras: [],
        items: [],
        leaded: [
          {
            lead: "Your Spiral Pass is private by default.",
            text: "Private passes return \"not found\" on the pass page, the API and the badge. If you make your pass public, anyone with the link can see your seal, score, masked wallet address, handle or short code, and member-since date. You can make it private again at any time.",
          },
          {
            lead: "Wallet lookups:",
            text: "because a score is derived from public on-chain activity, our public API can return the score and seal state for any wallet address someone queries — including a wallet whose pass is private. It does not reveal a private pass, handle or member-since date.",
          },
          {
            lead: "Blockchain endpoints:",
            text: "to read public activity, we send the wallet address being scored to public RPC endpoints for the relevant networks. Those operators can see the address queried, as anyone can on a block explorer.",
          },
          {
            lead: "Infrastructure providers:",
            text: "hosting, database, rate-limiting and e-mail providers process data on our behalf so the service can run. They may operate in other countries, so data may be processed outside your country.",
          },
          {
            lead: "Human check:",
            text: "if you take the optional human check, Cloudflare Turnstile runs its client-side checks in your browser. We only receive whether the check passed, and we store a hash of the challenge token to prevent reuse — no documents and no biometric data.",
          },
          {
            lead: "Legal requests:",
            text: "we may disclose the limited data we hold if required by law or a valid legal process.",
          },
        ],
      },
      {
        heading: "Public blockchain data",
        paras: [
          "On-chain activity is public by nature and outside our control. Anyone can see transactions linked to a wallet address on a block explorer, and we cannot delete or change blockchain records. Deleting your Spiral ID data does not erase your on-chain history, and a score can always be recomputed from that public activity.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "How long we keep data",
        paras: [
          "Your wallet address, score, pass settings and API key hashes are kept while your Spiral ID exists, until you delete them or ask us to. Nonces expire within minutes and sessions within 30 days; revoked session records and rate-limit data are kept only as long as needed for security. Server logs and any backups are kept only as long as reasonably needed for operations and security, then deleted or overwritten in the ordinary course.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Your choices and rights",
        paras: [
          {
            pre: "From your dashboard you can make your pass private, change or remove your handle, revoke API keys and sign out. To request access to, correction of, or deletion of your Spiral ID data — or to object to or restrict a use, or withdraw consent where consent was the basis — e-mail ",
            link: "privacy@spiralid.com",
            post: ". So we do not act on someone else's data, we may ask you to sign a message with your wallet to prove you control it; we will not ask for documents, your seed phrase or your private key. We will respond within the timeframe required by the law that applies to you.",
          },
          "Laws such as Brazil's LGPD and the EU/UK GDPR may give you additional rights, including complaining to your local data protection authority (in Brazil, the ANPD). Deletion has limits we cannot override: public blockchain records, copies of a pass you made public that others saved, and data we must keep for security or legal reasons. If you sign in again after deletion, a new Spiral ID record will be created.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Security",
        paras: [
          {
            pre: "Traffic is encrypted with TLS and HSTS. Sign-in uses a single-use, short-lived nonce stored with AES-256-GCM envelope encryption, so a captured signature cannot be replayed. API keys are shown once, stored only as hashes and revocable immediately. We apply rate limits, security headers and input validation across the service. No system is perfectly secure; if you find a vulnerability, please tell us at ",
            link: "privacy@spiralid.com",
            post: ".",
          },
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Children",
        paras: [
          "Spiral ID is not directed to children and is intended for adults (see our Terms). If you believe a child has provided us data, contact us and we will delete it.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "Changes",
        paras: [
          "If this policy changes, we will update this page and its date, and highlight material changes here. Continued use of Spiral ID after a change takes effect means you accept the updated policy.",
        ],
        items: [],
        leaded: [],
      },
    ],
  },
  terms: {
    metaTitle: "Terms of Service",
    metaDescription: "Spiral ID terms of service: proof of humanity without documents or biometrics.",
    eyebrow: "Terms",
    title: "Terms of Service",
    updated: "Last updated: December 15, 2026",
    divergenceNote:
      "This page is a translation of the English original. In case of divergence, the English version prevails.",
    intro: {
      pre: "By using Spiral ID — the website, Spiral Pass and public API — you agree to these terms and to our Privacy Policy. If you do not agree, do not use the service. Questions: ",
      link: "legal@spiralid.com",
      post: ".",
    },
    sections: [
      {
        heading: "1. Eligibility",
        paras: [
          "You must be at least 18 years old and legally able to agree to these terms. If you use Spiral ID or its API for an organization, you confirm you are authorized to bind that organization. You are responsible for complying with the laws that apply to you.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "2. The service",
        paras: [
          {
            pre: "Spiral ID is a proof-of-humanity signal. You connect a wallet and sign a free message to prove you control it — no documents, no biometrics, no password, and no transaction or token approval. We compute a humanity score (0–100) on our server from the wallet's public on-chain activity across several networks; a score of 50 or above, together with a fresh human check and a wallet active 90+ days, earns the Verified Human seal, which you can share through a Spiral Pass at ",
            code: "spiralid.com/@handle",
            mid: " or a short ",
            code2: "spiralid.com/p/<code>",
            post: " link. We never take custody of your funds or keys.",
          },
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "3. What the score is — and is not",
        paras: [
          "The score is an activity signal, not a guarantee. It does not prove legal identity, uniqueness, intent or trustworthiness, and it is not a zero-knowledge proof by itself: today it is computed on our server from public data, and we do not claim otherwise. Activity can be farmed or a wallet with history can change hands, so the seal raises the cost of fake humanity rather than eliminating it. Scores, thresholds and methodology can change as we improve the system, and your score can go up or down as activity and network data change. Communities and platforms decide for themselves how to use the signal.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "4. Your responsibilities",
        paras: [],
        items: [
          "Only verify wallets you control, and keep your wallet, keys and devices secure. We never ask for your seed phrase or private key.",
          "You are responsible for activity under your wallet, pass and API keys.",
          "Keep your pass visibility and handle settings as you intend them; a public pass is visible to anyone with the link.",
        ],
        leaded: [],
      },
      {
        heading: "5. Acceptable use",
        paras: [
          "You must not:",
          {
            pre: "If you find a security vulnerability, please report it to ",
            link: "privacy@spiralid.com",
            post: " instead of exploiting it.",
          },
        ],
        items: [
          "use bots, scripts or automation to create passes, farm scores or simulate human activity;",
          "operate multiple wallets or passes to evade one-person limits, bans, rate limits or eligibility rules, or to claim rewards meant for distinct people (Sybil abuse);",
          "buy, sell, rent or transfer a wallet, pass, handle or seal to misrepresent who is behind it;",
          "impersonate another person or organization, or use a handle that infringes trademarks or misleads others;",
          "scrape, enumerate or probe passes, handles or short codes, or try to access private passes or other users' data;",
          "interfere with, overload or attack the service, bypass rate limits or security controls, or use Spiral ID to break the law or facilitate fraud.",
        ],
        leaded: [],
      },
      {
        heading: "6. Spiral Pass and handles",
        paras: [
          "Your pass is private until you make it public, and you can make it private or remove your handle at any time from your dashboard. Handles are first-come and may be reclaimed if they impersonate others, infringe rights, are reserved, or violate these terms. A pass is a signal about a wallet's activity, not an identity document, and must not be presented as one.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "7. API and API keys",
        paras: [],
        items: [
          "The public verification API lets communities and platforms check a public pass or a wallet's score. Private passes return \"not found\".",
          "Rate limits apply: currently 60 requests/minute per IP without a key, and 600 requests/minute per key and per IP with a valid key. We may change limits to protect the service.",
          "API keys are shown in full once, stored by us only as hashes, and are your responsibility: keep them secret, do not share or embed them in public code, and revoke any key you suspect is exposed. Activity using your key is treated as yours. Up to 10 active keys per wallet.",
          "Do not use the API to build profiles of individuals beyond the verification state it returns, to enumerate passes or wallets at scale, or to resell raw API access. Cache respectfully and honor rate-limit responses.",
        ],
        leaded: [],
      },
      {
        heading: "8. Third-party services and networks",
        paras: [
          "Spiral ID depends on your wallet provider, public blockchain networks and RPC endpoints, and infrastructure providers. We do not control them; their data can be delayed, incomplete or unavailable, and their own terms apply to your use of them. On-chain transactions you make elsewhere are your responsibility and are irreversible.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "9. Ownership",
        paras: [
          "Spiral ID, its name, logo, seal, website and software belong to Spiral ID or its licensors. These terms give you a limited, non-exclusive, revocable right to use the service and to display your own Spiral Pass and badge truthfully. Your wallet and on-chain activity remain yours. If you send us feedback, we may use it to improve the service without owing you anything.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "10. Suspension and termination",
        paras: [
          "We may suspend or terminate access, revoke API keys, reclaim handles or make a pass private if you violate these terms, abuse the service, or create risk for Spiral ID or others — immediately where needed to stop ongoing abuse. You may stop using Spiral ID at any time, make your pass private, revoke your keys, and request deletion of your data as described in the Privacy Policy. Sections that by nature should survive termination (ownership, liability, and these sentences) do so.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "11. Availability and disclaimers",
        paras: [
          "The service is provided \"as is\" and \"as available\", without warranties of any kind. We do not promise that the service will be uninterrupted or error-free, that any score is accurate or complete, or that any community will accept a Spiral Pass. We may change, suspend or discontinue features, including score methodology and API behavior, while keeping the published API contract as stable as we reasonably can.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "12. Limitation of liability",
        paras: [
          "To the maximum extent permitted by law, Spiral ID is not liable for indirect, incidental or consequential damages, lost profits, lost rewards or airdrops, or losses from decisions you or third parties make based on a score or seal, from wallet or key compromise on your side, or from third-party networks and services. Nothing in these terms limits liability that cannot be limited by law, or rights you have under applicable consumer or data-protection law.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "13. Changes to these terms",
        paras: [
          "We may update these terms as the service evolves. The updated version will be posted here with a new date, and material changes will be highlighted here. Continued use after a change takes effect means you accept the updated terms; if you do not accept them, stop using the service.",
        ],
        items: [],
        leaded: [],
      },
      {
        heading: "14. Contact",
        paras: [
          {
            pre: "Legal questions about these terms: ",
            link: "legal@spiralid.com",
            mid: ". Privacy questions and data requests: ",
            link2: "privacy@spiralid.com",
            post: ".",
          },
        ],
        items: [],
        leaded: [],
      },
    ],
  },
  dashboard: {
    metaTitle: "Dashboard",
    metaDescription:
      "Your Spiral ID dashboard: humanity score, Spiral Pass visibility and handle.",
    eyebrow: "Spiral ID — Dashboard",
    navAria: "Dashboard sections",
    copied: "Copied ✓",
    copy: "Copy",
    done: "Done",
    copyCredential: "Copy Credential",
    issueCredential: "Issue Credential",
    sections: {
      overview: { label: "Overview", short: "Overview", hint: "Seal & score" },
      spiralPass: { label: "Spiral Pass", short: "Pass", hint: "Share your proof" },
      score: { label: "Score", short: "Score", hint: "Signals & caps" },
      developers: { label: "Developers", short: "Devs", hint: "API & credential" },
      security: { label: "Security", short: "Security", hint: "Session & access" },
    },
    sealStates: {
      verifiedHuman: "Verified Human",
      notVerified: "Not Verified Yet",
      accountVerified: "Account Verified",
      basicVerified: "Basic Verified",
      walletLinked: "Wallet Linked",
      communityVerified: "Community Verified",
    },
    missing: {
      wallet: "a linked wallet",
      score: "50 points",
      humanCheck: "a fresh human check",
      walletAge: "a wallet active 90+ days",
    },
    joinAnd: " and ",
    actionFailed: "Action failed. Try again.",
    passIdCopied: "Pass ID copied.",
    passIdCopyFailed: "Could not copy the Pass ID. Try again.",
    scoreUpdated: "Score updated: {n} / 100.",
    recheckFailed: "Could not recheck your score. Try again.",
    apiKeyCreated: "API key created. Copy it now — it won't be shown again.",
    apiKeyCreateFailed: "Could not create the API key.",
    apiKeyRevoked: "API key revoked. It stops working immediately.",
    apiKeyRevokeFailed: "Could not revoke the API key.",
    credentialIssued: "Signed credential issued. It reveals no wallet and no exact score.",
    credentialFailed: "Could not issue the credential.",
    basicCredentialIssued:
      "Basic Verified credential issued. It proves only that your account passed the human check — never the Verified Human seal.",
    basicCredentialCopied: "Basic Verified credential copied.",
    basicCredentialFailed: "Could not issue the Basic Verified credential.",
    zkNeedsSeal:
      "Zero-knowledge proofs need the Verified Human seal — score 50+, a fresh human check, and a wallet active 90+ days.",
    zkCommitmentRegistered:
      "ZK commitment registered for 30 days. Save your secret — losing it means this commitment can't be used.",
    zkCommitmentFailed: "Could not register the ZK commitment.",
    zkAudienceInvalid:
      "Audience must be 1–64 characters: letters, numbers, dot, dash or underscore.",
    zkProofVerified:
      "Zero-knowledge proof verified — no wallet or exact score was revealed.",
    zkProofFailed: "Could not create the ZK proof.",
    zkProofArtifactFailed:
      "Could not load the proving files. Check your connection and try again.",
    zkProofTimeout:
      "Proving took too long on this device. Close other tabs and try again.",
    zkScopedInvalid:
      "App and action must be 1–32 characters: letters, numbers, dash or underscore — no dots.",
    zkAppLabel: "App ID",
    zkAppPlaceholder: "App — e.g. my-discord-app",
    zkActionLabel: "Action ID",
    zkActionPlaceholder: "Action — e.g. vote",
    zkScopedNote:
      "Scope the proof to one app + action: the same secret proves separately per app and action, so a proof can't be replayed elsewhere. Leave both blank to prove for the audience above instead.",
    zkScopedAudienceLabel: "Scoped audience",
    loadErrorTitle: "Couldn't load your dashboard",
    loadErrorText: "Check your connection and try again.",
    tryAgain: "Try Again",
    loading: "Loading…",
    // Onboarding checklist (Area 3): verify → pass → seal, from
    // real account state. Shown only while something is pending —
    // a finished account never sees it.
    onboarding: {
      title: "What to do next",
      pending: "To do",
      verifyLabel: "Verify your account",
      verifyHint: "Take the human check — no wallet needed — or link a wallet.",
      passLabel: "Create your Spiral Pass",
      passHint: "Verify once and your pass is created with your score.",
      sealLabel: "Earn the Verified Human seal",
      sealHint: "Score 50+, a fresh human check, and a wallet active 90+ days.",
    },
    mobileScoreVerified: "Verified Human, score {n} of 100",
    mobileScoreUnverified: "Score {n} of 100, not verified yet",
    bell: {
      title: "Notifications",
      unreadOne: "Notifications, 1 unread",
      unreadOtherA: "Notifications, ",
      unreadOtherB: " unread",
      accountStatus: "account status",
      empty: "You're all caught up. Nothing needs your attention.",
      foot: "Live account status — no push notifications yet.",
    },
    welcomeBack: "Welcome back, human.",
    almostThere: "Almost there.",
    basicVerifiedHeading: "Basic Verified.",
    chooseHow: "Choose how to verify.",
    subSealActive: "Your seal is active. Manage your pass, score and sharing below.",
    subPassExists: "Your pass exists — now earn the Verified Human seal.",
    subBasicVerified:
      "Your account passed the human check. Issue a Basic Verified credential below, or link a wallet toward the Verified Human seal.",
    subWalletLinked: "Your wallet is linked — verify once to create your Spiral Pass.",
    subSignedIn: "You're signed in. Pick a verification path — no wallet needed.",
    notifications: {
      basicVerifiedBody:
        "Your account passed the human check. Issue a signed Basic Verified credential here, or link a wallet toward the Verified Human seal.",
      createPassTitle: "Create your Spiral Pass",
      createPassBody: "Your wallet is linked — verify once to create your pass.",
      verifyChoiceTitle: "Choose how to verify",
      verifyChoiceBody: "A human check needs no wallet; linking a wallet adds on-chain evidence.",
      sealActiveTitle: "Verified Human seal is active",
      sealActiveBody: "Score {n} / 100. Share your Spiral Pass anywhere.",
      humanCheckNeededTitle: "Human check needed for your seal",
      humanCheckNeededBody: "Score {n} / 100 — the seal also needs {missing}.",
      pointsToSealOne: "{n} point to your seal",
      pointsToSealOther: "{n} points to your seal",
      pointsToSealBody:
        "Score {n} / 100 — the seal starts at 50. Mainnet activity counts most.",
      grandfatheredTitle: "Seal from on-chain activity",
      grandfatheredBody:
        "At your next revalidation, a fresh human check is required to keep the Verified Human seal.",
      grandfatheredBodyWithDate:
        "At your next revalidation ({date}), a fresh human check is required to keep the Verified Human seal.",
      scorePartialTitle: "Some networks couldn't be read",
      scorePartialBody: "Your stored score is protected. Recheck in a moment.",
      passPrivateTitle: "Your pass is private",
      passPrivateBody: "Only you can see it. Make it public to share your link.",
      passNoHandleTitle: "Claim your @handle",
      passNoHandleBody: "Your pass is public. A handle makes your link spiralid.com/@you.",
      passLiveTitle: "Your pass is live",
      passLiveBody: "spiralid.com/@{handle} — copy and share it anywhere.",
      apiKeysActiveOne: "1 API key active",
      apiKeysActiveOther: "{n} API keys active",
      apiKeysActiveBody: "Communities can verify with your key. Revoke anytime.",
      sessionExpiringTitle: "Session expires soon",
      sessionExpiringBody: "This sign-in ends {date}. Sign again to stay in.",
      soon: "soon",
    },
    noPass: {
      basicIntroA: "Your signed-in account passed the human check",
      basicIntroValidUntil: " — valid until {date}",
      basicIntroB:
        ". That is what Basic Verified means: an authenticated account plus a passed antibot check. It is not the Verified Human seal and never implies a unique identity — the seal needs a wallet, 50+ points, and a wallet active 90+ days.",
      basicCredTitle: "Signed Basic Verified credential",
      basicCredText:
        "Prove the basic level to one community without revealing anything else. The community verifies the signature offline. It dies when your human check expires.",
      basicCredIssuedTitle: "Your Basic Verified credential",
      basicCredIssuedNote: " — share it with that community only.",
      audienceLabel: "Audience",
      audiencePlaceholder: "Audience — e.g. my-discord",
      linkWalletOptional: "Link a Wallet (optional)",
      linkWalletNote:
        "Linking a wallet is optional — it adds on-chain evidence toward the Verified Human seal.",
      walletLinkedTitle: "Your wallet is linked",
      walletLinkedText: "Verify once to create your Spiral Pass and compute your score.",
      signedInTitle: "You're signed in",
      signedInText:
        "You're signed in. A human check takes a minute and needs no wallet; linking a wallet adds your on-chain history as evidence; Discord works without a wallet too.",
      takeHumanCheck: "Take the Human Check",
      linkWallet: "Link a Wallet",
      humanCheckNote:
        "Passing the human check is one piece of evidence. It does not by itself prove you are human.",
      passPanelText:
        "Your Spiral Pass is created when you verify — it holds your seal and score, and you choose a handle and whether it is public. Until then there is nothing to share.",
      noPassYet: "No pass yet",
      scorePanelText:
        "The score is computed on the server from real on-chain activity once you link a wallet. Caps per network stop farming; testnet is worth little. The score is one part of the Verified Human seal — it also needs a fresh human check and a wallet active 90+ days.",
      noScoreYet: "No score yet",
      sealThreshold: "Seal threshold",
      sealThresholdValue: "50 / 100 points + human check + 90-day wallet",
      stillNeeded: "Still needed",
      stillNeededWallet: "A linked wallet — start on the Verify page.",
      devPanelText:
        "API keys and the signed seal credential need a Spiral Pass — they prove things about a pass, and there is no pass here yet. If you passed the human check, issue a Basic Verified credential from Overview instead: it proves only that your account passed the check, to one community.",
      verifyToCreate: "Verify to Create Your Pass",
      securityNoteNoPass:
        "No password, document or biometrics — your sign-in method is the key. Current state only; no activity history is recorded.",
    },
    panelEyebrows: {
      pass: "01 — Your proof",
      score: "02 — The mechanism",
      developers: "03 — For communities",
      security: "04 — No password to leak",
    },
    passTitle: "Spiral Pass",
    scoreTitle: "Score breakdown",
    devTitle: "For developers",
    securityTitle: "Security",
    docsLink: "Docs →",
    trustLink: "Trust →",
    signInMethod: "Sign-in method",
    methodWallet: "Wallet signature",
    methodGoogle: "Google",
    methodPasskey: "Passkey",
    methodRecovery: "Recovery code",
    sessionStarted: "Session started",
    sessionExpires: "Session expires",
    overview: {
      sealActiveTitle: "Your Verified Human seal is active.",
      scoreTitle: "Score {n} of 100 — the seal starts at 50.",
      sealActiveText:
        "Share your Spiral Pass anywhere a human needs to stand behind the wallet.",
      score50Text:
        "Your wallet score is 50+, but the seal also needs {missing}. See Score for what's missing.",
      needPointsOne: "You need 1 more point — mainnet activity counts most. See Score.",
      needPointsOther:
        "You need {n} more points — mainnet activity counts most. See Score.",
      grandfatheredNote:
        "Your seal is from on-chain activity alone. At your next revalidation, a fresh human check is required to keep it.",
      grandfatheredNoteWithDate:
        "Your seal is from on-chain activity alone. At your next revalidation ({date}), a fresh human check is required to keep it.",
      walletLabel: "Wallet",
      activeNetworks: "Active networks",
      mainnetOne: "mainnet",
      mainnetOther: "mainnets",
      txCounted: "Transactions counted",
      lastChecked: "Last checked",
      recheckScore: "Recheck Score",
      viewPublicPass: "View Public Pass",
      previewPrivate: "Preview Pass (private)",
      thresholdSeal: "seal 50",
      verifiedState: "✓ Verified Human",
      notVerifiedState: "Not Verified Yet",
    },
    passPanel: {
      publicBadge: "Public",
      privateBadge: "Private",
      previewScoreA: "Score ",
      previewScoreB: " / 100 · ",
      previewPrivateSuffix: " · only you can see this preview",
      qrAlt: "QR code linking to your Spiral Pass: {url}",
      sharingSetupAria: "Sharing setup",
      steps: ["Choose your handle", "Make your pass public", "Copy and share your link"],
      handleLabel: "1 · Your handle",
      handlePlaceholder: "yourname",
      save: "Save",
      handleHint: "3–24 lowercase letters, numbers or underscores.",
      removeHandle: "Remove handle",
      removing: "Removing…",
      handleSaved: "Handle saved: spiralid.com/@{handle}",
      handleRemoved: "Handle removed.",
      publicLabel: "2 · Public pass",
      publicText: "Anyone with your link can see your seal and score.",
      privateText: "Only you can see your pass. Turn this on to share it.",
      makePublicAria: "Make Spiral Pass public",
      nowPrivate: "Your Spiral Pass is now private.",
      nowPublic: "Your Spiral Pass is public. Share your link!",
      shareLabel: "3 · Share",
      copyPassLink: "Copy Pass Link",
      passLinkCopied: "Spiral Pass link copied.",
      viewPass: "View Pass →",
      previewPrivateLink: "Preview (private) →",
      makePublicFirstTitle: "Make your pass public first",
      makePublicFirstNote: "Make your pass public to copy and share the link.",
      embedBadge: "Embed badge",
      embedPublicText: "Show your seal on your site or profile:",
      embedPrivateText:
        "Make your pass public first — the badge only loads for public passes.",
      copyBadgeCode: "Copy Badge Code",
      badgeCopied: "Badge code copied.",
    },
    scorePanel: {
      intro:
        "Server-computed from real on-chain activity. Caps per network stop farming; testnet is worth little. The score is one part of the Verified Human seal — it also needs a fresh human check and a wallet active 90+ days.",
      signalsUnavailable:
        "Network signals unavailable right now — your stored score is shown above. Recheck in a moment.",
      signalUnavailable: "unavailable",
      signalPoints: "{n} / {m} pts",
      signalUnavailableDetail: "Could not be read just now — it never counts against you.",
      txSentOne: "{n} transaction sent",
      txSentOther: "{n} transactions sent",
      signalErrorTimeout: "Timed out — the network didn't answer in time.",
      signalErrorUnreachable: "Could not reach this network's public RPCs.",
      whyNoActivity: "No transactions yet on this network — 0 points.",
      whyBelowActive: "Under 3 transactions, so it doesn't count as active for the breadth bonus.",
      whyNearCap: "Near the cap — only {n} pts left here.",
      whyDiminishing: "Diminishing returns: the first transactions counted most.",
      holdsBalance: "holds a balance",
      noBalance: "no native balance",
      testnetWeight: "testnet, small weight",
      testnetBadge: "Testnet",
      bonuses: "Bonuses",
      bonusPoints: "+{n} pts",
      bonusDetail: "Multi-network activity +{a} pts ({n} of 5 mainnets active) · native balances +{b} pts",
      howTitle: "How the score works",
      howFormula:
        "Each network pays points with diminishing returns: the first transactions count most, later ones add less and less. Every network has a cap — no single network can carry the score alone.",
      howCaps:
        "Caps: Ethereum 55 · Polygon 22 · Base 22 · Arbitrum 18 · Optimism 18 · Polygon Amoy testnet 5.",
      howBreadth:
        "Breadth bonus: up to +14 points for activity on several mainnets — a network counts as active with 3+ transactions.",
      howBalance:
        "Balance bonus: +2 points per mainnet where the wallet holds a native balance, up to +6.",
      howHonesty:
        "The score is an on-chain activity signal. It makes bots and Sybil attacks expensive — it does not prove humanity on its own, and no system is AI-proof.",
      improveTitle: "How to improve your score",
      improveNetwork: "{label} — {n} of {m} pts. Up to {h} more points are still available on this network.",
      improveBreadth:
        "Breadth bonus — {n} pts now, {a} of 5 mainnets active. Up to {h} more points.",
      improveBalance:
        "Balance bonus — {n} of 6 pts. Up to {h} more points for holding a native balance on more mainnets (+2 each).",
      improveCeiling:
        "Your score is at the ceiling of this formula — every network is near its cap and both bonuses are maxed.",
      evidenceTitle: "On-chain evidence",
      evidenceLink: "View {network} activity",
      scoreStale:
        "This score is over 90 days old — it needs revalidation. Press Recheck Score to refresh it. Your seal stays until you recheck.",
      scoreFresh:
        "Scores refresh automatically each time you open the dashboard, and when you press Recheck Score. After 90 days without a fresh read, the pass is flagged for revalidation — the seal itself is not removed.",
      stillNeededSealActive: "Nothing — seal active",
      pointsOne: "{n} point",
      pointsOther: "{n} points",
      networksRead: "Networks read",
      networksReadPartial: " · partial, stored score protected",
      nextStep: "Next step:",
      nextStepMissing: "{missing} — start on the Verify page.",
      nextStepDefault: "mainnet activity (Ethereum weighs most), then Recheck Score.",
    },
    devPanel: {
      introA: "Communities and platforms can check this pass with one request",
      introPublic: ":",
      introPrivate: " once it's public:",
      checkThisPass: "check this pass",
      copyExample: "Copy Example",
      apiExampleCopied: "API example copied.",
      apiNote:
        "Returns seal, score, masked wallet — and the verification evidence behind the seal. Private passes return 404. Limit: 60/min without a key, 600/min with one.",
      apiKeysTitle: "API keys",
      apiKeysText:
        "For your community or platform. Keys are stored only as a hash and shown in full exactly once, at creation.",
      newKeyTitle: "Copy your new key now",
      newKeyNote: " — for security it won't be shown again.",
      copyKey: "Copy Key",
      apiKeyCopied: "API key copied.",
      savedIt: "I saved it",
      keyNameLabel: "Key name",
      keyNamePlaceholder: "Key name — e.g. Discord bot",
      createKey: "Create Key",
      loadingKeys: "Loading your keys…",
      noKeys:
        "No API keys yet. Create one above — your community uses it to verify passes with the API.",
      keyCreated: "Created {date}",
      keyUsesOne: "{n} use",
      keyUsesOther: "{n} uses",
      keyLastUsed: "last used {date}",
      keyNeverUsed: "never used",
      keyRevoked: "revoked",
      revoke: "Revoke",
      credentialTitle: "Signed credential",
      credentialText:
        "Prove your seal to one community without revealing your wallet, handle or exact score. The community verifies the signature offline — no call back to Spiral ID. Valid 30 days; name the audience so credentials can't be linked across communities.",
      credentialIssuedTitle: "Your signed credential",
      credentialIssuedNote: " — share it with that community only.",
      credentialCopied: "Credential copied.",
      zkTitle: "Zero-knowledge proof",
      zkText:
        "Real Groth16 proof: prove you hold the Verified Human seal to one community without revealing your wallet, handle or exact score. The secret is generated in your browser and never leaves it; only the commitment is registered with us for 30 days. Verifying a proof uses it once for that community. Setup: single-operator local ceremony — see Trust for the honest caveat.",
      zkNeedsSealNote:
        "Needs the Verified Human seal — score 50+, a fresh human check, and a wallet active 90+ days.",
      zkSecretTitle: "Your ZK secret",
      zkSecretNote:
        " — save it. Anyone holding it can prove with your commitment until it expires.",
      copySecret: "Copy Secret",
      zkSecretCopied: "ZK secret copied.",
      commitmentLabel: "Commitment",
      createCommitment: "Create ZK Commitment",
      rotateCommitment: "Rotate ZK Commitment",
      proveVerify: "Prove & Verify",
      zkVerifiedNote:
        "✓ Proof verified for this audience — nullifier recorded, so this proof can't be reused there.",
    },
    securityPanel: {
      passCreated: "Pass created",
      passId: "Pass ID",
      copyPassIdAria: "Copy full Pass ID",
      securityNotePass:
        "No password, document or biometrics — your wallet signature is the key. Current state only; no activity history is recorded.",
    },
  },
  admin: {
    metaTitle: "Admin",
    metaDescription:
      "Spiral ID owner admin panel: guild plans, API keys and usage counts.",
    eyebrow: "Owner only",
    navAria: "Admin sections",
    title: "Admin",
    subtitle:
      "Guild plans, API keys and usage — checked server-side, 404 to everyone else.",
    ownerOnly: "Owner only",
    requestFailed: "Request failed — check your connection and try again.",
    requestFailedStatus: "Request failed ({status})",
    sections: {
      usage: { label: "Usage", short: "Usage", hint: "Counts" },
      plans: { label: "Guild plans", short: "Plans", hint: "Discord servers" },
      keys: { label: "API keys", short: "Keys", hint: "Issue & revoke" },
      audit: { label: "Audit log", short: "Audit", hint: "Latest 50" },
    },
    usage: {
      title: "Usage",
      dbMissing: "Database not configured — counts are unavailable.",
      stats: {
        users: "Users",
        identities: "Identities",
        passes: "Passes",
        verifications: "Verifications",
        discordGrants: "Discord grants",
        guildPlans: "Guild plans",
        stripeOrders: "Stripe orders",
      },
      note: "Counts only — no row contents, no personal data on this screen.",
      setupA: "Setup: access is an allowlist of one identity id, set as the ",
      setupB:
        " environment variable. It takes the owner's identity id from the session — while signed in as Dev, ",
      setupC: " returns it as ",
      setupD:
        ". When the variable is unset, nobody can open this panel. Sessions without an identity (wallet-only) never pass. Guild plans here do exactly what ",
      setupE:
        " does. API keys use the same issuance and HMAC-SHA256 storage as before — the full key is shown once, at creation, and never again.",
    },
    plans: {
      title: "Guild plans",
      guildIdLabel: "Guild ID",
      guildIdPlaceholder: "Discord server (guild) ID",
      planLabel: "Plan",
      endsAtLabel: "Ends at (optional — required for campaign)",
      setPlan: "Set plan",
      planSet: "Guild {guild} → {plan}",
      planSetUntil: " until {date}",
      planSetEffective: " (effective: {plan})",
      dbMissing: "Database not configured — plans are unavailable.",
      empty:
        "No guild plans stored yet. Every guild without a row is on the Free plan.",
      endsAt: "Ends at",
      updated: "Updated",
    },
    keys: {
      labelLabel: "Label for the new key",
      labelPlaceholder: "e.g. Prize Cabin — platform",
      issueKey: "Issue key",
      newKeyTitle: "New key for “{name}” — shown once, copy it now:",
      copyKey: "Copy key",
      copied: "Copied",
      hide: "Hide",
      dbMissing: "Database not configured — keys are unavailable.",
      empty: "No API keys issued yet.",
      active: "Active",
      revoked: "Revoked",
      revokeConfirm:
        "Revoke API key “{name}”? This is immediate and cannot be undone.",
      keyRevoked: "Key “{name}” revoked.",
      prefix: "Prefix",
      created: "Created",
      uses: "Uses",
      lastUsed: "Last used",
      revokedAt: "Revoked",
    },
    audit: {
      title: "Audit log",
      latest: "Latest 50",
      dbMissing: "Database not configured — audit entries are unavailable.",
      empty:
        "No admin actions recorded yet. Issuing or revoking a key and setting a guild plan each write one entry here.",
      target: "Target",
      change: "Change",
      note: "Append-only: entries are never edited or deleted by the code. The request IP is stored only as a truncated hash.",
    },
  },
};
