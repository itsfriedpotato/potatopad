/// Tests for the board's four columns.
///
/// The failure these exist to prevent is that all four are TOTALS, and a total
/// missing a leg looks exactly like a total. A truncated page, a series handed
/// over in the wrong order, a token the keeper never walked and a keeper that
/// stopped three hours ago all produce a smaller number rather than an error,
/// and every one of them renders as a quiet day.
///
/// So most of what is asserted here is that the three absences stay apart: "no
/// trades in the window", "never indexed" and "could not read the store" are
/// three different sentences, and the fold is the only place they can be
/// confused.
import assert from "node:assert/strict";
import {mkdtempSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe, it} from "node:test";

import {change24hPct, spark24h} from "../change24h.js";
import type {KeeperHeartbeat, TokenCheckpoint} from "../portfolio/fills.js";
import {boardFigures, foldFigures, type FigureFill, type IndexRead} from "./figures.js";

const A = `0x${"a".repeat(40)}`;
const B = `0x${"b".repeat(40)}`;
const C = `0x${"c".repeat(40)}`;
const W1 = `0x${"1".repeat(40)}`;
const W2 = `0x${"2".repeat(40)}`;
const W3 = `0x${"3".repeat(40)}`;

/// A round epoch second, so every offset below reads as an offset.
const NOW_SEC = 1_800_000_000;
const NOW_MS = NOW_SEC * 1_000;
const HEAD = 20_000_000;

/// The board's price convention: USDC 6dp per whole token, scaled by 1e18. One
/// dollar is 1e6 * 1e18.
const price = (dollars: number) => (BigInt(Math.round(dollars * 1e6)) * 10n ** 18n).toString();
const usdc = (dollars: number) => BigInt(Math.round(dollars * 1e6)).toString();

function fill(over: Partial<FigureFill> & {token: string}): FigureFill {
  return {
    address: W1,
    kind: "buy",
    usdc6: usdc(100),
    priceUsdc6X18: price(1),
    tsSec: NOW_SEC - 60,
    ...over,
  };
}

function checkpoint(over: Partial<TokenCheckpoint> & {token: string}): TokenCheckpoint {
  return {
    fromBlock: 1,
    throughBlock: HEAD,
    sources: ["swap-v4"],
    fills: 0,
    unattributed: 0,
    protocolMoves: 0,
    updatedAt: new Date(NOW_MS).toISOString(),
    ...over,
  };
}

function heartbeat(over: Partial<KeeperHeartbeat> = {}): KeeperHeartbeat {
  return {
    lastRunStartedAt: new Date(NOW_MS - 60_000).toISOString(),
    lastRunFinishedAt: new Date(NOW_MS).toISOString(),
    headBlock: HEAD + 32,
    safeHeadBlock: HEAD,
    tokens: 1,
    errors: 0,
    driver: "supabase",
    ...over,
  };
}

function read(over: Partial<IndexRead> = {}): IndexRead {
  return {
    rows: [],
    checkpoints: [],
    heartbeat: heartbeat(),
    driver: "supabase",
    note: null,
    rowsScanned: 0,
    requests: 1,
    ms: 5,
    ...over,
  };
}

/// Put a variable back exactly as it was, including having been absent. Setting
/// it to `undefined` would leave the literal string "undefined" behind.
function restore(name: string, was: string | undefined): void {
  if (was === undefined) delete process.env[name];
  else process.env[name] = was;
}

/// Narrow to the success branch, so a test that accidentally gets `ok: false`
/// fails on the assertion rather than on a property access.
function ok(r: ReturnType<typeof foldFigures>) {
  assert.equal(r.ok, true);
  if (!r.ok) throw new Error("unreachable");
  return r;
}

