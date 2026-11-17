/**
 * The header's link back to the Argus site (M1.9, EE1). It is a link a visitor clicks, never a request the page makes. Build-time
 * only: VITE_ARGUS_SITE_URL, or the live site's address (ARGUS_INTEGRATION.md:5 names arguspad.io, which redirects there). Only an
 * https URL, or a loopback http one for tests, is accepted; anything else falls back to the default rather than linking somewhere odd.
 */
export const DEFAULT_ARGUS_SITE = "https://argus.world";

export function argusSiteUrl(env: Record<string, string | undefined>): string {
  const v = env.VITE_ARGUS_SITE_URL?.trim();
  if (!v) return DEFAULT_ARGUS_SITE;
  try {
    const u = new URL(v);
    if (u.protocol === "https:" && !u.username && !u.password) return u.toString();
    if (u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) return u.toString();
  } catch {
    // not a URL
  }
  return DEFAULT_ARGUS_SITE;
}
