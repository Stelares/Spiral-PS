/**
 * Page metadata helper (U2). Every page wrote `title`,
 * `openGraph.title` and `twitter.title` with the same literal three
 * times (and `description` three times) — a title changed in one
 * place silently desynced the tab from the share card.
 *
 * `pageMeta(title, description, ...)` writes each value once:
 * - `title` is the tab title (the root layout appends " — Spiral ID").
 * - `openGraph.title` defaults to `${title} — Spiral ID` (the shape
 *   most pages already used); pass `ogTitle` when it differs.
 * - `twitter.title` defaults to the og title; `twitter.description`
 *   defaults to the og description; both descriptions default to
 *   the page description.
 * - `canonical` (a path like "/verify" or a full URL) sets
 *   `alternates.canonical` and `openGraph.url`. Pass `ogUrl` instead
 *   when only the og URL is wanted (the root layout).
 * - The standard OG image (`/og.png?v=2`) is the default; pass
 *   `image: null` for pages with no og image, or a custom image
 *   object. `siteName` defaults to "Spiral ID" and `type` to
 *   "website"; pass `null` to omit either. Pass `openGraph: false`
 *   / `twitter: false` to omit that block entirely.
 *
 * Server-only import (lib/pass.ts): metadata lives in server
 * components, so that is fine.
 */
import type { Metadata } from "next";
import type { Locale } from "./i18n";
import { SITE_URL } from "./pass";

export const OG_IMAGE_URL = `${SITE_URL}/og.png?v=2`;

export interface OgImage {
  url: string;
  width: number;
  height: number;
  alt: string;
}

export const STANDARD_OG_IMAGE: OgImage = {
  url: OG_IMAGE_URL,
  width: 1200,
  height: 630,
  alt: "Spiral ID logo — Prove You're Human",
};

/** Default OG image per locale (F5, 2026-12-28): the PT/ES cards
 *  carry the translated headline, so shares in those locales no
 *  longer show an English card. EN keeps /og.png. */
export const OG_IMAGE_URLS: Record<Locale, string> = {
  en: OG_IMAGE_URL,
  "pt-BR": `${SITE_URL}/og-pt-BR.png?v=2`,
  es: `${SITE_URL}/og-es.png?v=2`,
};

export function ogImageForLocale(locale: Locale = "en"): OgImage {
  const alt =
    locale === "pt-BR"
      ? "Logotipo da Spiral ID — Prove que você é humano"
      : locale === "es"
        ? "Logotipo de Spiral ID — Demuestra que eres humano"
        : STANDARD_OG_IMAGE.alt;
  return { url: OG_IMAGE_URLS[locale], width: 1200, height: 630, alt };
}

export interface PageMetaOptions {
  title: string;
  description: string;
  /** Locale of the page version being rendered; picks the default
   *  OG image (EN /og.png, PT /og-pt-BR.png, ES /og-es.png).
   *  Defaults to "en" — pass the resolved locale wherever the
   *  page already has it. */
  locale?: Locale;
  /** Path ("/verify") or full URL; sets alternates.canonical + openGraph.url. */
  canonical?: string;
  /** openGraph.url only, without a canonical tag (root layout). */
  ogUrl?: string;
  ogTitle?: string;
  ogDescription?: string;
  twitterTitle?: string;
  twitterDescription?: string;
  /** Default: the standard OG image. null = no og images. */
  image?: OgImage | null;
  /** Default: the standard OG image URL. null = no twitter images. */
  twitterImage?: string | null;
  /** Default "Spiral ID". null = omit siteName. */
  siteName?: string | null;
  /** Default "website". null = omit type. */
  type?: "website" | "profile" | null;
  robots?: Metadata["robots"];
  /** hreflang map, e.g. { en, "pt-BR", es, "x-default" }. Sets alternates.languages. */
  languages?: Record<string, string>;
  /** false = omit openGraph entirely. */
  openGraph?: false;
  /** false = omit twitter entirely. */
  twitter?: false;
}

function fullUrl(value: string): string {
  return value.startsWith("http") ? value : `${SITE_URL}${value}`;
}

export function pageMeta(opts: PageMetaOptions): Metadata {
  const ogTitle = opts.ogTitle ?? `${opts.title} — Spiral ID`;
  const ogDescription = opts.ogDescription ?? opts.description;
  const twitterTitle = opts.twitterTitle ?? ogTitle;
  const twitterDescription = opts.twitterDescription ?? ogDescription;
  const canonical = opts.canonical ? fullUrl(opts.canonical) : undefined;
  const ogUrl = opts.ogUrl ? fullUrl(opts.ogUrl) : canonical;

  const meta: Metadata = {
    title: opts.title,
    description: opts.description,
  };
  if (canonical) meta.alternates = { canonical, ...(opts.languages ? { languages: opts.languages } : {}) };
  if (opts.robots) meta.robots = opts.robots;

  if (opts.openGraph !== false) {
    const image = opts.image === undefined ? ogImageForLocale(opts.locale ?? "en") : opts.image;
    const siteName = opts.siteName === undefined ? "Spiral ID" : opts.siteName;
    const type = opts.type === undefined ? "website" : opts.type;
    meta.openGraph = {
      title: ogTitle,
      description: ogDescription,
      ...(ogUrl ? { url: ogUrl } : {}),
      ...(siteName ? { siteName } : {}),
      ...(type ? { type } : {}),
      ...(image ? { images: [image] } : {}),
    };
  }

  if (opts.twitter !== false) {
    const twitterImage = opts.twitterImage === undefined ? ogImageForLocale(opts.locale ?? "en").url : opts.twitterImage;
    meta.twitter = {
      card: "summary_large_image",
      title: twitterTitle,
      description: twitterDescription,
      ...(twitterImage ? { images: [twitterImage] } : {}),
    };
  }

  return meta;
}
