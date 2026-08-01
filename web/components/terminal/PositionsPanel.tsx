"use client";

import { useCallback, useEffect, useState } from "react";
import { encodeFunctionData, formatUnits, type Address } from "viem";
import { useAccount, useReadContract, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { robinhoodChain, WETH_ADDRESSES } from "@/lib/config";
import { MAX_UINT128, NPM_ABI, sqrtRatioAtTick } from "@/lib/lp";
import { amountsForLiquidity } from "@/lib/terminal/mintMath";
import type { PoolDetail, PoolLiquidityView } from "@/lib/terminal/providers/types";
import { tickToPrice } from "@/lib/terminal/v3math";

const WETH = WETH_ADDRESSES[robinhoodChain.id];

/**
 * The connected wallet's Uniswap v3 positions IN THIS POOL: range, current
 * amounts, unclaimed fees (live via a static `collect`), in/out-of-range, and a
 * Collect button (per position + a Collect-all). Values shown in USD when the
 * pool's USD prices are known, falling back to token amounts otherwise. Reads-
 * only except Collect (which the user signs). Reuses lib/lp.ts.
 */

const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3" as Address;
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

function trim(raw: bigint, dec: number): string {
  const n = Number(formatUnits(raw, dec));
  return n === 0 ? "0" : n < 1e-6 ? n.toExponential(2) : n.toLocaleString(undefined, { maximumSignificantDigits: 6 });
}
/** USD value formatter: cents for dollars, more places for sub-cent prices. */
function usd(v: number): string {
  if (!v || !isFinite(v)) return "$0";
  if (v >= 1000) return `$${v.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  if (v >= 1) return `$${v.toFixed(2)}`;
  if (v >= 0.01) return `$${v.toFixed(4)}`;
  if (v >= 0.0001) return `$${v.toFixed(6)}`;
  return `$${v.toExponential(2)}`;
}
function fmtPrice(n: number): string {
  if (!n) return "0";
  if (n >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (n >= 1) return n.toFixed(3);
  if (n >= 0.0001) return n.toPrecision(3);
  return n.toExponential(2);
}

export default function PositionsPanel({ pool, detail }: { pool: string; detail?: PoolDetail | null }) {
  const { address: user } = useAccount();
  const [view, setView] = useState<PoolLiquidityView | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/terminal/liquidity?pool=${pool}`)
      .then((r) => r.json())
      .then((j) => live && j.histogram && setView(j.histogram))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pool]);

  // enumerate NPM positions: count -> tokenIds -> positions()
  const { data: count, refetch: refetchCount } = useReadContract({
    address: NPM,
    abi: NPM_ABI,
    functionName: "balanceOf",
    args: user ? [user] : undefined,
    query: { enabled: !!user, refetchInterval: 20_000 },
  });
  const n = Number(count ?? 0n);
  const { data: idReads, refetch: refetchIds } = useReadContracts({
    contracts: Array.from({ length: n }, (_, i) => ({ address: NPM, abi: NPM_ABI, functionName: "tokenOfOwnerByIndex" as const, args: [user!, BigInt(i)] })),
    query: { enabled: !!user && n > 0 },
  });
  const ids = (idReads ?? []).map((r) => r.result as bigint | undefined).filter((x): x is bigint => x !== undefined);
  const { data: posReads, refetch: refetchPos } = useReadContracts({
    contracts: ids.map((id) => ({ address: NPM, abi: NPM_ABI, functionName: "positions" as const, args: [id] })),
    query: { enabled: ids.length > 0 },
  });

  // keep only positions in THIS pool (same token0/token1/fee)
  const mine = (posReads ?? [])
    .map((r, i) => ({ id: ids[i], d: r.result as readonly unknown[] | undefined }))
    .filter((p) => p.d && view && same(p.d[2] as string, view.token0.address) && same(p.d[3] as string, view.token1.address) && Number(p.d[4]) === view.fee);

  // live unclaimed fees per position via a static `collect` (eth_call, no state change)
  const { data: feeReads, refetch: refetchFees } = useReadContracts({
    contracts: mine.map((p) => ({ address: NPM, abi: NPM_ABI, functionName: "collect" as const, args: [{ tokenId: p.id, recipient: user!, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 }] })),
    query: { enabled: mine.length > 0 && !!user },
  });

  const { writeContract, data: hash, isPending } = useWriteContract();
  const { isSuccess: collected } = useWaitForTransactionReceipt({ hash });

  const refreshAll = useCallback(() => {
    refetchCount();
    refetchIds();
    refetchPos();
    refetchFees();
  }, [refetchCount, refetchIds, refetchPos, refetchFees]);

  useEffect(() => {
    if (collected) refreshAll();
  }, [collected, refreshAll]);

  // A mint in AddLiquidityPanel dispatches this so new positions show up at once
  // instead of waiting for the 20s poll ("nothing happened until after a while").
  useEffect(() => {
    const onMinted = () => refreshAll();
    window.addEventListener("pp:minted", onMinted);
    return () => window.removeEventListener("pp:minted", onMinted);
  }, [refreshAll]);

  if (!user) return null;
  if (!view) return null;
  if (mine.length === 0) return null; // nothing to show for this pool

  const dec0 = view.token0.decimals;
  const dec1 = view.token1.decimals;
  const sp = BigInt(view.sqrtPriceX96);

  // USD prices for token0/token1. GT's base/quote order is not the on-chain
  // token order, so match by address (same convention as AddLiquidityPanel).
  const t0Usd = detail ? (same(view.token0.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  const t1Usd = detail ? (same(view.token1.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  const hasUsd = t0Usd > 0 || t1Usd > 0;
  const usdVal = (a0: bigint, a1: bigint) => Number(formatUnits(a0, dec0)) * t0Usd + Number(formatUnits(a1, dec1)) * t1Usd;
  // Price the range in the MEMECOIN's USD price (the non-WETH token), regardless of
  // on-chain token order, so a WETH-as-token0 pool doesn't show USD-per-WETH or
  // inverted garbage. baseUsdAt(tick) = USD per the base token at that tick.
  const baseIsToken0 = !same(view.token0.address, WETH);
  const baseUsdAt = (tick: number): number => {
    const p = tickToPrice(tick, dec0, dec1); // token1 per token0
    if (p <= 0 || !isFinite(p)) return 0;
    return baseIsToken0 ? p * t1Usd : t0Usd / p; // USD per token0, else USD per token1
  };
  // Full-range (whole-curve) positions span the tick extremes; show "Full range"
  // instead of 1e-44 / 1e36 bounds.
  const FULL_TICK = 880_000;
  const rangeLabel = (tl: number, tu: number): string => {
    if (!hasUsd) return `${fmtPrice(tickToPrice(tl, dec0, dec1))} – ${fmtPrice(tickToPrice(tu, dec0, dec1))}`;
    if (tl <= -FULL_TICK && tu >= FULL_TICK) return "Full range";
    const a = baseUsdAt(tl);
    const b = baseUsdAt(tu);
    return `${usd(Math.min(a, b))} – ${usd(Math.max(a, b))}`;
  };

  const collectArgs = (id: bigint) => ({ tokenId: id, recipient: user, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 }) as const;
  const hasFee = (i: number) => {
    const f = feeReads?.[i]?.result as readonly bigint[] | undefined;
    return (f?.[0] ?? 0n) > 0n || (f?.[1] ?? 0n) > 0n;
  };
  const withFees = mine.filter((_, i) => hasFee(i));
  const collectAll = () => {
    if (withFees.length === 0) return;
    if (withFees.length === 1) {
      writeContract({ address: NPM, abi: NPM_ABI, functionName: "collect", args: [collectArgs(withFees[0].id)] });
      return;
    }
    const calls = withFees.map((p) => encodeFunctionData({ abi: NPM_ABI, functionName: "collect", args: [collectArgs(p.id)] }));
    writeContract({ address: NPM, abi: NPM_ABI, functionName: "multicall", args: [calls] });
  };

  return (
    <div className="mt-3 rounded-xl border border-[#2a2119] bg-[#0C0A09] p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold text-[#E8E1DF]">Your positions ({mine.length})</span>
        {withFees.length > 0 && (
          <button
            onClick={collectAll}
            disabled={isPending}
            className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition-colors ${isPending ? "cursor-not-allowed bg-[#1e1810] text-[#57534E]" : "bg-amber-500 text-[#0C0A09] hover:bg-amber-400"}`}
          >
            {isPending ? "…" : `Collect all (${withFees.length})`}
          </button>
        )}
      </div>
      <div className="space-y-2">
        {mine.map((p, i) => {
          const tl = Number(p.d![5]);
          const tu = Number(p.d![6]);
          const liq = p.d![7] as bigint;
          const inRange = view.currentTick >= tl && view.currentTick < tu;
          const { amount0, amount1 } = amountsForLiquidity(sp, sqrtRatioAtTick(tl), sqrtRatioAtTick(tu), liq);
          const fee = feeReads?.[i]?.result as readonly bigint[] | undefined;
          const fee0 = fee?.[0] ?? 0n;
          const fee1 = fee?.[1] ?? 0n;
          const hasFees = fee0 > 0n || fee1 > 0n;
          return (
            <div key={String(p.id)} className={`rounded-xl border border-[#2a2119] bg-[#1c1712] p-3 text-xs ${inRange ? "" : "opacity-80"}`}>
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-mono text-[11px] text-[#8A8079]">{rangeLabel(tl, tu)}</div>
                  <div
                    className="mt-0.5 font-mono text-[15px] font-bold tabular-nums text-[#E8E1DF]"
                    title={`${trim(amount0, dec0)} ${view.token0.symbol} + ${trim(amount1, dec1)} ${view.token1.symbol}`}
                  >
                    {hasUsd ? usd(usdVal(amount0, amount1)) : `${trim(amount0, dec0)} ${view.token0.symbol}`}
                  </div>
                </div>
                <span
                  title={inRange ? "Current price is inside this range — it holds both tokens and earns fees." : "Current price is outside this range — it holds a single token and earns no fees until price reaches it. Normal for Bid-Ask edges."}
                  className={`shrink-0 rounded-md px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide ${inRange ? "bg-emerald-500/15 text-emerald-400" : "bg-[#241c14] text-[#8A8079]"}`}
                >
                  {inRange ? "In range" : "Out of range"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-[#78716C]" title={`${trim(fee0, dec0)} ${view.token0.symbol} · ${trim(fee1, dec1)} ${view.token1.symbol}`}>
                  fees {hasUsd ? usd(usdVal(fee0, fee1)) : `${trim(fee0, dec0)} ${view.token0.symbol} · ${trim(fee1, dec1)} ${view.token1.symbol}`}
                </span>
                <button
                  disabled={!hasFees || isPending}
                  onClick={() => writeContract({ address: NPM, abi: NPM_ABI, functionName: "collect", args: [collectArgs(p.id)] })}
                  className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition-colors ${hasFees && !isPending ? "bg-amber-500 text-[#0C0A09] hover:bg-amber-400" : "cursor-not-allowed text-[#57534E]"}`}
                >
                  {isPending ? "…" : "Collect"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
