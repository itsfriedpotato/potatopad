/// Tests for the arithmetic a cost basis is, and for every way the ledger under
/// it can be short.
///
/// TWO FAILURE FAMILIES, AND NEITHER RAISES ANYTHING. The integers can be wrong
/// - an average formed before a multiply is exactly zero on any ordinary 18dp
/// position, and every sell then books its whole proceeds as profit - and the
/// row set can be short, which is the one that prints somebody a loss they did
/// not take. A live read cannot exercise either: it has no way to produce a sell
/// with no buy in front of it on demand, and a wrong number looks like a number.
import assert from "node:assert/strict";
import {describe, it} from "node:test";
import type {Address} from "viem";

import type {BoardEntry} from "../board.js";
import type {Portfolio} from "./holdings.js";
import {
  basisComplete,
  byOldestFirst,
  foldBasis,
  foldPnl,
  unrealised,
  type Basis,
  type BasisFill,
  type FillKind,
} from "./basis.js";

const addr = (n: number): Address =>
  `0x${BigInt(n).toString(16).padStart(40, "0")}` as Address;

/// 18dp, which is every Argus launch. The scale that makes a per-unit average
/// zero.
const whole = (n: bigint) => n * 10n ** 18n;
/// 6dp USDC, which is what every pool leg on this chain quotes.
const usd = (n: bigint) => n * 1_000_000n;

let seq = 0;

/// A fill with only the fields the fold reads. `block` auto-increments so a
/// fixture written in the order it happened folds in that order without every
/// test spelling out a block number.
function fill(kind: FillKind, qtyRaw: bigint, usdc6: bigint, over: Partial<BasisFill> = {}): BasisFill {
  seq += 1;
  return {kind, qtyRaw, usdc6, block: seq, logIndex: 0, ...over};
}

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

function portfolio(over: Partial<Portfolio> = {}): Portfolio {
  return {
    holdings: [],
    cashUsdc6: 0n,
    tokensUsdc6: 0n,
    totalUsdc6: 0n,
    checked: 0,
    unreadable: 0,
    ...over,
  };
}

describe("a buy and a sell", () => {
  it("books the gain when the sale beat the purchase", () => {
    const b = foldBasis([
      fill("buy", whole(1_000n), usd(500n)),
      fill("sell", whole(1_000n), usd(800n)),
    ]);
    assert.equal(b.realisedUsdc6, usd(300n));
    assert.equal(b.qty, 0n);
  });

  it("books the loss when it did not, as a negative rather than a zero", () => {
    const b = foldBasis([
      fill("buy", whole(1_000n), usd(500n)),
      fill("sell", whole(1_000n), usd(200n)),
    ]);
    assert.equal(b.realisedUsdc6, -usd(300n));
  });

  it("🔴 leaves EXACTLY nothing behind on a full exit", () => {
    // `cost * qty / qty` is `cost`, so a full exit releases all of it. An
    // implementation that formed a per-unit average would strand a residual
    // cost on a position with no tokens in it, and the next buy would inherit
    // it. This is the assertion that stops that being reintroduced.
    const b = foldBasis([
      fill("buy", whole(3n), usd(7n)),
      fill("buy", whole(11n), usd(13n)),
      fill("sell", whole(14n), usd(19n)),
    ]);
    assert.equal(b.qty, 0n);
    assert.equal(b.costUsdc6, 0n);
    assert.equal(b.estimatedCostUsdc6, 0n);
    assert.equal(b.realisedUsdc6, usd(19n) - usd(20n));
  });
});

