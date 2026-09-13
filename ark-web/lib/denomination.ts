/// WHAT A FIGURE IS DENOMINATED IN, carried beside the figure rather than
/// assumed by whoever prints it.
///
/// 🔴 WHY THIS EXISTS, AND WHAT IT IS NOT. It is NOT a second price path. Every
/// number it formats was computed by the same expression that already serves
/// every USDC launch on this pad, and that is the whole finding behind this
/// module: `usdcPerTokenX18` in lib/candles.ts, `priceWadFromLegs` in
/// lib/trades.ts and `quoteRawPerTokenX18` in lib/quotePricing.ts are one
/// expression, and none of them has a USDC term in it. A Uniswap ratio is QUOTE
/// BASE UNITS per token base unit whichever assets the pool holds, so a series
/// replayed from an ARGUS-quoted pool's own Swap logs is already an honest
/// series of ARGUS prices. Nothing about the arithmetic changes here.
///
/// What was wrong was only the FORMATTERS. `formatTokenPrice` divides by 1e24
/// and writes a "$", `formatCompactUsd` divides by 1e6 and writes a "$", and on
/// a launch quoted in 18-decimal ARGUS both are the quote amount with a dollar
/// sign painted on it, off by 1e12 AND by whatever ARGUS happens to be worth.
///
/// 🔴 WHY THIS REPLACES A REFUSAL, AND WHAT MAKES THAT SAFE. The chart and the
/// trades tape on app/token/[address] used to withhold themselves entirely on a
/// non-USDC launch, and the stated reason was right: a HISTORY cannot be
/// converted to dollars at today's quote price, because the quote's price moved
/// across the window and nothing in the series knows it. That refusal is not
/// being overturned. NO HISTORY IS CONVERTED HERE. The series and the tape are
/// drawn in the QUOTE, which is the unit the pool actually quoted them in and
/// needs no rate at all, and every surface that prints one says which unit it
/// is. The dollar line that cannot be drawn honestly is still not drawn.
///
/// A DISCRIMINATED UNION OF PLAIN DATA, not a formatter function, and that is
/// load-bearing rather than a style choice: components/PriceSeriesChart.tsx is
/// pulled into the CLIENT bundle by components/AdvancedChart.tsx, and a function
/// cannot cross a server/client boundary as a prop. This can.
///
/// THE USD BRANCH DELEGATES rather than reimplementing. Every function below
/// calls the existing lib/arc formatter unchanged on `{kind: "usd"}`, so a USDC
/// launch does not merely AGREE with what it rendered before, it runs the same
/// code - and lib/denomination.test.ts asserts that equality over a spread of
/// values rather than trusting the branch to have been read carefully.
import {formatCompactUsd, formatTokenPrice, formatUsd} from "@/lib/arc";

/// 🔴 `decimals` IS READ FROM THE QUOTE ASSET AND IS NEVER DEFAULTED. Arc USDC's
/// ERC-20 view is 6dp and ARGUS is 18dp, one balance exactly 1e12 apart, and
/// this repository has paid for that confusion several times. A `decimals` with
/// a default of 18 would price a 6dp quote a trillion times high while looking
/// entirely normal, so there is no default and the caller states it.
export type Denomination =
  /// Arc USDC, 6dp, written with a leading "$". Every launch on this pad but
  /// Portal #6's alt-quoted ones.
  | {kind: "usd"}
  /// Some other approved quote asset: its ticker and its own decimals.
  | {kind: "quote"; symbol: string; decimals: number};

export const USD_DENOM: Denomination = {kind: "usd"};

/// How to name this unit in a column header or an axis eyebrow.
export function denomLabel(denom: Denomination): string {
  return denom.kind === "usd" ? "USDC" : denom.symbol;
}

/// Whether the unit is written as a SUFFIX after the number.
///
/// True only for a quote. The dollar branch carries its unit as a "$" PREFIX,
/// which is part of the number and is never dropped: a bare "13.8K" under a
/// heading that says Market cap is not a dollar figure, it is an unlabelled one.
/// So `{unit: false}` below suppresses a suffix and can never suppress the "$".
export function denomHasSuffix(denom: Denomination): boolean {
  return denom.kind === "quote";
}

/// Suppress the trailing unit. See {denomHasSuffix} for why this only ever
/// applies to the quote branch.
type UnitOpt = {unit?: boolean};

const suffixOf = (denom: Denomination, opts: UnitOpt): string =>
  denom.kind === "quote" && opts.unit !== false ? ` ${denom.symbol}` : "";

