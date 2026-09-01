"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useState } from "react";
import { encodeFunctionData, formatUnits, type Address } from "viem";
import { useAccount, usePublicClient, useReadContract, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { fmtPrice, poolAprPct, same, trim, usd } from "@/components/terminal/portfolioFormat";
import PortfolioGroupCard, { PortfolioGroupRow, type GroupProps, type ProfileBar } from "@/components/terminal/PortfolioGroupCard";
import PortfolioPoolHeader, { PortfolioPoolBandRow } from "@/components/terminal/PortfolioPoolHeader";
import PortfolioPositionCard, { PortfolioPositionRow, type PositionProps } from "@/components/terminal/PortfolioPositionCard";
import PortfolioSummary from "@/components/terminal/PortfolioSummary";
import { groupPositions, inferShape } from "@/components/terminal/positionGroups";
import { Sk } from "@/components/terminal/Skeleton";
import { useTerminalGate } from "@/components/terminal/TerminalGate";
import { robinhoodChain, WETH_ADDRESSES } from "@/lib/config";
import { MAX_UINT128, NPM_ABI, sqrtRatioAtTick } from "@/lib/lp";
import { hasLpRouter, lpRouter, LP_ROUTER_ABI, LP_ROUTER_FEE_BPS, NPM_APPROVAL_ABI, ROUTER_MAX_POSITIONS } from "@/lib/terminal/lpRouter";
import { amountsForLiquidity } from "@/lib/terminal/mintMath";
import type { PoolDetail, PoolLiquidityView } from "@/lib/terminal/providers/types";
import { tickToPrice } from "@/lib/terminal/v3math";
import { SITE_NAME } from "@/lib/siteBrand";

/**
 * Portfolio: the connected wallet's Uniswap v3 liquidity across EVERY pool, as a
 * dashboard — total value, claimable fees, and clickable position cards grouped
 * by pool (each card opens that pool's terminal page).
 *
 * Laid out as a management dashboard: a headline strip, then ONE positions table
 * whose rows are grouped per pool, each group opening with a band row that
 * carries the pair, the pool's fee APR and the wallet's subtotal in that pool.
 * Below `sm` the same rows render as stacked cards (a six column table cannot
 * survive a 390px screen).
 *
 * All reads happen HERE rather than in a per-pool child, because the summary has
 * to aggregate across pools: enumerate the NPM positions once, resolve each
 * (token0,token1,fee) to its pool via the v3 factory, fetch every pool's detail +
 * liquidity view in one batch, and read live fees for all positions in one
 * multicall. The children are presentational. The only write is Collect, copied
 * verbatim from PositionsPanel.
 *
 * No PnL / win-rate / deposit history: there is no historical indexer behind
 * this page, so those numbers would be invented.
 *
 * CLAIMS route through PotatoLPRouter once it exists (lib/terminal/lpRouter.ts):
 * `collectFees(tokenId)` takes the platform fee off the WETH side of the claim.
 * Inert until NEXT_PUBLIC_LP_ROUTER is set — while `hasLpRouter` is false every
 * write here goes to the NPM exactly as it always has. Close never routes.
 */

const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3" as Address;
const V3_FACTORY = "0x1f7d7550b1b028f7571e69a784071f0205fd2efa" as Address;
const FACTORY_ABI = [
  { type: "function", name: "getPool", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }, { type: "uint24" }], outputs: [{ type: "address" }] },
] as const;
const ZERO = "0x0000000000000000000000000000000000000000";
const WETH = WETH_ADDRESSES[robinhoodChain.id];
/** Positions at/beyond these ticks span the whole curve — show "Full range". */
const FULL_TICK = 880_000;

/** A pool's two API payloads: priced detail + on-chain liquidity view. */
type Bundle = { detail: PoolDetail | null; view: PoolLiquidityView | null };

/** One enumerated NPM position, with its live fees and resolved pool. */
type Pos = {
  id: bigint;
  token0: Address;
  token1: Address;
  fee: number;
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  fee0: bigint;
  fee1: bigint;
  pool?: Address;
};

/** Everything a card renders, derived from a position + its pool's data. */
type Metrics = {
  /** True only when BOTH tokens have a USD price. A position sums both sides, so
   *  pricing one side would report a half-complete figure as an exact dollar. */
  priced: boolean;
  /** Exactly one side is priced — value/fees USD are 0, shown as token amounts. */
  partial: boolean;
  valueUsd: number;
  feesUsd: number;
  inRange: boolean;
  rangeLabel: string;
  valueLabel: string;
  valueTitle: string;
  feesLabel: string;
  feesTitle: string;
};

const tripleKey = (t0: string, t1: string, fee: number) => `${t0.toLowerCase()}-${t1.toLowerCase()}-${fee}`;

/**
 * Would a claim on this position go through the fee router? The router fees the
 * WETH side, so `collectFees` reverts NotWethPair on a pool with no WETH token;
 * those positions keep claiming straight from the NPM (no fee) rather than
 * sending a doomed transaction. Decided from the NPM's own position() tokens,
 * never from the async pool bundle, so a card rendered before its bundle lands
 * still routes correctly. Always false while the router is undeployed.
 */
