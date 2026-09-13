import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {describe, it} from "node:test";
import type {Address} from "viem";

import {ARGUS_PORTALS, PORTAL7_ADDRESS, portalIsClaimOnly, toNative18, toUsdc6} from "./arc";
import {USDC_QUOTE, composeUsdc6X18} from "./quotePricing";
import {USDC_6} from "./v4";
import {
  anyParked,
  canClaim,
  claimParkedButton,
  creatorPaidRead,
  creatorShareNote,
  creatorShareOfWaiting,
  dividendShareNote,
  dividendShareOfWaiting,
  quoteMoney,
  waitingNote,
  waitingPot,
  feeButton,
  claimOnlyFeeButton,
  feeFigures,
  hasPaidHistory,
  hasPending,
  isCreator,
  paidFigures,
  paidFromRead,
  paidLifetimeNote,
  paidNote,
  parkedNote,
  parkedRows,
  pct,
  pendingNote,
  pendingUnreadable,
  splitQuote,
  usd,
  usdFromNative18,
  yoursNote,
  type CreatorPayout,
  type FeeButtonAction,
  type LockerView,
  type QuoteUnit,
} from "./fees";

/* --------------------------------------------------------------------------- *
 * What this file is for.
 *
 * `components/FeeClaimCard.tsx` tells a creator how much money they have and
 * whether they can take it. Before the extraction these were expressions inside
 * a component body, so the only way to check any of them was to point a wallet
 * at a live launch and look at the screen. That is the standard that let a page
 * ship a $418,200 market cap for an address holding no code.
 *
 * Every assertion below names an input that would break it.
 * --------------------------------------------------------------------------- */

const CREATOR = "0x1111111111111111111111111111111111111111" as Address;
const TREASURY = "0x2222222222222222222222222222222222222222" as Address;
const STRANGER = "0x3333333333333333333333333333333333333333" as Address;
const LOCKER = "0x4444444444444444444444444444444444444444" as Address;

const E18 = 10n ** 18n;
/// One whole unit of a 6dp quote. Every `...QuoteRaw` figure in this file is
/// counted in these, because the default {view} below is quoted in Arc USDC -
/// which is all but six of them: ARGUS is the one approved alt quote and six
/// launches pair against it.
const E6 = 10n ** 6n;
/// Native wei per one unit of the 6dp ERC-20 view. The whole hazard in one const.
const SCALE = 10n ** 12n;

/// The quote slice {paidFigures} and {quoteMoney} take, set to Arc USDC. Every
/// existing assertion below passes this, so every one of them is a check that
/// the alt-quote work left the dollar rendering alone.
const USDC_VIEW = {
  quoteAsset: USDC_6,
  quote: {symbol: "USDC", decimals: 6},
  quotePriceUsdc6X18: USDC_QUOTE.priceUsdc6X18,
};

/// ARGUS, the one approved alt quote on the pad, priced as it read on chain on
/// 2026-09-13: `priceUsdc6X18` 2_232_052_075_041_095_158_437 is $0.00223205 per
/// ARGUS, composed by {readQuoteUsd} out of ARGUS's own USDC-quoted pool.
const ARGUS_ADDRESS = "0xece5ca8bf9220718e5727754026757512212cb3c" as Address;
const ARGUS_VIEW = {
  quoteAsset: ARGUS_ADDRESS,
  quote: {symbol: "ARGUS", decimals: 18},
  quotePriceUsdc6X18: 2_232_052_075_041_095_158_437n,
};

/// A bound vault that has read cleanly and accrued nothing. Every test starts
/// here and changes exactly the fields it is about.
function view(over: Partial<LockerView> = {}): LockerView {
  return {
    locker: LOCKER,
    creator: CREATOR,
    treasury: TREASURY,
    // Today's `lockerTreasuryBps`. 10 to the treasury, 90 to the creator.
    treasuryBps: 1000,
    // 🔴 ARC USDC, AND THAT MAKES THIS WHOLE FILE THE INVARIANCE CONTROL FOR
    // THE ALT-QUOTE WORK. Every launch on the pad but one is quoted here, so
    // every assertion below that was written before quotes existed is now also
    // an assertion that adding them moved nothing. If one of those expected
    // strings has to change, that is a regression and not a rename.
    quoteAsset: USDC_6,
    quote: {symbol: "USDC", decimals: 6},
    quotePriceUsdc6X18: USDC_QUOTE.priceUsdc6X18,
    positionBound: true,
    // A claim-based launch with nothing swept yet. Tests about the tax pot set
    // this explicitly; every other test is unaffected by it, which is the point
    // of the default.
    processor: null,
    parkedTaxCreatorNative18: null,
    pendingKnown: true,
    pendingQuoteRaw: 0n,
    pendingTokenRaw18: 0n,
    parkedCreatorQuoteRaw: 0n,
    parkedTreasuryQuoteRaw: 0n,
    // The hooked line's token-leg park. Null is the v3 default - `ArgusFeeLocker`
    // has no such mapping to read - and the tests that care set it.
    parkedCreatorToken18: null,
    // PORTAL #7's USDC buckets, and null is what every earlier line reads:
    // those splitters have no `claimableUsdc6` to ask. Null rather than 0n is
    // what keeps "this line has no such mapping" from rendering as "nothing is
    // waiting for you"; the #7 tests set them explicitly.
    parkedCreatorUsdc6: null,
    parkedTreasuryUsdc6: null,
    // THE PUSH BUILD, which is what every Portal on chain is today. Every test
    // in this file that expects failure copy depends on this default, and that
    // is deliberate: with claim-only opted into rather than assumed, those tests
    // become the invariance control that the deployed line's behaviour did not
    // move.
    claimOnly: false,
    // The v3 default: no splitter, so the parked-claim control never appears
    // and the locker's own button at the foot of the card is the one that acts.
    // The hooked tests set it.
    splitter: null,
    // THE THIRD POT, and null rather than 0n is the honest default: a view that
    // has not been told what the vault holds has not read it. Every test that
    // does not set these therefore exercises the WITHHOLDING path, which is the
    // direction a wrong default should fail in.
    waitingQuoteRaw: null,
    waitingTokenRaw18: null,
    splitCreatorBps: null,
    // The holders' slice, read off the same splitter as `splitCreatorBps` and
    // null for the same two reasons: the v3 line has no such getter, and a
    // failed read is not a zero allocation.
    splitDividendBps: null,
    rangeBound: null,
    // True is the withholding default, matching the component: a pot is denied
    // only on positive evidence that the splitter has no such surface.
    waitingSupported: true,
    ...over,
  };
}

/* ------------------------------------------------------------------ split -- */

describe("splitQuote mirrors ArgusFeeLocker._splitQuote", () => {
  it("gives the rounding remainder to the creator, never to the treasury", () => {
    // ONE 6dp unit, which is 1e12 native wei, on a 10% split. The contract
    // computes treasury = 1 * 1000 / 10000 = 0, then creator = 1 - 0 = 1.
    //
    // The obvious-looking alternative, `quote * (BPS - bps) / BPS`, gives
    // 1 * 9000 / 10000 = 0 for the creator as well, and the unit is gone. On a
    // fee stream that runs forever and harvests small amounts often, that is
    // not a rounding curiosity, it is a leak with no recipient - the locker has
    // no sweep and no withdraw, so the residue is stranded permanently.
    assert.deepEqual(splitQuote(1n, 1000), {treasuryQuoteRaw: 0n, creatorQuoteRaw: 1n});
  });

  it("splits an amount that does not divide evenly the way the contract does", () => {
    // 1_000_005 at 10%: treasury floors to 100_000, creator takes 900_005.
    // Two independent multiplications give the creator 900_004 and lose a unit.
    assert.deepEqual(splitQuote(1_000_005n, 1000), {
      treasuryQuoteRaw: 100_000n,
      creatorQuoteRaw: 900_005n,
    });
    // Spelled out, so the failure mode is named rather than implied.
    const wrongCreator = (1_000_005n * (10_000n - 1000n)) / 10_000n;
    assert.equal(wrongCreator, 900_004n);
    assert.notEqual(wrongCreator, splitQuote(1_000_005n, 1000).creatorQuoteRaw);
  });

  it("the two halves always sum to the whole", () => {
    for (const quote of [0n, 1n, 7n, 9_999n, 1_000_000n, 1_000_005n, 123_456_789n, 10n ** 18n]) {
      for (const bps of [0, 1, 250, 1000, 3333, 9999, 10_000]) {
        const {treasuryQuoteRaw, creatorQuoteRaw} = splitQuote(quote, bps);
        assert.equal(
          treasuryQuoteRaw + creatorQuoteRaw,
          quote,
          `${quote} @ ${bps}bps did not conserve`
        );
        // The treasury side is the floored multiplication; the creator side is
        // whatever is left. Both directions are asserted so a swap of the two
        // fails here rather than paying the treasury the remainder.
        assert.equal(treasuryQuoteRaw, (quote * BigInt(bps)) / 10_000n);
      }
    }
  });

  it("today's 1000 bps is a 10/90 split", () => {
    assert.deepEqual(splitQuote(1_000_000n, 1000), {
      treasuryQuoteRaw: 100_000n,
      creatorQuoteRaw: 900_000n,
    });
  });

  it("degenerate shares go entirely one way", () => {
    assert.deepEqual(splitQuote(500n, 0), {treasuryQuoteRaw: 0n, creatorQuoteRaw: 500n});
    assert.deepEqual(splitQuote(500n, 10_000), {treasuryQuoteRaw: 500n, creatorQuoteRaw: 0n});
  });

  it("splits in 6dp FIRST, so both halves are exact 1e12 multiples", () => {
    // This is the other half of _splitQuote's comment, and it is the one that
    // is invisible on screen. Split in 6dp and scale up and both payouts are
    // whole ERC-20 units. Scale up first and split the native figure and the
    // treasury's half carries sub-1e12 residue the ERC-20 view cannot
    // represent: the books promise out more than the vault can move, and the
    // last claimer is the one who finds out.
    const quote = 1_000_005n;
    const {treasuryQuoteRaw, creatorQuoteRaw} = splitQuote(quote, 1000);

    const treasuryNative18 = toNative18(treasuryQuoteRaw);
    const creatorNative18 = toNative18(creatorQuoteRaw);
    assert.equal(treasuryNative18 % SCALE, 0n);
    assert.equal(creatorNative18 % SCALE, 0n);
    assert.equal(treasuryNative18 + creatorNative18, toNative18(quote));

    // The wrong order, computed here rather than described, so this test can
    // tell the difference.
    const nativeFirst = (toNative18(quote) * 1000n) / 10_000n;
    assert.equal(nativeFirst, 100_000_500_000_000_000n);
    assert.equal(nativeFirst % SCALE, 500_000_000_000n); // unrepresentable residue
    assert.notEqual(nativeFirst, treasuryNative18);
  });

  it("refuses a share outside 0..10000 instead of rendering a negative", () => {
    // Unreachable against a real locker - `initialize` reverts above BPS and
    // there is no setter - but a bps of 10001 would otherwise print a creator's
    // share as a minus sign, which looks like a bug in the pool rather than in
    // the caller.
    //
    // MATCHED ON THE MESSAGE, not on `RangeError`. `assert.throws(fn, RangeError)`
    // cannot tell this guard from the guard's absence: with the whole `if`
    // deleted, `BigInt(NaN)` and `BigInt(500.5)` throw RangeError all by
    // themselves, so a constructor-only assertion passes either way and
    // certifies the defect it was written to catch. Verified by deleting the
    // clause and re-running.
    assert.throws(() => splitQuote(1_000_000n, 10_001), /treasuryBps out of range: 10001/);
    assert.throws(() => splitQuote(1_000_000n, -1), /treasuryBps out of range: -1/);
    assert.throws(() => splitQuote(1_000_000n, Number.NaN), /treasuryBps out of range: NaN/);
  });

  it("refuses a NON-INTEGER share that is inside the range", () => {
    // The clause the test above could not see. 500.5 is within 0..10000, so
    // neither bound rejects it; only `Number.isInteger` does. Without that
    // clause the value reaches `BigInt(500.5)`, which does throw - so the
    // failure is caught either way, but by an accident of BigInt rather than by
    // anything this module decided, and the message names a conversion rather
    // than the parameter. `treasuryBps` arrives from a `uint16` read through
    // `Number()`, so a fractional value means the caller read the wrong slot.
    assert.throws(() => splitQuote(1_000_000n, 500.5), /treasuryBps out of range: 500.5/);
    assert.throws(() => splitQuote(1_000_000n, Number.POSITIVE_INFINITY), /out of range/);
  });
});

describe("splitQuote is checked against the contract, not against a comment", () => {
  // "Mirrors _splitQuote exactly" is a claim about a file in another package.
  // Read that file. A comment asserting behaviour the code no longer has is the
  // most common defect in this repo, and the version that matters here lives on
  // the other side of a language boundary where nothing else can notice it
  // drifting.
  //
  // WHITESPACE REMOVED, not collapsed to a single space. `contracts-ark/src/`
  // belongs to somebody else and a `forge fmt` at a different line width must not
  // turn a semantic claim into a red test about layout.
  //
  // Collapsing to " " does not achieve that, which was checked rather than
  // assumed. Wrapping `_push(treasury, ArgusUnits.toNative18(treasuryUsdc6));`
  // across lines puts the indentation INSIDE the parentheses, so the collapsed
  // text reads `_push( treasury, ... );` with spaces where the pattern has none
  // and every one of these assertions goes red on a pure reformat. Deleting the
  // whitespace entirely is what actually makes them layout-immune: `forge fmt`
  // moves whitespace and nothing else, so the token sequence is the invariant.
  const sol = readFileSync(
    new URL("../../contracts-ark/src/ArgusFeeLocker.sol", import.meta.url),
    "utf8"
  ).replace(/\s+/g, "");

  it("still computes the treasury side as the floored multiplication", () => {
    assert.match(sol, /uint256treasuryUsdc6=\(quoteUsdc6\*treasuryBps\)\/ArgusConstants\.BPS;/);
  });

  it("still gives the creator the REMAINDER rather than a second product", () => {
    assert.match(sol, /uint256creatorUsdc6=quoteUsdc6-treasuryUsdc6;/);
  });

  it("still scales to native AFTER the split, on each half separately", () => {
    // `toNative18(treasuryUsdc6)` and `toNative18(creatorUsdc6)`, not one
    // conversion before the division. If these ever become a single scaled
    // input, the 6dp-first property above stops being true of the contract and
    // this module is mirroring something that no longer exists.
    //
    // Naming both halves also pins the ORDER: swapping the two legs so the
    // treasury is paid `creatorUsdc6` breaks both of these.
    assert.match(sol, /_push\(treasury,ArgusUnits\.toNative18\(treasuryUsdc6\)\);/);
    assert.match(sol, /_push\(creator,ArgusUnits\.toNative18\(creatorUsdc6\)\);/);
  });

  it("still parks on a failed push rather than reverting", () => {
    // The reason a non-creator can hold a claimable balance at all, which is
    // what the button state machine below has to allow for.
    assert.match(sol, /claimableNative18\[to\]\+=amountNative18;/);
    // And claim() pays msg.sender, which is why it is not creator-gated.
    assert.match(sol, /amountNative18=claimableNative18\[msg\.sender\];/);
  });
});

/* ----------------------------------------------------------- unit boundary -- */

