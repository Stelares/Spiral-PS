import type { MetadataRoute } from "next";
import { NO_DOCS_BIOMETRICS } from "@/lib/copy";

/**
 * Installable PWA ("Add to Home Screen"), not a native store app.
 * start_url is the dashboard: whoever installs Spiral ID already uses
 * it, and the dashboard is the app (bottom tab bar on mobile). Signed
 * out, it lands on the same "Prove you're human" entry with Get
 * Verified — never a dead end.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/dashboard",
    name: "Spiral ID — Prove You're Human",
    short_name: "Spiral ID",
    description:
      `Proof of humanity in the age of AI — ${NO_DOCS_BIOMETRICS}. Get your Spiral Pass and share it anywhere.`,
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#000000",
    theme_color: "#000000",
    lang: "en",
    categories: ["productivity", "utilities"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png", purpose: "any" },
    ],
    shortcuts: [
      {
        name: "Dashboard",
        short_name: "Dashboard",
        description: "Your seal, score and Spiral Pass",
        url: "/dashboard",
        icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Get Verified",
        short_name: "Verify",
        description: "Prove you're human with one wallet signature",
        url: "/verify",
        icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
