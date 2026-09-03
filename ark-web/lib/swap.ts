/// Swap primitives for Arc. No wagmi provider, no connector library.
///
/// The app has wagmi and rainbowkit installed but never wired, and wiring them
/// means a provider tree in layout.tsx. One single-chain, single-hop swap does
/// not need that: viem talks to `window.ethereum` directly through `custom()`,
/// which is the same EIP-1193 object every connector wraps.
import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  http,
  parseAbi,
  type Address,
} from "viem";

import {arc} from "@/lib/arc";
import type {Eip1193} from "@/lib/providers";
import {arcTransport} from "@/lib/rpc";

/// USDC's 6dp ERC-20 view. On Arc this is ALSO the gas token: the native 18dp
/// balance and this one are a single balance exactly 1e12 apart. Spending it as
/// swap input while also paying gas in it is why `maxSpendable` exists below.
export const USDC: Address = "0x3600000000000000000000000000000000000000";
export const SWAP_ROUTER: Address = "0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77";

const Q96 = 1n << 96n;

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function decimals() view returns (uint8)",
]);

export const poolAbi = parseAbi([
  "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)",
  "function liquidity() view returns (uint128)",
  "function token0() view returns (address)",
]);

/// SwapRouter02's struct form: no deadline field, unlike the original router.
export const routerAbi = parseAbi([
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)",
]);

export function publicClient() {
  // NOT `http(arc.rpcUrls.default.http[0])`. That URL is public by construction,
  // so it can only ever be the unkeyed endpoint, and the unkeyed endpoint is the
  // one refusing eth_call. `arcTransport` sends server reads straight to the
  // keyed endpoint and browser reads to our own /api/rpc, and falls back to
  // trace_call when a provider meters eth_call separately. See lib/rpc.ts.
  return createPublicClient({chain: arc, transport: arcTransport()});
}

/// Put the wallet on Arc, or fail trying.
///
/// THIS IS A MONEY-SAFETY GUARD, not a convenience. A wallet sitting on another
/// chain will happily sign a transaction to the same address there, and that
/// address is a different contract - or nothing at all. A `collect()` signed on
/// HyperEVM on 2026-09-03 is what put this here: the hash existed nowhere on
/// Arc, the UI waited forever for a receipt that was never coming, and the fees
/// it was trying to harvest kept accruing.
///
/// `walletClient()` is built with `chain: arc`, so passing NO `chain` override
/// to writeContract makes viem assert the wallet's chain and throw rather than
/// send. That assertion is the backstop. This is the part that tries to fix the
/// mismatch first, so the backstop is not the user's whole experience.
///
/// Passing `chain: null` disables the assertion entirely. Do not.
export async function ensureArc(wc: ReturnType<typeof walletClient>) {
  if ((await wc.getChainId()) === arc.id) return;
  try {
    await wc.switchChain({id: arc.id});
  } catch {
    // 4902 and friends: the wallet has never heard of Arc. Add, then switch.
    await wc.addChain({chain: arc});
    await wc.switchChain({id: arc.id});
  }
}

/// The provider the user chose, or `window.ethereum` when nothing has been
/// chosen.
///
/// Reading the global is what breaks with two wallets installed: every
/// extension writes to that one slot, so the page talks to whichever won the
/// load race rather than the one the user is clicking in. See lib/providers.ts.
/// Callers pass the chosen provider; the fallback exists only for a
/// single-wallet browser, where the distinction is moot, and for the server
/// render, where there is no provider at all.
///
/// Throws when neither is available, which is a state the UI must render rather
/// than a crash: plenty of visitors have no wallet at all.
function injected(chosen?: Eip1193 | null): unknown {
  const eth =
    chosen ??
    (typeof window !== "undefined" ? ((window as {ethereum?: unknown}).ethereum ?? null) : null);
  if (!eth) throw new Error("No wallet found. Install a browser wallet to trade.");
  return eth;
}

export function walletClient(chosen?: Eip1193 | null) {
  return createWalletClient({chain: arc, transport: custom(injected(chosen) as never)});
}

