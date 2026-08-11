/**
 * The deployment's own identity: what it calls itself, and what it says it does.
 *
 * One codebase serves two products. potato.fm is the Uniswap pad; higher.fm is
 * the up. pad. They are separate brands, and until this existed the name
 * "PotatoPad" was inlined in 54 places — every page title, every social card,
 * every empty state — so a higher.fm deployment introduced itself as PotatoPad
 * on every surface a stranger sees first.
 *
 * EVERY DEFAULT HERE IS potato.fm's CURRENT COPY, character for character. That
 * is not laziness, it is the safety property: potato.fm sets none of these vars,
 * so it renders exactly what it rendered before this file existed. A deployment
 * opts into a different identity; it never inherits one by accident.
 *
 * Read at build time (NEXT_PUBLIC_*), so these are baked into the client bundle
 * and changing one is a redeploy, not a restart.
 */

/** Display name. Appears in titles, social cards, and body copy. */
export const SITE_NAME = process.env.NEXT_PUBLIC_SITE_NAME || "PotatoPad";

/** The half-sentence after the name in the root title and social cards. */
export const SITE_TAGLINE =
  process.env.NEXT_PUBLIC_SITE_TAGLINE || "plant a coin, live on Uniswap V3";

/** Root <title> and the headline on every social card. */
export const SITE_TITLE = `${SITE_NAME}: ${SITE_TAGLINE}`;

export const SITE_DESCRIPTION =
  process.env.NEXT_PUBLIC_SITE_DESCRIPTION ||
  "Launch a coin and it goes straight into a permanently locked Uniswap V3 position, live and tradable from the first block. Give to the poor.";

/**
 * The AMM this deployment launches into, in prose.
 *
 * Kept separate from {@link SITE_NAME} because it is the claim most likely to be
 * quietly WRONG rather than merely off-brand: higher.fm opens positions on up.,
 * and a page telling a buyer their liquidity sits in Uniswap V3 is misinforming
 * them about where their money actually is.
 */
export const SITE_VENUE_LABEL =
  process.env.NEXT_PUBLIC_SITE_VENUE_LABEL || "Uniswap V3";

/**
 * Verb for creating a launch, as it appears in copy ("plant a coin", "planted").
 * potato.fm plants; higher.fm ships. Two forms because both are used in prose.
 */
export const SITE_VERB = process.env.NEXT_PUBLIC_SITE_VERB || "plant";
export const SITE_VERB_PAST = process.env.NEXT_PUBLIC_SITE_VERB_PAST || "planted";

/** Title-case verb for headings ("Plant a token", "Launch a token"). */
export const SITE_VERB_TITLE = process.env.NEXT_PUBLIC_SITE_VERB_TITLE || "Plant";
