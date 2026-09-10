import {describe, it} from "node:test";
import assert from "node:assert/strict";
import {mkdirSync, mkdtempSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {foldBasis} from "./basis.js";
import {
  DEFAULT_FILL_DIR,
  basisFillsFrom,
  chooseFillDriver,
  fillDriverNote,
  fillKey,
  fillStoreFor,
  foldCashSeries,
  keeperHealth,
  normaliseFill,
  snapshotKey,
  STALE_BLOCKS,
  STALE_MS,
  utcDay,
  type CashSnapshot,
  type Fill,
  type KeeperHeartbeat,
  type TokenCheckpoint,
} from "./fills.js";

/*//////////////////////////////////////////////////////////////////////////
    THE STORE, AND THE ONE PROPERTY THE KEEPER RESTS ON

    A temporary directory is not a database and not a chain: every test here is
    a real round trip through the driver anyone can run with no credentials, and
    it finishes in milliseconds. The Supabase driver is not exercised, because
    reaching it means an account and a socket; what is pinned instead are the
    properties the INTERFACE demands of both.

    🔴 THE ONE THAT MATTERS IS IDEMPOTENCY. The keeper is explicitly expected to
    be killed and restarted, so it re-walks the window it died inside and writes
    every row in it a second time. If a re-write appends rather than upserting,
    the cost basis doubles and the position it reports is a number nobody paid.
    That failure raises nothing and looks like a large holding.
//////////////////////////////////////////////////////////////////////////*/

const ALICE = "0x7d613c6316ede9d257f3bf512777cb4ea4a6bee4";
const BOB = "0x1f9840a85d5af5bf1d1762f925bdaddc4201f984";
/// Two real launches, and $ARCASH deliberately: it is the one of the four
/// lib/trades.ts was verified against that sorts BELOW the quote asset, so it is
/// the one an inverted orientation changes the answer for.
const ARGUS = "0xece5ca8bf9220718e5727754026757512212cb3c";
const ARCASH = "0x0bffa97f774824e9da843699aedd2835cb1b8022";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "argus-fills-"));
}

function store(dir: string) {
  return fillStoreFor({driver: "file", dir, note: null});
}

function fill(over: Partial<Fill> = {}): Fill {
  return {
    address: ALICE,
    token: ARGUS,
    block: 19_900_000,
    txHash: "0x" + "ab".repeat(32),
    logIndex: 3,
    kind: "buy",
    qtyRaw: (100n * 10n ** 18n).toString(),
    usdc6: (60n * 1_000_000n).toString(),
    priceUsdc6X18: (600_000n * 10n ** 18n).toString(),
    source: "swap-v3",
    accountSource: "tx-sender",
    tsSec: 1_760_000_000,
    ...over,
  };
}

function checkpoint(over: Partial<TokenCheckpoint> = {}): TokenCheckpoint {
  return {
    token: ARGUS,
    fromBlock: 19_690_658,
    throughBlock: 19_990_000,
    sources: ["swap-v3"],
    fills: 12,
    unattributed: 0,
    protocolMoves: 0,
    updatedAt: new Date().toISOString(),
    ...over,
  };
}

function snapshot(over: Partial<CashSnapshot> = {}): CashSnapshot {
  return {
    address: ALICE,
    day: "2026-09-09",
    usdc6: (145n * 1_000_000n).toString(),
    block: 19_990_000,
    tsSec: 1_760_000_000,
    ...over,
  };
}

function heartbeat(over: Partial<KeeperHeartbeat> = {}): KeeperHeartbeat {
  return {
    lastRunStartedAt: "2026-09-09T12:00:00.000Z",
    lastRunFinishedAt: "2026-09-09T12:04:00.000Z",
    headBlock: 19_990_040,
    safeHeadBlock: 19_990_008,
    tokens: 4,
    errors: 0,
    lastSnapshotDay: "2026-09-09",
    snapshotWallets: 566,
    snapshotFailures: 0,
    driver: "file",
    ...over,
  };
}

