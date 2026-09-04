/// The chart's axes, checked against the data they claim to describe.
///
/// components/AdvancedChart lands in its no-library branch on EVERY production
/// visit - public/charting_library is gitignored and `railway up` honours that,
/// so the vendored TradingView bundle has never been deployed and
/// /charting_library/charting_library.js is a 404 in production. That makes
/// PriceSeriesChart the chart, not a fallback behind one, and its axes the only
/// numbers a reader gets. Nothing rendered this component in a test before.
///
/// The failure this is really watching for is a SILENT one. A money axis is a
/// scale, and this codebase has been bitten twice by the 18-vs-6 decimal
/// asymmetry that scales live on: a rehearsal pool initialized at 1.5e7 times
/// the intended price, and an Arc market cap overstated by 57%. Both type-check
/// perfectly. So these assert the axis labels equal the SAME formatter the
/// headline and the hover readout use, at values derived from the points - not
/// merely that some label was drawn.
import {strict as assert} from "node:assert";
import {test} from "node:test";
import {renderToStaticMarkup} from "react-dom/server";
import {createElement} from "react";
import {PriceSeriesChart} from "../components/PriceSeriesChart";

/// A rising series, chosen so the quarter/half/three-quarter levels are exact in
/// x18 and the expected labels can be written out by hand rather than computed
/// by the same code under test.
const POINTS = [
  {t: 1_756_000_000, p: "1000000000000000000"},
  {t: 1_756_086_400, p: "3000000000000000000"},
  {t: 1_756_172_800, p: "5000000000000000000"},
];

/// 1e9 tokens at 18dp, the supply every Portal launch uses.
const SUPPLY = {totalSupply: (10n ** 27n).toString(), decimals: 18};

function render(props: Record<string, unknown> = {}) {
  return renderToStaticMarkup(
    createElement(PriceSeriesChart, {points: POINTS, symbol: "TEST", ...props} as never)
  );
}

function text(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
}

test("the money axis is denominated in MARKET CAP when the supply is known", () => {
  // `p` is USDC-6dp per token scaled by 1e18, NOT a dollar price - the whole
  // point of pinning it here. 1e18 .. 5e18 against a 1e27 supply is a cap of
  // $1,000 .. $5,000,
  // so the three interior ticks are 2,000 / 3,000 / 4,000.
  const out = text(render({supply: SUPPLY}));
  for (const label of ["$2.0K", "$3.0K", "$4.0K"]) {
    assert.ok(out.includes(label), `money axis is missing the ${label} tick: ${out.slice(0, 400)}`);
  }
});

test("the money axis falls back to PRICE when no supply was read", () => {
  // /arc-token's AdvancedChart passes no supply, so this is a live path. The
  // caps above must NOT appear when there is no supply to compute them from.
  const out = text(render());
  assert.ok(!out.includes("$3.0K"), "a cap was printed with no supply to derive it from");
  assert.ok(out.includes("$0.000003000"), `expected the mid price on the axis, got: ${out.slice(0, 400)}`);
});

test("the axis brackets the data rather than rounding past it", () => {
  // Ticks sit on the data's own range, so no gridline may claim a level outside
  // what the pool actually quoted. $1.0K and $5.0K are the ends; a "nice
  // numbers" axis would have reached for $0 or $6K.
  const out = text(render({supply: SUPPLY}));
  assert.ok(!out.includes("$6.0K") && !out.includes("$0.0K"), `axis over-reached: ${out}`);
});

test("a time axis is drawn, and it is dated in UTC", () => {
  // Both the axis and the hover readout say UTC; the axis says it once for five
  // ticks rather than on each. Asserting a date reached the axis at all is the
  // part that matters - a time axis whose labels never rendered leaves the line
  // answering "which way" and nothing about when.
  const out = text(render({supply: SUPPLY}));
  assert.ok(out.includes("UTC"), `no UTC marker on the chart: ${out}`);
  assert.ok(/2[45] Aug/.test(out), `no dated tick on the time axis: ${out}`);
});

test("a flat series still renders an axis instead of dividing by its own range", () => {
  // Every point equal makes the vertical span zero. The geometry divides by it.
  const flat = [
    {t: 1_756_000_000, p: "2000000000000000000"},
    {t: 1_756_086_400, p: "2000000000000000000"},
  ];
  const out = text(render({points: flat, supply: SUPPLY}));
  assert.ok(!/NaN|undefined/.test(out), `flat series produced NaN on the axis: ${out}`);
  assert.ok(out.includes("$2.0K"), `flat series lost its level: ${out}`);
});

test("one point is not enough to span anything, and must not print NaN", () => {
  const out = text(render({points: [POINTS[0]], supply: SUPPLY}));
  assert.ok(!/NaN|undefined/.test(out), `single point produced NaN: ${out}`);
});
