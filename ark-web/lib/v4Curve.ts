/// The v4 line's curve milestone, in one place so nothing can disagree about it.
///
/// 🔴 WHAT IS REAL HERE AND WHAT IS NOT. Read this before changing the copy that
/// renders it.
///
/// REAL: the curve. `ArgusV4HookedPortal` places the whole supply single-sided
/// from the opening price to the maximum usable tick (`:1105`), so every buy
/// walks the price along a deterministic path. That IS a bonding curve — the
/// AMM's own maths is the curve, which is what "virtual" means. The percentage
/// below is a true statement about where the price sits between two valuations.
///
/// NOT REAL: any event at the top, FOR THE LAUNCHES THIS MODULE IS REACHED FOR.
/// The first hooked Portal has no `bondFdvUsdc6`, no `tickBond`, no `bonded`
/// flag and no `bond()`, so nothing happens on chain when its curve reaches
/// 100%. The token is already a live Uniswap v4 pool with nowhere to migrate to.
///
/// 🔴 THAT IS NO LONGER TRUE OF THE HOOKED LINE AS A WHOLE, AND THIS HEADER
/// CLAIMED IT WAS. Portals #4, #5 and #6 record a real `tickBond` per launch
/// and their hooks latch a `bonded` flag inside the swap that crosses it. Those
/// launches never reach this file: `lib/board.ts` routes a row to
/// `curveProgressBps` only when its `tickBond` is null, and to
/// `bondProgressBps` against the real milestone otherwise. So the arithmetic
/// below is untouched by that change and its SCOPE is now one Portal, not a
/// line.
///
/// So the FIGURE may be shown and the MILESTONE may be named. The words
/// "graduates", "migrates" and "bonds" must not be used of a launch with no
/// milestone, because each of them promises an event that will never happen to
/// it. What is true of every hooked launch, milestone or not, is that there is
/// no `bond()` and no `bondable()` for anyone to call: where a latch exists the
/// hook does it itself, inside `afterSwap`.
///
/// WHEN THE REAL ONE SHIPS, this file is what it replaces: the target stops
/// being a constant here and starts being a field on the launch record, and the
/// stage gains a genuine bonded state. Everything reading `curveProgressBps`
/// keeps working.

/// Every launch on this line opens at the same valuation - `START_FDV_USDC6` in
/// `app/create/page.tsx` - and the create screen offers no control over it.
export const V4_CURVE_START_USDC6 = 2_500n * 1_000_000n;

/// The milestone. A PRODUCT number, not a chain fact: nothing on chain knows it,
/// which is why it lives here rather than being read from a launch.
export const V4_CURVE_TARGET_USDC6 = 45_000n * 1_000_000n;

/// How far a hooked launch has travelled from its opening valuation toward the
/// milestone, in basis points, clamped to [0, 10000].
///
/// Returns null when the market cap could not be read - which is not zero, and
/// the difference is the one this codebase keeps having to relearn. A caller
/// that renders null as 0% is claiming a token has not moved when the truth is
/// that nobody looked.
export function curveProgressBps(marketCapUsdc6: bigint | null): number | null {
    if (marketCapUsdc6 === null) return null;
    const span = V4_CURVE_TARGET_USDC6 - V4_CURVE_START_USDC6;
    if (span <= 0n) return null;
    const travelled = marketCapUsdc6 - V4_CURVE_START_USDC6;
    if (travelled <= 0n) return 0;
    const bps = Number((travelled * 10_000n) / span);
    return bps > 10_000 ? 10_000 : bps;
}

/// How far a launch has travelled from its opening valuation toward its bond
/// milestone, in basis points, measured IN MARKET CAP rather than in ticks.
///
/// 🔴 IT USED TO BE A TICK RATIO, AND THAT WAS TRUE BUT MISLEADING. Ticks
/// are logarithmic in price: a Uniswap price moves by a constant RATIO per
/// tick, not a constant amount. So `(tickNow - tickStart) / (tickBond -
/// tickStart)` is linear in MULTIPLES, and against a milestone the reader has
/// been told is "$45K" it reads wrong in the direction that matters. On a real
/// launch, 29,000 ticks of span:
///
///     tick progress   multiple   market cap
///        25%            2.06x      $5,162
///        50%            4.26x     $10,657
///        75%            8.80x     $22,003
///       100%           18.17x     $45,429
///
/// A trader at $22K saw "75% of milestone" beside a $45K target and reasonably
/// concluded they were three quarters of the way there in money. They were at
/// 45%. The last quarter of that bar was half the total gain.
///
/// THE UNIT ON SCREEN DECIDES THE UNIT OF THE BAR. The figure sits beside a
/// market cap in dollars and a milestone quoted in dollars, so it is measured
/// in dollars. The tick view is the honest AMM view of a mechanism the reader
/// is not looking at.
///
/// SUPPLY CANCELS, so this needs no extra chain read. Market cap is
/// `supply * price`, and the same supply is on both sides of the ratio:
///
///     progress = (capNow - capStart) / (capBond - capStart)
///              = (priceNow - priceStart) / (priceBond - priceStart)
///              = (r - 1) / (R - 1)      with r, R as price ratios from the open
///
/// and a price ratio is `1.0001 ** deltaTick`.
///
/// 🔴 DIRECTION IS TAKEN FROM `tickBond`, NOT ASSUMED. When the token is
/// currency1 its price RISES AS THE TICK FALLS, and `tickBond` then sits BELOW
/// `tickStart` - about two Arc pools in five sort that way. The Portal refuses a
/// launch whose ticks are not ordered to match its side
/// (`ArgusV4HookedPortal:1244`), so the sign of `tickBond - tickStart` is
/// exactly the direction of increase, and multiplying by it turns both
/// orientations into the same rising ratio.
///
/// BOTH MEASURES STILL REACH 100% AT THE SAME INSTANT. At the bond tick, r == R
/// and this returns 10000, which is the same moment the hook latches `bonded`.
/// The two only disagree in the middle, so changing this cannot desynchronise
/// the bar from the actual bonding event.
export function bondProgressBps(
  tickNow: number,
  tickStart: number,
  tickBond: number
): number | null {
  if (!Number.isFinite(tickNow) || !Number.isFinite(tickStart) || !Number.isFinite(tickBond)) {
    return null;
  }
  // Equal ticks is the "no milestone" case, not zero progress: the Portal
  // refuses a launch whose bond tick equals its start tick, so a record where
  // they match came from a line that has no milestone at all.
  if (tickBond === tickStart) return null;

  const dir = tickBond > tickStart ? 1 : -1;
  const R = Math.pow(1.0001, (tickBond - tickStart) * dir);
  if (!(R > 1)) return null;

  const r = Math.pow(1.0001, (tickNow - tickStart) * dir);
  const bps = Math.round(((r - 1) / (R - 1)) * 10_000);
  return bps < 0 ? 0 : bps > 10_000 ? 10_000 : bps;
}