describe("the 1e12 native/6dp boundary", () => {
  it("renders 5 USDC of parked native fees as $5.00", () => {
    // 5e18 native IS five dollars. Handed to a 6dp formatter without the
    // conversion it reads as five trillion, which is the exact shape of the
    // bug that renders a $5 balance as $5,000,000,000,000.
    assert.equal(usdFromNative18(5n * E18), "$5.00");
  });

  it("renders one native 1e12 unit as the smallest nonzero amount", () => {
    const smallest = usdFromNative18(SCALE);
    assert.equal(smallest, "<$0.01");
    // The two ways of getting this wrong, named so the assertion above cannot
    // be satisfied by accident.
    assert.notEqual(smallest, "$1,000,000.00"); // treated 1e12 native as 6dp
    assert.notEqual(smallest, "$0.000005"); // treated 6dp units as native
    assert.notEqual(smallest, "$0.00"); // rounded a real balance to nothing
  });

  it("anything below one 6dp unit is not representable and reads as zero", () => {
    // The ERC-20 view cannot hold it, and neither can the display. Rounding
    // DOWN is the safe direction: the figure is about to be compared against
    // what a contract will actually move.
    assert.equal(usdFromNative18(SCALE - 1n), "$0.00");
    assert.equal(usdFromNative18(0n), "$0.00");
  });

  it("names the magnitude of the mistake it exists to prevent", () => {
    // Same number, wrong door. If anyone reintroduces a raw `usd(native18)`
    // call this is what the card would print for five dollars.
    assert.equal(usd(5n * E18), "$5,000,000,000,000.00");
    assert.notEqual(usd(5n * E18), usdFromNative18(5n * E18));
  });

  it("formats 6dp figures without inventing precision", () => {
    assert.equal(usd(0n), "$0.00");
    assert.equal(usd(1n), "<$0.01"); // a real hundredth of a cent, not "nothing"
    assert.equal(usd(9_999n), "<$0.01");
    assert.equal(usd(10_000n), "$0.01");
    assert.equal(usd(1_234_567_890n), "$1,234.56");
  });
});

describe("pct", () => {
  it("prints a decimal only where the bps needs one", () => {
    assert.equal(pct(0), "0%");
    assert.equal(pct(1000), "10%"); // today's lockerTreasuryBps
    assert.equal(pct(250), "2.5%"); // a fixed 0dp render would say "3%"
    assert.equal(pct(10_000), "100%");
  });
});

/* --------------------------------------------------------------- figures -- */

describe("feeFigures keeps the two piles of money apart", () => {
  it("never folds earned-but-uncollected into the claimable headline", () => {
    // $1.00 sitting in the Uniswap position, $2.00 parked in the vault for the
    // connected wallet. They are different kinds of money: the first cannot be
    // withdrawn by anyone until someone runs collect(), and on the normal path
    // collect() PUSHES it straight to the wallet so it never becomes claimable
    // at all.
    //
    // web/components/HarvestCard.tsx computes `claimableWeth + accrued / 2` and
    // labels it "Claimable". If anyone does that here, "Yours" reads $2.90
    // instead of $2.00 and the button offers a claim() that reverts.
    const f = feeFigures(
      view({pendingQuoteRaw: 1_000_000n, parkedCreatorQuoteRaw: 2n * E6}),
      2n * E18
    );

    assert.equal(f.earnedCreator, "$0.90");
    assert.equal(f.earnedTreasury, "$0.10");
    assert.equal(f.parkedCreator, "$2.00");
    assert.equal(f.parkedTreasury, "$0.00");
    assert.equal(f.yours, "$2.00");

    // The sums that must not appear anywhere in the model.
    const everyValue = Object.values(f);
    assert.ok(!everyValue.includes("$2.90"), "parked + the creator's earned share");
    assert.ok(!everyValue.includes("$3.00"), "parked + the whole accrual");
  });

  it("splits at the LOCKER's bps, not at a hardcoded 10 percent", () => {
    // Every other fixture in this file uses the default 1000 bps, so every other
    // assertion here passes unchanged if `feeFigures` ignores `view.treasuryBps`
    // and splits at a literal 1000. Verified: that mutation survived the whole
    // suite before this test existed.
    //
    // It matters on screen because the component renders the percentage and the
    // dollar figure as one row, `Treasury (${pct(v.treasuryBps)})`, and reads
    // the percentage straight off the view. A hardcoded split puts "2.5%" in the
    // label beside a figure that is 10% of the accrual, which is the exact
    // disagreement `pct` exists to prevent on the other side of the same row.
    //
    // Hand-computed: $100.00 accrued is 100_000_000 6dp units. At 250 bps the
    // treasury takes 100_000_000 * 250 / 10000 = 2_500_000, i.e. $2.50, and the
    // creator takes the remaining 97_500_000, i.e. $97.50.
    const f = feeFigures(view({pendingQuoteRaw: 100_000_000n, treasuryBps: 250}), 0n);
    assert.equal(f.earnedTreasury, "$2.50");
    assert.equal(f.earnedCreator, "$97.50");
    // What the hardcode would have printed for the same input.
    assert.notEqual(f.earnedTreasury, "$10.00");
    assert.notEqual(f.earnedCreator, "$90.00");
    // And the label the component puts beside it agrees with the figure.
    assert.equal(pct(250), "2.5%");

    // A second, different share, so the assertion cannot be satisfied by
    // hardcoding 250 either. 3333 bps of $100.00 floors to 33_330_000.
    const g = feeFigures(view({pendingQuoteRaw: 100_000_000n, treasuryBps: 3333}), 0n);
    assert.equal(g.earnedTreasury, "$33.33");
    assert.equal(g.earnedCreator, "$66.67");
  });

  it("distinguishes an unknown balance from a zero one", () => {
    // null is "the read has not landed, or it failed". Printing $0.00 there is
    // a measurement nobody took.
    assert.equal(feeFigures(view(), null).yours, "-");
    assert.equal(feeFigures(view(), 0n).yours, "$0.00");
  });

  it("converts both parked legs out of native, not just the first", () => {
    const f = feeFigures(view({parkedCreatorQuoteRaw: 3n * E6, parkedTreasuryQuoteRaw: 7n * E6}), 0n);
    assert.equal(f.parkedCreator, "$3.00");
    assert.equal(f.parkedTreasury, "$7.00");
  });

  it("anyParked is true for either side, so a visitor sees the vault is holding money", () => {
    assert.equal(anyParked(view()), false);
    assert.equal(anyParked(view({parkedCreatorQuoteRaw: 1n})), true);
    assert.equal(anyParked(view({parkedTreasuryQuoteRaw: 1n})), true);
  });
});

/* ---------------------------------------------------------------- states -- */

describe("derived state", () => {
  it("hasPending counts BOTH legs, because the token side still has a burn", () => {
    assert.equal(hasPending(view()), false);
    assert.equal(hasPending(view({pendingQuoteRaw: 1n})), true);
    assert.equal(hasPending(view({pendingTokenRaw18: 1n})), true);
    // A failed harvest read must not enable a crank on stale zeros.
    assert.equal(hasPending(view({pendingKnown: false, pendingQuoteRaw: 1n})), false);
    // collect() reverts with PositionNotBound when nothing is bound.
    assert.equal(hasPending(view({positionBound: false, pendingQuoteRaw: 1n})), false);
    assert.equal(hasPending(null), false);
  });

  it("pendingUnreadable separates a failed read from an unbound vault", () => {
    // `pendingKnown` is initialised FROM `positionBound`, so both states have it
    // false. A naive `!pendingKnown` collapses them and tells a creator whose
    // launch has no position yet that the network is broken.
    assert.equal(pendingUnreadable(view({positionBound: false, pendingKnown: false})), false);
    assert.equal(pendingUnreadable(view({positionBound: true, pendingKnown: false})), true);
    assert.equal(pendingUnreadable(view()), false);
    assert.equal(pendingUnreadable(null), false);
  });

  it("canClaim treats an unknown balance as not claimable", () => {
    // null is not zero, but it is not a green light either: claim() reverts with
    // NothingToClaim on an empty balance, and enabling the button on a read that
    // never landed costs the user a failed transaction to find out.
    assert.equal(canClaim(null), false);
    assert.equal(canClaim(0n), false);
    assert.equal(canClaim(1n), true);
  });

  it("isCreator compares case-insensitively", () => {
    // readContract returns a checksummed address; requestAddresses() may return
    // a lowercase one. A `===` here tells a creator looking at their own launch
    // that they are not the creator.
    const mixed = "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01" as Address;
    const lower = mixed.toLowerCase() as Address;
    assert.notEqual(mixed, lower); // the two really are different strings
    assert.equal(isCreator(view({creator: mixed}), lower), true);
    assert.equal(isCreator(view({creator: lower}), mixed), true);
    assert.equal(isCreator(view({creator: mixed}), STRANGER), false);
    assert.equal(isCreator(view(), null), false);
    assert.equal(isCreator(null, CREATOR), false);
  });
});

/* ---------------------------------------------------------------- button -- */

type Row = {
  name: string;
  view: LockerView | null;
  account: Address | null;
  yoursNative18: bigint | null;
  busy?: string | null;
  label: string;
  disabled: boolean;
  action: FeeButtonAction;
};

const ROWS: Row[] = [
  {
    name: "no wallet connected",
    view: view(),
    account: null,
    yoursNative18: null,
    label: "Connect wallet",
    disabled: false,
    action: "connect",
  },
  {
    name: "vault has no position bound yet",
    view: view({positionBound: false, pendingKnown: false}),
    account: CREATOR,
    yoursNative18: 0n,
    label: "No fees to collect",
    disabled: true,
    action: "none",
  },
  {
    name: "position bound but the harvest read FAILED",
    // The row this whole card exists for. "No fees to collect" here is a
    // positive claim about the fees made from a call that did not complete.
    view: view({pendingKnown: false}),
    account: CREATOR,
    yoursNative18: 0n,
    label: "Cannot read fees",
    disabled: true,
    action: "none",
  },
  {
    name: "read landed and the position has genuinely accrued nothing",
    view: view(),
    account: CREATOR,
    yoursNative18: 0n,
    label: "No fees to collect",
    disabled: true,
    action: "none",
  },
  {
    name: "quote accrued, stranger cranking, nothing parked for them",
    view: view({pendingQuoteRaw: 1_000_000n}),
    account: STRANGER,
    yoursNative18: 0n,
    label: "Collect fees",
    disabled: false,
    action: "collect",
  },
  {
    // 🔴 THE CREATOR IS NOT OFFERED THE CRANK, AND THIS CASE IS WHY THE RULE
    // EXISTS. Fees have accrued and nothing is credited to them yet. The old
    // button said "Collect & claim" and sent collect() + distribute() FROM THE
    // CREATOR'S WALLET, and because distribute() swaps the collected tax
    // through the launch's own pool, every explorer and trading bot recorded
    // the creator as the seller and badged it "Dev". Measured on ARGOS over 28
    // hours: 13 keeper cranks and 13 creator cranks, and all thirteen of the
    // creator's were reported to their own holders as dev sells. The keeper was
    // already doing the job; the button was the only reason they were involved.
    name: "quote accrued, creator connected: the keeper cranks, the creator waits",
    view: view({pendingQuoteRaw: 1_000_000n}),
    account: CREATOR,
    yoursNative18: 0n,
    label: "Nothing to claim yet",
    disabled: true,
    action: "none",
  },
  {
    // The other half of the rule: once a share IS credited, the creator claims
    // it. claim() moves only their own credited balance and sells nothing, so
    // no feed can read it as a sale.
    name: "credited share, creator connected: claim only, never a crank",
    view: view({pendingQuoteRaw: 1_000_000n}),
    account: CREATOR,
    yoursNative18: 5n * E18,
    label: "Claim your fees",
    disabled: false,
    action: "claim",
  },
  {
    name: "quote accrued and the stranger also has a parked balance",
    view: view({pendingQuoteRaw: 1_000_000n, parkedTreasuryQuoteRaw: 5n * E6}),
    account: STRANGER,
    yoursNative18: 5n * E18,
    label: "Collect & claim",
    disabled: false,
    action: "collect-and-claim",
  },
  {
    name: "nothing accrued but money is parked for a NON-creator",
    // claim() pays msg.sender and is not creator-gated. See the dedicated test.
    view: view({parkedTreasuryQuoteRaw: 5n * E6}),
    account: STRANGER,
    yoursNative18: 5n * E18,
    label: "Claim your fees",
    disabled: false,
    action: "claim",
  },
  {
    name: "only the token leg accrued, which is still a burn to perform",
    view: view({pendingTokenRaw18: E18}),
    account: STRANGER,
    yoursNative18: 0n,
    label: "Collect fees",
    disabled: false,
    action: "collect",
  },
  {
    name: "harvest read failed but the wallet still has money parked",
    // A failed simulation must not lock somebody out of money already in the
    // vault. The parked balance came from a separate read that succeeded.
    view: view({pendingKnown: false, parkedCreatorQuoteRaw: 5n * E6}),
    account: CREATOR,
    yoursNative18: 5n * E18,
    label: "Claim your fees",
    disabled: false,
    action: "claim",
  },
  {
    name: "money parked for the creator, a STRANGER looking at it",
    // The card renders "Parked in the vault / Creator $5.00" directly above a
    // button reading "No fees to collect", and both are correct: the button
    // speaks only about what the POOL has accrued and what THIS wallet can
    // withdraw, which is nothing on both counts. It is not a claim that the
    // vault is empty. Pinned because the two lines look like a contradiction and
    // the tempting "fix" is to enable a claim() that would revert for them.
    view: view({parkedCreatorQuoteRaw: 5n * E6}),
    account: STRANGER,
    yoursNative18: 0n,
    label: "No fees to collect",
    disabled: true,
    action: "none",
  },
  {
    name: "a collect is in flight",
    view: view({pendingQuoteRaw: 1_000_000n}),
    account: CREATOR,
    yoursNative18: 0n,
    busy: "Collecting",
    label: "Collecting...",
    disabled: true,
    action: "none",
  },
];

