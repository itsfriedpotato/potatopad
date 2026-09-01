/**
 * Per-chain logo marks, in ONE place.
 *
 * These are the OFFICIAL logos, downloaded from each chain's own site and served
 * from `public/chains/` — not redrawn approximations, and not hotlinked (a
 * third-party CDN going down or changing a path must not blank our UI, and
 * hotlinking would leak every visitor's request to them).
 *
 *   robinhood.svg  Robinhood's feather, from Robinhood Chain's own docs site:
 *                  cdn.robinhood.com/assets/generated_assets/hoodchain_docsite/
 *                  feather-light.svg  (the LIGHT variant — the dark one is a
 *                  black feather meant for light backgrounds and is invisible
 *                  against this UI)
 *   arc.svg        Arc's icon, from arc.network's own CDN
 *
 * Both are single-path white marks on transparent, which is why each chain also
 * carries a `background` — the mark needs a backdrop to sit on.
 *
 * Two consumers need the same artwork:
 *   - RainbowKit's "Switch Networks" modal takes a URL (`chain.iconUrl`).
 *     Without it the modal renders a blank swatch next to each network name.
 *   - The Discover card badge renders it inline.
 * Both point at the same file, so they cannot drift.
 *
 * To update a logo, replace the file in `public/chains/`. Nothing here changes.
 */
export interface ChainIconSpec {
  /** Path under public/, served same-origin. */
  src: string;
  /** Backdrop the mark sits on (the artwork itself is transparent). */
  background: string;
  /** Short label for the badge (the full chain name is the tooltip). */
  label: string;
}

// There was a `chipClass` here: per-chain Tailwind classes that tinted the badge
// toward each chain's brand colour. It is gone rather than recoloured. Its text
// steps measured 3.12:1 and 2.05:1 on white, and ChainBadge had already stopped
// reading it in favour of one flat compliant chip. Dead code that is also wrong
// is worse than either on its own, because the next reader adopts it.

export const CHAIN_ICONS: Record<number, ChainIconSpec> = {
  4663: {
    src: "/chains/robinhood.svg",
    // Robinhood green.
    background: "#00C805",
    label: "Robinhood",
  },
  5042002: {
    src: "/chains/arc.svg",
    // Arc's deep navy.
    background: "#0B1437",
    label: "Arc",
  },
};

/**
 * Absolute URL to the chain's mark, for RainbowKit's `iconUrl`.
 *
 * RainbowKit renders this in an <img>, so a root-relative path is fine — it
 * resolves against whatever origin the app is served from, which keeps this
 * correct on localhost, previews and production alike.
 */
export function chainIconUrl(chainId: number): string | undefined {
  return CHAIN_ICONS[chainId]?.src;
}

export function chainIconBackground(chainId: number): string | undefined {
  return CHAIN_ICONS[chainId]?.background;
}
