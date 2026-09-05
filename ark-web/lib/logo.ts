/// The decisions behind a token's logo, with no React and no client boundary.
///
/// SPLIT OUT OF components/TokenAvatar.tsx, and the split is a bug fix rather
/// than tidying. That file carries "use client", which makes EVERY export from
/// it a client function - so a server component importing `hasRenderableLogo`
/// to decide what to draw does not get a helper, it gets a reference that
/// throws "Attempted to call hasRenderableLogo() from the server" at render.
/// It compiles, it type-checks, and it fails only when the page is asked for.
///
/// These four are pure string functions. Nothing about picking a tint or
/// refusing a bad URL needs a browser, so nothing about them belonged behind
/// that boundary. Both the avatar and the board card now read the same answers
/// from here, which is also what stops a second tint table appearing.

/// The monogram disc, six ways.
///
/// The design system fixes ONE avatar fallback (rule 4.3): a flat `gold-lo`
/// disc carrying the first two ticker letters in `gold-hi`, display face, on a
/// circular hairline ring. That is the whole of what 4.3 specifies here; the
/// aria-hidden below and the Tailwind `border-line` ring are this codebase's
/// conventions, not 4.3's words.
///
/// 4.3 also frames that disc as what you draw when an image FAILS, and it was
/// written for a handful of cards. Here it is the steady state instead: a third
/// of the 543 indexed tokens expose neither logo() nor tokenURI() and never
/// will, so a 50-row page of /tokens carries roughly seventeen of these, and
/// seventeen identical discs in one column read as a rendering bug rather than
/// as a deliberate blank.
///
/// So: the same disc, rotated through a 30-degree hue band centred on gold-lo.
/// Lightness is solved per hue rather than held constant, because at fixed HSL
/// lightness a hue band swings contrast by more than a point as it turns.
///
/// REBUILT when the palette moved from gold to violet. gold-lo is #7C3AED now,
/// hsl(262, 83%, 58%), so the band re-centred from hue 32 to hue 262. Leaving
/// the old olive swatches would have put a warm disc beside a violet ticker on
/// every logo-less row, which is the exact clash the palette change was for.
///
/// The CONSTRAINT was carried over rather than the numbers: each swatch is
/// solved to sit near 4.1:1 against gold-hi, and these six measure 4.06:1 to
/// 4.17:1 where the old six ran 4.04:1 to 4.22:1. Against the page they run
/// 3.22:1 to 3.30:1, up from ~2.9:1, so the disc reads at least as well as it
/// did on an empty row.
///
/// The DISCS DO NOT MOVE for the light theme, and that is a measurement rather
/// than an omission. The band is centred on gold-lo, and gold-lo is the one
/// palette entry the theme contract holds identical in both themes, so the
/// centre of the band never moves and neither does the band. What moves is the
/// INK: gold-hi swings #DDD6FE -> #4C1D95, and dark violet letters on a violet
/// disc measure 1.92:1, which is the actual defect. So the letters take
/// `--tint-ink` (gold-hi in dark, gold-on in light) and the same six discs then
/// measure 5.64:1 to 5.80:1 for the monogram and 5.18:1 to 5.32:1 against the
/// light page - better on both counts than the dark theme they were solved for,
/// because white is further from this band than #DDD6FE is.
///
/// Held in CSS rather than here so no colour literal is left in a component;
/// declared on :root only, with no light override, which is the source stating
/// that the invariance above is deliberate. hsl() rather than hex over there for
/// the same reason it was hsl() here: the relationship between the six swatches
/// stays legible instead of becoming six unrelated constants.
const TINTS = [
  "var(--tint-1)",
  "var(--tint-2)",
  "var(--tint-3)",
  "var(--tint-4)",
  "var(--tint-5)",
  "var(--tint-6)",
];

/// FNV-1a. Any stable hash does; this one is four lines and has no dependency.
/// `>>> 0` on the way out because the xor leaves a signed 32-bit value and a
/// negative index would land off the end of TINTS.
/// The disc's tint, and the monogram, exported so a caller drawing the SAME
/// fallback at a different size does not have to re-derive either.
///
/// `TokenAvatar` cannot serve every case: it writes inline pixel width and
/// height, which is right for a fixed disc in a row and wrong for art that has
/// to fill a responsive card. A caller in that position needs the two decisions
/// this file already makes - which colour, which letters - without inheriting
/// the box. Exporting them is what stops a second, drifting copy of the tint
/// table appearing somewhere else.
export function tintFor(seed: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return TINTS[(h >>> 0) % TINTS.length];
}

/// Array.from, not slice(0, 2). Launchpad tickers carry emoji and astral
/// characters, and a UTF-16 slice cuts a surrogate pair in half, which paints a
/// replacement glyph.
///
/// Uppercased because the casing a deployer chose is arbitrary ("Architects",
/// "peg", "USD//C" all appear in today's index) and a column of discs reading
/// AR, PE, US is even in a way that Ar, pe, US is not.
export function monogram(symbol: string): string {
  const chars = Array.from(symbol.trim());
  return chars.length > 0 ? chars.slice(0, 2).join("").toUpperCase() : "?";
}

/// Narrow a deployer-controlled string to something an <img> may be pointed at.
///
/// Everything here is attacker-chosen: the URI comes out of the token contract,
/// so the token author wrote it. The index already carries one value of
/// "0.0.0.0:8080", which is not a URL at all and throws in the parser below.
///
/// https only. That rejects the raw `ipfs://` URIs that logo() returns on about
/// thirty tokens (the indexer resolves those to a gateway URL before they reach
/// this component) along with data:, blob: and plaintext http.
///
/// Private hosts are rejected as well. next/image refuses to fetch a local IP on
/// our behalf (`dangerouslyAllowLocalIP` defaults false), but the unoptimized
/// path below is fetched by the VIEWER's browser, where that guard does not
/// apply, and pointing a few thousand visitors' browsers at 127.0.0.1 or an
/// RFC1918 address is somebody's idea of a good time.
export function usableSrc(src: string | null | undefined): {href: string; host: string} | null {
  if (!src) return null;
  let url: URL;
  try {
    url = new URL(src.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname;
  if (host === "localhost" || host.startsWith("[")) return null;
  // A bare IPv4 literal, and a hostname with no dot in it, are both local by
  // construction here: every gateway this index has ever seen is a public FQDN.
  if (!host.includes(".") || /^[\d.]+$/.test(host)) return null;
  return {href: url.href, host};
}

/// Whether this component would draw an IMAGE for `src`, as opposed to the
/// monogram disc.
///
/// Exported so a caller that offers to do something with the logo - enlarge it,
/// link to it - can ask the renderer instead of guessing. The guess people
/// reach for is `src != null`, and it is wrong on every value `usableSrc`
/// rejects: http, data:, blob:, bare IPs, dotless hosts, and the index entry
/// whose logo() returns "0.0.0.0:8080", which does not parse as a URL at all.
///
/// It answers about the URL, NOT about the image: a perfectly formed https URL
/// pointing at a host that stopped serving still returns true here and still
/// paints a monogram. Deciding otherwise would mean fetching it.
export function hasRenderableLogo(src: string | null | undefined): boolean {
  return usableSrc(src) !== null;
}

export function logoTint(seed: string): string {
  return tintFor(seed);
}

export function logoMonogram(symbol: string): string {
  return monogram(symbol);
}

