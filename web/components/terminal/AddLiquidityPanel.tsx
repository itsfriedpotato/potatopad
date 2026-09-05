"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { encodeFunctionData, erc20Abi, formatUnits, maxUint256, parseUnits, type Address } from "viem";
import { useAccount, useBalance, useReadContracts, useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import { robinhoodChain, WETH_ADDRESSES } from "@/lib/config";
import { NPM_ABI } from "@/lib/lp";
import type { PoolDetail, PoolLiquidityView } from "@/lib/terminal/providers/types";
import { computeMintAmounts, sidesForRange, withSlippageFloor } from "@/lib/terminal/mintMath";
import { computeStrategy, strategyPreview, type Shape } from "@/lib/terminal/strategy";
import { applyRouterFee, hasLpRouter, lpRouter, LP_ROUTER_ABI, ROUTER_MAX_POSITIONS, type MintPos } from "@/lib/terminal/lpRouter";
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

/**
 * Make a typed/pasted deposit amount parseable by parseUnits WITHOUT changing its
 * value. Strips "$" and whitespace, expands scientific notation, and removes
 * thousands separators only when the string is unambiguously grouped
 * ("1,234,560") — a bare "0,5" is a decimal comma in some locales, so it must
 * keep failing safe (parseUnits throws -> amount 0) rather than silently
 * becoming 5. Anything it can't normalize is returned untouched, i.e. unchanged
 * fail-safe behaviour.
 */
function sanitizeAmount(input: string): string {
  let s = input.replace(/[$\s]/g, "");
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  const m = /^([+-]?)(\d*)(?:\.(\d*))?[eE]([+-]?\d+)$/.exec(s);
  if (!m) return s;
  const sign = m[1] ?? "";
  const ints = m[2] ?? "";
  const fracs = m[3] ?? "";
  const exp = Number(m[4]);
  const digits = `${ints}${fracs}`;
  // |exp| > 100 would build a megabyte of zeros for a value no pool can hold;
  // leave it unparseable instead.
  if (!digits || !Number.isFinite(exp) || Math.abs(exp) > 100) return s;
  const point = ints.length + exp;
  const out =
    point <= 0
      ? `0.${"0".repeat(-point)}${digits}`
      : point >= digits.length
        ? `${digits}${"0".repeat(point - digits.length)}`
        : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return `${sign}${out}`;
}

/**
 * Inverse of applyRouterFee: the smallest gross amount whose post-fee remainder
 * still covers `net`, rounded UP. The router computes its cut with floor division
 * off the gross it is handed, so rounding down here would leave the deployed side
 * a wei short — which the contract rejects (AmountMismatch on the multi-adds) or
 * the NPM catches on amount*Min.
 */
function grossUpRouterFee(net: bigint, feeBps: number): bigint {
  if (net <= 0n || feeBps <= 0) return net > 0n ? net : 0n;
  const denom = 10_000n - BigInt(feeBps);
  return (net * 10_000n + denom - 1n) / denom;
}

/** Plain editable decimal string with ~4 significant figures (no sci notation). */
function plain(n: number): string {
  if (!n || !isFinite(n)) return "0";
  if (n >= 1e15) return "∞"; // full-range extremes are ~1e41 — show ∞, not a 40-digit number
  if (n >= 1) return n.toFixed(n >= 1000 ? 2 : 4);
  const places = Math.min(18, Math.max(2, Math.ceil(-Math.log10(n)) + 3));
  return n.toFixed(places);
}

export default function AddLiquidityPanel({
  pool,
  detail,
  onClose,
  onRangeChange,
  externalRange,
  onSwap,
}: {
  pool: string;
  detail?: PoolDetail | null;
  onClose: () => void;
  /**
   * Report the selected range in the CHART's price unit (quote per base =
   * token1 per token0, GT ordering) so the pool page can draw min/max lines.
   * Pass a stable setter (never an inline arrow) — this feeds an effect's deps.
   * DISPLAY ONLY: never used for mint amounts.
   */
  onRangeChange?: (range: { min: number; max: number } | null) => void;
  /**
   * Range produced by DRAGGING the gold lines on the chart, in the SAME chart
   * price unit onRangeChange emits. When it changes to a value that isn't an echo
   * of our own last emit, we invert it back to ticks (snapped) and move the
   * handles — the chart→panel half of the two-way binding. DISPLAY/RANGE ONLY:
   * only lower/upper are touched, never the mint amounts.
   */
  externalRange?: { min: number; max: number } | null;
  /** Open the Ape/swap entry from the "Swap" tab affordance (page-owned modal). */
  onSwap?: () => void;
}) {
  const [view, setView] = useState<PoolLiquidityView | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const [lower, setLower] = useState<number | null>(null);
  const [upper, setUpper] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<"lower" | "upper" | null>(null);
  // The zoom-to-selection domain is frozen for the duration of a handle drag, so
  // the bars don't slide under the pointer while you're aiming; it re-fits on
  // release. `dragging` is state (not just the ref) so geo re-computes on release.
  const [dragging, setDragging] = useState(false);
  const frozenDomainRef = useRef<{ lo: number; hi: number } | null>(null);
  // Last {min,max} we emitted via onRangeChange (chart price unit). An incoming
  // externalRange matching this within a tiny relative epsilon is the chart
  // echoing our own value back, not a user drag — ignore it, or panel→chart→panel
  // loops forever.
  const lastEmitRef = useRef<{ min: number; max: number } | null>(null);
  // Identity of the last externalRange object we consumed, so a re-render that
  // passes the same drag object (e.g. an unrelated dep changed) isn't reapplied.
  const lastExtRef = useRef<{ min: number; max: number } | null>(null);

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
    const binMin = bins[0].tickLower;
    const binMax = bins[bins.length - 1].tickUpper;
    const cur = view.currentTick;
    const CAP = 30_000; // ~1.0001^30000 ≈ 20x price — the widest we ever show

    // ZOOM TO THE SELECTION (Meteora-style): the visible domain follows the chosen
    // range plus ~60% margin each side, so a tight range zooms IN and a wide one
    // zooms out — instead of always showing the pool's whole bin spread. Always
    // keeps the current price in frame, never narrower than a few tick spacings,
    // and hard-capped at CAP so a Full-range pick can't run the axis to ~1e41.
    // DISPLAY ONLY: mint still uses the raw lower/upper ticks.
    const fit = (): { lo: number; hi: number } => {
      if (lower == null || upper == null) {
        const pad = (binMax - binMin || 1) * 0.3;
        return { lo: Math.max(binMin - pad, cur - CAP), hi: Math.min(binMax + pad, cur + CAP) };
      }
      const selSpan = Math.max(upper - lower, view.tickSpacing * 8);
      const margin = selSpan * 0.6;
      let lo = lower - margin;
      let hi = upper + margin;
      // keep spot visible even when the range sits entirely to one side
      lo = Math.min(lo, cur - selSpan * 0.15);
      hi = Math.max(hi, cur + selSpan * 0.15);
      return { lo: Math.max(lo, cur - CAP), hi: Math.min(hi, cur + CAP) };
    };
    // While a handle is being dragged the domain is FROZEN: re-fitting mid-gesture
    // would slide the bars (and the other handle) out from under the pointer. It
    // re-fits on release.
    const target = fit();
    if (!dragging || !frozenDomainRef.current) frozenDomainRef.current = target;
    const { lo: tMin, hi: tMax } = dragging ? frozenDomainRef.current : target;

    const span = tMax - tMin || 1;
    const xRaw = (t: number) => ((t - tMin) / span) * W; // unclamped (visibility tests)
    const xForTick = (t: number) => Math.max(0, Math.min(W, xRaw(t)));
    const tickForX = (x: number) => tMin + (x / W) * span;
    const vals = bins.map((b) => Number(BigInt(b.liquidity)));
    const maxL = Math.max(...vals, 1);
    return { bins, tMin, tMax, xForTick, xRaw, tickForX, maxL };
  }, [view, lower, upper, dragging]);

  // deposit state (hooks must precede the early returns)
  const { address: user, isConnected } = useAccount();
  const [side, setSide] = useState<"token0" | "token1">("token0");
  const [amountStr, setAmountStr] = useState("");
  const [mode, setMode] = useState<"single" | Shape>("single");
  const [n, setN] = useState(8);
  // Ladder bias for the single-sided "skew" shape: -1 piles liquidity nearest
  // spot (fills sooner), +1 piles it at the far edge (fills only at better
  // prices), 0 is even. Ignored by every other shape.
  const [skew, setSkew] = useState(0);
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
  // Router-side reads, kept in their own hook so the NPM read above (and every
  // index into it) is untouched. Disabled entirely until a router is configured.
  // feeBps is read from the CONTRACT, not the env var: the amounts below are
  // pre-netted against it, and a stale env value would have the router skim more
  // than we deployed for (AmountMismatch). Until it lands we stay on the NPM.
  const { data: routerReads, refetch: refetchRouterReads } = useReadContracts({
    contracts: [
      { address: t0, abi: erc20Abi, functionName: "allowance", args: user ? [user, lpRouter] : undefined },
      { address: t1, abi: erc20Abi, functionName: "allowance", args: user ? [user, lpRouter] : undefined },
      { address: hasLpRouter ? lpRouter : undefined, abi: LP_ROUTER_ABI, functionName: "feeBps" },
    ],
    query: { enabled: hasLpRouter && !!user && !!t0 && !!t1, refetchInterval: 15_000 },
  });
  const { writeContract, data: hash, isPending, reset: resetWrite } = useWriteContract();
  const { isLoading: confirming, isSuccess: confirmed } = useWaitForTransactionReceipt({ hash });
  // when a tx confirms, re-read balances/allowances so the button advances
  useEffect(() => {
    if (confirmed) {
      refetchReads();
      if (hasLpRouter) refetchRouterReads(); // router approvals live in the other read
      resetWrite();
      loadHistogram(false); // refresh sqrtPriceX96 for the next action
      // Nudge PositionsPanel to re-read immediately so freshly-minted positions
      // appear at once instead of waiting for its 20s poll.
      window.dispatchEvent(new Event("pp:minted"));
    }
  }, [confirmed, refetchReads, refetchRouterReads, resetWrite, loadHistogram]);

  // Lift the selected range into the chart's price unit so the pool page can
  // draw gold min/max lines. tickToPrice(lower/upper) is view-token1 per
  // view-token0; the chart plots quote-per-base = GT token1/token0. When the
  // on-chain token0 is the pool's quote token (view.token0 != detail/GT base)
  // the chart is the inverse, so flip and swap min/max. DISPLAY ONLY — this
  // never feeds computeMintAmounts/computeStrategy.
  useEffect(() => {
    if (!onRangeChange) return;
    if (!view || lower == null || upper == null) {
      lastEmitRef.current = null;
      onRangeChange(null);
      return;
    }
    const lo = tickToPrice(lower, view.token0.decimals, view.token1.decimals);
    const hi = tickToPrice(upper, view.token0.decimals, view.token1.decimals);
    const baseIsToken0 = detail ? same(view.token0.address, detail.token0.address) : true;
    const min = baseIsToken0 ? lo : 1 / hi;
    const max = baseIsToken0 ? hi : 1 / lo;
    lastEmitRef.current = { min, max };
    onRangeChange({ min, max });
  }, [onRangeChange, view, lower, upper, detail]);

  // Chart → panel: a drag on the gold lines arrives here as externalRange in the
  // chart price unit. Invert the SAME baseIsToken0 flip the emit effect applies
  // (when the on-chain token0 is the quote, the chart is reciprocal, so swap +
  // reciprocate), snap to the pool's tick spacing and move the handles. Guards:
  //  • same object identity as last time  → already applied, skip.
  //  • matches our own last emit (epsilon) → chart echoed us back, not a drag.
  // Touches only lower/upper — never the deposit/mint inputs.
  useEffect(() => {
    if (!externalRange || !view) return;
    if (lastExtRef.current === externalRange) return; // already consumed this object
    lastExtRef.current = externalRange;
    const le = lastEmitRef.current;
    const near = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 1e-6;
    if (le && near(externalRange.min, le.min) && near(externalRange.max, le.max)) return; // echo
    const spacing = view.tickSpacing;
    const baseIsToken0 = detail ? same(view.token0.address, detail.token0.address) : true;
    // Chart unit → tickToPrice unit (token1 per token0, view ordering).
    const loPrice = baseIsToken0 ? externalRange.min : 1 / externalRange.max;
    const hiPrice = baseIsToken0 ? externalRange.max : 1 / externalRange.min;
    if (!(loPrice > 0) || !(hiPrice > 0) || !isFinite(loPrice) || !isFinite(hiPrice)) return;
    const dLo = view.token0.decimals;
    const dHi = view.token1.decimals;
    let lo = nearestUsableTick(priceToTick(loPrice, dLo, dHi), spacing);
    let hi = nearestUsableTick(priceToTick(hiPrice, dLo, dHi), spacing);
    if (hi <= lo) hi = lo + spacing;
    setLower(lo);
    setUpper(hi);
  }, [externalRange, view, detail]);

  // Clear the chart lines when the panel closes/unmounts.
  useEffect(() => () => onRangeChange?.(null), [onRangeChange]);

  if (state === "loading")
    return (
      <Shell onClose={onClose} onSwap={onSwap}>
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
    return <Shell onClose={onClose} onSwap={onSwap}><p className="py-10 text-center text-xs text-red-400">liquidity data unavailable</p></Shell>;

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
    if (a >= 1e15) return "∞"; // full-range mcap is ~1e41 — show ∞, not "$6.23e+41B"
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
  // Which shape actually applies. On a one-sided range the two-sided presets
  // (Spot / Curve / Bid-Ask) stop meaning anything, so they resolve to the
  // ladder. `mode` itself is never rewritten, so dragging back across spot
  // restores whatever the user had picked.
  // Ladder is a one-sided concept, so on a two-sided range it resolves to Spot
  // (skew 0 is mathematically identical to Spot anyway). Without this, picking
  // Ladder and then dragging back across spot left NO preset button lit.
  const effMode: "single" | Shape =
    rangeSide === "both"
      ? mode === "skew"
        ? "spot"
        : mode
      : mode === "single" || mode === "optimize"
        ? mode
        : "skew";
  const presets: readonly ("single" | Shape)[] =
    rangeSide === "both" ? (["single", "spot", "curve", "bidask", "optimize"] as const) : (["single", "skew", "optimize"] as const);
  const inDec = effSide === "token0" ? dec0 : dec1;
  let inputRaw = 0n;
  try {
    const clean = sanitizeAmount(amountStr);
    inputRaw = clean ? parseUnits(clean, inDec) : 0n;
  } catch {
    /* mid-typing */
  }
  // A leading "-" survives parseUnits (and now the exponent expansion too). A
  // negative deposit is meaningless, so clamp at the parse layer.
  if (inputRaw < 0n) inputRaw = 0n;

  // ── router plan ───────────────────────────────────────────────────────────
  // All of this is inert while no router is deployed: routeRouter stays false,
  // mathRaw === inputRaw, pay* === the deployed amounts and the spender stays the
  // NPM, so every number and every write below is what it was before.
  //
  // The router mints a (WETH, token) pair and funds the WETH side out of
  // msg.value, so it can only take WETH-paired pools, and only when the user is
  // paying native ETH. A WETH deposit keeps going straight to the NPM.
  const routerFeeBps = routerReads?.[2]?.status === "success" ? Number(routerReads[2].result as number) : null;
  const needsEthSide = rangeSide === "both" || (rangeSide === "token0" ? wethIsToken0 : wethIsToken1);
  const routeRouter = hasLpRouter && wethPaired && routerFeeBps !== null && (!needsEthSide || payEth);
  const feeBps = routerFeeBps ?? 0;
  // Which side the router skims: the ETH side whenever the position funds one,
  // otherwise the token side (a token-only, single-sided add).
  const feeSideIsToken0 = needsEthSide ? wethIsToken0 : !wethIsToken0;
  const typedIsWeth = effSide === "token0" ? wethIsToken0 : wethIsToken1;
  // When the fee comes off the side the user typed, their number is the GROSS
  // spend and the mint math must run on what survives the skim — so the pairing
  // ratio (and every amount*Min below) is computed on the POST-fee deposit. When
  // they typed the other side, that side is untouched and the derived ETH is
  // grossed up instead.
  const feeOnTypedSide = routeRouter && (needsEthSide ? typedIsWeth : !typedIsWeth);
  const mathRaw = feeOnTypedSide ? applyRouterFee(inputRaw, feeBps).net : inputRaw;

  const mint = computeMintAmounts({ tickLower: lower, tickUpper: upper, sqrtPriceX96: BigInt(view.sqrtPriceX96), inputSide: effSide, inputRaw: mathRaw });
  // Strategy mode splits the range into N weighted positions; single mode is one.
  const strat =
    effMode === "single"
      ? null
      : computeStrategy({
          tickLower: lower,
          tickUpper: upper,
          tickSpacing: spacing,
          currentTick: view.currentTick,
          sqrtPriceX96: BigInt(view.sqrtPriceX96),
          shape: effMode,
          n,
          skew,
          inputSide: effSide,
          inputRaw: mathRaw,
          profile,
        });
  const amount0Desired = strat ? strat.total0 : mint.amount0;
  const amount1Desired = strat ? strat.total1 : mint.amount1;
  // What the user actually parts with on the router's fee side: their typed
  // amount when they typed that side (its post-fee remainder IS what we deploy),
  // otherwise the deployed amount grossed up so the skim cannot eat into it. ONE
  // value, shared by the balance check, the deposit box and the tx, so the three
  // can never disagree. With no router these collapse to the deployed amounts.
  const deployedFeeSide = feeSideIsToken0 ? amount0Desired : amount1Desired;
  const grossFeeSide = !routeRouter
    ? deployedFeeSide
    : feeOnTypedSide
      ? inputRaw
      : grossUpRouterFee(deployedFeeSide, feeBps);
  const pay0 = routeRouter && feeSideIsToken0 ? grossFeeSide : amount0Desired;
  const pay1 = routeRouter && !feeSideIsToken0 ? grossFeeSide : amount1Desired;
  const routerFee = routeRouter ? applyRouterFee(grossFeeSide, feeBps).fee : 0n;
  const feeSideDec = feeSideIsToken0 ? dec0 : dec1;
  // The ETH-side skim is taken in native ETH; the token-side one in the token.
  const feeSideSym = needsEthSide ? "ETH" : wethIsToken0 ? view.token1.symbol : view.token0.symbol;
  // READ-ONLY label formatter (balances). Grouping/exponent are fine here because
  // nothing parses this string back.
  const trimAmt = (raw: bigint, dec: number) => {
    const v = Number(formatUnits(raw, dec));
    return v === 0 ? "0" : v < 1e-6 ? v.toExponential(3) : v.toLocaleString(undefined, { maximumSignificantDigits: 6 });
  };
  // INPUT formatter for the AUTO-FILLED paired deposit box. Whatever it shows must
  // round-trip through parseUnits when the user edits that box, so: no thousands
  // separators, no exponent. (trimAmt emitted both — editing "1,234,560" or
  // "1.234e-7" made parseUnits throw, zeroed inputRaw and flipped the CTA to
  // "Enter an amount".) formatUnits is always a plain decimal; we only truncate it
  // to ~6 significant figures. Display only — never the minted amount.
  const plainAmt = (raw: bigint, dec: number): string => {
    if (raw === 0n) return "0";
    const [int, frac = ""] = formatUnits(raw, dec).split(".");
    let out: string;
    if (int !== "0") {
      const keep = Math.max(0, 6 - int.length); // never truncate integer digits
      out = keep > 0 && frac ? `${int}.${frac.slice(0, keep)}` : int;
    } else {
      const lead = frac.length - frac.replace(/^0+/, "").length; // zeros before the first digit
      out = `0.${frac.slice(0, Math.min(frac.length, lead + 6))}`;
    }
    if (out.includes(".")) out = out.replace(/0+$/, "").replace(/\.$/, "");
    return out || "0";
  };
  // The auto-filled box shows what that side COSTS, which on the router's fee
  // side is the gross (pay*), not the smaller amount that lands in the position.
  const disp0 = effSide === "token0" ? amountStr : plainAmt(pay0, dec0);
  const disp1 = effSide === "token1" ? amountStr : plainAmt(pay1, dec1);
  const bal0 = (reads?.[0]?.result as bigint | undefined) ?? 0n;
  const bal1 = (reads?.[1]?.result as bigint | undefined) ?? 0n;
  // Allowance against whoever pulls the token: the router when we mint through
  // it, the NPM otherwise.
  const allow0 = ((routeRouter ? routerReads?.[0]?.result : reads?.[2]?.result) as bigint | undefined) ?? 0n;
  const allow1 = ((routeRouter ? routerReads?.[1]?.result : reads?.[3]?.result) as bigint | undefined) ?? 0n;
  const badRatio = inputRaw > 0n && (strat ? !strat.ok : !mint.roundTripOk);
  // Paying ETH for the WETH side needs no ERC-20 approval on that side.
  const needApprove0 = pay0 > 0n && allow0 < pay0 && !(payEth && wethIsToken0);
  const needApprove1 = pay1 > 0n && allow1 < pay1 && !(payEth && wethIsToken1);
  // Balance check: the WETH side is covered by the ETH balance when paying ETH.
  const eff0Bal = payEth && wethIsToken0 ? ethBal : bal0;
  const eff1Bal = payEth && wethIsToken1 ? ethBal : bal1;
  const balReady = !!reads && (!payEth || ethBalData !== undefined);
  const insufficient = balReady && (pay0 > eff0Bal || pay1 > eff1Bal);
  const hasAmount = amount0Desired + amount1Desired > 0n;
  const busy = isPending || confirming;

  // Whoever pulls the token has to be the approved spender: the ROUTER when we
  // mint through it (it does the transferFrom), the NPM when we don't.
  const spender = routeRouter ? lpRouter : NPM;
  const approve = (token: Address) =>
    writeContract({ address: token, abi: erc20Abi, functionName: "approve", args: [spender, maxUint256] });
  const doMint = () => {
    if (!user) return;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);

    // ── router path ────────────────────────────────────────────────────────
    // Same ticks, same 5% floors, same position owner as the direct path — the
    // router only skims its fee off the funded side before minting. Every amount
    // in `positions` is already POST-fee (the math ran on the net), so the floors
    // are floors on what actually gets deployed; `grossFeeSide` is the gross that
    // has to cover them.
    if (routeRouter) {
      // The pair's non-WETH token, by address, never by token0/token1 order.
      const rToken = (wethIsToken0 ? view.token1.address : view.token0.address) as Address;
      const src = strat ? strat.mints : [{ tickLower: lower, tickUpper: upper, amount0: amount0Desired, amount1: amount1Desired }];
      // MAX_POSITIONS is a contract constant (BadPositionCount above it); the N
      // picker tops out at 15 so this never bites, but slice anyway so a raised
      // cap can only under-deploy (the router refunds the rest), never revert.
      const positions: MintPos[] = src.slice(0, ROUTER_MAX_POSITIONS).map((m) => {
        const e = wethIsToken0 ? m.amount0 : m.amount1;
        const t = wethIsToken0 ? m.amount1 : m.amount0;
        return {
          tickLower: m.tickLower,
          tickUpper: m.tickUpper,
          amountEth: e,
          amountToken: t,
          amountEthMin: withSlippageFloor(e, SLIPPAGE_BPS),
          amountTokenMin: withSlippageFloor(t, SLIPPAGE_BPS),
        };
      });
      const one = positions.length === 1 ? positions[0] : null;

      if (needsEthSide) {
        // msg.value is the GROSS: the router takes its cut out of it and must
        // still be left with every position's amountEth, or it reverts
        // AmountMismatch. grossFeeSide is exactly that number.
        if (one && one.amountEth > 0n && one.amountToken > 0n) {
          writeContract({
            address: lpRouter,
            abi: LP_ROUTER_ABI,
            functionName: "addTwoSided",
            args: [rToken, view.fee, one.tickLower, one.tickUpper, one.amountToken, one.amountEthMin, one.amountTokenMin, deadline],
            value: grossFeeSide,
          });
          return;
        }
        // Ladders, and the ETH-only single position: addTwoSided rejects
        // tokenAmount == 0 (ZeroAmount), the many-path explicitly allows it.
        writeContract({
          address: lpRouter,
          abi: LP_ROUTER_ABI,
          functionName: "addTwoSidedMany",
          args: [rToken, view.fee, positions, deadline],
          value: grossFeeSide,
        });
        return;
      }
      // Token-only add: no ETH anywhere (both calls are non-payable), the fee is
      // skimmed off the GROSS token pulled and the net funds the position(s).
      if (one) {
        writeContract({
          address: lpRouter,
          abi: LP_ROUTER_ABI,
          functionName: "addSingleSided",
          args: [rToken, view.fee, one.tickLower, one.tickUpper, grossFeeSide, one.amountTokenMin, deadline],
        });
        return;
      }
      writeContract({
        address: lpRouter,
        abi: LP_ROUTER_ABI,
        functionName: "addSingleSidedMany",
        args: [rToken, view.fee, grossFeeSide, positions, deadline],
      });
      return;
    }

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
    setDragging(true); // freeze the zoom domain for this gesture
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
    setDragging(false); // re-fit the zoom to the new selection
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
  const preview =
    effMode === "single"
      ? null
      : strategyPreview({ tickLower: lower, tickUpper: upper, tickSpacing: spacing, currentTick: view.currentTick, shape: effMode, n, skew, profile });

  return (
    <Shell onClose={onClose} onSwap={onSwap}>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full touch-none select-none" style={{ height: 170 }} preserveAspectRatio="none">
        {/* bars */}
        {geo.bins.map((b, i) => {
          // Skip bins fully outside the zoomed domain — clamping them would stack a
          // fake solid sliver against the edge.
          if (geo.xRaw(b.tickUpper) <= 0 || geo.xRaw(b.tickLower) >= W) return null;
          const h = Math.max(0, (Number(BigInt(b.liquidity)) / geo.maxL) * (H - 4));
          const bx0 = geo.xForTick(b.tickLower);
          const bx1 = geo.xForTick(b.tickUpper);
          const bwi = bx1 - bx0;
          // Highlight by x-center vs the handle x-positions so the bright/dim
          // edge lands exactly at the handle line (not up to a bar off).
          const cx = (bx0 + bx1) / 2;
          const inRange = cx >= Math.min(xLo, xHi) && cx <= Math.max(xLo, xHi);
          // Normally the pool bars are colored by side (green token1 / amber
          // token0). While a strategy shape is previewed, recolor them to a single
          // calm neutral so the amber overlay reads cleanly instead of fighting a
          // muddy green/olive backdrop — the silhouette still shows where the
          // pool's liquidity sits.
          const fill = preview ? "#41464C" : b.side === "token1" ? "#2F578C" : b.side === "token0" ? "#8A6FB0" : "#1B3158";
          const op = preview ? (inRange ? 0.3 : 0.22) : inRange ? 0.9 : 0.28;
          return <rect key={i} x={bx0} y={H - h} width={Math.max(0.5, bwi - 0.4)} height={h} rx={Math.min(1.2, bwi / 4)} fill={fill} opacity={op} />;
        })}
        {/* selected band (amber-tinted, Meteora-style) */}
        <rect x={Math.min(xLo, xHi)} y={0} width={Math.abs(xHi - xLo)} height={H} fill="#664C88" opacity={0.08} />
        {/* strategy shape overlay: YOUR liquidity distribution across N positions */}
        {preview?.map((c, i) => {
          const x0 = geo.xForTick(c.tickLower);
          const x1 = geo.xForTick(c.tickUpper);
          const bh = Math.max(2, c.weight * (H - 10));
          return <rect key={`pv${i}`} x={x0 + 0.4} y={H - bh} width={Math.max(1, x1 - x0 - 0.8)} height={bh} fill="#664C88" opacity={0.9} rx={0.5} />;
        })}
        {/* current price */}
        <line x1={xCur} y1={0} x2={xCur} y2={H} stroke="#1B3158" strokeWidth={1} strokeDasharray="3 2" opacity={0.5} />
        {/* handles (wide invisible hit area + visible grip) */}
        {(["lower", "upper"] as const).map((which) => {
          const x = which === "lower" ? xLo : xHi;
          return (
            <g key={which} style={{ cursor: "ew-resize" }} onPointerDown={onHandleDown(which)} onPointerMove={onHandleMove(which)} onPointerUp={onHandleUp} onPointerCancel={onHandleUp}>
              <rect x={x - 8} y={0} width={16} height={H} fill="transparent" />
              <line x1={x} y1={0} x2={x} y2={H} stroke="#664C88" strokeWidth={1.5} />
              {/* top + bottom caps and a center grip make the handle clearly draggable */}
              <rect x={x - 2.5} y={0} width={5} height={5} rx={1.5} fill="#664C88" />
              <rect x={x - 2.5} y={H - 5} width={5} height={5} rx={1.5} fill="#664C88" />
              <rect x={x - 3} y={H / 2 - 10} width={6} height={20} rx={1.5} fill="#664C88" />
            </g>
          );
        })}
      </svg>

      {/* price axis under the histogram: 5 evenly-spaced ticks, current highlighted */}
      {(() => {
        const tSpan = geo.tMax - geo.tMin || 1;
        const curF = (view.currentTick - geo.tMin) / tSpan;
        return (
          <div className="mt-1 flex justify-between font-mono text-[10px] tabular-nums text-[#41464C]">
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const isCurrent = Math.abs(f - curF) < 0.125;
              return (
                <span key={f} className={isCurrent ? "text-[#2F578C]" : undefined}>
                  {fmtHeadline(tickToPrice(geo.tMin + f * tSpan, dec0, dec1))}
                </span>
              );
            })}
          </div>
        );
      })()}

      {/* min / max inputs */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {(["lower", "upper"] as const).map((which) => (
          <div key={which} className="rounded-lg border border-[#D5E0E7] bg-[#FFFFFF] p-2">
            <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-wide text-[#41464C]">
              <span>{which === "lower" ? "Min" : "Max"} {showMcap ? "mcap" : "price"}</span>
              <span className="flex gap-1">
                <button onClick={() => step(which, -0.01)} className="rounded bg-[#F4F6F8] px-1 leading-none hover:text-[#1B3158]">−</button>
                <button onClick={() => step(which, 0.01)} className="rounded bg-[#F4F6F8] px-1 leading-none hover:text-[#1B3158]">+</button>
              </span>
            </div>
            <div className="flex items-center">
              {usdMult ? <span className="text-sm text-[#41464C]">$</span> : null}
              <input
                // The `usdMult ? 1 : 0` segment matters: this input is UNCONTROLLED,
                // so if the panel first renders before `detail` lands (usdMult 0)
                // it bakes in the RAW token ratio and keeps showing it after prices
                // arrive — "440361.05" under a "USD per WETH" label. Keying on
                // whether the conversion exists remounts it exactly once, when USD
                // becomes available. (A raw usdMult here would remount on every
                // 15s price refresh and eat the user's typing.)
                key={`${which}-${which === "lower" ? lower : upper}-${unit}-${usdMult ? 1 : 0}`}
                defaultValue={dispVal(which === "lower" ? minPrice : maxPrice)}
                inputMode="decimal"
                onBlur={(e) => setFromValue(which, e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && setFromValue(which, (e.target as HTMLInputElement).value)}
                className="w-full bg-transparent font-mono text-lg font-bold tabular-nums text-[#1B3158] outline-none"
              />
            </div>
            <div className="text-[10px] text-[#41464C]">{showMcap ? `market cap · ${view.token0.symbol}` : denomLabel}</div>
          </div>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2">
          <button onClick={setFullRange} className="rounded-md border border-[#D5E0E7] px-2 py-1 text-[#41464C] hover:text-[#1B3158]">Full range</button>
          {canMcap && (
            <div className="flex overflow-hidden rounded-md border border-[#D5E0E7]">
              {(["mcap", "price"] as const).map((u) => (
                <button
                  key={u}
                  onClick={() => setUnit(u)}
                  className={`px-1.5 py-1 text-[10px] font-semibold transition-colors ${unit === u ? "bg-amber-500 text-[#FFFFFF]" : "text-[#41464C] hover:text-[#41464C]"}`}
                >
                  {u === "mcap" ? "MCap" : "Price"}
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="text-[#41464C]">
          current <span className="font-mono text-[#1B3158]">{fmtHeadline(view.currentPrice)}</span>
        </span>
      </div>

      {/* deposit amounts */}
      <div className="mt-3 space-y-2 border-t border-[#F4F6F8] pt-3">
        {/* strategy shape: single position, or split across N weighted positions */}
        <div className="flex flex-wrap items-center gap-1">
          {presets.map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              title={m === "spot" ? "Uniform across the range" : m === "curve" ? "Concentrated at the current price" : m === "bidask" ? "Weighted to the range edges" : m === "skew" ? "Ladder: weight toward spot or toward the far edge" : m === "optimize" ? "Mirrors the pool's live liquidity" : "One position"}
              className={`rounded-md px-2 py-1 text-[10px] font-semibold transition-colors ${
                effMode === m ? "bg-amber-500 text-[#FFFFFF]" : "bg-[#F4F6F8] text-[#41464C] hover:text-[#1B3158]"
              }`}
            >
              {m === "single" ? "Single" : m === "spot" ? "Spot" : m === "curve" ? "Curve" : m === "bidask" ? "Bid-Ask" : m === "skew" ? "Ladder" : "Optimize"}
            </button>
          ))}
          {strat && (
            <span className="ml-auto flex items-center gap-1.5 text-[11px] text-[#41464C]">
              <button onClick={() => setN((v) => Math.max(2, v - 1))} className="rounded bg-[#F4F6F8] px-1.5 leading-none hover:text-[#1B3158]">−</button>
              <span className="font-mono tabular-nums">{strat.capacity}</span>
              <button onClick={() => setN((v) => Math.min(15, v + 1))} className="rounded bg-[#F4F6F8] px-1.5 leading-none hover:text-[#1B3158]">+</button>
              <span className="text-[#41464C]">positions</span>
            </span>
          )}
        </div>
        {effMode !== "single" && (
          <div className="text-[10px] text-[#41464C]">
            {effMode === "spot"
              ? "Spot: liquidity spread evenly across your whole range."
              : effMode === "curve"
                ? "Curve: concentrated near the current price, so more fees while price stays put, and tighter risk."
                : effMode === "bidask"
                  ? "Bid-Ask: weighted to the range edges, for pairs you expect to swing or mean-revert."
                  : effMode === "skew"
                    ? "Ladder: weights your positions toward spot or toward the far end of the range."
                    : effMode === "optimize"
                      ? "Optimize: mirrors the pool's live liquidity, so your deposit sits where the market's is."
                      : null}
          </div>
        )}
        {effMode === "skew" && (
          <div className="rounded-lg border border-[#F4F6F8] bg-[#F4F6F8] p-2">
            <div className="flex items-center justify-between text-[10px] text-[#41464C]">
              {/* Orientation-neutral verbs on purpose: whether this ladder is
                  selling or bidding depends on the pool's token ordering, not
                  just on which side of spot the range sits. */}
              <span>Fills sooner</span>
              <span className="font-mono tabular-nums text-[#1B3158]">
                {skew === 0 ? "even" : `${skew > 0 ? "+" : ""}${skew.toFixed(1)}`}
              </span>
              <span>Fills further out</span>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.1}
              value={skew}
              onChange={(e) => setSkew(Number(e.target.value))}
              aria-label="Ladder skew: toward spot or toward the far end of the range"
              className="mt-1 w-full cursor-pointer accent-amber-500"
              style={{ accentColor: "#664C88" }}
            />
            <div className="mt-1 text-[10px] text-[#41464C]">
              {skew < 0
                ? "Weighted near the current price. Fills sooner, at worse prices."
                : skew > 0
                  ? "Weighted at the far end. Fills only if price runs, at better prices."
                  : "Even across every step of the ladder."}
            </div>
          </div>
        )}
        {strat && n > strat.capacity && (
          <div className="text-[10px] text-[#41464C]">range fits {strat.capacity} · widen it for more positions</div>
        )}
        {strat && n <= strat.capacity && inputRaw === 0n && (
          <div className="text-[10px] text-[#41464C]">enter a deposit to fund {strat.capacity} positions</div>
        )}
        <div className="text-[10px] uppercase tracking-wide text-[#41464C]">Deposit</div>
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
            <div key={tk} className={`rounded-lg border border-[#D5E0E7] bg-[#FFFFFF] p-2 ${disabled ? "opacity-40" : ""}`}>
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
                  className="min-w-0 flex-1 bg-transparent font-mono text-base tabular-nums text-[#1B3158] outline-none"
                />
                {isWethSide ? (
                  <button
                    onClick={() => setPayWithEth((v) => !v)}
                    title="Deposit native ETH (wrapped in the tx, no approval) or wrapped WETH"
                    className="shrink-0 rounded bg-[#F4F6F8] px-1.5 py-0.5 text-sm font-medium text-[#1B3158] transition-colors hover:bg-[#D5E0E7]"
                  >
                    {useEthHere ? "ETH" : "WETH"} <span className="text-[9px] text-[#41464C]">⇄</span>
                  </button>
                ) : (
                  <span className="shrink-0 text-sm font-medium text-[#1B3158]">{meta.symbol}</span>
                )}
              </div>
              {isConnected && !disabled && (
                <div className="mt-0.5 flex justify-end gap-1 text-[10px] text-[#41464C]">
                  <span>bal {trimAmt(shownBal, d)}</span>
                  <button onClick={() => { setSide(tk); setAmountStr(formatUnits(maxRaw, d)); }} className="text-amber-400/80 hover:text-amber-300">max</button>
                </div>
              )}
            </div>
          );
        })}

        {/* Fee disclosure. Shown as soon as the route is live (before an amount is
            typed), then with the exact skim and what is left to deploy. */}
        {routeRouter && (
          <div className="text-[10px] text-[#41464C]">
            {feeBps / 100}% liquidity fee
            {routerFee > 0n
              ? ` · ${trimAmt(routerFee, feeSideDec)} ${feeSideSym} fee · ${trimAmt(deployedFeeSide, feeSideDec)} ${feeSideSym} deployed`
              : ""}
          </div>
        )}
        {badRatio && <div className="text-[10px] text-red-400">ratio check failed, adjust the range or amount</div>}
        {confirmed && <div className="text-center text-[10px] text-emerald-400">position minted ✓</div>}

        {!isConnected ? (
          <div className="rounded-lg border border-[#F4F6F8] py-2 text-center text-[11px] text-[#41464C]">Connect your wallet (top right) to deposit</div>
        ) : !hasAmount ? (
          <button disabled className="w-full cursor-not-allowed rounded-lg bg-[#F4F6F8] py-2 text-xs font-semibold text-[#41464C]">Enter an amount</button>
        ) : badRatio ? (
          <button disabled className="w-full cursor-not-allowed rounded-lg bg-[#F4F6F8] py-2 text-xs font-semibold text-[#41464C]">Adjust range or amount</button>
        ) : insufficient ? (
          <button disabled className="w-full cursor-not-allowed rounded-lg bg-[#F4F6F8] py-2 text-xs font-semibold text-[#41464C]">Insufficient balance</button>
        ) : needApprove0 ? (
          <button onClick={() => approve(view.token0.address)} disabled={busy} className="w-full rounded-lg bg-amber-500 py-2 text-xs font-semibold text-[#FFFFFF] transition-colors hover:bg-amber-400 disabled:opacity-60">
            {busy ? "Approving…" : `Approve ${view.token0.symbol}`}
          </button>
        ) : needApprove1 ? (
          <button onClick={() => approve(view.token1.address)} disabled={busy} className="w-full rounded-lg bg-amber-500 py-2 text-xs font-semibold text-[#FFFFFF] transition-colors hover:bg-amber-400 disabled:opacity-60">
            {busy ? "Approving…" : `Approve ${view.token1.symbol}`}
          </button>
        ) : (
          <button onClick={doMint} disabled={busy || badRatio} className="w-full rounded-lg bg-amber-500 py-2 text-xs font-semibold text-[#FFFFFF] transition-colors hover:bg-amber-400 disabled:opacity-60">
            {busy ? "Confirming…" : strat ? `Add ${strat.binCount} positions` : "Add Liquidity"}
          </button>
        )}
        <div className="text-center text-[10px] text-[#41464C]">
          {strat ? `${hasAmount ? strat.binCount : strat.capacity} positions in one tx · ` : ""}{SLIPPAGE_BPS / 100}% slippage · you sign in your wallet
          {payEth ? " · ETH wrapped in-tx, no WETH approval" : ""}
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children, onClose, onSwap }: { children: React.ReactNode; onClose: () => void; onSwap?: () => void }) {
  return (
    <div className="rounded-2xl border border-amber-500/20 bg-[#F4F6F8] p-4">
      <div className="mb-3 flex items-center justify-between">
        {onSwap ? (
          // Light "Create Position | Swap" affordance. Create Position is the
          // active view; Swap reuses the page's existing Ape/trade entry.
          <div className="flex gap-0.5 rounded-lg border border-[#F4F6F8] bg-[#FFFFFF] p-0.5 text-xs">
            <span className="rounded-md bg-amber-500 px-3 py-1 font-semibold text-[#FFFFFF]">Create Position</span>
            <button onClick={onSwap} className="rounded-md px-3 py-1 font-semibold text-[#41464C] transition-colors hover:text-[#1B3158]">
              Swap
            </button>
          </div>
        ) : (
          <span className="text-sm font-bold text-teal-300">Add liquidity · select range</span>
        )}
        <button onClick={onClose} className="text-base text-[#41464C] hover:text-[#1B3158]">✕</button>
      </div>
      {children}
    </div>
  );
}
