/**
 * The header's link back to the Argus site (M1.9, EE1). It is a link a visitor clicks, never a request the page makes. Build-time
 * only: VITE_ARGUS_SITE_URL, or the live site's address (ARGUS_INTEGRATION.md:5 names arguspad.io, which redirects there). Only an
 * https URL, or a loopback http one for tests, is accepted; anything else falls back to the default rather than linking somewhere odd.
 *
 * The explorer links (View transaction, the contract chips) work the same way from VITE_EXPLORER_URL. This file is the only place in
 * the page's own code that holds an http(s) address.
 */
export const DEFAULT_ARGUS_SITE = "https://argus.world";
/** The Argus site's own explorer base (its chains.ts). */
export const DEFAULT_EXPLORER = "https://arc.etherscan.io";

function linkBase(v: string | undefined, fallback: string): string {
  const t = v?.trim();
  if (!t) return fallback;
  try {
    const u = new URL(t);
    if (u.protocol === "https:" && !u.username && !u.password) return u.toString();
    if (u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) return u.toString();
  } catch {
    // not a URL
  }
  return fallback;
}

export function argusSiteUrl(env: Record<string, string | undefined>): string {
  return linkBase(env.VITE_ARGUS_SITE_URL, DEFAULT_ARGUS_SITE);
}

export function explorerUrl(env: Record<string, string | undefined>): string {
  return linkBase(env.VITE_EXPLORER_URL, DEFAULT_EXPLORER);
}

const join = (base: string, path: string) => `${base.replace(/\/+$/, "")}${path}`;
const isAddressText = (v: string) => /^0x[0-9a-fA-F]{40}$/.test(v);
const isHashText = (v: string) => /^0x[0-9a-fA-F]{64}$/.test(v);

/** "View transaction": the explorer's page for a hash this page itself sent. null for anything that isn't a transaction hash. */
export const txUrl = (explorer: string, hash: string) => (isHashText(hash) ? join(explorer, `/tx/${hash}`) : null);
/** The explorer's page for a contract. null for anything that isn't an address. */
export const addressUrl = (explorer: string, address: string) => (isAddressText(address) ? join(explorer, `/address/${address}`) : null);
/** "Trade on Argus": the new token's page on the Argus site. */
export const tradeUrl = (site: string, token: string) => (isAddressText(token) ? join(site, `/token/${token}`) : null);

/** The footer's links, in the site's order, as absolute links (this page is on a subdomain). Paths are the site's own routes. */
export const FOOTER_PATHS = { Analytics: "/stats", Brandkit: "/brandkit.zip", Docs: "/docs", "For agents": "/apps/mcp", Terms: "/terms", Privacy: "/privacy" } as const;
export const footerLinks = (site: string) => Object.entries(FOOTER_PATHS).map(([label, path]) => ({ label, href: join(site, path) }));

/** The Argus site's two social links (its FOOTER_LINKS), opened in a new tab from the footer. */
export const SOCIAL = { x: "https://x.com/arguspad", telegram: "https://t.me/argus_arc" } as const;
