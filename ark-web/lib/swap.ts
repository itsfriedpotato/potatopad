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
  encodeAbiParameters,
  encodeFunctionData,
  http,
  parseAbi,
  type Address,
  type Hex,
} from "viem";

import {arc} from "@/lib/arc";
import type {Eip1193} from "@/lib/providers";
import {arcTransport} from "@/lib/rpc";
import {ARC_V4, type PoolKey} from "@/lib/v4";

/// USDC's 6dp ERC-20 view. On Arc this is ALSO the gas token: the native 18dp
/// balance and this one are a single balance exactly 1e12 apart. Spending it as
/// swap input while also paying gas in it is why `maxSpendable` exists below.
export const USDC: Address = "0x3600000000000000000000000000000000000000";

/// WHAT A LAUNCH TRADES AGAINST, as the money path needs to know it.
///
/// 🔴 IT IS NOT ALWAYS ARC USDC ANY MORE, AND EVERY FIGURE ON A TRADE PANEL
/// TURNS ON IT. Portal #6 records a quote per launch and its governance can
/// approve others. It has approved ARGUS, an 18-decimal ERC-20, and TWO
/// launches trade against it - BABYARGUS and GIANT, on DIFFERENT hooks. So a
/// panel that pins USDC gets three separate things wrong at once: it names a
/// pool key that was never initialized, it parses and prints the spend leg at
/// 6 decimals when it has 18, and it holds back a gas buffer out of an asset
/// gas is not paid in.
///
/// The plural is worth stating. One alt-quoted launch reads as a special case
/// somebody could hard-code around; two, on two hooks, is a line - and the hook
/// is another of the five pool-key fields, so "the alt quote is ARGUS" tells a
/// reader nothing about which pool a launch trades in.
///
/// `decimals` is READ from the asset, never assumed - see {readQuoteUsd},
/// which is where it comes from. `symbol` is a plain string rather than the
/// nullable one on the launch record: a panel has to print SOMETHING beside a
/// number, so the caller resolves null to a short address before it gets here
/// rather than leaving every call site to remember.
export type SwapQuote = {
  address: Address;
  decimals: number;
  symbol: string;
};

/// Arc USDC, as a {SwapQuote}. The answer for every launch on the pad but the
/// ARGUS-quoted ones, and stated as a constant so the USDC path cannot drift
/// from what it was: 6 decimals, the 6dp view's address, the ticker spelled
/// exactly "USDC".
export const USDC_SWAP_QUOTE: SwapQuote = {address: USDC, decimals: 6, symbol: "USDC"};

/// Whether the asset being spent is the one gas is paid in.
///
/// 🔴 THE GAS BUFFER IS ABOUT THIS, NOT ABOUT BUYING, and conflating the two
/// is the shape of the bug this predicate removes. On Arc the gas token IS
/// USDC, so a buy that spends the whole USDC balance cannot pay for its own
/// transaction - which is why {maxSpendable} exists. A buy that spends ARGUS
/// pays gas out of a DIFFERENT balance, so withholding a quarter of an ARGUS
/// would forbid a max buy for no reason, and adding a 6dp constant to an 18dp
/// amount would misstate what the trade needs.
export function isGasToken(asset: Address): boolean {
  return asset.toLowerCase() === USDC.toLowerCase();
}

/// Uniswap **v3**'s SwapRouter02, and it can only ever route a v3 pool.
///
/// 🔴 IT ROUTES NOTHING ON THE v4 LINE, and that is not a nuance - the v3
/// factory answers the zero address for `getPool(USDC, LOCK, 10000)`, so there
/// is no pool at this router for a hooked launch to trade through. A swap built
/// here for one of those tokens does not fill badly, it reverts. The v4 line
/// goes through `ARC_V4.universalRouter` via {encodeV4ExactInSwap}.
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

/// Permit2's AllowanceTransfer surface, which is all the swap path touches.
///
/// `approve` here is the SIGNATURE-FREE route, deliberately. Permit2's headline
/// feature is a signed permit, and it is the wrong tool for this panel: a
/// signature is single-use against a nonce, has to be produced through
/// `eth_signTypedData_v4`, and buys nothing when the transaction that would
/// carry it is one the user is signing anyway. A plain `approve` costs one more
/// prompt on a token the wallet has never traded and nothing at all after that.
export const permit2Abi = parseAbi([
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
]);

