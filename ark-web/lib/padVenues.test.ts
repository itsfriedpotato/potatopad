/// Tests for the two ways a two-version pad silently under-reports itself.
///
/// WHY THIS FILE EXISTS. Both failures it guards are SILENT: neither throws,
/// neither logs, and both produce a number that is real, smaller than the truth,
/// and rendered with exactly the confidence of a correct one. That is the shape
/// this pad has already shipped twice - a keeper pointed at a retired pad doing
/// nothing, and a hooked launch invisible on the board - and it is the shape a
/// typecheck and a 200 both pass.
///
///   1. A LAUNCH ON THE WRONG LINE. `lib/board.ts` has no pool ADDRESS to put on
///      a v4 row, so it writes the zero address, and a filter that reads a zero
///      address as "not a pool" drops the whole hooked line out of every total
///      without erroring. What separates the two lines here is `poolId`, which
///      the board fills in only for the hooked one; the older discriminator -
///      telling a nine-word `launches` from a ten-word one, where viem's
///      positional decode makes "whichever decodes" the bug rather than the
///      test - now lives in board.ts and is asserted there.
///
///   2. A SWAP READ ON THE WRONG SIDE. Every v4 log on Arc is emitted by one
///      shared PoolManager, so keying orientation on `log.address` gives every
///      hooked pool the SAME side of the book. With one hooked launch that looks
///      correct; the second launch that sorts the other side of USDC - 40.2% of
///      pools on this chain, measured in lib/v4.ts - starts summing token units
///      as though they were dollars.
///
/// NOTHING HERE OPENS A SOCKET, but the v4 payload is not invented. It is a
/// real `Swap` log from JOAN's pool, taken verbatim out of `eth_getLogs`
/// against Arc on 2026-09-07, topics and all. A hand-written
/// payload can only prove the decoder is self-consistent; these prove it agrees
/// with the chain, which is the only claim worth making about a decoder.
import assert from "node:assert/strict";
import {describe, it} from "node:test";
import type {Address} from "viem";

import {decodeV4Page, padFigures, type PadStats} from "./padStats.js";
import {canBond, graduationFrom, venuesFrom} from "./padVenues.js";

const ZERO = "0x0000000000000000000000000000000000000000" as Address;

/// The live three-Portal list, in the roles they actually hold.
const HOOKED = "0x7A17Ab0106C46C0be30623F3EB7F299CC0058338" as Address;
const OLD_A = "0xBed9880A0ba12722ba4b8791c0B6F8c74338246C" as Address;
const OLD_B = "0x0F1C7Cb26D6cD36BD4189E41947658b39437587A" as Address;

const JOAN = "0x247D016816e4CCBb2f7C4D510843c6a3B1dD8Ef7" as Address;
const ARGUS = "0xeCe5cA8bf9220718E5727754026757512212cb3c" as Address;
const ARGUS_POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02" as Address;

const JOAN_HOOK = "0x586824bFF783d6e27122C155295A890f223b2044" as Address;
/// The id the Portal itself returns for JOAN, verified against the chain.
const JOAN_POOL_ID = "0x9dda2914b122c5761b3ae2f884726a24c743152cbd350ea2c7c2768b6616dc37";
/// A second hooked pool, standing in for the launch that sorts the other way.
const OTHER_POOL_ID = "0x1111111111111111111111111111111111111111111111111111111111111111";

/// Arc's one PoolManager. It is the address on EVERY v4 log below, which is
/// exactly why it cannot be what a venue is keyed on.
const POOL_MANAGER = "0x8366a39cc670b4001a1121b8f6a443a643e40951";
const V4_SWAP = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";

