import { parseAbiItem } from 'viem';
import type { Address, Hex } from 'viem';
import { sqrtAtTick } from './monitor-math.ts';

/**
 * Run B11 (contracts run A11; M's rulings 2026-10-25): the price-route monitor's shared pieces. Adding or replacing a
 * price pool is always a Safe decision: the keeper alerts (`p9:route-thin`, `p9:deeper-pool`, `p9:price-liquidity*`)
 * and never sends anything for it.
 */

/** Opened source: pinned v4-core IPoolManager.sol `Initialize` declaration (PoolId, Currency and IHooks are address/bytes32 in the ABI). */
export const INITIALIZE = parseAbiItem('event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)');
/** Evidence group of the hookless v4 pools seen in a PoolManager's `Initialize` logs; the stream is `v4-pools:<manager>`. */
export const V4_POOLS = 'v4-pools';
export const v4PoolsStream = (manager: Address) => `${V4_POOLS}:${manager.toLowerCase()}`;
/** Evidence group and stream of the registry's `QuoteAdmitted` logs: the admitted quotes (kind, isUsd, decimals), the USD set. */
export const QUOTES_STREAM = 'quotes';
/** A one-time backfill from `deploymentBlock` reads at most this many chunks (of the scan span, 1,000 blocks) per pass. */
export const SCAN_CHUNKS_PER_PASS = 8;
/**
 * Run B12 item 1 (B11 found #4): the Uniswap v4 PoolManager's first block on Arc, the default `v4FromBlock` of a v4
 * `priceFactories` entry. Every hookless QUOTE/USD pool on Arc today predates Portal 9, so the `v4-pools:<manager>`
 * stream starts here, not at `deploymentBlock`. Source (repo, contracts-ark): `src/ArgusV4Portal.sol` ("PoolManager
 * deployment block 1,948,056"), `AUDIT_V4_DEPLOY_SCRIPT.md` (born block 1,948,056, 2026-05-27T00:02:19Z, CREATE2 through
 * the deterministic deployer), `V4_LAUNCH_TOKEN_REPORT.md` ("bisected exactly" on `eth_getCode`), the census tools'
 * `FROM = 1_948_056`. The PositionManager (1,948,068) and StateView (1,948,075) came 19 blocks later: no pool can be
 * initialized before the manager exists, so no earlier block needs reading.
 */
export const V4_POOL_MANAGER_FIRST_BLOCK = 1_948_056n;
/**
 * The v4 backfill's chunk span: the monitor's 1,000 blocks unless the RPC pool's effective `eth_getLogs` range (the
 * measured cap lowered by KEEPER_RPC_CAPS and by refusals) allows more, up to the scan ceiling (10,000, the pool's
 * LOGS_RANGE_CEILING). The chunks per pass stay SCAN_CHUNKS_PER_PASS, so a pass is at most 8 `eth_getLogs` requests
 * when a chunk fits the range (the pool windows a chunk the range does not fit, as before): the budget rises only when
 * the caps allow it. Default budget 8,000 blocks per pass; 80,000 when every endpoint takes 10,000-block windows.
 */
export const V4_BACKFILL_SPAN_MIN = 1_000n, V4_BACKFILL_SPAN_MAX = 10_000n;
export function v4BackfillSpan(logsRange: number | undefined): bigint {
    if (logsRange === undefined || !Number.isSafeInteger(logsRange) || logsRange <= 0) return V4_BACKFILL_SPAN_MIN;
    const r = BigInt(logsRange);
    return r < V4_BACKFILL_SPAN_MIN ? V4_BACKFILL_SPAN_MIN : r > V4_BACKFILL_SPAN_MAX ? V4_BACKFILL_SPAN_MAX : r;
}

/** An admitted quote recorded from `QuoteAdmitted` (`kind` 0 token, 1 basket; `isUsd`; `decimals`), and the block. */
export interface AdmittedQuote { quote: Address; kind: number; isUsd: boolean; decimals: number; block: string }

/** A hookless v4 pool recorded from `Initialize` (item 2): the key fields and the block it was initialized in. */
export interface V4PoolRecord { poolId: Hex; currency0: Address; currency1: Address; fee: number; tickSpacing: number; block: string }

