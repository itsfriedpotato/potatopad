import { parseAbi, parseAbiItem, type Address, type Hex, type PublicClient } from "viem";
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

// ---- Uniswap v4 on Robinhood (chain 4663) --------------------------------
// v4 has no per-pool contract: pools live in the singleton PoolManager, keyed by
// a 32-byte PoolId, and are read through the StateView lens. Addresses are from
// Uniswap's published deployments for Robinhood Chain (not the canonical ones —
// Robinhood runs its own Uniswap deployment). Verified on-chain: StateView
// returns slot0/liquidity/ticks by PoolId, and PoolManager's Initialize event
// carries the tickSpacing/hooks the lens can't.
const V4_POOL_MANAGER = "0x8366a39cc670b4001a1121b8f6a443a643e40951" as const;
const V4_STATE_VIEW = "0xf3334192d15450cdd385c8b70e03f9a6bd9e673b" as const;
const ZERO_ADDR = "0x0000000000000000000000000000000000000000";
const STATEVIEW_ABI = parseAbi([
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getLiquidity(bytes32 poolId) view returns (uint128)",
  "function getTickBitmap(bytes32 poolId, int16 word) view returns (uint256)",
  "function getTickLiquidity(bytes32 poolId, int24 tick) view returns (uint128 liquidityGross, int128 liquidityNet)",
]);
const V4_INIT_EVENT = parseAbiItem(
  "event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)",
);

