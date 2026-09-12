/// WHAT AN OPENING BUY ACTUALLY BUYS, IN TOKENS AND IN SUPPLY.
///
/// 🔴 THE NAIVE ANSWER IS `amount / openingPrice` AND IT IS WRONG IN THE ONE
/// DIRECTION THAT MATTERS. The dev buy is not priced at the opening tick, it is
/// a real Uniswap v4 swap executed inside the launch transaction
/// (`ArgusV4DevBuyERC20.unlockBody`), so it walks the curve it is buying from.
/// Dividing by the opening price OVERSTATES the tokens received, and the
/// overstatement grows with the size of the buy: at $100 it is 4% high, at
/// $2,500 it is 101% high. A creator doing a large opening buy is exactly the
/// creator the naive figure misleads most.
///
/// WHAT THIS FILE COMPUTES INSTEAD, and why it can be exact rather than a
/// guess. `ArgusV4Portal7._mintCurve` places the WHOLE supply as ONE
/// single-sided range from the opening tick to the usable extreme, and nothing
/// else is in the pool. A single range is constant liquidity, so over the
/// entire journey the pool is an ordinary constant-product AMM with virtual
/// reserves `(tokenReserve, quoteReserve)` read off that one position. That
/// makes the answer a closed form rather than a simulation:
///
///     tokensOut = tokenReserve * netIn / (quoteReserve + netIn)
///
/// MEASURED AGAINST THE REAL CHAIN RATHER THAN ASSERTED. Driving four opening
/// buys through Arc mainnet's own PoolManager on a fork, this arithmetic agreed
/// with the tokens the creator actually received to within 2 parts in 1e10:
///
///     offered   tax    creator received (fork)      this file, relative error
///     $100      0%     38375899994266864616614177   2.0e-10
///     $100      5%     36457104994553521385783469   2.0e-10
///     $2,500    0%     499420464572282528519745402  1.0e-10
///     $50,000   0%     499984081871809281045176815  3.6e-11  (ceiling bound)
///
/// The residue is v4's own per-step integer rounding plus the fact that the
/// range stops at `MAX_USABLE_TICK` rather than at infinity, which is a
/// correction of about 1e-28. Both are many orders below anything rendered, so
/// the figures this produces are stated plainly rather than hedged.
///
/// THREE THINGS BITE BEFORE THE CURVE DOES, and leaving any of them out would
/// print a number that is too large:
///
///   1. THE POOL'S OWN 1% FEE. v4 takes it off the INPUT before the swap step
///      runs (`amountRemainingLessFee`), so only 99 cents of every dollar
///      reaches the curve.
///   2. THE CREATOR'S OWN BUY TAX. The opening buy is exempt from the ANTI
///      SNIPE tax and from nothing else: `ArgusV4TaxHook.afterSwap` sets
///      `rate = buyTaxBps` and only then skips `snipeBps` for the Portal. The
///      tax comes out of the unspecified leg, which on an exact-input buy is
///      the TOKEN output, so the creator receives the post-tax amount. The
///      contracts' own fork tests say so twice, next to each other:
///      `test_D1_theOpeningBuyPaysNoOpeningTax` and
///      `test_D1_theOpeningBuyStillPaysTheCreatorsOwnTax`.
///   3. THE PRICE CEILING, which binds far sooner than anyone expects. The swap
///      carries a `sqrtPriceLimitX96` of `DEV_BUY_MAX_TICK_MOVE` ticks, which
///      is 4x of PRICE, and price moves as the SQUARE of the reserve ratio. So
///      the ceiling is reached at a net input equal to the opening valuation,
///      which on this pad is about $2,481, or about $2,506 once the pool fee is
///      added back. Past that the swap stops filling and the Portal refunds the
///      difference in the same transaction. A creator typing $5,000 needs to be
///      told about the $2,494 coming back, not handed a token count.
///
/// WHAT IS NOT MODELLED, said out loud rather than left to be discovered:
///
///   - A NON-ZERO v4 PROTOCOL FEE. Arc's PoolManager charges none on these
///     pools today, and `POOL_FEE` is a static 1% (`ArgusV4Portal7:1394` refuses
///     the dynamic-fee flag), so the input haircut is exactly 1%. Were a
///     protocol fee ever switched on, every figure here would read high.
///   - `devBuyMaxBps`. The Portal can cap an opening buy by SUPPLY as well as
///     by price, and a buy over that cap REVERTS rather than refunding. It
///     cannot bind on the live pad: the price ceiling already stops at 50% of
///     supply and the deployed value is 10000, which is 100%. A Portal deployed
///     with a cap under 5000 would revert on a size this file reports as fine.

