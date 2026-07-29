"use client";

import { useEffect, useState } from "react";
import { formatUnits, type Address } from "viem";
import { useAccount, useReadContract, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { MAX_UINT128, NPM_ABI, sqrtRatioAtTick } from "@/lib/lp";
import { amountsForLiquidity } from "@/lib/terminal/mintMath";
import type { PoolLiquidityView } from "@/lib/terminal/providers/types";
import { tickToPrice } from "@/lib/terminal/v3math";

/**
 * The connected wallet's Uniswap v3 positions IN THIS POOL: range, current
 * amounts, unclaimed fees (live via a static `collect`), in/out-of-range, and a
 * Collect button. Reads-only except Collect (which the user signs). Reuses
 * lib/lp.ts (NPM_ABI, positionAmounts math, MAX_UINT128).
 */

const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3" as Address;
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

function trim(raw: bigint, dec: number): string {
  const n = Number(formatUnits(raw, dec));
  return n === 0 ? "0" : n < 1e-6 ? n.toExponential(2) : n.toLocaleString(undefined, { maximumSignificantDigits: 6 });
}
function fmtPrice(n: number): string {
  if (!n) return "0";
  if (n >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (n >= 1) return n.toFixed(3);
  if (n >= 0.0001) return n.toPrecision(3);
  return n.toExponential(2);
}

export default function PositionsPanel({ pool }: { pool: string }) {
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
  const { data: count } = useReadContract({
    address: NPM,
    abi: NPM_ABI,
    functionName: "balanceOf",
    args: user ? [user] : undefined,
    query: { enabled: !!user, refetchInterval: 20_000 },
  });
  const n = Number(count ?? 0n);
  const { data: idReads } = useReadContracts({
    contracts: Array.from({ length: n }, (_, i) => ({ address: NPM, abi: NPM_ABI, functionName: "tokenOfOwnerByIndex" as const, args: [user!, BigInt(i)] })),
    query: { enabled: !!user && n > 0 },
  });
  const ids = (idReads ?? []).map((r) => r.result as bigint | undefined).filter((x): x is bigint => x !== undefined);
  const { data: posReads } = useReadContracts({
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
  useEffect(() => {
    if (collected) refetchFees();
  }, [collected, refetchFees]);

  if (!user) return null;
  if (!view) return null;
  if (mine.length === 0) return null; // nothing to show for this pool

  const dec0 = view.token0.decimals;
  const dec1 = view.token1.decimals;
  const sp = BigInt(view.sqrtPriceX96);

  return (
    <div className="mt-3 rounded-xl border border-white/[0.06] bg-[#0C0A09] p-3">
      <div className="mb-2 text-xs font-semibold text-[#E8E1DF]">Your positions ({mine.length})</div>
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
            <div key={String(p.id)} className="rounded-lg border border-white/[0.06] bg-[#141110] p-2 text-xs">
              <div className="mb-1 flex items-center justify-between">
                <span className="font-mono text-[#A8A29E]">
                  {fmtPrice(tickToPrice(tl, dec0, dec1))} – {fmtPrice(tickToPrice(tu, dec0, dec1))}
                </span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] ${inRange ? "bg-emerald-500/15 text-emerald-400" : "bg-white/[0.06] text-[#78716C]"}`}>
                  {inRange ? "in range" : "out of range"}
                </span>
              </div>
              <div className="flex justify-between font-mono tabular-nums text-[#E8E1DF]">
                <span>{trim(amount0, dec0)} {view.token0.symbol} + {trim(amount1, dec1)} {view.token1.symbol}</span>
              </div>
              <div className="mt-1 flex items-center justify-between">
                <span className="text-[10px] text-[#78716C]">
                  fees {trim(fee0, dec0)} {view.token0.symbol} · {trim(fee1, dec1)} {view.token1.symbol}
                </span>
                <button
                  disabled={!hasFees || isPending}
                  onClick={() => writeContract({ address: NPM, abi: NPM_ABI, functionName: "collect", args: [{ tokenId: p.id, recipient: user, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 }] })}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition-colors ${hasFees && !isPending ? "bg-amber-500 text-[#0C0A09] hover:bg-amber-400" : "cursor-not-allowed bg-white/[0.04] text-[#57534E]"}`}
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
