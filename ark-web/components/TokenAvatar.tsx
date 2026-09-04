"use client";

import Image from "next/image";
import {useEffect, useRef, useState} from "react";

/// Hosts that next/image is allowed to fetch and re-encode on our server.
///
/// This set MUST stay a subset of `images.remotePatterns` in next.config.js.
/// Broader here than there is a crash: the default loader validates the
/// hostname and THROWS at render in development (it only degrades to a 400 in
/// production), so a host we mark optimizable but never configured takes the
/// whole page down locally. Broader there than here is harmless, it just means
/// an image goes out unoptimized that could have been optimized.
///
/// Exact strings on both sides, deliberately. remotePatterns supports `**.host`
/// wildcards and the temptation is to widen `mypinata.cloud` to cover the next
/// dedicated gateway, but a wildcard cannot be mirrored by `Set.has` and the two
/// lists would drift apart at exactly the moment they need to agree. Under the
/// fallback below an unlisted host still renders its logo, so the wildcard buys
/// nothing but the divergence.
const OPTIMIZED_HOSTS = new Set([
  "arc-api-production-ef9c.up.railway.app",
  "gateway.pinata.cloud",
  "ipfs.io",
  "coffee-hilarious-scorpion-576.mypinata.cloud",
  "thearch.fun",
]);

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
function tintFor(seed: string): string {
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
function monogram(symbol: string): string {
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
function usableSrc(src: string | null | undefined): {href: string; host: string} | null {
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

type TokenAvatarProps = {
  /// A resolved, directly renderable https URL, or null. Null is the normal
  /// case for about a third of Arc tokens, which expose neither logo() nor
  /// tokenURI() and never will.
  src?: string | null;
  /// Used for the monogram, and for the tint when no address is given.
  symbol: string;
  /// Rendered diameter in px. 28 in the index table.
  size: number;
  /// Optional, and preferred over the symbol as the tint seed. Symbols are not
  /// unique on Arc: three of the top ten tokens call themselves USDC, and
  /// seeding off the symbol paints all three the same disc. The address is the
  /// one thing on a row that cannot be forged.
  address?: string;
};

/// A token's logo, or a monogram when there is no logo to draw.
///
/// Client-only, and only because of onError. The rest of this would render fine
/// on the server; the handler is what forces the boundary, so the component is
/// kept small enough that the cost is a few hundred bytes per page rather than
/// the table around it.
export function TokenAvatar({src, symbol, size, address}: TokenAvatarProps) {
  // The URL that failed, not a boolean. A row keyed by address can be handed a
  // different src on a re-sort or a refreshed index, and a boolean would keep
  // the monogram pinned to a URL that has nothing to do with the failure.
  // Comparing the stored URL to the current one resets that for free.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const ref = useRef<HTMLImageElement | null>(null);

  const candidate = usableSrc(src);
  // The explicit null check is not what makes this correct today: with no
  // candidate the right-hand side is `undefined`, and `null === undefined` is
  // already false. It is kept because the obvious tidy-up is
  // `failedSrc === (candidate?.href ?? null)`, and THAT marks every token which
  // never had an image as "failed". It renders identically to the correct
  // output, which is precisely why that bug would survive review.
  const failed = failedSrc !== null && failedSrc === candidate?.href;
  const image = failed ? null : candidate;

  // These URLs point at hosts a deployer chose and some are already dead, so
  // the error path is a normal outcome rather than an edge case. onError alone
  // does not cover it: the markup is server-rendered, so the browser can start
  // (and finish failing) the request before React attaches the handler, which
  // would leave a broken-image glyph sitting in the row forever. A decoded
  // image with zero natural width is exactly that state.
  const href = image?.href ?? null;
  useEffect(() => {
    const img = ref.current;
    if (href && img && img.complete && img.naturalWidth === 0) setFailedSrc(href);
  }, [href]);

  const tint = tintFor(address ?? symbol);

  return (
    // Decoration. Every call site prints the symbol in text beside it, so the
    // disc has nothing to add to a screen reader beyond a duplicate.
    //
    // The tint sits on the WRAPPER, not on the monogram, so it is also what
    // shows through a transparent PNG and what fills the disc during the load.
    // The box is a fixed square either way, so nothing on the row moves when an
    // image arrives, fails, or never existed.
    <span
      aria-hidden="true"
      style={{width: size, height: size, background: tint}}
      className="grid shrink-0 select-none place-items-center overflow-hidden rounded-full border border-line"
    >
      {image ? (
        <Image
          ref={ref}
          src={image.href}
          alt=""
          width={size}
          height={size}
          // Off-list hosts are fetched by the browser instead of by us. See the
          // note on OPTIMIZED_HOSTS, and the longer one in next.config.js.
          unoptimized={!OPTIMIZED_HOSTS.has(image.host)}
          // Nothing on a deployer's host needs to know which page of ours the
          // viewer is reading. Inert on the optimized path, where the browser
          // is only talking to us.
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(image.href)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span
          // 0.46 of the diameter. The design system pairs a 32px disc with
          // `display-sm` letters (rule 4.3, and 2.1 puts display-sm at 20px),
          // which is 0.625, and that was sized for a card avatar standing on
          // its own. Held at 0.625 a pair of wide capitals (MW) runs to the rim
          // of the 28px table disc, so the ratio is pulled in rather than the
          // disc pushed out.
          style={{fontSize: Math.round(size * 0.46)}}
          // `--tint-ink`, not text-gold-hi. 4.3 says gold-hi and in dark that is
          // exactly what this resolves to; light is where the rule as written
          // breaks, because gold-hi goes dark there while the disc under it does
          // not. See the TINTS note above for the numbers.
          className="font-display leading-none text-[var(--tint-ink)]"
        >
          {monogram(symbol)}
        </span>
      )}
    </span>
  );
}