/// One real swap out of JOAN's pool. `amount0` is JOAN (positive: entering the
/// pool, so somebody sold) and `amount1` is USDC at 6dp (negative: leaving it).
/// Both amounts are `int128` SIGN EXTENDED across a full word, which is the trap
/// the decoder exists for.
const REAL_SWAP_1 = {
  address: POOL_MANAGER,
  topics: [V4_SWAP, JOAN_POOL_ID, "0x0000000000000000000000004fca4a51ab4f23a7447b3284fbd7d73289a89fb1"],
  // Six words: amount0 (JOAN entering the pool), amount1 (USDC leaving it),
  // sqrtPriceX96, liquidity, tick, fee. The two amounts are int128s SIGN
  // EXTENDED across a full word, which is the trap the decoder exists for.
  data:
    "0x00000000000000000000000000000000000000000000a7312c5595ce26094bdb" +
    "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe1c9a0" +
    "000000000000000000000000000000000000000000000006c52408c30958561d" +
    "00000000000000000000000000000000000000000000000015dba887cc46b791" +
    "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffff9d077" +
    "0000000000000000000000000000000000000000000000000000000000002710",
  blockNumber: "0x12c3615",
  blockTimestamp: "0x6a9f0696",
};

/// What the first two words hold, written as the hex the payload above actually
/// carries rather than as decimals a reader would have to take on trust.
const AMOUNT0 = 0xa7312c5595ce26094bdbn;
const AMOUNT1 = -0x1e3660n; // $1.979488 of USDC leaving the pool, at 6dp.

describe("decoding a page of v4 Swap logs", () => {
  const joanIsToken0 = (id: string) => (id === JOAN_POOL_ID ? false : undefined);

  it("takes the USDC side of a real Arc swap and keeps its sign", () => {
    const out = decodeV4Page([REAL_SWAP_1], joanIsToken0);
    const swaps = out.get(JOAN_POOL_ID);
    assert.ok(swaps);
    assert.equal(swaps.length, 1);
    // JOAN is token0, so USDC is amount1 - and it is NEGATIVE, because this
    // trade took dollars out of the pool. The sign survives the decode; only
    // the fold takes a magnitude.
    assert.equal(swaps[0].usdc6, AMOUNT1);
    assert.ok(swaps[0].usdc6 < 0n);
  });

  it("would carry 3.4e38 if the negative leg were read unsigned", () => {
    // The int128 equivalent of the 1.16e77 that `toInt256` exists for on the
    // older line. This asserts the magnitude is a dollar figure and not a
    // cosmological one, which is the only symptom the bug has.
    const out = decodeV4Page([REAL_SWAP_1], joanIsToken0);
    const v = out.get(JOAN_POOL_ID)![0].usdc6;
    const mag = v < 0n ? -v : v;
    assert.ok(mag < 10n ** 12n, `expected a dollar amount, got ${mag}`);
  });

  it("carries the log's own timestamp, which is what makes the day buckets exact", () => {
    const out = decodeV4Page([REAL_SWAP_1], joanIsToken0);
    assert.equal(out.get(JOAN_POOL_ID)![0].tsSec, 0x6a9f0696);
    assert.equal(out.get(JOAN_POOL_ID)![0].block, 0x12c3615);
  });

  it("keys the venue on the POOL ID, because every v4 log shares one address", () => {
    // 🔴 THE TEST THIS FILE WAS WRITTEN FOR. Both logs come from the
    // PoolManager, so an address-keyed lookup - which is what the v3 decoder
    // does, correctly, for pools that ARE addresses - hands both pools the same
    // orientation. Here the two pools sort OPPOSITE ways, so one of them would
    // have its JOAN-sized token leg summed as dollars.
    const other = {...REAL_SWAP_1, topics: [V4_SWAP, OTHER_POOL_ID, REAL_SWAP_1.topics[2]]};
    const out = decodeV4Page([REAL_SWAP_1, other], (id) =>
      id === JOAN_POOL_ID ? false : id === OTHER_POOL_ID ? true : undefined
    );
    // amount1 for the pool where USDC is token1...
    assert.equal(out.get(JOAN_POOL_ID)![0].usdc6, AMOUNT1);
    // ...and amount0 for the pool where USDC is token0. Different words out of
    // the same bytes, which is exactly what one shared address cannot express.
    assert.equal(out.get(OTHER_POOL_ID)![0].usdc6, AMOUNT0);
  });

  it("drops a log for a pool the caller did not ask about", () => {
    // The node filters by topic, so this is the filter restated over the answer:
    // a proxy that ignored the topics would hand back every v4 swap on Arc, and
    // these totals are about the pad rather than about the chain.
    const stranger = {...REAL_SWAP_1, topics: [V4_SWAP, OTHER_POOL_ID, REAL_SWAP_1.topics[2]]};
    const out = decodeV4Page([stranger], joanIsToken0);
    assert.equal(out.size, 0);
  });

  it("drops an event that is not a v4 Swap, whatever address it came from", () => {
    // topic0 is unauthenticated. Any contract may emit any topic carrying any
    // payload, and the PoolManager itself emits several other events.
    const notASwap = {
      ...REAL_SWAP_1,
      topics: ["0x" + "ab".repeat(32), JOAN_POOL_ID, REAL_SWAP_1.topics[2]],
    };
    assert.equal(decodeV4Page([notASwap], joanIsToken0).size, 0);
  });

  it("drops two same-signed amounts, which cannot be a real swap", () => {
    const bogus = {
      ...REAL_SWAP_1,
      data: "0x" + "0".repeat(62) + "0a" + "0".repeat(62) + "0a" + "0".repeat(64 * 4),
    };
    assert.equal(decodeV4Page([bogus], joanIsToken0).size, 0);
  });

  it("drops a swap with no dollar leg rather than counting it as an event", () => {
    // A pool's own internal move is not a trade, and counting it would inflate
    // the swap count without moving the volume.
    const noUsdc = {
      ...REAL_SWAP_1,
      data: "0x" + "0".repeat(62) + "0a" + "0".repeat(64) + "0".repeat(64 * 4),
    };
    assert.equal(decodeV4Page([noUsdc], joanIsToken0).size, 0);
  });
});