describe("what identifies a fill", () => {
  it("🔴 puts the WALLET in the key, so one log can move two balances", () => {
    // A swap contributes one row, but a token transfer is one log that moves
    // the sender's balance and the recipient's. A key of transaction plus log
    // index alone lets the second row overwrite the first, and one side of
    // every transfer disappears from the ledger.
    const sender = fill({address: ALICE, kind: "transfer-out"});
    const recipient = fill({address: BOB, kind: "transfer-in"});
    assert.notEqual(fillKey(sender), fillKey(recipient));
  });

  it("is case-insensitive, because a hash arrives in either case", () => {
    const lower = fill();
    const upper = fill({
      address: ALICE.toUpperCase().replace("0X", "0x"),
      txHash: lower.txHash.toUpperCase().replace("0X", "0x"),
    });
    assert.equal(fillKey(upper), fillKey(lower));
  });

  it("separates two fills in ONE transaction", () => {
    // An aggregator splitting one order across pools, or a tax swap-back riding
    // a user's trade. Same hash, different log index, two real fills.
    assert.notEqual(fillKey(fill({logIndex: 3})), fillKey(fill({logIndex: 4})));
  });
});

describe("normalising a row", () => {
  it("lowercases every identifier so one wallet cannot own two ledgers", () => {
    const n = normaliseFill(
      fill({
        address: ALICE.toUpperCase().replace("0X", "0x"),
        token: ARGUS.toUpperCase().replace("0X", "0x"),
        txHash: "0x" + "AB".repeat(32),
      }),
    );
    assert.equal(n.address, ALICE);
    assert.equal(n.token, ARGUS);
    assert.equal(n.txHash, "0x" + "ab".repeat(32));
  });
});

describe("stored strings back into integers", () => {
  it("carries a raw 18dp quantity through exactly", () => {
    // Past Number.MAX_SAFE_INTEGER at a hundredth of a token. A numeric column
    // or a JSON number would round it, which is why the field is text.
    const big = 123_456_789_012_345_678_901_234n;
    const [f] = basisFillsFrom([fill({qtyRaw: big.toString()})]);
    assert.equal(f.qtyRaw, big);
  });

  it("reads a field that is not an integer as zero rather than as NaN", () => {
    // A hand-edited store. A zero quantity is dropped by the fold as a no-op
    // row; a NaN would propagate into every later figure.
    const [f] = basisFillsFrom([fill({qtyRaw: "twelve", usdc6: ""})]);
    assert.equal(f.qtyRaw, 0n);
    assert.equal(f.usdc6, 0n);
  });

  it("hands the fold the kind and the ordering it needs", () => {
    const [f] = basisFillsFrom([fill({kind: "sell", block: 42, logIndex: 7})]);
    assert.equal(f.kind, "sell");
    assert.equal(f.block, 42);
    assert.equal(f.logIndex, 7);
  });
});

