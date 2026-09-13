/// WHEN A LAUNCH FIRST CROSSED $30,000, OVER ROWS WRITTEN BY HAND.
///
/// 🔴 THIS FILE IS THE ONLY PLACE THE CROWN RULE CAN BE PROVEN, and that is a
/// statement about the environment rather than a preference. The first crossings
/// live in `argus_fills`, a Supabase table reachable only from a deploy that
/// holds the service role key, so no development machine can answer "which token
/// is crowned right now". What CAN be checked from here is everything that
/// decides it: the price the $30,000 bar becomes, which fill counts as the
/// crossing, which launches the index cannot speak for at all, and whether a
/// stale keeper is allowed to present its answer as current.
///
/// The fold takes `nowMs` rather than reading the clock for exactly that reason.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {agoLabel, crossingPriceX18, foldCrossings} from "./crown.js";
import {addressesOf, type IndexRead, type FigureFill} from "./figures.js";
import type {BoardEntry} from "../board.js";
import type {KeeperHeartbeat, TokenCheckpoint} from "../portfolio/fills.js";

const A = "0x000000000000000000000000000000000000000a";
const B = "0x000000000000000000000000000000000000000b";
const C = "0x000000000000000000000000000000000000000c";

const NOW_MS = 1_700_000_000_000;

/// A board row with the two fields the bar is derived from filled in honestly,
/// and the rest of `BoardEntry` shaped but unread.
///
/// `capUsdc` and `priceX18` are given SEPARATELY rather than a supply, because
/// that is what the row carries: the fold recovers the ratio between them and
/// never learns the supply at all.
const row = (address: string, capUsdc: number, priceX18: string): BoardEntry =>
  ({
    address,
    name: "Token",
    symbol: "TKN",
    decimals: 18,
    marketCapUsdc6: (BigInt(capUsdc) * 1_000_000n).toString(),
    priceUsdc6X18: priceX18,
    boardingBps: 5_000,
    graduated: false,
    logo: null,
  }) as unknown as BoardEntry;

const fill = (token: string, priceX18: string, tsSec: number | null): FigureFill => ({
  token,
  address: "0x00000000000000000000000000000000000000ff",
  kind: "buy",
  usdc6: "1000000",
  priceUsdc6X18: priceX18,
  tsSec,
});

const checkpoint = (token: string): TokenCheckpoint => ({
  token,
  fromBlock: 1,
  throughBlock: 1_000,
  sources: ["swap-v4"],
  fills: 1,
  unattributed: 0,
  protocolMoves: 0,
  updatedAt: new Date(NOW_MS).toISOString(),
});

const heartbeat = (over: Partial<KeeperHeartbeat> = {}): KeeperHeartbeat => ({
  lastRunStartedAt: new Date(NOW_MS - 60_000).toISOString(),
  lastRunFinishedAt: new Date(NOW_MS - 30_000).toISOString(),
  headBlock: 1_000,
  safeHeadBlock: 1_000,
  tokens: 1,
  errors: 0,
  driver: "supabase",
  ...over,
});

const read = (over: Partial<IndexRead> = {}): IndexRead => ({
  rows: [],
  checkpoints: [],
  heartbeat: heartbeat(),
  driver: "supabase",
  note: null,
  rowsScanned: 0,
  requests: 1,
  ms: 1,
  ...over,
});

/// A token worth $60,000 at a price of 2e18 has a bar at 1e18, which is the
/// arithmetic every case below leans on and is worth stating once in the open.
const HALF_BAR = "1000000000000000000";

describe("crossingPriceX18", () => {
  it("halves the price when the token is worth twice the bar", () => {
    assert.equal(crossingPriceX18({marketCapUsdc6: (60_000n * 1_000_000n).toString(), priceUsdc6X18: "2000000000000000000"}), 10n ** 18n);
  });

  it("is the price itself when the token is worth exactly $30,000", () => {
    assert.equal(crossingPriceX18({marketCapUsdc6: (30_000n * 1_000_000n).toString(), priceUsdc6X18: "7777"}), 7777n);
  });

  // 🔴 ROUNDS UP, AND THE DIRECTION IS THE ONLY ONE THAT IS SAFE. A floored bar
  // sits a hair BELOW $30,000 and would report a fill marginally under it as a
  // crossing, which crowns a token that never qualified. Rounding up can only
  // ever delay a crossing by one tick of price.
  it("rounds the bar UP, so a fill under the line is never a crossing", () => {
    // Cap $90,000 at price 1, so the exact bar is 1/3 and the rounded bar is 1.
    const bar = crossingPriceX18({marketCapUsdc6: (90_000n * 1_000_000n).toString(), priceUsdc6X18: "1"});
    assert.equal(bar, 1n);
  });

  // A zero divisor would produce a bar of zero, which every fill in history
  // clears, so the crown would go to whatever traded most recently.
  it("refuses a row with no cap or no price rather than producing a bar of zero", () => {
    assert.equal(crossingPriceX18({marketCapUsdc6: "0", priceUsdc6X18: "5"}), null);
    assert.equal(crossingPriceX18({marketCapUsdc6: "5", priceUsdc6X18: "0"}), null);
    assert.equal(crossingPriceX18({marketCapUsdc6: "not a number", priceUsdc6X18: "5"}), null);
  });
});

