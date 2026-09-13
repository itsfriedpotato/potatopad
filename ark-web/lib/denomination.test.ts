/// Formatting a figure in whatever its pool actually quoted it in.
///
/// 🔴 WHAT THESE PIN, AND WHY THE FIRST GROUP IS THE IMPORTANT ONE. Every
/// launch on this pad but one is quoted in Arc USDC, and the bar for this change
/// is that not one of them renders a character differently. So the dollar branch
/// is not asserted against expected STRINGS, which would only prove that
/// somebody transcribed the old output correctly: it is asserted to be EQUAL to
/// the lib/arc formatter it replaces, value by value, over a spread that crosses
/// every threshold those formatters switch on. A reimplementation that merely
/// agreed today would pass a string test and drift the first time either side
/// was edited; an equality test can only pass while the dollar path IS the old
/// function.
///
/// The second group is the arithmetic the quote branch adds, and the case it
/// exists to stop is the 1e12 one this repository has paid for repeatedly: Arc
/// USDC's ERC-20 view is 6dp and ARGUS is 18dp, so the SAME `priceX18` means two
/// prices a trillion apart depending on which asset the pool holds.
///
/// The last group is live BABYARGUS state, read from Arc mainnet on 2026-09-13
/// through the repository's own readers and pinned here as constants. The pool
/// moves within the hour; what it is DENOMINATED IN does not.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {formatCompactUsd, formatTokenPrice, formatUsd} from "./arc";
import {
  denomHasSuffix,
  denomLabel,
  formatDenomAmount,
  formatDenomPrice,
  formatDenomTotal,
  USD_DENOM,
  type Denomination,
} from "./denomination";

/// An 18dp quote asset. ARGUS is the only one approved on the pad today.
const ARGUS: Denomination = {kind: "quote", symbol: "ARGUS", decimals: 18};

/// The same shape at USDC's OWN decimals. Not a real listing - Arc USDC takes
/// the `usd` branch - and that is exactly what makes it useful: it puts the two
/// branches on the same input so the difference between them can only be the
/// "$" and the suffix, never the arithmetic.
const USDC_AS_QUOTE: Denomination = {kind: "quote", symbol: "USDC", decimals: 6};

/* -------------------- the dollar branch is the old function ---------------- */

/// Prices as x1e18-scaled USDC 6dp units per whole token. Chosen to land either
/// side of every branch `formatTokenPrice` has: zero, sub-cent, the four
/// significant digits path at several magnitudes, exactly one dollar, and above.
const PRICE_SPREAD = [
  "0",
  "1",
  "9392",
  "1623000000",
  "13750912722898102546", // live BABYARGUS in dollars, $0.00001375
  "1791043429016021220446", // live ARGUS, $0.001791
  "999999999999999999999999",
  "1000000000000000000000000", // exactly $1
  "1234560000000000000000000",
  "2515000000000000000000000",
  "98765432100000000000000000000",
];

/// Totals as USDC 6dp units, crossing every threshold `formatCompactUsd` names.
const TOTAL_SPREAD = [
  0n,
  1n,
  999_999n,
  1_000_000n,
  864_000_000n,
  13_750_912_722n, // live BABYARGUS market cap, $13.8K
  999_999_999n,
  1_000_000_000_000n,
  1_000_000_000_000_000n,
  1_000_000_000_000_000_000n,
  1_000_000_000_000_000_000_000n,
];

describe("the dollar branch delegates rather than reimplements", () => {
  it("prices identically to formatTokenPrice", () => {
    for (const p of PRICE_SPREAD) {
      assert.equal(formatDenomPrice(p, USD_DENOM), formatTokenPrice(p), `price ${p}`);
    }
  });

  it("compacts identically to formatCompactUsd", () => {
    for (const v of TOTAL_SPREAD) {
      assert.equal(formatDenomTotal(v, USD_DENOM), formatCompactUsd(v), `total ${v}`);
    }
  });

  it("renders a trade leg identically to formatUsd", () => {
    for (const v of TOTAL_SPREAD) {
      assert.equal(formatDenomAmount(v, USD_DENOM), formatUsd(v), `amount ${v}`);
    }
  });

  it("keeps the dollar sign even when the unit is suppressed", () => {
    // `unit: false` exists for an axis whose unit is stated once elsewhere. It
    // must never strip the "$": that would leave a bare number that reads as an
    // unlabelled figure rather than as money, which is the defect the whole
    // module is here to prevent.
    assert.equal(formatDenomPrice("1234560000000000000000000", USD_DENOM, {unit: false}), "$1.23");
    assert.equal(formatDenomTotal(13_750_912_722n, USD_DENOM, {unit: false}), "$13.8K");
    assert.equal(denomHasSuffix(USD_DENOM), false);
    assert.equal(denomLabel(USD_DENOM), "USDC");
  });
});

