import { parseAbi, type Address, type PublicClient } from "viem";
import { analyticsClient } from "@/lib/robinhoodPublicClient";
import type { HistogramBin, PoolLiquidityView, PoolLiveState, TokenMeta } from "./types";

/**
 * On-chain reads for the LP terminal pool page: live pool state (slot0 /
 * liquidity / reserves) and the liquidity-distribution histogram. GeckoTerminal
 * carries none of this — tick liquidity is in no price API — so this is the one
 * genuinely RPC-backed part of the terminal.
 *
 * The histogram needs no TickLens: Multicall3 (canonical, live on Robinhood)
 * batches the tickBitmap + ticks() reads into a few eth_calls. Validated on a
 * live spacing=1 pool: the reconstructed active liquidity at the current range
 * equals pool.liquidity() exactly, with no negative bins.
 */

const POOL_ABI = parseAbi([
  "function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() view returns (uint128)",
  "function tickSpacing() view returns (int24)",
  "function fee() view returns (uint24)",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function tickBitmap(int16 wordPosition) view returns (uint256)",
  "function ticks(int24 tick) view returns (uint128 liquidityGross, int128 liquidityNet, uint256 f0, uint256 f1, int56 tc, uint160 sc, uint32 so, bool initialized)",
]);
const ERC20_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);

/** Decimal-adjusted price (token1 per token0) at a tick. */
function priceAtTick(tick: number, dec0: number, dec1: number): number {
  return Math.pow(1.0001, tick) * Math.pow(10, dec0 - dec1);
}

export class RpcProvider {
  readonly chainId: number;
  private readonly client: PublicClient;

  constructor(chainId: number) {
    this.chainId = chainId;
    this.client = analyticsClient(chainId);
  }

  /** Core immutable-ish pool fields + live slot0/liquidity, in two multicalls. */
  private async core(pool: Address) {
    const [slot0, liquidity, tickSpacing, fee, token0, token1] = await this.client.multicall({
      allowFailure: false,
      contracts: [
        { address: pool, abi: POOL_ABI, functionName: "slot0" },
        { address: pool, abi: POOL_ABI, functionName: "liquidity" },
        { address: pool, abi: POOL_ABI, functionName: "tickSpacing" },
        { address: pool, abi: POOL_ABI, functionName: "fee" },
        { address: pool, abi: POOL_ABI, functionName: "token0" },
        { address: pool, abi: POOL_ABI, functionName: "token1" },
      ],
    });
    return {
      sqrtPriceX96: slot0[0] as bigint,
      tick: Number(slot0[1]),
      liquidity: liquidity as bigint,
      tickSpacing: Number(tickSpacing),
      fee: Number(fee),
      token0: (token0 as string).toLowerCase() as Address,
      token1: (token1 as string).toLowerCase() as Address,
    };
  }

  private async tokenMeta(token0: Address, token1: Address, pool: Address) {
    const [d0, d1, s0, s1, r0, r1] = await this.client.multicall({
      allowFailure: true,
      contracts: [
        { address: token0, abi: ERC20_ABI, functionName: "decimals" },
        { address: token1, abi: ERC20_ABI, functionName: "decimals" },
        { address: token0, abi: ERC20_ABI, functionName: "symbol" },
        { address: token1, abi: ERC20_ABI, functionName: "symbol" },
        { address: token0, abi: ERC20_ABI, functionName: "balanceOf", args: [pool] },
        { address: token1, abi: ERC20_ABI, functionName: "balanceOf", args: [pool] },
      ],
    });
    const dec0 = d0.status === "success" ? Number(d0.result) : 18;
    const dec1 = d1.status === "success" ? Number(d1.result) : 18;
    return {
      token0: { address: token0, decimals: dec0, symbol: s0.status === "success" ? (s0.result as string) : "?" } as TokenMeta,
      token1: { address: token1, decimals: dec1, symbol: s1.status === "success" ? (s1.result as string) : "?" } as TokenMeta,
      reserve0: (r0.status === "success" ? (r0.result as bigint) : 0n).toString(),
      reserve1: (r1.status === "success" ? (r1.result as bigint) : 0n).toString(),
    };
  }

  /** Live header state for the pool page. */
  async getLiveState(pool: Address): Promise<PoolLiveState> {
    const c = await this.core(pool);
    const meta = await this.tokenMeta(c.token0, c.token1, pool);
    return {
      currentTick: c.tick,
      sqrtPriceX96: c.sqrtPriceX96.toString(),
      liquidity: c.liquidity.toString(),
      tickSpacing: c.tickSpacing,
      fee: c.fee,
      token0: meta.token0,
      token1: meta.token1,
      reserve0: meta.reserve0,
      reserve1: meta.reserve1,
    };
  }

