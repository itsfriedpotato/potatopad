"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Address } from "viem";
import { useAccount, useReadContract, useReadContracts } from "wagmi";
import PositionsPanel from "@/components/terminal/PositionsPanel";
import { Sk } from "@/components/terminal/Skeleton";
import { useTerminalGate } from "@/components/terminal/TerminalGate";
import { NPM_ABI } from "@/lib/lp";
import type { PoolDetail } from "@/lib/terminal/providers/types";

/**
 * Global "My Positions" view: enumerates the connected wallet's Uniswap v3
 * positions across EVERY pool, resolves each position's pool via the v3 factory,
 * and renders one PositionsPanel per pool (which handles the per-pool detail,
 * USD values, in/out-of-range, and Collect / Collect-all). The per-pool page only
 * shows positions in that one pool; this is the everything-in-one-place view.
 */

const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3" as Address;
const V3_FACTORY = "0x1f7d7550b1b028f7571e69a784071f0205fd2efa" as Address;
const FACTORY_ABI = [
  { type: "function", name: "getPool", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }, { type: "uint24" }], outputs: [{ type: "address" }] },
] as const;
const ZERO = "0x0000000000000000000000000000000000000000";

/** One pool section: its header (link to the pool page) + the pool's positions. */
function PoolSection({ pool }: { pool: Address }) {
  const [detail, setDetail] = useState<PoolDetail | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/terminal/pool?pool=${pool}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => live && j?.pool && setDetail(j.pool as PoolDetail))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pool]);
  return (
    <div>
      <Link href={`/terminal/${pool}`} className="mb-1 inline-flex items-center gap-1.5 text-sm font-semibold text-[#E8E1DF] hover:text-amber-400">
        {detail ? (
          <>
            {detail.token0.symbol}<span className="text-[#57534E]">/</span>{detail.token1.symbol}
            <span className="rounded bg-[#241c14] px-1 py-0.5 text-[10px] text-amber-400/90">{(detail.feeTier / 10_000).toFixed(detail.feeTier < 10_000 ? 2 : 0)}%</span>
          </>
        ) : (
          <Sk className="h-4 w-24" />
        )}
        <span className="text-[11px] font-normal text-[#57534E]">↗</span>
      </Link>
      <PositionsPanel pool={pool} detail={detail} />
    </div>
  );
}

export default function MyPositionsPage() {
  const { ready, gate } = useTerminalGate();
  const { address: user } = useAccount();

  // enumerate NPM positions -> unique (token0, token1, fee) -> factory.getPool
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

  // unique (token0, token1, fee) triples across all positions
  const triples = new Map<string, { t0: Address; t1: Address; fee: number }>();
  for (const r of posReads ?? []) {
    const d = r.result as readonly unknown[] | undefined;
    if (!d) continue;
    const t0 = d[2] as Address;
    const t1 = d[3] as Address;
    const fee = Number(d[4]);
    triples.set(`${t0.toLowerCase()}-${t1.toLowerCase()}-${fee}`, { t0, t1, fee });
  }
  const triplesArr = [...triples.values()];
  const { data: poolReads } = useReadContracts({
    contracts: triplesArr.map((t) => ({ address: V3_FACTORY, abi: FACTORY_ABI, functionName: "getPool" as const, args: [t.t0, t.t1, t.fee] })),
    query: { enabled: triplesArr.length > 0 },
  });
  const pools = [
    ...new Set(
      (poolReads ?? [])
        .map((r) => (r.result as Address | undefined))
        .filter((p): p is Address => !!p && p.toLowerCase() !== ZERO)
        .map((p) => p.toLowerCase() as Address),
    ),
  ];

  const loading = !!user && (count === undefined || (n > 0 && !posReads) || (triplesArr.length > 0 && !poolReads));

  if (!ready) return null;
  if (gate) return gate;

  return (
    <div className="min-h-screen bg-[#0C0A09] px-4 py-6 sm:px-6">
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-[#E8E1DF]">My Positions</h1>
          <p className="text-xs text-[#78716C]">Your Uniswap v3 liquidity across every pool</p>
        </div>
        <Link href="/terminal" className="rounded-lg border border-[#352a1f] px-3 py-1.5 text-xs text-[#A8A29E] hover:text-[#E8E1DF]">
          ← Screener
        </Link>
      </div>

      {!user ? (
        <p className="py-16 text-center text-sm text-[#78716C]">Connect your wallet (top right) to see your positions.</p>
      ) : loading ? (
        <div className="space-y-4">
          <Sk className="h-40 w-full max-w-md rounded-xl" />
          <Sk className="h-40 w-full max-w-md rounded-xl" />
        </div>
      ) : pools.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-sm text-[#78716C]">No open positions yet.</p>
          <Link href="/terminal" className="mt-2 inline-block text-xs text-amber-400 hover:text-amber-300">Find a pool and add liquidity →</Link>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {pools.map((p) => (
            <PoolSection key={p} pool={p} />
          ))}
        </div>
      )}
    </div>
  );
}