describe("the scale trap", () => {
  it("🔴 releases a real cost on an 18dp token, where the per-unit average is ZERO", () => {
    // The pin. $500 against 1,000 whole tokens is 500000000 / 1e21, which as an
    // integer is 0. Anything that divides before it multiplies releases nothing
    // on this sell and reports the entire $400 as profit.
    const bought = foldBasis([fill("buy", whole(1_000n), usd(500n))]);
    assert.equal(bought.costUsdc6 / bought.qty, 0n, "the per-unit average really is zero");

    const b = foldBasis([
      fill("buy", whole(1_000n), usd(500n)),
      fill("sell", whole(500n), usd(400n)),
    ]);
    assert.equal(b.realisedUsdc6, usd(150n), "released $250 of cost, not $0");
    assert.equal(b.qty, whole(500n));
    assert.equal(b.costUsdc6, usd(250n));
  });

  it("keeps the 6dp quote leg and the 18dp token leg apart", () => {
    // A native-18dp dollar figure arriving as `usdc6` is a basis 1e12 too
    // large. Nothing here can detect that, which is why the field is documented
    // as 6dp in three places - but the arithmetic must at least not introduce
    // its own scale error, so a whole token at one dollar costs one dollar.
    const b = foldBasis([fill("buy", whole(1n), usd(1n))]);
    assert.equal(b.costUsdc6, 1_000_000n);
    assert.equal(b.qty, 1_000_000_000_000_000_000n);
  });

  it("never prices a share of a position above the whole of it", () => {
    // Floor division at each step, the same convention `pricedUsdc6` follows.
    // Three sells of a third each can release at most the whole cost.
    const third = whole(1n) / 3n;
    const b = foldBasis([
      fill("buy", whole(1n), usd(10n)),
      fill("sell", third, 0n),
      fill("sell", third, 0n),
      fill("sell", third, 0n),
    ]);
    assert.ok(b.costUsdc6 >= 0n, "cost never goes negative");
    assert.ok(-b.realisedUsdc6 <= usd(10n), "no more than the whole cost was ever released");
  });
});

describe("a partial sell", () => {
  it("leaves the right average behind, across two buys at different prices", () => {
    // 100 at $1 and 100 at $3 is 200 at an average of $2. Selling 50 must
    // release $100 and leave $300 against 150 tokens.
    const b = foldBasis([
      fill("buy", whole(100n), usd(100n)),
      fill("buy", whole(100n), usd(300n)),
      fill("sell", whole(50n), usd(120n)),
    ]);
    assert.equal(b.qty, whole(150n));
    assert.equal(b.costUsdc6, usd(300n));
    assert.equal(b.realisedUsdc6, usd(20n), "$120 of proceeds against $100 of cost");
  });

  it("is not disturbed by the ORDER of two buys at different prices", () => {
    const cheapFirst = foldBasis([
      fill("buy", whole(100n), usd(100n)),
      fill("buy", whole(100n), usd(300n)),
      fill("sell", whole(50n), usd(120n)),
    ]);
    const dearFirst = foldBasis([
      fill("buy", whole(100n), usd(300n)),
      fill("buy", whole(100n), usd(100n)),
      fill("sell", whole(50n), usd(120n)),
    ]);
    // Average cost, not FIFO. Two orderings of the same purchases are one
    // position, and a fold that quietly became FIFO would fail here.
    assert.equal(cheapFirst.costUsdc6, dearFirst.costUsdc6);
    assert.equal(cheapFirst.realisedUsdc6, dearFirst.realisedUsdc6);
  });
});

describe("a transfer in is not a buy", () => {
  it("adds the receipt value as cost and marks that share estimated", () => {
    const b = foldBasis([
      fill("buy", whole(100n), usd(100n)),
      fill("transfer-in", whole(100n), usd(300n)),
    ]);
    assert.equal(b.costUsdc6, usd(400n));
    assert.equal(b.estimatedCostUsdc6, usd(300n), "three quarters of this basis is an estimate");
    assert.equal(basisComplete(b), true, "a PRICED receipt is not an incomplete ledger");
  });

  it("carries the estimated share pro rata through a partial exit", () => {
    // Half the position leaves, so half of the estimate does. A wallet that
    // sells half an airdrop must stop reporting the whole of it as estimated.
    const b = foldBasis([
      fill("buy", whole(100n), usd(100n)),
      fill("transfer-in", whole(100n), usd(300n)),
      fill("sell", whole(100n), usd(250n)),
    ]);
    assert.equal(b.costUsdc6, usd(200n));
    assert.equal(b.estimatedCostUsdc6, usd(150n));
  });

  it("🔴 refuses to call an unpriced arrival free", () => {
    // A receipt the writer could not price holds a cost of zero, which makes
    // every later sale of it look like pure profit. Recorded, so a page can
    // say the basis is incomplete rather than print the gain.
    const b = foldBasis([fill("transfer-in", whole(50n), 0n)]);
    assert.equal(b.qty, whole(50n));
    assert.equal(b.costUsdc6, 0n);
    assert.equal(b.unpricedInQty, whole(50n));
    assert.equal(basisComplete(b), false);
  });

  it("releases unpriced quantity pro rata too", () => {
    const b = foldBasis([
      fill("transfer-in", whole(100n), 0n),
      fill("sell", whole(40n), usd(40n)),
    ]);
    assert.equal(b.unpricedInQty, whole(60n));
  });
});

