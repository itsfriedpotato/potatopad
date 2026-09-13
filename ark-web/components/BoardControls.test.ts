/// Tests for the board's search.
///
/// 🔴 THE FAILURE MODES HERE ARE ALL "IT FOUND NOTHING". A search that misses
/// the token somebody is looking at is abandoned after one try, so these pin the
/// three ways people actually type: a fragment of a name, a symbol in the wrong
/// case, and a pasted address complete with its 0x.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {matches, type BoardRow} from "./BoardControls";

const row = (over: Partial<BoardRow> = {}): BoardRow => ({
  address: "0xece5ca8bf9220718e5727754026757512212cb3c",
  symbol: "ARGUS",
  name: "Argus",
  marketCapUsdc6: "1000000",
  boardingBps: 0,
  graduated: false,
  order: 0,
  lastTradeBlock: null,
  change24hPct: null,
  volume24hUsdc6: null,
  traders: null,
  ...over,
});

describe("board search", () => {
  it("shows everything for an empty or whitespace query", () => {
    assert.equal(matches(row(), ""), true);
    assert.equal(matches(row(), "   "), true);
  });

  it("matches a symbol whatever the case", () => {
    assert.equal(matches(row(), "argus"), true);
    assert.equal(matches(row(), "ARGUS"), true);
    assert.equal(matches(row(), "ArGuS"), true);
  });

  it("matches a FRAGMENT, not just a prefix", () => {
    // People remember a piece of a name, not its first letters. "cash" has to
    // find ARCASH, and a prefix match would not.
    const arcash = row({symbol: "ARCASH", name: "Arcash"});
    assert.equal(matches(arcash, "cash"), true);
    assert.equal(matches(arcash, "rca"), true);
  });

  it("matches a pasted address, with or without 0x", () => {
    // A pasted address keeps its 0x and a typed one usually does not. A search
    // that fails on the pasted form is a search nobody uses twice.
    assert.equal(matches(row(), "0xece5ca8bf9220718e5727754026757512212cb3c"), true);
    assert.equal(matches(row(), "ece5ca8bf9220718e5727754026757512212cb3c"), true);
    assert.equal(matches(row(), "0xECE5CA8B"), true, "case folded");
    assert.equal(matches(row(), "cb3c"), true, "the tail, which is what a card shows");
  });

  it("does not match an unrelated query", () => {
    assert.equal(matches(row(), "potato"), false);
    assert.equal(matches(row(), "0xdeadbeef"), false);
  });

  it("searches the name as well as the symbol", () => {
    const r = row({symbol: "GARC", name: "Giga Arc"});
    assert.equal(matches(r, "giga"), true);
    assert.equal(matches(r, "garc"), true);
  });
});
