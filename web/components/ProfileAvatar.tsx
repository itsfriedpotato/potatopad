"use client";

import { useMemo, useState } from "react";
import { imageProxyCandidates } from "@/lib/format";
import { ArgusLogo } from "@/components/ArgusLogo";

const SIZES = {
  // Tiny footer/inline avatar (e.g. the creator chip on a Discover card).
  xs: { box: "h-5 w-5", icon: "h-2.5 w-2.5" },
  sm: { box: "h-8 w-8", icon: "h-4 w-4" },
  md: { box: "h-12 w-12", icon: "h-6 w-6" },
  lg: { box: "h-20 w-20", icon: "h-10 w-10" },
} as const;

/** Stable per-address tint, so a wallet that never claimed a picture still
 *  looks like a specific someone instead of a blank circle. */
function hashAddress(address: string): number {
  let h = 0;
  const s = (address || "").toLowerCase();
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/**
 * Profile picture. Falls back to a deterministic tint behind the site mark; a
 * claimed avatar is an IPFS URI rendered through the same-origin /api/img cache,
 * and only fades in once loaded so a slow gateway never shows an empty circle.
 */
export function ProfileAvatar({
  address,
  avatarUrl,
  size = "md",
  className = "",
}: {
  address: string;
  avatarUrl?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const candidates = useMemo(() => imageProxyCandidates(avatarUrl), [avatarUrl]);
  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const src = idx < candidates.length ? candidates[idx] : undefined;

  const h = hashAddress(address);
  // Arc's band, blue through violet, kept pale so the ink mark on top stays
  // readable. The old tile was a dark warm gradient built for a black page; a
  // flat tint is also what the design asks for, since depth is a rule and a
  // tint and never a gradient.
  const hue = 210 + (h % 70);
  const sat = 26 + ((h >> 8) % 18);
  const light = 87 + ((h >> 16) % 8);
  const { box, icon } = SIZES[size];

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-neutral-700 ${box} ${className}`}
      style={{ background: `hsl(${hue} ${sat}% ${light}%)` }}
    >
      <ArgusLogo className={`${icon} text-neutral-100`} />
      {src && (
        <>
          {/* Opaque backing so a transparent avatar PNG does not show the tint
              and the mark through itself. */}
          {loaded && <div className="absolute inset-0 bg-[color:var(--page)]" />}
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
              setLoaded(false);
              setIdx((i) => i + 1);
            }}
          />
        </>
      )}
    </div>
  );
}
