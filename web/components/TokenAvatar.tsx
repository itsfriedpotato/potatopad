"use client";

import { useMemo, useState } from "react";
import { imageProxyCandidates } from "@/lib/format";
import { ArgusLogo } from "@/components/ArgusLogo";

/**
 * Token avatar. If the launch supplied an `imageURI`, it's layered over a
 * generated tile, so a broken or blank image transparently falls back to the
 * generated look (the <img> hides itself on error, revealing the tile).
 *
 * IPFS URIs walk a small gateway list ({@link imageUriCandidates}) so a single
 * dead public gateway (e.g. ipfs.io) does not blank every Discover thumbnail.
 */
function hashAddress(address: string): number {
  let h = 0;
  const s = address.toLowerCase();
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

const SIZES = {
  sm: { box: "h-9 w-9", icon: "h-5 w-5" },
  md: { box: "h-12 w-12", icon: "h-7 w-7" },
  lg: { box: "h-14 w-14", icon: "h-8 w-8" },
} as const;

/**
 * Isolated image layer so gateway-retry state remounts cleanly when
 * `address` / `imageURI` change (keyed from the parent). Avoids a one-frame
 * flash where the previous retry index is applied to a new candidate list.
 */
function TokenAvatarImage({ imageURI }: { imageURI?: string }) {
  const candidates = useMemo(() => imageProxyCandidates(imageURI), [imageURI]);
  const [srcIndex, setSrcIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const src = srcIndex < candidates.length ? candidates[srcIndex] : undefined;

  if (!src) return null;

  return (
    <>
      {/* Solid backdrop so a transparent PNG has something to sit on, but only
          ONCE the image has loaded. Until then the generated tile shows through,
          so a slow gateway reads as "loading" rather than as a blank square.
          Panel rather than page white: a logo on a white ground still gets a
          faint edge against the card instead of bleeding into it. */}
      {loaded && <div className="absolute inset-0 bg-[#F4F6F8]" />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={src}
        src={src}
        alt=""
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
          loaded ? "opacity-100" : "opacity-0"
        }`}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        onError={() => {
          // This candidate failed: hide it and try the next gateway. When the
          // list is exhausted `src` becomes undefined and only the tile shows.
          setLoaded(false);
          setSrcIndex((i) => i + 1);
        }}
      />
    </>
  );
}

export function TokenAvatar({
  address,
  imageURI,
  size = "md",
  fill = false,
  className = "",
}: {
  address: string;
  /** kept for call-site compatibility */
  symbol?: string;
  /** launch image URL / ipfs hash; falls back to the generated tile if absent/broken */
  imageURI?: string;
  size?: keyof typeof SIZES;
  /** Full-bleed square (fills parent width), no border/rounding — for grid cards. */
  fill?: boolean;
  className?: string;
}) {
  const h = hashAddress(address);
  // Was a warm earth band at 15-43% lightness: a dark brown square, correct on
  // the old dark page and wrong twice over on this one. It read as a hole in a
  // white card, and the ArgusLogo painted over it is `text-neutral-100`, which
  // the ramp inversion turned from near-white into ink navy. Ink on dark brown
  // is invisible, so every token without an image lost its mark entirely.
  //
  // Rebanded to Arc's blue-to-violet arc (validator-blue 214 through
  // quantum-plum 267) and lifted to 78-92% lightness, so the tile is a pale
  // tint the ink logo reads on and the identicon stays deterministic per
  // address, which is the only thing it has to be.
  const hue1 = 214 + (h % 54); // 214-267
  const hue2 = 214 + ((h >> 8) % 54);
  const light1 = 86 + ((h >> 16) % 7); // 86-92
  const light2 = 78 + ((h >> 20) % 7); // 78-84
  const angle = h % 360;
  const { box, icon } = SIZES[size];

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden ${
        fill ? "aspect-square w-full" : `shrink-0 rounded-xl border border-[#D5E0E7] ${box}`
      } ${className}`}
      style={{
        background: `linear-gradient(${angle}deg, hsl(${hue1} 55% ${light1}%), hsl(${hue2} 60% ${light2}%))`,
      }}
      aria-hidden
    >
      <ArgusLogo className={`${fill ? "h-12 w-12" : icon} text-neutral-100`} />
      <TokenAvatarImage
        key={`${address.toLowerCase()}|${imageURI ?? ""}`}
        imageURI={imageURI}
      />
      {/* Fill-mode only: an edge so an image with a white background does not
          bleed flush into the card. Was an inset black vignette, which is the
          glow-and-shadow depth this palette does not use and which on a light
          card read as dirt around the artwork. Depth here is a 1px rule, so
          that is what it is now. Painted last so it sits over the image; scoped
          to grid cards so the small sm/md/lg avatar boxes are untouched. */}
      {fill && (
        <div className="pointer-events-none absolute inset-0 rounded-t-xl ring-1 ring-inset ring-[#D5E0E7]" />
      )}
    </div>
  );
}
