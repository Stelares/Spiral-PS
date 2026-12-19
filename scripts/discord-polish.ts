/**
 * Discord server polish — Spiral ID official server.
 *
 * Applies the plan in workspace/discord-server-profissional-2026-12-17.md:
 * guild icon, categories, #rules / #support / #verified channels, topics,
 * welcome/rules/verify/announcements messages + pins, read-only overwrites.
 *
 * Usage (from ~/workspace/spiral-id-v2):
 *   DISCORD_BOT_TOKEN=... bun scripts/discord-polish.ts        # dry run (default)
 *   DISCORD_BOT_TOKEN=... APPLY=1 bun scripts/discord-polish.ts # apply
 *
 * The token is read from the environment only and never printed or logged.
 * Safe: creates nothing twice (matches channels/roles by name), never deletes
 * channels or messages, never touches plans/pricing, never publishes to the
 * App Directory.
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const GUILD_ID = "1582737720625860640";
const API = "https://discord.com/api/v10";
const APPLY = process.env.APPLY === "1";

const token = process.env.DISCORD_BOT_TOKEN?.trim();
if (!token) {
  console.error("DISCORD_BOT_TOKEN is not set in the environment.");
  process.exit(1);
}

const headers = {
  Authorization: `Bot ${token}`,
  "Content-Type": "application/json",
  "X-Audit-Log-Reason": "Spiral ID server polish",
};

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  }
  return (await res.json().catch(() => ({}))) as T;
}

interface Channel {
  id: string;
  name: string;
  type: number; // 0 text, 2 voice, 4 category
  parent_id?: string | null;
  topic?: string | null;
}
interface Role {
  id: string;
  name: string;
}

const VIEW = 1 << 10;
const SEND = 1 << 11;
const HISTORY = 1 << 16;

const here = dirname(fileURLToPath(import.meta.url));
const logoB64 = readFileSync(join(here, "..", "brand", "x-profile.png")).toString("base64");

const WELCOME = `Welcome to Spiral ID.

Prove you're human. No documents. No biometrics.

How it works:
1. Run /verify in #verify
2. Connect your wallet and sign once — we check your on-chain history
3. Score 50+ and you get the Verified Human role

Your Spiral Pass: spiralid.com
Need help? Ask in #support`;

const RULES = `Server rules

1. Be respectful. No harassment, hate speech, or personal attacks.
2. English only in this server.
3. No spam, scams, fake airdrops, or phishing links. Ever.
4. No selling, trading, or begging for roles, scores, or passes.
5. Don't share your own or anyone else's personal information.
6. Verification is free for humans. Never pay anyone for a role — report it to the team.

Breaking these rules can get you muted or banned.`;

const VERIFY = `Get verified

Run /verify — you'll get a link, connect your wallet, and sign once.
Score 50 or more and the bot gives you the Verified Human role.

Useful commands:
/check — check your verification status
/unlink — unlink your Spiral Pass from this Discord account
/stats — server verification stats (admins)

Your link expires in 15 minutes. Your wallet history is what proves you're human — no documents, no biometrics.`;

const ANNOUNCE = `Spiral ID is live in Discord.

Members run /verify, sign once with their wallet, and get the Verified Human role at 50+. No documents. No biometrics. Free for humans and small servers.

For server admins: add the bot at spiralid.com/discord
Plans and pricing: spiralid.com/pricing`;

const SERVER_DESCRIPTION =
  "Prove you're human. No documents. No biometrics. Verify with Spiral ID and get the Verified Human role.";

const TOPICS: Record<string, string> = {
  welcome: "Start here — what Spiral ID is and how to get verified.",
  rules: "Server rules. English only.",
  verify: "Run /verify to prove you're human and get the Verified Human role.",
  announcements: "Product updates from the Spiral ID team. Read-only.",
  general: "General chat. English only.",
  support: "Help with verification, your Spiral Pass, or your score.",
  verified: "Members-only chat for Verified Humans.",
};

async function main() {
  console.log(APPLY ? "APPLY mode" : "DRY RUN — nothing will change (set APPLY=1 to apply)");
  const guild = await api<{ name: string; icon: string | null; description: string | null }>(
    "GET",
    `/guilds/${GUILD_ID}`,
  );
  console.log(`Guild: ${guild.name} | icon: ${guild.icon ? "set" : "MISSING"} | description: ${guild.description ?? "(none)"}`);
  const channels = await api<Channel[]>("GET", `/guilds/${GUILD_ID}/channels`);
  const roles = await api<Role[]>("GET", `/guilds/${GUILD_ID}/roles`);
  const byName = new Map(channels.map((c) => [c.name, c]));
  for (const n of ["welcome", "verify", "announcements", "general"]) {
    console.log(`Channel #${n}: ${byName.has(n) ? byName.get(n)!.id : "MISSING"}`);
  }
  const verifiedRole = roles.find((r) => r.name === "Verified Human");
  console.log(`Role Verified Human: ${verifiedRole ? verifiedRole.id : "MISSING"}`);
  console.log(`Role Spiral ID (bot): ${roles.find((r) => r.name === "Spiral ID")?.id ?? "MISSING"}`);

  if (!APPLY) {
    console.log("Dry run done. Planned: set guild icon + description, create categories START HERE / COMMUNITY, create #rules / #support / #verified, set topics, post + pin 4 messages, lock read-only channels.");
    return;
  }

  // 1. Guild icon + description
  await api("PATCH", `/guilds/${GUILD_ID}`, {
    icon: `data:image/png;base64,${logoB64}`,
    description: SERVER_DESCRIPTION,
  });
  console.log("Guild icon + description set.");

  // 2. Categories
  const cat = async (name: string): Promise<string> => {
    const existing = channels.find((c) => c.type === 4 && c.name.toLowerCase() === name.toLowerCase());
    if (existing) return existing.id;
    const created = await api<Channel>("POST", `/guilds/${GUILD_ID}/channels`, { name, type: 4 });
    return created.id;
  };
  const startHere = await cat("START HERE");
  const community = await cat("COMMUNITY");
  console.log("Categories ready.");

  // 3. Channels (create if missing)
  const ensureText = async (name: string, parent: string, overwrites?: unknown[]): Promise<Channel> => {
    const existing = byName.get(name);
    if (existing) return existing;
    const created = await api<Channel>("POST", `/guilds/${GUILD_ID}/channels`, {
      name,
      type: 0,
      parent_id: parent,
      permission_overwrites: overwrites ?? [],
    });
    byName.set(name, created);
    return created;
  };
  const readOnlyEveryone = [{ id: GUILD_ID, type: 0, deny: String(SEND) }];
  const rules = await ensureText("rules", startHere, readOnlyEveryone);
  const support = await ensureText("support", community);
  const verified = verifiedRole
    ? await ensureText("verified", community, [
        { id: GUILD_ID, type: 0, deny: String(VIEW) },
        { id: verifiedRole.id, type: 0, allow: String(VIEW | SEND | HISTORY) },
      ])
    : null;

  // 4. Move existing channels into categories + set topics
  const move = async (name: string, parent: string) => {
    const ch = byName.get(name);
    if (!ch) return;
    await api("PATCH", `/channels/${ch.id}`, { parent_id: parent });
  };
  await move("welcome", startHere);
  await move("verify", startHere);
  await move("announcements", startHere);
  await move("general", community);
  for (const [name, topic] of Object.entries(TOPICS)) {
    const ch = byName.get(name);
    if (ch && ch.topic !== topic) await api("PATCH", `/channels/${ch.id}`, { topic });
  }
  console.log("Channels placed + topics set.");

  // 5. Lock read-only channels for @everyone (welcome/verify/announcements)
  for (const name of ["welcome", "verify", "announcements"]) {
    const ch = byName.get(name);
    if (!ch) continue;
    await api("PUT", `/channels/${ch.id}/permissions/${GUILD_ID}`, { type: 0, deny: String(SEND) });
  }
  console.log("Read-only overwrites set.");

  // 6. Post + pin messages
  const postPin = async (name: string, content: string) => {
    const ch = byName.get(name);
    if (!ch) return;
    const msg = await api<{ id: string }>("POST", `/channels/${ch.id}/messages`, { content });
    await api("PUT", `/channels/${ch.id}/pins/${msg.id}`, undefined);
  };
  await postPin("welcome", WELCOME);
  await postPin("rules", RULES);
  await postPin("verify", VERIFY);
  await postPin("announcements", ANNOUNCE);
  console.log(`Posted + pinned in #welcome, #rules, #verify, #announcements. #verified: ${verified ? "created" : "skipped (role missing)"}.`);
}

main().catch((err) => {
  console.error("FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