/** Immutable pool params a v4 PoolId resolves to; the Initialize event is once-ever. */
interface V4Params {
  tickSpacing: number;
  fee: number;
  currency0: Address;
  currency1: Address;
  hooks: Address;
}
/** poolId(lowercase) -> params. Module-level so it survives per-request providers. */
const v4ParamCache = new Map<string, V4Params>();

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
      feeProtocol: Number(slot0[5]),
      liquidity: liquidity as bigint,
      tickSpacing: Number(tickSpacing),
      fee: Number(fee),
      token0: (token0 as string).toLowerCase() as Address,
      token1: (token1 as string).toLowerCase() as Address,
    };
  }

  /**
   * Uniswap v3 packs the protocol fee switch into slot0.feeProtocol: two nibbles
   * (one per token), each N meaning the protocol keeps 1/N of the swap fee (N in
   * 4..10, or 0 = off). On Robinhood the switch IS on (e.g. 0x44 -> 25%, 0x66 ->
   * ~16.7%), so LPs net less than the nominal fee. Returns the protocol's cut of
   * the LP fee as a percent (0 = none).
   */
  private static protocolFeePct(feeProtocol: number): number {
    const n0 = feeProtocol & 0xf;
    const n1 = (feeProtocol >> 4) & 0xf;
    const n = Math.max(n0, n1); // both are equal in practice; take the live side
    return n > 0 ? 100 / n : 0;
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
   * Liquidity-distribution histogram around the current price (Uniswap v3).
   *
   * priceRange is the half-window as a fraction (0.6 = ~+/-60% price). Reads the
   * pool contract directly (slot0 + tickBitmap + ticks), then hands the raw reads
   * to the shared reconstruction. Validated on a live spacing=1 pool: active
   * liquidity at the current range equals pool.liquidity() exactly.
   */
  async getHistogram(
    pool: Address,
    opts: { priceRange?: number; binCount?: number } = {},
  ): Promise<PoolLiquidityView> {
    const c = await this.core(pool);
    const meta = await this.tokenMeta(c.token0, c.token1, pool);
    const readBitmaps = async (words: number[]) =>
      (
        await this.client.multicall({
          allowFailure: true,
          contracts: words.map((w) => ({ address: pool, abi: POOL_ABI, functionName: "tickBitmap" as const, args: [w] })),
        })
      ).map((r) => (r.status === "success" ? (r.result as bigint) : null));
    const readTicks = async (ticks: number[]) => {
      const res = await this.client.multicall({
        allowFailure: true,
        contracts: ticks.map((t) => ({ address: pool, abi: POOL_ABI, functionName: "ticks" as const, args: [t] })),
      });
      const net = new Map<number, bigint>();
      res.forEach((r, i) => {
        if (r.status === "success") net.set(ticks[i], (r.result as readonly unknown[])[1] as bigint);
      });
      return net;
    };
    return buildHistogram(
      pool,
      { tick: c.tick, sqrtPriceX96: c.sqrtPriceX96, liquidity: c.liquidity, tickSpacing: c.tickSpacing, fee: c.fee, protocolFeePct: RpcProvider.protocolFeePct(c.feeProtocol) },
      { token0: meta.token0, token1: meta.token1 },
      readBitmaps,
      readTicks,
      opts,
    );
  }

  /**
   * Resolve a v4 PoolId's immutable params (tickSpacing/fee/hooks/currencies).
   * The only on-chain source is PoolManager's once-ever Initialize event, so this
   * is a topic-filtered getLogs — indexed on the PoolId, so the node resolves it
   * without a client-side scan — cached forever since the params never change.
   */
  private async v4Params(poolId: Hex): Promise<V4Params> {
    const key = poolId.toLowerCase();
    const cached = v4ParamCache.get(key);
    if (cached) return cached;
    const logs = await this.client.getLogs({
      address: V4_POOL_MANAGER,
      event: V4_INIT_EVENT,
      args: { id: poolId },
      fromBlock: 0n,
      toBlock: "latest",
    });
    const a = logs[0]?.args;
    if (!a || a.tickSpacing === undefined) throw new Error(`v4 pool ${poolId} not initialized`);
    const params: V4Params = {
      tickSpacing: Number(a.tickSpacing),
      fee: Number(a.fee),
      currency0: (a.currency0 as string).toLowerCase() as Address,
      currency1: (a.currency1 as string).toLowerCase() as Address,
      hooks: (a.hooks as string).toLowerCase() as Address,
    };
    v4ParamCache.set(key, params);
    return params;
  }

  /** decimals + symbol for two v4 currencies (native ETH == 0x0 handled). */
  private async v4TokenMeta(a: Address, b: Address): Promise<{ token0: TokenMeta; token1: TokenMeta }> {
    const mk = async (addr: Address): Promise<TokenMeta> => {
      if (addr.toLowerCase() === ZERO_ADDR) return { address: addr, symbol: "ETH", decimals: 18 };
      const [d, s] = await this.client.multicall({
        allowFailure: true,
        contracts: [
          { address: addr, abi: ERC20_ABI, functionName: "decimals" },
          { address: addr, abi: ERC20_ABI, functionName: "symbol" },
        ],
      });
      return {
        address: addr,
        decimals: d.status === "success" ? Number(d.result) : 18,
        symbol: s.status === "success" ? (s.result as string) : "?",
      };
    };
    const [token0, token1] = await Promise.all([mk(a), mk(b)]);
    return { token0, token1 };
  }

  /**
   * Liquidity-distribution histogram for a Uniswap v4 pool. Same reconstruction
   * as v3, but every read goes through the StateView singleton keyed by PoolId
   * (there is no per-pool contract), and tickSpacing comes from the Initialize
   * event rather than a pool.tickSpacing() call. `hooked` is surfaced so the UI
   * can flag pools whose fees/behavior a hook may override.
   */
  async getV4Histogram(
    poolId: Hex,
    opts: { priceRange?: number; binCount?: number } = {},
  ): Promise<PoolLiquidityView> {
    const p = await this.v4Params(poolId);
    const [slot0, liq] = await this.client.multicall({
      allowFailure: false,
      contracts: [
        { address: V4_STATE_VIEW, abi: STATEVIEW_ABI, functionName: "getSlot0", args: [poolId] },
        { address: V4_STATE_VIEW, abi: STATEVIEW_ABI, functionName: "getLiquidity", args: [poolId] },
      ],
    });
    const meta = await this.v4TokenMeta(p.currency0, p.currency1);
    const readBitmaps = async (words: number[]) =>
      (
        await this.client.multicall({
          allowFailure: true,
          contracts: words.map((w) => ({ address: V4_STATE_VIEW, abi: STATEVIEW_ABI, functionName: "getTickBitmap" as const, args: [poolId, w] })),
        })
      ).map((r) => (r.status === "success" ? (r.result as bigint) : null));
    const readTicks = async (ticks: number[]) => {
      const res = await this.client.multicall({
        allowFailure: true,
        contracts: ticks.map((t) => ({ address: V4_STATE_VIEW, abi: STATEVIEW_ABI, functionName: "getTickLiquidity" as const, args: [poolId, t] })),
      });
      const net = new Map<number, bigint>();
      res.forEach((r, i) => {
        if (r.status === "success") net.set(ticks[i], (r.result as readonly unknown[])[1] as bigint);
      });
      return net;
    };
    const view = await buildHistogram(
      poolId,
      { tick: Number(slot0[1]), sqrtPriceX96: slot0[0] as bigint, liquidity: liq as bigint, tickSpacing: p.tickSpacing, fee: Number(slot0[3]), protocolFeePct: 0 },
      { token0: meta.token0, token1: meta.token1 },
      readBitmaps,
      readTicks,
      opts,
    );
    view.hooked = p.hooks !== ZERO_ADDR;
    return view;
  }
}

/**
 * Shared histogram reconstruction for v3 and v4. Given the live pool core, token
 * metadata, and two batched readers (bitmap words -> initialized ticks -> their
 * liquidityNet), it anchors active liquidity at the current range, walks it
 * outward, and buckets into evenly-spaced price bins. The read mechanics differ
 * per protocol (pool contract vs StateView) but the math is identical, so it
 * lives in one place — the v3 path validated against pool.liquidity().
 */
