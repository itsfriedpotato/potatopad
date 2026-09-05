"use client";

import { ArrowLeftRight, BarChart3, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { getAddress, isAddress } from "viem";
import { useReadContracts } from "wagmi";
import { potatoTokenAbi } from "@/lib/abi";
import { SUPPORTED_CHAINS, ZERO_ADDRESS, dexscreenerUrl, isChainDeployed } from "@/lib/config";
import { useAncientTokens } from "@/lib/ancient";
import { usePad, useTokenPad } from "@/lib/hooks";
import { useCurveStats, usePoolStats } from "@/lib/pool";
import { useQuoteUsdPrice } from "@/lib/price";
import { formatUsd } from "@/lib/format";
import { TokenActivityPanel } from "@/components/TokenActivityPanel";
import { BondingCurveCard } from "@/components/BondingCurveCard";
import { HarvestCard } from "@/components/HarvestCard";
import { BondCard } from "@/components/BondCard";
import { HolderRewardsCard } from "@/components/HolderRewardsCard";
import { LiquidityCard } from "@/components/LiquidityCard";
import { NotDeployed } from "@/components/NotDeployed";
import { TokenChart } from "@/components/TokenChart";
import { LineSkeleton } from "@/components/Skeletons";
import { StatsCard } from "@/components/StatsCard";
import { TokenHeaderCard } from "@/components/TokenHeaderCard";
import { TradeWidget } from "@/components/TradeWidget";
import { SITE_NAME } from "@/lib/siteBrand";

export default function TokenPageClient() {
  const params = useParams<{ address: string }>();
  const raw = params?.address ?? "";
  const valid = isAddress(raw);
  const token = valid ? getAddress(raw) : undefined;

  const { chainId: walletChainId } = usePad();
  // Which chain this token lives on. `?chain=` comes from the Discover card;
  // omitted means the default chain, so every pre-existing /token/<addr> link
  // keeps resolving exactly as before. All READS below use this; writes still
  // go through the wallet's chain and prompt a switch when they differ.
  const searchParams = useSearchParams();
  const chainParam = Number(searchParams.get("chain"));
  const chainId =
    Number.isFinite(chainParam) && SUPPORTED_CHAINS.some((c) => c.id === chainParam)
      ? chainParam
      : walletChainId;
  const isDeployed = isChainDeployed(chainId);

  // Resolve which pad (curve, direct, or legacy) launched this token, and its info.
  const resolved = useTokenPad(token, chainId);
  // Live curve state (price / progress) — read from the pad that launched this
  // token (resolved.pad), so coins from a prior curve pad still report correctly.
  const curve = useCurveStats(token, resolved.pad, chainId);
  // If no pad claims it, it may be a pre-existing "ancient" Robinhood token.
  const { byAddress: ancientByAddress, isLoading: ancientLoading } = useAncientTokens();
  const ancient = token ? ancientByAddress.get(token.toLowerCase()) : undefined;

  const isCurve = resolved.kind === "curve";
  const onCurve = isCurve && !resolved.bonded; // pre-bond curve phase (still trades on Uniswap)
  const isAncient = !resolved.resolved && !!ancient;
  const creator = resolved.creator;
  const lpTokenId = resolved.lpTokenId;
  // Effective Uniswap pool: curve and direct tokens both have a live pool from
  // creation; ancient tokens use their pre-existing trade pool.
  const pool = isAncient && ancient ? ancient.tradePool : resolved.pool;

  // Queries are disabled unless the address is valid; ZERO_ADDRESS is a typed placeholder.
  const queryToken = token ?? ZERO_ADDRESS;
  const { data, isLoading, isError } = useReadContracts({
    allowFailure: false,
    contracts: [
      { address: queryToken, abi: potatoTokenAbi, functionName: "name", chainId },
      { address: queryToken, abi: potatoTokenAbi, functionName: "symbol", chainId },
    ],
    query: { enabled: isDeployed && !!token },
  });

  const name = data?.[0] as string | undefined;
  const symbol = data?.[1] as string | undefined;

  // Price / market cap / liquidity from the pool. Curve tokens have a live pool
  // from block one, so this is continuous across migration; {curve} only supplies
  // the migration flag + progress for the curve UI.
  //
  // The venue comes from the pad that launched the token, not from the chain:
  // Robinhood runs Uniswap V3 and up. side by side, and their `slot0` shapes
  // differ. An "ancient" token was found on Uniswap by definition (it predates
  // both pads), so it keeps the default.
  const poolStats = usePoolStats(
    token,
    pool !== ZERO_ADDRESS ? pool : undefined,
    chainId,
    isAncient ? "univ3" : resolved.dex,
  );
  const priceWeth = poolStats.priceWeth;
  const marketCapEth = poolStats.marketCapEth;
  const liquidityProxy = poolStats.wethInPool;

  // USD market cap, exactly as StatsCard computes it: the chain's quote-asset
  // USD price times the pool-derived FDV. For pre-existing ("ancient") tokens
  // the pool FDV may be unavailable, so fall back to their indexed FDV.
  const { usd: quoteUsd } = useQuoteUsdPrice(chainId);
  const marketCapUsd = quoteUsd !== null ? marketCapEth * quoteUsd : null;
  const mcapUsd =
    marketCapUsd && marketCapUsd > 0
      ? marketCapUsd
      : ancient?.fdvUsd && ancient.fdvUsd > 0
        ? ancient.fdvUsd
        : 0;

  // Live browser-tab title: "{SYMBOL} {marketCap} | {SITE_NAME}" (e.g. "CHIP
  // $76.4K | ARGUS"), falling back to "{SYMBOL} | {SITE_NAME}" when the cap is
  // unknown. This is a client-side override of the server generateMetadata title.
  useEffect(() => {
    if (!symbol) return;
    document.title =
      mcapUsd > 0 ? `${symbol} ${formatUsd(mcapUsd)} | ${SITE_NAME}` : `${symbol} | ${SITE_NAME}`;
  }, [symbol, mcapUsd]);

  if (!isDeployed) return <NotDeployed chainId={chainId} />;

  if (!token) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <h2 className="text-lg font-bold text-[#1B3158]">Invalid token address</h2>
        <p className="mt-2 text-sm text-[#41464C]">
          The URL doesn&apos;t contain a valid address.
        </p>
        <Link href="/" className="btn-secondary mt-5">
          Back to Discover
        </Link>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <h2 className="text-lg font-bold text-[#1B3158]">Token not found</h2>
        <p className="mt-2 text-sm text-[#41464C]">
          This address isn&apos;t a {SITE_NAME} launch or a known Robinhood token.
        </p>
        <Link href="/" className="btn-secondary mt-5">
          Back to Discover
        </Link>
      </div>
    );
  }

  // Wait for pad resolution; if it's not a pad token, also wait for the ancient list.
  const stillResolving =
    resolved.isLoading || curve.isLoading || (!resolved.resolved && ancientLoading);
  if (isLoading || stillResolving || !data || name === undefined || symbol === undefined) {
    return (
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="card p-6">
            <LineSkeleton className="h-7 w-56" />
            <LineSkeleton className="mt-3 h-4 w-72" />
          </div>
          <div className="card h-72 p-6">
            <LineSkeleton className="h-5 w-24" />
          </div>
          <div className="card h-64 p-6">
            <LineSkeleton className="h-5 w-24" />
          </div>
        </div>
        <div className="space-y-6">
          <div className="card h-80 p-6">
            <LineSkeleton className="h-5 w-24" />
          </div>
          <div className="card h-48 p-6">
            <LineSkeleton className="h-5 w-24" />
          </div>
        </div>
      </div>
    );
  }

  // ── Ancient (pre-existing Robinhood) token: chart + trade + USD stats, no fees ──
  if (isAncient && ancient) {
    // Per-chain slug rather than a hardcoded "robinhood". Ancient tokens are
    // Robinhood-only today, but the hardcode would have silently produced a
    // broken Dexscreener link the moment this branch saw another chain.
    const dexUrl = dexscreenerUrl(ancient.address, chainId);
    return (
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <TokenHeaderCard
            token={token}
            name={name}
            symbol={symbol}
            creator={ZERO_ADDRESS}
            chainId={chainId}
            ancient
            imageURI={ancient.imageUrl}
          />
          <TokenChart token={token} pool={pool} chainId={chainId} />
          {pool !== ZERO_ADDRESS && (
            <TokenActivityPanel
              token={token}
              pool={pool}
              chainId={chainId}
              symbol={symbol}
              creator={ZERO_ADDRESS}
            />
          )}
        </div>

        <div className="space-y-6">
          {ancient.hasWethPool && pool !== ZERO_ADDRESS ? (
            <TradeWidget token={token} symbol={symbol} pool={pool} feeTier={ancient.feeTier} chainId={chainId} />
          ) : (
            <div className="card p-5">
              <h3 className="flex items-center gap-2 font-bold text-[#1B3158]">
                <ArrowLeftRight className="h-4 w-4 text-[#664C88]" />
                Trade
              </h3>
              <p className="mt-2 text-xs text-[#41464C]">
                This token has no WETH pool for in-app trading. Trade it on DexScreener.
              </p>
              <a
                href={dexUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-primary mt-4 w-full"
              >
                Trade on DexScreener
                <ExternalLink className="h-4 w-4" />
              </a>
            </div>
          )}

          <div className="card p-5">
            <h3 className="flex items-center gap-2 font-bold text-[#1B3158]">
              <BarChart3 className="h-4 w-4 text-[#664C88]" />
              Stats
            </h3>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-[#41464C]">Market Cap</dt>
                <dd className="tabular-nums text-[#1B3158]">
                  {ancient.fdvUsd > 0 ? formatUsd(ancient.fdvUsd) : "-"}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[#41464C]">24h Volume</dt>
                <dd className="tabular-nums text-[#1B3158]">
                  {ancient.volume24Usd > 0 ? formatUsd(ancient.volume24Usd) : "-"}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[#41464C]">Liquidity</dt>
                <dd className="tabular-nums text-[#1B3158]">
                  {ancient.liquidityUsd > 0 ? formatUsd(ancient.liquidityUsd) : "-"}
                </dd>
              </div>
            </dl>
            <a
              href={dexUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex items-center gap-1 text-xs text-[#41464C] hover:text-[#4F3A6B]"
            >
              View on DexScreener
              <ExternalLink className="h-3 w-3" />
            </a>
            <p className="mt-3 text-[11px] text-[#41464C]">
              Data by GeckoTerminal. This is a pre-existing token, not a {SITE_NAME} launch.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // ── Pad token (curve or direct): full page with LP-fees card ──
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {/* LEFT (2/3) */}
      <div className="min-w-0 space-y-6 lg:col-span-2">
        <TokenHeaderCard
          token={token}
          name={name}
          symbol={symbol}
          creator={creator}
          chainId={chainId}
          pad={resolved.pad}
        />
        <TokenChart
          token={token}
          pool={pool}
          isCurve={isCurve}
          bonded={resolved.bonded}
          progressBps={curve.progressBps}
          chainId={chainId}
        />
        {/* Exchange-style stat strip: the numbers traders scan first, under the chart. */}
        <StatsCard
          token={token}
          priceWeth={priceWeth}
          marketCapEth={marketCapEth}
          wethInPool={liquidityProxy}
          onCurve={onCurve}
          progressBps={curve.progressBps}
          variant="strip"
          chainId={chainId}
        />
        <TokenActivityPanel
          token={token}
          pool={pool}
          chainId={chainId}
          symbol={symbol}
          creator={creator}
        />
      </div>

      {/* RIGHT (1/3) */}
      <div className="space-y-6">
        {isCurve && curve.bondable && !resolved.bonded && (
          <BondCard token={token} pad={resolved.pad} chainId={chainId} />
        )}
        <TradeWidget
          token={token}
          symbol={symbol}
          pool={pool}
          isCurve={isCurve}
          bonded={resolved.bonded}
          chainId={chainId}
          dex={resolved.dex}
        />
        {isCurve && <BondingCurveCard bonded={resolved.bonded} progressBps={curve.progressBps} />}
        <LiquidityCard
          token={token}
          symbol={symbol}
          pool={pool}
          pad={resolved.pad}
          chainId={chainId}
          dex={resolved.dex}
        />
        {/* Renders only for holder-rewards launches; a no-op otherwise. */}
        <HolderRewardsCard token={token} symbol={symbol} pad={resolved.pad} chainId={chainId} />
        <HarvestCard
          creator={creator}
          lpTokenId={lpTokenId}
          pool={pool}
          token={token}
          symbol={symbol}
          pad={resolved.pad}
          chainId={chainId}
        />
      </div>
    </div>
  );
}