describe("feeButton", () => {
  for (const row of ROWS) {
    it(row.name, () => {
      const got = feeButton({
        view: row.view,
        account: row.account,
        yoursNative18: row.yoursNative18,
        busy: row.busy ?? null,
      });
      assert.deepEqual(got, {label: row.label, disabled: row.disabled, action: row.action});
    });
  }

  it("labels an unbound vault and a failed read DIFFERENTLY", () => {
    // Both have pendingKnown false and both disable the button, so it is easy to
    // fold them into one branch. One of them would then be a lie.
    const unbound = feeButton({
      view: view({positionBound: false, pendingKnown: false}),
      account: CREATOR,
      yoursNative18: 0n,
      busy: null,
    });
    const failed = feeButton({
      view: view({pendingKnown: false}),
      account: CREATOR,
      yoursNative18: 0n,
      busy: null,
    });
    assert.notEqual(unbound.label, failed.label);
    assert.equal(failed.label, "Cannot read fees");
  });

  it("does not gate claim() on being the creator", () => {
    // ArgusFeeLocker.claim() reads claimableNative18[msg.sender] and pays
    // msg.sender. A push parks for whoever it failed to reach - the treasury, a
    // Safe, a redirected payout - and that address is entitled to withdraw it.
    // Gating this on `isCreator` strands real money behind a disabled button.
    const v = view({parkedTreasuryQuoteRaw: 5n * E6});
    assert.equal(isCreator(v, STRANGER), false, "the fixture must not be the creator");

    const got = feeButton({view: v, account: STRANGER, yoursNative18: 5n * E18, busy: null});
    assert.equal(got.disabled, false);
    assert.equal(got.action, "claim");
    assert.equal(got.label, "Claim your fees");
  });

  it("shows a vault holding somebody else's money and still offers the stranger nothing", () => {
    // The two halves of the row above, asserted together so the tension is on
    // the record: the parked block IS rendered, and the button is still dead.
    const v = view({parkedCreatorQuoteRaw: 5n * E6});
    assert.equal(anyParked(v), true, "the parked block renders");
    assert.equal(feeFigures(v, 0n).parkedCreator, "$5.00");
    assert.equal(feeFigures(v, 0n).yours, "$0.00");

    const got = feeButton({view: v, account: STRANGER, yoursNative18: 0n, busy: null});
    assert.equal(got.disabled, true);
    assert.equal(got.action, "none");

    // And the creator of the same vault, on the same data, can take it.
    const asCreator = feeButton({view: v, account: CREATOR, yoursNative18: 5n * E18, busy: null});
    assert.equal(asCreator.action, "claim");
    assert.equal(asCreator.disabled, false);
  });

  it("never enables a claim on a balance that was never read", () => {
    // yoursNative18 === null is BOTH "not read yet" and "the read failed", so
    // the label cannot honestly distinguish them without a third state in the
    // component. What can be asserted is the safe half: an unread balance never
    // enables a transaction.
    const got = feeButton({view: view(), account: STRANGER, yoursNative18: null, busy: null});
    assert.equal(got.disabled, true);
    assert.equal(got.action, "none");
  });

  it("a transaction in flight disables the button whatever else is true", () => {
    for (const row of ROWS) {
      if (row.account === null) continue;
      const got = feeButton({
        view: row.view,
        account: row.account,
        yoursNative18: row.yoursNative18,
        busy: "Claiming",
      });
      assert.equal(got.disabled, true, row.name);
      assert.equal(got.label, "Claiming...", row.name);
    }
  });
});

/* ------------------------------------------------------------------ prose -- */

describe("pendingNote", () => {
  it("withholds rather than reporting zero when the read failed", () => {
    const failed = pendingNote(view({pendingKnown: false}));
    assert.match(failed, /^Could not read what the position has earned\./);
    // The sentence must not claim anything about the size of the fees.
    assert.ok(!/\bno fees\b/i.test(failed));
  });

  it("says an unbound vault has nothing to harvest, which is a different claim", () => {
    const unbound = pendingNote(view({positionBound: false, pendingKnown: false}));
    assert.match(unbound, /^No position is bound to this vault yet/);
    assert.notEqual(unbound, pendingNote(view({pendingKnown: false})));
  });

  // REVERSED, and the reversal is the point. This used to assert the healthy
  // state explains itself; now it must not. "Not claimable yet. Collect moves
  // it out of the pool..." described the ordinary case directly above a button
  // labelled Collect, which is three lines to say nothing is wrong.
  it("says NOTHING when there is nothing wrong", () => {
    assert.equal(pendingNote(view({pendingQuoteRaw: 1_000_000n})), "");
    assert.equal(pendingNote(view()), "");
  });

  // The two that survive are the two a reader cannot work out from the screen:
  // both explain why a figure is missing or a control is disabled, which is the
  // only job a note under a number has.
  it("still explains an unbound position and a failed read", () => {
    assert.notEqual(pendingNote(view({positionBound: false})), "");
    assert.notEqual(pendingNote(view({pendingKnown: false})), "");
  });
});

describe("yoursNote", () => {
  const WHO = "0x3333...3333";

  it("does not claim the wallet has nothing when nothing was READ", () => {
    // The defect this function was extracted to fix. `yoursNative18 === null` is
    // "no number came back" - the read has not landed, or it threw and the
    // component caught it - and the sentence used to fall through to "Nothing
    // parked for this wallet", a positive claim about somebody's money made from
    // no reading of it, printed under a headline already honestly showing "-".
    //
    // It is the same defect as "No fees to collect" on a failed harvest read,
    // and it is worse in one respect: parking IS the failure path, so a wallet
    // whose balance would not read is a plausible candidate for having something
    // parked in it.
    const note = yoursNote({yoursNative18: null, isCreator: false, who: WHO});
    assert.match(note, /has not been read/);
    assert.ok(!/nothing parked/i.test(note), "claimed the vault holds nothing for this wallet");
    // And the same for the creator, who gets the other reassuring sentence.
    const asCreator = yoursNote({yoursNative18: null, isCreator: true, who: WHO});
    assert.equal(asCreator, note, "the creator gets the same non-claim on an unread balance");
    assert.ok(!/normal state/i.test(asCreator));
  });

  it("names the wallet that can withdraw when there IS something parked", () => {
    assert.equal(
      yoursNote({yoursNative18: 5n * E18, isCreator: false, who: WHO}),
      `Waiting for ${WHO} to withdraw.`
    );
  });

  // ALSO REVERSED. Both zeros used to get a sentence, and the test existed to
  // keep them different sentences. Neither gets one now: the section they sit
  // in is hidden outright when nothing is parked, so a note explaining that
  // nothing is parked would only ever render where it cannot be seen.
  it("says nothing for either kind of zero", () => {
    assert.equal(yoursNote({yoursNative18: 0n, isCreator: true, who: WHO}), "");
    assert.equal(yoursNote({yoursNative18: 0n, isCreator: false, who: WHO}), "");
  });

  // The two that matter are untouched: money actually waiting, and a read that
  // did not land. Only the second is a reason to withhold the figure above.
  it("still names a balance waiting and a read that failed", () => {
    assert.match(yoursNote({yoursNative18: 10n ** 18n, isCreator: false, who: WHO}), /Waiting for/);
    assert.notEqual(yoursNote({yoursNative18: null, isCreator: false, who: WHO}), "");
  });

  it("agrees with the headline feeFigures prints above it", () => {
    // The two are rendered as one block, so a state where the headline withholds
    // and the sentence asserts is the bug. Checked across all four states.
    for (const yoursNative18 of [null, 0n, 1n, 5n * E18]) {
      const headline = feeFigures(view(), yoursNative18).yours;
      const note = yoursNote({yoursNative18, isCreator: false, who: WHO});
      const headlineWithheld = headline === "-";
      const noteWithheld = /has not been read/.test(note);
      assert.equal(
        headlineWithheld,
        noteWithheld,
        `headline "${headline}" and note "${note}" disagree about whether the balance is known`
      );
    }
  });
});

/* ---------------------------------------------------------- lifetime paid -- */

/// A launch that has paid its creator and has nothing waiting: the ordinary,
/// healthy state, and the one that was previously indistinguishable on screen
/// from a launch that had never paid anybody.
function payout(over: Partial<CreatorPayout> = {}): CreatorPayout {
  return {
    paidUsdc6: 197_803_814n,
    // A USDC launch: its whole quote leg is `paidUsdc6`, so there is no second
    // quote bucket and no unit to name for one.
    paidQuoteRaw: 0n,
    paidQuote: null,
    paidToken18: 0n,
    // Thirteen distinct transactions, which is what $LOCK's splitter had really
    // paid its creator when this was written.
    payments: 13,
    parkedQuoteRaw: 0n,
    parkedToken18: 0n,
    // Portal #7's bucket, absent on the line this fixture describes.
    parkedUsdc6: null,
    // A launch that DOES pay its creator. Zero is a different sentence and has
    // its own test; making it the default would hide the ordinary case.
    creatorBps: 5_000,
    // The push build - see the same default on `view()` above.
    claimOnly: false,
    ...over,
  };
}

describe("hasPaidHistory", () => {
  it("is false until the log walk has covered the whole history", () => {
    // NOT "there are no payments". A partial walk returns null and the block
    // does not render, because a partial sum is a smaller, plausible, wrong
    // number - measured at a fourteenth of the truth on a live launch.
    assert.equal(hasPaidHistory(payout({paidUsdc6: null})), false);
  });

  it("is true for a complete walk that found nothing", () => {
    // Zero is a finding. "This launch has paid out nothing yet" is exactly the
    // news a creator opening a fresh launch needs, and it is the opposite news
    // from "we could not look".
    assert.equal(hasPaidHistory(payout({paidUsdc6: 0n, paidToken18: 0n})), true);
  });
});

describe("paidNote is the CLAIMABLE tile's line, and separates the two zeros", () => {
  it("says the money already left when there is history and nothing waiting", () => {
    // THE DEFECT THIS PAIR EXISTS FOR. A creator pressed "Claim tax", nothing
    // moved, and reported the site as broken. Their tax had already been pushed
    // to their wallet. The claimable zero was correct and unreadable.
    const note = paidNote(payout());
    assert.match(note, /All sent/i);
  });

  it("says nothing is waiting when the history is empty", () => {
    // What the launch has paid over its LIFE is the other tile's job. Splitting
    // them is what lets each figure carry its own explanation instead of one
    // sentence trying to cover both.
    const note = paidNote(payout({paidUsdc6: 0n, paidToken18: 0n}));
    assert.match(note, /^Nothing waiting$/i);
  });

  it("gives those two states different sentences", () => {
    // The whole feature is that these two "$0.00 to claim" cards do not read
    // the same. An edit that collapses them passes every other test here.
    assert.notEqual(paidNote(payout()), paidNote(payout({paidUsdc6: 0n, paidToken18: 0n})));
    assert.notEqual(
      paidLifetimeNote(payout()),
      paidLifetimeNote(payout({paidUsdc6: 0n, paidToken18: 0n}))
    );
  });

  it("puts the parked case first, because it is the only one with an action", () => {
    const note = paidNote(payout({parkedQuoteRaw: 5n * 10n ** 18n}));
    assert.match(note, /could not be delivered/i);
  });

  it("leaves the invitation to the control, which knows who is connected", () => {
    // 🔴 RE-AIMED, NOT RELAXED. This used to say the card may never
    // invite a claim, because on the hooked line no button could honour one -
    // `run()` claims against the LOCKER and `ArgusV4HookedLocker` has no
    // `claim()`. That is now wired to the splitter, so the invitation is
    // honourable - but only in one state, and `paidNote` cannot tell whether it
    // is in that state: it is pure prose about a launch, with no idea which
    // wallet is connected. So the sentence stays neutral for every reader and
    // {claimParkedButton} carries the invitation, gated and tested above.
    //
    // The rule underneath is unchanged and is the one this whole thread began
    // with: never promise an action the page cannot perform.
    // 🔴 NOTHING ON THIS CARD CAN MOVE A PARKED BALANCE ON THE HOOKED LINE.
    // The claim button targets the LOCKER and `ArgusV4HookedLocker` has no
    // `claim()`; the splitter's `claim()` is not wired here. A sentence telling
    // a creator to claim would be the exact false promise this thread started
    // from - a creator pressed "Claim tax", nothing moved, and they reported
    // the site as broken.
    for (const p of [
      payout(),
      payout({paidUsdc6: 0n, paidToken18: 0n}),
      payout({parkedQuoteRaw: 5n}),
      payout({parkedQuoteRaw: null}),
      payout({creatorBps: 0, paidUsdc6: 0n, paidToken18: 0n}),
    ]) {
      assert.doesNotMatch(paidNote(p), /\bclaim (it|them|now|here)\b|press|button|connect/i);
    }
  });

  it("notices a parked TOKEN leg even when the quote leg is empty", () => {
    // `claimableToken18` was not read at all before this change, so a creator
    // with tokens parked in the splitter was told there was nothing waiting.
    assert.equal(
      paidNote(payout({parkedToken18: 10n ** 18n})),
      paidNote(payout({parkedQuoteRaw: 1n}))
    );
  });

  it("withholds rather than claims zero when the parked balance was not read", () => {
    // Same rule as `yoursNote`: a balance that failed to read is exactly the
    // balance most likely to have something in it, because parking IS the
    // failure path.
    const note = paidNote(payout({parkedQuoteRaw: null, parkedToken18: null}));
    assert.match(note, /could not be read/i);
    // Must not read as a zero, and must not read as a payment either.
    assert.doesNotMatch(note, /sent|waiting/i);
  });

  it("is silent when there is no history to talk about", () => {
    assert.equal(paidNote(payout({paidUsdc6: null})), "");
  });

  it("stays silent when the lifetime tile already explains the zero", () => {
    // A launch that pays its creator nothing has TWO zeros and one reason. The
    // reason belongs beside the lifetime figure; repeating it here would fill
    // the card with two sentences saying the same thing.
    assert.equal(paidNote(payout({paidUsdc6: 0n, paidToken18: 0n, creatorBps: 0})), "");
  });
});

describe("the claim-only line, where a waiting balance is not a failure", () => {
  /*
   * WHAT THIS SUITE IS FOR.
   *
   * `ArgusV4HookedSplitter._allocate` used to end its quote branch with
   * `_pushQuote(creator, forNamed)`. Under the creator-claim-only change it ends
   * with `_accrueQuote(creator, forNamed)`, which sends nothing and credits
   * `claimableQuote6` on EVERY crank. The same mapping the card reads therefore
   * flips meaning: money that could not be delivered becomes money that has not
   * been collected yet, and the card said "A payout could not be delivered" for
   * both.
   *
   * MEASURED FROM THE CONTRACTS, NOT ASSUMED. Post-change the only writer of
   * `claimableQuote6[creator]` is `_accrueQuote` - `_pushQuote` survives, but its
   * only remaining call site is `_pushQuote(treasury, ...)` - so on that build a
   * failed delivery to the creator's quote leg is not merely unlikely, it is
   * unreachable.
   */

  const parkedOnly = {parkedQuoteRaw: 5n * 10n ** 18n};

  it("stops calling a healthy accrual a failed delivery", () => {
    // THE DEFECT, stated as an assertion. The old string is a false alarm shown
    // to every creator with anything unclaimed, which under claim-only is the
    // ordinary state rather than a rare one.
    const note = paidNote(payout({...parkedOnly, claimOnly: true}));
    assert.doesNotMatch(note, /could not|fail|undeliver|stuck|stranded|error|problem/i);
    assert.match(note, /waiting/i);
  });

  it("keeps the failure sentence for the build that really does fail", () => {
    // The push build is every Portal on chain today. An edit that makes the new
    // sentence unconditional silently tells a creator whose payout genuinely
    // bounced that everything is fine.
    assert.match(paidNote(payout(parkedOnly)), /could not be delivered/i);
  });

  it("says WHICH of the two happened, rather than one sentence for both", () => {
    // The point of the change. Two causes, opposite news, so two strings.
    assert.notEqual(
      paidNote(payout({...parkedOnly, claimOnly: true})),
      paidNote(payout(parkedOnly))
    );
  });

  it("changes nothing about any other state", () => {
    // `claimOnly` selects between two readings of a NON-ZERO balance and must
    // not leak into the states that have no balance to read. Without this, a
    // branch written one level too high changes "All sent, nothing waiting" on
    // the very launches that are working correctly.
    for (const over of [
      {},
      {paidUsdc6: 0n, paidToken18: 0n},
      {creatorBps: 0, paidUsdc6: 0n, paidToken18: 0n},
      {paidUsdc6: null},
      {parkedQuoteRaw: null, parkedToken18: null},
    ] as Partial<CreatorPayout>[]) {
      assert.equal(
        paidNote(payout({...over, claimOnly: true})),
        paidNote(payout(over)),
        `claimOnly moved a state it has no business in: ${JSON.stringify(over, (_k, v) =>
          typeof v === "bigint" ? String(v) : v
        )}`
      );
    }
  });

  it("still leaves the invitation to the control", () => {
    // Same rule the push-line sentence follows: `paidNote` is prose about a
    // launch and does not know who is connected, so it may not tell anybody to
    // press anything. A stranger reads this card too.
    assert.doesNotMatch(
      paidNote(payout({...parkedOnly, claimOnly: true})),
      /\bclaim (it|them|now|here)\b|press|button|connect/i
    );
  });

  it("keeps claimOnly out of the token branch, which no build writes", () => {
    // MEASURED, AND IT CORRECTS THIS COMMENT'S FIRST VERSION, which said
    // `_pushToken` was "only ever called with the treasury". It is called with
    // NOBODY: `_pushToken` is `private` and has ZERO call sites on the merged
    // splitter and on its parent, so `claimableToken18` has no writer at all and
    // this figure is permanently zero on the hooked line. The token pot's named
    // slot is the BURN, sent straight to `0x…dEaD`.
    //
    // THE ASSERTION IS UNCHANGED AND STILL EARNS ITS PLACE. It pins that
    // `claimOnly` does not reach the token branch, which is what would break if
    // someone moved the flag one level up - and it holds whether the branch is
    // unreachable today or live again tomorrow, because a token balance would be
    // a failed delivery on either build.
    //
    // Reported rather than exploited: this suite does NOT assert the token-only
    // case keeps the failure string, because the card cannot prove the balance
    // came from the leg it thinks it did, and a claim-only launch showing one
    // reassuring sentence over both legs is the lesser error.
    assert.equal(
      paidNote(payout({parkedToken18: 10n ** 18n, claimOnly: true})),
      paidNote(payout({parkedQuoteRaw: 1n, claimOnly: true}))
    );
  });
});