describe("a transfer out is not a sale", () => {
  it("releases the cost and books NO realised gain", () => {
    // Nothing was received, so there is no gain and no loss. Booking one would
    // print a 100% profit on every wallet that ever moved tokens to a second
    // address of its own.
    const b = foldBasis([
      fill("buy", whole(100n), usd(100n)),
      fill("transfer-out", whole(40n), 0n),
    ]);
    assert.equal(b.realisedUsdc6, 0n);
    assert.equal(b.qty, whole(60n));
    assert.equal(b.costUsdc6, usd(60n));
    assert.equal(b.transferredOutCostUsdc6, usd(40n), "the page can explain where the cost went");
  });
});

describe("selling more than the ledger knows about", () => {
  it("🔴 records the excess rather than going negative or clamping in silence", () => {
    // The index missed an acquisition. Neither alternative is acceptable: a
    // negative quantity poisons every later figure, and a silent clamp reports
    // the whole proceeds of the unknown tokens as profit.
    const b = foldBasis([
      fill("buy", whole(100n), usd(100n)),
      fill("sell", whole(300n), usd(600n)),
    ]);
    assert.equal(b.qty, 0n);
    assert.equal(b.costUsdc6, 0n);
    assert.equal(b.unbasedQty, whole(200n), "two thirds of that sale had no basis");
    // A third of the sale is backed: $200 of proceeds against $100 of cost.
    assert.equal(b.realisedUsdc6, usd(100n));
    // The other two thirds are held apart. Folding them into realised would
    // print a $500 gain on a position nobody can account for.
    assert.equal(b.unbasedProceedsUsdc6, usd(400n));
    assert.equal(basisComplete(b), false);
  });

  it("treats a sell into an empty position as entirely unbased", () => {
    const b = foldBasis([fill("sell", whole(10n), usd(90n))]);
    assert.equal(b.qty, 0n);
    assert.equal(b.realisedUsdc6, 0n, "no cost is known, so no gain is known");
    assert.equal(b.unbasedQty, whole(10n));
    assert.equal(b.unbasedProceedsUsdc6, usd(90n));
  });

  it("does the same for a transfer out, without inventing proceeds", () => {
    const b = foldBasis([fill("transfer-out", whole(10n), 0n)]);
    assert.equal(b.unbasedQty, whole(10n));
    assert.equal(b.realisedUsdc6, 0n);
    assert.equal(b.unbasedProceedsUsdc6, 0n);
  });
});