describe("a fill round trips through a file", () => {
  it("writes and reads one wallet's rows", async () => {
    const s = store(tmp());
    assert.equal(await s.writeFills([fill()]), 1);
    const rows = await s.readFills(ALICE);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, "buy");
    assert.equal(rows[0].qtyRaw, (100n * 10n ** 18n).toString());
  });

  it("🔴 is idempotent, because the keeper re-walks the window it died in", async () => {
    // The property the whole design rests on. A second pass over a walked
    // window must add nothing, or a cost basis doubles with nothing raised.
    const s = store(tmp());
    const rows = [fill({logIndex: 1}), fill({logIndex: 2})];
    assert.equal(await s.writeFills(rows), 2);
    assert.equal(await s.writeFills(rows), 0, "a re-run reported new rows");
    assert.equal((await s.readFills(ALICE)).length, 2);
  });

  it("🔴 leaves the folded position unchanged after a re-run", async () => {
    // The assertion that matters to a reader: not the row count, the money.
    const s = store(tmp());
    const rows = [
      fill({logIndex: 1, kind: "buy", qtyRaw: (100n * 10n ** 18n).toString(), usdc6: "60000000"}),
      fill({logIndex: 2, kind: "sell", qtyRaw: (40n * 10n ** 18n).toString(), usdc6: "50000000"}),
    ];
    await s.writeFills(rows);
    const once = foldBasis(basisFillsFrom(await s.readFills(ALICE)));
    await s.writeFills(rows);
    const twice = foldBasis(basisFillsFrom(await s.readFills(ALICE)));
    assert.deepEqual(twice, once);
    assert.equal(twice.qty, 60n * 10n ** 18n);
  });

  it("updates a row in place when it is re-decoded", async () => {
    // Same key, corrected value. The second write must replace rather than sit
    // beside the first, or the fold sees the trade twice.
    const s = store(tmp());
    await s.writeFills([fill({usdc6: "1"})]);
    await s.writeFills([fill({usdc6: "60000000"})]);
    const rows = await s.readFills(ALICE);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].usdc6, "60000000");
  });

  it("keeps two wallets apart", async () => {
    const s = store(tmp());
    await s.writeFills([fill({address: ALICE}), fill({address: BOB})]);
    assert.equal((await s.readFills(ALICE)).length, 1);
    assert.equal((await s.readFills(BOB)).length, 1);
  });

  it("narrows to one token when asked", async () => {
    const s = store(tmp());
    await s.writeFills([fill({token: ARGUS, logIndex: 1}), fill({token: ARCASH, logIndex: 2})]);
    assert.equal((await s.readFills(ALICE)).length, 2);
    assert.equal((await s.readFills(ALICE, ARCASH)).length, 1);
  });

  it("answers a checksummed address, which is what a URL segment carries", async () => {
    const s = store(tmp());
    await s.writeFills([fill()]);
    const mixed = ALICE.toUpperCase().replace("0X", "0x");
    assert.equal((await s.readFills(mixed)).length, 1);
  });

  it("returns rows in ledger order, oldest first", async () => {
    const s = store(tmp());
    await s.writeFills([
      fill({block: 20, logIndex: 1}),
      fill({block: 10, logIndex: 9}),
      fill({block: 10, logIndex: 2}),
    ]);
    const rows = await s.readFills(ALICE);
    assert.deepEqual(
      rows.map((r) => [r.block, r.logIndex]),
      [
        [10, 2],
        [10, 9],
        [20, 1],
      ],
    );
  });

  it("is an empty array for a wallet with no rows, not a throw", async () => {
    assert.deepEqual(await store(tmp()).readFills(BOB), []);
  });

  it("writes nothing for an empty batch rather than rewriting the file", async () => {
    assert.equal(await store(tmp()).writeFills([]), 0);
  });
});

describe("a store that cannot be reached", () => {
  it("🔴 throws rather than answering as an empty ledger", async () => {
    // Answering "no fills" during an outage renders every position as
    // unindexed, which a reader cannot tell from a wallet that has never
    // traded. A directory where the file should be is the reachable version of
    // a permission error.
    const dir = tmp();
    mkdirSync(join(dir, "fills.json"));
    await assert.rejects(() => store(dir).readFills(ALICE));
  });

  it("throws on a truncated file rather than re-walking from the floor", async () => {
    // Reading a half-written file as empty would make the keeper start over and
    // a page report every position unindexed, both in silence.
    const dir = tmp();
    writeFileSync(join(dir, "fills.json"), '{"fills": {"a":', "utf8");
    await assert.rejects(() => store(dir).readFills(ALICE), /not readable JSON/);
  });
});