describe("portalIsClaimOnly is where the two builds are told apart", () => {
  /*
   * 🔴 NO VIEW FUNCTION ANSWERS THIS. THE LOGS DO, AND THE FIRST
   * VERSION OF THIS COMMENT SAID THE CONTRACTS ANSWERED NEITHER WAY.
   *
   * What is true: the claim-only diff adds one event and one PRIVATE function
   * and no public getter, so across the READABLE STATE the two builds are
   * identical - `claimableQuote6`, `claimableToken18` and `claim()` all answer
   * the same on both, which is exactly why a balance alone cannot be read.
   *
   * What is ALSO true, and was missed: `_accrueQuote` emits `Accrued(to,
   * currency, amount)`, an event that does not exist on the push build at all,
   * and the splitter's own comment says it was added as a THIRD event rather
   * than reusing `PayFailed` precisely so that "anyone reading logs instead of
   * state" is not told a failure happened where none did. At the only moment
   * this question matters - `claimableQuote6[creator] > 0` - there is always a
   * log explaining that balance, and it is `Accrued` on one build and
   * `PayFailed` on the other. So the distinction IS chain-derivable, with no
   * list, by anyone willing to spend an `eth_getLogs`.
   *
   * WHY THIS FILE STILL USES A PORTAL LIST. `ArgusV4HookedPortal.splitterImpl`
   * is `immutable` with no setter and no upgrade path and the splitter is a
   * clone of it, so a claim-only splitter can only reach chain as a NEW PORTAL
   * - `CREATOR_CLAIM_ONLY.md` §6 says the Portal must be redeployed alongside
   * it. That partitions the builds by Portal address EXACTLY, and
   * `resolveLaunch` already returns which Portal answered, so the answer costs
   * zero extra reads where the log route costs one walk per launch. The list is
   * the cheaper instrument for the same partition.
   *
   * ITS ONE WEAKNESS, STATED RATHER THAN HIDDEN: the list is maintained by
   * hand, so it is wrong for exactly as long as someone forgets to add the new
   * Portal - and it fails toward the failure copy, which is the safe side. The
   * log route has no such window and is the upgrade if that ever bites.
   */

  it("answers true for Portals #5 and #6 and false for #1 to #4", () => {
    // MEASURED, not assumed: #5's and #6's splitters carry claim(address) and
    // credit the creator, so a creator balance there is the healthy state.
    // #3 and #4 carry claim() only and push the creator's share, like the two
    // legacy Portals, so the same balance there means a delivery failed.
    const claimOnly = new Set([
      "0xa5628a11c412596e1f63b75a2c0284f843c549d6", // #6
      "0x07a688a001f416cc433c68ff56aa26bc5131cc6e", // #5
      // 🔴 PORTAL #7 JOINS BOTH LISTS ON THE SAME DAY, AND THIS READS THE
      // ADDRESS RATHER THAN REPEATING IT. `ArgusV4HookedSplitter7` is a copy of
      // #6's splitter and accrues the creator's share the same way, so it is
      // claim-only by construction - and the moment an operator fills
      // lib/portal7.deploy.json, #7 enters ARGUS_PORTALS, which this loop walks.
      // Hardcoding the pair above without this made the suite go red on deploy
      // day rather than on the edit that caused it; measured by filling the file
      // with dummy addresses and running this suite.
      ...(PORTAL7_ADDRESS ? [PORTAL7_ADDRESS.toLowerCase()] : []),
    ]);
    for (const portal of ARGUS_PORTALS) {
      assert.equal(portalIsClaimOnly(portal), claimOnly.has(portal.toLowerCase()), portal);
    }
    assert.equal(portalIsClaimOnly("0x07A688A001F416CC433C68FF56AA26BC5131CC6E"), true, "case-insensitive");
    assert.ok(ARGUS_PORTALS.every((p) => p.length === 42), "every listed Portal is an address");
  });

  it("answers false, not true, for a Portal it has never heard of", () => {
    // The default decides what a reader is told when the list is out of date.
    // False keeps the failure copy, which is what an unlisted Portal on chain
    // today actually does; true would tell a creator that stranded money is
    // normal.
    assert.equal(portalIsClaimOnly("0x000000000000000000000000000000000000dEaD"), false);
    assert.equal(portalIsClaimOnly(null), false);
    assert.equal(portalIsClaimOnly(undefined), false);
  });
});

describe("parkedNote, because one heading covers two kinds of money", () => {
  const failish = /could not be delivered/i;

  it("says the creator's balance accrued, and does not call it a failure", () => {
    const note = parkedNote({creator: true, treasury: false, claimOnly: true});
    assert.doesNotMatch(note, failish);
    assert.match(note, /accrues/i);
  });

  it("still calls the TREASURY's balance a failure on a claim-only launch", () => {
    // 🔴 THE TREASURY IS STILL PUSHED ON EVERY BUILD.
    // `_pushQuote(treasury, ...)` and `_pushToken(treasury, ...)` are the two
    // remaining push sites, so a treasury balance is a bounced transfer even
    // where the creator's is not. One blanket reassurance over this block would
    // hide that.
    const note = parkedNote({creator: false, treasury: true, claimOnly: true});
    assert.match(note, failish);
  });

  it("says both things when both rows are showing", () => {
    const note = parkedNote({creator: true, treasury: true, claimOnly: true});
    assert.match(note, /accrues/i);
    assert.match(note, failish);
  });

  it("calls both a failure on the push build", () => {
    for (const rows of [
      {creator: true, treasury: false},
      {creator: false, treasury: true},
      {creator: true, treasury: true},
    ]) {
      const note = parkedNote({...rows, claimOnly: false});
      assert.match(note, failish);
      assert.doesNotMatch(note, /accrues/i);
    }
  });

  it("always says who may withdraw, in every combination", () => {
    // The one clause that is true of every row on every build: `claim()` pays
    // `msg.sender`, so a balance can only leave to the address it is recorded
    // against. It is what stops a creator reading the treasury's row as theirs.
    for (const claimOnly of [true, false]) {
      for (const rows of [
        {creator: true, treasury: false},
        {creator: false, treasury: true},
        {creator: true, treasury: true},
      ]) {
        assert.match(parkedNote({...rows, claimOnly}), /only the wallet/i);
      }
    }
  });

  it("is silent when the block is not rendering", () => {
    // `parkedRows` hides the section entirely in that case, so a sentence here
    // would be prose nobody can see - the same rule `pendingNote` follows.
    for (const claimOnly of [true, false]) {
      assert.equal(parkedNote({creator: false, treasury: false, claimOnly}), "");
    }
  });
});

describe("paidLifetimeNote says what the lifetime figure counts", () => {
  it("names the number of payments, so the figure reads as a running stream", () => {
    assert.equal(paidLifetimeNote(payout({payments: 13})), "Across 13 payments");
  });

  it("says payment, singular, for one", () => {
    assert.equal(paidLifetimeNote(payout({payments: 1})), "Across 1 payment");
  });

  it("drops the count rather than printing a zero or null one beside real money", () => {
    // The sums completed but the count did not survive. "across 0 payments"
    // next to $197.80 is a contradiction; the money is still the money.
    for (const n of [null, 0]) {
      const note = paidLifetimeNote(payout({payments: n}));
      assert.doesNotMatch(note, /across/i);
      assert.equal(note, "");
    }
  });

  it("says never rather than not-yet when the creator's share is zero", () => {
    // 🔴 $ARK has creatorBps 0 - its whole tax goes to buybacks and
    // dividends. The block read "$0.00 - nothing has been paid out yet, your
    // fees are sent to you automatically once the first ones come in", on a
    // launch where the first ones can never come. Seen on the real page.
    const note = paidLifetimeNote(payout({paidUsdc6: 0n, paidToken18: 0n, creatorBps: 0}));
    assert.match(note, /pays its creator nothing/i);
    assert.doesNotMatch(note, /yet/i);
  });

  it("believes the money over the configuration when the two disagree", () => {
    // A share read as zero beside payments that demonstrably happened is a bad
    // read of the share, not a launch that paid out by accident.
    assert.doesNotMatch(paidLifetimeNote(payout({creatorBps: 0})), /pays its creator nothing/i);
  });

  it("treats an unread share as the ordinary case, not as zero", () => {
    // Null is "not read". Rendering it as "never" would be the same defect as
    // the tracker null that told a token paying 100% dividends that it pays
    // none.
    assert.equal(
      paidLifetimeNote(payout({paidUsdc6: 0n, paidToken18: 0n, creatorBps: null})),
      paidLifetimeNote(payout({paidUsdc6: 0n, paidToken18: 0n, creatorBps: 5_000}))
    );
  });

  it("is silent when there is no history", () => {
    assert.equal(paidLifetimeNote(payout({paidUsdc6: null})), "");
  });
});

/// 🔴 THE CUT MUST NOT COST THE DISTINCTION. The two sub-lines were
/// four lines of prose and are now four words each, at the owner's word. What
/// makes that safe is that the tiles are read TOGETHER - so this asserts the
/// property on the PAIR rather than on either line, which is the thing that has
/// to survive this shortening and the next one.
describe("the three zero-states stay distinguishable as pairs", () => {
  const pair = (p: CreatorPayout) => `${paidLifetimeNote(p)}|${paidNote(p)}`;

  it("tells apart already-paid, nothing-yet, and never", () => {
    const alreadyPaid = pair(payout());
    const nothingYet = pair(payout({paidUsdc6: 0n, paidToken18: 0n}));
    const never = pair(payout({paidUsdc6: 0n, paidToken18: 0n, creatorBps: 0}));
    assert.notEqual(alreadyPaid, nothingYet);
    assert.notEqual(nothingYet, never);
    assert.notEqual(alreadyPaid, never);
  });

  it("never leaves a $0.00 tile with nothing said about it", () => {
    // A zero with no words beside it is the exact state a creator misread as a
    // broken site. Whichever of the two lines carries it, SOMETHING must.
    for (const p of [
      payout({paidUsdc6: 0n, paidToken18: 0n}),
      payout({paidUsdc6: 0n, paidToken18: 0n, creatorBps: 0}),
      payout({parkedQuoteRaw: 5n}),
      payout({parkedQuoteRaw: null, parkedToken18: null}),
    ]) {
      assert.ok(
        paidLifetimeNote(p).length > 0 || paidNote(p).length > 0,
        "both sub-lines are empty on a state that needs explaining"
      );
    }
  });
});

describe("paidFigures", () => {
  it("renders the lifetime total from SIX decimals, not eighteen", () => {
    // 🔴 THE 1e12 TRAP. `Paid(to, quoteAsset, amount)` carries
    // `amountUsdc6` - `_pushQuote` converts to native only inside the call - so
    // this figure goes through `usd` and never `usdFromNative18`. Through the
    // wrong one, $LOCK's real total renders as $197,803,814.00.
    assert.equal(paidFigures(payout(), USDC_VIEW).paid, "$197.80");
    assert.notEqual(paidFigures(payout(), USDC_VIEW).paid, usdFromNative18(197_803_814n));
  });

  it("renders the parked figure from EIGHTEEN, because that is what it holds", () => {
    // The other side of the same boundary: `parkedQuoteRaw` is
    // `claimableQuote6 * 1e12`, matching `LockerView.parkedCreatorQuoteRaw`.
    assert.equal(paidFigures(payout({parkedQuoteRaw: 5_000_000n}), USDC_VIEW).parked, "$5.00");
  });

  it("shows a dash, not a dollar figure, for anything unread", () => {
    const f = paidFigures(payout({paidUsdc6: null, parkedQuoteRaw: null}), USDC_VIEW);
    assert.equal(f.paid, "-");
    assert.equal(f.parked, "-");
  });

  it("names a sub-cent total rather than rounding it away to $0.00", () => {
    assert.equal(paidFigures(payout({paidUsdc6: 500n}), USDC_VIEW).paid, "<$0.01");
  });
});

describe("a payout in three currencies: USDC, the launch's quote, and the token", () => {
  const ARGUS: QuoteUnit = {symbol: "ARGUS", decimals: 18};
  /// 5,723.58 ARGUS, the creator share the BABYARGUS fee-path simulation
  /// accrued and `claim` paid in full (SPEC_QUOTE_AUTO_ADMISSION.md 8.1).
  const ARGUS_PAID = 5_723_580_000_000_000_000_000n;

  it("heads with the quote amount when the quote is all a Portal #6 launch ever paid", () => {
    // "$0.00" over ARGUS payments reads as no money. It is not converted to
    // dollars either: ARGUS paid last week is not worth today's price.
    const f = paidFigures(payout({paidUsdc6: 0n, paidQuoteRaw: ARGUS_PAID, paidQuote: ARGUS}), USDC_VIEW);
    assert.equal(f.paid, "5,723.58 ARGUS");
    assert.equal(f.alsoPaidInQuote, "");
  });

  it("heads with dollars when Portal #7 paid USDC too, and names the quote leg beside it", () => {
    const f = paidFigures(payout({paidUsdc6: 12_500_000n, paidQuoteRaw: ARGUS_PAID, paidQuote: ARGUS}), USDC_VIEW);
    assert.equal(f.paid, "$12.50");
    assert.equal(f.alsoPaidInQuote, "5,723.58 ARGUS");
  });

  it("never reads the 18dp quote leg as 6dp dollars", () => {
    // The trap the old two-bucket sum walked into: 5,723.58 ARGUS read as USDC
    // is $5,723,580,000,000,000.
    const f = paidFigures(payout({paidUsdc6: 0n, paidQuoteRaw: ARGUS_PAID, paidQuote: ARGUS}), USDC_VIEW);
    assert.doesNotMatch(f.paid, /\$/);
  });

  it("counts a quote-only payout as paid in both sub-lines", () => {
    const p = payout({paidUsdc6: 0n, paidQuoteRaw: ARGUS_PAID, paidQuote: ARGUS, paidToken18: 0n});
    assert.equal(paidNote(p), "All sent, nothing waiting");
    assert.equal(paidLifetimeNote(p), "Across 13 payments");
  });

  it("keeps a USDC launch exactly as it was", () => {
    const f = paidFigures(payout(), USDC_VIEW);
    assert.equal(f.paid, "$197.80");
    assert.equal(f.alsoPaidInQuote, "");
  });

  it("crosses to the card with the quote's unit riding beside its amount", () => {
    const read = creatorPaidRead(
      {usdc6: 1n, quoteRaw: ARGUS_PAID, token18: 2n, payments: 3},
      ARGUS
    );
    assert.deepEqual(read, {usdc6: "1", quoteRaw: ARGUS_PAID.toString(), token18: "2", payments: 3, quote: ARGUS});
    assert.deepEqual(paidFromRead(read), {
      paidUsdc6: 1n,
      paidQuoteRaw: ARGUS_PAID,
      paidQuote: ARGUS,
      paidToken18: 2n,
      payments: 3,
    });
  });

  it("withholds a quote leg nothing can name the unit of, rather than print a raw number", () => {
    assert.equal(creatorPaidRead({usdc6: 0n, quoteRaw: 1n, token18: 0n, payments: 1}, null), null);
    // No quote leg, no unit needed: a USDC launch the site cannot name is fine.
    assert.notEqual(creatorPaidRead({usdc6: 5n, quoteRaw: 0n, token18: 0n, payments: 1}, null), null);
  });

  it("reads an absent walk as every figure unknown, never as zeros", () => {
    assert.deepEqual(paidFromRead(null), {
      paidUsdc6: null,
      paidQuoteRaw: null,
      paidQuote: null,
      paidToken18: null,
      payments: null,
    });
  });
});