/* -------------------------------------------------------------------------- */
/* Which line a launch is on                                                   */
/* -------------------------------------------------------------------------- */

/// The live shape of a hooked row as `lib/board.ts` hands it over: a ZERO POOL
/// ADDRESS, because there is no pool contract to name, and a real pool id. The
/// zero address is the thing that used to make this row vanish.
///
/// `bondTick` IS NULL BECAUSE JOAN IS ON THE FIRST HOOKED PORTAL, which records
/// no milestone anywhere on chain. That is the one hooked shape that still
/// cannot bond, and it is why `canBond` reads the tick rather than the line.
const joanRow = {
  address: JOAN,
  pool: ZERO as Address,
  poolId: JOAN_POOL_ID as `0x${string}`,
  priceUsdc6X18: "1420000000",
  bondTick: null,
};

/// A hooked row from a BONDED Portal: same shape as JOAN's, with a milestone.
///
/// POTATO's address and hook are the live ones - it is the launch that made the
/// board's hero and /stats disagree, having crossed $45k and latched `bonded()`
/// on its hook inside that swap. The pool id here is a STAND-IN, like
/// OTHER_POOL_ID above: nothing in this file hashes a pool key, and the id is
/// only ever used as a map key.
const POTATO = "0x333a07961b50924056B15477b409a9Ae774e1Ed7" as Address;
const POTATO_POOL_ID = "0x2222222222222222222222222222222222222222222222222222222222222222";
const potatoRow = {
  address: POTATO,
  pool: ZERO as Address,
  poolId: POTATO_POOL_ID as `0x${string}`,
  priceUsdc6X18: "44000000000",
  /// Portal #4 records `tickBond` as word 9 of the launch record.
  bondTick: -276_300,
};

/// An older-line row: a real pool contract and no pool id.
const argusRow = {
  address: ARGUS,
  pool: ARGUS_POOL,
  poolId: null,
  priceUsdc6X18: "9100000000",
  /// The v3 record always carries one. Never read for a v3 row - that line can
  /// always bond - but the type is one shape for both lines.
  bondTick: -372_200,
};