describe("checkpoints", () => {
  it("round trip per token, lowercased", async () => {
    const s = store(tmp());
    await s.writeCheckpoint(checkpoint({token: ARGUS.toUpperCase().replace("0X", "0x")}));
    const cp = await s.readCheckpoint(ARGUS);
    assert.equal(cp?.token, ARGUS);
    assert.equal(cp?.throughBlock, 19_990_000);
    assert.deepEqual(cp?.sources, ["swap-v3"]);
  });

  it("are per token and do not overwrite each other", async () => {
    const s = store(tmp());
    await s.writeCheckpoint(checkpoint({token: ARGUS, throughBlock: 100}));
    await s.writeCheckpoint(checkpoint({token: ARCASH, throughBlock: 200}));
    assert.equal((await s.readCheckpoint(ARGUS))?.throughBlock, 100);
    assert.equal((await s.readCheckpoints()).length, 2);
  });

  it("are null for a token never walked, which is not the same as block zero", async () => {
    assert.equal(await store(tmp()).readCheckpoint(ARCASH), null);
  });

  it("carry what was indexed, so a page can say transfers are not", async () => {
    const s = store(tmp());
    await s.writeCheckpoint(checkpoint({sources: ["swap-v4"], unattributed: 3, protocolMoves: 9}));
    const cp = await s.readCheckpoint(ARGUS);
    assert.equal(cp?.sources.includes("transfer"), false);
    assert.equal(cp?.unattributed, 3, "three swaps had no wallet we could name");
    // A different reason for a dropped row, kept apart: these had a wallet and
    // it was a keeper cranking the protocol rather than somebody trading.
    assert.equal(cp?.protocolMoves, 9);
  });
});

describe("the heartbeat", () => {
  it("round trips, and is null before the keeper has ever run", async () => {
    const s = store(tmp());
    assert.equal(await s.readHeartbeat(), null);
    await s.writeHeartbeat(heartbeat());
    assert.equal((await s.readHeartbeat())?.safeHeadBlock, 19_990_008);
  });

  it("survives beside the fills rather than replacing them", async () => {
    const s = store(tmp());
    await s.writeFills([fill()]);
    await s.writeHeartbeat(heartbeat());
    await s.writeCheckpoint(checkpoint());
    assert.equal((await s.readFills(ALICE)).length, 1);
    assert.notEqual(await s.readHeartbeat(), null);
    assert.notEqual(await s.readCheckpoint(ARGUS), null);
  });
});

describe("what a page should say about the ledger", () => {
  const now = Date.parse("2026-09-09T12:05:00.000Z");

  it("🔴 says NEVER RAN when nothing has ever finished", () => {
    // The failure this exists for. The tier keeper on this project has never
    // run and the mode it feeds degraded into a plain token with nothing on
    // screen saying so.
    assert.equal(keeperHealth(null, [], now).state, "never-ran");
    assert.equal(keeperHealth(heartbeat({lastRunFinishedAt: null}), [checkpoint()], now).state, "never-ran");
  });

  it("says never ran when a run finished but wrote no checkpoint", () => {
    // There is no block the data is good through, so there is no honest "as of"
    // to print.
    const h = keeperHealth(heartbeat(), [], now);
    assert.equal(h.state, "never-ran");
    assert.equal(h.asOfBlock, null);
  });

  it("is current when the checkpoints are at the safe head", () => {
    const h = keeperHealth(heartbeat(), [checkpoint({throughBlock: 19_990_008})], now);
    assert.equal(h.state, "current");
    assert.equal(h.behindBlocks, 0);
    assert.equal(h.asOfBlock, 19_990_008);
  });

  it("🔴 reports the LOWEST checkpoint, not the newest", () => {
    // A ledger is only as current as its most neglected token. A maximum would
    // report a wallet's PnL as live off whichever token happened to be walked
    // last.
    const h = keeperHealth(
      heartbeat(),
      [checkpoint({token: ARGUS, throughBlock: 19_990_008}), checkpoint({token: ARCASH, throughBlock: 19_000_000})],
      now,
    );
    assert.equal(h.asOfBlock, 19_000_000);
    assert.equal(h.state, "stale");
  });

  it("🔴 is stale on BLOCKS even when the timestamp is fresh", () => {
    // The potato.fm feed failure exactly: a keeper looping every minute against
    // a chain it cannot read keeps its timestamp current forever while the
    // checkpoints stand still.
    const behind = 19_990_008 - (STALE_BLOCKS + 1);
    const h = keeperHealth(heartbeat(), [checkpoint({throughBlock: behind})], now);
    assert.equal(h.state, "stale");
    assert.equal(h.behindBlocks, STALE_BLOCKS + 1);
  });

  it("is stale on AGE even when the checkpoints are at the head", () => {
    // The other half: a keeper that died leaves perfectly consistent
    // checkpoints behind it.
    const h = keeperHealth(heartbeat(), [checkpoint({throughBlock: 19_990_008})], now + STALE_MS + 1);
    assert.equal(h.state, "stale");
  });

  it("treats an unparseable finish time as stale rather than as brand new", () => {
    // NaN fails every comparison, so an age computed from one would read as
    // zero milliseconds old and the ledger would look permanently fresh.
    const h = keeperHealth(
      heartbeat({lastRunFinishedAt: "not a date"}),
      [checkpoint({throughBlock: 19_990_008})],
      now,
    );
    assert.equal(h.state, "stale");
  });

  it("never reports a negative distance from the head", () => {
    // A checkpoint ahead of the recorded safe head means the heartbeat is the
    // stale half, not the checkpoint. Zero, not a negative.
    const h = keeperHealth(heartbeat(), [checkpoint({throughBlock: 20_000_000})], now);
    assert.equal(h.behindBlocks, 0);
  });
});