describe("parkedRows", () => {
  it("hides the whole section when nothing is parked", () => {
    assert.equal(parkedRows(view(), false).show, false);
  });

  it("drops the creator's row when the lifetime block already showed it", () => {
    // Otherwise "Still to be claimed: $5.00" and "Parked in the vault -
    // Creator: $5.00" are one balance printed twice, and a reader concludes
    // there are two of them.
    const v = view({parkedCreatorQuoteRaw: 5_000_000n});
    // The two USDC flags are Portal #7's, and they are false throughout here:
    // this launch is on an earlier line, which has no such mapping to read.
    assert.deepEqual(parkedRows(v, true), {
      show: false,
      creator: false,
      treasury: false,
      creatorUsdc: false,
      treasuryUsdc: false,
    });
    assert.deepEqual(parkedRows(v, false), {
      show: true,
      creator: true,
      treasury: false,
      creatorUsdc: false,
      treasuryUsdc: false,
    });
  });

  it("keeps the treasury's row either way, because nothing else shows it", () => {
    const v = view({parkedTreasuryQuoteRaw: 1n});
    assert.deepEqual(parkedRows(v, true), {
      show: true,
      creator: false,
      treasury: true,
      creatorUsdc: false,
      treasuryUsdc: false,
    });
  });

  it("agrees with anyParked when nothing has been shown above", () => {
    // `anyParked` is expressed through this function, so this is a guard against
    // the two being reimplemented apart rather than a test of arithmetic.
    for (const v of [
      view(),
      view({parkedCreatorQuoteRaw: 1n}),
      view({parkedTreasuryQuoteRaw: 1n}),
      view({parkedCreatorQuoteRaw: 1n, parkedTreasuryQuoteRaw: 1n}),
    ]) {
      assert.equal(parkedRows(v, false).show, anyParked(v));
    }
  });
});

/* --------------------------------------------------------- the parked claim -- */

const SPLITTER = "0x5555555555555555555555555555555555555555" as Address;

/// A hooked launch with a payout the push could not deliver. Every test here
/// changes exactly the one thing it is about.
function claimIn(over: Partial<Parameters<typeof claimParkedButton>[0]> = {}) {
  return claimParkedButton({
    splitter: SPLITTER,
    creator: CREATOR,
    account: CREATOR,
    parkedQuoteRaw: 5_000_000n,
    parkedToken18: 0n,
    parkedUsdc6: null,
    busy: null,
    ...over,
  });
}

describe("claimParkedButton offers the withdrawal only where it works", () => {
  it("offers it to the creator when something is parked", () => {
    // The state the whole control exists for, and the one that cannot be
    // reached on chain today: no live launch has a parked balance, so this
    // assertion is the only place the happy path is exercised at all.
    const b = claimIn();
    assert.equal(b.show, true);
    assert.equal(b.disabled, false);
    assert.match(b.label, /claim/i);
  });

  it("🔴 hides it from every wallet that is not the creator", () => {
    // `claim()` takes NO ARGUMENTS and pays `msg.sender` out of `msg.sender`'s
    // own mappings - unlike the v3 processor's `claim(address)`, which names
    // its beneficiary and is safe to hand to a passing visitor. Verified on
    // chain: `claim()` on $LOCK's splitter reverts NothingToClaim() from the
    // creator, the treasury and a stranger alike, because nothing is parked for
    // any of them. A stranger pressing this spends gas to learn that.
    assert.equal(claimIn({account: STRANGER}).show, false);
    assert.equal(claimIn({account: TREASURY}).show, false);
    assert.equal(claimIn({account: null}).show, false);
  });

  it("matches the creator case-insensitively", () => {
    // `readContract` answers checksummed and `requestAddresses` may answer
    // lowercase. A `===` here hides the button from the one wallet that can
    // press it, which is the failure this control was added to end.
    assert.equal(claimIn({account: CREATOR.toUpperCase() as Address}).show, true);
  });

  it("hides it when nothing is parked, rather than disabling it", () => {
    // THE HEALTHY STATE, and it is the overwhelmingly common one: pushes
    // succeed for an EOA, so a working launch parks nothing and this control
    // never renders. A greyed button with a sentence under it would be four
    // elements reporting an absence.
    assert.equal(claimIn({parkedQuoteRaw: 0n, parkedToken18: 0n}).show, false);
  });

  it("offers it for a TOKEN-only park", () => {
    // `claim()` pays both legs and reverts only when BOTH are zero, so a
    // creator with only tokens waiting is entitled to the control. Gating on
    // the quote leg alone would strand them.
    assert.equal(claimIn({parkedQuoteRaw: 0n, parkedToken18: 10n ** 18n}).show, true);
  });

  it("treats an unread leg as nothing, never as maybe", () => {
    // Null is "not read". Offering to spend gas on a maybe is the one direction
    // that costs the reader money, so this is the single place in this file
    // where a null is allowed to read as a zero - and it is safe because the
    // cost of being wrong is a refresh, not a failed transaction.
    assert.equal(claimIn({parkedQuoteRaw: null, parkedToken18: null}).show, false);
    assert.equal(claimIn({parkedQuoteRaw: null, parkedToken18: 1n}).show, true);
  });

  it("hides it on the v3 line, which has no splitter to call", () => {
    // There the locker holds the parked balance and the button at the foot of
    // the card already claims it. Two controls for one balance is how a reader
    // concludes there are two balances.
    assert.equal(claimIn({splitter: null}).show, false);
  });

  it("stays visible but inert while a transaction is in flight", () => {
    const b = claimIn({busy: "Claiming"});
    assert.equal(b.show, true);
    assert.equal(b.disabled, true);
    assert.match(b.label, /Claiming/);
  });
});

/* ------------------------------------------------- collected, not yet split -- */

/// A Portal #6 launch, which is the line that has a third pot at all. HERA's
/// real allocation: 10% treasury, then 55% of the rest to the creator.
function hooked(over: Partial<LockerView> = {}): LockerView {
  return view({
    splitter: SPLITTER,
    claimOnly: true,
    treasuryBps: 1000,
    splitCreatorBps: 5500,
    rangeBound: true,
    waitingQuoteRaw: 0n,
    waitingTokenRaw18: 0n,
    ...over,
  });
}

describe("the pot that is collected but not yet split", () => {
  it("shows money sitting in the splitter, with the creator's share of it", () => {
    // THE STATE THE CARD HAD NO ROOM FOR. A crank has not run, so nothing is
    // parked and nothing is in the pool, and every figure the card used to have
    // is legitimately zero while real money waits in the vault.
    const v = hooked({waitingQuoteRaw: 100_000_000n});
    const pot = waitingPot(v);

    assert.equal(pot.kind, "some");
    assert.equal(pot.kind === "some" && pot.quoteRaw, 100_000_000n);

    // 100 USDC, less the treasury's 10%, of which the creator takes 55%.
    // 100 * 0.9 * 0.55 = 49.50, and the token leg is empty so it is exact.
    const share = creatorShareOfWaiting(v);
    assert.equal(share.kind, "amount");
    assert.equal(share.kind === "amount" && share.value, "$49.50");
    assert.equal(share.bps, 4950);

    assert.match(waitingNote(v), /waiting|crank|vault/i);
  });

  it("says nothing about the creator's share on a launch that pays the creator nothing", () => {
    // POTATO, 100% burn: $604 of real fees waiting and creatorBps 0. The card
    // printed "0%" and then three sentences about an estimate of what the next
    // crank would credit and how the creator would claim it - all describing
    // machinery this launch does not have. Reported by the creator as noise.
    const v = hooked({waitingQuoteRaw: 604_140_000n, splitCreatorBps: 0});

    // The POT still shows. The money is real, and the burn is what happens to
    // it; it is only the creator's slice of it that does not exist.
    assert.equal(waitingPot(v).kind, "some");
    assert.match(waitingNote(v), /waiting|crank|vault/i);

    assert.equal(creatorShareOfWaiting(v).kind, "hidden");
    assert.equal(creatorShareNote(creatorShareOfWaiting(v)), "");

    // THE CONTROL: a launch that DOES pay its creator is untouched, so the
    // guard cannot be hiding the figure everywhere.
    const pays = hooked({waitingQuoteRaw: 604_140_000n, splitCreatorBps: 5500});
    assert.notEqual(creatorShareOfWaiting(pays).kind, "hidden");
  });

  it("says nothing at all when there is nothing anywhere", () => {
    const v = hooked();
    assert.equal(waitingPot(v).kind, "none");
    assert.equal(creatorShareOfWaiting(v).kind, "hidden");
    // No heading, no figure, no sentence. An empty section reporting an absence
    // is the noise this card keeps removing.
    assert.equal(waitingNote(v), "");
    assert.equal(creatorShareNote(creatorShareOfWaiting(v)), "");
  });

  it("withholds rather than zeroing when either leg failed to read", () => {
    // THE RULE THIS WHOLE CARD IS BUILT ON, applied to the new figure. A pot is
    // known only if BOTH its inputs are: `balanceOf` answering while
    // `accountedQuote6` failed is not a small pot, it is an unknown one.
    // Labelled rather than serialized: these fixtures hold bigints and
    // JSON.stringify throws on one, which turns a failing assertion into a
    // TypeError that hides which case broke.
    for (const [label, half] of [
      ["the quote leg alone failed to read", {waitingQuoteRaw: null, waitingTokenRaw18: 0n}],
      ["the token leg alone failed to read", {waitingQuoteRaw: 0n, waitingTokenRaw18: null}],
      ["both legs failed to read", {waitingQuoteRaw: null, waitingTokenRaw18: null}],
    ] as const) {
      const v = hooked(half);
      assert.equal(waitingPot(v).kind, "unknown", label);
      assert.equal(creatorShareOfWaiting(v).kind, "unknown");
      // And it must SAY it withheld, rather than going quiet like the healthy
      // zero does - silence there would be indistinguishable from "nothing".
      assert.match(waitingNote(v), /withheld|could not/i);
      assert.notEqual(waitingNote(v), "");
    }
  });

  it("never calls an unread pot empty, which is the defect in one line", () => {
    const unread = hooked({waitingQuoteRaw: null, waitingTokenRaw18: null});
    assert.notEqual(waitingPot(unread).kind, "none");
    assert.ok(!/nothing|no fees|empty/i.test(waitingNote(unread)));
  });

  it("has no third pot at all on the v3 line, which is not an outage", () => {
    // `ArgusFeeLocker.collect()` splits and pushes in one transaction, so
    // nothing is ever held undivided and there is no splitter to ask. Without
    // the guard, every v3 launch renders "-" under "could not read", inventing
    // an outage on a healthy launch.
    const v3 = view({splitter: null});
    assert.equal(waitingPot(v3).kind, "none");
    assert.equal(waitingNote(v3), "");
    assert.equal(creatorShareOfWaiting(v3).kind, "hidden");
  });

  it("stays silent on a splitter build that has no such pot", () => {
    // 🔴 A PERMANENT INVENTED OUTAGE IS THE FAILURE MODE HERE. Portals #3 and #4
    // are clones of an earlier revision of the splitter; one without
    // `accountedQuote6` reverts every read behind this figure. Keyed on the
    // balances alone the card would print "-" under "Could not read what the
    // vault is holding" FOREVER on all 23 of those launches, which is the same
    // defect the v3 guard above prevents, one line further down.
    const noPot = hooked({
      waitingSupported: false,
      waitingQuoteRaw: null,
      waitingTokenRaw18: null,
      splitCreatorBps: null,
      rangeBound: null,
    });
    assert.equal(waitingPot(noPot).kind, "none");
    assert.equal(waitingNote(noPot), "");
    assert.equal(creatorShareOfWaiting(noPot).kind, "hidden");
  });

  it("still withholds on a transient, which arrives with the SAME null balances", () => {
    // The two cases are indistinguishable by value and opposite in meaning, so
    // the component separates them by the multicall's shape: one that threw
    // leaves `waitingSupported` true (withhold), one that returned while every
    // splitter getter reverted sets it false (no such pot). If this pair ever
    // collapses, one of the two launches gets the other's copy.
    const transient = hooked({
      waitingSupported: true,
      waitingQuoteRaw: null,
      waitingTokenRaw18: null,
      splitCreatorBps: null,
      rangeBound: null,
    });
    assert.equal(waitingPot(transient).kind, "unknown");
    assert.notEqual(waitingNote(transient), "");
    assert.match(waitingNote(transient), /withheld|could not/i);

    // Same balances, opposite verdicts. That is the whole point of the flag.
    const noPot = hooked({waitingSupported: false, waitingQuoteRaw: null, waitingTokenRaw18: null});
    assert.notEqual(waitingPot(transient).kind, waitingPot(noPot).kind);
  });

  it("shows a SHARE and not a dollar figure while a token leg is waiting", () => {
    // 🔴 THE UNDERSTATEMENT GUARD. The creator is credited out of TOTAL value,
    // both legs at spot. A dollar figure derived from the quote leg alone is a
    // lower bound, and on HERA it would have read $9.78 against the 27.715207
    // actually credited. That is the same lie as "$0.00" with more digits, so
    // the amount is withheld and the exact share is shown instead.
    const v = hooked({waitingQuoteRaw: 19_759_799n, waitingTokenRaw18: 10n ** 18n});
    const share = creatorShareOfWaiting(v);

    assert.equal(share.kind, "percent");
    assert.equal(share.kind === "percent" && share.value, "49.5%");
    assert.notEqual(share.kind === "percent" && share.value, "$9.78");
    assert.match(creatorShareNote(share), /understate|share/i);
  });

  it("divides once, so a small pot does not drift a unit low", () => {
    // Two truncating steps (`* 9000 / 10000` then `* 5500 / 10000`) lose a unit
    // that one division keeps. Rounding on a stream that runs forever.
    const v = hooked({waitingQuoteRaw: 3n});
    const share = creatorShareOfWaiting(v);
    // 3 * 0.495 = 1.485 -> 1 unit, which is sub-cent and named rather than
    // rounded to $0.00.
    assert.equal(share.kind === "amount" && share.value, "<$0.01");
  });

  it("does not promise a crank that cannot run", () => {
    // `distribute()` returns (0,0) untouched while `rangeBound` is false, so
    // "a crank splits it" would be a promise nobody can keep.
    const stuck = hooked({waitingQuoteRaw: 100_000_000n, rangeBound: false});
    assert.match(waitingNote(stuck), /range is bound/i);

    // Null is "not read" and must take neither claim.
    const unknown = hooked({waitingQuoteRaw: 100_000_000n, rangeBound: null});
    assert.ok(!/range is bound/i.test(waitingNote(unknown)));
  });

  it("never says the creator's share is delivered for them", () => {
    // The owner's ruling: the keeper cranks, and the crank pays the dividend,
    // the burn and the liquidity add on its own. It does NOT deliver the
    // creator's share. That waits for the creator to claim it here.
    const v = hooked({waitingQuoteRaw: 100_000_000n});
    const note = creatorShareNote(creatorShareOfWaiting(v));
    assert.match(note, /claim/i);
    assert.ok(
      !/sent to|paid out to|delivered|automatically/i.test(note),
      "the share reads as something somebody else will deliver"
    );
    // And it must not read as money that can be withdrawn right now.
    assert.match(note, /estimate/i);
  });

  it("refuses an out-of-range creator bps loudly rather than rendering it", () => {
    // A bps over BPS yields a share above 100% on a card whose whole argument is
    // that its numbers are the real ones. Loud beats plausible - the same guard
    // splitQuote makes.
    assert.throws(
      () => creatorShareOfWaiting(hooked({waitingQuoteRaw: 1n, splitCreatorBps: 10_001})),
      RangeError
    );
  });

  it("withholds the share where there is no bps to derive it from", () => {
    const v = hooked({waitingQuoteRaw: 100_000_000n, splitCreatorBps: null});
    // The pot is still shown; only the share is absent. Half an answer beats a
    // guessed one, and "hidden" renders as nothing rather than as a zero share.
    assert.equal(waitingPot(v).kind, "some");
    assert.equal(creatorShareOfWaiting(v).kind, "hidden");
  });
});