describe("the three absences stay apart", () => {
  it("a token with no checkpoint is unindexed, and every figure is absent", () => {
    const r = ok(foldFigures(read({checkpoints: [checkpoint({token: A})]}), [A, B], NOW_MS));
    assert.equal(r.byToken[B].state, "unindexed");
    assert.equal(r.byToken[B].volume24hUsdc6, null);
    assert.equal(r.byToken[B].trades24h, null);
    assert.equal(r.byToken[B].traders, null);
    assert.equal(r.byToken[B].asOfBlock, null);
    // The ramp too. A zero here would paint it as the coldest row on the board
    // rather than as a row with nothing to say.
    assert.equal(r.byToken[B].volumeHeat, null);
    assert.equal(r.byToken[B].tradersHeat, null);
  });

  it("a checkpointed token with no fills is a real zero, not an absence", () => {
    const r = ok(foldFigures(read({checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].state, "current");
    assert.equal(r.byToken[A].volume24hUsdc6, "0");
    assert.equal(r.byToken[A].trades24h, 0);
    assert.equal(r.byToken[A].traders, 0);
    // And it still carries an "as of", which is what makes the zero a claim
    // somebody made rather than a default.
    assert.equal(r.byToken[A].asOfBlock, HEAD);
  });

  it("an unreadable store is neither of those", async () => {
    const dir = mkdtempSync(join(tmpdir(), "figures-"));
    writeFileSync(join(dir, "fills.json"), "{not json", "utf8");
    // 🔴 SAVED AND RESTORED, because neither the environment nor what it built
    // is undone by this assertion ending. `fillStore()` memoises into a module
    // level variable and `readIndex` memoises on its token list, so the first
    // call in this process binds a driver for every later one. A second test
    // here that forgot this would silently run against whichever driver this
    // one happened to leave behind.
    const saved = {
      dir: process.env.FILL_STORE_DIR,
      url: process.env.SUPABASE_URL,
      key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    };
    try {
      process.env.FILL_STORE_DIR = dir;
      delete process.env.SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;

      const r = await boardFigures([A], NOW_MS);
      assert.equal(r.ok, false);
      if (r.ok) throw new Error("unreachable");
      assert.equal(r.driver, "file");
      assert.match(r.reason, /not readable JSON/);
      // 🔴 The reason is safe to render. A Postgres error body names tables,
      // columns and constraints, and this path must never carry one out.
      assert.doesNotMatch(r.reason, /argus_fills|apikey|Bearer/);
    } finally {
      restore("FILL_STORE_DIR", saved.dir);
      restore("SUPABASE_URL", saved.url);
      restore("SUPABASE_SERVICE_ROLE_KEY", saved.key);
    }
  });
});

describe("volume", () => {
  it("sums both legs, in integer 6dp units", () => {
    const rows = [
      fill({token: A, kind: "buy", usdc6: usdc(100.5)}),
      fill({token: A, kind: "sell", usdc6: usdc(99.25)}),
    ];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].volume24hUsdc6, usdc(199.75));
    assert.equal(r.byToken[A].trades24h, 2);
  });

  it("excludes fills older than the window", () => {
    const rows = [
      fill({token: A, usdc6: usdc(10), tsSec: NOW_SEC - 60}),
      fill({token: A, usdc6: usdc(999), tsSec: NOW_SEC - 86_401}),
    ];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].volume24hUsdc6, usdc(10));
    assert.equal(r.byToken[A].trades24h, 1);
    // The old row is still a trader. Somebody who traded yesterday traded.
    assert.equal(r.byToken[A].traders, 1);
  });

  it("a row whose amount is not a number drops out of the total rather than poisoning it", () => {
    const rows = [
      fill({token: A, usdc6: usdc(50)}),
      fill({token: A, usdc6: "1e6"}),
      fill({token: A, usdc6: ""}),
    ];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].volume24hUsdc6, usdc(50));
  });

  it("stays exact past the float boundary", () => {
    // Over nine billion dollars in 6dp units is past Number.MAX_SAFE_INTEGER,
    // which is the range a market cap on this board already reaches.
    const big = 9_007_199_254_740_993n;
    const rows = [fill({token: A, usdc6: big.toString()}), fill({token: A, usdc6: "1"})];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].volume24hUsdc6, (big + 1n).toString());
  });
});

describe("traders, which are not holders", () => {
  it("counts distinct wallets ever, and separately distinct wallets in the window", () => {
    const rows = [
      fill({token: A, address: W1, tsSec: NOW_SEC - 60}),
      fill({token: A, address: W1, tsSec: NOW_SEC - 120}),
      fill({token: A, address: W2, tsSec: NOW_SEC - 180}),
      fill({token: A, address: W3, tsSec: NOW_SEC - 200_000}),
    ];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].traders, 3);
    assert.equal(r.byToken[A].traders24h, 2);
    assert.equal(r.byToken[A].trades24h, 3);
  });

  it("counts a wallet whose block carried no timestamp", () => {
    // It cannot be placed in the window, but it traded, and dropping it would
    // make the count depend on which endpoint the keeper happened to use.
    const rows = [fill({token: A, address: W2, tsSec: null})];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].traders, 1);
    assert.equal(r.byToken[A].traders24h, 0);
    assert.equal(r.byToken[A].trades24h, 0);
    assert.equal(r.byToken[A].volume24hUsdc6, "0");
  });

  it("normalises case on both sides, so one wallet is one trader", () => {
    const rows = [
      fill({token: A.toUpperCase().replace("0X", "0x"), address: W1.toUpperCase()}),
      fill({token: A, address: W1}),
    ];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].traders, 1);
    assert.equal(r.byToken[A].trades24h, 2);
  });
});

