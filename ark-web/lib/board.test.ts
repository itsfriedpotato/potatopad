/// Tests for the state the board used to be missing.
///
/// Nothing here opens a socket. `readBoard` is a walk over an RPC and a test
/// that stubbed it would only assert the stub was called; `launchStage` is the
/// pure derivation the walk's answers feed, and it is where the bug was. The
/// card, the list row, the featured strip and the hero's crown each carried
/// their own ternary over the same two fields, and each of the four got the same
/// case wrong, which is the argument for the function existing at all.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {launchStage, pickKing, taxSplit, type BoardEntry} from "./board";

describe("which stage of the curve a launch is on", () => {
  it("calls a token below the bond tick boarding", () => {
    assert.equal(launchStage({boardingBps: 8_400, graduated: false}), "boarding");
    assert.equal(launchStage({boardingBps: 0, graduated: false}), "boarding");
    // 99.99% still rounds to a printed 100 and is still genuinely travelling.
    assert.equal(launchStage({boardingBps: 9_999, graduated: false}), "boarding");
  });

  it("calls a token past the bond tick with the flag unlatched BONDABLE", () => {
    // THE BUG, in one assertion. `boardingBps` clamps at 10,000, so this row
    // used to fall into every surface's "not graduated" branch and render
    // "BOARDING 100%" - a token that has finished the curve, described as still
    // on it. Observed on ARCASH: tickStart -403,600, tickBond -372,200, price
    // already past the bond tick, `launches(token).bonded` false.
    assert.equal(launchStage({boardingBps: 10_000, graduated: false}), "bondable");
  });

  it("stays bondable however far past the tick the price runs", () => {
    // The clamp in lib/board.ts means this cannot exceed 10,000, so the check is
    // `>=` rather than `===`: an equality would silently reopen the bug if that
    // clamp were ever loosened.
    assert.equal(launchStage({boardingBps: 12_500, graduated: false}), "bondable");
  });

  it("lets the latched flag win over the percentage, in both directions", () => {
    // `graduated` on a BoardEntry IS the Portal's `bonded` flag, not the token's
    // own graduated() getter - two different things with that name in this
    // codebase. It is a fact rather than an inference from the price, so it
    // outranks the tick arithmetic whatever that says.
    assert.equal(launchStage({boardingBps: 10_000, graduated: true}), "bonded");
    assert.equal(launchStage({boardingBps: 3_000, graduated: true}), "bonded");
    assert.equal(launchStage({boardingBps: null, graduated: true}), "bonded");
  });

  it("separates a launch with no bond tick from one sitting at zero", () => {
    // Null means there was nothing to measure against, which is not the same
    // claim as 0% and must not print as one.
    assert.equal(launchStage({boardingBps: null, graduated: false}), "unknown");
    assert.notEqual(
      launchStage({boardingBps: null, graduated: false}),
      launchStage({boardingBps: 0, graduated: false})
    );
  });
});