/* ----------------------- the quote branch, same maths ---------------------- */

describe("the quote branch is the dollar expression with the decimals read", () => {
  it("matches the dollar output at USDC's own decimals, bar the symbol", () => {
    // The strongest statement available without a second implementation: at 6
    // decimals the quote branch must produce the dollar string with the "$"
    // swapped for a trailing ticker. Anything else means the two paths compute
    // different numbers from one input.
    for (const p of PRICE_SPREAD) {
      const dollars = formatTokenPrice(p);
      const expected = dollars === "-" ? "-" : `${dollars.slice(1)} USDC`;
      assert.equal(formatDenomPrice(p, USDC_AS_QUOTE), expected, `price ${p}`);
    }
  });

  it("divides by the quote's own decimals, not by six", () => {
    // 🔴 THE 1e12 TRAP. One `priceX18` read against a 6dp quote and against an
    // 18dp quote is two prices a trillion apart, and neither reading throws.
    const p = "6558488757503758496169478339484083";
    assert.equal(formatDenomPrice(p, USDC_AS_QUOTE), "6,558,488,757.50 USDC");
    assert.equal(formatDenomPrice(p, ARGUS), "0.006558 ARGUS");
  });

  it("compacts a total already held in the quote's base units", () => {
    // 6,558,488 whole ARGUS. The caller has already divided the supply multiply
    // by 10^(tokenDecimals + 18); what is left to divide by is the QUOTE's
    // decimals alone, which is the second of this module's two divisors.
    assert.equal(formatDenomTotal(6_558_488_757_503_758_496_169_478n, ARGUS), "6.6M ARGUS");
    assert.equal(formatDenomTotal(0n, ARGUS), "0 ARGUS");
    // A real holding too small to round to a whole unit is named, never shown
    // as zero: "0 ARGUS" beside a live position is a figure that reads as broken.
    assert.equal(formatDenomTotal(500_000_000_000_000_000n, ARGUS), "under 1 ARGUS");
  });

  it("drops only the suffix when the unit is stated elsewhere", () => {
    assert.equal(formatDenomPrice("6558488757503758496169478339484083", ARGUS, {unit: false}), "0.006558");
    assert.equal(formatDenomTotal(6_558_488_757_503_758_496_169_478n, ARGUS, {unit: false}), "6.6M");
    assert.equal(denomHasSuffix(ARGUS), true);
    assert.equal(denomLabel(ARGUS), "ARGUS");
  });

  it("refuses an uninitialized pool rather than printing a zero price", () => {
    assert.equal(formatDenomPrice("0", ARGUS), "-");
  });
});

/* ---------------------------- live BABYARGUS rows -------------------------- */

describe("BABYARGUS, quoted in ARGUS", () => {
  /// Read from Arc mainnet on 2026-09-13 through lib/trades.ts. `usdc6` on a
  /// row is the QUOTE leg in the quote's base units - the field is named for the
  /// asset every other launch on the pad uses, not for this one - and `priceWad`
  /// is quote base units per whole token scaled by 1e18.
  const row = {
    quoteRaw: 36_050_021_191_155_131_289_440n,
    priceWad: "6585038967654373524964255290196599",
  };

  it("prints the quote leg in whole ARGUS, not as 36 quadrillion dollars", () => {
    // What the withheld tape would have rendered through `formatUsd`: thirty-six
    // quadrillion dollars for a trade of about seventy-five. The number was never
    // wrong, only its unit and the decimals it was divided by.
    assert.equal(formatUsd(row.quoteRaw), "$36,050,021,191,155,131.28");
    assert.equal(formatDenomAmount(row.quoteRaw, ARGUS), "36,050.02 ARGUS");
    // The tape's own call. Its column is headed by the ticker, the way the token
    // column beside it already is, so the cell states the number alone.
    assert.equal(formatDenomAmount(row.quoteRaw, ARGUS, {unit: false}), "36,050.02");
  });

  it("prints the executed price in ARGUS", () => {
    assert.equal(formatDenomPrice(row.priceWad, ARGUS), "0.006585 ARGUS");
  });

  it("prices the whole supply in ARGUS from the chart's own expression", () => {
    // The exact expression components/PriceSeriesChart.tsx uses for its money
    // labels, at the live series' last point. It leaves QUOTE BASE UNITS, which
    // is what {formatDenomTotal} takes.
    const supply = 1_000_000_000_000_000_000_000_000_000n;
    const tokenDecimals = 18n;
    const priceX18 = 6_558_488_757_503_758_496_169_478_339_484_083n;
    const capRaw = (supply * priceX18) / 10n ** (tokenDecimals + 18n);
    assert.equal(formatDenomTotal(capRaw, ARGUS), "6.6M ARGUS");
  });
});
