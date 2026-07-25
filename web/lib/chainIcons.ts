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
  /** Tailwind classes for the badge chip, tuned to the chain's brand colour. */
  chipClass: string;
}

export const CHAIN_ICONS: Record<number, ChainIconSpec> = {
  4663: {
    src: "/chains/robinhood.svg",
    // Robinhood green.
    background: "#00C805",
    label: "Robinhood",
    chipClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  },
  5042002: {
    src: "/chains/arc.svg",
    // Arc's deep navy.
    background: "#0B1437",
    label: "Arc",
    chipClass: "border-[#4C6FFF]/40 bg-[#4C6FFF]/10 text-[#9DB2FF]",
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