const routesThroughRouter = (p: { token0: Address; token1: Address }) => hasLpRouter && (same(p.token0, WETH) || same(p.token1, WETH));

/**
 * What ONE click of "Collect all" will ACTUALLY claim, and what it leaves behind.
 *
 * Mirrors `collectPositions` exactly, and exists so it cannot drift from it: when
 * anything in the list is router-routable the click sends `collectFeesMany` with
 * the ROUTED ids only, capped at ROUTER_MAX_POSITIONS, and everything else waits
 * for a second click. Only when nothing is routable does a single NPM multicall
 * take the whole list.
 *
 * The buttons used to label themselves from the full fee list instead, so a wallet
 * with 25 routed positions was offered "Collect all (25)" and got 20 — reporting
 * success for a claim that silently left 5 behind. Two ladder mints reach 40
 * positions, so that was routine rather than a corner case.
 */
const collectPlan = (list: readonly { token0: Address; token1: Address }[]) => {
  const routed = list.filter(routesThroughRouter);
  const collectCount = routed.length > 0 ? Math.min(routed.length, ROUTER_MAX_POSITIONS) : list.length;
  return { collectCount, collectRemaining: list.length - collectCount };
};

/**
 * The USD label for a tick range in a pool. Shared by one position and by a
 * GROUP's outer bounds, so a group's summary line can never disagree with the
 * rows folded inside it.
 *
 * baseUsdAt(tick) = USD per the pool's DISPLAY BASE token (GT's base, matched by
 * address) at that tick. It converts the tick's token1/token0 ratio through the
 * QUOTE token's USD price, so it needs only that one side — a range stays
 * priceable even when the base itself isn't.
 */
