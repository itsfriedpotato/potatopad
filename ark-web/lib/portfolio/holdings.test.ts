/// Tests for the arithmetic between a balance sweep and a page.
///
/// The sweep already distinguishes "holds none", "would not answer" and "never
/// asked" (see balances.test.ts). This is the layer that has to KEEP them apart
/// while turning them into three figures a reader trusts, and the failure it
/// exists to prevent is silent: a total missing one of its legs looks exactly
/// like a total.
import assert from "node:assert/strict";
import {describe, it} from "node:test";
import type {Address} from "viem";

import type {BoardEntry} from "../board.js";
import type {BalanceSweep} from "./balances.js";
import {foldPortfolio, sweepableTokens} from "./holdings.js";

const addr = (n: number): Address =>
  `0x${BigInt(n).toString(16).padStart(40, "0")}` as Address;

/// A board row with only the fields pricing touches. Cast rather than filled in:
/// the fold reads four of them and a full fixture would hide which four.
function entry(over: Partial<BoardEntry> & {address: Address}): BoardEntry {
  return {
    symbol: "TKN",
    name: "Token",
    decimals: 18,
    // 1.00 USDC per whole token, in the board's price convention.
    priceUsdc6X18: (1_000_000n * 10n ** 18n).toString(),
    marketCapUsdc6: "0",
    ...over,
  } as BoardEntry;
}

function sweep(over: Partial<BalanceSweep> = {}): BalanceSweep {
  return {answered: new Map(), unreadable: [], nativeUsdc6: 0n, ...over};
}

const whole = (n: bigint) => n * 10n ** 18n;

describe("what a wallet actually holds", () => {
  const A = entry({address: addr(1), symbol: "AAA"});
  const B = entry({address: addr(2), symbol: "BBB"});

  it("prices a balance in the same 6dp units as everything else on the pad", () => {
    const p = foldPortfolio(
      sweep({answered: new Map([[addr(1).toLowerCase(), whole(3n)]])}),
      [A]
    );
    assert.equal(p.holdings.length, 1);
    assert.equal(p.holdings[0].valueUsdc6, 3_000_000n);
    assert.equal(p.tokensUsdc6, 3_000_000n);
  });

  it("joins across casing, which is the join that silently returns nothing", () => {
    // The sweep keys lowercased and the board hands back checksummed addresses.
    // If the lookup ever stops lowercasing, every portfolio on the site reads
    // as empty and nothing throws.
    const mixed = entry({address: addr(1).toUpperCase().replace("0X", "0x") as Address});
    const p = foldPortfolio(
      sweep({answered: new Map([[addr(1).toLowerCase(), whole(1n)]])}),
      [mixed]
    );
    assert.equal(p.holdings.length, 1, "the checksummed row did not find its balance");
  });

  it("drops an answered zero from the list but not from the count", () => {
    // 🔴 The two halves of this are one decision. Sixty rows of "you hold none
    // of this" bury the four that matter; forgetting we asked is what turns a
    // short list into a claim we cannot support.
    const p = foldPortfolio(
      sweep({
        answered: new Map([
          [addr(1).toLowerCase(), whole(2n)],
          [addr(2).toLowerCase(), 0n],
        ]),
      }),
      [A, B]
    );
    assert.deepEqual(p.holdings.map((h) => h.entry.symbol), ["AAA"]);
    assert.equal(p.checked, 2);
    assert.equal(p.unreadable, 0);
  });

  it("orders by value, and breaks a tie the same way twice", () => {
    const C = entry({address: addr(3), symbol: "CCC"});
    const p = foldPortfolio(
      sweep({
        answered: new Map([
          [addr(1).toLowerCase(), whole(1n)],
          [addr(2).toLowerCase(), whole(9n)],
          [addr(3).toLowerCase(), whole(1n)],
        ]),
      }),
      [A, B, C]
    );
    assert.deepEqual(p.holdings.map((h) => h.entry.symbol), ["BBB", "AAA", "CCC"]);
  });

  it("does not round two large values into the same sort key", () => {
    // bigint subtraction cannot go into `sort`, and a Number() of these two
    // 6dp figures is the same double. A comparator built that way would leave
    // the bigger holding second on a wallet large enough to care.
    const big = 9_007_199_254_740_993n * 10n ** 18n;
    const P = entry({address: addr(1), symbol: "AAA"});
    const Q = entry({address: addr(2), symbol: "BBB"});
    const p = foldPortfolio(
      sweep({
        answered: new Map([
          [addr(1).toLowerCase(), big],
          [addr(2).toLowerCase(), big + 10n ** 18n],
        ]),
      }),
      [P, Q]
    );
    assert.equal(p.holdings[0].entry.symbol, "BBB");
  });

  it("skips a balance the board cannot price rather than calling it worthless", () => {
    const p = foldPortfolio(
      sweep({answered: new Map([[addr(9).toLowerCase(), whole(5n)]])}),
      [A]
    );
    assert.deepEqual(p.holdings, []);
    assert.equal(p.tokensUsdc6, 0n);
  });
});

describe("a total is a total, or it is nothing", () => {
  const A = entry({address: addr(1), symbol: "AAA"});
  const held = new Map([[addr(1).toLowerCase(), whole(4n)]]);

  it("adds the cash to the tokens", () => {
    const p = foldPortfolio(sweep({answered: held, nativeUsdc6: 145_000_000n}), [A]);
    assert.equal(p.tokensUsdc6, 4_000_000n);
    assert.equal(p.cashUsdc6, 145_000_000n);
    assert.equal(p.totalUsdc6, 149_000_000n);
  });

  it("🔴 refuses to total when the cash leg never arrived", () => {
    // The failure this pins: $4.00 is not a smaller answer than $149.00, it is
    // a wrong one, and nothing on screen would look unusual about it.
    const p = foldPortfolio(sweep({answered: held, nativeUsdc6: null}), [A]);
    assert.equal(p.cashUsdc6, null);
    assert.equal(p.totalUsdc6, null);
    assert.equal(p.tokensUsdc6, 4_000_000n, "the half that did arrive is still reported");
  });

  it("keeps a real zero balance apart from an unread one", () => {
    const p = foldPortfolio(sweep({answered: held, nativeUsdc6: 0n}), [A]);
    assert.equal(p.cashUsdc6, 0n);
    assert.equal(p.totalUsdc6, 4_000_000n);
  });

  it("reports the tokens that would not answer, so the subtotal is a floor", () => {
    const p = foldPortfolio(
      sweep({answered: held, unreadable: [addr(7), addr(8)]}),
      [A]
    );
    assert.equal(p.unreadable, 2);
    assert.equal(p.checked, 1);
  });
});

describe("the token list a portfolio sweeps", () => {
  it("is every row it was handed, in order", () => {
    const rows = [entry({address: addr(1)}), entry({address: addr(2)})];
    assert.deepEqual(sweepableTokens(rows), [addr(1), addr(2)]);
  });

  it("is empty for an empty board rather than throwing", () => {
    assert.deepEqual(sweepableTokens([]), []);
  });
});