/** An enumerated candidate before verification: a factory's QUOTE/USD pool at one tier, or a recorded hookless v4 pool. */
export type RouteCandidateSource =
    | { kind: 'v3' | 'cl'; pool: Address; factory: Address; tier: number }
    | { kind: 'v4'; manager: Address; poolId: Hex; currency0: Address; currency1: Address; fee: number; tickSpacing: number };

/** Run B11 item 3: a quote with fewer route pools than this, and a qualifying candidate, is `p9:route-thin`. */
export const ROUTE_POOLS_TARGET = 3;
/** The default dollar bar a candidate must pass (monitor-file `routeThinUsd`, whole dollars). */
export const ROUTE_THIN_USD = 30_000;
/**
 * Run B11 item 4: a quote's route check runs at most every this many blocks (monitor-file `routeCheckBlocks`), not every
 * pass: about 5 min at Arc's ~0.5 s blocks, ten monitor passes. A failed check is retried next pass (no block is recorded).
 */
export const ROUTE_CHECK_BLOCKS = 600;
/**
 * The in-range notional of a v4 pool (A11 (d)): the USD value its in-range liquidity releases over a price move of
 * ±2 % (198 ticks each way; the position is assumed to span that range, so a narrower one is overstated, never
 * understated). A v3 or Aerodrome CL pool's measure is its TVL (both token balances, in USD).
 */
export const V4_DEPTH_TICKS = 198;
/**
 * Price agreement: within the quote's `maxDeviationBps`. A single-source quote's band is 0 (PRICE-1: nothing to agree
 * with), so the twapGuard band's `warnBps` is used when configured, else this floor.
 */
export const ROUTE_AGREEMENT_FLOOR_BPS = 100;
const E18 = 10n ** 18n;
const pow10 = (n: number) => { if (!Number.isInteger(n) || n < 0 || n > 36) throw Error('unusable token decimals'); return 10n ** BigInt(n); };
/** A USD token amount in raw units, as 1e18 dollars. */
export const usdE18 = (raw: bigint, usdDecimals: number) => raw * E18 / pow10(usdDecimals);
/** A quote amount in raw units at `quoteUsd` (1e18 dollars per whole quote), as 1e18 dollars. */
export const quoteE18 = (raw: bigint, quoteDecimals: number, quoteUsd: bigint) => raw * quoteUsd / pow10(quoteDecimals);
/** TVL (v3, Aerodrome CL): both balances in 1e18 dollars. */
export function tvlUsd(quoteRaw: bigint, quoteDecimals: number, usdRaw: bigint, usdDecimals: number, quoteUsd: bigint): bigint {
    if (quoteRaw < 0n || usdRaw < 0n || quoteUsd < 0n) throw Error('negative balance or price');
    return quoteE18(quoteRaw, quoteDecimals, quoteUsd) + usdE18(usdRaw, usdDecimals);
}
/**
 * In-range notional (v4): with in-range liquidity L at sqrtPriceX96, the token1 a buyer pays to move the price up
 * V4_DEPTH_TICKS (L·Δ√P / 2^96) plus the token0 a seller pays to move it down as far (L·Δ√P·2^96 / (√P·√P_lo)), in dollars.
 */
export function depthUsd(sqrtPriceX96: bigint, liquidity: bigint, quoteIsToken0: boolean, quoteDecimals: number, usdDecimals: number, quoteUsd: bigint): bigint {
    if (sqrtPriceX96 <= 0n) throw Error('uninitialized v4 pool (zero price)');
    if (liquidity < 0n) throw Error('negative liquidity');
    const q96 = 1n << 96n, r = sqrtAtTick(V4_DEPTH_TICKS);
    const hi = sqrtPriceX96 * r / q96, lo = sqrtPriceX96 * q96 / r;
    const amount1 = liquidity * (hi - sqrtPriceX96) / q96;
    const amount0 = liquidity * (sqrtPriceX96 - lo) * q96 / (sqrtPriceX96 * lo);
    const [quoteRaw, usdRaw] = quoteIsToken0 ? [amount0, amount1] : [amount1, amount0];
    return tvlUsd(quoteRaw, quoteDecimals, usdRaw, usdDecimals, quoteUsd);
}
/** The arithmetic-mean tick of an `observe([window, 0])` answer (OracleLibrary.consult rounds toward negative infinity), as sqrtPriceX96. */
export function twapSqrt(tickCumulatives: readonly bigint[], window: number): bigint {
    if (tickCumulatives.length !== 2 || !Number.isInteger(window) || window <= 0) throw Error('partial price observation');
    const delta = tickCumulatives[1]! - tickCumulatives[0]!, w = BigInt(window);
    let tick = delta / w;
    if (delta < 0n && delta % w !== 0n) tick -= 1n;
    return sqrtAtTick(Number(tick));
}
/** 1e18 dollars as whole dollars (rounded down), for payloads. */
export const wholeUsd = (usd: bigint) => (usd / E18).toString();
export const dollarsE18 = (whole: number) => BigInt(Math.round(whole)) * E18;

