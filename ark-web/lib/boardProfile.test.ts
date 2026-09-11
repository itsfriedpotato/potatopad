/// Tests for the two things a PROFILE needs out of the board and a board does
/// not need itself: who launched a row, and every row rather than the newest 60.
///
/// WHY THIS FILE EXISTS SEPARATELY. `board.test.ts` covers the pure derivations
/// the board renders - which stage a curve is at, who wears the crown -
/// and `portals.test.ts` covers the multi-Portal read. Neither covers the
/// question a profile asks, which is the one that goes wrong quietly: "what did
/// this address launch" answered off a capped board is not a short answer, it is
/// a false one, and it gets falser as the pad grows. Nothing on screen would say
/// so, because a list of 60 real launches looks exactly like a complete list.
///
/// NOTHING HERE OPENS A SOCKET. The cap is unreachable from a live read - the
/// pad has fewer than 60 launches today, so the capped and uncapped reads return
/// the same thing and will keep doing so right up until the day the difference
/// starts costing somebody their oldest coin.
import assert from "node:assert/strict";
import {describe, it} from "node:test";
import {getAddress, type Address} from "viem";

import {creatorOf, launchesBy, readBoardWith, MAX_ROWS, type BoardReader} from "./board.js";

const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const PORTAL = "0x0f1c7cb26d6cd36bd4189e41947658b39437587a" as Address;
const POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02" as Address;
const PROCESSOR = "0x10c4e510c4e510c4e510c4e510c4e510c4e510c4" as Address;

/// Two creators, so "this address launched some of these" is distinguishable
/// from "this address launched all of them" - a filter that returns everything
/// passes the first reading and fails the second.
const ALICE = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4" as Address;
const BOB = "0x0069cb6f70e2f848405f4483f232274c720ce6f9" as Address;

/// A LEGACY ten-word launch record, positionally: creator 0, tickStart 1,
/// tickBond 2, tokenIsToken0 3, bonded 4, pool 5, processor 6, tracker 7,
/// locker 8, positionId 9.
///
/// The creator is CHECKSUMMED, because that is what viem hands back from a
/// decode and it is the whole reason `launchesBy` compares case-insensitively.
/// A record built with a lowercase creator would let a `===` comparison pass.
const record = (creator: Address) =>
  [getAddress(creator), -100, 100, false, false, POOL, PROCESSOR, ZERO, PROCESSOR, 1n] as const;

/// Token n's address, so a row can be identified by its launch index.
const tokenAt = (index: bigint): Address =>
  `0x${(index + 1n).toString(16).padStart(40, "0")}` as Address;

/// ALICE launched the even indices, BOB the odd ones.
const creatorAt = (token: Address) => (BigInt(token) % 2n === 1n ? ALICE : BOB);

/// How many of the launches at indices [from, to) are ALICE's.
///
/// DERIVED FROM THE FIXTURE rather than written out as a number. `MAX_ROWS / 2`
/// is the same figure today and it is right by coincidence twice over: it needs
/// the cap to be even AND the taken window to split evenly between the two
/// creators. Either assumption breaking would fail the assertion below for a
/// reason that has nothing to do with the thing it guards.
function aliceIn(from: bigint, to: bigint): number {
  let n = 0;
  for (let i = from; i < to; i++) {
    if (creatorAt(tokenAt(i)).toLowerCase() === ALICE.toLowerCase()) n++;
  }
  return n;
}