  /**
   * Liquidity-distribution histogram around the current price.
   *
   * priceRange is the half-window as a fraction (0.6 = ~+/-60% price). The tick
   * half-window derives from it, then rounds out to whole bitmap words (scaled
   * by tickSpacing) so no partial word leaves a gap. Active liquidity is anchored
   * at pool.liquidity() for the current range and walked outward, then bucketed
   * into `binCount` evenly-spaced price bins.
   */
  async getHistogram(
    pool: Address,
    opts: { priceRange?: number; binCount?: number } = {},
  ): Promise<PoolLiquidityView> {
    const priceRange = opts.priceRange ?? 0.6;
    const binCount = opts.binCount ?? 100;
    const c = await this.core(pool);
    const meta = await this.tokenMeta(c.token0, c.token1, pool);
    const dec0 = meta.token0.decimals;
    const dec1 = meta.token1.decimals;
    const spacing = c.tickSpacing;

    // tick half-window from the target price range, rounded out to whole words.
    const tickHalf = Math.max(spacing, Math.round(Math.log(1 + priceRange) / Math.log(1.0001)));
    const compressed = Math.floor(c.tick / spacing);
    const curWord = compressed >> 8;
    const wordSpan = 256 * spacing;
    const wordHalf = Math.min(32, Math.max(2, Math.ceil(tickHalf / wordSpan)));

    // 1) tickBitmap for the word window -> initialized ticks
    const words: number[] = [];
    for (let w = curWord - wordHalf; w <= curWord + wordHalf; w++) words.push(w);
    const bitmaps = await this.client.multicall({
      allowFailure: true,
      contracts: words.map((w) => ({ address: pool, abi: POOL_ABI, functionName: "tickBitmap" as const, args: [w] })),
    });
    const initTicks: number[] = [];
    bitmaps.forEach((r, i) => {
      if (r.status !== "success") return;
      const bm = r.result as bigint;
      if (bm === 0n) return;
      for (let b = 0; b < 256; b++) if ((bm >> BigInt(b)) & 1n) initTicks.push((words[i] * 256 + b) * spacing);
    });
    initTicks.sort((a, b) => a - b);
    if (initTicks.length === 0) {
      return { pool, currentTick: c.tick, sqrtPriceX96: c.sqrtPriceX96.toString(), currentPrice: priceAtTick(c.tick, dec0, dec1), tickSpacing: spacing, fee: c.fee, token0: meta.token0, token1: meta.token1, bins: [] };
    }

    // 2) liquidityNet per initialized tick (batched by Multicall3)
    const tickResults = await this.client.multicall({
      allowFailure: true,
      contracts: initTicks.map((t) => ({ address: pool, abi: POOL_ABI, functionName: "ticks" as const, args: [t] })),
    });
    const net = new Map<number, bigint>();
    tickResults.forEach((r, i) => {
      if (r.status === "success") net.set(initTicks[i], (r.result as readonly unknown[])[1] as bigint);
    });

    // 3) anchor active liquidity at the current range, walk outward
    let idxAtOrBelow = -1;
    for (let i = 0; i < initTicks.length; i++) {
      if (initTicks[i] <= c.tick) idxAtOrBelow = i;
      else break;
    }
    type Range = { lo: number; hi: number; L: bigint };
    const ranges: Range[] = [];
    if (idxAtOrBelow >= 0 && idxAtOrBelow < initTicks.length - 1) {
      ranges.push({ lo: initTicks[idxAtOrBelow], hi: initTicks[idxAtOrBelow + 1], L: c.liquidity });
    }
    let L = c.liquidity;
    for (let i = idxAtOrBelow + 1; i < initTicks.length; i++) {
      L = L + (net.get(initTicks[i]) ?? 0n);
      ranges.push({ lo: initTicks[i], hi: initTicks[i + 1] ?? initTicks[i] + spacing, L });
    }
    L = c.liquidity;
    for (let i = idxAtOrBelow; i > 0; i--) {
      L = L - (net.get(initTicks[i]) ?? 0n);
      ranges.push({ lo: initTicks[i - 1], hi: initTicks[i], L: L < 0n ? 0n : L });
    }
    ranges.sort((a, b) => a.lo - b.lo);

    // 4) bucket into binCount bins across [tick - tickHalf, tick + tickHalf]
    const lo = c.tick - tickHalf;
    const hi = c.tick + tickHalf;
    const binWidth = (hi - lo) / binCount;
    const liqAt = (t: number): bigint => {
      // range whose [lo,hi) contains t; ranges are contiguous and sorted
      for (const r of ranges) if (t >= r.lo && t < r.hi) return r.L;
      return 0n;
    };
    const bins: HistogramBin[] = [];
    for (let i = 0; i < binCount; i++) {
      const tLo = Math.round(lo + i * binWidth);
      const tHi = Math.round(lo + (i + 1) * binWidth);
      const center = Math.floor((tLo + tHi) / 2);
      const inCurrent = center >= (idxAtOrBelow >= 0 ? initTicks[idxAtOrBelow] : c.tick) && tLo <= c.tick && c.tick < tHi;
      bins.push({
        tickLower: tLo,
        tickUpper: tHi,
        price: priceAtTick(tLo, dec0, dec1),
        liquidity: liqAt(center).toString(),
        side: inCurrent ? "current" : center < c.tick ? "token1" : "token0",
      });
    }

    return {
      pool,
      currentTick: c.tick,
      sqrtPriceX96: c.sqrtPriceX96.toString(),
      currentPrice: priceAtTick(c.tick, dec0, dec1),
      tickSpacing: spacing,
      fee: c.fee,
      token0: meta.token0,
      token1: meta.token1,
      bins,
    };
  }
}
