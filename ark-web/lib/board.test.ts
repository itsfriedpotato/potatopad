/// Tests for the state the board used to be missing.
///
/// Most of this opens no socket. `launchStage`, `pickKing` and `taxSplit` are
/// the pure derivations the walk's answers feed, and they are where the bugs
/// were: the card, the list row, the featured strip and the hero's crown each
/// carried their own ternary over the same two fields, and each of the four got
/// the same case wrong, which is the argument for those functions existing.
///
/// 🔴 THE LAST SUITE DOES DRIVE `readBoardWith`, THROUGH ITS READER SEAM, AND
/// IT HAS TO. What it pins is not a derivation but an ACCOUNTING invariant -
/// every launch a Portal reports lands in exactly one of `entries`, `unpriced`
/// and `omitted` - and that invariant is spread across four phases of the walk,
/// so nothing smaller than the walk can hold it.
import assert from "node:assert/strict";
import {describe, it} from "node:test";
import type {Abi, Address} from "viem";

import {launchStage, pickKing, readBoardWith, taxSplit, type BoardEntry} from "./board";
import {quoteRawPerTokenX18} from "./quotePricing";
import {poolIdFor, USDC_6, V4_POOL_FEE, V4_TICK_SPACING} from "./v4";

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

/* -------------------------------------------------------------------------- */

/// THE BOARD, WITH A LAUNCH QUOTED IN SOMETHING OTHER THAN ARC USDC.
///
/// 🔴 THE INVARIANT THESE EXIST FOR: `reported` is every launch the readable
/// Portals claim, and it must always equal `entries + unpriced + omitted`. The
/// three are read by different pages for different reasons - a COUNT includes
/// the unpriced, a dollar TOTAL excludes them, and any `omitted` at all nulls
/// the total outright - so a launch that slips between two of them is either
/// counted twice or silently lost, and both look exactly like a healthy board.
///
/// The row that made this reachable is real: BABYARGUS, launch index 1 on
/// Portal #6, quoted in ARGUS, which Portal #6's Safe has approved. It used to
/// be dropped at the decode with a console line; it now prices, and what is
/// left in `unpriced` is the narrower case of a quote nothing can price at all.
const P6 = "0x6666666666666666666666666666666666666666" as Address;
const P1 = "0x1111111111111111111111111111111111111111" as Address;
const CREATOR = "0x854758f27011ece0df1e50d22735ec93e4387dd3" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const SPLITTER = "0xda419d518f16fb2482212156f55277f9efa891b6" as Address;
const LOCKER = "0xc5420ea1a0f0f5e0daf9bc60e9e8e67f952ea5d6" as Address;

const ARGUS = "0xece5ca8bf9220718e5727754026757512212cb3c" as Address;
const ARGUS_POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02" as Address;
/// ARGUS/USDC on the v3 line, ARGUS as currency1. $0.001791 a token.
const ARGUS_SQRT = 1872089146275842376426969219746870234n;
const ARGUS_USD_X18 = 1791043429016021220446n;

/// An ERC-20 no Portal on this pad launched, so nothing can price it.
const STRANGER = "0x5723a9e00000000000000000000000000000000a" as Address;

/// THREE LAUNCHES ON #6 WITH IDENTICAL POOL STATE AND DIFFERENT QUOTES, which
/// is what makes the composition visible: same sqrt, same supply, same
/// decimals, and the only thing that differs is what the pool is priced in.
const T_USDC = "0x7a70000000000000000000000000000000000001" as Address;
const T_ARGUS = "0x7a70000000000000000000000000000000000002" as Address;
const T_BAD = "0x7a70000000000000000000000000000000000003" as Address;
const HOOKS: Record<string, Address> = {
  [T_USDC]: "0x0000000000000000000000000000000000002041",
  [T_ARGUS]: "0x0000000000000000000000000000000000002042",
  [T_BAD]: "0x0000000000000000000000000000000000002043",
};
const QUOTES: Record<string, Address> = {[T_USDC]: USDC_6, [T_ARGUS]: ARGUS, [T_BAD]: STRANGER};
const SQRT = 6490342711844463592431602400n;
const SUPPLY = 10n ** 27n;

/// The RAW reading: quote base units per whole token at 1e18. For the
/// USDC-quoted row that IS the dollar price. For the ARGUS-quoted row it is
/// 0.0067 ARGUS, and reading it as dollars is exactly the defect being removed.
const RAW_X18 = quoteRawPerTokenX18(SQRT, true, 18);
/// The composed reading for the ARGUS row: 0.0067 ARGUS at $0.001791.
const COMPOSED_X18 = 12019383945405598039n;

/// The all-zero struct a Portal answers for a token it never launched. A real
/// "no", and distinct from a revert.
const ZERO_LEGACY = [ZERO, 0, 0, false, false, ZERO, ZERO, ZERO, ZERO, 0n];

type Call = {address: Address; abi: unknown; functionName: string; args?: readonly unknown[]};

/// Whether the caller asked for the LEGACY ten-output `launches`, told from the
/// bonded ten by its third output. The four shapes share a name.
function legacyAsked(abi: unknown): boolean {
  const fn = (abi as Abi).find((e) => e.type === "function" && e.name === "launches");
  const outs = fn && "outputs" in fn ? fn.outputs : [];
  return outs.length === 10 && outs[2]?.type === "int24";
}