/// One HOOKLESS Portal with `count` launches on it, and every per-token read
/// answering.
///
/// Deliberately thinner than `portals.test.ts`'s reader, which models Portals
/// that fail, Portals of the wrong shape and the three-shape probe. That file
/// owns those cases; duplicating them here would be two doubles to keep in step
/// with one implementation. This one answers everything UNLESS `failRow` names
/// a launch, so a row that is missing below is missing because of the CAP,
/// except in the one test that asks for a row to fail on purpose.
function reader(
  count: bigint,
  {
    onMulticall,
    throwFromPhase,
    /// One launch index whose `name()` does not answer, so that ONE ROW fails
    /// to build while every Portal and every other row is fine. That is the
    /// shortfall a cap cannot explain and `unreadable` never reports, because
    /// no Portal failed.
    failRow,
  }: {onMulticall?: () => void; throwFromPhase?: number; failRow?: bigint} = {},
): BoardReader {
  type Call = {address: Address; functionName: string; args?: readonly unknown[]};
  const ok = (result: unknown) => ({status: "success", result});
  let phase = -1;
  const impl = {
    async multicall({contracts}: {contracts: readonly Call[]}) {
      onMulticall?.();
      phase += 1;
      // A whole REQUEST refused, not one entry failing - which is the shape of
      // an oversized batch and is what the uncapped read can provoke.
      if (throwFromPhase !== undefined && phase >= throwFromPhase) {
        throw new Error("the node refused the batch");
      }
      return contracts.map((c) => {
        switch (c.functionName) {
          case "tokenCount":
            return ok(count);
          // Both probes revert on a hookless Portal, which is what makes the
          // board read the ten-output legacy shape. A double that answered
          // either would send every row down a decode that reads different
          // fields out of the same words - see the notes in portals.test.ts.
          case "splitterImpl":
          case "LAUNCH_STRUCT_WORDS":
            return {status: "failure", error: new Error("function does not exist")};
          case "allTokens":
            return ok(tokenAt(c.args?.[0] as bigint));
          case "launches":
            return ok(record(creatorAt(c.args?.[0] as Address)));
          case "name":
            // A ROW read that fails without the PORTAL failing. `readBoardWith`
            // drops such a row, which is right, and used to drop it in silence,
            // which is what `omitted` now reports.
            return failRow !== undefined &&
              c.address.toLowerCase() === tokenAt(failRow).toLowerCase()
              ? {status: "failure", error: new Error("name() did not answer")}
              : ok("Token");
          case "symbol":
            return ok("TKN");
          case "decimals":
            return ok(18);
          case "totalSupply":
            return ok(1_000_000_000n * 10n ** 18n);
          case "slot0":
            return ok([79228162514264337593543950336n, 0, 0, 0, 0, 0, true]);
          case "logo":
            return ok("");
          case "currentTaxes":
            return ok([100, 100]);
          case "creatorBps":
            return ok(10_000);
          case "dividendBps":
          case "burnBps":
            return ok(0);
          default:
            return {status: "failure", error: new Error(`unexpected read: ${c.functionName}`)};
        }
      });
    },
    async readContract(args: {functionName: string}) {
      throw new Error(
        `readContract(${args.functionName}) - the board batches every read into a ` +
          "multicall by phase, and the creator must ride the record that phase already " +
          "fetched. A per-token read here is the regression this throw exists to catch.",
      );
    },
  };
  // viem's client types are generic over the ABI at every call site, which a
  // hand-written fake cannot satisfy without re-deriving them.
  return impl as unknown as BoardReader;
}

describe("creatorOf", () => {
  it("reads word 0, which is the creator in all three launch shapes", () => {
    // The legacy, hooked and bonded records agree about nothing else - ten words
    // against nine, `locker` at 8 against 3 - so a caller that wants the creator
    // must not have to know which line answered.
    assert.equal(creatorOf(record(ALICE)), getAddress(ALICE));
    // The nine-word hooked shape: creator, tickStart, tokenIsToken0, locker, ...
    assert.equal(creatorOf([getAddress(BOB), -100, false, PROCESSOR]), getAddress(BOB));
  });

  it("answers null for a zero creator rather than naming 0x0 as the launcher", () => {
    // A Portal returns an all-zero struct for a token it never launched, so a
    // zero here is not a creator - it is the absence of a claim. Reported as an
    // address it would attribute the launch to the burn-adjacent zero address,
    // and a profile filtering on it would print a confident, wrong page.
    assert.equal(creatorOf(record(ZERO)), null);
    assert.notEqual(creatorOf(record(ZERO)), ZERO);
  });

  it("answers null when word 0 is not an address at all, instead of throwing", () => {
    // A mis-decoded record puts whatever landed in slot 0 here: the hooked shape
    // read as the legacy one yields a bool, a tick, a bigint. The board decodes
    // inside a forEach over every launch on the site, so a throw here is an
    // empty page rather than one missing field - which is exactly how a
    // mis-shaped Portal took the whole board down once already.
    assert.equal(creatorOf([true, -100, 100]), null);
    assert.equal(creatorOf([-405_400, 0]), null);
    assert.equal(creatorOf(["0xnot-an-address"]), null);
    assert.equal(creatorOf([]), null);
    assert.equal(creatorOf(null), null);
    assert.equal(creatorOf(undefined), null);
  });
});