/// The UniversalRouter's one entry point.
export const universalRouterAbi = parseAbi([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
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
export type WaitOpts = {
  timeoutMs?: number;
  intervalMs?: number;
  /// Stops the poll early. Callers that ask two clients the same question race
  /// them, and without this the LOSER keeps polling to its own deadline - about
  /// forty further `eth_call`s per approval, on the one method Arc meters
  /// separately and has been observed refusing chain-wide.
  signal?: AbortSignal;
};

/// The poll both waiters below share. A read that THROWS is an endpoint
/// problem, not an answer: it must not be read as "not approved yet" and must
/// not end the wait early.
async function pollUntil(
  ready: () => Promise<boolean>,
  {timeoutMs = 60_000, intervalMs = 1_500, signal}: WaitOpts = {}
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (signal?.aborted) return false;
    try {
      if (await ready()) return true;
    } catch {
      // Deliberately swallowed; see above.
    }
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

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
  /// 🔴 A PARAMETER, NOT `SWAP_ROUTER`. This was hardcoded to the v3
  /// router, which on the v4 line is not the contract being approved at all -
  /// there the token is approved to PERMIT2. Polling an allowance the user
  /// never granted returns false until the deadline, and the panel then tells
  /// somebody who has just approved that their approval "has not landed yet",
  /// on every trade, forever.
  spender: Address,
  need: bigint,
  opts: WaitOpts = {}
): Promise<boolean> {
  return pollUntil(
    async () =>
      (await client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: "allowance",
        args: [owner, spender],
      })) >= need,
    opts
  );
}

