/**
 * Canonical subdomain for each surface. The proxy (proxy.ts) serves
 * exactly one route per subdomain, so every internal link to one of
 * these surfaces must point at its subdomain — a relative "/docs"
 * link clicked on www would stay on www instead of opening
 * docs.spiralid.com.
 */
export const APP_URL = "https://app.spiralid.com";
export const DOCS_URL = "https://docs.spiralid.com";
export const SUPPORT_URL = "https://support.spiralid.com";
export const STATUS_URL = "https://status.spiralid.com";
export const API_URL = "https://api.spiralid.com";
