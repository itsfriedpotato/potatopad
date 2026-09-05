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
const BPS = 10_000n;

/// Slippage floor on every swap. Not a preference and not exposed as one.
///
/// Lived as an identical private const in BOTH panels until now, which is the
/// worst place for a number that has to be the same in both: nothing would have
/// failed if one of them had drifted. The quote below is computed from pool
/// state assuming constant liquidity, so a trade crossing a tick boundary fills
/// WORSE than quoted, and anyone trading between the quote and the mined block
/// moves it further. `amountOutMinimum` is the only thing between a user and an
/// arbitrarily bad fill, and a swap sent with zero there is precisely the shape
/// a sandwich bot exists to find.
export const SLIPPAGE_BPS = 100n; // 1%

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
  //
  // `pollingInterval` is stated because viem's default is 4000ms and Arc
  // produces a block every ~0.506s. Anything waiting on this client - a receipt
  // here, the fee locker's collect(), the launch screen - spends up to eight
  // blocks of dead time after the transaction is already mined, which on this
  // chain is the whole difference between "instant" and "did that work?".
  return createPublicClient({chain: arc, transport: arcTransport(), pollingInterval: 1_500});
}

/// A read client over the WALLET's own connection.
///
/// THE DEFECT THIS FIXES, which both trade panels shipped: they waited for
/// their own transactions on `publicClient()`, and with NO timeout at all. Ours
/// is not the sibling site's rotating pool of public endpoints - it is one
/// upstream behind /api/rpc - so the failure is not "endpoints disagree about
/// the head". It is worse in a quieter way. A single upstream that lags, rate
/// limits, or answers `null` once for a receipt that exists leaves
/// `waitForTransactionReceipt` polling forever, because nothing was ever told
/// to stop. The panel then sits on "Approving" while the wallet has long since
/// shown Approved, AND THE SWAP THAT FOLLOWS NEVER FIRES. A user reported
/// exactly that on the sibling site.
///
/// The wallet is the party that SENT the transaction, over a connection that by
/// definition has it, so anything about the user's own transactions is asked
/// here. The proxy keeps the job it is actually good at: quoting a pool for a
/// visitor who has no wallet at all.
///
/// Returns null when there is no injected wallet, so callers fall back to the
/// proxy rather than crashing. Note this client is NOT a substitute for
/// `ensureArc`: it is built with `chain: arc` but a wallet pointed at another
/// network will answer its reads from that network, which is how an
/// `allowance` read comes back as `0x`.
export function walletPublicClient(chosen?: Eip1193 | null) {
  try {
    return createPublicClient({
      chain: arc,
      transport: custom(injected(chosen) as never),
      pollingInterval: 1_000,
    });
  } catch {
    return null;
  }
}

