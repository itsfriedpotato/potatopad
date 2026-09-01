import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/config";
import { loadFeed } from "@/lib/tokenFeed";

export const revalidate = 3600;

/**
 * How long the token feed gets before the sitemap ships without it.
 *
 * Next kills a static route that takes more than 60 seconds and fails the whole
 * build with it. `loadFeed` scans the chain, so on a slow or rate-limited RPC it
 * can sit well past that, and when it does the try/catch below never runs: a
 * hang is not an exception. The result was a build that died on /sitemap.xml
 * with every page around it already generated.
 *
 * 20 seconds is comfortably inside Next's limit and far longer than a healthy
 * feed needs.
 */
const FEED_BUDGET_MS = 20_000;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticRoutes: MetadataRoute.Sitemap = ["", "/create", "/analytics", "/terms", "/privacy"].map(
    (p) => ({ url: `${SITE_URL}${p}`, changeFrequency: "daily", priority: p === "" ? 1 : 0.6 }),
  );

  // Recent token pages from the cached feed, best-effort: a sitemap missing its
  // token URLs is a small SEO loss, a build that will not finish is not.
  let tokens: MetadataRoute.Sitemap = [];
  try {
    const feed = await Promise.race([
      loadFeed(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("token feed timed out")), FEED_BUDGET_MS),
      ),
    ]);
    tokens = feed.creations
      .slice(0, 500)
      .map((c) => ({ url: `${SITE_URL}/token/${c.token}`, changeFrequency: "hourly", priority: 0.7 }));
  } catch {
    /* feed unavailable or too slow, static routes still ship */
  }

  return [...staticRoutes, ...tokens];
}
