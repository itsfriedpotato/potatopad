"use client";

import Image from "next/image";
import {useEffect, useRef, useState} from "react";

import {monogram, tintFor, usableSrc} from "@/lib/logo";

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

/// The tint, the monogram and the URL check now live in lib/logo.ts. They are
/// pure and this file is "use client", which made every one of them unusable
/// from a server component - see the note at the top of that module.

/// 🔴 `fill` DROPS THE DISC, NOT THE FALLBACK. The featured strip needs the
/// art to reach its card's edges, which a fixed-size circle cannot do - but the
/// monogram, the tint and the broken-image handling all still have to work, and
/// re-implementing them beside this component is how those three quietly drift
/// apart. So the shape is a parameter and everything else is shared: `size`
/// still drives the monogram's font size, it just stops driving the box.
type TokenAvatarProps = {
  /// A resolved, directly renderable https URL, or null. Null is the normal
  /// case for about a third of Arc tokens, which expose neither logo() nor
  /// tokenURI() and never will.
  src?: string | null;
  /// Used for the monogram, and for the tint when no address is given.
  symbol: string;
  /// Rendered diameter in px. 28 in the index table.
  size: number;
  /// Load this one EAGERLY, for an avatar that is above the fold.
  ///
  /// 🔴 next/image LAZY LOADS BY DEFAULT, which is right for a board of two
  /// hundred rows and wrong for the four discs in the market-cap strip: they are
  /// on screen at first paint, so lazy loading guarantees they arrive after it.
  /// The monogram is drawn in the meantime, so the reader watches four letters
  /// turn into four logos, which reads as the page being slow.
  ///
  /// Use it only where the image is genuinely above the fold and few. Marking a
  /// long list priority preloads all of it and makes everything slower, which is
  /// the trap this flag exists inside of.
  priority?: boolean;
  /// Optional, and preferred over the symbol as the tint seed. Symbols are not
  /// unique on Arc: three of the top ten tokens call themselves USDC, and
  /// seeding off the symbol paints all three the same disc. The address is the
  /// one thing on a row that cannot be forged.
  address?: string;
  /// Fill the parent instead of drawing a `size`-square disc. The parent must
  /// establish the box; this takes all of it, square corners and no border,
  /// because at full bleed the card's own edge is the frame.
  fill?: boolean;
};

/// A token's logo, or a monogram when there is no logo to draw.
///
/// Client-only, and only because of onError. The rest of this would render fine
/// on the server; the handler is what forces the boundary, so the component is
/// kept small enough that the cost is a few hundred bytes per page rather than
/// the table around it.
export function TokenAvatar({src, symbol, size, address, fill = false, priority = false}: TokenAvatarProps) {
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
      style={fill ? {background: tint} : {width: size, height: size, background: tint}}
      className={
        fill
          ? "grid h-full w-full select-none place-items-center overflow-hidden"
          : "grid shrink-0 select-none place-items-center overflow-hidden rounded-full border border-line"
      }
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
          // Above the fold, so it is fetched with the document rather than after
          // it. Default false: everything else on a two-hundred row board stays
          // lazy, which is what keeps the board cheap.
          priority={priority}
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