/// Wait until the router can actually move `need` of `token`, by asking the
/// token.
///
/// NOT `waitForTransactionReceipt`, and that is the whole point. Waiting on the
/// receipt is waiting for one endpoint to admit the transaction exists. The
/// allowance IS the condition the next step needs, so asking for it directly is
/// both more robust and more honest: it cannot report success before the
/// approval is usable, and it cannot report failure once it is.
///
/// Returns false on timeout rather than throwing, so the caller can say
/// something specific instead of surfacing a library error for a transaction
/// that may well have landed.
export async function waitForAllowance(
  /// Typed by what this function USES, not by which factory made it.
  ///
  /// `ReturnType<typeof publicClient>` would pin this to our own transport, so
  /// passing the wallet-backed client - the whole point of the fix - is a type
  /// error. viem's client types carry the transport in their identity, and two
  /// clients differing only in transport are unrelated types. A structural
  /// parameter states the real requirement: anything that can read a contract.
  client: {
    readContract: (args: {
      address: Address;
      abi: typeof erc20Abi;
      functionName: "allowance";
      args: readonly [Address, Address];
    }) => Promise<bigint>;
  },
  token: Address,
  owner: Address,
  need: bigint,
  {
    timeoutMs = 60_000,
    intervalMs = 1_500,
    /// Stops the poll early. Callers that ask two clients the same question
    /// race them, and without this the LOSER keeps polling to its own deadline
    /// - about forty further `eth_call`s per approval, on the one method Arc
    /// meters separately and has been observed refusing chain-wide.
    signal,
  }: {timeoutMs?: number; intervalMs?: number; signal?: AbortSignal} = {}
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (signal?.aborted) return false;
    try {
      const allowance = await client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: "allowance",
        args: [owner, SWAP_ROUTER],
      });
      if (allowance >= need) return true;
    } catch {
      // A read failed. That is an endpoint problem, not an answer, so it must
      // not be read as "not approved yet" and must not end the wait early.
    }
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/// Gas LIMIT computed through OUR client, so the wallet never has to.
///
/// A wallet asks its own node two things before it can sign: what the call
/// costs (`eth_estimateGas`) and what gas is worth (`eth_getBlockByNumber` /
/// `eth_gasPrice`). Supplying the first means a wallet whose Arc RPC is broken
/// - a user's own network configuration, which the page cannot see or fix - has
/// one less question to fail on. viem surfaces that failure as
/// `The contract function "approve" reverted`, which sends debugging at the
/// contract, the balance and the allowance, none of which are involved.
///
/// GAS LIMIT ONLY. No fee fields, ever. `gasPrice` makes viem build a legacy
/// type-0 transaction; `maxFeePerGas` makes MetaMask reject the whole thing
/// with "the current network does not support EIP-1559" even though the CHAIN
/// plainly does, because the wallet's network ENTRY for Arc may be configured
/// as legacy and the wallet is the one building the transaction. A page cannot
/// read that belief, and a wrong guess about it is a hard rejection rather than
/// a fallback. The gas limit means the same thing under both fee models.
///
/// Every field is optional on the way out: a failure here returns nothing, the
/// wallet estimates as it always did, and this can only ever help.
export async function gasParams(
  client: ReturnType<typeof publicClient>,
  tx: {account: Address; to: Address; data: `0x${string}`; value?: bigint}
): Promise<{gas?: bigint}> {
  try {
    const est = await client.estimateGas({
      account: tx.account,
      to: tx.to,
      data: tx.data,
      value: tx.value ?? 0n,
    });
    // A fifth of headroom. Estimation is exact for a simple transfer and
    // optimistic for anything touching storage it has not touched before.
    return {gas: (est * 12n) / 10n};
  } catch {
    return {};
  }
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
 * reserve, which is the same derivation ArgusConstants.MAX_PRICE_IMPACT_BPS uses.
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

/// The floor the router enforces, from a quote. Applied to the POOL's own
/// output, never to a post-tax figure: SwapRouter02 checks amountOutMinimum
/// against what the pool reported sending, and a taxing token's skim happens
/// inside that same transfer, after the pool has counted it. Passing the net
/// figure loosens the floor by exactly the tax and hands that much to a
/// sandwich.
export function minOut(amountOut: bigint): bigint {
  return (amountOut * (BPS - SLIPPAGE_BPS)) / BPS;
}

/// What a buyer actually RECEIVES after the token's own transfer tax.
///
/// ArgusTaxToken._update, `from == mainPool` branch: the pool transfers out and
/// the token skims `value * buyTaxBps / BPS` on the way, so the wallet ends up
/// with less than the pool sent. Displaying the pool's figure on a taxed token
/// overstates the fill by exactly the buy tax.
export function afterBuyTax(amountOut: bigint, buyTaxBps: number): bigint {
  if (buyTaxBps <= 0) return amountOut;
  return (amountOut * (BPS - BigInt(buyTaxBps))) / BPS;
}

/// The sell tax, as the contract charges it: a SURCHARGE, not a deduction.
///
/// ArgusTaxToken._update, `to == mainPool` branch. The pool must receive the
/// full `value` or v3's own balance check reverts the swap, so a sellable taxed
/// token cannot take its cut out of the sale. It takes it out of whatever the
/// seller still holds afterwards, and CLAMPS it to that remainder:
///
///     uint256 remaining = balanceOf(from);
///     if (surchargeTokens > remaining) surchargeTokens = remaining;
///
/// Which means selling an entire balance leaves no remainder and pays no sell
/// tax at all. That is a deliberate property of the contract, not a rounding
/// artefact: reverting instead is the exact signature honeypot scanners flag.
/// It also means the UI must NOT cap a sell at `balance / (1 + t)` - nothing
/// above that reverts, it simply pays a partial, clamped surcharge, and a cap
/// would forbid the max sell the contract went out of its way to allow.
///
/// The USDC coming back is NOT reduced. Multiplying it by (1 - sellTax)
/// understates the fill.
export function sellSurcharge(amountIn: bigint, balance: bigint, sellTaxBps: number): bigint {
  if (sellTaxBps <= 0 || amountIn <= 0n) return 0n;
  const wanted = (amountIn * BigInt(sellTaxBps)) / BPS;
  const remaining = balance > amountIn ? balance - amountIn : 0n;
  return wanted > remaining ? remaining : wanted;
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