/// The crown.
///
/// `pickKing` moved out of app/page.tsx to be reachable from here at all: it was
/// a module-private function in a server component, so the rule it encodes had
/// no test and was changed twice on reasoning alone. These pin the two claims
/// the card makes on the reader's behalf - that $30,000 is what takes the crown,
/// and that an idle board does not hand it around.
describe("pickKing", () => {
  const t = (over: Partial<BoardEntry> & {address: string}): BoardEntry =>
    ({
      name: "Token",
      symbol: "TKN",
      decimals: 18,
      marketCapUsdc6: "0",
      priceUsdc6X18: "0",
      boardingBps: 5_000,
      graduated: false,
      pool: "0xpool",
      tokenIsToken0: true,
      logo: null,
      buyTaxBps: 300,
      sellTaxBps: 300,
      taxSplitBps: null,
      ...over,
    }) as BoardEntry;

  const usdc = (n: number) => (BigInt(n) * 1_000_000n).toString();

  it("crowns the biggest token that has cleared $30,000", () => {
    const king = pickKing([
      t({address: "0xa", marketCapUsdc6: usdc(31_000)}),
      t({address: "0xb", marketCapUsdc6: usdc(42_000)}),
      t({address: "0xc", marketCapUsdc6: usdc(29_999)}),
    ]);
    assert.equal(king?.address, "0xb");
    assert.equal(king?.reason, "climbing");
  });

  // The floor is the bar, not the incumbent's cap. This is the whole of "get
  // your coin to ~$30,000 to dethrone the current king": a challenger that
  // clears the floor takes the crown off a much larger GRADUATED token, because
  // graduated tokens never contend in the first place.
  it("a token just over the floor dethrones a far larger graduate", () => {
    const king = pickKing([
      t({address: "0xbig", marketCapUsdc6: usdc(400_000), graduated: true}),
      t({address: "0xnew", marketCapUsdc6: usdc(30_000)}),
    ]);
    assert.equal(king?.address, "0xnew");
  });

  it("ignores anything under the floor, however close", () => {
    const king = pickKing([t({address: "0xa", marketCapUsdc6: usdc(29_999)})]);
    assert.equal(king?.reason, "largest");
  });

  // "When there's nothing - the existing one stays." Nothing persists the king;
  // an unchanged board recomputes to the same answer, which is the same thing
  // seen from the reader's side.
  it("an idle board returns the same king every time", () => {
    const board = [
      t({address: "0xa", marketCapUsdc6: usdc(33_000)}),
      t({address: "0xb", marketCapUsdc6: usdc(38_000)}),
    ];
    assert.equal(pickKing(board)?.address, pickKing([...board].reverse())?.address);
  });

  // Every Argus launch has graduated, so this is the board as it stands today:
  // the floor tier is empty and the crown falls to the largest overall rather
  // than leaving a hole in the hero.
  it("falls back to the largest when nothing is on the curve", () => {
    const king = pickKing([
      t({address: "0xa", marketCapUsdc6: usdc(144_000), graduated: true}),
      t({address: "0xb", marketCapUsdc6: usdc(393_000), graduated: true}),
    ]);
    assert.equal(king?.address, "0xb");
    assert.equal(king?.reason, "bonded");
  });

  // A token past its bond tick with the Portal's flag unlatched is not
  // graduated and clamps to 10,000 bps, so it contends and wins. It must not be
  // told it is still boarding.
  it("names a finished curve bondable rather than climbing", () => {
    const king = pickKing([t({address: "0xa", marketCapUsdc6: usdc(46_000), boardingBps: 10_000})]);
    assert.equal(king?.reason, "bondable");
  });

  // The card draws a curve bar under the cap. A launch with no recorded bond
  // tick has no progress to put in it, so it cannot wear the crown on a claim
  // about the curve - it may still be the largest.
  it("will not crown a launch with no bond tick to measure", () => {
    const king = pickKing([
      t({address: "0xa", marketCapUsdc6: usdc(80_000), boardingBps: null}),
      t({address: "0xb", marketCapUsdc6: usdc(31_000)}),
    ]);
    assert.equal(king?.address, "0xb");
  });

  it("has no king on an empty board", () => {
    assert.equal(pickKing([]), null);
  });
});

describe("taxSplit", () => {
  // 🔴 THE PANEL REPORTS SHARES OF THE TAX, NOT SHARES OF A TRADE, and
  // this test exists because the change between those two is INVISIBLE to every
  // other test in this file. It shipped once as the other thing and nothing
  // went red.
  it("reports the creator's whole-tax share as 100%, not as the tax rate", () => {
    // The live shape of gARC: a 1% tax, all of it to the creator. The old
    // arithmetic multiplied through and returned 100 bps, which the card
    // rendered as "Creator 1%" - true of a trade, and read by everyone as the
    // creator taking one percent OF THE TAX.
    assert.deepEqual(taxSplit(100, 10_000, 0, 0), {creator: 10_000, dividends: 0, burn: 0});
  });

  it("splits a tax evenly as 50/50, which is the reading the old numbers lost", () => {
    // The live shape of ARK: 1% tax, half to dividends and half to burn. This
    // used to print "0.50%" twice - two figures that read as small independent
    // fees rather than as the two halves of one tax.
    assert.deepEqual(taxSplit(100, 0, 5_000, 5_000), {creator: 0, dividends: 5_000, burn: 5_000});
  });

  it("does not scale with the rate, so the same split reads the same at any tax", () => {
    // The whole point: the badge beside the panel already states the rate, so
    // the panel must answer a different question. A 1% token and a 10% token
    // that both send everything to their creator have the SAME split.
    assert.deepEqual(taxSplit(100, 10_000, 0, 0), taxSplit(1_000, 10_000, 0, 0));
  });

  it("returns null when any part is unread, rather than a breakdown that lies", () => {
    // A partial split renders as a breakdown that does not add up. Null is the
    // honest state and the panel simply does not open.
    assert.equal(taxSplit(100, null, 0, 0), null);
    assert.equal(taxSplit(null, 10_000, 0, 0), null);
    assert.equal(taxSplit(100, 10_000, null, 0), null);
    assert.equal(taxSplit(100, 10_000, 0, null), null);
  });
});