/// Enough of Arc to drive one whole board read. Answers by function name, since
/// every phase of the walk asks a different set and the reader never sees the
/// phases themselves.
function boardChain() {
  const fail = {status: "failure" as const, error: new Error("execution reverted")};
  const ok = (result: unknown) => ({status: "success" as const, result});
  const byId = new Map<string, bigint>();
  for (const t of [T_USDC, T_ARGUS, T_BAD]) {
    byId.set(
      poolIdFor(t, {
        fee: V4_POOL_FEE,
        tickSpacing: V4_TICK_SPACING,
        hooks: HOOKS[t],
        quote: QUOTES[t],
      }).id.toLowerCase(),
      SQRT
    );
  }
  const reader = {
    async multicall({contracts}: {contracts: readonly Call[]}) {
      return contracts.map((c) => {
        const at = c.address.toLowerCase();
        const arg = String(c.args?.[0] ?? "").toLowerCase();
        switch (c.functionName) {
          case "tokenCount":
            return at === P6 ? ok(3n) : at === P1 ? ok(1n) : fail;
          // Exists on the hooked Portals and on neither of the older ones, so
          // it is the board's own discriminator for the launch shape.
          case "splitterImpl":
            return at === P6 ? ok(SPLITTER) : fail;
          case "LAUNCH_STRUCT_WORDS":
            return at === P6 ? ok(11) : fail;
          case "registry":
            return fail;
          case "allTokens":
            return at === P1 ? ok(ARGUS) : ok([T_USDC, T_ARGUS, T_BAD][Number(c.args?.[0])]);
          case "launches": {
            if (arg === ARGUS) {
              if (at !== P1) return ok(ZERO_LEGACY);
              return legacyAsked(c.abi)
                ? ok([CREATOR, 403_400, 372_200, false, true, ARGUS_POOL, CREATOR, ZERO, LOCKER, 6978n])
                : fail;
            }
            if (at !== P6 || !QUOTES[arg]) return ok(ZERO_LEGACY);
            // #6's eleven words: the bonded ten, then the quote.
            return ok([
              CREATOR, -52_200, true, LOCKER, HOOKS[arg], SPLITTER, 100, 100, 262n, -23_400,
              QUOTES[arg],
            ]);
          }
          case "decimals":
            return ok(18);
          case "symbol":
            return ok(at === ARGUS ? "ARGUS" : "TKN");
          case "name":
            return ok("Token");
          case "totalSupply":
            return ok(SUPPLY);
          case "slot0":
            return at === ARGUS_POOL ? ok([ARGUS_SQRT, 339_576, 0, 1, 1, 0, true]) : fail;
          case "getSlot0":
            // A pool id built from the wrong quote names a pool nobody opened,
            // and on chain that reads zero rather than failing.
            return ok([byId.get(arg) ?? 0n, -50_043, 0, 10_000]);
          // Ordinary absences on this pad: an older token has no logo() and the
          // hooked line has no currentTaxes().
          default:
            return fail;
        }
      });
    },
    async readContract() {
      throw new Error("the board reads everything through multicall");
    },
  };
  return reader as never;
}

describe("the board, across quotes", () => {
  const read = async () => readBoardWith(boardChain(), [P6, P1], {maxRows: null});

  it("🔴 prices an ARGUS-quoted launch by composing, not by reading its ratio as dollars", async () => {
    const board = await read();
    const row = board?.entries.find((e) => e.address.toLowerCase() === T_ARGUS);
    assert.ok(row, "the ARGUS-quoted launch is on the board at all, which it was not before");
    assert.equal(row.quoteAsset.toLowerCase(), ARGUS.toLowerCase());
    assert.equal(row.priceUsdc6X18, COMPOSED_X18.toString());
    assert.equal(row.marketCapUsdc6, "12019383945", "$12,019.38");
    // The reading it would have had if the quote were assumed to be USDC. It is
    // the same pool state as the USDC row below, and the two must NOT agree.
    assert.notEqual(row.priceUsdc6X18, RAW_X18.toString());
  });

  it("leaves a USDC launch exactly as it was, from identical pool state", async () => {
    const board = await read();
    const row = board?.entries.find((e) => e.address.toLowerCase() === T_USDC);
    assert.ok(row);
    assert.equal(row.quoteAsset.toLowerCase(), USDC_6.toLowerCase());
    // The raw ratio, untouched: for Arc USDC the composition is the identity.
    assert.equal(row.priceUsdc6X18, RAW_X18.toString());
  });

  it("prices the quote's OWN launch the way it always did", async () => {
    // ARGUS is a v3 launch quoted in USDC. It is a row like any other, and the
    // price the board gives it is the same one the composition above used.
    const board = await read();
    const row = board?.entries.find((e) => e.address.toLowerCase() === ARGUS);
    assert.ok(row);
    assert.equal(row.priceUsdc6X18, ARGUS_USD_X18.toString());
  });

  it("🔴 keeps a launch whose quote cannot be priced OUT of the rows and IN the count", async () => {
    const board = await read();
    assert.ok(board);
    assert.deepEqual(
      board.unpriced.map((a) => a.toLowerCase()),
      [T_BAD],
      "a quote no Portal launched has no dollar price, and inventing one is the defect"
    );
    assert.ok(!board.entries.some((e) => e.address.toLowerCase() === T_BAD));
  });

  it("🔴 loses nothing: reported equals entries plus unpriced plus omitted", async () => {
    const board = await read();
    assert.ok(board);
    assert.equal(board.reported, 4, "three launches on #6 and one on #1");
    assert.equal(board.entries.length, 3);
    assert.equal(board.unpriced.length, 1);
    assert.equal(board.omitted, 0, "nothing failed, so nothing may land here");
    assert.equal(board.reported, board.entries.length + board.unpriced.length + board.omitted);
    assert.deepEqual(board.unreadable, []);
  });

  it("names each unpriced launch once, so a count cannot double it", async () => {
    const board = await read();
    assert.equal(new Set(board?.unpriced.map((a) => a.toLowerCase())).size, board?.unpriced.length);
  });
});