describe("the fold owns its own ordering", () => {
  it("🔴 sorts, so a store that answered out of order does not manufacture a hole", () => {
    // Rows come back from a JSON record in key order and from Postgres in the
    // planner's order. A sell folded before its buy reports `unbasedQty` - this
    // module's word for "the index is broken" - on a ledger that is complete.
    const buy = fill("buy", whole(100n), usd(100n), {block: 10, logIndex: 1});
    const sell = fill("sell", whole(100n), usd(150n), {block: 11, logIndex: 0});
    const forwards = foldBasis([buy, sell]);
    const backwards = foldBasis([sell, buy]);
    assert.deepEqual(backwards, forwards);
    assert.equal(backwards.unbasedQty, 0n);
    assert.equal(backwards.realisedUsdc6, usd(50n));
  });

  it("orders two fills in ONE block by their log index", () => {
    // The only thing that separates them. A comparator that stopped at the
    // block number would leave the sell first about half the time.
    const buy = fill("buy", whole(100n), usd(100n), {block: 7, logIndex: 4});
    const sell = fill("sell", whole(100n), usd(150n), {block: 7, logIndex: 9});
    assert.equal(foldBasis([sell, buy]).unbasedQty, 0n);
    assert.ok(byOldestFirst(buy, sell) < 0);
  });

  it("does not mutate the array it was handed", () => {
    const rows = [
      fill("sell", whole(1n), usd(2n), {block: 9, logIndex: 0}),
      fill("buy", whole(1n), usd(1n), {block: 8, logIndex: 0}),
    ];
    const before = [...rows];
    foldBasis(rows);
    assert.deepEqual(rows, before);
  });

  it("🔴 does NOT de-duplicate, because the store owns that rule", () => {
    // Two owners of one rule is how a store quietly stops being idempotent
    // while the fold repairs it. `fillKey` is where a duplicate is decided;
    // this asserts the fold does not silently paper over a broken one.
    const one = fill("buy", whole(100n), usd(100n), {block: 5, logIndex: 2});
    assert.equal(foldBasis([one, {...one}]).qty, whole(200n));
  });
});

describe("an empty ledger", () => {
  it("is a zero position and not a throw", () => {
    const b = foldBasis([]);
    assert.equal(b.qty, 0n);
    assert.equal(b.fills, 0);
    assert.equal(basisComplete(b), true);
  });

  it("ignores a row that moves no tokens rather than counting it against completeness", () => {
    // A pool's own internal move decodes this way. lib/trades.ts already drops
    // the ones with no dollar leg; this is the backstop.
    const b = foldBasis([fill("buy", 0n, usd(5n)), fill("sell", 0n, usd(5n))]);
    assert.equal(b.qty, 0n);
    assert.equal(b.unbasedQty, 0n);
  });
});

describe("unrealised", () => {
  it("is the market value less the cost, signed", () => {
    const b = foldBasis([fill("buy", whole(100n), usd(100n))]);
    assert.equal(unrealised(b, usd(250n)), usd(150n));
    assert.equal(unrealised(b, usd(40n)), -usd(60n));
  });
});