const Q96 = 1n << 96n;
const MIN_TICK = -887_272;
const MAX_TICK = 887_272;
const MIN_SQRT_RATIO = 4_295_128_739n;
const MAX_SQRT_RATIO = 1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_342n;

/// v4 states a swap fee in hundredths of a basis point, so 1_000_000 is 100%.
const MAX_SWAP_FEE = 1_000_000n;

/// `TickMath.getSqrtRatioAtTick`, transcribed. The constants are Uniswap's own
/// and are not derived from anything: each is `1.0001 ** (-2 ** i / 2)` in
/// Q128, precomputed, so the whole function is one pass over the bits of the
/// tick rather than a power.
///
/// 🔴 THE FINAL SHIFT ROUNDS UP, AND IT IS NOT DECORATION. `(ratio >> 32) + (0
/// or 1)` is what makes this agree with the chain to the wei: with a plain
/// truncating shift the liquidity derived below comes out one unit light, and
/// one unit of liquidity against 1e27 of supply is a token count that is wrong
/// in its last digits for no visible reason. Verified by running
/// `ArgusV4Curve.liquidityForWholeSupply` under forge on the pad's own
/// constants and matching the result here exactly: 1575037795897358225.
function sqrtRatioAtTick(tick: number): bigint {
  const absTick = BigInt(tick < 0 ? -tick : tick);
  let ratio =
    (absTick & 0x1n) !== 0n
      ? 0xfffcb933bd6fad37aa2d162d1a594001n
      : 0x100000000000000000000000000000000n;
  const steps: readonly (readonly [bigint, bigint])[] = [
    [0x2n, 0xfff97272373d413259a46990580e213an],
    [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn],
    [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
    [0x10n, 0xffcb9843d60f6159c9db58835c926644n],
    [0x20n, 0xff973b41fa98c081472e6896dfb254c0n],
    [0x40n, 0xff2ea16466c96a3843ec78b326b52861n],
    [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n],
    [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
    [0x200n, 0xf987a7253ac413176f2b074cf7815e54n],
    [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n],
    [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n],
    [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n],
    [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n],
    [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n],
    [0x8000n, 0x31be135f97d08fd981231505542fcfa6n],
    [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
    [0x20000n, 0x5d6af8dedb81196699c329225ee604n],
    [0x40000n, 0x2216e584f5fa1ea926041bedfe98n],
    [0x80000n, 0x48a170391f7dc42444e8fa2n],
  ];
  for (const [bit, mul] of steps) {
    if ((absTick & bit) !== 0n) ratio = (ratio * mul) >> 128n;
  }
  if (tick > 0) ratio = ((1n << 256n) - 1n) / ratio;
  const shifted = ratio >> 32n;
  return ratio % (1n << 32n) === 0n ? shifted : shifted + 1n;
}

/// The greatest tick whose sqrt price is at or below `sqrtPriceX96`.
///
/// 🔴 A BINARY SEARCH RATHER THAN A PORT OF `getTickAtSqrtRatio`, ON PURPOSE.
/// That function is a twenty-step fixed-point logarithm ending in a two-way
/// comparison, and its DEFINITION is exactly the predicate searched here, so a
/// search over the exact `sqrtRatioAtTick` is the same answer with nothing left
/// to transcribe incorrectly. Confirmed against the chain's own routine on the
/// pad's constants: both orientations of the opening price give -405323 and
/// 405322, which is what forge reports for `TickMath.getTickAtSqrtRatio`.
function tickAtSqrtRatio(sqrtPriceX96: bigint): number {
  let lo = MIN_TICK;
  let hi = MAX_TICK;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (sqrtRatioAtTick(mid) <= sqrtPriceX96) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/// OpenZeppelin's `Math.sqrt`, which floors. Newton's method converges from
/// above, so the loop ends on the first non-decreasing step.
function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/// `ArgusV4Curve.sqrtPriceX96FromFdv`, transcribed including its refusals.
function sqrtPriceX96FromFdv(tokenIsToken0: boolean, supply18: bigint, fdvUsdc6: bigint): bigint | null {
  const [amount0, amount1] = tokenIsToken0 ? [supply18, fdvUsdc6] : [fdvUsdc6, supply18];
  if (amount0 <= 0n || amount1 <= 0n) return null;
  if (amount1 / amount0 >= 1n << 128n) return null;
  const sqrtPriceX96 = isqrt((amount1 * (1n << 128n)) / amount0) << 32n;
  if (sqrtPriceX96 < MIN_SQRT_RATIO || sqrtPriceX96 >= MAX_SQRT_RATIO) return null;
  return sqrtPriceX96;
}

/// `ArgusV4Curve.alignToSpacing`. Solidity truncates division toward zero, so
/// the negative half needs its own branch or every tick below zero rounds the
/// wrong way. `Math.trunc` is the same truncation, which is why it is used here
/// rather than `Math.floor`.
function alignToSpacing(tick: number, spacing: number): number {
  let q = Math.trunc(tick / spacing);
  const r = tick % spacing;
  if (r >= spacing / 2) q += 1;
  else if (r <= -spacing / 2) q -= 1;
  return q * spacing;
}

/// The pool the pad opens, reduced to the two virtual reserves and the ceiling.
export type CurveReserves = {
  /// The opening tick, snapped to the pool's spacing exactly as the Portal
  /// snaps it. Not rendered anywhere; kept so a test can pin it.
  tickStart: number;
  /// Tokens in the curve at the opening price, 18dp. Marginally under the true
  /// supply, because the range stops at the usable extreme rather than at
  /// infinity.
  tokenReserve18: bigint;
  /// The quote the curve behaves as though it holds, 6dp. This is the OPENING
  /// VALUATION AS THE POOL SEES IT, which is NOT the requested FDV: snapping
  /// the opening tick to the 200 spacing moves it, and on the pad's constants
  /// it lands at $2,480.744058 against a requested $2,500. Three quarters of a
  /// percent, which is small but visible in a figure quoted to two decimals.
  quoteReserve6: bigint;
  /// The most quote that can reach the curve before the price ceiling stops the
  /// swap, 6dp, measured AFTER the pool fee. See the file header.
  maxNetIn6: bigint;
};

/// The reserves of a launch that has not happened yet.
///
/// 🔴 BOTH ORIENTATIONS ARE COMPUTED AND REQUIRED TO AGREE, BECAUSE THE FORM
/// CANNOT KNOW WHICH ONE IT WILL GET. Whether the launched token sorts above or
/// below the quote asset is decided by the mined token address, which does not
/// exist while the creator is typing. Roughly two Arc pools in five sort the
/// second way, so guessing would be wrong that often.
///
/// On the pad's own constants the two agree to the unit - the quote reserve is
/// 2480744058 either way, and the ceiling is 2480586108 either way - because
/// the snapped tick has the same magnitude on both sides. THAT IS NOT A
/// THEOREM, it is a property of these numbers, so it is checked here at runtime
/// rather than asserted in a comment. If a future supply or opening valuation
/// makes the two sides disagree, this returns null and the screen says nothing,
/// which is the correct answer to "what will this buy" when it depends on a
/// coin flip nobody has tossed yet.
export function curveReserves(args: {
  supply18: bigint;
  startFdvUsdc6: bigint;
  tickSpacing: number;
  maxUsableTick: number;
  maxTickMove: number;
}): CurveReserves | null {
  const {supply18, startFdvUsdc6, tickSpacing, maxUsableTick, maxTickMove} = args;
  if (supply18 <= 0n || startFdvUsdc6 <= 0n) return null;
  if (!Number.isInteger(tickSpacing) || tickSpacing <= 0) return null;
  if (!Number.isInteger(maxUsableTick) || maxUsableTick <= 0 || maxUsableTick > MAX_TICK) return null;
  if (!Number.isInteger(maxTickMove) || maxTickMove <= 0) return null;

  const sides = [true, false].map((tokenIsToken0) =>
    oneSide(tokenIsToken0, supply18, startFdvUsdc6, tickSpacing, maxUsableTick, maxTickMove)
  );
  const [a, b] = sides;
  if (a === null || b === null) return null;

  // The two orientations differ only in accumulated integer rounding, so they
  // are compared with a tolerance rather than for equality. One part in 1e12 is
  // roughly a million times tighter than the two decimal places anything here
  // is rendered to, and roughly a billion times looser than the difference
  // actually measured, so it separates "the same answer" from "a different
  // answer" without ever tripping on dust.
  if (!closeEnough(a.quoteReserve6, b.quoteReserve6)) return null;
  if (!closeEnough(a.tokenReserve18, b.tokenReserve18)) return null;
  if (!closeEnough(a.maxNetIn6, b.maxNetIn6)) return null;

  return a;
}

function closeEnough(x: bigint, y: bigint): boolean {
  if (x <= 0n || y <= 0n) return false;
  const diff = x > y ? x - y : y - x;
  return diff * 1_000_000_000_000n <= x;
}

function oneSide(
  tokenIsToken0: boolean,
  supply18: bigint,
  startFdvUsdc6: bigint,
  tickSpacing: number,
  maxUsableTick: number,
  maxTickMove: number
): CurveReserves | null {
  const sqrtOpen = sqrtPriceX96FromFdv(tokenIsToken0, supply18, startFdvUsdc6);
  if (sqrtOpen === null) return null;

  const tickStart = alignToSpacing(tickAtSqrtRatio(sqrtOpen), tickSpacing);
  if (tickStart <= -maxUsableTick || tickStart >= maxUsableTick) return null;

  // `ArgusV4Portal7._openPool`: the position runs from the opening tick to the
  // usable extreme ON THE SIDE THE TOKEN SITS. The curve deliberately does not
  // stop at the bond milestone, so there is exactly one range and its liquidity
  // is constant for the whole of any opening buy.
  const [tickLower, tickUpper] = tokenIsToken0
    ? [tickStart, maxUsableTick]
    : [-maxUsableTick, tickStart];
  const sqrtLower = sqrtRatioAtTick(tickLower);
  const sqrtUpper = sqrtRatioAtTick(tickUpper);
  if (sqrtUpper <= sqrtLower) return null;

  // `ArgusV4Curve.liquidityForWholeSupply`, both branches.
  const liquidity = tokenIsToken0
    ? (supply18 * ((sqrtLower * sqrtUpper) / Q96)) / (sqrtUpper - sqrtLower)
    : (supply18 * Q96) / (sqrtUpper - sqrtLower);
  if (liquidity <= 0n) return null;

  // The two virtual reserves of a constant-product pool holding this liquidity
  // at this price. `above` is the currency0 side and `below` the currency1
  // side, which orientation then assigns to token and quote.
  const sqrtStart = sqrtRatioAtTick(tickStart);
  const above = (liquidity * Q96) / sqrtStart;
  const below = (liquidity * sqrtStart) / Q96;
  const [tokenReserve18, quoteReserve6] = tokenIsToken0 ? [above, below] : [below, above];

  // 🔴 THE CEILING IS A TICK MOVE, SO IT IS MEASURED IN TICKS, NOT IN A
  // MULTIPLE. `ArgusV4DevBuyERC20._priceLimit` reads the pool's tick, which at
  // this moment is still the opening tick, and limits the swap to
  // `DEV_BUY_MAX_TICK_MOVE` away from it in whichever direction a buy pushes.
  // Converting that to a price multiple first and back to an amount second
  // loses the exactness this whole file exists for, so the limit price is taken
  // from the tick directly.
  const limitTick = tokenIsToken0 ? tickStart + maxTickMove : tickStart - maxTickMove;
  if (limitTick < MIN_TICK || limitTick > MAX_TICK) return null;
  const sqrtLimit = sqrtRatioAtTick(limitTick);
  const maxNetIn6 = tokenIsToken0
    ? (liquidity * (sqrtLimit - sqrtStart)) / Q96
    : (liquidity * Q96 * (sqrtStart - sqrtLimit)) / (sqrtStart * sqrtLimit);
  if (maxNetIn6 <= 0n) return null;

  return {tickStart, tokenReserve18, quoteReserve6, maxNetIn6};
}

export type DevBuyPreview = {
  /// What the creator ends up holding, 18dp, AFTER their own buy tax.
  tokens18: bigint;
  /// That as a share of total supply, in basis points. Floored, so it never
  /// claims more than was bought.
  supplyBps: number;
  /// What the buy actually spends, 6dp.
  spent6: bigint;
  /// What comes straight back in the same transaction, 6dp. Zero unless the
  /// price ceiling stopped the swap early.
  refund6: bigint;
  /// The ceiling bound. When this is true `spent6` is less than what was
  /// offered and the creator needs to be told so.
  capped: boolean;
};

/// What `offered6` of quote buys, given the curve it is buying from.
///
/// Returns null for anything that is not a buy: nothing typed, zero, a
/// negative, or an amount too small to move a single 6dp unit. Null means the
/// screen renders nothing, which is the honest answer to a question nobody has
/// finished asking.
export function previewDevBuy(
  curve: CurveReserves,
  args: {offered6: bigint; supply18: bigint; buyTaxBps: number; poolFeePips: number}
): DevBuyPreview | null {
  const {offered6, supply18, buyTaxBps, poolFeePips} = args;
  if (offered6 <= 0n || supply18 <= 0n) return null;
  if (!Number.isInteger(buyTaxBps) || buyTaxBps < 0 || buyTaxBps > 10_000) return null;
  if (!Number.isInteger(poolFeePips) || poolFeePips < 0) return null;
  const feePips = BigInt(poolFeePips);
  if (feePips >= MAX_SWAP_FEE) return null;

  // v4's `SwapMath.computeSwapStep` takes the pool fee off the input BEFORE the
  // step runs, for an exact-input swap: `amountRemainingLessFee`. So this is the
  // money that actually reaches the curve.
  let net6 = (offered6 * (MAX_SWAP_FEE - feePips)) / MAX_SWAP_FEE;
  if (net6 <= 0n) return null;

  let spent6 = offered6;
  const capped = net6 > curve.maxNetIn6;
  if (capped) {
    net6 = curve.maxNetIn6;
    // At the limit v4 charges the fee on what was actually filled, rounding up:
    // `feeAmount = mulDivRoundingUp(amountIn, feePips, MAX_SWAP_FEE - feePips)`.
    // The rest never leaves the creator's wallet in the first place, because
    // `ArgusV4DevBuyERC20` hands the difference straight back.
    const fee6 = ceilDiv(net6 * feePips, MAX_SWAP_FEE - feePips);
    spent6 = net6 + fee6;
    if (spent6 > offered6) spent6 = offered6;
  }

  // The curve itself. One range means constant liquidity, which means constant
  // product against the virtual reserves above.
  const gross18 = (curve.tokenReserve18 * net6) / (curve.quoteReserve6 + net6);
  if (gross18 <= 0n) return null;

  // The creator's own tax, taken by the hook out of the token leg. Floored the
  // way `ArgusV4TaxHook._feeOn` floors it, so this never reports the creator
  // keeping less than they will.
  const tax18 = (gross18 * BigInt(buyTaxBps)) / 10_000n;
  const tokens18 = gross18 - tax18;

  return {
    tokens18,
    supplyBps: Number((tokens18 * 10_000n) / supply18),
    spent6,
    refund6: offered6 - spent6,
    capped,
  };
}

function ceilDiv(a: bigint, b: bigint): bigint {
  return a === 0n ? 0n : (a - 1n) / b + 1n;
}

/// A share of supply, for a line of muted text under an input.
///
/// TWO DECIMAL PLACES, because the interesting range is a few percent and one
/// place would render most real opening buys as "4%" flat. Below a hundredth of
/// a percent the figure stops being a number anybody acts on, so it is named
/// rather than rounded to "0.00%", which reads as nothing at all.
export function formatSupplyShare(bps: number): string {
  if (!Number.isFinite(bps) || bps < 0) return "";
  if (bps === 0) return "under 0.01%";
  return `${(bps / 100).toFixed(2)}%`;
}

/// A token count, compact, for the same line.
///
/// 🔴 THE SUPPLY IS A BILLION, so a full count is ten digits and drowns the
/// percentage sitting next to it, which is the figure being read. Compact at
/// three significant figures instead. It is rounded and looks rounded, which is
/// the point: the percentage carries the precision.
export function formatTokenCount(tokens18: bigint): string {
  const n = Number(tokens18) / 1e18;
  if (!Number.isFinite(n) || n < 0) return "";
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
  if (n >= 1) return n.toFixed(0);
  if (n > 0) return "under 1";
  return "0";
}