describe("the day a sample belongs to", () => {
  it("🔴 is UTC, because the day is half the key", () => {
    // A keeper on a laptop in one zone and a keeper on Railway in UTC must not
    // disagree about which day a 23:30 sample belongs to: they would write two
    // rows for it, or overwrite each other.
    assert.equal(utcDay(Date.parse("2026-09-09T23:30:00.000Z")), "2026-09-09");
    assert.equal(utcDay(Date.parse("2026-09-09T00:00:00.000Z")), "2026-09-09");
    assert.equal(utcDay(Date.parse("2026-09-10T00:00:00.000Z")), "2026-09-10");
  });

  it("puts the wallet and the day in the snapshot key, and lowercases", () => {
    assert.equal(
      snapshotKey({address: ALICE.toUpperCase().replace("0X", "0x"), day: "2026-09-09"}),
      `${ALICE}:2026-09-09`,
    );
    assert.notEqual(
      snapshotKey({address: ALICE, day: "2026-09-09"}),
      snapshotKey({address: ALICE, day: "2026-09-10"}),
    );
  });
});

describe("a cash snapshot round trips through a file", () => {
  it("writes and reads one wallet's series, oldest first", async () => {
    const s = store(tmp());
    assert.equal(
      await s.writeSnapshots([snapshot({day: "2026-09-10"}), snapshot({day: "2026-09-08"})]),
      2,
    );
    const rows = await s.readSnapshots(ALICE);
    assert.deepEqual(rows.map((r) => r.day), ["2026-09-08", "2026-09-10"]);
  });

  it("🔴 is idempotent per (address, day)", async () => {
    // The keeper is restarted, double-run and caught mid-pass. A second write
    // for one wallet on one day must update, not append: two points on a day
    // would draw a vertical segment through the chart.
    const s = store(tmp());
    assert.equal(await s.writeSnapshots([snapshot()]), 1);
    assert.equal(await s.writeSnapshots([snapshot({usdc6: "999000000"})]), 0);
    const rows = await s.readSnapshots(ALICE);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].usdc6, "999000000", "the later read replaced the earlier one");
  });

  it("keeps two wallets' series apart", async () => {
    const s = store(tmp());
    await s.writeSnapshots([snapshot({address: ALICE}), snapshot({address: BOB})]);
    assert.equal((await s.readSnapshots(ALICE)).length, 1);
    assert.equal((await s.readSnapshots(BOB)).length, 1);
  });

  it("answers which wallets already have a row for a day", async () => {
    // What makes a --loop pass free after the first sample of the day, and
    // therefore what keeps the endpoint from being asked for a few thousand
    // balances every five minutes.
    const s = store(tmp());
    await s.writeSnapshots([snapshot({address: ALICE, day: "2026-09-09"})]);
    assert.deepEqual([...(await s.snapshottedOn("2026-09-09"))], [ALICE]);
    assert.equal((await s.snapshottedOn("2026-09-10")).size, 0);
  });

  it("names every wallet the fills index has seen, and only those", async () => {
    // 🔴 This set IS the bound on the whole cash series. A wallet absent from
    // the fills index gets no history at all, however long it has held.
    const s = store(tmp());
    await s.writeFills([fill({address: ALICE}), fill({address: BOB, logIndex: 9})]);
    assert.deepEqual((await s.knownWallets()).sort(), [ALICE, BOB].sort());
  });

  it("is an empty series for a wallet never sampled, not a throw", async () => {
    assert.deepEqual(await store(tmp()).readSnapshots(BOB), []);
  });
});