describe("a wallet's PnL, composed with its holdings", () => {
  const A = entry({address: addr(1), symbol: "AAA"});
  const B = entry({address: addr(2), symbol: "BBB"});

  const holding = (e: BoardEntry, raw: bigint, valueUsdc6: bigint) => ({entry: e, raw, valueUsdc6});

  const bought = (qty: bigint, cost: bigint): Basis =>
    foldBasis([fill("buy", qty, cost)]);

  it("totals the unrealised across positions", () => {
    // 100 tokens bought for $60, worth $100 now.
    const p = foldPnl(
      portfolio({holdings: [holding(A, whole(100n), usd(100n))]}),
      new Map([[addr(1).toLowerCase(), bought(whole(100n), usd(60n))]]),
      [A],
    );
    assert.equal(p.positions.length, 1);
    assert.equal(p.positions[0].unrealisedUsdc6, usd(40n));
    assert.equal(p.unrealisedUsdc6, usd(40n));
    assert.equal(p.incomplete, 0);
  });

  it("🔴 refuses to total when a held token has no fills at all", () => {
    // Same rule `Portfolio.totalUsdc6` sets for the cash leg: a total short one
    // leg is not a smaller number, it is a wrong one, and nothing on screen
    // looks unusual about it.
    const p = foldPnl(
      portfolio({holdings: [holding(A, whole(100n), usd(100n)), holding(B, whole(1n), usd(5n))]}),
      new Map([[addr(1).toLowerCase(), bought(whole(100n), usd(60n))]]),
      [A, B],
    );
    assert.equal(p.unindexed, 1);
    assert.equal(p.unrealisedUsdc6, null);
    assert.equal(p.positions[1].basis, null);
    assert.equal(p.positions[1].realisedUsdc6, null);
  });

  it("🔴 refuses a position whose ledger and balance disagree", () => {
    // The cost is for 60 tokens and the value is of 100. Subtracting one from
    // the other is wrong in the direction a reader cannot detect.
    const p = foldPnl(
      portfolio({holdings: [holding(A, whole(100n), usd(100n))]}),
      new Map([[addr(1).toLowerCase(), bought(whole(60n), usd(30n))]]),
      [A],
    );
    assert.equal(p.positions[0].driftQty, whole(40n));
    assert.equal(p.positions[0].unrealisedUsdc6, null);
    assert.equal(p.unrealisedUsdc6, null);
    assert.equal(p.incomplete, 1);
  });

  it("joins across casing, which is the join that silently returns nothing", () => {
    const mixed = entry({address: addr(1).toUpperCase().replace("0X", "0x") as Address});
    const p = foldPnl(
      portfolio({holdings: [holding(mixed, whole(100n), usd(100n))]}),
      new Map([[addr(1).toLowerCase(), bought(whole(100n), usd(60n))]]),
      [mixed],
    );
    assert.notEqual(p.positions[0].basis, null, "the checksummed row did not find its ledger");
  });

  it("keeps a fully exited position, for its realised figure", () => {
    // Nothing in the balance sweep and real money made. Dropping the row would
    // silently shrink the only figure on the page that is not an estimate.
    const closed = foldBasis([
      fill("buy", whole(10n), usd(10n)),
      fill("sell", whole(10n), usd(35n)),
    ]);
    const p = foldPnl(portfolio(), new Map([[addr(2).toLowerCase(), closed]]), [A, B]);
    assert.equal(p.positions.length, 1);
    assert.equal(p.positions[0].entry.symbol, "BBB");
    assert.equal(p.positions[0].raw, 0n);
    assert.equal(p.realisedUsdc6, usd(25n));
    assert.equal(p.unrealisedUsdc6, 0n, "an empty position is worth nothing and cost nothing");
  });

  it("🔴 separates an unread balance from a short ledger", () => {
    // A token whose `balanceOf` was refused is not a token held in zero
    // quantity. Treating it as one reports the whole recorded position as
    // drift and sends somebody to look at an indexer that is working.
    const p = foldPnl(
      portfolio(),
      new Map([[addr(2).toLowerCase(), bought(whole(5n), usd(5n))]]),
      [A, B],
      [addr(2)],
    );
    assert.equal(p.positions[0].balanceUnreadable, true);
    assert.equal(p.positions[0].driftQty, null);
    assert.equal(p.unreadableBalances, 1);
    assert.equal(p.incomplete, 0, "the ledger is not what is missing");
    assert.equal(p.unrealisedUsdc6, null);
  });

  it("counts an incomplete basis without dropping its realised figure", () => {
    const short = foldBasis([fill("sell", whole(10n), usd(90n))]);
    const p = foldPnl(portfolio(), new Map([[addr(1).toLowerCase(), short]]), [A]);
    assert.equal(p.incomplete, 1);
    assert.equal(p.realisedUsdc6, 0n);
    assert.equal(p.positions[0].basis?.unbasedProceedsUsdc6, usd(90n));
  });

  it("never touches the cash leg", () => {
    // On Arc the gas token IS USDC, so cash has a cost equal to its value and a
    // PnL over it is always zero. Adding it would double-count every dollar
    // that has been through a trade.
    const p = foldPnl(
      portfolio({cashUsdc6: usd(1_000n), holdings: [holding(A, whole(100n), usd(100n))]}),
      new Map([[addr(1).toLowerCase(), bought(whole(100n), usd(60n))]]),
      [A],
    );
    assert.equal(p.unrealisedUsdc6, usd(40n));
    assert.equal(p.excludesCash, true);
  });
});
