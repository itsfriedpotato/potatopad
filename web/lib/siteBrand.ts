/**
 * The deployment's own identity: what it calls itself, and what it says it does.
 *
 * One codebase serves two products. The Uniswap pad is ARGUS (formerly
 * potato.fm); higher.fm is the up. pad. They are separate brands, and until this
 * existed the name "PotatoPad" was inlined in 54 places, every page title, every
 * social card, every empty state, so a higher.fm deployment introduced itself as
 * PotatoPad on every surface a stranger sees first.
 *
 * THE DEFAULTS HERE ARE THE ARGUS DEPLOYMENT'S COPY. The pad sets none of these
 * vars, so changing a default here changes what it calls itself. higher.fm sets
 * all of them explicitly and is untouched by anything in this block.
 *
 * Read at build time (NEXT_PUBLIC_*), so these are baked into the client bundle
 * and changing one is a redeploy, not a restart.
 */

/** Display name. Appears in titles, social cards, and body copy. */
export const SITE_NAME = process.env.NEXT_PUBLIC_SITE_NAME || "ARGUS";

/** The half-sentence after the name in the root title and social cards. */
export const SITE_TAGLINE =
  process.env.NEXT_PUBLIC_SITE_TAGLINE ||
  "launch a coin, live on Uniswap V3";

/** Root <title> and the headline on every social card. */
export const SITE_TITLE = `${SITE_NAME}: ${SITE_TAGLINE}`;

export const SITE_DESCRIPTION =
  process.env.NEXT_PUBLIC_SITE_DESCRIPTION ||
  "Launch a coin and it goes straight into a permanently locked Uniswap V3 position, live and tradable from the first block.";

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
 * Verb for creating a launch, as it appears in copy ("launch a coin",
 * "launched"). higher.fm ships. Two forms because both are used in prose.
 */
export const SITE_VERB = process.env.NEXT_PUBLIC_SITE_VERB || "launch";
export const SITE_VERB_PAST = process.env.NEXT_PUBLIC_SITE_VERB_PAST || "launched";

/** Title-case verb for headings ("Launch a token"). */
export const SITE_VERB_TITLE = process.env.NEXT_PUBLIC_SITE_VERB_TITLE || "Launch";
