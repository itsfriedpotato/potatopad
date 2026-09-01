"use client";

import { CandlestickChart, ExternalLink } from "lucide-react";
import type { Address } from "viem";
import { usePad } from "@/lib/hooks";
import {
  GECKOTERMINAL_NETWORKS,
  ZERO_ADDRESS,
  geckoTerminalPoolUrl,
  uniswapSwapUrl,
} from "@/lib/config";
import { useGeckoIndexed } from "@/lib/useGeckoIndexed";
import { SITE_NAME, SITE_VENUE_LABEL } from "@/lib/siteBrand";

/**
 * Price chart for a token on this pad. Every token, curve or direct, trades on a
 * real pool from block one, so we always embed the GeckoTerminal pool chart
 * (falling back to a "trades on the venue" placeholder on networks GT doesn't
 * index yet). The bonding-curve progress for curve tokens lives in its own
 * BondingCurveCard now, so this component is just the chart.
 *
 * This is an IFRAME, not a drawn chart. The lightweight-charts candle series with
 * its own colour options lives in components/terminal/, which this file does not
 * touch and does not share code with.
 */
export function TokenChart({
  token,
  pool,
  isCurve = false,
  bonded = false,
  progressBps = 0n,
  chainId: viewChainId,
}: {
  token: Address;
  pool: Address;
  /** True when this token launched on the bonding-curve pad. */
  isCurve?: boolean;
  /** True once the curve bonded (LP permanently locked). */
  bonded?: boolean;
  /** Curve progress toward bond, 0–10000 bps (100% once bonded). */
  progressBps?: bigint;
  /**
   * The token's own chain. Defaults to the wallet's. Decides the GeckoTerminal
   * network for the embedded chart and whether the Uniswap link exists at all
   * (Arc has no Uniswap interface entry, so it must stay hidden there).
   */
  chainId?: number;
}) {
  const { chainId: walletChainId } = usePad();
  const chainId = viewChainId ?? walletChainId;
  const hasPool = pool !== ZERO_ADDRESS;
  // Only embed once GeckoTerminal has actually indexed the pool; a brand-new
  // pool would otherwise render GT's own 404 inside the iframe. Flips to the
  // chart automatically once GT catches up (the hook polls while missing).
  const geckoStatus = useGeckoIndexed(
    GECKOTERMINAL_NETWORKS[chainId],
    hasPool ? pool : undefined,
  );
  const embedUrl =
    hasPool && geckoStatus === "indexed" ? geckoTerminalPoolUrl(chainId, pool) : undefined;
  const indexing = hasPool && geckoStatus === "missing";
  // undefined on chains with no Uniswap interface entry (Arc), so the link hides.
  const swapUrl = uniswapSwapUrl(token, chainId);

  return (
    <section className="card p-4 sm:p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-semibold text-[#1B3158]">
          <CandlestickChart className="h-4 w-4 text-[#4F3A6B]" />
          Price Chart
        </h2>
        {embedUrl && (
          <span className="text-[11px] uppercase tracking-wider text-[#41464C]">
            data by GeckoTerminal
          </span>
        )}
      </div>

      {embedUrl ? (
        <div className="overflow-hidden rounded-lg border border-[#D5E0E7]">
          <iframe
            title="GeckoTerminal pool chart"
            src={embedUrl}
            className="h-[360px] w-full max-w-full sm:h-[420px]"
            // No filter. This used to carry sepia(0.7) hue-rotate(-19deg) to drag
            // GeckoTerminal's palette toward the old amber-on-dark theme, which on
            // a white page only tints the embed brown.
            //
            // The theme is asked for at the right layer instead: the iframe is
            // cross-origin, so CSS cannot reach inside it, and the chart is light
            // because `geckoTerminalPoolUrl` in lib/config.ts requests
            // `light_chart=1&bg_color=ffffff`. If this ever goes dark again, fix
            // it there, not with a filter here.
            frameBorder="0"
            allow="clipboard-write"
            allowFullScreen
          />
        </div>
      ) : (
        <div className="flex h-56 flex-col items-center justify-center gap-3 rounded-lg border border-[#D5E0E7] bg-[#F4F6F8] text-center">
          {/* Was plum at 60%, which lands at 2.81:1 and misses even the 3:1
              non-text floor. Full strength, since it is the only mark here. */}
          <CandlestickChart className="h-8 w-8 text-[#664C88]" aria-hidden />
          <p className="max-w-xs text-sm text-[#41464C]">
            {indexing
              ? "Fresh launch. GeckoTerminal is still indexing this pool. The chart appears here automatically within a few minutes. It's already live and tradable."
              : `This token trades live on ${SITE_VENUE_LABEL}. A price chart isn't indexed on this network yet.`}
          </p>
          {/* Hidden on chains with no Uniswap interface entry (Arc trades only
              through the in-app widget), rather than rendering a dead link. */}
          {swapUrl && (
            <a
              href={swapUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-secondary px-3 py-1.5 text-xs"
            >
              Trade on {SITE_VENUE_LABEL}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      )}
    </section>
  );
}
