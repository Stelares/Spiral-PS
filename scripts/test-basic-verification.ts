/**
 * Basic Verified tests (2026-12-18) — the wallet-free level:
 * Google/passkey identity + fresh Turnstile human check.
 * Run: bun scripts/test-basic-verification.ts
 *
 * Pure tests always run. DB tests run only when a database URL is
 * configured (DATABASE_URL / POSTGRES_URL) and clean up after
 * themselves; without a DB they are reported as skipped, not failed.
 *
 * Coverage:
 *   B1  Google identity + human check -> basic credential issued,
 *       API returns basicVerified, Connect claim present, Discord
 *       basic grant allowed, Verified Human role NOT granted.
 *   B2  Expired human check -> credential refused at mint and
 *       rejected by the verifier.
 *   B3  Revoked -> rejected everywhere (pure state + DB jti + DB
 *       antibot revocation).
 *   B4  Wallet-linked user unchanged (no check -> not basic; full
 *       bar -> seal unchanged, basic additive).
 *   B5  Social user unchanged (Community Verified stays separate,
 *       never basic, never Verified Human).
 *   B6  Copy honesty: every surface naming Basic Verified also says
 *       it is not the Verified Human seal.
 *
 * NOT proven here (no browser / live server in this environment):
 *   - the Turnstile token -> POST /api/auth/human-check -> dashboard
 *     render half (needs a real browser token);
 *   - the POST /api/pass/basic-credential HTTP round-trip and the
 *     POST /api/connect/consent identity-without-pass round-trip
 *     (needs a live server); the routes' guards are asserted by
 *     source seam + the pure state/credential functions they call.
 *   - a real Discord server grant (needs the bot + a guild); the
 *     grant DECISION is proven pure in B1.
 */
export {};
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { VerificationEvidenceInput } from "../lib/verification";
process.env.SPIRALID_CREDENTIAL_SIGNING_KEY = "test-only-basic-credential-secret-not-production";

const {
  BASIC_CREDENTIAL_LEVEL,
  issueBasicCredential,
  issueCredential,
  sharedExpiryMs,
  verifyBasicCredential,
  verifyCredential,
} = await import("../lib/credential");
const { decodeJwt } = await import("jose");
const {
  computeVerificationState,
  emptyVerificationState,
  getVerificationState,
  publicVerificationFields,
  recordHumanCheck,
  hashTurnstileToken,
  revokeVerification,
} = await import("../lib/verification");
// revokeCredential lives in lib/credential, not lib/verification.
const { revokeCredential } = await import("../lib/credential");
const { createIdentity } = await import("../lib/auth-identity");
const { discordDbHash } = await import("../lib/crypto");
const { getDb } = await import("../lib/db");
const {
  BASIC_VERIFIED_ROLE_NAME,
  decideBasicGrant,
  getGuildConfig,
  setGuildConfig,
} = await import("../lib/discord");
const {
  CONNECT_SCOPES,
  SCOPE_CLAIMS,
  narrowScopes,
  parseScopes,
} = await import("../lib/connect");
const { userinfoClaims } = await import("../lib/connect-server");

let passed = 0;
let failed = 0;
let skipped = 0;