/**
 * Exact-input quote against a constant-liquidity range.
 *
 * There is NO Quoter contract deployed on Arc: both canonical addresses are
 * empty, so this cannot be delegated to the chain and has to be computed here.
 *
 * Verified against the live STEVE/USDC 1% pool: $1 in returns 98.99% of spot,
 * $100 returns 98.74% (25bps impact), $1,000 returns 96.51% (259bps). Those
 * match 0.99/(1+d) where d is the trade as a fraction of the in-range virtual
 * reserve, which is the same derivation ArkConstants.MAX_PRICE_IMPACT_BPS uses.
 *
 * THE ASSUMPTION THAT MATTERS: liquidity is constant across the trade, i.e. the
 * swap stays inside the current tick range. A trade large enough to cross ticks
 * gets LESS than this returns. So this is an optimistic bound, and the caller
 * must set amountOutMinimum from it with real slippage tolerance rather than
 * treating it as a promise.
 */
export function quoteExactInput(
  amountIn: bigint,
  zeroForOne: boolean,
  sqrtPriceX96: bigint,
  liquidity: bigint,
  feePpm: number
): {amountOut: bigint; sqrtPriceAfter: bigint} {
  if (amountIn <= 0n || liquidity <= 0n || sqrtPriceX96 <= 0n) {
    return {amountOut: 0n, sqrtPriceAfter: sqrtPriceX96};
  }
  const inAfterFee = (amountIn * BigInt(1_000_000 - feePpm)) / 1_000_000n;

  if (zeroForOne) {
    // token0 in: price falls.
    const denom = liquidity * Q96 + inAfterFee * sqrtPriceX96;
    const sqrtNew = (liquidity * sqrtPriceX96 * Q96) / denom;
    return {amountOut: (liquidity * (sqrtPriceX96 - sqrtNew)) / Q96, sqrtPriceAfter: sqrtNew};
  }
  // token1 in: price rises.
  const sqrtNew = sqrtPriceX96 + (inAfterFee * Q96) / liquidity;
  const out =
    (liquidity * Q96 * (sqrtNew - sqrtPriceX96)) / (sqrtNew * sqrtPriceX96);
  return {amountOut: out, sqrtPriceAfter: sqrtNew};
}

/// Price impact in bps: the shortfall against a zero-impact fill, WITH THE FEE
/// TAKEN OUT OF THE COMPARISON.
///
/// Excluding the fee is the whole point and the first version of this got it
/// wrong. Comparing the fill against raw spot folds the pool's 1% fee into the
/// impact figure, so a $1 trade on a deep pool reported "1.01% price impact"
/// when its actual impact was about a hundredth of that. The number was
/// dominated by a constant the user cannot change and had already been told
/// about, which makes it useless for the one decision it exists to inform: is
/// my size too big for this pool.
///
/// So the benchmark is what the post-fee input would buy at the current price.
/// What is left is attributable to size alone.
export function impactBps(
  amountIn: bigint,
  amountOut: bigint,
  sqrtPriceX96: bigint,
  zeroForOne: boolean,
  feePpm: number
): number {
  if (amountIn <= 0n || amountOut <= 0n) return 0;
  const inAfterFee = (amountIn * BigInt(1_000_000 - feePpm)) / 1_000_000n;
  const spot = zeroForOne
    ? (inAfterFee * sqrtPriceX96 * sqrtPriceX96) / (Q96 * Q96)
    : (inAfterFee * Q96 * Q96) / (sqrtPriceX96 * sqrtPriceX96);
  if (spot <= 0n) return 0;
  const ratio = Number((amountOut * 10_000n) / spot);
  return Math.max(0, 10_000 - ratio);
}

/// USDC held back so the wallet can still pay for its own transaction.
///
/// Unique to this chain: USDC is the gas token AND the token being spent, so a
/// max-buy that spends the whole balance leaves nothing to pay gas with and
/// reverts on itself. $0.25 is far above the ~$0.01 a swap costs here.
export const GAS_BUFFER_USDC6 = 250_000n;

export function maxSpendable(balanceUsdc6: bigint): bigint {
  return balanceUsdc6 > GAS_BUFFER_USDC6 ? balanceUsdc6 - GAS_BUFFER_USDC6 : 0n;
}

/// Calldata for the swap. Split out so a caller can estimate gas or simulate
/// before sending, and so the "never send value" rule lives in one place.
export function encodeExactInputSingle(args: {
  tokenIn: Address;
  tokenOut: Address;
  fee: number;
  recipient: Address;
  amountIn: bigint;
  amountOutMinimum: bigint;
}) {
  return encodeFunctionData({
    abi: routerAbi,
    functionName: "exactInputSingle",
    args: [
      {
        ...args,
        fee: args.fee,
        // 0 means "no price limit". The slippage floor is amountOutMinimum;
        // a sqrt limit here would silently partial-fill instead of reverting.
        sqrtPriceLimitX96: 0n,
      },
    ],
  });
}