describe("sorting launches onto their lines", () => {
  it("puts the hooked launch on the id the board PRICED it through", async () => {
    const out = venuesFrom([joanRow, argusRow]);
    assert.equal(out.kind, "resolved");
    if (out.kind !== "resolved") return;
    // Not an id this file hashed for itself. Walking a different id from the one
    // the market cap was read off would let two figures on one page describe two
    // different pools, which no label could state honestly.
    assert.deepEqual(out.byToken.get(JOAN.toLowerCase()), {
      kind: "v4",
      poolId: JOAN_POOL_ID,
      bondTick: null,
    });
  });

  it("leaves the older line on its own pool address: summed, not replaced", async () => {
    const out = venuesFrom([joanRow, argusRow]);
    if (out.kind !== "resolved") return assert.fail("unreadable");
    assert.deepEqual(out.byToken.get(ARGUS.toLowerCase()), {kind: "v3", pool: ARGUS_POOL});
    assert.equal(out.byToken.size, 2);
  });

  it("does not read a hooked row's ZERO POOL as 'no pool'", async () => {
    // 🔴 THE REGRESSION THIS FILE EXISTS FOR. Every hooked row carries the zero
    // address in `pool`, and reading that as "nothing to walk" is precisely how
    // $1,755.50 across 32 swaps went missing from a page of totals. The id
    // decides, and it is checked before the address is ever looked at.
    const out = venuesFrom([joanRow]);
    if (out.kind !== "resolved") return assert.fail("unreadable");
    assert.equal(out.byToken.get(JOAN.toLowerCase())?.kind, "v4");
  });

  it("calls an older launch with no pool `none`, which is not a failure", async () => {
    // That record permits a zero pool. Such a launch has nothing to walk and
    // contributes no swaps, which is a fact about it rather than a read that did
    // not happen - so it must not take the page's figures down.
    const out = venuesFrom([{...argusRow, pool: ZERO as Address}]);
    if (out.kind !== "resolved") return assert.fail("unreadable");
    assert.deepEqual(out.byToken.get(ARGUS.toLowerCase()), {kind: "none"});
  });

  it("is UNREADABLE, never partial, when a hooked pool has no price", async () => {
    // A pool id built on a fee or tick spacing that has drifted is a well-formed
    // bytes32 naming nothing, and `eth_getLogs` answers for it with an empty
    // array and no error. The price is the only free evidence that the id names
    // a real pool, because an Argus launch initializes its pool in the launch
    // transaction and can never legitimately read as unpriced.
    const out = venuesFrom([{...joanRow, priceUsdc6X18: "0"}, argusRow]);
    assert.equal(out.kind, "unreadable");
  });

  it("does not apply that test to the older line, which is walked by address", async () => {
    // A v3 pool's address is a fact from the launch record, not something
    // derived, so an unpriced v3 row is a token nobody wants rather than a pool
    // that does not exist. Refusing the whole page over it would be refusing to
    // report on a pad because one launch went to zero.
    const out = venuesFrom([{...argusRow, priceUsdc6X18: "0"}]);
    assert.equal(out.kind, "resolved");
  });

  it("resolves an empty board to an empty map, not to a failure", async () => {
    const out = venuesFrom([]);
    assert.equal(out.kind, "resolved");
    if (out.kind !== "resolved") return;
    assert.equal(out.byToken.size, 0);
  });
});

describe("which launches can graduate at all", () => {
  it("is a property of the LINE AND of the milestone, not of the line alone", () => {
    // 🔴 THIS TEST ASSERTED THE OPPOSITE UNTIL 2026-09-11, and the claim it
    // encoded - "no hooked launch can bond" - was true of the FIRST hooked
    // Portal and of nothing since. Portals #4, #5 and #6 record a `tickBond`
    // per launch and their hooks latch `bonded()` inside the swap that crosses
    // it, so those launches both can bond and do.
    assert.equal(canBond({kind: "v3", pool: ARGUS_POOL}), true);
    assert.equal(canBond({kind: "v4", poolId: POTATO_POOL_ID, bondTick: -276_300}), true);
    // The first hooked Portal: no milestone anywhere on chain, so nothing to
    // latch and nothing to be a denominator of.
    assert.equal(canBond({kind: "v4", poolId: JOAN_POOL_ID, bondTick: null}), false);
    assert.equal(canBond({kind: "none"}), false);
  });

  it("reads the tick's PRESENCE, so a milestone at tick zero still counts", () => {
    // Zero is a real tick and null is the absence of one. Folding the two
    // together is the same mistake `boardingBps` exists to avoid, pointed at a
    // different field.
    assert.equal(canBond({kind: "v4", poolId: POTATO_POOL_ID, bondTick: 0}), true);
  });
});

