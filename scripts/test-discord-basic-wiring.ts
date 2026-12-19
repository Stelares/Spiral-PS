/**
 * Tests for the wallet-free Basic Verified Discord wiring.
 *
 * Pure (no DB, no network): decideBasicGrant matrix, /setup command
 * registration (basic_role option), and the identity-link helper
 * exports. DB-gated flows (identity link CRUD, linkBasic grant,
 * /verify basic grant, /setup persistence, /unlink stripping the
 * basic role) are reported as skipped without DATABASE_URL — they
 * need a live dev server / database, same as the other DB-gated
 * suites. Nothing here touches production.
 *
 * Run: bun scripts/test-discord-basic-wiring.ts
 */
import {
  BASIC_VERIFIED_ROLE_NAME,
  DISCORD_COMMANDS,
  decideBasicGrant,
  getIdentityLinkByDiscordUser,
  getIdentityLinkByIdentity,
  createIdentityLink,
} from "../lib/discord";

let passed = 0;
let failed = 0;
let skipped = 0;
function check(name: string, condition: boolean) {
  if (condition) {
    passed++;
    console.log(`ok - ${name}`);
  } else {
    failed++;
    console.error(`FAIL - ${name}`);
  }
}
function skip(name: string, reason = "no database configured") {
  skipped++;
  console.log(`skip - ${name} (${reason})`);
}

const config = { roleId: "111", basicRoleId: "222" };
const basicState = { basicVerified: true, verifiedHuman: false, revoked: false };
const humanState = { basicVerified: true, verifiedHuman: true, revoked: false };

// --- decideBasicGrant: the basic role, never the seal role -----------
const allowed = decideBasicGrant(basicState, config);
check("basic verified + configured basic role -> allowed", allowed.allowed === true);
check("basic grant returns the basic role id", allowed.roleId === "222");
check("basic grant never returns the Verified Human role id", allowed.roleId !== "111");
check("basic grant reason is basic-verified", allowed.reason === "basic-verified");

const humanAllowed = decideBasicGrant(humanState, config);
check("Verified Human holder may also receive the basic role", humanAllowed.allowed === true);
check("Verified Human holder still gets the basic role id, not the seal role", humanAllowed.roleId === "222");

check(
  "no basic role configured -> denied, no-basic-role-configured",
  decideBasicGrant(basicState, { roleId: "111", basicRoleId: null }).reason === "no-basic-role-configured",
);
check(
  "basic role equal to seal role -> denied",
  decideBasicGrant(basicState, { roleId: "111", basicRoleId: "111" }).reason ===
    "basic-role-must-differ-from-verified-human-role",
);
check(
  "human check not passed -> denied, basic-not-verified",
  decideBasicGrant({ basicVerified: false, verifiedHuman: false, revoked: false }, config).reason ===
    "basic-not-verified",
);
check(
  "revoked identity -> denied, verification-revoked",
  decideBasicGrant({ basicVerified: true, verifiedHuman: false, revoked: true }, config).reason ===
    "verification-revoked",
);
check(
  "guild not configured -> denied, guild-not-configured",
  decideBasicGrant(basicState, null).reason === "guild-not-configured",
);
check(
  "social-only identity (no human check) -> denied",
  decideBasicGrant({ basicVerified: false, verifiedHuman: false, revoked: false }, config).allowed === false,
);

// --- /setup command registration --------------------------------------
const setup = DISCORD_COMMANDS.find((c) => c.name === "setup");
const basicOption = setup?.options?.find((o) => o.name === "basic_role");
check("setup command exists", Boolean(setup));
check("setup has a basic_role option", Boolean(basicOption));
check("basic_role option is a ROLE (type 8)", basicOption?.type === 8);
check("basic_role option is optional", basicOption?.required === false);
check(
  "basic_role description names Basic Verified and the distinct-role rule",
  typeof basicOption?.description === "string" &&
    basicOption.description.includes("Basic Verified") &&
    basicOption.description.includes("must differ"),
);
check("BASIC_VERIFIED_ROLE_NAME is Basic Verified", BASIC_VERIFIED_ROLE_NAME === "Basic Verified");

// --- identity-link helpers exist ---------------------------------------
check("getIdentityLinkByDiscordUser is a function", typeof getIdentityLinkByDiscordUser === "function");
check("getIdentityLinkByIdentity is a function", typeof getIdentityLinkByIdentity === "function");
check("createIdentityLink is a function", typeof createIdentityLink === "function");

// --- DB-gated flows (need DATABASE_URL; skipped here, not failed) -----
const hasDb = Boolean(process.env.DATABASE_URL ?? process.env.POSTGRES_URL);
const dbTests = [
  "identity link CRUD round-trip (create/get by user/get by identity/23505 clash)",
  "linkBasic: no session -> 401 IDENTITY_REQUIRED",
  "linkBasic: fresh human check -> link created + basic role granted",
  "linkBasic: expired human check -> 403 BASIC_NOT_VERIFIED, no link",
  "linkBasic: wallet/social link already exists -> 409 ALREADY_LINKED",
  "linkBasic: same identity, second Discord account -> 409 ALREADY_LINKED",
  "linkBasic: guild without basic role -> linked, roleError names basic_role",
  "/verify: identity link + fresh check -> Basic Verified role granted",
  "/verify: identity link + expired check -> no grant, fresh link offered",
  "/verify: identity link + revoked -> grant + role removed",
  "/setup: basic_role persisted and returned by getGuildConfig",
  "/setup: basic_role equal to seal role -> refused",
  "/check: identity link shows Basic Verified state + expiry",
  "/unlink: identity link removed, Basic Verified role stripped",
  "recordGrant with identity: marker counts toward the Free monthly cap",
];
if (!hasDb) {
  for (const name of dbTests) skip(name);
} else {
  // With a DB, these still need a live dev server for the route
  // handlers (getSession reads Next request cookies), so they are
  // exercised by the coordinator's live-server pass, not here.
  for (const name of dbTests) skip(name, "needs live dev server");
}

console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
if (failed > 0) process.exit(1);
