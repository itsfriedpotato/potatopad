"use client";
import { Globe, Send, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { getAddress, isAddress, type Address } from "viem";
import { useReadContracts } from "wagmi";
import { potatoPadAbi, potatoTokenAbi } from "@/lib/abi";
import { imageProxyCandidates, normalizeSocialUrl, shortAddress, timeAgo } from "@/lib/format";
import { SOCIAL_OVERRIDES, ZERO_ADDRESS } from "@/lib/config";
import { useTokenDescription } from "@/lib/tokenMeta/useTokenDescription";
import { useLaunchActivity } from "@/lib/events";
import { useProfile } from "@/lib/profile/useProfile";
import { AddressChip } from "@/components/AddressChip";
import { TokenAvatar } from "@/components/TokenAvatar";

export function TokenHeaderCard({
  token,
  name,
  symbol,
  creator,
  chainId,
  ancient = false,
  imageURI,
  pad,
}: {
  token: Address;
  name: string;
  symbol: string;
  creator: Address;
  chainId: number;
  /** Pre-existing Robinhood token (not a PotatoPad launch): Ancient badge, no creator. */
  ancient?: boolean;
  /** Explicit logo (ancient tokens have no launch event to read imageURI from). */
  imageURI?: string;
  /** The pad that launched this token. When present, drives the on-chain
   *  holder-rewards read (rewardTerms) for the "Rewards holders" pill. */
  pad?: Address;
}) {
  const { creationByToken } = useLaunchActivity();
  const meta = creationByToken.get(token.toLowerCase());
  const description = useTokenDescription(ancient ? undefined : token);

  // Creator identity: resolve the planter's profile (avatar + claimed username).
  // Disabled for ancients / the zero-address placeholder — those show no planter.
  const hasCreator = !ancient && creator !== ZERO_ADDRESS && isAddress(creator);
  const { data: creatorProfile } = useProfile(hasCreator ? creator : undefined);
  // isCustom === true means a REGISTERED user; otherwise the store synthesizes a
  // derived name, so fall back to the short address for everyone else.
  const creatorName =
    creatorProfile?.isCustom && creatorProfile.username
      ? creatorProfile.username
      : shortAddress(creator);
  // Launch timestamp from the feed's creation map (unix seconds); omit when absent.
  const createdAt = meta?.timestamp;

  // Holder-rewards pill: same on-chain read HolderRewardsCard uses —
  // rewardTerms(token).enabled off the launching pad. Graceful: no pad, an
  // ancient token, or a failed read simply yields no pill.
  const DEAD = "0x000000000000000000000000000000000000dEaD" as Address;
  const { data: headerReads } = useReadContracts({
    contracts: [
      { address: pad ?? ZERO_ADDRESS, abi: potatoPadAbi, functionName: "rewardTerms", args: [token], chainId },
      { address: token, abi: potatoTokenAbi, functionName: "balanceOf", args: [DEAD], chainId },
    ],
    query: { enabled: !ancient && !!pad && pad !== ZERO_ADDRESS },
  });
  const rewardTermsResult = headerReads?.[0]?.result as readonly [boolean, number] | undefined;
  const rewardsEnabled = rewardTermsResult?.[0] === true;
  // Cashback = a holder-rewards launch with 0% creator (all fees to holders) —
  // what "Give the Poor" launches now. Shows the "Give to the Poor" pill.
  const isCashback = rewardsEnabled && Number(rewardTermsResult?.[1] ?? 0) === 0;
  // Supply permanently burned to the dead address (the deflationary fee model on
  // burn pads sends the launched-token side of fees there). Total supply is 1e9
  // tokens * 1e18 = 1e27 wei; bps math keeps it exact for the 2-decimal display.
  const burntBalance = (headerReads?.[1]?.result as bigint | undefined) ?? 0n;
  const burntPct = burntBalance > 0n ? Number((burntBalance * 10_000n) / 10n ** 27n) / 100 : 0;

  // Click-to-enlarge: walk the same proxy-first candidate list the avatar uses,
  // so the enlarged view is cached too and a dead gateway falls through instead
  // of a broken lightbox.
  const effectiveImage = imageURI ?? meta?.imageURI;
  const zoomCandidates = useMemo(() => imageProxyCandidates(effectiveImage), [effectiveImage]);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomIdx, setZoomIdx] = useState(0);
  useEffect(() => {
    if (!zoomOpen) return;
    setZoomIdx(0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomOpen]);

  // Metadata is creator-typed and immutable on-chain, so links arrive as bare
  // domains, handles, and protocol typos. normalizeSocialUrl repairs what's
  // unambiguous and guarantees only http(s) hrefs render (never javascript:).
  // SOCIAL_OVERRIDES lets links created after launch surface anyway.
  const override = SOCIAL_OVERRIDES[token.toLowerCase()];
  const socials = (
    [
      {
        href: normalizeSocialUrl(override?.website ?? meta?.website, "website"),
        label: "Website",
        icon: <Globe className="h-3.5 w-3.5" />,
      },
      {
        href: normalizeSocialUrl(override?.twitter ?? meta?.twitter, "twitter"),
        label: "X",
        icon: <span className="text-[13px] font-bold leading-none">&#120143;</span>,
      },
      {
        href: normalizeSocialUrl(override?.telegram ?? meta?.telegram, "telegram"),
        label: "Telegram",
        icon: <Send className="h-3.5 w-3.5" />,
      },
    ] as { href: string | undefined; label: string; icon: ReactNode }[]
  ).filter((s): s is { href: string; label: string; icon: ReactNode } => !!s.href);

  return (
    <>
      <div className="card p-5">
        <div className="flex flex-wrap items-start gap-4">
          {zoomCandidates.length > 0 ? (
            <button
              type="button"
              onClick={() => setZoomOpen(true)}
              className="group relative shrink-0 cursor-zoom-in rounded-xl shadow-[0_0_15px_rgba(234,179,8,0.1)]"
              aria-label="Enlarge image"
              title="Click to enlarge"
            >
              <TokenAvatar address={token} symbol={symbol} imageURI={effectiveImage} size="lg" />
              <span className="pointer-events-none absolute inset-0 rounded-xl ring-2 ring-transparent transition group-hover:ring-[#EAB308]/50" />
            </button>
          ) : (
            <TokenAvatar
              address={token}
              symbol={symbol}
              imageURI={effectiveImage}
              size="lg"
              className="shadow-[0_0_15px_rgba(234,179,8,0.1)]"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <h1 className="text-xl font-bold text-[#E8E1DF]">{name}</h1>
              <span className="font-mono text-lg text-[#EAB308]">${symbol}</span>
              {ancient && (
                <span
                  className="rounded-full border border-[#EAB308]/40 bg-[#EAB308]/10 px-2 py-0.5 text-xs font-semibold text-[#F7BE1D]"
                  title="Pre-existing Robinhood token, not a PotatoPad launch"
                >
                  Ancient
                </span>
              )}
              {(meta?.poor || isCashback) && (
                <span
                  className="rounded-full border border-[#CCFF00]/40 bg-[#CCFF00]/10 px-2 py-0.5 text-xs font-semibold text-[#CCFF00]"
                  title="Give to the Poor: flat cashback — all trade fees go to holders, the creator takes nothing, everyone shares equally."
                >
                  Give to the Poor Mode
                </span>
              )}
              {rewardsEnabled && !isCashback && meta && !meta.poor && (
                <span
                  className="rounded-full border border-[#EAB308]/40 bg-[#EAB308]/10 px-2 py-0.5 text-xs font-semibold text-[#F7BE1D]"
                  title="Holder rewards: the creator's fee share is paid to holders pro-rata."
                >
                  Rewards holders
                </span>
              )}
              {burntPct >= 0.01 && (
                <span
                  className="rounded-full border border-orange-500/40 bg-orange-500/10 px-2 py-0.5 text-xs font-semibold text-orange-400"
                  title="Supply permanently burned to the dead address (deflationary fee model)."
                >
                  {burntPct.toLocaleString("en-US", { maximumFractionDigits: 2 })}% burnt
                </span>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#78716C]">
              <span className="flex items-center gap-1.5">
                Contract <AddressChip address={token} chainId={chainId} />
              </span>
              {hasCreator && (
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[#78716C]">Planted by</span>
                  <Link
                    href={`/creator/${getAddress(creator)}`}
                    className="group inline-flex items-center gap-1.5"
                    title={`${creatorName} — coins this wallet has planted on PotatoPad`}
                  >
                    <CreatorAvatar address={creator} avatarUrl={creatorProfile?.avatarUrl} />
                    <span className="max-w-[180px] truncate font-medium text-[#D3C5AC] transition-colors group-hover:text-[#F7BE1D]">
                      {creatorName}
                    </span>
                  </Link>
                  {createdAt ? (
                    <span className="text-[#78716C]" title={new Date(createdAt * 1000).toLocaleString()}>
                      · {timeAgo(createdAt)}
                    </span>
                  ) : null}
                </span>
              )}
            </div>
            {socials.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {socials.map((s) => (
                  <a
                    key={s.label}
                    href={s.href}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#221F1E] px-2.5 py-1 text-xs text-[#D3C5AC] transition-colors hover:border-[#EAB308] hover:text-[#F7BE1D]"
                  >
                    {s.icon}
                    {s.label}
                  </a>
                ))}
              </div>
            )}
            {description && (
              <p className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed text-[#D3C5AC]">
                {description}
              </p>
            )}
          </div>
        </div>
      </div>

      {zoomOpen && zoomIdx < zoomCandidates.length && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
          onClick={() => setZoomOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomCandidates[zoomIdx]}
            alt={name}
            className="max-h-[85vh] max-w-[85vw] rounded-2xl border border-white/[0.08] object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            onError={() => setZoomIdx((i) => i + 1)}
          />
          <button
            type="button"
            onClick={() => setZoomOpen(false)}
            className="absolute right-4 top-4 rounded-full border border-white/[0.08] bg-[#1C1917]/80 p-2 text-[#D3C5AC] transition-colors hover:text-[#E8E1DF]"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}
    </>
  );
}

/**
 * The planter's avatar. Base layer is a deterministic warm-gold gradient (the
 * identicon fallback); when the wallet is a registered user with a claimed
 * picture, the avatar fades in over it, proxied through /api/img via
 * imageProxyCandidates so a raw ipfs:// URI never hits an <img> directly.
 */
function CreatorAvatar({ address, avatarUrl }: { address: string; avatarUrl?: string | null }) {
  const h = useMemo(() => {
    let acc = 0;
    const s = address.toLowerCase();
    for (let i = 0; i < s.length; i++) acc = (acc * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(acc);
  }, [address]);
  const hue1 = 24 + (h % 26);
  const hue2 = 24 + ((h >> 8) % 26);
  const angle = h % 360;

  const candidates = useMemo(() => imageProxyCandidates(avatarUrl), [avatarUrl]);
  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const src = idx < candidates.length ? candidates[idx] : undefined;

  return (
    <span
      className="relative inline-block h-5 w-5 shrink-0 overflow-hidden rounded-full border border-white/[0.08]"
      style={{
        background: `linear-gradient(${angle}deg, hsl(${hue1} 60% 40%), hsl(${hue2} 65% 22%))`,
      }}
      aria-hidden
    >
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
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
      )}
    </span>
  );
}