/// A PER-TOKEN PRICE held as "quote base units per whole token, scaled by 1e18".
///
/// That is one convention with three names in this repository - `priceUsdc6X18`
/// on lib/board.ts, `usdcPerTokenX18` in lib/candles.ts, `priceWad` on a
/// lib/trades.ts row - and it has never had a USDC term in it. Dollars are 1e24
/// down ONLY because USDC's view is 6dp: the general divisor is
/// `10^(quoteDecimals + 18)`, which is 1e36 for an 18dp quote.
///
/// 🔴 THE TWO DIVISORS IN THIS FILE ARE NOT THE SAME NUMBER, and threading the
/// decimals into one and not the other is how a figure lands 1e12 out. This one
/// divides by `10^(quoteDecimals + 18)`. {formatDenomTotal} takes an amount that
/// is ALREADY in quote base units and divides by `10^quoteDecimals` alone.
///
/// The shape of the output is `formatTokenPrice`'s, term for term: two decimal
/// places at or above one, four significant digits below it. The two must agree,
/// because a token page can show a USDC price and a quote price within a few
/// inches of each other on different launches, and a reader comparing them
/// should be reading the same kind of number.
export function formatDenomPrice(
  priceX18: string,
  denom: Denomination,
  opts: UnitOpt = {}
): string {
  if (denom.kind === "usd") return formatTokenPrice(priceX18);

  const p = BigInt(priceX18);
  // "-" rather than "0.0000", matching `formatTokenPrice`. A zero here is a
  // pool that has never been initialized, not a token that is free.
  if (p === 0n) return "-";
  const suffix = suffixOf(denom, opts);

  // One WHOLE unit of the quote, in the scale `priceX18` is held at.
  const UNIT = 10n ** BigInt(denom.decimals + 18);
  const whole = p / UNIT;
  if (whole > 0n) {
    const cents = (p % UNIT) / (UNIT / 100n);
    return `${whole.toLocaleString("en-US")}.${cents.toString().padStart(2, "0")}${suffix}`;
  }

  // Under one whole quote unit: find the first significant digit and show four
  // from there, so a sub-thousandth price reads as 0.006558 rather than 0.01.
  let lead = 0;
  let rest = p;
  while (rest < UNIT / 10n && lead < 18) {
    rest *= 10n;
    lead++;
  }
  const digits = ((rest * 10_000n) / UNIT).toString().padStart(4, "0").slice(0, 4);
  return `0.${"0".repeat(lead)}${digits}${suffix}`;
}

/// A TOTAL already expressed in the quote's own BASE UNITS, compacted.
///
/// This is the market-cap figure: `supply * priceX18 / 10^(tokenDecimals + 18)`
/// leaves quote base units, and only `10^quoteDecimals` is left to divide by.
/// For USDC that last step is the 1e6 buried inside `formatCompactUsd`, which is
/// why it has never had to be written down before.
///
/// The thresholds and the wording are `formatCompactUsd`'s, including its
/// refusal to print an absurd figure as though it were a number: a launch priced
/// off a pool holding dust produces an arbitrarily large cap, and past 1e21
/// `toFixed` starts emitting exponential notation, which once rendered a cell as
/// literally "$1e+25B".
///
/// Below one whole quote unit it says "under 1", matching `formatTokenCount` in
/// lib/devBuy.ts. `formatCompactUsd`'s own "<$1" is kept for dollars because
/// that string is what the rest of the site prints.
export function formatDenomTotal(
  raw: bigint,
  denom: Denomination,
  opts: UnitOpt = {}
): string {
  if (denom.kind === "usd") return formatCompactUsd(raw);

  const suffix = suffixOf(denom, opts);
  const n = Number(raw) / 10 ** denom.decimals;
  if (!Number.isFinite(n)) return `-${suffix}`;
  if (n >= 1e15) return `over 1,000T${suffix}`;
  if (n >= 1e12) return `${(n / 1e12).toFixed(1)}T${suffix}`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B${suffix}`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M${suffix}`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K${suffix}`;
  if (n > 0 && n < 1) return `under 1${suffix}`;
  return `${Math.round(n).toLocaleString("en-US")}${suffix}`;
}

/// ONE TRADE'S QUOTE LEG, in base units, grouped and to two places.
///
/// `formatUsd`'s shape rather than a compact one: this is the "how much money
/// moved" cell on the trades tape, where the exact figure is the thing being
/// read, and the token leg beside it is already compact so two compact columns
/// would leave the row with no exact number in it at all.
///
/// NOT COMPACTED, AND THE COLUMN WIDTH WAS MEASURED RATHER THAN ARGUED ABOUT.
/// The obvious worry is that a cheap 18dp quote makes for long cells: an ARGUS
/// leg is a five or six figure number where the same trade in dollars is two or
/// three. Measured over all 56 rows of the live BABYARGUS tape on 2026-09-13,
/// the widest cell is "105,030.90" at ten characters - NARROWER than the
/// "$999,999.99" the dollar branch already produces in the same column, and a
/// million whole ARGUS still only reaches thirteen, which is what `formatUsd`
/// renders for a ten-million-dollar trade. So the quote branch is not wider in
/// kind, and compacting it would cost the row its one exact figure to solve a
/// problem the dollar column already has and does not solve. The table's
/// `overflow-x-auto` is the backstop for both, at the panel rather than the page.
///
/// The decimal places are capped at the quote's own decimals, so a hypothetical
/// 0dp quote renders "36,050" rather than "36,050." with a trailing stop.
export function formatDenomAmount(
  raw: bigint,
  denom: Denomination,
  opts: UnitOpt = {}
): string {
  if (denom.kind === "usd") return formatUsd(raw);

  const suffix = suffixOf(denom, opts);
  const dp = Math.min(2, denom.decimals);
  const unit = 10n ** BigInt(denom.decimals);
  const whole = raw / unit;
  const frac = (raw % unit).toString().padStart(denom.decimals, "0").slice(0, dp);
  return `${whole.toLocaleString("en-US")}${dp > 0 ? `.${frac}` : ""}${suffix}`;
}
