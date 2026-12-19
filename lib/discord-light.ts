import { createPublicKey, verify } from "node:crypto";

/**
 * Lightweight Discord config + signature verification.
 *
 * Kept free of DB/Redis imports so the interactions route can answer
 * Discord's 3-second deadline on a cold start: verify, defer, then
 * dynamically import the heavy handlers inside after().
 */

export const DISCORD_APPLICATION_ID = "1582722872365948940";
export const DEFAULT_MIN_SCORE = 50;

export interface DiscordConfig {
  publicKey: string | null;
  botToken: string | null;
  clientId: string | null;
}

export function discordConfig(): DiscordConfig {
  return {
    publicKey: process.env.DISCORD_PUBLIC_KEY?.trim() || null,
    botToken: process.env.DISCORD_BOT_TOKEN?.trim() || null,
    clientId: process.env.DISCORD_CLIENT_ID?.trim() || DISCORD_APPLICATION_ID,
  };
}

export function verifyDiscordSignature(
  publicKeyHex: string,
  signatureHex: string,
  timestamp: string,
  rawBody: string,
): boolean {
  try {
    if (!/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) return false;
    if (!/^[0-9a-fA-F]{128}$/.test(signatureHex)) return false;
    if (!/^\d{1,20}$/.test(timestamp)) return false;
    // Discord timestamps are unix seconds; reject replays of a signed
    // interaction captured more than 5 minutes ago (Discord's own
    // tolerance). Without this, a captured signed request stayed
    // valid indefinitely on our side.
    const tsSeconds = Number(timestamp);
    if (!Number.isFinite(tsSeconds) || Math.abs(Date.now() / 1000 - tsSeconds) > 300) return false;
    const der = Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      Buffer.from(publicKeyHex, "hex"),
    ]);
    const key = createPublicKey({ key: der, format: "der", type: "spki" });
    return verify(
      null,
      Buffer.from(timestamp + rawBody, "utf8"),
      key,
      Buffer.from(signatureHex, "hex"),
    );
  } catch {
    return false;
  }
}