/// The pair of figures the board's hero and /stats both print.
///
/// 🔴 THE DEFECT THESE EXIST FOR WAS VISIBLE ON ONE PAGE LOAD: the hero read
/// GRADUATED 3 and /stats read GRADUATED 2, because each folded its own count.
/// The hero counted every row with the flag set, including launches that could
/// never bond; /stats counted only the v3 line and so refused to count POTATO,
/// whose hook says it already had. Neither was defensible.
describe("counting the pad's graduations", () => {
  const bonded = <T extends object>(r: T) => ({...r, graduated: true});
  const unbonded = <T extends object>(r: T) => ({...r, graduated: false});

  it("counts a hooked launch whose HOOK says it has bonded", () => {
    const g = graduationFrom([bonded(potatoRow), unbonded(joanRow), bonded(argusRow)]);
    assert.equal(g.graduated, 2, "the hooked launch its hook has latched is missing");
    assert.equal(g.bondable, 2);
  });

  it("leaves a milestone-less hooked launch out of BOTH figures", () => {
    // Counting JOAN in the denominator is how "1 of 2" gets printed for a pad
    // where only one launch was ever eligible.
    const g = graduationFrom([unbonded(joanRow), bonded(argusRow)]);
    assert.equal(g.graduated, 1);
    assert.equal(g.bondable, 1);
    // And it cannot enter the numerator by carrying a flag it should not have.
    assert.deepEqual(graduationFrom([bonded(joanRow)]), {graduated: 0, bondable: 0});
  });

  it("NULLS both figures when a launch could not be classified", () => {
    // An unpriced hooked row means its pool id names nothing, so `venuesFrom`
    // fails whole rather than returning a map one launch short. A count that
    // dropped that row would be smaller than the truth and would render with
    // exactly the confidence of a correct one.
    const g = graduationFrom([bonded({...potatoRow, priceUsdc6X18: "0"}), bonded(argusRow)]);
    assert.deepEqual(g, {graduated: null, bondable: null});
  });

  it("gives the hero and /stats the same answer, which is the whole point", () => {
    // The two surfaces, run side by side off one board. The hero renders the
    // count directly; /stats renders it through `padFigures`. The other half of
    // the guarantee - that app/page.tsx still CALLS this - is asserted off the
    // source in lib/pages.test.ts, because no unit test can see a JSX file's
    // arithmetic.
    const rows = [bonded(potatoRow), unbonded(joanRow), bonded(argusRow)];
    const g = graduationFrom(rows);
    const hero = g.graduated === null ? "-" : String(g.graduated);

    const zero: PadStats = {
      tokensLaunched: rows.length,
      unpricedLaunches: 0,
      altQuotedLaunches: 0,
      graduated: g.graduated,
      bondable: g.bondable,
      marketCapUsdc6: 0n,
      liquidityUsdc6V3Only: 0n,
      burnedValueUsdc6: 0n,
      burnedByToken: [],
      daily: [],
      window: null,
      allTime: null,
      windowHours: 24,
    };
    const figure = padFigures(zero).find((f) => f.label === "Graduated");
    assert.equal(hero, figure?.known);
    assert.equal(hero, "2");
    // The denominator is the bondable set and never the launch count: three
    // launched, two that could ever bond.
    assert.match(figure?.hint ?? "", /Of 2 with a milestone to reach/);
    assert.ok(!/Of 3\b/.test(figure?.hint ?? ""), `hint counts every launch: ${figure?.hint}`);
  });

  it("shows an empty board as zero of zero, never as unreadable", () => {
    assert.deepEqual(graduationFrom([]), {graduated: 0, bondable: 0});
  });
});
