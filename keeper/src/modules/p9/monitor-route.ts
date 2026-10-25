import { parseAbiItem } from 'viem';
import type { Address, Hex } from 'viem';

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

/** An admitted quote recorded from `QuoteAdmitted` (`kind` 0 token, 1 basket; `isUsd`; `decimals`), and the block. */
export interface AdmittedQuote { quote: Address; kind: number; isUsd: boolean; decimals: number; block: string }

/** A hookless v4 pool recorded from `Initialize` (item 2): the key fields and the block it was initialized in. */
export interface V4PoolRecord { poolId: Hex; currency0: Address; currency1: Address; fee: number; tickSpacing: number; block: string }

/** An enumerated candidate before verification: a factory's QUOTE/USD pool at one tier, or a recorded hookless v4 pool. */
export type RouteCandidateSource =
    | { kind: 'v3' | 'cl'; pool: Address; factory: Address; tier: number }
    | { kind: 'v4'; manager: Address; poolId: Hex; currency0: Address; currency1: Address; fee: number; tickSpacing: number };

/**
 * A verified alternative route pool for a quote: the venue checked in the registry (`priceVenues`), the candidate
 * bound to the reader of its venue kind (`priceReader(kind)`, then the monitor file's `readers`), its identity
 * confirmed (v3/CL: `factory()`, `token0()`/`token1()`, `fee()`/`tickSpacing()` and the factory's `getPool`; v4: the
 * pool id recomputed from its key), and its liquidity measured by that reader.
 */
export interface RouteCandidate {
    /** The alert key's pool part: the pool address (v3/CL) or the pool id (v4), lower case. */
    id: string;
    kind: 'v3' | 'cl' | 'v4';
    venue: Address;
    reader: Address;
    quoteIsToken0: boolean;
    usd: Address;
    tier: number;
    liquidity: bigint;
    pool?: Address;
    poolId?: Hex;
}