describe("the creator on a board row", () => {
  it("carries the creator without costing a single extra call", async () => {
    // THE COST CLAIM THE FIELD RESTS ON. The record was already fetched for
    // every launch, in a phase that was already running, and every branch
    // destructured straight past word 0. Four is the number of DEPENDENCY
    // phases - counts, addresses, launch records, per-token detail - and it must
    // not move because a field was exposed. `readContract` throws in the reader
    // above, so a per-token fan-out fails loudly rather than passing here at
    // nine eth_calls a token.
    let calls = 0;
    const board = await readBoardWith(reader(6n, {onMulticall: () => calls++}), [PORTAL]);
    assert.equal(calls, 4, "exposing the creator must not add a phase");
    assert.equal(board?.entries.length, 6, "premise: every row built");
    for (const e of board!.entries) {
      assert.equal(
        e.creator?.toLowerCase(),
        creatorAt(e.address).toLowerCase(),
        "each row must carry the creator from its OWN launch record",
      );
    }
  });
});

describe("the row cap, and the profile that must not inherit it", () => {
  const OVER_CAP = BigInt(MAX_ROWS) + 30n;

  it("still caps the board itself at MAX_ROWS by default", async () => {
    // The default is the thing this change must not move. The board re-reads
    // itself every 20 seconds in every open tab, and the last phase's payload is
    // ten reads per row.
    const board = await readBoardWith(reader(OVER_CAP), [PORTAL]);
    assert.equal(board?.entries.length, MAX_ROWS);
    // 🔴 THE CAP TRIMS THE LIST AND MUST NOT TRIM THE COUNT. `reported` is the
    // Portals' own `tokenCount`, so it states how many launches exist however
    // few rows were built, and `omitted` states the difference. Before these
    // existed, every page folding `entries.length` printed the cap as though it
    // were the pad, and /stats was six launches from doing it.
    assert.equal(board?.reported, Number(OVER_CAP));
    assert.equal(board?.omitted, Number(OVER_CAP) - MAX_ROWS, "it says how many it trimmed");
    assert.deepEqual(board?.unpriced, [], "the shortfall here is the cap, not a missing price");
  });

  it("drops the OLDEST launches, silently, which is what makes it wrong for a profile", async () => {
    // Rows are taken newest-index first, so it is index 0 - somebody's first
    // coin - that falls off. Nothing in the returned board says it happened:
    // `unreadable` is empty, because no Portal failed.
    const board = await readBoardWith(reader(OVER_CAP), [PORTAL]);
    const addresses = new Set(board?.entries.map((e) => e.address.toLowerCase()));
    assert.equal(addresses.has(tokenAt(0n).toLowerCase()), false);
    assert.deepEqual(board?.unreadable, [], "the cap is not reported as a failure anywhere");
  });

  it("returns every launch when the cap is lifted, and still costs four phases", async () => {
    // `null` and not a bigger number: a raised cap is the same silent loss moved
    // further out. The phase count is unchanged - what grows is each phase's
    // payload, which is the honest way to state what uncapping costs.
    let calls = 0;
    const board = await readBoardWith(reader(OVER_CAP, {onMulticall: () => calls++}), [PORTAL], {maxRows: null});
    assert.equal(board?.entries.length, Number(OVER_CAP));
    assert.equal(board?.reported, Number(OVER_CAP));
    assert.equal(board?.omitted, 0, "nothing trimmed and nothing failed, so nothing is missing");
    assert.equal(calls, 4);
    const addresses = new Set(board?.entries.map((e) => e.address.toLowerCase()));
    assert.equal(addresses.has(tokenAt(0n).toLowerCase()), true, "the oldest launch is back");
  });

  it("counts a launch whose own reads failed, and states that the list is short", async () => {
    // 🔴 A ROW CAN VANISH WITHOUT A CAP, AND THAT IS THE SECOND SILENT
    // SHORTFALL. `readBoardWith` drops a row whose name, supply or slot0 did
    // not answer - correctly, because it cannot be priced - and nothing said
    // so: `unreadable` stays empty, since no Portal failed. Uncapping /stats
    // would have traded one silent shortfall for this one.
    //
    // The COUNT must not move. The Portal still reports the launch, so how many
    // coins have launched is not in doubt; what cannot be stated is any total
    // summed over the rows, and `omitted` is what tells the caller to decline.
    const board = await readBoardWith(reader(6n, {failRow: 2n}), [PORTAL], {maxRows: null});
    assert.equal(board?.entries.length, 5, "premise: the row really is dropped");
    assert.equal(board?.reported, 6, "the launch exists and is still counted");
    assert.equal(board?.omitted, 1, "and the shortfall is stated rather than silent");
    assert.deepEqual(board?.unreadable, [], "no Portal failed here, one row did");
    assert.deepEqual(board?.unpriced, [], "it is a failure, not a launch without a price");
  });

  it("answers a profile differently depending on which board it was handed", async () => {
    // The bug in one assertion. ALICE launched half of these; asked over the
    // capped board she is missing the older half of her own coins, and the page
    // has no way to tell that from her simply not having launched them.
    const capped = await readBoardWith(reader(OVER_CAP), [PORTAL]);
    const whole = await readBoardWith(reader(OVER_CAP), [PORTAL], {maxRows: null});
    // Rows are taken newest index first, so the capped board holds the top
    // MAX_ROWS indices and nothing older.
    assert.equal(
      launchesBy(capped!.entries, ALICE).length,
      aliceIn(OVER_CAP - BigInt(MAX_ROWS), OVER_CAP),
    );
    assert.equal(launchesBy(whole!.entries, ALICE).length, aliceIn(0n, OVER_CAP));
    assert.ok(
      launchesBy(capped!.entries, ALICE).length < launchesBy(whole!.entries, ALICE).length,
      "premise: the cap actually hides some of ALICE's launches, or this proves nothing",
    );
  });

  it("lets a phase AFTER the first throw, which is why the uncapped entry point catches", async () => {
    // The premise `readAllLaunches` rests on, asserted rather than asserted-in-a-
    // docstring. Only the `tokenCount` phase of `readBoardWith` is inside a try;
    // the three that follow are bare awaits, so a refused batch rejects out of
    // the function instead of returning the `null` that means "we do not know".
    //
    // Unchanged for the board, deliberately - wrapping the shared path would
    // alter the failure semantics of a page this task must not touch - and it
    // matters more on the uncapped read, whose per-phase PAYLOAD is the thing
    // that grows with the row count. So `readAllLaunches` catches, and this is
    // the throw it is catching. It cannot be tested through that function
    // itself, which binds `publicClient()`.
    await assert.rejects(readBoardWith(reader(OVER_CAP, {throwFromPhase: 1}), [PORTAL], {maxRows: null}));
    await assert.rejects(readBoardWith(reader(OVER_CAP, {throwFromPhase: 1}), [PORTAL]));
    // The FIRST phase failing is the case that already had an answer, and it
    // must still be a value rather than a throw - otherwise the catch above
    // would be papering over a regression instead of a known gap.
    assert.equal(await readBoardWith(reader(OVER_CAP, {throwFromPhase: 0}), [PORTAL]), null);
  });
});

