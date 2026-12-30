/**
 * i18n coverage test — fails if any public string lacks a pt-BR or
 * es translation.
 *
 * Compares the dictionary key trees across locales (en is the source
 * of truth): every leaf key in en must exist in pt-BR and es, with
 * the same shape (a string stays a string, an array stays an array
 * of the same length, an object keeps the same keys). Extra keys in
 * pt/es also fail — they mean a key was renamed in en and the
 * translation went stale. Empty or whitespace-only translations fail
 * too, as does a translation identical to the English source for a
 * string longer than a brand term (names like "Spiral ID" are exempt
 * via the ALLOW_SAME list).
 *
 * Run: bun scripts/test-i18n-coverage.ts (exit 1 on any failure).
 * The TypeScript type `Dictionary = typeof en` enforces the same
 * shape at typecheck time; this script is the runtime gate that
 * reports the exact missing keys.
 */
import { en } from "../lib/i18n/en";
import { ptBR } from "../lib/i18n/pt-BR";
import { es } from "../lib/i18n/es";

type Dict = Record<string, unknown>;

// Short brand/product terms that are legitimately identical in all
// languages (names, codes, URLs, numbers-as-text).
const ALLOW_SAME = new Set([
  "Spiral ID",
  "Spiral Pass",
  "Verified Human",
  "Basic Verified",
  "Community Verified",
  "Discord",
  "Stripe",
  "Pix",
  "Telegram",
  "Groth16",
  "Ed25519",
  // Plan names stay in English in every locale (product names).
  "Free",
  "Community",
  "Growth",
  "Campaign",
  "Platform",
  // Passkey is the platform term, and "human check" is the established
  // product term in pt-BR.
  "Passkeys",
  "Human check",
  // Code identifiers / type names in the docs tables stay as-is.
  "score",
  "isVerified",
  "verifiedHuman",
  "verification",
  "passUrl",
  "nonce",
  "number",
  "boolean",
  "object",
  "string",
  "spiralid.com — Verified Human",
  // Short labels that are the same word in pt-BR/es by usage.
  "Docs",
  "Legal",
  "Status",
  "Spiral ID.",
  "Bug bounty",
  "Grandfathering",
  " UTC.",
  // Technical terms / identifiers that stay identical in pt-BR/es.
  "Testnet",
  "Google",
  "spiral-demo",
  "PKCE (S256).",
  // Example Discord server id used as a form placeholder.
  "1582737720625860640",
  // Brand fragments split for accent styling, and loanwords that are
  // the same word in pt-BR/es.
  "Spiral ",
  "Pass",
  "Spiral ID × Discord",
  "Spiral Connect",
  "Spiral ID?",
  "Cookies",
  // Dashboard short labels / technical terms kept as-is in pt-BR/es
  // (the docs keep "commitment" and "passkey" untranslated too).
  "Devs",
  "Passkey",
  "Commitment",
  // Admin-panel terms that are the same word in pt-BR/es:
  // "Admin" is the loanword in both, "Passes" is the pt-BR loanword
  // for the Spiral Pass count (cf. statPublicPasses), and "Plan" is
  // the Spanish word for the plan field (pt-BR uses "Plano").
  "Admin",
  "Passes",
  "Plan",
  // Seal name with its sentence period (dashboard heading).
  "Basic Verified.",
]);

// Fragments that are intentionally empty in a locale because the
// surrounding grammar needs no word there (e.g. pt/es say "na etapa
// de conexão" / "en el paso de conexión" where English says
// "at the connect step").
const ALLOW_EMPTY = new Set([
  "verifyFlow.failedAtSuffix",
  // es: "Qué sabrá {client}" needs no trailing fragment ("will learn"
  // is already inside "sabrá"), so learnTitleB is empty in Spanish.
  "connectAuthorize.learnTitleB",
]);

const failures: string[] = [];

function isLeaf(value: unknown): boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function walk(enNode: unknown, other: unknown, locale: string, path: string): void {
  if (isLeaf(enNode)) {
    if (typeof other !== typeof enNode) {
      failures.push(`${locale}: ${path} — missing or wrong type (expected ${typeof enNode})`);
      return;
    }
    if (typeof enNode === "string") {
      const text = other as string;
      if (text.trim() === "" && !ALLOW_EMPTY.has(path)) {
        failures.push(`${locale}: ${path} — empty translation`);
      } else if (text === enNode && enNode.length > 3 && !ALLOW_SAME.has(enNode) && !/[@/]/.test(enNode)) {
        failures.push(`${locale}: ${path} — identical to English: ${JSON.stringify(enNode.slice(0, 60))}`);
      }
    }
    return;
  }
  if (Array.isArray(enNode)) {
    if (!Array.isArray(other)) {
      failures.push(`${locale}: ${path} — expected an array of length ${enNode.length}`);
      return;
    }
    if (other.length !== enNode.length) {
      failures.push(`${locale}: ${path} — array length ${other.length}, expected ${enNode.length}`);
    }
    enNode.forEach((item, i) => walk(item, other[i], locale, `${path}[${i}]`));
    return;
  }
  if (enNode && typeof enNode === "object") {
    if (!other || typeof other !== "object" || Array.isArray(other)) {
      failures.push(`${locale}: ${path} — expected an object`);
      return;
    }
    const enKeys = Object.keys(enNode as Dict);
    const otherKeys = Object.keys(other as Dict);
    for (const key of enKeys) {
      walk((enNode as Dict)[key], (other as Dict)[key], locale, path ? `${path}.${key}` : key);
    }
    for (const key of otherKeys) {
      if (!enKeys.includes(key)) {
        failures.push(`${locale}: ${path ? `${path}.` : ""}${key} — extra key, not in en`);
      }
    }
    return;
  }
  failures.push(`${locale}: ${path} — unsupported value in en dictionary`);
}

walk(en, ptBR, "pt-BR", "");
walk(en, es, "es", "");

function countLeaves(node: unknown): number {
  if (isLeaf(node)) return 1;
  if (Array.isArray(node)) return node.reduce((n: number, item) => n + countLeaves(item), 0);
  if (node && typeof node === "object") return Object.values(node as Dict).reduce((n: number, v) => n + countLeaves(v), 0);
  return 0;
}

const total = countLeaves(en);
if (failures.length > 0) {
  console.error(`i18n coverage FAILED: ${failures.length} problem(s) across ${total} English strings:\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`i18n coverage OK: ${total} English strings, pt-BR and es complete.`);
