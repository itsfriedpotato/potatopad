"use client";

import { ArrowLeftRight, BarChart3, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { getAddress, isAddress } from "viem";
import { useReadContracts } from "wagmi";
import { potatoTokenAbi } from "@/lib/abi";
import { SUPPORTED_CHAINS, ZERO_ADDRESS, dexscreenerUrl, isChainDeployed } from "@/lib/config";
import { useAncientTokens } from "@/lib/ancient";
import { usePad, useTokenPad } from "@/lib/hooks";
import { useCurveStats, usePoolStats } from "@/lib/pool";
import { formatUsd } from "@/lib/format";
import { ActivityTabs } from "@/components/ActivityTabs";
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

  // Price / market cap / liquidity from the Uniswap pool. Curve tokens have a
  // live pool from block one, so this is continuous across migration; {curve}
  // only supplies the migration flag + progress for the curve UI.
  const poolStats = usePoolStats(token, pool !== ZERO_ADDRESS ? pool : undefined, chainId);
  const priceWeth = poolStats.priceWeth;
  const marketCapEth = poolStats.marketCapEth;
  const liquidityProxy = poolStats.wethInPool;

  if (!isDeployed) return <NotDeployed chainId={chainId} />;

  if (!token) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <h2 className="text-lg font-bold text-[#E8E1DF]">Invalid token address</h2>
        <p className="mt-2 text-sm text-[#D3C5AC]">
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
        <h2 className="text-lg font-bold text-[#E8E1DF]">Token not found</h2>
        <p className="mt-2 text-sm text-[#D3C5AC]">
          This address isn&apos;t a Potato Pad launch or a known Robinhood token.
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
        </div>

        <div className="space-y-6">
          {ancient.hasWethPool && pool !== ZERO_ADDRESS ? (
            <TradeWidget token={token} symbol={symbol} pool={pool} feeTier={ancient.feeTier} chainId={chainId} />
          ) : (
            <div className="card p-5">
              <h3 className="flex items-center gap-2 font-bold text-[#E8E1DF]">
                <ArrowLeftRight className="h-4 w-4 text-[#EAB308]" />
                Trade
              </h3>
              <p className="mt-2 text-xs text-[#D3C5AC]">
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
            <h3 className="flex items-center gap-2 font-bold text-[#E8E1DF]">
              <BarChart3 className="h-4 w-4 text-[#EAB308]" />
              Stats
            </h3>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-[#78716C]">Market Cap</dt>
                <dd className="font-mono text-[#E8E1DF]">
                  {ancient.fdvUsd > 0 ? formatUsd(ancient.fdvUsd) : "—"}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[#78716C]">24h Volume</dt>
                <dd className="font-mono text-[#E8E1DF]">
                  {ancient.volume24Usd > 0 ? formatUsd(ancient.volume24Usd) : "—"}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-[#78716C]">Liquidity</dt>
                <dd className="font-mono text-[#E8E1DF]">
                  {ancient.liquidityUsd > 0 ? formatUsd(ancient.liquidityUsd) : "—"}
                </dd>
              </div>
            </dl>
            <a
              href={dexUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex items-center gap-1 text-xs text-[#78716C] hover:text-[#F7BE1D]"
            >
              View on DexScreener
              <ExternalLink className="h-3 w-3" />
            </a>
            <p className="mt-3 text-[11px] text-[#78716C]">
              Data by GeckoTerminal. This is a pre-existing token, not a PotatoPad launch.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // ── PotatoPad token (curve or direct): full page with LP-fees card ──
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
        />
        {/* Exchange-style stat strip: the numbers traders scan first, above the chart. */}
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
        <TokenChart
          token={token}
          pool={pool}
          isCurve={isCurve}
          bonded={resolved.bonded}
          progressBps={curve.progressBps}
          chainId={chainId}
        />
        <ActivityTabs token={token} creator={creator} pool={pool} />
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
        />
        <LiquidityCard token={token} symbol={symbol} pool={pool} pad={resolved.pad} chainId={chainId} />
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