describe("launchesBy", () => {
  const row = (address: string, creator: Address | null) =>
    ({address, creator} as unknown as Parameters<typeof launchesBy>[0][number]);

  it("matches a checksummed record against a lowercase address", () => {
    // A launch record comes back checksummed and a URL segment does not, so a
    // `===` here renders as "this address has launched nothing" for a creator
    // looking at their own profile.
    const entries = [row("0xa", getAddress(ALICE)), row("0xb", getAddress(BOB))];
    assert.deepEqual(
      launchesBy(entries, ALICE.toLowerCase()).map((e) => e.address),
      ["0xa"],
    );
    assert.deepEqual(
      launchesBy(entries, getAddress(ALICE)).map((e) => e.address),
      ["0xa"],
    );
    assert.deepEqual(launchesBy(entries, `  ${ALICE.toUpperCase()} `).map((e) => e.address), ["0xa"]);
  });

  it("keeps the board's order rather than re-sorting into a false chronology", () => {
    // Newest Portal first, newest index first within a Portal - which the board
    // is explicit is NOT a global chronology. Sorting here would dress it up as
    // one.
    const entries = [
      row("0xnewest", getAddress(ALICE)),
      row("0xmiddle", getAddress(BOB)),
      row("0xoldest", getAddress(ALICE)),
    ];
    assert.deepEqual(
      launchesBy(entries, ALICE).map((e) => e.address),
      ["0xnewest", "0xoldest"],
    );
  });

  it("never attributes an unreadable creator to the zero address", () => {
    // The failure mode this guards. If a decode drifts, every affected row
    // carries a null creator - and a profile for 0x0, which is a real address
    // somebody can type, must not come back holding the whole pad.
    const entries = [row("0xa", null), row("0xb", null)];
    assert.deepEqual(launchesBy(entries, ZERO), []);
    assert.deepEqual(launchesBy(entries, ALICE), []);
  });

  it("returns nothing for an address that launched none of these rows", () => {
    const entries = [row("0xa", getAddress(BOB))];
    assert.deepEqual(launchesBy(entries, ALICE), []);
  });
});