describe("foldCrossings", () => {
  it("takes the EARLIEST fill at or above the bar", () => {
    const r = foldCrossings(
      read({
        rows: [
          fill(A, "900000000000000000", 100),
          fill(A, HALF_BAR, 300),
          fill(A, "5000000000000000000", 400),
          fill(A, "1200000000000000000", 200),
        ],
        checkpoints: [checkpoint(A)],
      }),
      [row(A, 60_000, "2000000000000000000")],
      NOW_MS,
    );
    assert.ok(r.ok);
    assert.equal(r.ok && r.crossings.first.get(A), 200);
  });

  // 🔴 ONE FIRST CROSSING, EVER, WHICH IS WHAT MAKES THE TIMESTAMP AN "ALREADY
  // KINGED" FLAG. A token that crossed, fell back under and crossed again keeps
  // the FIRST instant. An implementation that tracked the current excursion
  // would hand the same token the crown a second time.
  it("keeps the first crossing when a token falls back under and returns", () => {
    const r = foldCrossings(
      read({
        rows: [
          fill(A, "1200000000000000000", 100),
          fill(A, "100000000000000000", 200),
          fill(A, "9000000000000000000", 300),
        ],
        checkpoints: [checkpoint(A)],
      }),
      [row(A, 60_000, "2000000000000000000")],
      NOW_MS,
    );
    assert.equal(r.ok && r.crossings.first.get(A), 100);
  });

  it("records nothing for a token that never reached the bar", () => {
    const r = foldCrossings(
      read({rows: [fill(A, "999999999999999999", 100)], checkpoints: [checkpoint(A)]}),
      [row(A, 60_000, "2000000000000000000")],
      NOW_MS,
    );
    assert.equal(r.ok && r.crossings.first.has(A), false);
    // Indexed, so it is rankable: it simply has not crossed. That is the
    // difference the hero's open-race card rests on.
    assert.deepEqual(r.ok && r.crossings.unrankable, []);
  });

  // 🔴 A LAUNCH THE KEEPER HAS NOT WALKED LANDS HERE. It has no checkpoint and
  // no rows, so the absence of a crossing says nothing at all about it. This
  // used to be the permanent home of every ARGUS-quoted launch, because the
  // keeper refused them outright; it now empties as the walk reaches them.
  it("names a launch with no checkpoint unrankable rather than uncrossed", () => {
    const r = foldCrossings(
      read({rows: [], checkpoints: [checkpoint(A)]}),
      [row(A, 60_000, "2000000000000000000"), row(B, 60_000, "2000000000000000000")],
      NOW_MS,
    );
    assert.deepEqual(r.ok && r.crossings.unrankable, [B]);
  });

  // Same consequence, different cause: a row the board could not price has no
  // bar, so there is no question to answer about it.
  it("names an unpriceable row unrankable too", () => {
    const r = foldCrossings(
      read({rows: [], checkpoints: [checkpoint(A), checkpoint(B)]}),
      [row(A, 60_000, "2000000000000000000"), row(B, 0, "0")],
      NOW_MS,
    );
    assert.deepEqual(r.ok && r.crossings.unrankable, [B]);
  });

  // 🔴 AN UNDATED ROW CANNOT BE RANKED AND MUST NOT BE GUESSED AT. Skipping it
  // can only push a token's recorded crossing LATER than the truth, never
  // earlier, and the count is what makes that direction visible instead of
  // folding it into a confident timestamp.
  it("skips a fill with no block timestamp, and counts it", () => {
    const r = foldCrossings(
      read({
        rows: [fill(A, "5000000000000000000", null), fill(A, "5000000000000000000", 900)],
        checkpoints: [checkpoint(A)],
      }),
      [row(A, 60_000, "2000000000000000000")],
      NOW_MS,
    );
    assert.equal(r.ok && r.crossings.first.get(A), 900);
    assert.equal(r.ok && r.undated, 1);
  });

  // The scan is unfiltered above `MAX_FILTER_TOKENS`, so rows for launches that
  // are not on this board reach the fold and must be dropped rather than
  // creating a crossing for a token nobody asked about.
  it("ignores rows for tokens that are not on the board", () => {
    const r = foldCrossings(
      read({rows: [fill(C, "9000000000000000000", 10)], checkpoints: [checkpoint(A)]}),
      [row(A, 60_000, "2000000000000000000")],
      NOW_MS,
    );
    assert.equal(r.ok && r.crossings.first.size, 0);
  });

  it("lowercases the token key, because the board hands over checksummed rows", () => {
    const mixed = "0x000000000000000000000000000000000000000A";
    const r = foldCrossings(
      read({rows: [fill(A, "9000000000000000000", 10)], checkpoints: [checkpoint(A)]}),
      [row(mixed, 60_000, "2000000000000000000")],
      NOW_MS,
    );
    assert.equal(r.ok && r.crossings.first.get(A), 10);
  });

  // 🔴 A STALE INDEX STILL ANSWERS, AND SAYS SO. It cannot have seen a crossing
  // newer than its last walked block, so the crown may already have moved; that
  // is a caveat on the answer rather than a reason to withhold it. The card
  // prints the keeper's last run beside the crown when this is not "current".
  it("reports a stale keeper as stale rather than refusing", () => {
    const r = foldCrossings(
      read({
        rows: [fill(A, "9000000000000000000", 10)],
        checkpoints: [checkpoint(A)],
        heartbeat: heartbeat({lastRunFinishedAt: new Date(NOW_MS - 4 * 3_600_000).toISOString()}),
      }),
      [row(A, 60_000, "2000000000000000000")],
      NOW_MS,
    );
    assert.equal(r.ok && r.health.state, "stale");
    assert.equal(r.ok && r.crossings.first.get(A), 10);
  });

  it("reports a keeper that has never finished a run as never-ran", () => {
    const r = foldCrossings(
      read({checkpoints: [checkpoint(A)], heartbeat: heartbeat({lastRunFinishedAt: null})}),
      [row(A, 60_000, "2000000000000000000")],
      NOW_MS,
    );
    assert.equal(r.ok && r.health.state, "never-ran");
    assert.equal(r.ok && r.asOf, null);
  });
});