/** What the route monitor hands the adapter for one quote's pass: the USD set, the route's primary price and decimals, the agreement band, the TWAP window. */
export interface RouteContext {
    usd: readonly Address[];
    /** 1e18 dollars per whole quote: the registry's TWAP (`priceUsd`), or the primary pool's spot when the registry cannot price. */
    quoteUsd: bigint;
    quoteDecimals: number;
    agreementBps: bigint;
    /** The registered route's TWAP window (its first TWAP pool's), 0 for a current-price route. */
    twapWindow: number;
}

/**
 * A verified alternative route pool for a quote: the venue checked in the registry (`priceVenues`), the candidate
 * bound to the reader of its venue kind (`priceReader(kind)`, then the monitor file's `readers`), its identity
 * confirmed (v3/CL: `factory()`, `token0()`/`token1()`, `fee()`/`tickSpacing()` and the factory's `getPool`; v4: the
 * pool id recomputed from its key), measured in dollars (`usd`: TVL for v3/CL, in-range notional for v4) and priced
 * (`price`, 1e18 dollars per whole quote: the TWAP over the route's window where the venue has one, else spot) against
 * the route's primary (`deviationBps`).
 */
export interface RouteCandidate {
    /** The alert key's pool part: the pool address (v3/CL) or the pool id (v4), lower case. */
    id: string;
    kind: 'v3' | 'cl' | 'v4';
    venue: Address;
    reader: Address;
    quoteIsToken0: boolean;
    usdToken: Address;
    tier: number;
    usd: bigint;
    measure: 'tvl' | 'depth';
    price: bigint;
    priceSource: 'twap' | 'spot';
    deviationBps: bigint;
    pool?: Address;
    poolId?: Hex;
    /** v4 only: the key's tick spacing (run B14: the automatic TWAP guard rebuilds the pool key from the candidate). */
    tickSpacing?: number;
}

/**
 * Run B15 item 1 (contracts AF-255, AF-290): a QUOTE/USD pool on a configured venue the registry has not approved
 * (`priceVenues` false: Aero's full-launch CL factory `0x7F83…9751` until the Safe's runbook §6.7 batch). It is verified
 * and valued exactly as a candidate (its factory confirmed, its dollars and price at the route's primary) but has no
 * reader (the registry binds none to an unapproved venue) and is never a route, guard or deeper-pool candidate: it only
 * feeds the informational `p9:deeper-pool-unapproved`.
 */
export interface UnapprovedCandidate extends Omit<RouteCandidate, 'reader'> { reader: null }
/**
 * Run B16 item 1: an approved venue's pool that could not be verified or valued (an empty Uniswap v3 pool on an unused
 * fee tier: `slot0` is zero and its oracle unwritten), skipped and named; it never aborts the route check.
 */
export interface FailedCandidate { id: string; venue: Address; kind: 'v3' | 'cl' | 'v4'; tier: number; error: string }
/**
 * Run B16b item 1: an approved venue's pool that is uninitialised or empty (`sqrtPriceX96` zero, or in-range liquidity
 * zero with no TWAP history): not a candidate and not a failure. Logged once at info level, never alerted; it is a
 * normal candidate again from the first route check that finds it non-empty.
 */
export interface EmptyCandidate { id: string; venue: Address; kind: 'v3' | 'cl' | 'v4'; tier: number; reason: string }
/**
 * One route check's candidates: on approved venues, on configured but unapproved ones, the unapproved pools that failed
 * verification (skipped, named) and (run B16 item 1, optional for older adapters) the approved ones that failed, and
 * (run B16b item 1) the approved ones that are empty.
 */
export interface RouteCandidateSet { approved: RouteCandidate[]; unapproved: UnapprovedCandidate[]; skipped: { id: string; venue: Address; error: string }[]; failed?: FailedCandidate[]; empty?: EmptyCandidate[] }
