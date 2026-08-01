"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { encodeFunctionData, erc20Abi, formatUnits, maxUint256, parseUnits, type Address } from "viem";
import { useAccount, useBalance, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { robinhoodChain, WETH_ADDRESSES } from "@/lib/config";
import { NPM_ABI } from "@/lib/lp";
import type { PoolDetail, PoolLiquidityView } from "@/lib/terminal/providers/types";
import { computeMintAmounts, sidesForRange, withSlippageFloor } from "@/lib/terminal/mintMath";
import { computeStrategy, strategyPreview, type Shape } from "@/lib/terminal/strategy";
import { Sk } from "@/components/terminal/Skeleton";
import { fullRangeTicks, nearestUsableTick, priceToTick, tickToPrice } from "@/lib/terminal/v3math";

/** Canonical NonfungiblePositionManager on Robinhood (same for every v3 pool). */
const NPM = "0x73991a25c818bf1f1128deaab1492d45638de0d3" as Address;
const SLIPPAGE_BPS = 500; // 5% floor on amount*Min, matching the existing LP card
const WETH = WETH_ADDRESSES[robinhoodChain.id];
const ETH_GAS_RESERVE = 500_000_000_000_000n; // ~0.0005 ETH kept back for gas on "max"
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * Add-liquidity range picker (Phase 3b): drag two handles on the liquidity
 * histogram to set tickLower/tickUpper, snapped to the pool's tick spacing, with
 * min/max price inputs and a full-range toggle kept in lockstep. The deposit +
 * mint step (Phase 3c) plugs into the footer.
 *
 * Interaction pattern adapted from the reference terminal's limit-order drag:
 * pointer-capture (so moves keep landing on the handle off-container) + a linear
 * px<->value map — but on our own SVG (price on X), so no chart-lib API is needed.
 */

const W = 600;
const H = 150;

/** Plain editable decimal string with ~4 significant figures (no sci notation). */
function plain(n: number): string {
  if (!n || !isFinite(n)) return "0";
  if (n >= 1) return n.toFixed(n >= 1000 ? 2 : 4);
  const places = Math.min(18, Math.max(2, Math.ceil(-Math.log10(n)) + 3));
  return n.toFixed(places);
}

export default function AddLiquidityPanel({
  pool,
  detail,
  onClose,
}: {
  pool: string;
  detail?: PoolDetail | null;
  onClose: () => void;
}) {
  const [view, setView] = useState<PoolLiquidityView | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [lower, setLower] = useState<number | null>(null);
  const [upper, setUpper] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<"lower" | "upper" | null>(null);

  // Load the histogram. `initial` sets the default range + loading/error state;
  // later refreshes only update the pool state (sqrtPriceX96/bins) and preserve
  // the user's selected range — so the mint ratio stays fresh across the
  // approve->approve->mint gap (a minute+ on a 0.1s-block chain) without yanking
  // the handles the user placed.
  const loadHistogram = useCallback(
    (initial: boolean) => {
      if (initial) setState("loading");
      fetch(`/api/terminal/liquidity?pool=${pool}`)
        .then((r) => r.json())
        .then((j) => {
          if (j.error || !j.histogram?.bins?.length) {
            if (initial) setState("error");
            return;
          }
          const v: PoolLiquidityView = j.histogram;
          setView(v);
          if (initial) {
            const delta = Math.round(Math.log(1.15) / Math.log(1.0001));
            setLower(nearestUsableTick(v.currentTick - delta, v.tickSpacing));
            setUpper(nearestUsableTick(v.currentTick + delta, v.tickSpacing));
            setState("ok");
          }
        })
        .catch(() => {
          if (initial) setState("error");
        });
    },
    [pool],
  );

  useEffect(() => loadHistogram(true), [loadHistogram]);
  useEffect(() => {
    const id = setInterval(() => loadHistogram(false), 15_000);
    return () => clearInterval(id);
  }, [loadHistogram]);

  const geo = useMemo(() => {
    if (!view) return null;
    const bins = view.bins;
    const tMin = bins[0].tickLower;
    const tMax = bins[bins.length - 1].tickUpper;
    const span = tMax - tMin || 1;
    const xForTick = (t: number) => Math.max(0, Math.min(W, ((t - tMin) / span) * W));
    const tickForX = (x: number) => tMin + (x / W) * span;
    const vals = bins.map((b) => Number(BigInt(b.liquidity)));
    const maxL = Math.max(...vals, 1);
    const bw = W / bins.length;
    return { bins, tMin, tMax, xForTick, tickForX, maxL, bw };
  }, [view]);

  // deposit state (hooks must precede the early returns)
  const { address: user, isConnected } = useAccount();
  const [side, setSide] = useState<"token0" | "token1">("token0");
  const [amountStr, setAmountStr] = useState("");
  const [mode, setMode] = useState<"single" | Shape>("single");
  const [n, setN] = useState(8);
  // WETH-paired pools let the user deposit native ETH (wrapped inside the mint),
  // which is what most people hold and removes the WETH approval. Default on.
  const [payWithEth, setPayWithEth] = useState(true);
  const { data: ethBalData } = useBalance({ address: user, query: { enabled: !!user, refetchInterval: 15_000 } });
  // Show the range in market cap (memecoin-native) or per-token price.
  const [unit, setUnit] = useState<"price" | "mcap">("mcap");
  const t0 = view?.token0.address;
  const t1 = view?.token1.address;
  const { data: reads, refetch: refetchReads } = useReadContracts({
    contracts: [
      { address: t0, abi: erc20Abi, functionName: "balanceOf", args: user ? [user] : undefined },
      { address: t1, abi: erc20Abi, functionName: "balanceOf", args: user ? [user] : undefined },
      { address: t0, abi: erc20Abi, functionName: "allowance", args: user ? [user, NPM] : undefined },
      { address: t1, abi: erc20Abi, functionName: "allowance", args: user ? [user, NPM] : undefined },
    ],
    query: { enabled: !!user && !!t0 && !!t1, refetchInterval: 15_000 },
  });
  const { writeContract, data: hash, isPending, reset: resetWrite } = useWriteContract();
  const { isLoading: confirming, isSuccess: confirmed } = useWaitForTransactionReceipt({ hash });
  // when a tx confirms, re-read balances/allowances so the button advances
  useEffect(() => {
    if (confirmed) {
      refetchReads();
      resetWrite();
      loadHistogram(false); // refresh sqrtPriceX96 for the next action
      // Nudge PositionsPanel to re-read immediately so freshly-minted positions
      // appear at once instead of waiting for its 20s poll.
      window.dispatchEvent(new Event("pp:minted"));
    }
  }, [confirmed, refetchReads, resetWrite, loadHistogram]);

  if (state === "loading")
    return (
      <Shell onClose={onClose}>
        <div className="space-y-3">
          <Sk className="h-[170px] w-full rounded-xl" />
          <div className="grid grid-cols-2 gap-2">
            <Sk className="h-16 rounded-lg" />
            <Sk className="h-16 rounded-lg" />
          </div>
          <Sk className="h-10 w-full rounded-lg" />
        </div>
      </Shell>
    );
  if (state === "error" || !view || !geo || lower == null || upper == null)
    return <Shell onClose={onClose}><p className="py-10 text-center text-xs text-red-400">liquidity data unavailable</p></Shell>;

  const spacing = view.tickSpacing;
  // Pool's live liquidity profile (bins), fed to the "optimize" shape so YOUR
  // positions mirror where the pool's liquidity actually sits.
  const profile = geo.bins.map((b) => ({ tickLower: b.tickLower, tickUpper: b.tickUpper, liquidity: Number(BigInt(b.liquidity)) }));
  const dec0 = view.token0.decimals;
  const dec1 = view.token1.decimals;
  // Native-ETH deposit: which side is WETH, and whether the user is paying ETH.
  const wethIsToken0 = same(view.token0.address, WETH);
  const wethIsToken1 = same(view.token1.address, WETH);
  const wethPaired = wethIsToken0 || wethIsToken1;
  const payEth = wethPaired && payWithEth;
  const ethBal = ethBalData?.value ?? 0n;
  const minPrice = tickToPrice(lower, dec0, dec1); // token1 per token0 (internal, exact)
  const maxPrice = tickToPrice(upper, dec0, dec1);

  // Display in USD when we know on-chain token0's USD price. GT's base/quote are
  // NOT the on-chain token0/1 order, so match by address: token0's USD is the
  // GT base price if addresses match, else the quote price. usdMult = USD/token1.
  const token0Usd = detail
    ? view.token0.address.toLowerCase() === detail.token0.address.toLowerCase()
      ? detail.priceUsd
      : detail.quotePriceUsd
    : 0;
  const usdMult = token0Usd && view.currentPrice ? token0Usd / view.currentPrice : 0;
  const denomLabel = usdMult ? `USD per ${view.token0.symbol}` : `${view.token1.symbol} per ${view.token0.symbol}`;
  const toDisp = (wethPrice: number) => (usdMult ? wethPrice * usdMult : wethPrice);
  const fromDisp = (dispVal: number) => (usdMult ? dispVal / usdMult : dispVal);
  const fmtDisp = (wethPrice: number) => (usdMult ? `$${plain(toDisp(wethPrice))}` : plain(wethPrice));

  // Market cap = (USD per token0) * token0 supply. Valid only when token0 IS the
  // pool's base token, so detail.mcapUsd is token0's cap; then mcap is a linear
  // rescale of price and the picker can show either unit.
  const isBaseToken0 = !!detail && same(view.token0.address, detail.token0.address);
  const supply = isBaseToken0 && detail?.mcapUsd && token0Usd > 0 ? detail.mcapUsd / token0Usd : 0;
  const canMcap = supply > 0;
  const showMcap = unit === "mcap" && canMcap;
  const compactNum = (v: number): string => {
    const a = Math.abs(v);
    if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
    if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
    return v.toFixed(v >= 1 ? 0 : 2);
  };
  const mcapAt = (wethPrice: number) => toDisp(wethPrice) * supply;
  const dispVal = (wethPrice: number) => (showMcap ? compactNum(mcapAt(wethPrice)) : plain(toDisp(wethPrice)));
  const fmtHeadline = (wethPrice: number) => (showMcap ? `$${compactNum(mcapAt(wethPrice))}` : fmtDisp(wethPrice));

  // deposit amounts: which token(s) the range needs, and the auto-filled pairing
  const rangeSide = sidesForRange(view.currentTick, lower, upper);
  const effSide = rangeSide === "both" ? side : rangeSide;
  const inDec = effSide === "token0" ? dec0 : dec1;
  let inputRaw = 0n;
  try {
    inputRaw = amountStr ? parseUnits(amountStr, inDec) : 0n;
  } catch {
    /* mid-typing */
  }
  const mint = computeMintAmounts({ tickLower: lower, tickUpper: upper, sqrtPriceX96: BigInt(view.sqrtPriceX96), inputSide: effSide, inputRaw });
  // Strategy mode splits the range into N weighted positions; single mode is one.
  const strat =
    mode === "single"
      ? null
      : computeStrategy({
          tickLower: lower,
          tickUpper: upper,
          tickSpacing: spacing,
          currentTick: view.currentTick,
          sqrtPriceX96: BigInt(view.sqrtPriceX96),
          shape: mode,
          n,
          inputSide: effSide,
          inputRaw,
          profile,
        });
  const amount0Desired = strat ? strat.total0 : mint.amount0;
  const amount1Desired = strat ? strat.total1 : mint.amount1;
  const trimAmt = (raw: bigint, dec: number) => {
    const v = Number(formatUnits(raw, dec));
    return v === 0 ? "0" : v < 1e-6 ? v.toExponential(3) : v.toLocaleString(undefined, { maximumSignificantDigits: 6 });
  };
  const disp0 = effSide === "token0" ? amountStr : trimAmt(amount0Desired, dec0);
  const disp1 = effSide === "token1" ? amountStr : trimAmt(amount1Desired, dec1);
  const bal0 = (reads?.[0]?.result as bigint | undefined) ?? 0n;
  const bal1 = (reads?.[1]?.result as bigint | undefined) ?? 0n;
  const allow0 = (reads?.[2]?.result as bigint | undefined) ?? 0n;
  const allow1 = (reads?.[3]?.result as bigint | undefined) ?? 0n;
  const badRatio = inputRaw > 0n && (strat ? !strat.ok : !mint.roundTripOk);
  // Paying ETH for the WETH side needs no ERC-20 approval on that side.
  const needApprove0 = amount0Desired > 0n && allow0 < amount0Desired && !(payEth && wethIsToken0);
  const needApprove1 = amount1Desired > 0n && allow1 < amount1Desired && !(payEth && wethIsToken1);
  // Balance check: the WETH side is covered by the ETH balance when paying ETH.
  const eff0Bal = payEth && wethIsToken0 ? ethBal : bal0;
  const eff1Bal = payEth && wethIsToken1 ? ethBal : bal1;
  const balReady = !!reads && (!payEth || ethBalData !== undefined);
  const insufficient = balReady && (amount0Desired > eff0Bal || amount1Desired > eff1Bal);
  const hasAmount = amount0Desired + amount1Desired > 0n;
  const busy = isPending || confirming;

  const approve = (token: Address) =>
    writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [NPM, maxUint256] });
  const doMint = () => {
    if (!user) return;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
    const params = (tl: number, tu: number, a0: bigint, a1: bigint) => ({
      token0: view.token0.address,
      token1: view.token1.address,
      fee: view.fee,
      tickLower: tl,
      tickUpper: tu,
      amount0Desired: a0,
      amount1Desired: a1,
      amount0Min: withSlippageFloor(a0, SLIPPAGE_BPS),
      amount1Min: withSlippageFloor(a1, SLIPPAGE_BPS),
      recipient: user,
      deadline,
    });
    const mintData = (tl: number, tu: number, a0: bigint, a1: bigint) =>
      encodeFunctionData({ abi: NPM_ABI, functionName: "mint", args: [params(tl, tu, a0, a1)] });
    const calls = strat
      ? strat.mints.map((m) => mintData(m.tickLower, m.tickUpper, m.amount0, m.amount1))
      : [mintData(lower, upper, amount0Desired, amount1Desired)];

    if (payEth) {
      // Send the WETH-side amount as native ETH; the NPM wraps it inside each mint
      // (periphery `pay()` path) and refundETH returns any unused dust. Only the
      // launched token needed an ERC-20 approval.
      const value = wethIsToken0 ? amount0Desired : amount1Desired;
      const refund = encodeFunctionData({ abi: NPM_ABI, functionName: "refundETH" });
      writeContract({ address: NPM, abi: NPM_ABI, functionName: "multicall", args: [[...calls, refund]], value });
      return;
    }
    if (strat) {
      // N positions in one tx: NPM.multicall dispatches each mint against the
      // single approval (delegatecall preserves msg.sender — verified live).
      writeContract({ address: NPM, abi: NPM_ABI, functionName: "multicall", args: [calls] });
      return;
    }
    writeContract({ address: NPM, abi: NPM_ABI, functionName: "mint", args: [params(lower, upper, amount0Desired, amount1Desired)] });
  };

  // pointer-capture drag: the captured handle keeps receiving move/up events.
  const onHandleDown = (which: "lower" | "upper") => (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    dragRef.current = which;
  };
  const onHandleMove = (which: "lower" | "upper") => (e: React.PointerEvent) => {
    if (dragRef.current !== which || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const vbX = Math.max(0, Math.min(W, ((e.clientX - rect.left) / rect.width) * W));
    const tick = nearestUsableTick(geo.tickForX(vbX), spacing);
    if (which === "lower") setLower(Math.min(tick, upper - spacing));
    else setUpper(Math.max(tick, lower + spacing));
  };
  const onHandleUp = (e: React.PointerEvent) => {
    (e.target as Element).releasePointerCapture(e.pointerId);
    dragRef.current = null;
  };

  // Parse a typed value, accepting k/m/b suffixes (for market caps like "2.3m").
  const parseNum = (raw: string): number => {
    const m = raw.replace(/[$,\s]/g, "").match(/^([\d.]+)\s*([kmb])?$/i);
    if (!m) return NaN;
    const mult = ({ k: 1e3, m: 1e6, b: 1e9 } as Record<string, number>)[(m[2] || "").toLowerCase()] ?? 1;
    return parseFloat(m[1]) * mult;
  };
  const setFromValue = (which: "lower" | "upper", raw: string) => {
    const v = parseNum(raw);
    if (!isFinite(v) || v <= 0) return;
    // In mcap mode divide by supply to get USD-per-token0; price mode is already it.
    const wethPrice = fromDisp(showMcap ? v / supply : v);
    const tick = nearestUsableTick(priceToTick(wethPrice, dec0, dec1), spacing);
    if (which === "lower") setLower(Math.min(tick, upper - spacing));
    else setUpper(Math.max(tick, lower + spacing));
  };
  const step = (which: "lower" | "upper", pct: number) => {
    const base = which === "lower" ? minPrice : maxPrice;
    const tick = nearestUsableTick(priceToTick(base * (1 + pct), dec0, dec1), spacing);
    if (which === "lower") setLower(Math.min(tick, upper - spacing));
    else setUpper(Math.max(tick, lower + spacing));
  };
  const setFullRange = () => {
    const fr = fullRangeTicks(spacing);
    setLower(fr.lower);
    setUpper(fr.upper);
  };

  const xLo = geo.xForTick(lower);
  const xHi = geo.xForTick(upper);
  const xCur = geo.xForTick(view.currentTick);

  // Shape-only preview of how the chosen strategy spreads YOUR liquidity across
  // the range (amber overlay). Null for single/"one position". Renders before a
  // deposit is entered, so switching Spot/Curve/Bid-Ask visibly morphs the shape.
  const preview = mode === "single" ? null : strategyPreview({ tickLower: lower, tickUpper: upper, tickSpacing: spacing, currentTick: view.currentTick, shape: mode, n, profile });

  return (
    <Shell onClose={onClose}>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full touch-none select-none" style={{ height: 170 }} preserveAspectRatio="none">
        {/* bars */}
        {geo.bins.map((b, i) => {
          const h = Math.max(0, (Number(BigInt(b.liquidity)) / geo.maxL) * (H - 4));
          // Highlight by x-center vs the handle x-positions so the bright/dim
          // edge lands exactly at the handle line (not up to a bar off).
          const cx = i * geo.bw + geo.bw / 2;
          const inRange = cx >= Math.min(xLo, xHi) && cx <= Math.max(xLo, xHi);
          // Normally the pool bars are colored by side (green token1 / amber
          // token0). While a strategy shape is previewed, recolor them to a single
          // calm neutral so the amber overlay reads cleanly instead of fighting a
          // muddy green/olive backdrop — the silhouette still shows where the
          // pool's liquidity sits.
          const fill = preview ? "#57534E" : b.side === "token1" ? "#34D399" : b.side === "token0" ? "#FBBF24" : "#E8E1DF";
          const op = preview ? (inRange ? 0.3 : 0.22) : inRange ? 0.9 : 0.28;
          return <rect key={i} x={i * geo.bw} y={H - h} width={Math.max(0.5, geo.bw - 0.4)} height={h} fill={fill} opacity={op} />;
        })}
        {/* selected band */}
        <rect x={Math.min(xLo, xHi)} y={0} width={Math.abs(xHi - xLo)} height={H} fill="#E8E1DF" opacity={0.06} />
        {/* strategy shape overlay: YOUR liquidity distribution across N positions */}
        {preview?.map((c, i) => {
          const x0 = geo.xForTick(c.tickLower);
          const x1 = geo.xForTick(c.tickUpper);
          const bh = Math.max(2, c.weight * (H - 10));
          return <rect key={`pv${i}`} x={x0 + 0.4} y={H - bh} width={Math.max(1, x1 - x0 - 0.8)} height={bh} fill="#F59E0B" opacity={0.9} rx={0.5} />;
        })}
        {/* current price */}
        <line x1={xCur} y1={0} x2={xCur} y2={H} stroke="#E8E1DF" strokeWidth={1} strokeDasharray="3 2" opacity={0.5} />
        {/* handles (wide invisible hit area + visible grip) */}
        {(["lower", "upper"] as const).map((which) => {
          const x = which === "lower" ? xLo : xHi;
          return (
            <g key={which} style={{ cursor: "ew-resize" }} onPointerDown={onHandleDown(which)} onPointerMove={onHandleMove(which)} onPointerUp={onHandleUp} onPointerCancel={onHandleUp}>
              <rect x={x - 8} y={0} width={16} height={H} fill="transparent" />
              <line x1={x} y1={0} x2={x} y2={H} stroke="#F59E0B" strokeWidth={1.5} />
              <rect x={x - 3} y={H / 2 - 10} width={6} height={20} rx={1.5} fill="#F59E0B" />
            </g>
          );
        })}
      </svg>

      {/* min / max inputs */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {(["lower", "upper"] as const).map((which) => (
          <div key={which} className="rounded-lg border border-[#352a1f] bg-[#221F1E] p-2">
            <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wide text-[#78716C]">
              <span>{which === "lower" ? "Min" : "Max"} {showMcap ? "mcap" : "price"}</span>
              <span className="flex gap-1">
                <button onClick={() => step(which, -0.01)} className="rounded bg-[#241c14] px-1 leading-none hover:text-[#E8E1DF]">−</button>
                <button onClick={() => step(which, 0.01)} className="rounded bg-[#241c14] px-1 leading-none hover:text-[#E8E1DF]">+</button>
              </span>
            </div>
            <div className="flex items-center">
              {usdMult ? <span className="text-sm text-[#78716C]">$</span> : null}
              <input
                key={`${which}-${which === "lower" ? lower : upper}-${unit}`}
                defaultValue={dispVal(which === "lower" ? minPrice : maxPrice)}
                inputMode="decimal"
                onBlur={(e) => setFromValue(which, e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && setFromValue(which, (e.target as HTMLInputElement).value)}
                className="w-full bg-transparent font-mono text-lg font-bold tabular-nums text-[#E8E1DF] outline-none"
              />
            </div>
            <div className="text-[10px] text-[#57534E]">{showMcap ? `market cap · ${view.token0.symbol}` : denomLabel}</div>
          </div>
        ))}
      </div>

      <div className="mt-2 flex items-center justify-between text-[11px]">
        <div className="flex items-center gap-2">
          <button onClick={setFullRange} className="rounded-md border border-[#352a1f] px-2 py-1 text-[#A8A29E] hover:text-[#E8E1DF]">Full range</button>
          {canMcap && (
            <div className="flex overflow-hidden rounded-md border border-[#352a1f]">
              {(["mcap", "price"] as const).map((u) => (
                <button
                  key={u}
                  onClick={() => setUnit(u)}
                  className={`px-1.5 py-1 text-[10px] font-semibold transition-colors ${unit === u ? "bg-amber-500 text-[#0C0A09]" : "text-[#78716C] hover:text-[#A8A29E]"}`}
                >
                  {u === "mcap" ? "MCap" : "Price"}
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="text-[#78716C]">
          current <span className="font-mono text-[#E8E1DF]">{fmtHeadline(view.currentPrice)}</span>
        </span>
      </div>

      {/* deposit amounts */}
      <div className="mt-3 space-y-2 border-t border-[#2a2119] pt-3">
        {/* strategy shape: single position, or split across N weighted positions */}
        <div className="flex flex-wrap items-center gap-1">
          {(["single", "spot", "curve", "bidask", "optimize"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              title={m === "spot" ? "Uniform across the range" : m === "curve" ? "Concentrated at the current price" : m === "bidask" ? "Weighted to the range edges" : m === "optimize" ? "Mirrors the pool's live liquidity" : "One position"}
              className={`rounded-md px-2 py-1 text-[10px] font-semibold transition-colors ${
                mode === m ? "bg-amber-500 text-[#0C0A09]" : "bg-[#241c14] text-[#A8A29E] hover:text-[#E8E1DF]"
              }`}
            >
              {m === "single" ? "Single" : m === "spot" ? "Spot" : m === "curve" ? "Curve" : m === "bidask" ? "Bid-Ask" : "Optimize"}
            </button>
          ))}
          {strat && (
            <span className="ml-auto flex items-center gap-1.5 text-[11px] text-[#A8A29E]">
              <button onClick={() => setN((v) => Math.max(2, v - 1))} className="rounded bg-[#241c14] px-1.5 leading-none hover:text-[#E8E1DF]">−</button>
              <span className="font-mono tabular-nums">{strat.capacity}</span>
              <button onClick={() => setN((v) => Math.min(15, v + 1))} className="rounded bg-[#241c14] px-1.5 leading-none hover:text-[#E8E1DF]">+</button>
              <span className="text-[#78716C]">positions</span>
            </span>
          )}
        </div>
        {mode !== "single" && (
          <div className="text-[10px] text-[#78716C]">
            {mode === "spot"
              ? "Spot: liquidity spread evenly across your whole range."
              : mode === "curve"
                ? "Curve: concentrated near the current price — more fees while price stays put, tighter risk."
                : mode === "bidask"
                  ? "Bid-Ask: weighted to the range edges — for pairs you expect to swing or mean-revert."
                  : "Optimize: mirrors the pool's live liquidity, so your deposit sits where the market's is."}
          </div>
        )}
        {strat && n > strat.capacity && (
          <div className="text-[10px] text-[#78716C]">range fits {strat.capacity} · widen it for more positions</div>
        )}
        {strat && n <= strat.capacity && inputRaw === 0n && (
          <div className="text-[10px] text-[#78716C]">enter a deposit to fund {strat.capacity} positions</div>
        )}
        <div className="text-[10px] uppercase tracking-wide text-[#78716C]">Deposit</div>
        {(["token0", "token1"] as const).map((tk) => {
          const meta = tk === "token0" ? view.token0 : view.token1;
          const disp = tk === "token0" ? disp0 : disp1;
          const d = tk === "token0" ? dec0 : dec1;
          const disabled = rangeSide !== "both" && rangeSide !== tk;
          const isWethSide = wethPaired && ((tk === "token0" && wethIsToken0) || (tk === "token1" && wethIsToken1));
          const useEthHere = isWethSide && payEth;
          const shownBal = useEthHere ? ethBal : tk === "token0" ? bal0 : bal1;
          // "max" on the ETH side keeps a little back for gas (you can't spend it all).
          const maxRaw = useEthHere ? (ethBal > ETH_GAS_RESERVE ? ethBal - ETH_GAS_RESERVE : 0n) : shownBal;
          return (
            <div key={tk} className={`rounded-lg border border-[#352a1f] bg-[#221F1E] p-2 ${disabled ? "opacity-40" : ""}`}>
              <div className="flex items-center gap-2">
                <input
                  disabled={disabled}
                  value={disabled ? "0" : disp}
                  inputMode="decimal"
                  placeholder="0.0"
                  onChange={(e) => {
                    setSide(tk);
                    setAmountStr(e.target.value);
                  }}
                  className="min-w-0 flex-1 bg-transparent font-mono text-base tabular-nums text-[#E8E1DF] outline-none"
                />
                {isWethSide ? (
                  <button
                    onClick={() => setPayWithEth((v) => !v)}
                    title="Deposit native ETH (wrapped in the tx, no approval) or wrapped WETH"
                    className="shrink-0 rounded bg-[#241c14] px-1.5 py-0.5 text-sm font-medium text-[#E8E1DF] transition-colors hover:bg-[#2e251b]"
                  >
                    {useEthHere ? "ETH" : "WETH"} <span className="text-[9px] text-[#78716C]">⇄</span>
                  </button>
                ) : (
                  <span className="shrink-0 text-sm font-medium text-[#E8E1DF]">{meta.symbol}</span>
                )}
              </div>
              {isConnected && !disabled && (
                <div className="mt-0.5 flex justify-end gap-1 text-[10px] text-[#78716C]">
                  <span>bal {trimAmt(shownBal, d)}</span>
                  <button onClick={() => { setSide(tk); setAmountStr(formatUnits(maxRaw, d)); }} className="text-amber-400/80 hover:text-amber-300">max</button>
                </div>
              )}
            </div>
          );
        })}

        {badRatio && <div className="text-[10px] text-red-400">ratio check failed — adjust the range or amount</div>}
        {confirmed && <div className="text-center text-[10px] text-emerald-400">position minted ✓</div>}

        {!isConnected ? (
          <div className="rounded-lg border border-[#2a2119] py-2 text-center text-[11px] text-[#78716C]">Connect your wallet (top right) to deposit</div>
        ) : !hasAmount ? (
          <button disabled className="w-full cursor-not-allowed rounded-lg bg-[#1e1810] py-2 text-xs font-semibold text-[#57534E]">Enter an amount</button>
        ) : badRatio ? (
          <button disabled className="w-full cursor-not-allowed rounded-lg bg-[#1e1810] py-2 text-xs font-semibold text-[#57534E]">Adjust range or amount</button>
        ) : insufficient ? (
          <button disabled className="w-full cursor-not-allowed rounded-lg bg-[#1e1810] py-2 text-xs font-semibold text-[#57534E]">Insufficient balance</button>
        ) : needApprove0 ? (
          <button onClick={() => approve(view.token0.address)} disabled={busy} className="w-full rounded-lg bg-amber-500 py-2 text-xs font-semibold text-[#0C0A09] transition-colors hover:bg-amber-400 disabled:opacity-60">
            {busy ? "Approving…" : `Approve ${view.token0.symbol}`}
          </button>
        ) : needApprove1 ? (
          <button onClick={() => approve(view.token1.address)} disabled={busy} className="w-full rounded-lg bg-amber-500 py-2 text-xs font-semibold text-[#0C0A09] transition-colors hover:bg-amber-400 disabled:opacity-60">
            {busy ? "Approving…" : `Approve ${view.token1.symbol}`}
          </button>
        ) : (
          <button onClick={doMint} disabled={busy || badRatio} className="w-full rounded-lg bg-amber-500 py-2 text-xs font-semibold text-[#0C0A09] transition-colors hover:bg-amber-400 disabled:opacity-60">
            {busy ? "Confirming…" : strat ? `Add ${strat.binCount} positions` : "Add Liquidity"}
          </button>
        )}
        <div className="text-center text-[10px] text-[#57534E]">
          {strat ? `${hasAmount ? strat.binCount : strat.capacity} positions in one tx · ` : ""}{SLIPPAGE_BPS / 100}% slippage · you sign in your wallet
          {payEth ? " · ETH wrapped in-tx, no WETH approval" : ""}
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="rounded-2xl border border-amber-500/20 bg-[#17130f] p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-bold text-[#E8E1DF]">Add liquidity · select range</span>
        <button onClick={onClose} className="text-base text-[#78716C] hover:text-[#E8E1DF]">✕</button>
      </div>
      {children}
    </div>
  );
}
