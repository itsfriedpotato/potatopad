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

import {launchStage} from "./board";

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