async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL - ${name}:`, err instanceof Error ? err.message : err);
  }
}

function skip(name: string, reason = "no database configured") {
  skipped++;
  console.log(`skip - ${name} (${reason})`);
}

function assert(cond: unknown, label: string): asserts cond {
  if (!cond) throw new Error(label);
}

const DAYS = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const IDENTITY_ID = "identity_basic_test_001";
const HC_EXPIRY = iso(NOW + 20 * DAYS);
/** What the credential shows: the start of that UTC day. */
const HC_EXPIRY_DAY = `${HC_EXPIRY.slice(0, 10)}T00:00:00.000Z`;

/** Google/passkey identity, no wallet, fresh human check. */
function googleEvidence(overrides: Partial<VerificationEvidenceInput> = {}): VerificationEvidenceInput {
  return {
    walletLinked: false,
    walletAddress: null,
    walletScore: null,
    walletSealed: false,
    walletAgeDays: null,
    walletFirstSeenAt: null,
    walletScoreUpdatedAt: null,
    walletRevalidatedAfterStale: false,
    humanCheckPassed: true,
    humanCheckExpiresAt: HC_EXPIRY,
    communityVerified: false,
    revokedMethods: [],
    ...overrides,
  };
}

// --- B1: the basic level end to end (pure) --------------------------------------
await check("B1: Google identity + fresh human check -> basicVerified, state human-check-passed", () => {
  const s = computeVerificationState(googleEvidence(), NOW);
  assert(s.basicVerified === true, "basicVerified");
  assert(s.verifiedHuman === false, "never the seal");
  assert(s.state === "human-check-passed", "headline state");
  assert(s.accountVerified === true, "account verified");
  assert(s.walletLinked === false, "no wallet");
});

await check("B1: basic credential issued — level basic, no seal, expiry is the human-check expiry", async () => {
  const issued = await issueBasicCredential({
    identityId: IDENTITY_ID,
    humanCheckExpiresAt: HC_EXPIRY,
    audience: "my-discord",
  });
  assert(issued.level === BASIC_CREDENTIAL_LEVEL, "level basic");
  assert(issued.basicVerified === true, "basicVerified true");
  assert(issued.verifiedHuman === false, "verifiedHuman false");
  assert(issued.humanCheckExpiresAt === HC_EXPIRY_DAY, "human-check expiry carried, to the day");
  assert(issued.expiresAt === HC_EXPIRY_DAY, "exp is the human-check expiry day (earlier than 30d TTL)");
  assert(issued.credential.split(".").length === 3, "JWT shape");
  const payloadJson = Buffer.from(issued.credential.split(".")[1], "base64url").toString("utf8");
  assert(!payloadJson.includes(IDENTITY_ID), "payload reveals no identity id");
  assert(!payloadJson.includes("0x"), "payload reveals no wallet");
  const { payload } = await verifyBasicCredential(issued.credential, "my-discord");
  assert(payload.level === "basic", "verified level basic");
  assert(payload.basicVerified === true, "verified basicVerified");
  assert(payload.verifiedHuman === false, "verified verifiedHuman false");
  assert(payload.humanCheckExpiresAt === HC_EXPIRY_DAY, "verified expiry");
  assert(typeof payload.sub === "string" && payload.sub.length > 0, "pairwise subject present");
});

await check("B1: basic credential — the expiry is shared by everyone checked that day and never late", async () => {
  const day = 86_400_000;
  const end = Math.floor(NOW / day) * day + 20 * day;
  const expiries = await Promise.all(
    [end + 1_234, end + day - 1].map(async (exact) => {
      const issued = await issueBasicCredential({
        identityId: IDENTITY_ID,
        humanCheckExpiresAt: new Date(exact).toISOString(),
        audience: "my-discord",
        nowMs: NOW,
      });
      const payload = decodeJwt(issued.credential);
      return `${payload.exp} ${payload.humanCheckExpiresAt}`;
    }),
  );
  assert(expiries[0] === expiries[1], "two moments of one day look the same");
  for (const left of [1_000, 90_000, 5 * 3_600_000, 3 * day]) {
    const shared = sharedExpiryMs(NOW + left, NOW);
    assert(shared > NOW && shared <= NOW + left, `${left} ms left: still valid, never later than the check`);
  }
});

await check("B1: basic credential — pairwise subject differs per audience, wrong audience rejected", async () => {
  const a = await issueBasicCredential({ identityId: IDENTITY_ID, humanCheckExpiresAt: HC_EXPIRY, audience: "community-a" });
  const b = await issueBasicCredential({ identityId: IDENTITY_ID, humanCheckExpiresAt: HC_EXPIRY, audience: "community-b" });
  const subA = (decodeJwt(a.credential).sub ?? "") as string;
  const subB = (decodeJwt(b.credential).sub ?? "") as string;
  assert(subA !== subB, "subjects differ per audience");
  let wrongAud = false;
  try {
    await verifyBasicCredential(a.credential, "community-b");
  } catch {
    wrongAud = true;
  }
  assert(wrongAud, "wrong audience rejected");
});

await check("B1: basic credential — tampered payload rejected", async () => {
  const issued = await issueBasicCredential({ identityId: IDENTITY_ID, humanCheckExpiresAt: HC_EXPIRY, audience: "my-discord" });
  const [h, p, s] = issued.credential.split(".");
  const tamperedPayload = Buffer.from(
    JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url").toString("utf8")), verifiedHuman: true }),
  ).toString("base64url");
  let rejected = false;
  try {
    await verifyBasicCredential(`${h}.${tamperedPayload}.${s}`, "my-discord");
  } catch {
    rejected = true;
  }
  assert(rejected, "tampered payload rejected");
});

await check("B1: level separation — Verified Human credential is not a basic credential", async () => {
  const sealed = await issueCredential({ passId: "spiral_0123456789abcdef0123456789abcdef", score: 0.92, isVerified: true, audience: "my-discord" });
  let rejected = false;
  try {
    await verifyBasicCredential(sealed.credential, "my-discord");
  } catch {
    rejected = true;
  }
  assert(rejected, "seal credential rejected by the basic verifier");
  // And the basic credential verifies as a signature, but any
  // verifier reading it sees verifiedHuman: false, level: basic.
  const basic = await issueBasicCredential({ identityId: IDENTITY_ID, humanCheckExpiresAt: HC_EXPIRY, audience: "my-discord" });
  const { payload } = await verifyCredential(basic.credential, "my-discord");
  assert(payload.verifiedHuman === false, "basic token never claims the seal");
  assert(payload.level === "basic", "level visible to generic verifiers");
});

await check("B1: public API returns basicVerified for the identity (pure fields)", () => {
  const fields = publicVerificationFields(computeVerificationState(googleEvidence(), NOW));
  assert(fields.basicVerified === true, "API field basicVerified true");
  assert(fields.humanCheckPassed === true, "humanCheckPassed true");
  assert(fields.humanCheckExpiresAt === HC_EXPIRY, "expiry exposed");
  assert(fields.communityVerified === false, "not community");
});

await check("B1: public API route wires verification.* and marks social passes not basic", () => {
  const root = process.cwd();
  const route = readFileSync(join(root, "app/api/verify/[id]/route.ts"), "utf8");
  assert(route.includes("publicVerificationFields(state)"), "wallet/pass branches spread publicVerificationFields");
  assert(route.includes("basicVerified: false"), "social branch sets basicVerified false");
  assert(!route.includes("basicVerified: true"), "the route never hard-codes basic true");
});

await check("B1: Connect scope basic_verified parses, claim present only when granted", () => {
  assert(CONNECT_SCOPES.includes("basic_verified"), "scope exists");
  assert(parseScopes("openid basic_verified").ok === true, "scope parses");
  assert(JSON.stringify(SCOPE_CLAIMS.basic_verified) === JSON.stringify(["basic_verified"]), "one claim");
  assert(JSON.stringify(narrowScopes(["openid", "basic_verified"], ["openid", "basic_verified"])) === JSON.stringify(["openid", "basic_verified"]), "consent keeps the scope");
  const profile = { verifiedHuman: false, basicVerified: true, scoreBand: "below-50" as const, handle: null, authTime: 1_700_000_000 };
  const claims = userinfoClaims("sub-basic", ["openid", "basic_verified"], profile);
  assert(claims.basic_verified === true, "userinfo carries basic_verified");
  assert(!("verified_human" in claims), "seal claim absent unless granted");
  const minimal = userinfoClaims("sub-basic", ["openid"], profile);
  assert(!("basic_verified" in minimal), "claim absent without the scope");
});

await check("B1: Connect consent route serves identity sessions without a pass (seam)", () => {
  const root = process.cwd();
  const route = readFileSync(join(root, "app/api/connect/consent/route.ts"), "utf8");
  assert(route.includes("connectSubjectForIdentity"), "identity subject used when there is no pass");
  assert(route.includes("basicVerified: state?.basicVerified ?? false"), "profile carries basicVerified");
  assert(route.includes('scope !== "score_band"'), "score_band dropped without a pass");
});

await check("B1: basic mint route exists and requires identity + fresh check (seam)", () => {
  const root = process.cwd();
  const path = join(root, "app/api/pass/basic-credential/route.ts");
  assert(existsSync(path), "mint route exists");
  const route = readFileSync(path, "utf8");
  assert(route.includes("session.identityId"), "identity session required");
  // DUP-A4: the eligibility rule lives in credentialEligibility()
  // (lib/credential.ts) and minting goes through mintCredential();
  // the route itself only calls them.
  assert(route.includes("credentialEligibility"), "eligibility gates minting");
  assert(route.includes('credentialEligibility(state, "basic")'), "basic level eligibility");
  assert(route.includes("mintCredential"), "mints via lib/credential");
  const lib = readFileSync(join(root, "lib/credential.ts"), "utf8");
  assert(lib.includes("BASIC_NOT_VERIFIED"), "honest 403 without a fresh check");
  assert(lib.includes("VERIFICATION_REVOKED"), "revoked identities refused");
});

await check("B1: Discord basic grant allowed — distinct role, Verified Human role NOT granted", () => {
  assert(BASIC_VERIFIED_ROLE_NAME === "Basic Verified", "role name");
  const state = computeVerificationState(googleEvidence(), NOW);
  const config = { roleId: "111111111111111111", basicRoleId: "222222222222222222" };
  const decision = decideBasicGrant(state, config);
  assert(decision.allowed === true, "grant allowed");
  assert(decision.roleId === "222222222222222222", "grants the basic role");
  assert(decision.roleId !== config.roleId, "never the Verified Human role");
  // A Verified Human holder also holds basic — but the decision
  // still returns the basic role, never the seal's role.
  const sealedState = computeVerificationState(
    {
      walletLinked: true,
      walletAddress: "0x1111111111111111111111111111111111111111",
      walletScore: 0.8,
      walletSealed: true,
      walletAgeDays: 120,
      walletFirstSeenAt: iso(NOW - 200 * DAYS),
      walletScoreUpdatedAt: iso(NOW - 1 * DAYS),
      walletRevalidatedAfterStale: false,
      humanCheckPassed: true,
      humanCheckExpiresAt: HC_EXPIRY,
      communityVerified: false,
      revokedMethods: [],
    },
    NOW,
  );
  const sealedDecision = decideBasicGrant(sealedState, config);
  assert(sealedDecision.allowed === true, "seal holder may hold basic too");
  assert(sealedDecision.roleId !== config.roleId, "still never the seal role");
});

await check("B1: Discord basic grant denied — no basic role configured, no guild, same role", () => {
  const state = computeVerificationState(googleEvidence(), NOW);
  assert(decideBasicGrant(state, { roleId: "111", basicRoleId: null }).allowed === false, "no basic role -> denied");
  assert(decideBasicGrant(state, null).allowed === false, "no guild config -> denied");
  const same = decideBasicGrant(state, { roleId: "111", basicRoleId: "111" });
  assert(same.allowed === false, "basic role equal to seal role -> denied");
  assert(same.reason === "basic-role-must-differ-from-verified-human-role", "reason names the rule");
});

// --- B2: expiry ------------------------------------------------------------------
await check("B2: expired human check -> mint refuses, basicVerified false", async () => {
  const s = computeVerificationState(googleEvidence({ humanCheckExpiresAt: iso(NOW - 1 * DAYS) }), NOW);
  assert(s.basicVerified === false, "expired check is not basic");
  let refused = false;
  try {
    await issueBasicCredential({ identityId: IDENTITY_ID, humanCheckExpiresAt: iso(NOW - 1 * DAYS), audience: "my-discord" });
  } catch {
    refused = true;
  }
  assert(refused, "mint refuses a past human-check expiry");
});

await check("B2: credential minted before expiry is rejected by the verifier after expiry", async () => {
  // Issued 40 days ago with a 35-day human check: exp landed 5 days
  // ago, so the verifier must reject it now.
  const issued = await issueBasicCredential({
    identityId: IDENTITY_ID,
    humanCheckExpiresAt: iso(NOW - 5 * DAYS),
    audience: "my-discord",
    nowMs: NOW - 40 * DAYS,
  });
  let rejected = false;
  try {
    await verifyBasicCredential(issued.credential, "my-discord");
  } catch {
    rejected = true;
  }
  assert(rejected, "expired credential rejected");
});

// --- B3: revocation (pure part) ----------------------------------------------------
await check("B3: revoked antibot method -> basicVerified false everywhere it is read", () => {
  const s = computeVerificationState(
    googleEvidence({ humanCheckPassed: false, humanCheckExpiresAt: null, revokedMethods: ["antibot"] }),
    NOW,
  );
  assert(s.basicVerified === false, "revoked check is not basic");
  assert(s.revoked === true, "revoked flag");
  assert(publicVerificationFields(s).basicVerified === false, "API field follows");
});

// --- B4: wallet-linked user unchanged ----------------------------------------------
await check("B4: wallet-linked user without a human check is unchanged (not basic, not sealed)", () => {
  const s = computeVerificationState(
    googleEvidence({
      walletLinked: true,
      walletAddress: "0x1111111111111111111111111111111111111111",
      walletScore: 0.3,
      walletSealed: false,
      walletAgeDays: 10,
      walletFirstSeenAt: iso(NOW - 10 * DAYS),
      walletScoreUpdatedAt: iso(NOW - 1 * DAYS),
      humanCheckPassed: false,
      humanCheckExpiresAt: null,
    }),
    NOW,
  );
  assert(s.basicVerified === false, "no check, no basic");
  assert(s.verifiedHuman === false, "no seal from a wallet alone");
  assert(s.state === "wallet-linked", "honest lower state, unchanged");
});

// --- B5: social user unchanged -------------------------------------------------------
await check("B5: social user unchanged — Community Verified stays separate", () => {
  const s = computeVerificationState(
    googleEvidence({ humanCheckPassed: false, humanCheckExpiresAt: null, communityVerified: true }),
    NOW,
  );
  assert(s.basicVerified === false, "social is never basic");
  assert(s.communityVerified === true, "social seal kept");
  assert(s.verifiedHuman === false, "social never earns the seal");
  assert(s.state === "community-verified", "social state unchanged");
  assert(emptyVerificationState().basicVerified === false, "empty state is not basic");
});

// --- B6: copy honesty ------------------------------------------------------------------
// The user-visible copy moved into the i18n dictionaries (lib/i18n/*) in
// the i18n build, so grepping components for the literal string no longer
// proves anything — VerifyFlow, VerifyWithoutWallet, /trust and /docs
// all render dictionary keys now. B6 therefore asserts on the RESOLVED
// dictionary copy (the exact strings the user sees, in all three
// locales) plus a source seam proving each surface renders those keys.
// That is stronger than the old grep: it checks the rendered words,
// not the source text. Surfaces that still carry literal copy in
// source keep the literal check.
await check("B6: every surface naming Basic Verified also says it is not the Verified Human seal", async () => {
  const root = process.cwd();
  const { en } = await import("../lib/i18n/en");
  const { ptBR } = await import("../lib/i18n/pt-BR");
  const { es } = await import("../lib/i18n/es");
  // The disclaimer phrasing differs per locale; each regex covers every
  // observed form in that locale's dictionary.
  const locales = [
    {
      label: "en",
      dict: en,
      disclaimer:
        /never the Verified Human seal|not the Verified Human seal|never read it as the Verified Human seal/i,
    },
    {
      label: "pt-BR",
      dict: ptBR,
      disclaimer:
        /nunca o selo Verified Human|não (é )?o selo Verified Human|nunca leia isso como o selo Verified Human/i,
    },
    {
      label: "es",
      dict: es,
      disclaimer:
        /nunca el sello Verified Human|no es el sello Verified Human|nunca lo leas como el sello Verified Human/i,
    },
  ];

  // 1. Resolved dictionary copy: the exact strings the user sees.
  for (const { label, dict, disclaimer } of locales) {
    // The level name is a proper noun, identical in every locale.
    assert(dict.common.basicVerified.includes("Basic Verified"), `${label}: common.basicVerified names the level`);
    // /verify human-check flow (HumanCheck.tsx renders these keys).
    assert(dict.verifyFlow.basicTitle.includes("Basic Verified"), `${label}: verifyFlow.basicTitle names the level`);
    assert(disclaimer.test(dict.verifyFlow.humanCheckTextB), `${label}: verifyFlow.humanCheckTextB disclaims the seal`);
    assert(disclaimer.test(dict.verifyFlow.passedTextB), `${label}: verifyFlow.passedTextB disclaims the seal`);
    // Wallet-free card (VerifyWithoutWallet.tsx renders textA +
    // common.basicVerified + textB as one sentence).
    assert(dict.verifyWithoutWallet.textA.length > 0, `${label}: verifyWithoutWallet.textA present`);
    assert(disclaimer.test(dict.verifyWithoutWallet.textB), `${label}: verifyWithoutWallet.textB disclaims the seal`);
    // /trust renders the scorePoints entry (title + text).
    const trustPoint = dict.trust.scorePoints.find((p) => p.title.includes("Basic Verified"));
    assert(trustPoint !== undefined, `${label}: trust.scorePoints names the level`);
    assert(disclaimer.test(trustPoint.text), `${label}: trust score point disclaims the seal`);
    // /docs renders basicNote + the credential strings.
    assert(disclaimer.test(dict.docs.basicNote), `${label}: docs.basicNote disclaims the seal`);
    assert(dict.docs.basicCredentialStrong.includes("Basic Verified"), `${label}: docs.basicCredentialStrong names the level`);
    assert(disclaimer.test(dict.docs.basicCredentialTextD), `${label}: docs.basicCredentialTextD disclaims the seal`);
    // Dashboard (DashboardClient.tsx renders these keys): the level
    // name and the no-pass explanation that disclaims the seal.
    assert(dict.dashboard.basicVerifiedHeading.includes("Basic Verified"), `${label}: dashboard.basicVerifiedHeading names the level`);
    assert(disclaimer.test(dict.dashboard.noPass.basicIntroB), `${label}: dashboard.noPass.basicIntroB disclaims the seal`);
  }

  // 2. Source seams: each surface actually renders those dictionary keys.
  const verifyFlow = readFileSync(join(root, "components/VerifyFlow.tsx"), "utf8");
  assert(verifyFlow.includes("<HumanCheck dict={dict} />"), "VerifyFlow renders HumanCheck");
  const humanCheck = readFileSync(join(root, "components/HumanCheck.tsx"), "utf8");
  assert(humanCheck.includes("dict.verifyFlow.basicTitle"), "HumanCheck renders verifyFlow.basicTitle");
  assert(humanCheck.includes("dict.verifyFlow.passedTextB"), "HumanCheck renders verifyFlow.passedTextB");
  assert(humanCheck.includes("dict.verifyFlow.humanCheckTextB"), "HumanCheck renders verifyFlow.humanCheckTextB");
  const withoutWallet = readFileSync(join(root, "components/VerifyWithoutWallet.tsx"), "utf8");
  assert(withoutWallet.includes("dict.common.basicVerified"), "VerifyWithoutWallet renders common.basicVerified");
  assert(withoutWallet.includes("d.textB"), "VerifyWithoutWallet renders verifyWithoutWallet.textB");
  const trust = readFileSync(join(root, "app/trust/page.tsx"), "utf8");
  assert(trust.includes("d.scorePoints.map"), "trust renders trust.scorePoints");
  assert(trust.includes("{point.title}") && trust.includes("{point.text}"), "trust renders the point title and text");
  const docs = readFileSync(join(root, "app/docs/page.tsx"), "utf8");
  assert(docs.includes("d.basicNote"), "docs renders docs.basicNote");
  assert(docs.includes("d.basicCredentialStrong"), "docs renders docs.basicCredentialStrong");
  assert(docs.includes("d.basicCredentialTextD"), "docs renders docs.basicCredentialTextD");
  const dashboard = readFileSync(join(root, "components/DashboardClient.tsx"), "utf8");
  assert(dashboard.includes("d.basicVerifiedHeading"), "DashboardClient renders dashboard.basicVerifiedHeading");
  assert(dashboard.includes("d.noPass.basicIntroB"), "DashboardClient renders dashboard.noPass.basicIntroB");

  // 3. Surfaces that still carry literal copy in source keep the old check.
  // (DashboardClient.tsx used to be here; its Basic Verified copy is
  // dict-driven now, so it is covered by the resolved-dict assertions
  // in part 1 and the seams in part 2 instead.)
  const literalFiles = [
    "DEVELOPER-API.md",
    "SPIRAL-CONNECT.md",
  ];
  for (const file of literalFiles) {
    const text = readFileSync(join(root, file), "utf8").replace(/\s+/g, " ");
    assert(text.includes("Basic Verified"), `${file} names the level`);
    assert(
      text.includes("not the Verified Human seal") ||
        text.includes("never the Verified Human seal") ||
        text.includes("NOT the Verified Human seal"),
      `${file} must state Basic Verified is not the Verified Human seal`,
    );
  }
  // And no surface may call the basic level "Verified Human": flag
  // only a line that states the equivalence ("Basic Verified ...
  // is the Verified Human"), not a line that merely mentions both
  // levels (e.g. "link a wallet toward the Verified Human seal").
  for (const file of literalFiles) {
    const text = readFileSync(join(root, file), "utf8");
    for (const line of text.split("\n")) {
      if (/Basic Verified[^.]{0,80}is (the )?Verified Human/.test(line)) {
        throw new Error(`${file}: line conflates the levels: ${line.trim()}`);
      }
    }
  }
  // Same conflation guard over the resolved dictionary copy in every
  // locale: no rendered string may state the equivalence either.
  const collectStrings = (value: unknown, out: string[]): void => {
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) for (const item of value) collectStrings(item, out);
    else if (value && typeof value === "object") for (const item of Object.values(value)) collectStrings(item, out);
  };
  for (const { label, dict } of locales) {
    const strings: string[] = [];
    collectStrings(dict, strings);
    assert(strings.length > 700, `${label}: dictionary walk found its strings (${strings.length})`);
    for (const s of strings) {
      if (/Basic Verified[^.]{0,80}is (the )?Verified Human/.test(s)) {
        throw new Error(`${label} dictionary conflates the levels: ${s.slice(0, 120)}`);
      }
    }
  }
});

// --- DB tests (skipped without a database) ----------------------------------------------
const db = getDb();
const dbTestNames = [
  "DB B1: recordHumanCheck -> getVerificationState basicVerified true",
  "DB B3: revokeVerification(antibot) -> basicVerified false, credential mint would refuse",
  "DB B3: revokeCredential(jti) -> verifyBasicCredential rejects the minted credential",
  "DB B1: setGuildConfig stores a distinct basic role; same-as-seal role throws",
];
if (!db) {
  for (const name of dbTestNames) skip(name);
} else {
  const createdIdentityIds: string[] = [];
  const createdGuildIds: string[] = [];
  const cleanup = async () => {
    for (const id of createdIdentityIds) {
      await db.query("DELETE FROM v2_human_check_tokens WHERE identity_id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_verifications WHERE identity_id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_linked_accounts WHERE identity_id = $1", [id]).catch(() => null);
      await db.query("DELETE FROM v2_identities WHERE id = $1", [id]).catch(() => null);
    }
    for (const guildId of createdGuildIds) {
      const guildHash = discordDbHash("guild", guildId);
      await db.query("DELETE FROM v2_discord_grants WHERE guild_id_hash = $1", [guildHash]).catch(() => null);
      await db.query("DELETE FROM v2_discord_guilds WHERE guild_id_hash = $1", [guildHash]).catch(() => null);
    }
  };

  await check(dbTestNames[0], async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const tokenHash = hashTurnstileToken(`test-basic-${identity.id}`);
    const rowId = await recordHumanCheck(identity.id, { provider: "turnstile", tokenHash });
    assert(rowId !== null, "human check recorded");
    const state = await getVerificationState(identity.id);
    assert(state.basicVerified === true, "basicVerified from DB evidence");
    assert(state.verifiedHuman === false, "no seal without a wallet");
    assert(state.state === "human-check-passed", "state from DB");
  });

  await check(dbTestNames[1], async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const tokenHash = hashTurnstileToken(`test-basic-revoke-${identity.id}`);
    await recordHumanCheck(identity.id, { provider: "turnstile", tokenHash });
    assert((await getVerificationState(identity.id)).basicVerified === true, "basic before revoke");
    assert((await revokeVerification(identity.id, "antibot", "test-revoke")) === true, "revoke succeeds");
    const state = await getVerificationState(identity.id);
    assert(state.basicVerified === false, "basic drops after antibot revocation");
    assert(state.humanCheckPassed === false, "check drops too");
  });

  await check(dbTestNames[2], async () => {
    const identity = await createIdentity();
    createdIdentityIds.push(identity.id);
    const issued = await issueBasicCredential({
      identityId: identity.id,
      humanCheckExpiresAt: iso(NOW + 20 * DAYS),
      audience: "my-discord",
    });
    const jti = (decodeJwt(issued.credential).jti ?? "") as string;
    assert(jti.length > 0, "jti present");
    assert((await verifyBasicCredential(issued.credential, "my-discord")).payload.basicVerified === true, "verifies before revoke");
    assert((await revokeCredential(jti, new Date(issued.expiresAt).getTime())) === true, "jti revoked");
    let rejected = false;
    try {
      await verifyBasicCredential(issued.credential, "my-discord");
    } catch (error) {
      rejected = /revoked/.test((error as Error).message);
    }
    assert(rejected, "revoked credential rejected by the verifier");
  });

  await check(dbTestNames[3], async () => {
    const guildId = "123456789012345678";
    createdGuildIds.push(guildId);
    const config = await setGuildConfig(guildId, "111111111111111111", 50, false, "222222222222222222");
    assert(config.basicRoleId === "222222222222222222", "basic role stored");
    assert(config.roleId === "111111111111111111", "seal role unchanged");
    const reloaded = await getGuildConfig(guildId);
    assert(reloaded?.basicRoleId === "222222222222222222", "basic role reloaded");
    let threw = false;
    try {
      await setGuildConfig(guildId, "111111111111111111", 50, false, "111111111111111111");
    } catch {
      threw = true;
    }
    assert(threw, "basic role equal to the seal role is refused");
    const after = await getGuildConfig(guildId);
    assert(after?.basicRoleId === "222222222222222222", "refused write did not clobber the stored role");
  });

  await cleanup();
}

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
if (failed > 0) process.exitCode = 1;
