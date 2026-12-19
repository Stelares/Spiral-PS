"use client";

import { useEffect } from "react";

/**
 * Registers the minimal PWA service worker (public/sw.js) in production.
 * The worker only caches immutable static assets and public icons —
 * never API responses, session data or HTML. Registration failures are
 * silent: the site works exactly the same without it.
 */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    const register = () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    };
    if (document.readyState === "complete") register();
    else {
      window.addEventListener("load", register, { once: true });
      return () => window.removeEventListener("load", register);
    }
  }, []);
  return null;
}
