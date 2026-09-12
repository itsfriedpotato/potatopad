/// Tests for the trade card's error copy.
///
/// 🔴 THE WHOLE POINT OF THESE IS MIS-ATTRIBUTION, NOT WORDING. A wallet that
/// cannot reach its own RPC reports the failure wearing the word "reverted",
/// and if that reaches the generic revert branch the card tells a trader the
/// contract rejected them. They then go looking for a bug in the token, or
/// conclude the pad is broken, when their wallet simply could not resolve a
/// hostname. Every string below is a real one, copied from a report rather than
/// invented, because the shape of these messages is exactly what a guess gets
/// wrong.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {readableError} from "./swapText";

/// The card's copy for "your wallet's connection is broken, nothing was sent".
const WALLET_RPC = /wallet's own Arc network connection is failing/i;

describe("readableError: a wallet transport failure is not a contract revert", () => {
  it("reads MetaMask on iOS failing to resolve its RPC", () => {
    // Verbatim from a trader who could not buy ARGUS. NSURLErrorDomain is
    // Apple's networking domain and -1003 is kCFURLErrorCannotFindHost, so the
    // call never reached a chain. 0x13b2 is 5042, which is Arc - even the chain
    // id in the message is ours, which is what makes it read as our fault.
    const e = {
      message:
        'The contract function "approve" reverted with the following reason: ' +
        "RPC 0x13b2 Custom eth_gasPrice: Error Domain=NSURLErrorDomain Code=-1003",
    };
    const out = readableError(e);
    assert.match(out ?? "", WALLET_RPC);
    // The specific failure this guards: it must NOT be reported as the chain
    // rejecting the trade, which is what the generic revert branch would say.
    assert.doesNotMatch(out ?? "", /chain rejected/i);
  });

  it("reads a gateway answering 'Requested resource not available'", () => {
    const out = readableError({message: "Requested resource not available."});
    assert.match(out ?? "", WALLET_RPC);
  });

  it("reads a desktop browser's bare fetch failure", () => {
    // No method name, no code, no "reverted" - just the carrier dying. Matched
    // on the carrier because there is nothing else in the string to match on.
    assert.match(readableError({message: "Failed to fetch"}) ?? "", WALLET_RPC);
  });

  it("still catches eth_gasPrice when it arrives with no carrier error at all", () => {
    // The method name is the durable part: the carrier differs per platform,
    // the failing method does not.
    const out = readableError({message: "RPC Error: eth_gasPrice failed"});
    assert.match(out ?? "", WALLET_RPC);
  });

  describe("the control: a real revert is still a real revert", () => {
    it("keeps surfacing the contract's own reason", () => {
      const e = {
        message: "execution reverted",
        shortMessage: "Pool: K",
      };
      const out = readableError(e) ?? "";
      assert.match(out, /chain rejected/i);
      assert.match(out, /Pool: K/);
      assert.doesNotMatch(out, WALLET_RPC);
    });

    it("keeps naming an ungraduated token rather than blaming the network", () => {
      const out = readableError({message: "reverted: PreGraduationPoolTransfer"}) ?? "";
      assert.match(out, /has not graduated/i);
      assert.doesNotMatch(out, WALLET_RPC);
    });

    it("keeps naming slippage", () => {
      const out = readableError({message: "Too little received"}) ?? "";
      assert.match(out, /price moved/i);
      assert.doesNotMatch(out, WALLET_RPC);
    });
  });
});
