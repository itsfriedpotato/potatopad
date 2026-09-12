import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {
  curveReserves,
  formatSupplyShare,
  formatTokenCount,
  previewDevBuy,
  type CurveReserves,
} from "./devBuy";

/*//////////////////////////////////////////////////////////////////////////
    THE NUMBERS IN THIS FILE CAME OFF ARC, NOT OUT OF THE ARITHMETIC

    🔴 A CLOSED FORM TESTED AGAINST ITSELF PROVES NOTHING. Every expected value
    below was MEASURED: the reserves and the opening tick by running
    `ArgusV4Curve` under forge on the pad's own constants, and the token amounts
    by launching on a fork of Arc mainnet through the real PoolManager and
    reading `balanceOf(creator)` afterwards. If the arithmetic in devBuy.ts is
    rewritten and these still pass, it still agrees with the chain. If someone
    "simplifies" it into the naive `amount / openingPrice`, the $2,500 row goes
    red by a factor of two.

    HOW TO REGENERATE THEM, because a comment saying "measured" is only useful
    if the measurement can be repeated. In contracts-ark, a fork test extending
    `HookedDevBuyBase` that calls `_launchWithValue(taxBps, tokenIs0, value)`
    and logs `IERC20(L.token).balanceOf(creator)` reproduces every token row;
    `ArgusV4Curve.tickForFdv` and `liquidityForWholeSupply` called directly
    reproduce the reserves.
//////////////////////////////////////////////////////////////////////////*/

/// The pad's own constants, as app/create/page.tsx holds them.
const SUPPLY = 1_000_000_000n * 10n ** 18n;
const START_FDV = 2_500n * 10n ** 6n;
const SPACING = 200;
const MAX_USABLE_TICK = 887_200;
const MAX_TICK_MOVE = 13_863;
const POOL_FEE_PIPS = 10_000;

const PAD = {
  supply18: SUPPLY,
  startFdvUsdc6: START_FDV,
  tickSpacing: SPACING,
  maxUsableTick: MAX_USABLE_TICK,
  maxTickMove: MAX_TICK_MOVE,
};

function padCurve(): CurveReserves {
  const c = curveReserves(PAD);
  assert.ok(c !== null, "the pad's own constants must produce a curve");
  return c;
}

/// Relative difference, as a Number, for comparing 1e27-scale token counts.
function relErr(got: bigint, want: bigint): number {
  const diff = got > want ? got - want : want - got;
  return Number(diff) / Number(want);
}

describe("curveReserves", () => {
  it("snaps the opening tick exactly where the Portal snaps it", () => {
    // `ArgusV4Curve.tickForFdv(true, 1e27, 2500e6, 200)` under forge.
    assert.equal(padCurve().tickStart, -405_400);
  });

  it("reports the opening valuation the POOL sees, not the one that was asked for", () => {
    // 🔴 THIS IS THE ROW THAT CATCHES A REGRESSION TO $2,500. Snapping the
    // opening tick to the 200 spacing moves the valuation, and the direction is
    // not a rounding preference: the raw tick is -405,322.67 and the nearest
    // multiple of 200 is -405,400, which is 77 ticks of price LOWER. Anyone
    // substituting the requested FDV here would print figures about 0.8% high.
    assert.equal(padCurve().quoteReserve6, 2_480_744_058n);
  });

  it("holds effectively the whole supply at the opening price", () => {
    // Two things put the reserve a hair under the true supply: the range stops
    // at MAX_USABLE_TICK rather than at infinity, and the liquidity it is
    // derived from is floored. The second dominates by nine orders of
    // magnitude, and both are quantified here because the closed form leans on
    // them being negligible. Measured: 2.5e-19, or 0.25 of a token in a billion.
    const c = padCurve();
    assert.ok(c.tokenReserve18 < SUPPLY, "the reserve cannot exceed the supply");
    assert.ok(relErr(c.tokenReserve18, SUPPLY) < 1e-17, "the finite range is not negligible after all");
  });

  it("puts the price ceiling at the opening valuation, which is far lower than 4x suggests", () => {
    // `DEV_BUY_MAX_TICK_MOVE` is 4x of PRICE, and price is the SQUARE of the
    // reserve ratio, so the ceiling binds at a net input of one opening
    // valuation. Under $2,481, not under $10,000.
    assert.equal(padCurve().maxNetIn6, 2_480_586_108n);
  });

  it("refuses inputs that cannot make a pool", () => {
    assert.equal(curveReserves({...PAD, supply18: 0n}), null);
    assert.equal(curveReserves({...PAD, startFdvUsdc6: 0n}), null);
    assert.equal(curveReserves({...PAD, tickSpacing: 0}), null);
    assert.equal(curveReserves({...PAD, tickSpacing: 1.5}), null);
    assert.equal(curveReserves({...PAD, maxTickMove: 0}), null);
    // A valuation this large against this supply leaves v4's representable
    // range, which is `sqrtPriceX96FromFdv`'s own refusal.
    assert.equal(curveReserves({...PAD, startFdvUsdc6: 10n ** 60n}), null);
  });
});