/// 🔴 THE ONE THING THAT CAN SILENTLY COST SIX ROUND TRIPS PER RENDER.
///
/// `readIndex` is memoised by React's `cache()` on `addressesOf(tokens).join(",")`.
/// The home page reads the fills index twice - once for the 24h columns and once
/// for the crown - and the second read is free ONLY while both produce the same
/// string. A miss is invisible: the page still renders, every figure is still
/// right, and the board just quietly takes another full paged scan of a table
/// that is already 5,688 rows. So `boardFigures` and `readBoardIndex` share one
/// normaliser rather than each having their own, and this pins that it really is
/// a normaliser: order, case and duplicates must all collapse.
///
/// It cannot be checked against Supabase from here - there is no URL and no key
/// on a development machine - so the key is what is assertable, and the key is
/// the whole of the mechanism.
describe("the memo key both readers build", () => {
  it("collapses order, case and duplicates to one spelling", () => {
    const shuffled = [C, A.toUpperCase(), B, A];
    const tidy = [A, B, C];
    assert.equal(addressesOf(shuffled).join(","), addressesOf(tidy).join(","));
  });

  it("drops anything that is not an address, rather than keying on it", () => {
    assert.deepEqual(addressesOf([A, "", "0xnope", "not an address"]), [A]);
  });
});

describe("agoLabel", () => {
  it("counts down through days, hours and minutes", () => {
    assert.equal(agoLabel(0, 3 * 86_400), "3d ago");
    assert.equal(agoLabel(0, 5 * 3_600), "5h ago");
    assert.equal(agoLabel(0, 7 * 60), "7m ago");
    assert.equal(agoLabel(0, 30), "just now");
  });

  // A clock that disagrees with a block timestamp by a second must not render
  // as a negative age, which is what `Math.max` is for.
  it("never reads as the future", () => {
    assert.equal(agoLabel(100, 90), "just now");
  });
});