describe("change and spark", () => {
  /// A fill an exact day before the newest one, so the baseline lands inside
  /// `change24hPct`'s three hour tolerance.
  const day = (token: string, dollars: number, ago: number) =>
    fill({token, priceUsdc6X18: price(dollars), tsSec: NOW_SEC - ago});

  it("reads the move off the token's own fills", () => {
    const rows = [day(A, 1, 86_460), day(A, 1.1, 60)];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].change24hPct, 10);
    assert.ok(r.byToken[A].spark24h);
  });

  it("🔴 sorts the series by time first", () => {
    // Rows arrive ordered by `fill_key`, which begins with a wallet address and
    // is therefore random in time. `change24hPct` takes the LAST element as the
    // newest price, so an unsorted series reports the move between two
    // unrelated moments and reports it confidently.
    //
    // THE ORDER HERE IS CHOSEN SO THE UNSORTED ANSWER IS WRONG RATHER THAN
    // ABSENT. Three points, and the shuffle leaves the two-hour-old $2 fill
    // last: unsorted, that reads as the current price, its baseline is the
    // day-old $1, and the row prints a confident +100%. Sorted, the newest
    // price is $1.10 and the move is +10%. A two point fixture cannot show
    // this, because either order still puts a usable price at both ends.
    const ordered = [day(A, 1, 86_460), day(A, 2, 7_200), day(A, 1.1, 60)];
    const shuffled = [ordered[2], ordered[0], ordered[1]];
    const a = ok(foldFigures(read({rows: ordered, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    const b = ok(foldFigures(read({rows: shuffled, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(a.byToken[A].change24hPct, 10);
    assert.equal(b.byToken[A].change24hPct, 10, "row order must not change the move");
    assert.deepEqual(b.byToken[A].spark24h, a.byToken[A].spark24h);
  });

  it("🔴 a QUIET token still shows a move, because the INDEX is what has to be fresh", () => {
    // Four hours past the last trade. This used to refuse, on the argument that
    // "on a running keeper this means the token is quiet and on a stopped one it
    // means nobody looked, and the two are the same shape in the data".
    //
    // They are the same shape in the FILLS and they are not the same shape here:
    // the fold computes `keeperHealth` from the heartbeat and the checkpoint one
    // line before it asks for the move. The distinction was already in hand and
    // was being thrown away.
    //
    // It mattered. On the live board this rule put a dash in the 24h column for
    // 23 of 25 tokens while Volume and Traders beside it were populated - and it
    // would have done so with a perfectly healthy keeper, because most tokens on
    // this pad do not trade every three hours.
    const rows = [day(A, 1, 86_400 + 4 * 3_600), day(A, 1.1, 4 * 3_600)];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].change24hPct, 10);
    assert.ok(r.byToken[A].spark24h, "a quiet token under a current keeper still draws");
  });

  it("🔴 but a STALE keeper still refuses both, which is the case that test protected", () => {
    // The same fills, the same silence, and the one difference that matters: the
    // keeper has not finished a run recently, so the index cannot speak for now.
    // This is the refusal the rule above used to make for the wrong reason, kept
    // and made for the right one.
    const hb = heartbeat({lastRunFinishedAt: new Date(NOW_MS - 6 * 3_600 * 1_000).toISOString()});
    const rows = [day(A, 1, 86_400 + 4 * 3_600), day(A, 1.1, 4 * 3_600)];
    const r = ok(
      foldFigures(read({rows, heartbeat: hb, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS),
    );
    assert.equal(r.byToken[A].change24hPct, null);
    assert.equal(r.byToken[A].spark24h, null);
  });

  it("a token with no trades has no change, and that is not zero percent", () => {
    const r = ok(foldFigures(read({checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].change24hPct, null);
    assert.equal(r.byToken[A].spark24h, null);
  });

  it("🔴 a launch younger than a day shows neither, not a line without a figure", () => {
    // Measured live on ARCADIA: 25 trades, every one inside eight hours, so
    // `spark24h` drew a 13 point line while `change24hPct` found nothing near
    // the 24 hour boundary and returned a dash. The two promise to agree and
    // cannot on an event-driven series, so the fold pairs them. Without that
    // this row renders a shape the column will not put a number on.
    const rows = [
      day(A, 1, 8 * 3_600),
      day(A, 1.2, 5 * 3_600),
      day(A, 1.1, 2 * 3_600),
      day(A, 1.3, 60),
    ];
    const points = rows.map((f) => ({t: f.tsSec as number, p: f.priceUsdc6X18}));
    // The premise, asserted rather than assumed: unpaired, these two disagree.
    assert.equal(change24hPct(points, NOW_SEC), null);
    assert.notEqual(spark24h(points, NOW_SEC), null);

    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].change24hPct, null);
    assert.equal(r.byToken[A].spark24h, null, "a line with no figure must not reach the board");
    // The rest of the row is untouched: it traded, and those figures are real.
    assert.equal(r.byToken[A].trades24h, 4);
    assert.equal(r.byToken[A].traders, 1);
  });

  it("🔴 and refuses the other direction, a figure with no line", () => {
    // A baseline up to three hours OLDER than the window satisfies the change
    // and is then filtered out of the spark, leaving one point in the window
    // and a figure standing alone.
    const rows = [day(A, 1, 86_400 + 2 * 3_600), day(A, 1.5, 60)];
    const points = rows.map((f) => ({t: f.tsSec as number, p: f.priceUsdc6X18}));
    assert.notEqual(change24hPct(points, NOW_SEC), null);
    assert.equal(spark24h(points, NOW_SEC), null);

    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].change24hPct, null);
    assert.equal(r.byToken[A].spark24h, null);
  });
});

describe("staleness is carried, not swallowed", () => {
  it("marks a token stale when the keeper's last run is older than the budget", () => {
    const hb = heartbeat({lastRunFinishedAt: new Date(NOW_MS - 31 * 60_000).toISOString()});
    const r = ok(foldFigures(read({heartbeat: hb, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].state, "stale");
    assert.equal(r.health.state, "stale");
    assert.ok((r.byToken[A].ageMs ?? 0) >= 31 * 60_000);
  });

  it("marks a token stale when its checkpoint is far behind the safe head", () => {
    const r = ok(
      foldFigures(
        read({checkpoints: [checkpoint({token: A, throughBlock: HEAD - 20_001})]}),
        [A],
        NOW_MS,
      ),
    );
    assert.equal(r.byToken[A].state, "stale");
    assert.equal(r.byToken[A].asOfBlock, HEAD - 20_001);
  });

  it("one neglected launch does not stale the rest of the board", () => {
    // The board-level verdict is the lowest checkpoint, which is right for the
    // page's own "as of" line. A ROW must be judged on its own, or a single
    // token nobody walked would grey out every figure on the page.
    const r = ok(
      foldFigures(
        read({
          checkpoints: [checkpoint({token: A}), checkpoint({token: B, throughBlock: HEAD - 50_000})],
        }),
        [A, B],
        NOW_MS,
      ),
    );
    assert.equal(r.byToken[A].state, "current");
    assert.equal(r.byToken[B].state, "stale");
    assert.equal(r.health.state, "stale");
    assert.equal(r.health.asOfBlock, HEAD - 50_000);
  });

  it("rows with no finished run are stale, never current", () => {
    const hb = heartbeat({lastRunFinishedAt: null});
    const r = ok(foldFigures(read({heartbeat: hb, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].state, "stale");
    assert.equal(r.health.state, "never-ran");
    assert.equal(r.asOf, null);
  });

  it("a stale keeper under-reports the window rather than moving it", () => {
    // 🔴 The window is anchored on the wall clock. A keeper that stopped six
    // hours ago has written nothing for six hours, so those six hours count as
    // zero volume instead of the board silently describing an older day.
    const rows = [fill({token: A, usdc6: usdc(500), tsSec: NOW_SEC - 7 * 3_600})];
    const hb = heartbeat({lastRunFinishedAt: new Date(NOW_MS - 6 * 3_600_000).toISOString()});
    const r = ok(foldFigures(read({rows, heartbeat: hb, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.equal(r.byToken[A].state, "stale");
    assert.equal(r.byToken[A].volume24hUsdc6, usdc(500));
    assert.equal(r.byToken[A].change24hPct, null);
  });
});

describe("the heat ramp", () => {
  const rows = [
    fill({token: A, usdc6: usdc(40_000), address: W1}),
    fill({token: B, usdc6: usdc(10), address: W2}),
    fill({token: C, usdc6: usdc(0), address: W3}),
  ];
  const cps = [checkpoint({token: A}), checkpoint({token: B}), checkpoint({token: C})];
  const r = ok(foldFigures(read({rows, checkpoints: cps}), [A, B, C], NOW_MS));

  it("puts the busiest row at 1", () => {
    assert.equal(r.byToken[A].volumeHeat, 1);
  });

  it("keeps the smallest row visible, which linear normalisation would not", () => {
    // $10 against $40,000 is 0.00025 on a linear ramp: indistinguishable from
    // nothing across four orders of magnitude, which is the spread this board
    // actually has.
    const h = r.byToken[B].volumeHeat ?? 0;
    assert.ok(h > 0.2 && h < 0.3, `expected a visible ramp value, got ${h}`);
  });

  it("gives a row with no volume a zero rather than a floor", () => {
    assert.equal(r.byToken[C].volumeHeat, 0);
  });

  it("🔴 keeps a sub-dollar row off zero, where it would paint as no volume", () => {
    // Integer dollars send fifty cents to nothing, and the ramp is the one
    // encoding with no text beside it to say otherwise.
    const s = ok(
      foldFigures(
        read({
          rows: [fill({token: A, usdc6: usdc(40_000)}), fill({token: B, usdc6: usdc(0.5)})],
          checkpoints: cps,
        }),
        [A, B, C],
        NOW_MS,
      ),
    );
    assert.ok((s.byToken[B].volumeHeat ?? 0) > 0, "fifty cents must not paint as no volume");
    assert.equal(s.byToken[C].volumeHeat, 0);
  });

  it("ramps traders on the same rule", () => {
    const many = Array.from({length: 40}, (_, i) =>
      fill({token: A, address: `0x${i.toString(16).padStart(40, "0")}`}),
    );
    const s = ok(
      foldFigures(
        read({rows: [...many, fill({token: B, address: W2})], checkpoints: cps}),
        [A, B, C],
        NOW_MS,
      ),
    );
    assert.equal(s.byToken[A].tradersHeat, 1);
    assert.ok((s.byToken[B].tradersHeat ?? 0) > 0);
    assert.equal(s.byToken[C].tradersHeat, 0);
  });
});

describe("the shape the board gets", () => {
  it("answers for exactly the tokens asked about, and ignores the rest", () => {
    const rows = [fill({token: A}), fill({token: C, usdc6: usdc(9_999)})];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    assert.deepEqual(Object.keys(r.byToken), [A]);
  });

  it("drops anything that is not an address rather than putting it in a URL", () => {
    const r = ok(foldFigures(read(), [A, "not-an-address", "", `0x${"z".repeat(40)}`], NOW_MS));
    assert.deepEqual(Object.keys(r.byToken), [A]);
  });

  it("carries what the keeper dropped, so traders can be read as a floor", () => {
    const cps = [
      checkpoint({token: A, unattributed: 7, protocolMoves: 100}),
      checkpoint({token: B, unattributed: 3, protocolMoves: 195}),
    ];
    const r = ok(foldFigures(read({checkpoints: cps}), [A, B], NOW_MS));
    assert.equal(r.unattributed, 10);
    assert.equal(r.protocolMoves, 295);
  });

  it("crosses to a client component as JSON", () => {
    const rows = [fill({token: A, usdc6: usdc(1)})];
    const r = ok(foldFigures(read({rows, checkpoints: [checkpoint({token: A})]}), [A], NOW_MS));
    // No bigint, no Map, no Date: `components/TokenIndex.tsx` is "use client"
    // and a bigint anywhere in here throws on serialisation rather than
    // degrading.
    assert.doesNotThrow(() => JSON.stringify(r));
    assert.equal(typeof r.byToken[A].volume24hUsdc6, "string");
  });
});