function rangeLabelFor(b: Bundle | undefined, tl: number, tu: number): string {
  const view = b?.view;
  if (!view) return "-";
  const detail = b?.detail ?? null;
  const dec0 = view.token0.decimals;
  const dec1 = view.token1.decimals;
  const t0Usd = detail ? (same(view.token0.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  const t1Usd = detail ? (same(view.token1.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  // Match by address; fall back to the "non-WETH" proxy only while detail hasn't
  // loaded, since that proxy inverts on WETH-base pairs.
  const baseIsToken0 = detail ? same(view.token0.address, detail.token0.address) : !same(view.token0.address, WETH);
  const baseUsdAt = (tick: number): number => {
    const price = tickToPrice(tick, dec0, dec1); // token1 per token0
    if (price <= 0 || !isFinite(price)) return 0;
    return baseIsToken0 ? price * t1Usd : t0Usd / price;
  };
  // Full-range check comes FIRST: an unpriceable full-range position would
  // otherwise render its raw tick bounds (1e-44 – 1e36).
  if (tl <= -FULL_TICK && tu >= FULL_TICK) return "Full range";
  const canPriceRange = baseIsToken0 ? t1Usd > 0 : t0Usd > 0;
  if (!canPriceRange) return `${fmtPrice(tickToPrice(tl, dec0, dec1))} – ${fmtPrice(tickToPrice(tu, dec0, dec1))}`;
  const a = baseUsdAt(tl);
  const b2 = baseUsdAt(tu);
  return `${usd(Math.min(a, b2))} – ${usd(Math.max(a, b2))}`;
}

/**
 * Value a position at the pool's current price. Math copied from PositionsPanel:
 * amountsForLiquidity for the holdings, address-matched USD prices (GT's
 * base/quote order is not the on-chain token order), and the range priced in the
 * pool's DISPLAY BASE token (GT's base, matched by address) so a WETH-as-token0
 * pool doesn't show inverted garbage.
 */
function measure(p: Pos, b: Bundle | undefined): Metrics | null {
  const view = b?.view;
  if (!view) return null;
  // The factory mapping guarantees the token order lines up, but a decimals
  // mismatch would silently produce wrong USD, so refuse rather than guess.
  if (!same(p.token0, view.token0.address) || !same(p.token1, view.token1.address)) return null;

  const detail = b?.detail ?? null;
  const dec0 = view.token0.decimals;
  const dec1 = view.token1.decimals;
  const sp = BigInt(view.sqrtPriceX96);

  const t0Usd = detail ? (same(view.token0.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  const t1Usd = detail ? (same(view.token1.address, detail.token0.address) ? detail.priceUsd : detail.quotePriceUsd) : 0;
  // A position holds BOTH tokens and usdVal SUMS them, so one price is not a
  // valuation: pricing only the WETH half of an unpriced-memecoin pool would
  // report a precise dollar figure for half the money. Require both.
  const priced = t0Usd > 0 && t1Usd > 0;
  const partial = !priced && (t0Usd > 0 || t1Usd > 0);
  const usdVal = (a0: bigint, a1: bigint) => Number(formatUnits(a0, dec0)) * t0Usd + Number(formatUnits(a1, dec1)) * t1Usd;

  const { amount0, amount1 } = amountsForLiquidity(sp, sqrtRatioAtTick(p.tickLower), sqrtRatioAtTick(p.tickUpper), p.liquidity);
  const both = (a0: bigint, a1: bigint) => `${trim(a0, dec0)} ${view.token0.symbol} · ${trim(a1, dec1)} ${view.token1.symbol}`;
  const heldLabel = () => {
    const parts: string[] = [];
    if (amount0 > 0n) parts.push(`${trim(amount0, dec0)} ${view.token0.symbol}`);
    if (amount1 > 0n) parts.push(`${trim(amount1, dec1)} ${view.token1.symbol}`);
    return parts.length > 0 ? parts.join(" + ") : `0 ${view.token0.symbol}`;
  };

  const rangeLabel = rangeLabelFor(b, p.tickLower, p.tickUpper);

  return {
    priced,
    partial,
    valueUsd: priced ? usdVal(amount0, amount1) : 0,
    feesUsd: priced ? usdVal(p.fee0, p.fee1) : 0,
    inRange: view.currentTick >= p.tickLower && view.currentTick < p.tickUpper,
    rangeLabel,
    valueLabel: priced ? usd(usdVal(amount0, amount1)) : heldLabel(),
    valueTitle: both(amount0, amount1),
    feesLabel: priced ? usd(usdVal(p.fee0, p.fee1)) : both(p.fee0, p.fee1),
    feesTitle: both(p.fee0, p.fee1),
  };
}

export default function PortfolioPage() {
  const { ready, gate } = useTerminalGate();
  const { address: user } = useAccount();
  // Which action is in flight, so only its button shows "busy" — a single shared
  // pending flag made every pool's buttons flash "…" at once, which read as
  // "it's closing ALL my LP" when you only clicked one pool's Close all.
  const [active, setActive] = useState<string | null>(null);
  // Which grouped deposits are unfolded. Lifted here (not held per card) because
  // the table renders a group's member rows as SIBLING <tr>s in the same tbody —
  // they can't be children of the group row.
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const toggleGroup = useCallback(
    (key: string) =>
      setOpenGroups((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    [],
  );

  // --- enumerate the wallet's positions: count -> tokenIds -> positions() ----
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

  // Flat list of decoded positions. Everything downstream (fees, grouping) keys
  // off THIS order, so fees are attached before grouping — indexing a grouped
  // list into the flat fee array would mis-attribute every fee (and so decide
  // the wrong tokenIds for Collect all).
  const raw = (posReads ?? [])
    .map((r, i) => ({ id: ids[i], d: r.result as readonly unknown[] | undefined }))
    .filter((p): p is { id: bigint; d: readonly unknown[] } => p.id !== undefined && !!p.d);

  // unique (token0, token1, fee) triples -> factory.getPool
  const triples = new Map<string, { t0: Address; t1: Address; fee: number }>();
  for (const p of raw) {
    const t0 = p.d[2] as Address;
    const t1 = p.d[3] as Address;
    const fee = Number(p.d[4]);
    triples.set(tripleKey(t0, t1, fee), { t0, t1, fee });
  }
  const triplesArr = [...triples.values()];
  const { data: poolReads } = useReadContracts({
    contracts: triplesArr.map((t) => ({ address: V3_FACTORY, abi: FACTORY_ABI, functionName: "getPool" as const, args: [t.t0, t.t1, t.fee] })),
    query: { enabled: triplesArr.length > 0 },
  });
  const poolByTriple = new Map<string, Address>();
  triplesArr.forEach((t, i) => {
    const p = poolReads?.[i]?.result as Address | undefined;
    if (p && p.toLowerCase() !== ZERO) poolByTriple.set(tripleKey(t.t0, t.t1, t.fee), p.toLowerCase() as Address);
  });
  const pools = [...new Set(poolByTriple.values())];
  const poolsKey = pools.join(",");

  // Live unclaimed fees per position via a static `collect` (eth_call). CRITICAL:
  // must NOT batch through Multicall3 — collect() reverts isAuthorizedForToken when
  // msg.sender is the Multicall3 contract, so a batched read returns $0 for every
  // position. Read each UN-batched with the owner as `account`.
  const publicClient = usePublicClient({ chainId: robinhoodChain.id });
  const [feeMap, setFeeMap] = useState<Record<string, readonly [bigint, bigint]>>({});
  const [feesLoaded, setFeesLoaded] = useState(false);
  const [feeVer, setFeeVer] = useState(0);
  const refetchFees = useCallback(() => setFeeVer((v) => v + 1), []);
  const rawKey = raw.map((p) => String(p.id)).join(",");
  useEffect(() => {
    if (!user || !publicClient) {
      setFeeMap({});
      setFeesLoaded(true);
      return;
    }
    const ids = rawKey ? rawKey.split(",") : [];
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
    const iv = setInterval(() => setFeeVer((v) => v + 1), 60_000);
    return () => {
      live = false;
      clearInterval(iv);
    };
  }, [rawKey, user, publicClient, feeVer]);

  // --- per-pool detail + liquidity view, fetched in one batch ---------------
  const [bundles, setBundles] = useState<Record<string, Bundle>>({});
  // Prices and pool state drift, so re-pull the batch every minute (the fee
  // reads poll on their own). Read-only; nothing here signs anything.
  const [priceTick, setPriceTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setPriceTick((x) => x + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!poolsKey) return;
    const list = poolsKey.split(",");
    let live = true;
    (async () => {
      const entries = await Promise.all(
        list.map(async (pool) => {
          const [d, v] = await Promise.all([
            fetch(`/api/terminal/pool?pool=${pool}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
            fetch(`/api/terminal/liquidity?pool=${pool}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
          ]);
          return [pool, { detail: (d?.pool as PoolDetail) ?? null, view: (v?.histogram as PoolLiquidityView) ?? null }] as const;
        }),
      );
      // Settle every pool at once so the summary doesn't visibly ratchet upward.
      if (live) setBundles(Object.fromEntries(entries));
    })();
    return () => {
      live = false;
    };
  }, [poolsKey, priceTick]);

  // Router-routed claims need a one-time NFT operator approval (collectFees
  // reverts without it). `enabled` is gated on hasLpRouter so no extra read is
  // issued while the router does not exist. isApprovedForAll only: a per-tokenId
  // getApproved would cost one read per position to catch a case this UI never
  // creates, and its worst outcome is one redundant Approve.
  const { data: operatorApproved, refetch: refetchApproval } = useReadContract({
    address: NPM,
    abi: NPM_APPROVAL_ABI,
    functionName: "isApprovedForAll",
    args: user && hasLpRouter ? [user, lpRouter] : undefined,
    query: { enabled: hasLpRouter && !!user },
  });
  const approved = operatorApproved === true;

  // --- the one write: Collect (copied verbatim from PositionsPanel) ---------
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
    // fetches, which would add a read today's build never makes.
    if (hasLpRouter) refetchApproval();
  }, [refetchCount, refetchIds, refetchPos, refetchFees, refetchApproval]);

  useEffect(() => {
    if (collected) refreshAll();
  }, [collected, refreshAll]);

  // A mint elsewhere dispatches this so new positions show up at once.
  useEffect(() => {
    const onMinted = () => refreshAll();
    window.addEventListener("pp:minted", onMinted);
    return () => window.removeEventListener("pp:minted", onMinted);
  }, [refreshAll]);

  const collectIds = useCallback(
    (list: bigint[], key: string) => {
      if (!user || list.length === 0) return;
      setActive(key);
      const argsFor = (id: bigint) => ({ tokenId: id, recipient: user, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 }) as const;
      if (list.length === 1) {
        writeContract({ address: NPM, abi: NPM_ABI, functionName: "collect", args: [argsFor(list[0])] });
        return;
      }
      const calls = list.map((id) => encodeFunctionData({ abi: NPM_ABI, functionName: "collect", args: [argsFor(id)] }));
      writeContract({ address: NPM, abi: NPM_ABI, functionName: "multicall", args: [calls] });
    },
    [user, writeContract],
  );

  /**
   * Router-aware batch claim — what every "Collect all" now calls.
   *
   * Router-routed (WETH-paired) positions go through collectFeesMany, so a
   * batched claim is fee'd per position exactly like a single one. Previously
   * they were filtered OUT of every batch and the batch went to NPM.multicall,
   * which skipped the router and took no fee at all.
   *
   * A selection can only span both routes on the page-wide Collect all (a group
   * is one pool). The contract reverts NotWethPair if a non-WETH id is in the
   * array, so the two cannot share a transaction: the routed batch goes first
   * and the remainder needs a second click.
   */
  const collectPositions = useCallback(
    (list: Pos[], key: string) => {
      if (!user || list.length === 0) return;
      const routed = list.filter(routesThroughRouter);
      setActive(key);
      if (routed.length > 0) {
        if (!approved) {
          writeContract({ address: NPM, abi: NPM_APPROVAL_ABI, functionName: "setApprovalForAll", args: [lpRouter, true] });
          return;
        }
        writeContract({
          address: lpRouter,
          abi: LP_ROUTER_ABI,
          functionName: "collectFeesMany",
          args: [routed.slice(0, ROUTER_MAX_POSITIONS).map((p) => p.id)],
        });
        return;
      }
      collectIds(list.map((p) => p.id), key);
    },
    [user, approved, collectIds, writeContract],
  );

  // One position's claim. Router-routed positions go through the router's
  // `collectFees`, which has no batch entrypoint — hence one position per
  // transaction, and hence the Collect-all buttons above only ever carry the
  // NPM-routed ones. The first routed claim sends the one-time operator
  // approval instead; everything else falls through to collectIds untouched.
  const claimOne = useCallback(
    (p: Pos, key: string) => {
      if (!user) return;
      if (!routesThroughRouter(p)) {
        collectIds([p.id], key);
        return;
      }
      setActive(key);
      if (!approved) {
        writeContract({ address: NPM, abi: NPM_APPROVAL_ABI, functionName: "setApprovalForAll", args: [lpRouter, true] });
        return;
      }
      writeContract({ address: lpRouter, abi: LP_ROUTER_ABI, functionName: "collectFees", args: [p.id] });
    },
    [user, approved, collectIds, writeContract],
  );

  // Close (withdraw): decreaseLiquidity(all) + collect per position, batched into
  // one signature. amountMin=0 (an exit, not a swap — reliability over a slippage
  // revert that traps someone leaving); funds return as WETH + token. Same flow as
  // PositionsPanel on the pool page, so the two never behave differently.
  const closePositions = useCallback(
    (items: { id: bigint; liq: bigint }[], key: string) => {
      if (!user) return;
      const open = items.filter((it) => it.liq > 0n); // decreaseLiquidity reverts on 0
      if (open.length === 0) return;
      setActive(key);
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
      const argsFor = (id: bigint) => ({ tokenId: id, recipient: user, amount0Max: MAX_UINT128, amount1Max: MAX_UINT128 }) as const;
      const calls = open.flatMap(({ id, liq }) => [
        encodeFunctionData({ abi: NPM_ABI, functionName: "decreaseLiquidity", args: [{ tokenId: id, liquidity: liq, amount0Min: 0n, amount1Min: 0n, deadline }] }),
        encodeFunctionData({ abi: NPM_ABI, functionName: "collect", args: [argsFor(id)] }),
      ]);
      writeContract({ address: NPM, abi: NPM_ABI, functionName: "multicall", args: [calls] });
    },
    [user, writeContract],
  );

  if (!ready) return null;
  if (gate) return gate;

  // --- derive: attach fees, resolve pools, value, group ---------------------
  const positions: Pos[] = raw.map((p) => {
    const f = feeMap[String(p.id)];
    const token0 = p.d[2] as Address;
    const token1 = p.d[3] as Address;
    const fee = Number(p.d[4]);
    return {
      id: p.id,
      token0,
      token1,
      fee,
      tickLower: Number(p.d[5]),
      tickUpper: Number(p.d[6]),
      liquidity: p.d[7] as bigint,
      fee0: f?.[0] ?? 0n,
      fee1: f?.[1] ?? 0n,
      pool: poolByTriple.get(tripleKey(token0, token1, fee)),
    };
  });

  // Drop fully-burned NFTs (liquidity withdrawn, no fees left): counting them
  // would make "Positions" report every mint the wallet has ever made. A closed
  // position that still owes fees stays — it's money, and Collect still works.
  // Guarded on the fee reads having landed, or a closed-with-fees position would
  // vanish on first paint (fees still undefined => 0n) and pop back a beat later.
  const feesSettled = raw.length === 0 || feesLoaded;
  const openPositions = feesSettled ? positions.filter((p) => p.liquidity > 0n || p.fee0 > 0n || p.fee1 > 0n) : positions;

  // Positions whose (token0,token1,fee) didn't resolve to a pool can't be valued
  // or grouped; they're excluded from every number above, so say so.
  const unresolvedCount = openPositions.filter((p) => !p.pool).length;

  // Cluster each pool's positions into DEPOSITS before the burned-NFT filter: a
  // strategy deposit is identified by its run of consecutive token ids, so
  // dropping a withdrawn middle bin first would split one deposit into fragments
  // (see positionGroups.ts). Members are filtered for display afterwards.
  const byPoolAll = new Map<string, Pos[]>();
  for (const p of positions) {
    if (!p.pool) continue;
    byPoolAll.set(p.pool, [...(byPoolAll.get(p.pool) ?? []), p]);
  }
  const isOpen = (p: Pos) => !feesSettled || p.liquidity > 0n || p.fee0 > 0n || p.fee1 > 0n;
  // Both predicates are the pool band's, reused verbatim so a group's batch can
  // never disagree with the pool's. Every fee-bearing position is batchable now:
  // the router grew collectFeesMany, so routed positions no longer have to be
  // excluded from batches (excluding them was what silently skipped the fee).
  const batchableFee = (p: Pos) => p.fee0 > 0n || p.fee1 > 0n;
  const closable = (p: Pos) => p.liquidity > 0n;

  const groups = [...byPoolAll.entries()]
    .map(([pool, all]) => {
      const clusters = groupPositions(all)
        .map((c) => {
          const rows = c.members.filter(isOpen).map((p) => ({ p, m: measure(p, bundles[pool]) }));
          return { ...c, rows, valueUsd: rows.reduce((s, r) => s + (r.m?.valueUsd ?? 0), 0) };
        })
        .filter((c) => c.rows.length > 0)
        .sort((a, b) => b.valueUsd - a.valueUsd);
      const list = clusters.flatMap((c) => c.rows);
      return {
        pool: pool as Address,
        bundle: bundles[pool],
        clusters,
        list,
        valueUsd: list.reduce((s, r) => s + (r.m?.valueUsd ?? 0), 0),
        // Same `.some` gate as the value subtotal, deliberately: a pool with one
        // unpriced position still shows what IS priced rather than nothing.
        feesUsd: list.reduce((s, r) => s + (r.m?.feesUsd ?? 0), 0),
        priced: list.some((r) => r.m?.priced),
        feePos: list.filter((r) => batchableFee(r.p)).map((r) => r.p),
        closeItems: list.filter((r) => closable(r.p)).map((r) => ({ id: r.p.id, liq: r.p.liquidity })),
      };
    })
    .filter((g) => g.list.length > 0)
    .sort((a, b) => b.valueUsd - a.valueUsd);

  // Flat list of everything on screen, in display order — the totals below and
  // the grouped rendering therefore always describe the same set of positions.
  const rows = groups.flatMap((g) => g.list);

  // Totals. Claimable fees are NOT folded into portfolio value (that would
  // double-count them against the Claimable Fees tile).
  const totalUsd = rows.reduce((s, r) => s + (r.m?.valueUsd ?? 0), 0);
  const totalFeesUsd = rows.reduce((s, r) => s + (r.m?.feesUsd ?? 0), 0);
  // Half-priced positions (one token priced, the other not) are their own bucket:
  // they used to be valued on the priced half alone and folded into totalUsd as a
  // precise figure, while the note claimed nothing was missing.
  const partialCount = rows.filter((r) => !!r.m?.partial).length;
  const unpricedCount = rows.filter((r) => !r.m?.priced && !r.m?.partial).length;
  // Only positions that still hold liquidity can be earning, so a closed NFT
  // whose ticks happen to straddle spot is not counted as "in range".
  const inRangeCount = rows.filter((r) => r.p.liquidity > 0n && r.m?.inRange).length;
  const allFeePos = rows.filter((r) => r.p.fee0 > 0n || r.p.fee1 > 0n).map((r) => r.p);
  // Does anything on this page claim through the router? Drives the fee
  // disclosure and the Approve step. Always false while the router is undeployed.
  const anyRouted = rows.some((r) => routesThroughRouter(r.p));
  // Anything the totals can't account for gets said out loud rather than quietly
  // dropped (same standard as the rest of the page: no invented numbers).
  const excluded: string[] = [];
  if (unpricedCount > 0) excluded.push(`${unpricedCount} unpriced`);
  if (partialCount > 0) excluded.push(`${partialCount} with only one token priced`);
  if (unresolvedCount > 0) excluded.push(`${unresolvedCount} with an unresolved pool`);
  const totalNote = excluded.length > 0 ? `${excluded.join(", ")} (not counted)` : undefined;

  const enumerating = !!user && (count === undefined || (n > 0 && !posReads) || (triplesArr.length > 0 && !poolReads));
  const bundlesReady = pools.length > 0 && pools.every((p) => bundles[p] !== undefined);
  const statsLoading = enumerating || !bundlesReady || !feesSettled;
  // Hold the whole body until fees land too: until then a fully-withdrawn NFT
  // still looks like an open position, and it would render then disappear.
  const skeleton = enumerating || !feesSettled;

  /**
   * One position's presentation + handlers, built ONCE and spread into both the
   * table row and the phone card so the two renderings cannot drift. Null means
   * the pool's bundle hasn't landed yet (render a placeholder); the middle case
   * is a bundle that landed but couldn't be measured — don't invent a value, but
   * keep the position and its Collect reachable.
   */
  const entryFor = (pool: Address, p: Pos, m: Metrics | null): PositionProps | null => {
    const hasFees = p.fee0 > 0n || p.fee1 > 0n;
    const base = {
      pool,
      tokenId: p.id,
      closed: p.liquidity === 0n,
      hasFees,
      claim: routesThroughRouter(p) ? (approved ? ("router" as const) : ("approve" as const)) : undefined,
      pending: busy && (active === `collect:${p.id}` || active === `close:${p.id}`),
      onCollect: () => claimOne(p, `collect:${p.id}`),
      onClose: () => closePositions([{ id: p.id, liq: p.liquidity }], `close:${p.id}`),
    };
    if (m) {
      return { ...base, rangeLabel: m.rangeLabel, valueLabel: m.valueLabel, valueTitle: m.valueTitle, feesLabel: m.feesLabel, feesTitle: m.feesTitle, inRange: m.inRange };
    }
    if (bundles[pool] !== undefined) {
      return { ...base, rangeLabel: "Range unavailable", valueLabel: "-", feesLabel: hasFees ? "unclaimed" : "0", inRange: false };
    }
    return null;
  };

  /**
   * Folding a deposit into one line only pays off once it hides something: a
   * wrapper over two rows costs a click to reveal one extra row. Below this,
   * members render as plain rows exactly as they always have.
   */
  const MIN_GROUP = 3;

  type Cluster = (typeof groups)[number]["clusters"][number];
  type Member = { key: string; props: PositionProps | null };
  /** One line of a pool's block: a folded deposit, or a lone position. */
  type Entry = { kind: "position"; key: string; props: PositionProps | null } | { kind: "group"; key: string; group: GroupProps; members: Member[] };

  /**
   * A grouped deposit's summary line. The bars are the members' REAL per-bin
   * liquidity; the shape name is inferred from that profile (nothing on-chain
   * records which preset was picked), so it is only offered once every member is
   * measured, and falls back to a neutral "N bin spread" when the profile
   * doesn't clearly match a preset.
   */
  const groupPropsFor = (pool: Address, c: Cluster): GroupProps => {
    const members = c.rows.map((r) => r.p);
    const measured = c.rows.every((r) => r.m);
    const pricedAll = c.rows.every((r) => r.m?.priced);
    const feePos = members.filter(batchableFee);
    const closeItems = members.filter(closable).map((p) => ({ id: p.id, liq: p.liquidity }));
    const anyFees = members.some((p) => p.fee0 > 0n || p.fee1 > 0n);
    const feesUsd = c.rows.reduce((s, r) => s + (r.m?.feesUsd ?? 0), 0);
    const maxLiq = Math.max(...members.map((p) => Number(p.liquidity)), 0);
    const shape = measured && c.kind === "run" ? inferShape(members) : null;
    const bars: ProfileBar[] = measured
      ? c.rows.map((r) => ({ weight: maxLiq > 0 ? Number(r.p.liquidity) / maxLiq : 0, inRange: !!r.m?.inRange }))
      : [];
    return {
      pool,
      groupKey: c.key,
      title: c.kind === "stack" ? `${c.rows.length} adds at one range` : (shape ?? `${c.rows.length} bin spread`),
      titleHint:
        c.kind === "stack"
          ? "These positions cover the exact same price range. Separate deposits, folded together so the list stays readable."
          : "Minted together in one transaction (consecutive position ids). The shape is inferred from how liquidity is spread across the bins, not recorded on-chain.",
      bars,
      rangeLabel: rangeLabelFor(bundles[pool], c.tickLower, c.tickUpper),
      // A group's value is a SUM, so one unpriced member would make it a precise
      // figure for part of the money — same rule the summary tiles follow.
      valueLabel: pricedAll ? usd(c.valueUsd) : "-",
      valueTitle: pricedAll ? undefined : "Not every position in this group is priced. Expand to see them individually.",
      feesLabel: pricedAll ? usd(feesUsd) : anyFees ? "unclaimed" : "0",
      feesTitle: pricedAll ? undefined : "Expand to see each position's unclaimed fees.",
      memberCount: c.rows.length,
      // Only positions that still hold liquidity can be earning, so a closed NFT
      // straddling spot is not counted as in range (matches the summary tile).
      inRangeCount: c.rows.filter((r) => r.p.liquidity > 0n && r.m?.inRange).length,
      closedCount: c.rows.filter((r) => r.p.liquidity === 0n).length,
      expanded: openGroups.has(c.key),
      onToggle: () => toggleGroup(c.key),
      hasFees: feePos.length > 0,
      ...collectPlan(feePos),
      canClose: closeItems.length > 0,
      pending: busy && (active === `collect:group:${c.key}` || active === `close:group:${c.key}`),
      onCollectAll: () => collectPositions(feePos, `collect:group:${c.key}`),
      onCloseAll: () => closePositions(closeItems, `close:group:${c.key}`),
    };
  };

  // Same cell arithmetic as the band row: the Range column is display:none below
  // md, so a flat colSpan={6} here would invent a 6th column for the whole table
  // (and this is the normal cold load — the fee reads land before the pool
  // bundles do, so EVERY row is this branch at first).
  const placeholderRow = (key: string) => (
    <tr key={key} className="border-t border-[#F4F6F8]">
      <td colSpan={2} className="px-3 py-3.5">
        <Sk className="h-5 w-full rounded" />
      </td>
      <td className="hidden md:table-cell" />
      <td colSpan={3} />
    </tr>
  );

  // Each pool's band (subtotal + per-pool actions) and its position entries,
  // resolved once and consumed by both the table and the card list.
  const blocks = groups.map((g) => ({
    key: g.pool,
    band: {
      pool: g.pool,
      symbol0: g.bundle?.view?.token0.symbol ?? g.bundle?.detail?.token0.symbol,
      symbol1: g.bundle?.view?.token1.symbol ?? g.bundle?.detail?.token1.symbol,
      logo0: g.bundle?.detail?.token0.logo,
      logo1: g.bundle?.detail?.token1.logo,
      feeTier: g.bundle?.view?.fee ?? g.bundle?.detail?.feeTier,
      valueUsd: g.valueUsd,
      feesUsd: g.feesUsd,
      priced: g.priced,
      // The POOL's rate, not the wallet's: 24h pool fees over pool TVL. Null
      // (hidden) whenever it isn't derivable, never guessed.
      aprLabel: poolAprPct(g.bundle?.detail?.feesUsd, g.bundle?.detail?.tvlUsd),
      positionCount: g.list.length,
      ...collectPlan(g.feePos),
      closeCount: g.closeItems.length,
      pending: busy && (active === `collect:${g.pool}` || active === `close:${g.pool}`),
      onCollectAll: () => collectPositions(g.feePos, `collect:${g.pool}`),
      onCloseAll: () => closePositions(g.closeItems, `close:${g.pool}`),
    },
    // One entry per DEPOSIT: a folded group (with its members carried along for
    // the expanded state) or, for small clusters, the plain rows themselves.
    entries: g.clusters.flatMap((c): Entry[] =>
      c.rows.length < MIN_GROUP
        ? c.rows.map(({ p, m }) => ({ kind: "position" as const, key: String(p.id), props: entryFor(g.pool, p, m) }))
        : [
            {
              kind: "group" as const,
              key: c.key,
              group: groupPropsFor(g.pool, c),
              members: c.rows.map(({ p, m }) => ({ key: String(p.id), props: entryFor(g.pool, p, m) })),
            },
          ],
    ),
  }));

  return (
    <div className="min-h-screen bg-[#FFFFFF] px-4 py-6 sm:px-6">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[#1B3158]">Portfolio</h1>
          <p className="text-xs text-[#41464C]">Your Uniswap v3 liquidity across every pool</p>
        </div>
        {/* Same secondary-button style as the screener header, so back-nav reads
            as a real control instead of muted grey text on near-black. Gold is
            reserved for the forward/primary action. */}
        <Link
          href="/terminal"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#D5E0E7] bg-[#FFFFFF] px-4 py-2.5 text-xs font-semibold text-[#1B3158] transition-colors hover:border-amber-500 hover:bg-[#F4F6F8] hover:text-amber-500 active:scale-[0.98]"
        >
          <svg
            width={13}
            height={13}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          Screener
        </Link>
      </div>

      {!user ? (
        <p className="py-16 text-center text-sm text-[#41464C]">Connect your wallet (top right) to see your positions.</p>
      ) : skeleton ? (
        <div className="space-y-6">
          <Sk className="h-28 w-full rounded-2xl" />
          <div className="overflow-hidden rounded-xl border border-[#F4F6F8] bg-[#F4F6F8]">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 border-b border-[#F4F6F8] px-3 py-3.5 last:border-b-0">
                <Sk className="h-4 w-14 shrink-0" />
                <Sk className="h-5 w-20 shrink-0 rounded-md" />
                <Sk className="ml-auto h-4 w-20" />
                <Sk className="hidden h-4 w-16 sm:block" />
                <Sk className="h-6 w-16 shrink-0 rounded-md" />
              </div>
            ))}
          </div>
        </div>
      ) : groups.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-sm text-[#41464C]">No open positions yet.</p>
          <Link href="/terminal" className="mt-2 inline-block text-xs text-amber-400 hover:text-amber-300">
            Find a pool and add liquidity →
          </Link>
        </div>
      ) : (
        <>
          <PortfolioSummary
            totalUsd={totalUsd}
            feesUsd={totalFeesUsd}
            positionCount={rows.length}
            poolCount={groups.length}
            inRangeCount={inRangeCount}
            totalNote={totalNote}
            loading={statsLoading}
            collectCount={allFeePos.length}
            pending={busy && active === "collect:all"}
            onCollectAll={() => collectPositions(allFeePos, "collect:all")}
          />

          {anyRouted && (
            <p className="mt-2 text-[11px] leading-relaxed text-[#41464C]">
              {!approved ? "Claiming needs a one time approval first. " : ""}Claims go through the {SITE_NAME} fee router: {LP_ROUTER_FEE_BPS / 100}% of the WETH side of each claim, one
              position per transaction. Closing a position goes straight to Uniswap and is never charged.
            </p>
          )}

          {/* sm and up: one table, one <tbody> per pool. The band row's cells
              line up with the columns it subtotals. */}
          <div className="mt-6 hidden overflow-x-auto rounded-xl border border-[#F4F6F8] bg-[#F4F6F8] sm:block">
            <table className="w-full min-w-[560px] border-collapse text-sm">
              <thead>
                <tr className="bg-[#FFFFFF] text-[10px] uppercase tracking-[0.12em] text-[#41464C]">
                  <th className="whitespace-nowrap py-2.5 pl-3 pr-3 text-left font-semibold">Position</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-left font-semibold">Status</th>
                  <th className="hidden whitespace-nowrap px-3 py-2.5 text-left font-semibold md:table-cell">Range</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-semibold">Value</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-semibold" title="Fees this position has earned and not yet claimed">
                    Unclaimed
                  </th>
                  <th className="whitespace-nowrap py-2.5 pl-3 pr-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              {blocks.map((b) => (
                <tbody key={b.key}>
                  <PortfolioPoolBandRow {...b.band} />
                  {b.entries.map((e) =>
                    e.kind === "group" ? (
                      // The members are SIBLING <tr>s, not children: a <tbody>
                      // takes rows, so a group can't nest its own.
                      <Fragment key={e.key}>
                        <PortfolioGroupRow {...e.group} />
                        {e.group.expanded &&
                          e.members.map((mem) => (mem.props ? <PortfolioPositionRow key={mem.key} {...mem.props} /> : placeholderRow(mem.key)))}
                      </Fragment>
                    ) : e.props ? (
                      <PortfolioPositionRow key={e.key} {...e.props} />
                    ) : (
                      placeholderRow(e.key)
                    ),
                  )}
                </tbody>
              ))}
            </table>
          </div>

          {/* below sm: the same grouping, stacked — a six column table cannot
              fit a 390px screen without the page scrolling sideways. */}
          <div className="mt-5 space-y-5 sm:hidden">
            {blocks.map((b) => (
              <section key={b.key} className="space-y-2">
                <PortfolioPoolHeader {...b.band} />
                {b.entries.map((e) =>
                  e.kind === "group" ? (
                    <div key={e.key} className="space-y-2">
                      <PortfolioGroupCard {...e.group} />
                      {e.group.expanded && (
                        <div className="space-y-2 border-l border-[#F4F6F8] pl-2">
                          {e.members.map((mem) => (mem.props ? <PortfolioPositionCard key={mem.key} {...mem.props} /> : <Sk key={mem.key} className="h-36 rounded-xl" />))}
                        </div>
                      )}
                    </div>
                  ) : e.props ? (
                    <PortfolioPositionCard key={e.key} {...e.props} />
                  ) : (
                    <Sk key={e.key} className="h-36 rounded-xl" />
                  ),
                )}
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