describe("what a cash chart may honestly draw", () => {
  it("🔴 says NEVER OBSERVED rather than handing back an empty chart", () => {
    // An empty axis says the wallet has always held nothing. The truth is that
    // either it never appeared in the fills index or the keeper never ran.
    const s = foldCashSeries([]);
    assert.equal(s.state, "never-observed");
    assert.equal(s.observedFrom, null);
  });

  it("🔴 carries the left edge out as an OBSERVATION start", () => {
    // The field exists so a chart cannot derive its axis from the rows and
    // thereby state that the wallet held nothing before the first sample. It
    // held something or it did not; nobody was looking.
    const s = foldCashSeries([snapshot({day: "2026-09-08"}), snapshot({day: "2026-09-09"})]);
    assert.equal(s.observedFrom, "2026-09-08");
    assert.equal(s.observedTo, "2026-09-09");
    assert.equal(s.state, "observed");
  });

  it("🔴 reports a missing day as a GAP rather than closing over it", () => {
    // A failed read writes no row, so a day with none is a day nobody looked.
    // A line drawn straight across asserts a balance that was never read.
    const s = foldCashSeries([
      snapshot({day: "2026-09-07"}),
      snapshot({day: "2026-09-10"}),
    ]);
    assert.deepEqual(s.gaps, ["2026-09-08", "2026-09-09"]);
  });

  it("has no gaps in a contiguous series", () => {
    const s = foldCashSeries([
      snapshot({day: "2026-09-07"}),
      snapshot({day: "2026-09-08"}),
      snapshot({day: "2026-09-09"}),
    ]);
    assert.deepEqual(s.gaps, []);
  });

  it("crosses a month boundary without inventing days", () => {
    // Date arithmetic on YYYY-MM-DD strings is where an off-by-one lives. Aug
    // 31 to Sep 2 has exactly one day between it.
    const s = foldCashSeries([snapshot({day: "2026-08-31"}), snapshot({day: "2026-09-02"})]);
    assert.deepEqual(s.gaps, ["2026-09-01"]);
  });

  it("sorts, so a store answering out of order does not invert the axis", () => {
    const s = foldCashSeries([snapshot({day: "2026-09-10"}), snapshot({day: "2026-09-08"})]);
    assert.deepEqual(s.points.map((p) => p.day), ["2026-09-08", "2026-09-10"]);
  });

  it("collapses two rows for one day rather than drawing a vertical segment", () => {
    const s = foldCashSeries([snapshot({usdc6: "1"}), snapshot({usdc6: "2"})]);
    assert.equal(s.points.length, 1);
    assert.equal(s.points[0].usdc6, "2");
  });

  it("keeps a real zero balance, which is not the same as a gap", () => {
    // A sampled zero is a wallet that spent everything, and it must draw at the
    // floor. Only an ABSENT day is a gap.
    const s = foldCashSeries([snapshot({day: "2026-09-08", usdc6: "0"})]);
    assert.equal(s.state, "observed");
    assert.equal(s.points[0].usdc6, "0");
    assert.deepEqual(s.gaps, []);
  });
});

