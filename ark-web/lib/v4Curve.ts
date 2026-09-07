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
/// NOT REAL: any event at the top. The v4 line has NO `bondFdvUsdc6`, no
/// `tickBond`, no `bonded` flag and no `bond()` — `ArgusV4HookedPortal` mentions
/// bonding exactly once, in a comment saying there is none, against fifty
/// mentions in `ArgusPortal`. Nothing happens on chain when this reaches 100%.
/// The token is already a live Uniswap v4 pool and there is nowhere for it to
/// migrate to.
///
/// So the FIGURE may be shown and the MILESTONE may be named. The words
/// "graduates", "migrates" and "bonds" must not be used of this line, because
/// each of them promises a transaction that will never appear. `launchStage`
/// gives hooked rows `"unknown"` rather than `"bondable"` for exactly that
/// reason, and this module deliberately does not change that.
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
