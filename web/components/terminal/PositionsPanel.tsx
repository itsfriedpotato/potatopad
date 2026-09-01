"use client";

import { useCallback, useEffect, useState } from "react";
import { encodeFunctionData, formatUnits, type Address } from "viem";
import { useAccount, usePublicClient, useReadContract, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { robinhoodChain, WETH_ADDRESSES } from "@/lib/config";
import { MAX_UINT128, NPM_ABI, sqrtRatioAtTick } from "@/lib/lp";
import { hasLpRouter, lpRouter, LP_ROUTER_ABI, LP_ROUTER_FEE_BPS, NPM_APPROVAL_ABI, ROUTER_MAX_POSITIONS } from "@/lib/terminal/lpRouter";
import { amountsForLiquidity } from "@/lib/terminal/mintMath";
import type { PoolDetail, PoolLiquidityView } from "@/lib/terminal/providers/types";
import { tickToPrice } from "@/lib/terminal/v3math";
import { SITE_NAME } from "@/lib/siteBrand";

const WETH = WETH_ADDRESSES[robinhoodChain.id];

/**
 * The connected wallet's Uniswap v3 positions IN THIS POOL: range, current
 * amounts, unclaimed fees (live via a static `collect`), in/out-of-range, and a
 * Collect button (per position + a Collect-all). Values shown in USD when the
 * pool's USD prices are known, falling back to token amounts otherwise. Reads-
 * only except Collect (which the user signs). Reuses lib/lp.ts.
 *
 * CLAIMS go through PotatoLPRouter once it exists (see lib/terminal/lpRouter.ts):
 * `collectFees(tokenId)` takes the platform fee off the WETH side of the claim.
 * That path is inert until NEXT_PUBLIC_LP_ROUTER is set — while `hasLpRouter` is
 * false every button here writes to the NPM exactly as it always has. CLOSE never
 * routes: withdrawing principal stays on the NPM in every case.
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
  // Two-step confirm for the destructive Close (withdraw): a tokenId, "all", or null.
  const [confirmClose, setConfirmClose] = useState<bigint | "all" | null>(null);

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

  // Live unclaimed fees per position via a static `collect` (eth_call). CRITICAL:
  // this must NOT batch through Multicall3 — collect() reverts isAuthorizedForToken
  // when msg.sender is the Multicall3 contract, so a batched read returns $0 for
  // EVERY position (dead Collect, vanished closed-with-fees cards). Read each one
  // UN-batched with the owner as `account`.
  const publicClient = usePublicClient({ chainId: robinhoodChain.id });
  const [feeMap, setFeeMap] = useState<Record<string, readonly [bigint, bigint]>>({});
  const [feesLoaded, setFeesLoaded] = useState(false);
  const [feeVer, setFeeVer] = useState(0);
  const refetchFees = useCallback(() => setFeeVer((v) => v + 1), []);
  const mineKey = mine.map((p) => String(p.id)).join(",");
  useEffect(() => {
    if (!user || !publicClient) {
      setFeeMap({});
      setFeesLoaded(true);
      return;
    }
    const ids = mineKey ? mineKey.split(",") : [];
    if (ids.length === 0) {
      setFeeMap({});
      setFeesLoaded(true);
      return;
    }
    let live = true;
    setFeesLoaded(false);
    Promise.all(
      ids.map((s) =>
        publicClient
          .simulateContract({
            address: NPM,
            abi: NPM_ABI,
            functionName: "collect",
            args: [{ tokenId: BigInt(s), recipient: user, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 }],
            account: user,
          })
          .then((r) => [s, r.result as readonly [bigint, bigint]] as const)
          .catch(() => [s, [0n, 0n] as readonly [bigint, bigint]] as const),
      ),
    ).then((entries) => {
      if (live) {
        setFeeMap(Object.fromEntries(entries));
        setFeesLoaded(true);
      }
    });
    return () => {
      live = false;
    };
  }, [mineKey, user, publicClient, feeVer]);

  // Router-routed claims need a one-time NFT operator approval (collectFees
  // reverts without it). `enabled` is gated on hasLpRouter so no extra read is
  // ever issued while the router does not exist. Only isApprovedForAll is
  // checked: a per-tokenId getApproved would cost one read per position to catch
  // a case the UI never creates, and its worst outcome here is one extra Approve.
  const { data: operatorApproved, refetch: refetchApproval } = useReadContract({
    address: NPM,
    abi: NPM_APPROVAL_ABI,
    functionName: "isApprovedForAll",
    args: user && hasLpRouter ? [user, lpRouter] : undefined,
    query: { enabled: hasLpRouter && !!user },
  });
  const approved = operatorApproved === true;

  const { writeContract, data: hash, isPending } = useWriteContract();
  const { isSuccess: collected, isLoading: isConfirming } = useWaitForTransactionReceipt({ hash });
  // Stay busy until the receipt LANDS, not just until the hash comes back:
  // isPending alone drops the instant the wallet returns a hash, so a second
  // click mid-mining sent another decreaseLiquidity that reverts (liquidity is
  // already 0) and burns gas. isPending also covers the instant a new write
  // clears `hash` back to undefined.
  const busy = isPending || isConfirming;

  const refreshAll = useCallback(() => {
    refetchCount();
    refetchIds();
    refetchPos();
    refetchFees();
    // Picks up the approval the instant its receipt lands, so Approve flips to
    // Collect without a reload. Guarded: refetch() on a disabled query still
    // fetches, which would add a read that today's build never makes.
    if (hasLpRouter) refetchApproval();
  }, [refetchCount, refetchIds, refetchPos, refetchFees, refetchApproval]);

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

  // Attach live fees to each enumerated position, then derive the VISIBLE list: a
  // position stays only while it holds liquidity OR still owes fees, so closing
  // everything doesn't leave zombie "$0 Closed" cards (and the header count / the
  // /positions page never disagree). Fees are read FROM `mine` (index-aligned),
  // so filter AFTER attaching, and hold the filter until fees settle or a closed-
  // with-fees card would flash out and back. Mirrors positions/page.tsx.
  const rows = mine.map((p) => {
    const fee = feeMap[String(p.id)];
    return { id: p.id, tl: Number(p.d![5]), tu: Number(p.d![6]), liq: p.d![7] as bigint, fee0: fee?.[0] ?? 0n, fee1: fee?.[1] ?? 0n };
  });
  const feesSettled = mine.length === 0 || feesLoaded;
  const visible = feesSettled ? rows.filter((r) => r.liq > 0n || r.fee0 > 0n || r.fee1 > 0n) : rows;

  if (!user) return null;
  if (!view) return null;
  if (mine.length === 0) return null; // nothing to show for this pool
  if (feesSettled && visible.length === 0) return null; // all closed + collected

  const dec0 = view.token0.decimals;
  const dec1 = view.token1.decimals;
  const sp = BigInt(view.sqrtPriceX96);

  // USD prices for token0/token1. GT's base/quote order is not the on-chain
  // token order, so match by address (same convention as AddLiquidityPanel).
  const t0Usd = detail ? (same(view.token0.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  const t1Usd = detail ? (same(view.token1.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  // A position holds BOTH tokens and usdVal SUMS them, so one price is not a
  // valuation: pricing only the WETH half of an unpriced-memecoin pool would
  // print a precise dollar figure for half the money. Require both, else fall
  // back to raw token amounts. Matches the Portfolio page.
  const hasUsd = t0Usd > 0 && t1Usd > 0;
  const usdVal = (a0: bigint, a1: bigint) => Number(formatUnits(a0, dec0)) * t0Usd + Number(formatUnits(a1, dec1)) * t1Usd;
  // Fallback headline when USD isn't available: BOTH non-zero sides. Showing only
  // token0 read as "0 WETH" for an out-of-range position that actually holds a
  // pile of token1. Same label the Portfolio page uses.
  const heldLabel = (a0: bigint, a1: bigint): string => {
    const parts: string[] = [];
    if (a0 > 0n) parts.push(`${trim(a0, dec0)} ${view.token0.symbol}`);
    if (a1 > 0n) parts.push(`${trim(a1, dec1)} ${view.token1.symbol}`);
    return parts.length > 0 ? parts.join(" + ") : `0 ${view.token0.symbol}`;
  };
  // Price the range in the pool's DISPLAY BASE token (GeckoTerminal's base,
  // usually the memecoin) regardless of on-chain token order, so a WETH-as-token0
  // pool doesn't show USD-per-WETH or inverted garbage. Match by address; the old
  // "non-WETH token" proxy inverts on pools whose base IS WETH (e.g. WETH/USDC).
  // Fall back to that proxy only while detail hasn't loaded.
  const baseIsToken0 = detail ? same(view.token0.address, detail.token0.address) : !same(view.token0.address, WETH);
  const baseUsdAt = (tick: number): number => {
    const p = tickToPrice(tick, dec0, dec1); // token1 per token0
    if (p <= 0 || !isFinite(p)) return 0;
    return baseIsToken0 ? p * t1Usd : t0Usd / p; // USD per token0, else USD per token1
  };
  // The range converts a tick ratio through the QUOTE token's USD price, so it
  // needs only that side — it stays priceable when the base itself is unpriced.
  const canPriceRange = baseIsToken0 ? t1Usd > 0 : t0Usd > 0;
  // Full-range (whole-curve) positions span the tick extremes; show "Full range"
  // instead of 1e-44 / 1e36 bounds. This check comes FIRST so an unpriceable
  // full-range position doesn't fall through to its raw tick bounds.
  const FULL_TICK = 880_000;
  const rangeLabel = (tl: number, tu: number): string => {
    if (tl <= -FULL_TICK && tu >= FULL_TICK) return "Full range";
    if (!canPriceRange) return `${fmtPrice(tickToPrice(tl, dec0, dec1))} – ${fmtPrice(tickToPrice(tu, dec0, dec1))}`;
    const a = baseUsdAt(tl);
    const b = baseUsdAt(tu);
    return `${usd(Math.min(a, b))} – ${usd(Math.max(a, b))}`;
  };

  const collectArgs = (id: bigint) => ({ tokenId: id, recipient: user, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 }) as const;

  const withFees = visible.filter((r) => r.fee0 > 0n || r.fee1 > 0n); // fee-bearing
  const openPos = visible.filter((r) => r.liq > 0n); // still holds liquidity → closable

  // Does the router handle claims for THIS pool? It fees the WETH side, so it
  // reverts NotWethPair on a pool with no WETH token; those pools keep claiming
  // straight from the NPM (no fee) rather than sending a doomed transaction.
  // Every position in this panel is in the same pool, so one flag covers them all.
  const routerRoutes = hasLpRouter && (same(view.token0.address, WETH) || same(view.token1.address, WETH));
  const needsApproval = routerRoutes && !approved;
  // Collect-all works on BOTH routes now: the router grew collectFeesMany, so a
  // batched claim is fee'd per position exactly like a single one. It used to be
  // disabled for routed pools (the router had no batch entrypoint), which meant
  // batching had to go to NPM.multicall and silently skipped the fee.
  // The router caps a batch at MAX_POSITIONS, so a routed batch is trimmed to fit.
  const batchFees = routerRoutes ? withFees.slice(0, ROUTER_MAX_POSITIONS) : withFees;

  const approveRouter = () => writeContract({ address: NPM, abi: NPM_APPROVAL_ABI, functionName: "setApprovalForAll", args: [lpRouter, true] });
  // Partition on the ROUTE first, then decide approve-vs-claim inside it: a
  // WETH-paired position must never fall through to the NPM leg, or the fee is
  // silently skipped. The button's label is cosmetic; this is the real gate.
  const collectOne = (id: bigint) => {
    if (routerRoutes) {
      if (!approved) {
        approveRouter();
        return;
      }
      writeContract({ address: lpRouter, abi: LP_ROUTER_ABI, functionName: "collectFees", args: [id] });
      return;
    }
    writeContract({ address: NPM, abi: NPM_ABI, functionName: "collect", args: [collectArgs(id)] });
  };

  const collectAll = () => {
    if (batchFees.length === 0) return;
    // Same partition-on-the-route-first rule as collectOne: a WETH-paired pool
    // must never fall through to the NPM leg, or the fee is silently skipped.
    if (routerRoutes) {
      if (!approved) {
        approveRouter();
        return;
      }
      writeContract({
        address: lpRouter,
        abi: LP_ROUTER_ABI,
        functionName: "collectFeesMany",
        args: [batchFees.map((r) => r.id)],
      });
      return;
    }
    if (batchFees.length === 1) {
      writeContract({ address: NPM, abi: NPM_ABI, functionName: "collect", args: [collectArgs(batchFees[0].id)] });
      return;
    }
    const calls = batchFees.map((r) => encodeFunctionData({ abi: NPM_ABI, functionName: "collect", args: [collectArgs(r.id)] }));
    writeContract({ address: NPM, abi: NPM_ABI, functionName: "multicall", args: [calls] });
  };

  // Close (withdraw) = pull ALL principal + fees out in one signature:
  // decreaseLiquidity moves the principal into tokensOwed, then collect sweeps
  // everything to the owner. amountMin=0 is deliberate — this is an exit, not a
  // swap, so reliability beats a slippage revert that would trap someone leaving.
  // Funds come back as WETH + token (no auto-unwrap). deadline: now + 20 min.
  const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 1200);
  const closeCalls = (id: bigint, liq: bigint) => [
    encodeFunctionData({ abi: NPM_ABI, functionName: "decreaseLiquidity", args: [{ tokenId: id, liquidity: liq, amount0Min: 0n, amount1Min: 0n, deadline: deadline() }] }),
    encodeFunctionData({ abi: NPM_ABI, functionName: "collect", args: [collectArgs(id)] }),
  ];
  const closeOne = (id: bigint, liq: bigint) => writeContract({ address: NPM, abi: NPM_ABI, functionName: "multicall", args: [closeCalls(id, liq)] });
  const closeAll = () => {
    const calls = openPos.flatMap((r) => closeCalls(r.id, r.liq));
    if (calls.length === 0) return;
    writeContract({ address: NPM, abi: NPM_ABI, functionName: "multicall", args: [calls] });
  };

  return (
    <div className="rounded-2xl border border-[#F4F6F8] bg-[#F4F6F8] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-bold text-teal-300">Your positions ({visible.length})</span>
        <div className="flex items-center gap-2">
          {openPos.length > 0 &&
            (confirmClose === "all" ? (
              <span className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    setConfirmClose(null);
                    closeAll();
                  }}
                  disabled={busy}
                  className="rounded-md bg-red-500/90 px-2 py-0.5 text-[10px] font-semibold text-[#FFFFFF] hover:bg-red-500 disabled:opacity-50"
                >
                  {busy ? "…" : `Confirm close ${openPos.length}`}
                </button>
                <button onClick={() => setConfirmClose(null)} className="text-[10px] text-[#41464C] hover:text-[#41464C]">
                  Cancel
                </button>
              </span>
            ) : (
              <button
                onClick={() => setConfirmClose("all")}
                disabled={busy}
                title="Withdraw every position's liquidity + fees to your wallet (returns WETH + token)"
                className="rounded-md border border-[#E3BDB3] px-2 py-0.5 text-[10px] font-semibold text-red-300/90 hover:bg-red-500/10 disabled:opacity-50"
              >
                Close all ({openPos.length})
              </button>
            ))}
          {batchFees.length > 0 && (
            <button
              onClick={collectAll}
              disabled={busy}
              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition-colors ${busy ? "cursor-not-allowed bg-[#F4F6F8] text-[#41464C]" : "bg-amber-500 text-[#FFFFFF] hover:bg-amber-400"}`}
            >
              {busy ? "…" : `Collect all (${batchFees.length})`}
            </button>
          )}
        </div>
      </div>
      {routerRoutes && (
        <p className="mb-3 text-[10px] leading-relaxed text-[#41464C]">
          {needsApproval ? "Claiming needs a one time approval first. " : ""}Claims go through the {SITE_NAME} fee router: {LP_ROUTER_FEE_BPS / 100}% of the WETH side of each claim, whether you
          claim one position or all of them. Closing a position goes straight to Uniswap and is never charged.
        </p>
      )}
      <div className="space-y-2">
        {visible.map((r) => {
          const closed = r.liq === 0n;
          const inRange = view.currentTick >= r.tl && view.currentTick < r.tu;
          const { amount0, amount1 } = amountsForLiquidity(sp, sqrtRatioAtTick(r.tl), sqrtRatioAtTick(r.tu), r.liq);
          const hasFees = r.fee0 > 0n || r.fee1 > 0n;
          return (
            <div key={String(r.id)} className={`rounded-xl border border-[#F4F6F8] bg-[#F4F6F8] p-3 text-xs ${inRange && !closed ? "" : "opacity-80"}`}>
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-mono text-[11px] text-[#41464C]">{rangeLabel(r.tl, r.tu)}</div>
                  <div
                    className="mt-0.5 font-mono text-[15px] font-bold tabular-nums text-[#1B3158]"
                    title={`${trim(amount0, dec0)} ${view.token0.symbol} + ${trim(amount1, dec1)} ${view.token1.symbol}`}
                  >
                    {hasUsd ? usd(usdVal(amount0, amount1)) : heldLabel(amount0, amount1)}
                  </div>
                </div>
                <span
                  title={
                    closed
                      ? "Liquidity withdrawn. This empty NFT is still yours. Collect any remaining fees; it disappears once fees are 0."
                      : inRange
                        ? "Current price is inside this range, so it holds both tokens and earns fees."
                        : "Current price is outside this range, so it holds a single token and earns no fees until price reaches it. Normal for Bid-Ask edges."
                  }
                  className={`shrink-0 rounded-md px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide ${closed ? "bg-[#F4F6F8] text-[#41464C]" : inRange ? "bg-teal-400/15 text-teal-300" : "bg-[#F4F6F8] text-[#41464C]"}`}
                >
                  {closed ? "Closed" : inRange ? "In range" : "Out of range"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[10px] text-[#41464C]" title={`${trim(r.fee0, dec0)} ${view.token0.symbol} · ${trim(r.fee1, dec1)} ${view.token1.symbol}`}>
                  fees {hasUsd ? usd(usdVal(r.fee0, r.fee1)) : `${trim(r.fee0, dec0)} ${view.token0.symbol} · ${trim(r.fee1, dec1)} ${view.token1.symbol}`}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {r.liq > 0n &&
                    (confirmClose === r.id ? (
                      <span className="flex items-center gap-1">
                        <button
                          onClick={() => {
                            setConfirmClose(null);
                            closeOne(r.id, r.liq);
                          }}
                          disabled={busy}
                          className="rounded-md bg-red-500/90 px-2 py-1 text-[10px] font-semibold text-[#FFFFFF] hover:bg-red-500 disabled:opacity-50"
                        >
                          {busy ? "…" : "Confirm"}
                        </button>
                        <button onClick={() => setConfirmClose(null)} className="text-[10px] text-[#41464C] hover:text-[#41464C]">
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        onClick={() => setConfirmClose(r.id)}
                        disabled={busy}
                        title="Withdraw all liquidity + fees to your wallet (returns WETH + token)"
                        className="rounded-md border border-[#E3BDB3] px-2.5 py-1 text-[10px] font-semibold text-red-300/90 hover:bg-red-500/10 disabled:opacity-50"
                      >
                        Close
                      </button>
                    ))}
                  <button
                    disabled={!hasFees || busy}
                    onClick={() => collectOne(r.id)}
                    title={
                      needsApproval
                        ? `One time only: approves the ${SITE_NAME} fee router so it can claim for you. Your position NFT stays in your wallet.`
                        : routerRoutes
                          ? `Claim this position's fees. The router keeps ${LP_ROUTER_FEE_BPS / 100}% of the WETH side of the claim.`
                          : undefined
                    }
                    className={`rounded-md px-2.5 py-1 text-[10px] font-semibold transition-colors ${hasFees && !busy ? "bg-amber-500 text-[#FFFFFF] hover:bg-amber-400" : "cursor-not-allowed text-[#41464C]"}`}
                  >
                    {busy ? "…" : needsApproval ? "Approve" : "Collect"}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