async function buildHistogram(
  ref: string,
  core: { tick: number; sqrtPriceX96: bigint; liquidity: bigint; tickSpacing: number; fee: number; protocolFeePct: number },
  meta: { token0: TokenMeta; token1: TokenMeta },
  readBitmaps: (words: number[]) => Promise<(bigint | null)[]>,
  readTicks: (ticks: number[]) => Promise<Map<number, bigint>>,
  opts: { priceRange?: number; binCount?: number } = {},
): Promise<PoolLiquidityView> {
  const priceRange = opts.priceRange ?? 0.6;
  const binCount = opts.binCount ?? 100;
  const dec0 = meta.token0.decimals;
  const dec1 = meta.token1.decimals;
  const spacing = core.tickSpacing;
  const pool = ref as Address;

  const base: PoolLiquidityView = {
    pool,
    currentTick: core.tick,
    sqrtPriceX96: core.sqrtPriceX96.toString(),
    currentPrice: priceAtTick(core.tick, dec0, dec1),
    tickSpacing: spacing,
    fee: core.fee,
    protocolFeePct: core.protocolFeePct,
    token0: meta.token0,
    token1: meta.token1,
    bins: [],
  };

  // tick half-window from the target price range, rounded out to whole words.
  // wordSpan scales with tickSpacing, so the visible band stays ~price-based
  // whether spacing is 1 (v3 stables) or 4 (typical v4) or 200 (memecoins).
  const tickHalf = Math.max(spacing, Math.round(Math.log(1 + priceRange) / Math.log(1.0001)));
  const compressed = Math.floor(core.tick / spacing);
  const curWord = compressed >> 8;
  const wordSpan = 256 * spacing;
  const wordHalf = Math.min(32, Math.max(2, Math.ceil(tickHalf / wordSpan)));

  // 1) tickBitmap for the word window -> initialized ticks
  const words: number[] = [];
  for (let w = curWord - wordHalf; w <= curWord + wordHalf; w++) words.push(w);
  const bitmaps = await readBitmaps(words);
  const initTicks: number[] = [];
  bitmaps.forEach((bm, i) => {
    if (bm === null || bm === 0n) return;
    for (let b = 0; b < 256; b++) if ((bm >> BigInt(b)) & 1n) initTicks.push((words[i] * 256 + b) * spacing);
  });
  initTicks.sort((a, b) => a - b);
  if (initTicks.length === 0) return base;

  // 2) liquidityNet per initialized tick
  const net = await readTicks(initTicks);

  // 3) anchor active liquidity at the current range, walk outward
  let idxAtOrBelow = -1;
  for (let i = 0; i < initTicks.length; i++) {
    if (initTicks[i] <= core.tick) idxAtOrBelow = i;
    else break;
  }
  type Range = { lo: number; hi: number; L: bigint };
  const ranges: Range[] = [];
  if (idxAtOrBelow >= 0 && idxAtOrBelow < initTicks.length - 1) {
    ranges.push({ lo: initTicks[idxAtOrBelow], hi: initTicks[idxAtOrBelow + 1], L: core.liquidity });
  }
  let L = core.liquidity;
  for (let i = idxAtOrBelow + 1; i < initTicks.length; i++) {
    L = L + (net.get(initTicks[i]) ?? 0n);
    ranges.push({ lo: initTicks[i], hi: initTicks[i + 1] ?? initTicks[i] + spacing, L });
  }
  L = core.liquidity;
  for (let i = idxAtOrBelow; i > 0; i--) {
    L = L - (net.get(initTicks[i]) ?? 0n);
    ranges.push({ lo: initTicks[i - 1], hi: initTicks[i], L: L < 0n ? 0n : L });
  }
  ranges.sort((a, b) => a.lo - b.lo);

  // 4) bucket into binCount bins across [tick - tickHalf, tick + tickHalf]
  const lo = core.tick - tickHalf;
  const hi = core.tick + tickHalf;
  const binWidth = (hi - lo) / binCount;
  const liqAt = (t: number): bigint => {
    for (const r of ranges) if (t >= r.lo && t < r.hi) return r.L;
    return 0n;
  };
  const bins: HistogramBin[] = [];
  for (let i = 0; i < binCount; i++) {
    const tLo = Math.round(lo + i * binWidth);
    const tHi = Math.round(lo + (i + 1) * binWidth);
    const center = Math.floor((tLo + tHi) / 2);
    const inCurrent = center >= (idxAtOrBelow >= 0 ? initTicks[idxAtOrBelow] : core.tick) && tLo <= core.tick && core.tick < tHi;
    bins.push({
      tickLower: tLo,
      tickUpper: tHi,
      price: priceAtTick(tLo, dec0, dec1),
      liquidity: liqAt(center).toString(),
      side: inCurrent ? "current" : center < core.tick ? "token1" : "token0",
    });
  }

  return { ...base, bins };
}
