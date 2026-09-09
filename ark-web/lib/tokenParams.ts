/**
 * ONE PLACE THAT BUILDS A LINK ON THE TOKEN ROUTE.
 *
 * 🔴 THE BUG THIS EXISTS TO CLOSE, WHICH WAS ALREADY SHIPPED. `ChartRange`
 * renders `href={`?range=${r.key}`}`, and a relative href carrying a query
 * string replaces the ENTIRE query string rather than merging into it. With one
 * parameter on the route that was invisible and harmless. The moment a second
 * one exists it is a clobber in BOTH directions: choosing a chart range wipes
 * whichever panel the reader was on, and opening a panel wipes the range back to
 * its default - so a reader who set 7d, opened the trades table and changed
 * range would silently lose both, twice, and each control would look like it had
 * a mind of its own.
 *
 * The fix is a merge, and it belongs in ONE function rather than in each link.
 * Patching only the control being added would leave the older one still
 * clobbering, and the symptom would be blamed on whichever was touched last.
 *
 * ONLY KNOWN KEYS SURVIVE. `merge` reads named fields off the current params
 * rather than spreading whatever arrived, so a hand-typed or stale key in the
 * address bar is dropped rather than propagated forward through every link on
 * the page. That is the conservative direction: a URL parameter that survives
 * navigation is a URL parameter that has to be understood by everything
 * downstream of it.
 */

/// Every parameter this route reads. Three controls a reader operates - the
/// chart's range, the panel under it, and which slice of the tape is on screen
/// - and every link on the route has to carry the two it is not changing.
///
/// THERE IS NO CURSOR HERE, and its absence is a decision rather than a gap. A
/// `before` field lived here briefly, documented as "a block number to walk
/// back from"; the data layer never grew the option and the field could not be
/// set by anything, so it has been removed rather than left as a parameter
/// describing a feature that does not exist. If one is ever revived it cannot
/// be a bare block - lib/trades.ts keeps the reasoning where the cursor would
/// have gone.
export type TokenParams = {
  range?: string;
  tab?: string;
  /// Which slice of the trades window is on screen, 1-based. A COUNT, not a
  /// cursor, and it is only an index into rows this render already holds: the
  /// walk fetches one window and the page slices it, so `page` can never ask
  /// for blocks nobody read. It is here so the chart range and the tabs carry
  /// it forward - the clobber this file exists to prevent, in a third
  /// direction.
  page?: string;
};

/// A patch value of `null` REMOVES the key; `undefined` leaves it alone. The
/// two have to be distinguishable because the tab links need to clear `page`
/// while carrying `range` forward, and `{page: undefined}` in a spread is
/// indistinguishable from not mentioning it at all.
export type TokenParamsPatch = {
  [K in keyof TokenParams]?: string | null;
};

/// Deterministic key order, so the same state produces the same URL. Two links
/// that differ only in key order are two cache entries for one page, and the
/// page cache this route leans on keys off the full URL.
const ORDER: (keyof TokenParams)[] = ["range", "tab", "page"];

/**
 * Build a relative href for this route, merging `patch` over `current`.
 *
 * Returns `"?"` for the empty state rather than `""`. An empty string href
 * means "the current URL" to the browser, which on a page that already carries
 * parameters would be a link that appears to do nothing - the exact failure
 * this file exists to prevent, reintroduced at the other end.
 */
export function mergeParams(current: TokenParams, patch: TokenParamsPatch = {}): string {
  const out: string[] = [];

  for (const key of ORDER) {
    const patched = Object.prototype.hasOwnProperty.call(patch, key)
      ? patch[key]
      : current[key];

    // `null` deletes, and so does an empty string: a parameter present with no
    // value says nothing that its absence does not, and `?tab=` is a URL that
    // has to be handled by every reader of `tab` forever.
    if (patched === null || patched === undefined || patched === "") continue;

    out.push(`${key}=${encodeURIComponent(patched)}`);
  }

  return out.length === 0 ? "?" : `?${out.join("&")}`;
}