/// Wait until PERMIT2 can move `need` of `token` on the router's behalf.
///
/// A SECOND allowance, and it is not the same question as the one above. The v4
/// UniversalRouter never calls `transferFrom` on a token itself; it asks Permit2
/// to, so a trader needs both `token.allowance(user, permit2)` and
/// `permit2.allowance(user, token, router)`. The second one carries an
/// EXPIRY as well as an amount, and an expired allowance reads as a perfectly
/// healthy non-zero number - so this checks the clock too, against the chain's
/// own rather than the browser's.
export async function waitForPermit2Allowance(
  client: {
    readContract: (args: {
      address: Address;
      abi: typeof permit2Abi;
      functionName: "allowance";
      args: readonly [Address, Address, Address];
    }) => Promise<readonly [bigint, number, number]>;
  },
  token: Address,
  owner: Address,
  spender: Address,
  need: bigint,
  nowSeconds: number,
  opts: WaitOpts = {}
): Promise<boolean> {
  return pollUntil(async () => {
    const [amount, expiration] = await client.readContract({
      address: ARC_V4.permit2,
      abi: permit2Abi,
      functionName: "allowance",
      args: [owner, token, spender],
    });
    return amount >= need && expiration > nowSeconds;
  }, opts);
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
///
/// 🔴 IT IS DENOMINATED IN USDC's 6dp VIEW AND APPLIES TO NOTHING ELSE. A
/// launch quoted in an 18-decimal ERC-20 spends that asset and pays gas out of
/// its USDC balance, so this constant neither bounds the spend nor belongs
/// anywhere near it: subtracting it would forbid a legitimate max buy, and
/// adding it to an 18dp amount would print a "this trade needs" figure that is
/// out by 1e12. Callers gate both on {isGasToken}, never on "is this a buy".
export const GAS_BUFFER_USDC6 = 250_000n;

/// The spendable part of a GAS-TOKEN balance. Callers must have established
/// that the asset is the gas token - see {isGasToken}; this function cannot
/// tell, because a bigint carries no asset.
export function maxSpendable(balanceUsdc6: bigint): bigint {
  return balanceUsdc6 > GAS_BUFFER_USDC6 ? balanceUsdc6 - GAS_BUFFER_USDC6 : 0n;
}

/// The floor the router enforces, from a quote.
///
/// 🔴 WHICH FIGURE THIS IS APPLIED TO INVERTS BETWEEN THE TWO LINES, and
/// applying it to the wrong one is a broken button rather than a bad number.
///
///   - v3 / SwapRouter02: the GROSS output. The router compares
///     `amountOutMinimum` against what the POOL reported sending, and
///     ArgusTaxToken's skim happens inside that same transfer, after the pool
///     has counted it. Passing the net figure loosens the floor by exactly the
///     tax and hands that much to a sandwich.
///   - v4 / UniversalRouter: the NET output. The hook returns a positive delta,
///     `Hooks.afterSwap` does `swapDelta = swapDelta - hookDelta`, and by the
///     time `TAKE_ALL` reads the router's credit the tax is already gone.
///     Passing the gross figure there reverts EVERY swap with
///     `V4TooLittleReceived`. Measured on Arc: a $25 buy on LOCK is credited
///     2,208,109.754 tokens where the pool sent 2,276,401.808.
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

/// What a trader RECEIVES on the v4 line, after the launch's hook has taken its
/// cut.
///
/// ONE FUNCTION FOR BOTH SIDES, and that is the whole difference from the v3
/// pair above. `ArgusV4TaxHook.afterSwap` charges `|unspecified| * rate / BPS`,
/// and on an exact-input swap the unspecified leg is the OUTPUT - whichever way
/// the trade runs. So a v4 buy delivers fewer tokens and a v4 sell delivers
/// fewer DOLLARS, and there is no token surcharge anywhere on this line.
///
/// `rateBps` is the creator's leg plus the opening anti-snipe leg, which the
/// hook publishes as `currentSnipeTaxBps()` precisely so a front end can show
/// it. Both are already summed by the caller.
export function afterHookTax(amountOut: bigint, rateBps: number): bigint {
  if (rateBps <= 0) return amountOut;
  if (rateBps >= 10_000) return 0n;
  return (amountOut * (BPS - BigInt(rateBps))) / BPS;
}

/// Calldata for a single-hop exact-input swap through the v4 UniversalRouter.
///
/// EVERY CONSTANT HERE WAS PROVED BY EXECUTION, not read off a document,
/// because the encoding fails silently in the shape that matters: a wrong field
/// makes `execute` revert with EMPTY data, which is indistinguishable from a
/// dozen other faults. Simulated read-only against Arc with `eth_call` and
/// state overrides, in both directions on the live LOCK pool.
///
/// 🔴 `sqrtPriceLimitX96` IS IN THIS ROUTER'S STRUCT. Uniswap REMOVED that
/// field from `IV4Router.ExactInputSingleParams` in a later release, and every
/// current example encodes the five-field version - which this deployment
/// rejects. The six-field form fills; the five-field form reverts with no
/// reason string. If a future Arc router is redeployed from newer periphery
/// this is the line that has to change, and the symptom will be that every
/// trade fails at signing.
///
/// The command and action bytes:
///   commands `0x10`               V4_SWAP
///   actions  `0x06` `0x0c` `0x0f` SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL
///
/// SETTLE_ALL pays from `msg.sender` through Permit2, and TAKE_ALL delivers to
/// `msg.sender` - which is why this must be called by the TRADER's own wallet
/// and never through a helper contract.
export function encodeV4ExactInSwap(args: {
  key: PoolKey;
  /// True when the INPUT currency is currency0. Derived from the key by the
  /// caller rather than from an address comparison here, so the direction and
  /// the pool id can never be worked out two different ways.
  zeroForOne: boolean;
  amountIn: bigint;
  /// The NET floor - see {minOut}. This is compared against the router's credit
  /// AFTER the hook has taken its tax.
  amountOutMinimum: bigint;
  currencyIn: Address;
  currencyOut: Address;
  /// Unix seconds. The router reverts with `TransactionDeadlinePassed()` past
  /// it, so it must come from the CHAIN's clock and not the browser's - a
  /// machine whose clock runs slow would otherwise sign a transaction that
  /// cannot be mined.
  deadline: bigint;
}): Hex {
  const poolKeyType = {
    type: "tuple",
    components: [
      {name: "currency0", type: "address"},
      {name: "currency1", type: "address"},
      {name: "fee", type: "uint24"},
      {name: "tickSpacing", type: "int24"},
      {name: "hooks", type: "address"},
    ],
  } as const;

  const swapParams = encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          {name: "poolKey", ...poolKeyType},
          {name: "zeroForOne", type: "bool"},
          {name: "amountIn", type: "uint128"},
          {name: "amountOutMinimum", type: "uint128"},
          {name: "sqrtPriceLimitX96", type: "uint160"},
          {name: "hookData", type: "bytes"},
        ],
      },
    ],
    [
      {
        poolKey: args.key,
        zeroForOne: args.zeroForOne,
        amountIn: args.amountIn,
        amountOutMinimum: args.amountOutMinimum,
        // 0 means "no price limit". The floor is amountOutMinimum; a sqrt limit
        // here would silently partial-fill instead of reverting.
        sqrtPriceLimitX96: 0n,
        hookData: "0x",
      },
    ]
  );

  const currencyAndAmount = (currency: Address, amount: bigint) =>
    encodeAbiParameters(
      [
        {name: "currency", type: "address"},
        {name: "amount", type: "uint256"},
      ],
      [currency, amount]
    );

  const v4Input = encodeAbiParameters(
    [
      {name: "actions", type: "bytes"},
      {name: "params", type: "bytes[]"},
    ],
    [
      "0x060c0f",
      [
        swapParams,
        // SETTLE_ALL's second word is a CEILING on what may be pulled, not the
        // amount: exact-input means the pool takes exactly `amountIn`, and this
        // is the guard against a hook that could ask for more.
        currencyAndAmount(args.currencyIn, args.amountIn),
        currencyAndAmount(args.currencyOut, args.amountOutMinimum),
      ],
    ]
  );

  return encodeFunctionData({
    abi: universalRouterAbi,
    functionName: "execute",
    args: ["0x10", [v4Input], args.deadline],
  });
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
