import type { Address } from "viem";

/**
 * Data-layer contract for the LP terminal.
 *
 * Every pool the terminal shows resolves through this interface, so the UI never
 * knows (or cares) where the numbers came from. Two backends implement it:
 *
 *   - RpcProvider          — pure on-chain math (factory logs + slot0 + Swap
 *                            events). Works on ANY chain with a v3 deployment,
 *                            including Robinhood, where no price API indexes it.
 *   - GeckoTerminalProvider — fast/cached/rich, for chains GT indexes (Base,
 *                            mainnet, etc.). NOT built for v1: GT does not index
 *                            Robinhood, so everything here is RPC-derived.
 *
 * Keeping the interface even though only one backend exists preserves the option
 * to light up GT-backed chains later without touching a line of UI code.
 */

/** A fee tier in hundredths of a bip (Uniswap v3 `fee`): 100 = 0.01%, 3000 = 0.3%, 10000 = 1%. */
export type FeeTier = number;

/** Time window for the volume/fees/txns columns and their sparklines. */
export type Window = "5m" | "1h" | "6h" | "24h";

/** One side of a pool. `logo` is best-effort (on-chain logo() or off-chain map). */
export interface TokenMeta {
  address: Address;
  symbol: string;
  decimals: number;
  logo?: string;
}

/**
 * One row in the screener. Every USD figure is computed by the provider (on
 * Robinhood there is no price feed to lean on), so a provider that cannot price
 * a pool returns 0 for the USD fields rather than omitting the row.
 */
export interface PoolRow {
  address: Address;
  token0: TokenMeta;
  token1: TokenMeta;
  feeTier: FeeTier;
  tickSpacing: number;

  /** Block the pool was created in, and its age in ms (age column). */
  createdBlock: number;
  ageMs: number;

  /** Spot price of token0 denominated in token1, from slot0. Not USD. */
  priceToken1PerToken0: number;
  /** Best-effort USD price of the pool's base (GT token0) token (0 if unpriceable). */
  priceUsd: number;
  /** USD price of the pool's quote token — lets a consumer match USD to on-chain token0/1. */
  quotePriceUsd: number;

  /** Total value locked in USD (token reserves x USD price). 0 if unpriceable. */
  tvlUsd: number;
  /** Fees earned over the window in USD (volume x feeTier). */
  feesUsd: number;
  /** Swap volume over the window in USD. */
  volumeUsd: number;
  /** volumeUsd / tvlUsd (capital efficiency; 0 if TVL ~0). */
  volTvl: number;
  /** Swap count over the window (txns column). */
  txns: number;

  /** Price change over the selected window as a fraction; drives sparkline color. */
  priceChangePct: number;

  /** Reconstructed price path oldest->newest for the trend sparkline. */
  sparkline: number[];

  /** Which time window feesUsd/volumeUsd/txns/sparkline were computed for. */
  window: Window;
}

/**
 * Detailed pool view for the pool page (extends the row with live reserves).
 * The on-chain numeric fields are strings so the object is JSON-serializable
 * over an API route (bigint is not); RpcProvider fills them, GT zero-fills them.
 */
export interface PoolDetail extends PoolRow {
  /** Current tick from slot0 (the histogram's current-price marker). */
  tick: number;
  sqrtPriceX96: string;
  /** In-range liquidity (pool.liquidity()). */
  liquidity: string;
  /** Raw token reserves held by the pool contract. */
  reserve0: string;
  reserve1: string;
}

/** One OHLCV candle for the TradingView datafeed. `time` is unix ms. */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** One executed swap for the pool-page trades feed. */
export interface Trade {
  time: number;
  side: "buy" | "sell";
  /** Amount of the pool's non-quote token traded (absolute value). */
  amountToken: number;
  /** USD notional of the trade (0 if unpriceable). */
  amountUsd: number;
  priceUsd: number;
  txHash: `0x${string}`;
  maker: Address;
}

/**
 * One initialized-tick liquidity bucket for the histogram. Accumulate
 * `liquidityNet` across sorted ticks to get depth per tick, then bin.
 */
export interface TickLiquidity {
  tick: number;
  liquidityNet: bigint;
  liquidityGross: bigint;
}

/** Candle resolution as TradingView passes it ("1","5","15","60","240","1D"). */
export type Resolution = "1" | "5" | "15" | "60" | "240" | "1D";

/** Live on-chain pool state for the pool-page header (from slot0/liquidity). */
export interface PoolLiveState {
  currentTick: number;
  sqrtPriceX96: string;
  liquidity: string;
  tickSpacing: number;
  fee: FeeTier;
  token0: TokenMeta;
  token1: TokenMeta;
  /** Raw token reserves held by the pool (bigint strings). */
  reserve0: string;
  reserve1: string;
}

/** One bar of the liquidity-distribution histogram. */
export interface HistogramBin {
  tickLower: number;
  tickUpper: number;
  /** Decimal-adjusted price (token1 per token0) at the bin's lower edge. */
  price: number;
  /** Active in-range liquidity across this bin (uint128 as a decimal string). */
  liquidity: string;
  /** Which token this bin's liquidity is held in relative to the current price. */
  side: "token0" | "token1" | "current";
}

/** The full liquidity distribution for a pool page's histogram. */
export interface PoolLiquidityView {
  pool: Address;
  currentTick: number;
  /** Exact current sqrt price (Q96) from slot0, as a string — for mint amounts. */
  sqrtPriceX96: string;
  /** Decimal-adjusted current price (token1 per token0). */
  currentPrice: number;
  tickSpacing: number;
  /** Pool fee tier (uint24), read on-chain — for the mint params. */
  fee: FeeTier;
  token0: TokenMeta;
  token1: TokenMeta;
  bins: HistogramBin[];
}

/** Which screener list to pull. Maps to GT's pools / trending_pools / new_pools. */
export type PoolTab = "top" | "trending" | "new";

export interface ListPoolsOptions {
  /** Which list (default "top" = ranked by 24h volume). */
  tab?: PoolTab;
  window?: Window;
  /** Cap the number of rows (screener virtualizes; the provider can pre-trim). */
  limit?: number;
}

/**
 * The one interface the terminal UI talks to. An implementation may leave the
 * heavier methods (getOhlcv/getTicks/getTrades) for later phases; listPools +
 * getPool are the Phase 0/1 surface.
 */
export interface PoolDataProvider {
  /** The chain this provider serves (Robinhood = 4663 for v1). */
  readonly chainId: number;

  /** Screener: the full pool universe with window stats. */
  listPools(opts?: ListPoolsOptions): Promise<PoolRow[]>;

  /** Pool page header: one pool with live reserves/tick. */
  getPool(pool: Address, window?: Window): Promise<PoolDetail>;

  /** TradingView candles built from Swap logs (Phase 2). */
  getOhlcv?(pool: Address, res: Resolution, fromSec: number, toSec: number): Promise<Candle[]>;

  /** Recent trades feed (Phase 2). */
  getTrades?(pool: Address, limit?: number): Promise<Trade[]>;

  /** Initialized-tick liquidity for the histogram (Phase 2). */
  getTicks?(pool: Address): Promise<TickLiquidity[]>;
}
