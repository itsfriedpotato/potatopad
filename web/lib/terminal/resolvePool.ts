import { parseAbi, type Address } from "viem";
import { robinhoodChain } from "@/lib/config";
import { analyticsClient } from "@/lib/robinhoodPublicClient";

/**
 * Resolve a typed 0x address into a pool the terminal can open.
 *
 * The screener only filters the ~150 pools CoinGecko ranks, so a token/pool that
 * isn't in that active set (e.g. a fresh PotatoPad launch) returns nothing from
 * the client-side filter. This is the fallback: given a 40-hex address, decide
 * whether it is already a Uniswap v3 POOL (open it) or a TOKEN (find its pool via
 * the factory), all read-only off the public Robinhood RPC.
 *
 *   - POOL: answers token0() AND tickSpacing(). token0() alone is NOT enough — a
 *     Uniswap v2 pair implements it too, and the pool page is v3-only, so a v2
 *     pair classified as a pool would link to a page that cannot render it.
 *     tickSpacing() is v3-only (verified live: a Robinhood v3 pool returns 60).
 *   - TOKEN: getPool(token, quote, fee) across the WETH/USDG quotes and the four
 *     fee tiers, taking the FIRST non-zero. Ordered so the common case (every
 *     PotatoPad coin is WETH / 1%) resolves on the first call.
 */

// Uniswap v3 factory on Robinhood (same address used by the positions page).
const V3_FACTORY = "0x1f7d7550b1b028f7571e69a784071f0205fd2efa" as Address;
// Canonical WETH — the quote every PotatoPad pool pairs against. Verified on-chain.
const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73" as Address;
// USDG (Global Dollar) — the stablecoin quote a handful of Robinhood pools use.
// Address confirmed live on-chain (symbol() == "USDG").
const USDG = "0x5fc5360d0400a0fd4f2af552add042d716f1d168" as Address;
// Quote precedence and fee-tier precedence for token -> pool resolution.
const QUOTES: readonly Address[] = [WETH, USDG];
const FEES: readonly number[] = [10_000, 3000, 500, 100];
const ZERO = "0x0000000000000000000000000000000000000000";

const FACTORY_ABI = parseAbi(["function getPool(address, address, uint24) view returns (address)"]);
const POOL_ABI = parseAbi([
  "function token0() view returns (address)",
  // v3-only. A Uniswap v2 pair has token0()/token1() but no tick spacing.
  "function tickSpacing() view returns (int24)",
]);

/** A plain 20-byte (40-hex) address — NOT a v4 PoolId (64-hex); this path is v3 only. */
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** True when `s` (trimmed) is a full 40-hex 0x address. */
export function isHexAddress(s: string): boolean {
  return ADDRESS_RE.test(s.trim());
}

export interface PoolResolution {
  /** The pool address to open at /terminal/<pool> (lowercased). */
  pool: Address;
  /** Whether the typed address was itself the pool, or a token we mapped to one. */
  via: "pool" | "token";
}

/**
 * What a lookup produced:
 *   - PoolResolution → a v3 pool the terminal can open.
 *   - `{ via: "unsupported" }` → a pool-like contract (answers token0()) that is
 *     NOT a v3 pool, e.g. a Uniswap v2 pair. The pool page is v3-only, so this
 *     must be reported as unsupported rather than linked to.
 *   - `null` → nothing on-chain matches.
 */
export type ResolveOutcome = PoolResolution | { via: "unsupported" } | null;

/**
 * Resolve a 40-hex address to a v3 pool, or `null` when nothing on-chain matches.
 * Read-only: a token0()+tickSpacing() probe plus, if needed, factory getPool()
 * lookups.
 */
export async function resolvePoolRef(input: string): Promise<ResolveOutcome> {
  const trimmed = input.trim();
  if (!ADDRESS_RE.test(trimmed)) return null;
  const address = trimmed.toLowerCase() as Address;
  const client = analyticsClient(robinhoodChain.id);

  // 1) Already a pool? token0() answers on a v3 pool — but ALSO on a Uniswap v2
  //    pair, so it is not on its own a v3 discriminator. Confirm with the v3-only
  //    tickSpacing(); a v2 pair (or anything else pool-shaped) fails that probe and
  //    is reported as unsupported instead of linking to the v3-only pool page.
  //    An ERC20 / EOA / no-code address fails token0() and falls through.
  let isPoolShaped = false;
  try {
    await client.readContract({ address, abi: POOL_ABI, functionName: "token0" });
    isPoolShaped = true;
  } catch {
    /* not a pool — fall through to token resolution */
  }
  if (isPoolShaped) {
    try {
      await client.readContract({ address, abi: POOL_ABI, functionName: "tickSpacing" });
      return { pool: address, via: "pool" };
    } catch {
      return { via: "unsupported" };
    }
  }

  // 2) Treat as a token: first non-zero getPool across quotes x fees, in order.
  //    getPool is a pure mapping read — it returns the zero address for a missing
  //    pool and NEVER reverts, so any throw here is a transport/RPC failure. We
  //    deliberately let it propagate (rather than swallow it) so the caller can
  //    tell "no pool exists" (null) apart from "couldn't reach the chain" (throw).
  for (const quote of QUOTES) {
    for (const fee of FEES) {
      const p = (await client.readContract({
        address: V3_FACTORY,
        abi: FACTORY_ABI,
        functionName: "getPool",
        args: [address, quote, fee],
      })) as Address;
      if (p && p.toLowerCase() !== ZERO) {
        return { pool: p.toLowerCase() as Address, via: "token" };
      }
    }
  }

  return null;
}