describe("previewDevBuy against amounts measured on an Arc fork", () => {
  const call = (offered6: bigint, buyTaxBps: number) =>
    previewDevBuy(padCurve(), {offered6, supply18: SUPPLY, buyTaxBps, poolFeePips: POOL_FEE_PIPS});

  /// Every row: the creator's post-tax balance after a real launch on a fork of
  /// Arc mainnet, through the real PoolManager and the real hook.
  const MEASURED: readonly (readonly [bigint, number, bigint])[] = [
    [100_000_000n, 0, 38_375_899_994_266_864_616_614_177n],
    [100_000_000n, 500, 36_457_104_994_553_521_385_783_469n],
    [2_500_000_000n, 0, 499_420_464_572_282_528_519_745_402n],
    [50_000_000_000n, 0, 499_984_081_871_809_281_045_176_815n],
  ];

  for (const [offered6, taxBps, measured] of MEASURED) {
    it(`matches the chain for $${Number(offered6) / 1e6} at ${taxBps} bps`, () => {
      const p = call(offered6, taxBps);
      assert.ok(p !== null);
      const err = relErr(p.tokens18, measured);
      assert.ok(err < 1e-9, `off the measured amount by ${err}, which is more than rounding`);
    });
  }

  it("spends the whole offer when the ceiling does not bind", () => {
    const p = call(100_000_000n, 100);
    assert.ok(p !== null);
    assert.equal(p.capped, false);
    assert.equal(p.spent6, 100_000_000n);
    assert.equal(p.refund6, 0n);
  });

  it("stops at the ceiling and refunds the rest", () => {
    // The fork spent 2,505,642,535 of the 50,000,000,000 offered. One 6dp unit
    // of slack: v4 rounds the last input step up, so the real spend is a
    // millionth of a dollar above this.
    const p = call(50_000_000_000n, 0);
    assert.ok(p !== null);
    assert.equal(p.capped, true);
    const off = p.spent6 > 2_505_642_535n ? p.spent6 - 2_505_642_535n : 2_505_642_535n - p.spent6;
    assert.ok(off <= 2n, `spend is ${p.spent6}, which is not the measured 2505642535`);
    assert.equal(p.spent6 + p.refund6, 50_000_000_000n, "the offer must be fully accounted for");
    assert.ok(p.refund6 > 47_000_000_000n, "a creator sending $50,000 gets nearly all of it back");
  });

  it("starts capping a cent at a time, which is why the screen does not lead with the ceiling", () => {
    // 🔴 THE REGIME THE `refund6 >= 10_000n` GUARD IN app/create/page.tsx
    // EXISTS FOR. The ceiling is a price rather than a round number, so it
    // begins to bind in the middle of a cent: one 6dp unit over and the refund
    // is one millionth of a dollar. `capped` is true and correct there, and a
    // sentence about money coming back would name $0.00. The guard is in the
    // JSX rather than here because this IS the honest answer, it is just not a
    // sentence worth printing.
    const p = call(2_505_642_535n, 0);
    assert.ok(p !== null);
    assert.equal(p.capped, true);
    assert.ok(p.refund6 > 0n && p.refund6 < 10_000n, `refund was ${p.refund6}, not a sub-cent one`);
  });

  it("never sells more than half the supply, whatever is offered", () => {
    // The ceiling is 4x of price, which is exactly half the tokens gone. This
    // is the guard that a wild number cannot print a nonsense share.
    for (const offered of [10n ** 12n, 10n ** 18n, 10n ** 30n]) {
      const p = call(offered, 0);
      assert.ok(p !== null, `no preview for ${offered}`);
      assert.ok(p.supplyBps <= 5_000, `${offered} claimed ${p.supplyBps} bps of supply`);
      assert.equal(p.capped, true);
    }
  });

  it("is well under the naive amount over opening price, and the gap grows", () => {
    // 🔴 THE WHOLE REASON THIS FILE EXISTS. `offered / openingPrice` is
    // `offered / FDV * supply`, so it is the fraction of the opening valuation
    // spent. The curve gives x/(1+x) of that. At $100 the gap is small; at
    // $2,500 the naive figure claims the entire supply.
    const small = call(100_000_000n, 0);
    const large = call(2_500_000_000n, 0);
    assert.ok(small !== null && large !== null);

    const naive = (offered6: bigint) => Number((offered6 * 10_000n) / START_FDV);
    const smallGap = naive(100_000_000n) / small.supplyBps;
    const largeGap = naive(2_500_000_000n) / large.supplyBps;

    assert.ok(smallGap > 1.03 && smallGap < 1.07, `$100 naive/real was ${smallGap}`);
    assert.ok(largeGap > 1.9, `$2,500 naive/real was ${largeGap}, so the curve is not being walked`);
    assert.ok(largeGap > smallGap, "the overstatement must grow with the size of the buy");
  });

  it("takes the creator's own buy tax out of the tokens, because the opening buy is not exempt", () => {
    // `ArgusV4TaxHook.afterSwap` exempts the Portal from the ANTI SNIPE tax
    // only. Measured on the fork: at 500 bps the creator kept 36,457,104.99 of
    // the 38,375,899.99 an untaxed buy of the same size received, and the
    // splitter holds the difference.
    const free = call(100_000_000n, 0);
    const taxed = call(100_000_000n, 500);
    assert.ok(free !== null && taxed !== null);
    const kept = Number(taxed.tokens18) / Number(free.tokens18);
    assert.ok(Math.abs(kept - 0.95) < 1e-6, `a 5% buy tax left ${kept} of the untaxed amount`);
  });

  it("says nothing rather than something wrong", () => {
    const c = padCurve();
    const base = {supply18: SUPPLY, buyTaxBps: 100, poolFeePips: POOL_FEE_PIPS};
    // Nothing typed, zero, and a negative all mean "there is no opening buy".
    assert.equal(previewDevBuy(c, {...base, offered6: 0n}), null);
    assert.equal(previewDevBuy(c, {...base, offered6: -1n}), null);
    // Under one 6dp unit there is nothing to round to. The form refuses this
    // before it gets here, but a helper that answered it would be answering
    // about a launch the Portal reverts.
    assert.equal(previewDevBuy(c, {...base, offered6: 1n, poolFeePips: 999_999}), null);
    // Nonsense configuration is refused rather than absorbed.
    assert.equal(previewDevBuy(c, {...base, offered6: 100_000_000n, buyTaxBps: -1}), null);
    assert.equal(previewDevBuy(c, {...base, offered6: 100_000_000n, buyTaxBps: 10_001}), null);
    assert.equal(previewDevBuy(c, {...base, offered6: 100_000_000n, buyTaxBps: 1.5}), null);
    assert.equal(previewDevBuy(c, {...base, offered6: 100_000_000n, poolFeePips: 1_000_000}), null);
  });

  it("reports a share consistent with the tokens it reports", () => {
    const p = call(100_000_000n, 100);
    assert.ok(p !== null);
    assert.equal(p.supplyBps, Number((p.tokens18 * 10_000n) / SUPPLY));
  });
});

describe("formatting", () => {
  it("gives two decimal places of a percent, and names the ones too small for that", () => {
    assert.equal(formatSupplyShare(384), "3.84%");
    assert.equal(formatSupplyShare(5_000), "50.00%");
    assert.equal(formatSupplyShare(0), "under 0.01%");
    assert.equal(formatSupplyShare(1), "0.01%");
    assert.equal(formatSupplyShare(Number.NaN), "");
  });

  it("keeps a billion-token count to four characters and a suffix", () => {
    assert.equal(formatTokenCount(38_375_899_994_266_864_616_614_177n), "38.38M");
    // Half the supply, and it must NOT round up to "500.00M": the ceiling stops
    // just short of half and the figure beside it reads 49.99%.
    assert.equal(formatTokenCount(499_984_081_871_809_281_045_176_815n), "499.98M");
    assert.equal(formatTokenCount(1_000_000_000n * 10n ** 18n), "1.00B");
    assert.equal(formatTokenCount(1_234n * 10n ** 18n), "1.23K");
    assert.equal(formatTokenCount(7n * 10n ** 18n), "7");
    assert.equal(formatTokenCount(10n ** 12n), "under 1");
    assert.equal(formatTokenCount(0n), "0");
  });
});