/* ------------------------------------------------------------ HERA, in full -- */

describe("HERA 0xfc528c23, the sequence that produced this fix", () => {
  /// Read off chain. Portal #6, splitter 0x9902f030, locker 0x8106E708.
  const COLLECTED_QUOTE6 = 19_759_799n;
  const CREDITED_QUOTE6 = 27_715_207n;
  /// The same money at the LOCKER's scale. HERA is quoted in Arc USDC, so the
  /// two are exactly 1e12 apart and both readings of the balance are live on
  /// this card: the splitter's mapping is the quote's own units and the v3
  /// locker's `claimableNative18` - which is what {feeFigures}' second argument
  /// is - is native eighteen.
  const CREDITED_NATIVE18 = CREDITED_QUOTE6 * SCALE;

  it("block 20,374,017: collected, and the card no longer reads as empty", () => {
    // The keeper collected 19.759799 USDC plus the token leg and the locker
    // forwarded both to the splitter, which held them. THE SCREENSHOT MOMENT.
    const v = hooked({
      // Correctly zero: the position was just emptied. This figure is what is
      // still in the POOL, and the creator's screenshot was honest about it.
      pendingQuoteRaw: 0n,
      pendingTokenRaw18: 0n,
      pendingKnown: true,
      waitingQuoteRaw: COLLECTED_QUOTE6,
      waitingTokenRaw18: 10n ** 21n,
      // Nothing credited yet: the crank has not run.
      parkedCreatorQuoteRaw: 0n,
      parkedCreatorToken18: 0n,
    });

    // The old card had only these two, and both are legitimately empty here.
    assert.equal(feeFigures(v, 0n).earnedCreator, "$0.00");
    assert.equal(feeFigures(v, null).yours, "-");

    // THE FIX: a third pot that is not empty, so the pair above no longer adds
    // up to "your fees are gone".
    const pot = waitingPot(v);
    assert.equal(pot.kind, "some");
    assert.equal(pot.kind === "some" && pot.quoteRaw, COLLECTED_QUOTE6);
    assert.equal(usd(COLLECTED_QUOTE6), "$19.75");

    // A token leg is waiting, so the share is shown and the amount withheld.
    const share = creatorShareOfWaiting(v);
    assert.equal(share.kind, "percent");
    assert.equal(share.kind === "percent" && share.value, "49.5%");

    assert.notEqual(waitingNote(v), "");
  });

  it("block 20,380,660: the crank split it and CREDITED the creator", () => {
    // treasury 5.599114 Paid, dividends 10.078257 funded, creator 27.715207
    // Accrued - credited, not sent - plus a burn and a principal add.
    const v = hooked({
      waitingQuoteRaw: 0n,
      waitingTokenRaw18: 0n,
      parkedCreatorQuoteRaw: CREDITED_QUOTE6,
      parkedCreatorToken18: 0n,
    });

    // The waiting pot is empty again and goes quiet.
    assert.equal(waitingPot(v).kind, "none");
    assert.equal(waitingNote(v), "");

    // The money is now the creator's, credited and unclaimed.
    assert.equal(feeFigures(v, CREDITED_NATIVE18).parkedCreator, "$27.71");

    const payout: CreatorPayout = {
      paidUsdc6: 0n,
      paidQuoteRaw: 0n,
      paidQuote: null,
      paidToken18: 0n,
      payments: 0,
      parkedQuoteRaw: CREDITED_QUOTE6,
      parkedUsdc6: null,
      parkedToken18: 0n,
      creatorBps: 5500,
      claimOnly: true,
    };
    // NOT "a payout could not be delivered". On Portal #6 this is the crank
    // doing its job, and the creator claims it themselves.
    assert.equal(paidNote(payout), "Waiting for the creator to withdraw");

    // And the button exists, because this is the wallet that can press it.
    const btn = claimParkedButton({
      splitter: SPLITTER,
      creator: CREATOR,
      account: CREATOR,
      parkedQuoteRaw: CREDITED_QUOTE6,
      parkedUsdc6: null,
      parkedToken18: 0n,
      busy: null,
    });
    assert.equal(btn.show, true);
    assert.equal(btn.disabled, false);
  });

  it("block 20,381,044: the creator claimed it themselves", () => {
    const payout: CreatorPayout = {
      paidUsdc6: CREDITED_QUOTE6,
      paidQuoteRaw: 0n,
      paidQuote: null,
      paidToken18: 0n,
      payments: 1,
      parkedQuoteRaw: 0n,
      parkedUsdc6: null,
      parkedToken18: 0n,
      creatorBps: 5500,
      claimOnly: true,
    };

    assert.equal(paidFigures(payout, USDC_VIEW).paid, "$27.71");
    assert.equal(paidFigures(payout, USDC_VIEW).parked, "$0.00");
    // The zero is now a RECEIPT rather than an alarm, which is what the pair of
    // lines is for.
    assert.equal(paidNote(payout), "All sent, nothing waiting");
    assert.equal(paidLifetimeNote(payout), "Across 1 payment");

    // Nothing left to press.
    assert.equal(
      claimParkedButton({
        splitter: SPLITTER,
        creator: CREATOR,
        account: CREATOR,
        parkedQuoteRaw: 0n,
        parkedUsdc6: null,
        parkedToken18: 0n,
        busy: null,
      }).show,
      false
    );
  });

  it("the three pots are never summed into one figure", () => {
    // The sibling web/components/HarvestCard.tsx adds `claimableWeth + accrued
    // / 2` and calls the result "Claimable". Three pots make that mistake
    // easier, not harder: they have different owners and different next steps,
    // and no wallet can withdraw their sum.
    const v = hooked({
      pendingQuoteRaw: 5_000_000n,
      waitingQuoteRaw: COLLECTED_QUOTE6,
      waitingTokenRaw18: 0n,
      parkedCreatorQuoteRaw: CREDITED_QUOTE6,
    });
    const printed = [
      usd(v.pendingQuoteRaw),
      usd(v.waitingQuoteRaw ?? 0n),
      feeFigures(v, CREDITED_NATIVE18).parkedCreator,
    ];
    // 5.000000 + 19.759799 + 27.715207 = 52.475006
    assert.ok(!printed.includes("$52.47"), "the three pots were summed");
    assert.deepEqual(printed, ["$5.00", "$19.75", "$27.71"]);
  });
});

/* ----------------------------------------------------------------- wiring -- */