describe("the snapshot half of the heartbeat", () => {
  const now = Date.parse("2026-09-09T12:05:00.000Z");

  it("🔴 is a SEPARATE fact from the log walk finishing", async () => {
    // The two passes fail independently. A keeper walking logs happily while
    // every balance read is refused leaves a fresh run timestamp sitting over a
    // cash series that stopped days ago.
    const s = store(tmp());
    await s.writeHeartbeat(heartbeat({lastSnapshotDay: null}));
    const hb = await s.readHeartbeat();
    assert.equal(hb?.lastRunFinishedAt !== null, true, "the walk finished");
    assert.equal(hb?.lastSnapshotDay ?? null, null, "and the sample never has");
    // The fills health fold is deliberately unaffected: it answers about the
    // ledger, and a cash chart must consult the snapshot day itself.
    assert.equal(keeperHealth(hb, [checkpoint({throughBlock: 19_990_008})], now).state, "current");
  });

  it("carries the sampled and failed counts, which are what make a gap legible", async () => {
    const s = store(tmp());
    await s.writeHeartbeat(
      heartbeat({lastSnapshotDay: "2026-09-09", snapshotWallets: 566, snapshotFailures: 4}),
    );
    const hb = await s.readHeartbeat();
    assert.equal(hb?.snapshotWallets, 566);
    assert.equal(hb?.snapshotFailures, 4, "four wallets have no row for the day");
  });

  it("reads a heartbeat written before the snapshot columns existed", async () => {
    // A row from an earlier keeper, or a database where the migration has not
    // run. Absent means never sampled, which is the same thing null means.
    const s = store(tmp());
    const {lastSnapshotDay, snapshotWallets, snapshotFailures, ...old} = heartbeat();
    void lastSnapshotDay, void snapshotWallets, void snapshotFailures;
    await s.writeHeartbeat(old as KeeperHeartbeat);
    const hb = await s.readHeartbeat();
    assert.equal(hb?.lastSnapshotDay ?? null, null);
    assert.equal(hb?.snapshotWallets ?? 0, 0);
  });
});

describe("which backend the fills go to", () => {
  it("uses the SAME two variables the profile store does", () => {
    // Fills and profiles are one Supabase project. A second pair of names lets
    // the site run with profiles in Postgres and PnL in a file a deploy erases.
    const c = chooseFillDriver({SUPABASE_URL: "https://x.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "k"});
    assert.equal(c.driver, "supabase");
    assert.equal(c.driver === "supabase" && c.url, "https://x.supabase.co", "trailing slash kept");
  });

  it("falls back to a file, and SAYS SO, when only half is configured", () => {
    const c = chooseFillDriver({SUPABASE_URL: "https://x.supabase.co"});
    assert.equal(c.driver, "file");
    assert.match(c.note ?? "", /SERVICE_ROLE_KEY is not/);
    assert.match(fillDriverNote(c), /local file/);
  });

  it("is a quiet file store when nothing is configured", () => {
    const c = chooseFillDriver({});
    assert.equal(c.driver, "file");
    assert.equal(c.note, null);
    assert.equal(c.driver === "file" && c.dir, DEFAULT_FILL_DIR);
  });

  it("names the driver in the sentence a page prints", () => {
    assert.match(
      fillDriverNote({driver: "supabase", url: "u", key: "k", note: null}),
      /fills database/,
    );
    assert.match(fillDriverNote({driver: "file", dir: ".fills", note: null}), /Not persisted/);
  });
});