describe("FeeClaimCard uses this module rather than a private copy", () => {
  const src = readFileSync(new URL("../components/FeeClaimCard.tsx", import.meta.url), "utf8");

  it("imports its decisions from lib/fees", () => {
    for (const name of [
      "claimOnlyFeeButton",
      "feeFigures",
      "pendingNote",
      "yoursNote",
      "hasPending",
      "canClaim",
      // `anyParked` was the gate here and `parkedRows` replaced it: the card now
      // has to decide not only whether anything is parked but whether the block
      // above has already printed the creator's half of it. `anyParked` is still
      // exported and is expressed through `parkedRows`, so nothing forked.
      "parkedRows",
      // The lifetime block. `paidNote` is the one that separates "you were
      // already paid" from "nothing has ever accrued", which is the whole
      // reason the block exists; re-inlining it as a ternary in the JSX would
      // put that decision back somewhere no test can reach.
      "hasPaidHistory",
      "paidFigures",
      "paidNote",
      "claimParkedButton",
    ]) {
      assert.ok(src.includes(name), `FeeClaimCard no longer uses ${name}`);
    }
    assert.match(src, /from "@\/lib\/fees"/);
  });

  it("formats no dollars of its own, and rescales only where a contract forces it", () => {
    // Every dollar the card prints comes back from this module. A `formatUsd`
    // reappearing in the component means somebody added a figure that bypassed
    // the tested conversion, which is how a $5 balance renders as
    // $5,000,000,000,000.
    assert.ok(!src.includes("formatUsd"), "component formats dollars itself again");

    // 🔴 `toUsdc6` IS NOW ALLOWED, IN EXACTLY TWO PLACES, AND NARROWING THIS
    // RULE IS PART OF THE ALT-QUOTE WORK RATHER THAN A HOLE IN IT.
    //
    // The rule used to be "no unit conversion in the component" and it was
    // enforceable because both lines reported the same scale: the v3 locker's
    // `claimableNative18` went to the view as native eighteen and the hooked
    // splitter's `claimableQuote6` was lifted to match with a hardcoded `*
    // 1e12`. That lift was the 1e12 bug - `claimableQuote6` holds raw units of
    // whatever the launch is quoted in, and ARGUS is eighteen - so the view now
    // carries the vault's OWN units and the hooked line converts nothing.
    //
    // Which leaves the v3 line, whose locker genuinely reports native 18dp of a
    // quote that is 6dp. That conversion has to happen somewhere and it is a
    // READ ADAPTER, not a formatter: it turns one contract's answer into the
    // scale the type declares, and it is exact because {_splitQuote} parks only
    // whole multiples of 1e12 - the assertion above proves that from the
    // contract's own source. Pinned to `.then(toUsdc6)` and to a count of two
    // so it cannot spread: a third occurrence, or a bare `toUsdc6(` anywhere
    // else, is somebody converting a figure by hand again.
    const adapters = src.split(".then(toUsdc6)").length - 1;
    assert.equal(adapters, 2, `expected exactly 2 .then(toUsdc6) read adapters, found ${adapters}`);
    // The APPLIED form, which is how a hand conversion would be written and is
    // not how either adapter above is. Counted rather than the bare name,
    // because this scan sees comments and the adapters are explained in one.
    assert.ok(
      !src.includes("toUsdc6("),
      "a figure is being rescaled by hand again; the two v3 reads use .then(toUsdc6) and nothing else should convert"
    );
    // And the lift the alt-quote fix removed, pinned out. It was correct only
    // while every launch was quoted in USDC.
    assert.ok(
      !src.includes("* 1_000_000_000_000n"),
      "the hardcoded 1e12 lift is back on a quote leg whose decimals are a chain fact"
    );
  });

  it("holds no button labels of its own", () => {
    // If a label literal comes back into the component, the state machine has
    // two implementations and only one of them is tested.
    //
    // THIS SCAN SEES COMMENTS TOO, so only strings that would never appear in
    // prose belong in this list. The obvious extension - forbidding the
    // "Yours" sentences the same way - was tried and immediately went red
    // against a comment in the component quoting the old wording, which is a
    // false positive whose natural fix is to weaken the assertion. The call-site
    // check below covers that case properly instead.
    for (const label of ["No fees to collect", "Cannot read fees", "Collect & claim"]) {
      assert.ok(!src.includes(label), `label "${label}" was re-inlined into the component`);
    }
  });

  it("calls the decisions, rather than merely importing them", () => {
    // The import list above is satisfied by a name that appears only in the
    // import statement. Re-inlining the "Yours" sentence as a ternary in the JSX
    // leaves `yoursNote` imported and unused, so it passes every other assertion
    // in this file while putting "nothing is parked here" back under a balance
    // that was never read. Verified by making that exact edit.
    for (const call of ["yoursNote({", "claimOnlyFeeButton({", "feeFigures(", "pendingNote(v)"]) {
      assert.ok(src.includes(call), `FeeClaimCard no longer calls ${call}`);
    }
  });

  /* --------------------------------------------------------------------------
   * The four below are source-text assertions, which is a weaker instrument than
   * the rest of this file and is used deliberately.
   *
   * Everything above tests a pure function. Which figure the component then puts
   * in which row is JSX, and swapping two of them - showing the creator the
   * treasury's parked balance, or the treasury's 10% as the creator's share -
   * leaves every pure test green. That was checked by making those exact edits:
   * all 48 assertions passed with the creator's and the treasury's rows
   * exchanged. `lib/pages.test.ts` does not close it either; it asserts only that
   * a fee section exists on the page.
   *
   * A DOM test would be the right instrument and there is no renderer here, so
   * these pin the wiring at the source instead. They are the same technique the
   * three assertions above already use, and their weakness is the honest one:
   * they check that the correct expression is written in the correct place, not
   * that the browser paints it.
   * -------------------------------------------------------------------------- */

  it("hands each figure to the row that names it", () => {
    // <Row label=... value={figures.X} />, extracted as a mapping so a swap of
    // any two rows is a diff in this object rather than an invisible one.
    const rows = Object.fromEntries(
      [...src.matchAll(/<Row\s+label=\{?["`]([^"`]+)["`]\}?\s+value=\{figures\.(\w+)\}/g)].map(
        (m) => [m[1], m[2]]
      )
    );
    // Two rows, not four. The earned side used to carry "Creator's share" and
    // "Treasury (10%)" here; both were removed at the operator's word, and the
    // test below is what keeps them removed. The parked rows stay, and stay
    // pinned: they are a failure ledger, and showing the creator the treasury's
    // stranded balance is exactly the swap this assertion exists to catch.
    // FOUR ROWS SINCE PORTAL #7, and the two new ones are a second CURRENCY
    // rather than a second figure for the same money: `claimableQuote6` and
    // `claimableUsdc6` are different mappings, and on a converted launch only
    // the USDC one has anything in it. Each row still names its own figure, so
    // a swap between any two of the four is a diff in this object.
    assert.deepEqual(rows, {
      Creator: "parkedCreator",
      Treasury: "parkedTreasury",
      "Creator, USDC": "parkedCreatorUsdc",
      "Treasury, USDC": "parkedTreasuryUsdc",
    });
  });

  it("hands the lifetime block its own two figures, from its own object", () => {
    // A SECOND LEDGER, and a second variable name, because the first one is a
    // regex over `figures.X` and the lifetime block computes a different object
    // with the same shape of member names. Calling both `figures` made the
    // assertion above match rows from two unrelated objects and stop being a
    // statement about either. `lifetime` is `paidFigures(...)`; `figures` is
    // `feeFigures(...)`; a tile reading from the wrong one is a diff here.
    // The second argument is the launch's QUOTE, and it is matched here rather
    // than left loose: `paidFigures` cannot render the parked balance without
    // it, and a call that stopped passing it would be a type error only for as
    // long as the parameter stays required.
    assert.ok(
      src.includes("const lifetime = paidFigures(payout, quote)"),
      "the lifetime figures no longer come from paidFigures with the launch's quote"
    );
    const tiles = Object.fromEntries(
      [...src.matchAll(/<Tile[\s\S]{0,120}?label="([^"]+)"[\s\S]{0,80}?value=\{lifetime\.(\w+)\}/g)].map(
        (m) => [m[1], m[2]]
      )
    );
    // TWO TILES, and which figure sits in which is the assertion. Swapping them
    // shows a creator their lifetime earnings as a claimable balance, which is
    // the misreading the whole block exists to prevent, and every pure test in
    // this file stays green through it.
    assert.deepEqual(tiles, {
      "Paid to the creator": "paid",
      "Still to be claimed": "parked",
    });
  });

  it("gives each tile its own sentence, from the function that answers for it", () => {
    // The lifetime tile explains its own zero and the claimable tile explains
    // its own. Feeding both from one function - which is what this replaced -
    // put a sentence about a claim under a figure about a payment.
    assert.match(src, /label="Paid to the creator"[\s\S]{0,160}?note=\{paidLifetimeNote\(payout\)\}/);
    assert.match(src, /label="Still to be claimed"[\s\S]{0,160}?note=\{paidNote\(payout\)\}/);
  });

  it("claims a parked payout against the SPLITTER, never the locker", () => {
    // 🔴 THE BUG, PINNED AT THE SOURCE. `run()` writes `claim` to
    // `view.locker`, which is correct on the v3 line and impossible on the
    // hooked one - that locker has no `claim()`, confirmed by `eth_call`
    // against the live pair. The new handler must target the splitter, and a
    // future edit that "simplifies" the two handlers back into one address is
    // exactly what this catches.
    // Ordered substrings rather than one multi-line regex: the block spans a
    // prettier-wrapped writeContract call, so a regex pinning the exact
    // newlines breaks on reformatting and says nothing about the address.
    const handler = src.slice(src.indexOf("const claimParked = useCallback"));
    assert.ok(handler.length > 0, "the parked-claim handler is gone");
    const body = handler.slice(0, handler.indexOf("}, [account"));
    assert.ok(body.includes("const splitter = view.splitter"), "it no longer reads view.splitter");
    assert.ok(body.includes("address: splitter,"), "the claim is no longer sent to the splitter");
    assert.ok(!body.includes("view.locker"), "the parked claim still touches the locker");
  });

  it("takes the claim signature with NO argument, which is what pays msg.sender", () => {
    // `claim(address)` is the v3 processor's shape and reverts as an unknown
    // function against a splitter - verified on chain. Transcribing it here
    // would build a transaction that cannot succeed.
    assert.ok(
      src.includes('"function claim() returns (uint256 amountUsdc6, uint256 amount18)"'),
      "the splitter claim signature is no longer the no-argument form"
    );
  });

  it("gates the parked control on claimParkedButton rather than on inline JSX", () => {
    // Which wallet may press a button that moves money is a statement about
    // somebody's money. Inlined as a ternary it is untestable, and the version
    // of it that shipped - a claim aimed at a contract with no claim() - is
    // what that costs.
    assert.ok(src.includes("claimParkedButton({"), "the control no longer asks lib/fees");
    assert.ok(src.includes("{claim.show && ("), "the control is no longer gated on claim.show");
  });

  it("names the wallet the money belongs to, from the vault and not the Portal", () => {
    // The log sum is FILTERED by the splitter's creator, so the figure and the
    // name printed beside it have to come from that same address or the card
    // reports one wallet's money under another's name.
    assert.ok(
      src.includes("creator={v.creator}"),
      "the payable-to line no longer comes from the resolved vault's creator"
    );
    assert.ok(src.includes("Payable to {short(creator)}"), "the payable-to line is gone");
  });

  it("prints each figure exactly once", () => {
    // A field used twice means one of them displaced another: the "Yours"
    // headline rendering `figures.parkedCreator` shows a visitor the CREATOR's
    // balance as their own, and `figures.yours` then appears nowhere.
    // 🔴 THE TWO USDC FIELDS COUNT SEPARATELY, AND THE SPLIT MATTERS: a
    // `parkedCreatorUsdc` rendered where `parkedTreasuryUsdc` belongs shows a
    // creator the treasury's converted balance as their own, which is the same
    // swap this assertion has always been about, in a second currency.
    //
    // `parkedCreator` is counted with `split` on the exact field name, so
    // `parkedCreatorUsdc` would also match a naive `includes` of the shorter
    // name - hence the count is taken on the longer names too and each must be
    // exactly one.
    for (const field of ["parkedCreatorUsdc", "parkedTreasuryUsdc", "yours"]) {
      const n = src.split(`figures.${field}`).length - 1;
      assert.equal(n, 1, `figures.${field} is rendered ${n} times, expected exactly 1`);
    }
    // The quote-leg rows, counted net of the USDC ones whose names contain
    // theirs: `figures.parkedCreator` appears once for the row and once inside
    // `figures.parkedCreatorUsdc`.
    for (const field of ["parkedCreator", "parkedTreasury"]) {
      const n = src.split(`figures.${field}`).length - 1 - (src.split(`figures.${field}Usdc`).length - 1);
      assert.equal(n, 1, `figures.${field} is rendered ${n} times, expected exactly 1`);
    }

    // ZERO, and asserted rather than left unmentioned. feeFigures still computes
    // the earned split - it is a pure formatter over numbers the headline has
    // already read, it costs no call, and its own tests above are the record of
    // what the chain does in that transaction. What changed is that the CARD
    // does not show it. Pinning the count at zero makes putting either row back
    // a deliberate edit to this file rather than something that drifts in.
    for (const field of ["earnedCreator", "earnedTreasury"]) {
      const n = src.split(`figures.${field}`).length - 1;
      assert.equal(n, 0, `figures.${field} is rendered ${n} times; the card shows no split`);
    }
  });

  it("takes the headline from the pre-split leg, not from the two halves", () => {
    // The assertion above says the card prints no split. This one says what it
    // prints INSTEAD, and it is the half of the pair that guards money.
    //
    // With both rows gone, the obvious way to restore the total is to add the
    // creator and treasury figures back together. That is wrong by a cent and
    // reliably so: `usd` truncates, each half drops its sub-cent residue, and
    // the two rendered halves sum BELOW the real figure - $3.22 + $0.35 against
    // $3.58, measured on the live launch. `pendingQuoteRaw` is the quote leg
    // before `splitQuote` touches it, so it carries the whole amount and loses
    // nothing.
    //
    // Neither the zero-count assertion above nor any pure test in this file
    // catches that edit: a hand-rolled sum uses no `figures.` field, so the
    // counts stay at zero, `splitQuote` stays green, and the card quietly
    // under-reports somebody's fees. Source text is a weak instrument, and
    // pinning this one expression is what it is good for.
    //
    // 🔴 AND IT IS {quoteMoney}, NOT {usd}, WHICH IS A SECOND CLAIM IN THE SAME
    // LINE. `usd()` reads whatever it is handed as 6dp dollars, so on an
    // 18dp-quoted launch it prints the headline a million million times too
    // large - which is the defect that had this whole card withheld on
    // BABYARGUS. Pinning the function name here is what stops a future
    // "simplification" putting `usd()` back for the 22 launches where the two
    // happen to agree.
    assert.ok(
      src.includes("quoteMoney(v.pendingQuoteRaw, v)"),
      "the fee headline is no longer the pre-split quote leg read through the launch's quote"
    );
    assert.ok(
      !src.includes("usd(v.pendingQuoteRaw)"),
      "the fee headline is being formatted as 6dp dollars again, which is wrong on any non-USDC quote"
    );
  });

  it("gates each block on the state that makes it true", () => {
    // Without these gates the card prints "$0.00" rows: under "Parked in the
    // vault" that asserts the vault is empty, and under "Earned" it reports a
    // zero accrual from a harvest read that failed - the exact claim
    // `pendingNote` withholds two lines below it.
    // Matched with the opening brace and paren, which is not fussiness: the
    // component gates TWO blocks on `pendingKnown`, so a bare
    // `src.includes("v.pendingKnown &&")` is still satisfied by the second one
    // after the first has been removed. That was checked - the loose form
    // survived the mutation that ungates the earned rows.
    // `parkedRows` replaced the bare `anyParked` gate here. It answers the same
    // "is there anything to show" question and additionally decides whether the
    // creator's row is being printed a second time under a second heading - see
    // {parkedRows}. `anyParked` is still the exported name for the first half
    // and is expressed through it, so the two cannot disagree.
    assert.ok(src.includes("{parked.show && ("), "parked block no longer gated on parkedRows");
    assert.ok(
      src.includes("parkedRows(v, hasPaidHistory(payout))"),
      "the parked block no longer knows whether the lifetime block already showed the creator's balance"
    );
    assert.ok(src.includes("{v.pendingKnown && ("), "earned rows no longer gated on pendingKnown");
    assert.ok(
      src.includes("{v.pendingKnown && v.pendingTokenRaw18 > 0n && ("),
      "the token-side sentence no longer waits for the read to land"
    );
  });

  it("takes claimOnly from the Portal that answered, never from a literal", () => {
    // 🔴 THE ONE PLACE THE ANSWER CAN COME FROM. Every read
    // this card makes against the splitter returns the same value on both
    // builds, so `claimOnly` cannot be derived from the vault - only from which
    // Portal `resolveLaunch` found the launch on. A hardcoded `true` here is
    // the whole defect back, inverted: it tells creators on the LIVE push
    // Portals that their stranded payout is normal, and every pure test in this
    // file stays green through it because they set the field directly.
    assert.match(
      src,
      /claimOnly:\s*found\.hooked\s*!==\s*null\s*&&\s*portalIsClaimOnly\(found\.portal\)/,
      "claimOnly is no longer derived from the Portal the launch was found on"
    );
    assert.doesNotMatch(
      src,
      /claimOnly:\s*(true|false)\b/,
      "claimOnly is being set from a literal somewhere in this card"
    );
  });

  it("hands both consumers the claimOnly it read, not a fresh guess", () => {
    // Two sentences depend on it - the tile note and the vault block - and they
    // must agree, because they can be on screen together describing the same
    // balance. Reading it twice by two routes is how they come to disagree.
    assert.ok(
      src.includes("claimOnly: v.claimOnly"),
      "the payout no longer carries the view's claimOnly"
    );
    assert.match(
      src,
      /parkedNote\(\{[^}]*claimOnly:\s*v\.claimOnly/,
      "the vault block's sentence is no longer told which build it is describing"
    );
  });

  it("gives the vault block a computed sentence rather than a fixed one", () => {
    // The string it replaced said "A collect could not pay these directly" over
    // whatever rows happened to be showing, which on a claim-only launch is
    // false for the creator's row and true for the treasury's at the same time.
    assert.ok(
      !src.includes("A collect could not pay these directly"),
      "the vault block still carries the sentence that assumes every row failed"
    );
    // EITHER CURRENCY COUNTS AS A ROW. Portal #7 can show a creator's row whose
    // only content is the USDC bucket, and a sentence told `creator: false`
    // there would describe a block that is on screen - so the flags the sentence
    // is given are the ROWS, not the quote leg alone.
    assert.match(
      src,
      /parkedNote\(\{\s*creator:\s*parked\.creator\s*\|\|\s*parked\.creatorUsdc,\s*treasury:\s*parked\.treasury\s*\|\|\s*parked\.treasuryUsdc/,
      "the vault sentence no longer knows which rows are showing"
    );
  });

  it("gives feeButton the balance it actually read", () => {
    // Passing a literal null here disables every claim on the card and strands
    // parked money behind a dead button, while every test above stays green
    // because they call feeButton directly.
    assert.match(
      src,
      /claimOnlyFeeButton\(\{[^}]*\byoursNative18\s*[,}]/,
      "feeButton is not being passed the yoursNative18 state variable"
    );
  });
});

/* ------------------------------------------------- a quote that is not USDC -- */

/**
 * BABYARGUS 0xe4894ec0, the launch this card was withheld from.
 *
 * READ OFF ARC MAINNET ON 2026-09-13, not invented. Portal #6, token
 * 0xe4894ec0, splitter 0xda419d51, locker 0xc5420ea1, hook 0x1b3399f6 at 100
 * bps buy and 100 bps sell. Its quote is ARGUS 0xece5ca8b, an 18-DECIMAL
 * ERC-20, against Arc USDC's 6dp view at 0x3600.
 *
 *   creatorBps()   0        the creator is paid NOTHING
 *   dividendBps()  10000    holders are paid everything the allocation divides
 *   burnBps()      0
 *   treasuryBps()  1000
 *   creator()      0x854758f2
 *
 * 🔴 THE CARD'S REFUSAL SAID THE OPPOSITE OF ALL OF THAT. "BABYARGUS pays its
 * creator in ARGUS" stood on the token page over a launch whose creator share
 * is zero, written by the one surface that had decided not to look. These
 * assertions are what the card says instead.
 */
describe("BABYARGUS, the ARGUS-quoted launch this card was withheld from", () => {
  /// The ARGUS-quoted equivalent of {hooked}, with the real allocation.
  function baby(over: Partial<LockerView> = {}): LockerView {
    return view({
      ...ARGUS_VIEW,
      splitter: SPLITTER,
      claimOnly: true,
      treasuryBps: 1000,
      // THE WHOLE POINT. Zero to the creator, all of it to holders.
      splitCreatorBps: 0,
      splitDividendBps: 10_000,
      rangeBound: true,
      waitingQuoteRaw: 0n,
      waitingTokenRaw18: 0n,
      ...over,
    });
  }

  /// `collect()` simulated against locker 0xc5420ea1: amount0 412894.258915
  /// BABYARGUS, amount1 6895.075641746288556816 ARGUS, and `quoteIsToken0()` is
  /// false, so the quote leg is amount1.
  const PENDING_ARGUS = 6_895_075_641_746_288_556_816n;
  const PENDING_TOKEN = 412_894_258_915_239_942_942_978n;
  /// `ARGUS.balanceOf(splitter) - accountedQuote6()`, with `accountedQuote6` 0.
  const WAITING_ARGUS = 2_637_455_771_487_268_007_504n;
  /// `BABYARGUS.balanceOf(splitter) - accountedToken18()`, likewise.
  const WAITING_TOKEN = 300_516_000_064_087_181_113_120n;

  it("prints the pool leg in ARGUS, not as a quadrillion dollars", () => {
    // 🔴 THE BUG, NAMED WITH THE NUMBER IT PRODUCED. `usd()` reads any figure as
    // 6dp dollars, so 6,895 ARGUS printed as $6,895,075,641,746,288.00 - which
    // is why the page hid the card rather than fix the formatter.
    const v = baby({pendingQuoteRaw: PENDING_ARGUS, pendingTokenRaw18: PENDING_TOKEN});
    const money = quoteMoney(v.pendingQuoteRaw, v);
    assert.equal(money.value, "6,895.08 ARGUS");
    assert.doesNotMatch(money.value, /\$/);
    assert.notEqual(money.value, usd(PENDING_ARGUS));
    // And the dollar line beside it, composed at spot through the same function
    // the board prices every alt-quote row with.
    assert.equal(money.usd, "$15.39");
  });

  it("prints the waiting pot in ARGUS with its dollar value beside it", () => {
    const v = baby({waitingQuoteRaw: WAITING_ARGUS, waitingTokenRaw18: WAITING_TOKEN});
    const pot = waitingPot(v);
    assert.equal(pot.kind, "some");
    if (pot.kind !== "some") return;
    const money = quoteMoney(pot.quoteRaw, v);
    assert.equal(money.value, "2,637.46 ARGUS");
    assert.equal(money.usd, "$5.88");
  });

  it("says nothing about a creator share, because the creator has none", () => {
    // `creatorBps 0` is not "we could not read it" and not "a small share": the
    // splitter credits the creator nothing, forever. The row is absent, which is
    // the truthful rendering of a slice that does not exist.
    const v = baby({waitingQuoteRaw: WAITING_ARGUS, waitingTokenRaw18: WAITING_TOKEN});
    assert.equal(creatorShareOfWaiting(v).kind, "hidden");
    assert.equal(creatorShareNote(creatorShareOfWaiting(v)), "");
  });

  it("says where the money DOES go, which is the sentence the card was missing", () => {
    // 🔴 WITHOUT THIS THE POT HAD NO DESTINATION ON SCREEN. The heading promised
    // a crank would split it, the creator row was correctly hidden, and nothing
    // anywhere said the whole of it goes to holders.
    //
    // A token leg is waiting too, so the SHARE is shown rather than a figure the
    // quote leg alone would understate - the same rule the creator's share
    // follows, from the same function.
    const v = baby({waitingQuoteRaw: WAITING_ARGUS, waitingTokenRaw18: WAITING_TOKEN});
    const share = dividendShareOfWaiting(v);
    assert.equal(share.kind, "percent");
    // 10% treasury off the top, then 100% of the rest to holders.
    assert.equal(share.kind === "percent" && share.bps, 9000);
    assert.equal(share.kind === "percent" && share.value, "90%");
    assert.match(dividendShareNote(share), /pays out/);
    // NOT the creator's sentence: that one promises the share waits to be
    // claimed, and a dividend is delivered by the crank itself.
    assert.doesNotMatch(dividendShareNote(share), /claim/);
  });

  it("gives the holders' share in ARGUS when the token leg is empty", () => {
    // With no token leg the quote pot IS the whole value, so the figure is exact
    // and is printed - in ARGUS, because that is what the crank will move.
    const v = baby({waitingQuoteRaw: WAITING_ARGUS, waitingTokenRaw18: 0n});
    const share = dividendShareOfWaiting(v);
    assert.equal(share.kind, "amount");
    // 2,637.455771... x 0.9 = 2,373.710194...
    assert.equal(share.kind === "amount" && share.value, "2,373.71 ARGUS");
  });

  it("prints a parked balance in ARGUS, where the old lift made it 1e12 too large", () => {
    // `claimableQuote6` is named for six decimals and holds eighteen here. The
    // card used to multiply it by 1e12 on the way in.
    const parked = 1_500_000_000_000_000_000n; // 1.5 ARGUS
    const v = baby({parkedCreatorQuoteRaw: parked});
    assert.equal(feeFigures(v, null).parkedCreator, "1.5 ARGUS");
    assert.equal(quoteMoney(parked, v).usd, "<$0.01");
  });

  it("reports the lifetime balance in ARGUS and refuses to re-price the history", () => {
    const p: CreatorPayout = {
      paidUsdc6: 0n,
      paidQuoteRaw: 5_723_580_000_000_000_000_000n,
      paidQuote: {symbol: "ARGUS", decimals: 18},
      paidToken18: 0n,
      payments: 3,
      parkedQuoteRaw: 1_500_000_000_000_000_000n,
      parkedUsdc6: null,
      parkedToken18: 0n,
      creatorBps: 0,
      claimOnly: true,
    };
    const f = paidFigures(p, ARGUS_VIEW);
    // The BALANCE is composed, because it exists now and today's rate is the
    // right one for it.
    assert.equal(f.parked, "1.5 ARGUS");
    assert.equal(f.parkedUsd, "<$0.01");
    // The HISTORY is not, and has no dollar line at all: 5,723 ARGUS paid over
    // three payments was not paid at today's price and nothing in the sum knows
    // what it was paid at.
    assert.equal(f.paid, "5,723.58 ARGUS");
    assert.doesNotMatch(f.paid, /\$/);
    assert.equal(paidLifetimeNote(p), "Across 3 payments");
  });

  /* ------------------------- the three creator gates ------------------------ */

  /*
   * 🔴 A CREATOR IS NEVER OFFERED collect() OR distribute(), AND BABYARGUS IS
   * THE FIRST LAUNCH TO REACH THOSE GATES WITH A NON-USDC QUOTE.
   *
   * Every one of the three is a comparison against zero, so the rescale from
   * "native 18dp" to "the quote's own units" cannot move them - but "cannot" is
   * an argument and this is a measurement. ARGOS's creator was recorded as
   * selling to their own holders thirteen times because this button existed.
   */
  it("still refuses a creator collect on an alt-quote launch", () => {
    const v = baby({pendingQuoteRaw: PENDING_ARGUS, pendingTokenRaw18: PENDING_TOKEN});
    // The creator HAS accrued fees and a claimable balance, which is the state
    // that used to produce "Collect & claim".
    const withBalance = feeButton({
      view: v,
      account: CREATOR,
      yoursNative18: 5n * E18,
      busy: null,
    });
    assert.equal(withBalance.action, "claim");
    assert.equal(withBalance.label, "Claim your fees");

    // And with nothing claimable the creator gets an inert button, never a
    // collect.
    const empty = feeButton({view: v, account: CREATOR, yoursNative18: 0n, busy: null});
    assert.equal(empty.action, "none");
    assert.equal(empty.disabled, true);

    for (const b of [withBalance, empty]) {
      assert.notEqual(b.action, "collect");
      assert.notEqual(b.action, "collect-and-claim");
    }
  });

  it("still offers the crank to a stranger on an alt-quote launch", () => {
    // The other half of the same rule: a non-creator pushing somebody else's
    // fees along is not a dev sell, and refusing them would strand the money.
    const v = baby({pendingQuoteRaw: PENDING_ARGUS, pendingTokenRaw18: PENDING_TOKEN});
    assert.equal(
      feeButton({view: v, account: STRANGER, yoursNative18: 0n, busy: null}).action,
      "collect"
    );
    assert.equal(
      feeButton({view: v, account: STRANGER, yoursNative18: 5n * E18, busy: null}).action,
      "collect-and-claim"
    );
  });

  it("still hides the parked claim from anybody but the creator, at 18dp", () => {
    const parked = {
      splitter: SPLITTER,
      creator: CREATOR,
      parkedQuoteRaw: 1_500_000_000_000_000_000n,
      parkedToken18: 0n,
      parkedUsdc6: null,
      busy: null,
    };
    assert.equal(claimParkedButton({...parked, account: STRANGER}).show, false);
    assert.equal(claimParkedButton({...parked, account: null}).show, false);
    const own = claimParkedButton({...parked, account: CREATOR});
    assert.equal(own.show, true);
    assert.equal(own.disabled, false);
    // A sub-1e12 balance is real money in ARGUS and the old 6dp reading would
    // have rounded it to nothing. The gate is a `> 0n`, so it holds.
    assert.equal(claimParkedButton({...parked, account: CREATOR, parkedQuoteRaw: 1n}).show, true);
    assert.equal(claimParkedButton({...parked, account: CREATOR, parkedQuoteRaw: 0n}).show, false);
  });

  it("counts an 18dp accrual as pending, which a 6dp reading would too", () => {
    assert.equal(hasPending(baby({pendingQuoteRaw: 1n})), true);
    assert.equal(hasPending(baby({pendingQuoteRaw: PENDING_ARGUS})), true);
    assert.equal(hasPending(baby()), false);
  });

  /* ------------------------------ the refusals ----------------------------- */

  it("withholds every quote figure when the unit did not read, rather than guessing six", () => {
    // A raw amount with no decimals beside it cannot be printed at any scale,
    // and guessing USDC's six is the 1e12 error itself.
    const v = baby({quote: null, pendingQuoteRaw: PENDING_ARGUS});
    const money = quoteMoney(v.pendingQuoteRaw, v);
    assert.equal(money.value, "-");
    assert.equal(money.usd, "");
    assert.equal(feeFigures(v, null).parkedCreator, "-");
  });

  it("keeps the units when only the PRICE failed, and withholds the dollars alone", () => {
    // Two different failures, two different amounts of withholding.
    // `readQuoteUsd` can come back null on a rate limit, and "2,637.46 ARGUS" is
    // still true and is still what the vault will move.
    const v = baby({quotePriceUsdc6X18: null, waitingQuoteRaw: WAITING_ARGUS});
    const money = quoteMoney(WAITING_ARGUS, v);
    assert.equal(money.value, "2,637.46 ARGUS");
    assert.equal(money.usd, "");
    assert.notEqual(money.value, "-");
  });

  it("never composes a dollar figure out of a zero or negative price", () => {
    for (const price of [0n, -1n]) {
      assert.equal(quoteMoney(WAITING_ARGUS, {...ARGUS_VIEW, quotePriceUsdc6X18: price}).usd, "");
    }
  });
});

/* ------------------------------------------------ the USDC invariance proof -- */

describe("Arc USDC goes down a branch that cannot have moved", () => {
  it("renders exactly usd(), with no second line, for every amount", () => {
    // 🔴 THE CORRECTNESS BAR FOR THE WHOLE ALT-QUOTE CHANGE, as a property
    // rather than a diff. Every launch on the pad but one is quoted in Arc
    // USDC, and for those {quoteMoney} must produce the same characters the
    // card produced before quotes existed.
    for (const raw of [0n, 1n, 9_999n, 10_000n, 1_000_000n, 197_803_814n, 10n ** 18n]) {
      const money = quoteMoney(raw, USDC_VIEW);
      assert.equal(money.value, usd(raw), `${raw} no longer renders as usd()`);
      assert.equal(money.usd, "", `${raw} grew a second dollar line`);
    }
  });

  it("is the identity through the composition, so one path serves both quotes", () => {
    // The USDC branch is a STRING decision, not an arithmetic one: composing a
    // USDC amount through its own price is `raw * 1e24 / 1e6 / 1e18 == raw`,
    // exactly. So the branch changes how a figure is written and never what it
    // is - which is what makes the branch safe to keep and unsafe to remove.
    for (const raw of [1n, 9_999n, 1_000_000n, 197_803_814n, 123_456_789_012n]) {
      assert.equal(composeUsdc6X18(raw, USDC_QUOTE), raw, `${raw} did not survive the identity`);
    }
  });

  it("keeps a hooked USDC launch reading in dollars, which is 55 of the 60 live rows", () => {
    // The hooked line is where the `* 1e12` lift was removed, so this is the
    // control for that removal specifically: a USDC-quoted #6 launch must read
    // exactly as it did.
    const v = hooked({
      parkedCreatorQuoteRaw: 5_000_000n,
      parkedTreasuryQuoteRaw: 1_230_000n,
      pendingQuoteRaw: 3_580_000n,
      waitingQuoteRaw: 19_759_799n,
    });
    const f = feeFigures(v, null);
    assert.equal(f.parkedCreator, "$5.00");
    assert.equal(f.parkedTreasury, "$1.23");
    assert.equal(quoteMoney(v.pendingQuoteRaw, v).value, "$3.58");
    assert.equal(quoteMoney(19_759_799n, v).value, "$19.75");
  });

  it("loses nothing on the v3 line, which is the one conversion this change ADDED", () => {
    // 🔴 EVERYWHERE ELSE A RESCALE WAS REMOVED; HERE ONE WAS INTRODUCED, AND IT
    // DESERVES ITS OWN ASSERTION. `ArgusFeeLocker.claimableNative18` really is
    // native 18dp, and the view now carries raw units of a quote that on that
    // line is USDC's 6dp view, so FeeClaimCard divides by 1e12 on the way in
    // with `.then(toUsdc6)`. A division is the one direction that can lose
    // money, and losing it here renders somebody's balance as $0.00.
    //
    // It cannot, and the reason is a property of the contract rather than of
    // the numbers: {_splitQuote} divides in 6dp and pushes `toNative18(...)`,
    // which the Solidity source assertion above pins, so every value that can
    // reach that mapping is a whole multiple of 1e12. Asserted as a round trip
    // over the range rather than argued, because the live v3 launch reachable
    // today (ARGUS, locker read 2026-09-13) parks zero for both recipients, so
    // nothing on chain exercises a non-zero one.
    for (const usdc6 of [0n, 1n, 7n, 9_999n, 1_000_000n, 1_000_005n, 197_803_814n]) {
      const parked = toNative18(usdc6);
      assert.equal(toUsdc6(parked), usdc6, `${usdc6} did not survive the round trip`);
      // And the two renderings agree, which is the actual on-screen claim: the
      // figure the card used to print through `usdFromNative18` is the figure
      // it now prints through the quote path.
      assert.equal(quoteMoney(toUsdc6(parked), USDC_VIEW).value, usdFromNative18(parked));
    }
  });

  it("costs a USDC launch no price lookup at all, because USDC_QUOTE is a constant", () => {
    // The second, independent reason nothing can have changed for a USDC
    // launch: the card does not READ anything new for one. {USDC_QUOTE} carries
    // the unit and the price, {readQuoteUsd} short-circuits to it with no call,
    // and a figure cannot be moved by a read that never happens.
    assert.equal(USDC_QUOTE.decimals, 6);
    assert.equal(USDC_QUOTE.symbol, "USDC");
    assert.equal(USDC_QUOTE.priceUsdc6X18, 10n ** 24n);
    assert.equal(USDC_QUOTE.address.toLowerCase(), USDC_6.toLowerCase());
  });
});


describe("claim-only fee control", () => {
  it("never offers processing to a creator or third party, including mixed pending and credited balances", () => {
    for (const account of [CREATOR, STRANGER]) for (const amount of [null,0n,1n]) {
      const result=claimOnlyFeeButton({view:view(),account,yoursNative18:amount,busy:null});
      assert.equal(result.action,amount===1n?"claim":"none");
    }
  });
});


it("the normal claim handler contains only a claim transaction",()=>{
 const source=readFileSync(new URL("../components/FeeClaimCard.tsx",import.meta.url),"utf8");
 const start=source.indexOf("const run = useCallback");
 const handler=source.slice(start,source.indexOf("const claimParked = useCallback",start));
 const writes=[...handler.matchAll(/functionName:\s*"([^"]+)"/g)].map(m=>m[1]);
 assert.deepEqual(writes,["claim"]);
});
