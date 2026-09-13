/// Tests for the two places a volume figure goes silently wrong.
///
/// Nothing here opens a socket. `readPadStats` is not exercised, deliberately:
/// it is a walk over an RPC, and a test that stubbed the walk would only assert
/// that the stub was called. What IS exercised is everything the walk hands to a
/// pure function afterwards, because that is where a wrong answer still looks
/// like a right one - a total in the wrong units, a total that swallowed a
/// stranger's log, a total that read the negative side unsigned.
///
/// The fixtures are two REAL Swap logs from the ARGUS pool
/// 0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02, pulled on 2026-09-03. USDC's
/// 0x3600 view sorts below 0xece5..., so USDC is token0 in that pool and the
/// Portal's launch record agrees by recording tokenIsToken0 false.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {fullyDilutedUsdc6, pricedUsdc6, type BoardEntry} from "./board";
import {
  foldDaily,
  supplySharePct,
  decodePage,
  decodeV4Page,
  foldWindow,
  nothingToReport,
  padFigures,
  type PadStats,
  type WindowSwap,
} from "./padStats";

const POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02";
const STRANGER = "0x0069cb6f70e2f848405f4483f232274c720ce6f9";

/// A BUY: 59.40 USDC into the pool, 543,413.44 tokens out. amount0 positive.
const BUY = {
  address: POOL,
  data:
    "0x00000000000000000000000000000000000000000000000000000000038a5f40" +
    "ffffffffffffffffffffffffffffffffffffffffffff8ced7fa172cfea915f67" +
    "0000000000000000000000000000000005b8b3c36e095b605afed5b895a063b8" +
    "0000000000000000000000000000000000000000000000001b4087e668dcf035" +
    "0000000000000000000000000000000000000000000000000000000000059bfd",
  blockNumber: "0x1204565",
  blockTimestamp: "0x6a98fa8b", // 1788410507
};

/// A SELL: 861.97573 USDC out of the pool, 8,359,020.94 tokens in. amount0
/// negative, which is the word that has to be read signed.
const SELL = {
  address: POOL,
  data:
    "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffcc9f4b4e" +
    "00000000000000000000000000000000000000000006ea176eee11cd1d0c20db" +
    "0000000000000000000000000000000005f796c5cd7ed79dc59686e1e6bb2ef5" +
    "0000000000000000000000000000000000000000000000001b4087e668dcf035" +
    "0000000000000000000000000000000000000000000000000000000000059f46",
  blockNumber: "0x1204925",
  blockTimestamp: "0x6a98fc71", // 1788410993
};

/// USDC is token0 for this pool, so the dollar side is amount0.
const usdcIsToken0 = (pool: string) => (pool === POOL ? true : undefined);

const flat = (m: Map<string, WindowSwap[]>) => [...m.values()].flat();

/// ── THE HOOKED LINE ──────────────────────────────────────────────────────
///
/// A REAL LOG, COPIED VERBATIM off Arc on 2026-09-07 rather than hand-built.
/// The point of these two fixtures is that a v4 Swap is not a v3 Swap with a
/// different topic: the amounts are `int128` in a six-word payload, the emitter
/// is a singleton shared with every other pool on the chain, and the pool is
/// TOPIC 1. Any of those read the v3 way produces a number rather than an
/// error.
///
/// This one is a SELL of JOAN: 789,542.287723 tokens into the pool as amount0,
/// 1.98 USDC out as amount1, which is the word that must be read signed.
const V4_POOL_ID = "0x9dda2914b122c5761b3ae2f884726a24c743152cbd350ea2c7c2768b6616dc37";
const V4_SELL = {
  address: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
  topics: [
    "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f",
    V4_POOL_ID,
    // The `sender` is Arc's v4 router, which is exactly why nothing on this page
    // counts traders.
    "0x0000000000000000000000004fca4a51ab4f23a7447b3284fbd7d73289a89fb1",
  ],
  data:
    "0x00000000000000000000000000000000000000000000a7312c5595ce26094bdb" +
    "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe1c9a0" +
    "000000000000000000000000000000000000000000000006c52408c30958561d" +
    "00000000000000000000000000000000000000000000000015dba887cc46b791" +
    "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffff9d077" +
    "0000000000000000000000000000000000000000000000000000000000002710",
  blockNumber: "0x12c3615",
  blockTimestamp: "0x6a9f0696", // 1788806806
};

/// JOAN sorted BELOW USDC, so the dollar side is amount1.
const v4UsdcIsToken0 = (id: string) => (id === V4_POOL_ID ? false : undefined);

describe("decoding a page of Swap logs", () => {
  it("takes the USDC side and keeps its sign", () => {
    const swaps = flat(decodePage([BUY, SELL], usdcIsToken0));
    assert.deepEqual(
      swaps.map((s) => s.usdc6),
      [59_400_000n, -861_975_730n]
    );
  });

  it("would carry 1.16e77 if the negative side were read unsigned", () => {
    // Asserting the fixture really exercises the trap, not the implementation.
    // An unsigned read of the sell's first word is still a number and is 1e69
    // times the trade, so it would decide the pad's volume on its own.
    const unsigned = BigInt("0x" + SELL.data.slice(2, 66));
    assert.ok(Number(unsigned) > 1e77);
    const [sell] = flat(decodePage([SELL], usdcIsToken0));
    assert.equal(sell.usdc6, -861_975_730n);
  });

  it("reads the TOKEN side when told USDC is token1, which is the orientation trap", () => {
    // Not a supported configuration for this pool - it is what happens when the
    // orientation is wrong. It does not throw, it returns token units, which is
    // why the value is read from the launch record rather than assumed.
    const [buy] = flat(decodePage([BUY], () => false));
    assert.equal(buy.usdc6, -543_413_436_909_258_294_599_833n);
  });

  it("drops a log from an address the caller did not ask about", () => {
    // topic0 is unauthenticated, so any contract on Arc can emit this event
    // carrying any payload. The address filter is the only thing keeping this a
    // pad figure, and this is that filter restated over the answer.
    const swaps = flat(decodePage([{...BUY, address: STRANGER}, BUY], usdcIsToken0));
    assert.equal(swaps.length, 1);
    assert.equal(swaps[0].usdc6, 59_400_000n);
  });

  it("buckets by pool", () => {
    const both = (p: string) => (p === POOL || p === STRANGER ? true : undefined);
    const m = decodePage([BUY, {...SELL, address: STRANGER}], both);
    assert.equal(m.get(POOL)?.length, 1);
    assert.equal(m.get(STRANGER)?.length, 1);
  });

  it("drops two same-signed amounts, which cannot be a real swap", () => {
    // One side in, one side out, always. Two positives means the decode is
    // wrong, and a wrong decode is nonsense rather than merely small.
    const broken = {...SELL, data: "0x" + BUY.data.slice(2, 66) + BUY.data.slice(2, 66) + BUY.data.slice(130)};
    assert.equal(flat(decodePage([broken], usdcIsToken0)).length, 0);
  });

  it("drops a payload too short to be this event", () => {
    assert.equal(flat(decodePage([{...BUY, data: "0x1234"}], usdcIsToken0)).length, 0);
  });

  it("carries the log's own timestamp when the endpoint sends one", () => {
    const [buy] = flat(decodePage([BUY], usdcIsToken0));
    assert.equal(buy.tsSec, 1_788_410_507);
    assert.equal(buy.block, 18_892_133);
    const [noTs] = flat(decodePage([{...BUY, blockTimestamp: undefined}], usdcIsToken0));
    assert.equal(noTs.tsSec, null);
  });
});

describe("decoding a page of v4 Swap logs", () => {
  it("takes the USDC side of a real Arc log, signed", () => {
    // The whole fixture is a log copied off the chain. 1.98 USDC left the pool
    // against 789,542.29 JOAN going in, and the dollar leg is amount1 because
    // this token sorted below USDC.
    const swaps = flat(decodeV4Page([V4_SELL], v4UsdcIsToken0));
    assert.equal(swaps.length, 1);
    assert.equal(swaps[0].usdc6, -1_980_000n);
    assert.equal(swaps[0].tsSec, 1_788_806_806);
    assert.equal(swaps[0].block, 0x12c3615);
  });

  it("keys the swap on the POOL ID, never on the emitter's address", () => {
    // 🔴 THE TRAP THIS FUNCTION EXISTS FOR. Every v4 log on Arc comes from the
    // same PoolManager, so a page bucketed by `log.address` would put every
    // hooked launch in one bucket under one orientation.
    const m = decodeV4Page([V4_SELL], v4UsdcIsToken0);
    assert.deepEqual([...m.keys()], [V4_POOL_ID]);
    assert.equal(m.has("0x8366a39cc670b4001a1121b8f6a443a643e40951"), false);
  });

  it("reads the OTHER leg for a pool whose token sorted above USDC", () => {
    // 40.2% of Arc's v4 pools have the token on the other side, and the wrong
    // side does not error - it sums token units as though they were dollars.
    // Same log, opposite orientation, and the answer is the token leg.
    const swaps = flat(decodeV4Page([V4_SELL], () => true));
    assert.equal(swaps[0].usdc6, 789_542_287_723_065_841_896_411n);
  });

  it("would carry 1.16e77 if the negative leg were read unsigned", () => {
    // The int128 arrives sign-extended to a full word, so an unsigned read is
    // not a small error. Pinned as an assertion about what is being avoided.
    const raw = BigInt("0x" + V4_SELL.data.slice(2).slice(64, 128));
    assert.ok(raw > 10n ** 70n);
    assert.equal(flat(decodeV4Page([V4_SELL], v4UsdcIsToken0))[0].usdc6, -1_980_000n);
  });

  it("drops a log for a pool the caller did not ask about", () => {
    // The node filters by topic, so this is that filter restated over the
    // answer: a proxy ignoring the topic would hand back every v4 swap on Arc.
    const other = {...V4_SELL, topics: [V4_SELL.topics[0], "0x" + "11".repeat(32), V4_SELL.topics[2]]};
    assert.equal(flat(decodeV4Page([other], v4UsdcIsToken0)).length, 0);
  });

  it("drops a v3 Swap log that reached this decoder by mistake", () => {
    // Different event, same word for the first amount. `decodeSwapLog` checks
    // topic 0, which is what stops a wrongly-routed page being summed.
    assert.equal(flat(decodeV4Page([BUY as never], v4UsdcIsToken0)).length, 0);
  });
});

describe("one array for both Uniswap versions", () => {
  it("folds a v3 and a v4 swap into the same window total", () => {
    // 🔴 THE FIGURE THIS WHOLE CHANGE IS ABOUT. The hooked launch has no pool
    // ADDRESS, so it used to fall out of the filter and every total quietly
    // meant "the two older Portals". Both lines decode into one WindowSwap
    // array and are folded once, so a cross-line total cannot be assembled from
    // two code paths that disagree.
    const both = [
      ...flat(decodePage([BUY], usdcIsToken0)),
      ...flat(decodeV4Page([V4_SELL], v4UsdcIsToken0)),
    ];
    const w = foldWindow(both, 0, 0n);
    assert.equal(w.swapCount, 2);
    assert.equal(w.volumeUsdc6, 59_400_000n + 1_980_000n);
  });

  it("buckets both lines into their own UTC days", () => {
    // The v3 fixture is 2026-09-02 and the v4 one 2026-09-07, so a chart drawn
    // from this array spans both and neither line can be missing from a day.
    const both = [
      ...flat(decodePage([BUY], usdcIsToken0)),
      ...flat(decodeV4Page([V4_SELL], v4UsdcIsToken0)),
    ];
    const days = foldDaily(both, 1_788_900_000, 30);
    const traded = days.filter((d) => d.swapCount > 0);
    assert.equal(traded.length, 2);
    assert.deepEqual(traded.map((d) => d.volumeUsdc6), [59_400_000n, 1_980_000n]);
  });
});

describe("folding a window", () => {
  const swaps = flat(decodePage([BUY, SELL], usdcIsToken0));
  const cutoff = 1_788_410_000;
  const floor = 18_800_000n;

  it("counts both sides, each swap once, as a magnitude", () => {
    // 59.40 bought plus 861.97573 sold is 921.37573 of volume. A signed sum
    // would report -802.58, which is net flow and is not what volume means.
    assert.equal(foldWindow(swaps, cutoff, floor).volumeUsdc6, 921_375_730n);
  });

  it("excludes a swap older than the cutoff by its own timestamp", () => {
    assert.equal(foldWindow(swaps, 1_788_410_600, floor).volumeUsdc6, 861_975_730n);
    assert.equal(foldWindow(swaps, 1_788_411_000, floor).volumeUsdc6, 0n);
  });

  it("falls back to the block floor only for a log with no timestamp", () => {
    const noTs = flat(decodePage([{...BUY, blockTimestamp: undefined}], usdcIsToken0));
    // The cutoff is far in the future, so a timestamped log would be excluded.
    // This one has no timestamp, so the block floor decides and it survives.
    assert.equal(foldWindow(noTs, 2_000_000_000, floor).volumeUsdc6, 59_400_000n);
    assert.equal(foldWindow(noTs, 2_000_000_000, 18_900_000n).volumeUsdc6, 0n);
  });

  it("is zero, not an error, for an empty window", () => {
    assert.deepEqual(foldWindow([], cutoff, floor), {volumeUsdc6: 0n, swapCount: 0});
  });
});

describe("what the page is willing to say", () => {
  const stats = (over: Partial<PadStats> = {}): PadStats => ({
    tokensLaunched: 0,
    unpricedLaunches: 0,
    altQuotedLaunches: 0,
    graduated: 0,
    bondable: 0,
    marketCapUsdc6: 0n,
    liquidityUsdc6V3Only: 0n,
    burnedValueUsdc6: 0n,
    burnedByToken: [],
    daily: [],
    window: {volumeUsdc6: 0n, swapCount: 0},
    allTime: {volumeUsdc6: 0n, swapCount: 0},
    windowHours: 24,
    ...over,
  });
  const find = (s: PadStats, label: string) => padFigures(s).find((f) => f.label === label);

  it("says nothing at all rather than a grid of zeros", () => {
    // The rule this grew out of. A surface that spends its space announcing an
    // absence is worse than no surface; the page renders a sentence instead.
    assert.equal(nothingToReport(padFigures(stats())), true);
  });

  it("appears as soon as ONE figure has something in it", () => {
    assert.equal(nothingToReport(padFigures(stats({tokensLaunched: 1}))), false);
    // Including the newest figure on its own. `nothingToReport` is an AND over
    // every figure, so each one added has to be able to carry the page alone or
    // it is invisible on a pad where it is the only thing that happened.
    // Burn is no longer among them - it is a section below the grid now, and a
    // section that renders or does not on its own rows.
    assert.equal(nothingToReport(padFigures(stats({allTime: {volumeUsdc6: 5n, swapCount: 1}}))), false);
  });

  it("treats an unreadable figure as nothing to report, not as a zero", () => {
    // Null everywhere is a pad we could not read, which is the same non-event
    // as an empty one. It must not put seven dashes on the page either.
    assert.equal(
      nothingToReport(padFigures(stats({liquidityUsdc6V3Only: null, window: null}))),
      true
    );
  });

  it("prints a DASH for an unread figure and never $0", () => {
    // The line this page was written to hold. `?? 0` here would print $0 and
    // claim the pad has never traded, which is a claim, and a failed walk is
    // not evidence for it.
    const s = stats({tokensLaunched: 1, window: null, allTime: null});
    assert.equal(find(s, "Volume, 24h")?.known, null);
    assert.equal(find(s, "Swaps, 24h")?.known, null);
    assert.equal(find(s, "Volume, all time")?.known, null);
    assert.equal(find(s, "Swaps, all time")?.known, null);
    assert.equal(find(s, "Coins launched")?.known, "1");
  });

  it("counts a launch with no USD price, and keeps it out of the dollar figures", () => {
    // The pad has one: 0xe4894e..., quoted in ARGUS rather than USDC. It is a
    // REAL launch, so a count that left it out was simply wrong - /stats read
    // "54 coins launched" on a pad of 55. It has no dollars to contribute, so
    // the sums are right to exclude it, and what was missing was any figure
    // saying that the two sets are not the same launches.
    const s = stats({tokensLaunched: 55, unpricedLaunches: 1, marketCapUsdc6: 1_000_000n});
    assert.equal(find(s, "Coins launched")?.known, "55");
    assert.match(find(s, "Coins launched")?.hint ?? "", /1 launch with no USD price/);
    for (const label of [
      "Total market cap",
      "Volume, 24h",
      "Swaps, 24h",
      "Volume, all time",
      "Swaps, all time",
    ]) {
      assert.match(find(s, label)?.hint ?? "", /Leaves out 1 launch with no USD price/, label);
    }
  });

  it("says nothing about unpriced launches when every launch has one", () => {
    // A hint reading "leaves out 0 launches" is a caveat about a thing that did
    // not happen, and it would sit on every figure of every ordinary pad.
    for (const f of padFigures(stats({tokensLaunched: 3, marketCapUsdc6: 5n}))) {
      assert.ok(!/leaves out/i.test(f.hint), `${f.label}: ${f.hint}`);
      assert.ok(!/no USD price/i.test(f.hint), `${f.label}: ${f.hint}`);
    }
  });

  it("🔴 keeps an alt-quoted launch in the CAP and out of the VOLUME, and says which", () => {
    // The third set, and it is not the unpriced one. BABYARGUS is quoted in
    // ARGUS: its price composes through that quote, so it belongs in the market
    // cap and in the launch count. Its SWAP LEGS are raw 18-decimal ARGUS, and
    // the walk that produces volume reads every leg as 6dp dollars - so folding
    // it in would add a figure a million million times too large and the pad's
    // volume would become that one launch.
    const s = stats({tokensLaunched: 55, altQuotedLaunches: 1, marketCapUsdc6: 1_000_000n});
    for (const label of ["Volume, 24h", "Swaps, 24h", "Volume, all time", "Swaps, all time"]) {
      assert.match(find(s, label)?.hint ?? "", /Leaves out 1 launch quoted in another asset/, label);
    }
    // The two figures it IS in must not carry the caveat.
    for (const label of ["Coins launched", "Total market cap"]) {
      assert.ok(!/quoted in another asset/.test(find(s, label)?.hint ?? ""), label);
    }
  });

  it("says nothing about alt quotes on a pad quoted entirely in USDC", () => {
    for (const f of padFigures(stats({tokensLaunched: 3, marketCapUsdc6: 5n}))) {
      assert.ok(!/another asset/i.test(f.hint), `${f.label}: ${f.hint}`);
    }
  });

  it("nulls a total whose launch is missing rather than shrinking it, and still counts", () => {
    // 🔴 THE ASYMMETRY IS THE POINT. A launch that should have a row and has
    // not - trimmed by a cap, or a row whose own reads failed - leaves every
    // sum over the rows short by exactly that launch, so each one goes to a
    // dash. The COUNT comes from the Portals' own `tokenCount` and cannot be
    // shortened by a row that would not build, so it still answers.
    const s = stats({
      tokensLaunched: 55,
      marketCapUsdc6: null,
      graduated: null,
      bondable: null,
      window: null,
      allTime: null,
    });
    assert.equal(find(s, "Total market cap")?.known, null);
    assert.equal(find(s, "Graduated")?.known, null);
    assert.equal(find(s, "Volume, all time")?.known, null);
    assert.equal(find(s, "Coins launched")?.known, "55");
    // Never a zero. "$0" is a claim that every launch on the pad is worthless,
    // and a row that failed to read is not evidence for it.
    assert.notEqual(find(s, "Total market cap")?.known, "$0");
  });

  it("takes both window figures down together, never one at a time", () => {
    // They come from one walk over one set of swaps, so a page failure costs
    // both. A swap count that survived a failed volume would be a total short
    // by up to a page, rendered with the confidence of a correct one.
    const f = padFigures(stats({tokensLaunched: 1, window: null}));
    const windowed = f.filter((x) => x.label.endsWith("24h"));
    assert.equal(windowed.length, 2);
    assert.deepEqual(windowed.map((x) => x.known), [null, null]);
  });

  it("prints $0 for a figure that really IS zero", () => {
    // An Argus launch that has never traded really has moved no volume, and
    // that zero is the truth about it rather than an unread one. It used to
    // assert this of Liquidity and then of Burned; both have since left the
    // grid, and the rule they were demonstrating has not.
    const s = stats({tokensLaunched: 1, allTime: {volumeUsdc6: 0n, swapCount: 0}});
    assert.equal(find(s, "Volume, all time")?.known, "$0");
  });

  it("does not offer a pad-wide liquidity figure", () => {
    // Removed on purpose rather than lost. It was the pools' USDC balance under
    // a label readers took for locked liquidity, and its own hint had to say it
    // was not that. If it ever comes back it needs a label that survives being
    // read quickly.
    assert.equal(find(stats({tokensLaunched: 1}), "Liquidity"), undefined);
  });

  it("puts the window in every windowed label, so none can read as all-time", () => {
    const labels = padFigures(stats()).map((f) => f.label);
    assert.ok(labels.includes("Volume, 24h"));
    assert.ok(labels.includes("Swaps, 24h"));
    // The all-time pair must NOT carry the window, for the same reason: a label
    // reading "Volume, 24h" beside "Volume, all time" is the only way a reader
    // can tell which is which.
    assert.ok(labels.includes("Volume, all time"));
    assert.ok(labels.includes("Swaps, all time"));
    assert.ok(padFigures(stats({windowHours: 6})).map((f) => f.label).includes("Volume, 6h"));
  });

  it("never calls a swap count a trader count", () => {
    // The measured trap: over this window the pools saw hundreds of swaps
    // carrying four distinct callers, three of them routers. Any figure here
    // labelled or hinted as traders would be reporting contracts as people.
    // BOTH hint variants, because the figures have more than one. The Burned
    // hint says something different once there is a share to state, and the
    // wording a reader actually sees is the one worth guarding.
    for (const f of [
      ...padFigures(stats({tokensLaunched: 1})),
      ...padFigures(
        stats({tokensLaunched: 1, marketCapUsdc6: 127_150_458_594n, burnedValueUsdc6: 792_689_328n})
      ),
    ]) {
      assert.ok(!/trader|holder|wallet|user/i.test(f.label), `label: ${f.label}`);
      assert.ok(!/traders?/i.test(f.hint), `hint: ${f.hint}`);
    }
  });

  it("states graduation as a count against the BONDABLE total, not as a rate", () => {
    // "1" beside "Coins launched 1" is a 100% graduation RATE to anyone reading
    // it as a ratio, and that is not the claim being made.
    //
    // 🔴 AND THE DENOMINATOR IS `bondable`, NOT `tokensLaunched`. A launch that
    // recorded no bond milestone can never enter the numerator. Stating four
    // when only two were ever eligible is a rate that is wrong, and wrong in the
    // direction a reader cannot detect: it looks like a pad that graduates a
    // quarter of what it launches.
    const g = find(stats({tokensLaunched: 4, bondable: 2, graduated: 1}), "Graduated");
    assert.equal(g?.known, "1");
    assert.match(g?.hint ?? "", /Of 2 with a milestone to reach/);
    assert.ok(!/Of 4/.test(g?.hint ?? ""), `hint counts every launch: ${g?.hint}`);
    assert.ok(!/%/.test(g?.hint ?? ""));
  });

  it("prints a dash for graduation when the lines could not be told apart", () => {
    // Same rule as the window pair. Which launches have a curve is a chain read
    // like any other, and a count that silently drops the launches it could not
    // classify is a smaller number wearing the confidence of a correct one.
    const g = find(stats({tokensLaunched: 4, bondable: null, graduated: null}), "Graduated");
    assert.equal(g?.known, null);
    assert.equal(g?.empty, true);
    assert.ok(!/Of \d/.test(g?.hint ?? ""), `hint invents a denominator: ${g?.hint}`);
  });

  it("does not let a milestone-less launch read as one that failed to graduate", () => {
    // Three launches, one of which never had a milestone to reach. The figure
    // must not be "2 of 3", which is what counting every launch into the
    // denominator produces, and the hint has to say why the numbers differ.
    //
    // 🔴 THIS USED TO ASSERT THE HINT SAID "hooked line has no curve", WHICH IS
    // NOW A FALSE SENTENCE. Hooked Portals #4, #5 and #6 record a milestone and
    // their hooks latch the flag, so those launches are in both numbers. What is
    // excluded is a launch with no milestone, on either line.
    const g = find(stats({tokensLaunched: 3, bondable: 2, graduated: 2}), "Graduated");
    assert.equal(g?.known, "2");
    assert.match(g?.hint ?? "", /no milestone is in neither number/i);
    assert.ok(
      !/hooked line has no curve/i.test(g?.hint ?? ""),
      `the hint still says the hooked line cannot bond: ${g?.hint}`
    );
  });

  // THE BURN MOVED FROM A CARD TO A SECTION, and these moved with it rather
  // than being deleted. What they were guarding is still true and still worth
  // failing over; only where it is stated has changed. `burnedSharePct` and
  // `burnedHint` went with the card - the first had no caller left and the
  // second was the card's own line.
  //
  // THE TRAP THEY EXISTED FOR, restated: a pad-wide burn share could only ever
  // be a share of VALUE, because token counts across two launches are in
  // different units and cannot be added. At one launch the value share and the
  // supply share are the same number, so a pad-wide label reading "of supply"
  // would have looked right that day and been a different claim at two.
  //
  // The section is per token, and that is exactly what makes "of supply" safe
  // there: burned value over that token's own market cap is
  // (price x burned) / (price x supply), so the price cancels and the ratio IS
  // the supply share. The tests below pin that identity rather than the old
  // sentence.
  it("a per-token share is a SUPPLY share, because the price cancels", () => {
    const price = 3_000_000n;
    const supply = 1_000_000_000n;
    const burned = 25_000_000n; // 2.5% of supply
    const e = {marketCapUsdc6: (price * supply).toString()} as unknown as Parameters<
      typeof supplySharePct
    >[0];
    assert.equal(supplySharePct(e, price * burned), "2.5");
  });

  it("the same burn at a different price reports the same share", () => {
    // The whole point of the cancellation. A token whose price has doubled has
    // not burned any more of itself.
    const supply = 1_000_000_000n;
    const burned = 25_000_000n;
    const at = (price: bigint) =>
      supplySharePct(
        {marketCapUsdc6: (price * supply).toString()} as unknown as Parameters<
          typeof supplySharePct
        >[0],
        price * burned
      );
    assert.equal(at(3_000_000n), at(6_000_000n));
  });

  it("does not divide by a zero market cap, which in bigint throws", () => {
    // A burn with no cap to measure it against is not 100% and not 0%. It is a
    // figure with no denominator, and the row drops the share rather than
    // inventing one.
    const e = {marketCapUsdc6: "0"} as unknown as Parameters<typeof supplySharePct>[0];
    assert.equal(supplySharePct(e, 5n), null);
  });

  it("cannot report a share above 100%", () => {
    // Both sides are priced by `pricedUsdc6`, so the burned value is a floor of
    // a subset of the same product and can at most equal the whole.
    const e = {marketCapUsdc6: "5000000"} as unknown as Parameters<typeof supplySharePct>[0];
    assert.equal(supplySharePct(e, 5_000_000n), "100.0");
  });

  it("says nothing at all for a token that has burned nothing", () => {
    // No row, rather than a row reading 0%. An absence is not a fact about a
    // token.
    const e = {marketCapUsdc6: "5000000"} as unknown as Parameters<typeof supplySharePct>[0];
    assert.equal(supplySharePct(e, 0n), null);
  });

  it("no longer offers Burned as a card", () => {
    // Removed deliberately: one pad-wide dollar total could not say which token
    // the burn came off, which is the first thing anyone asks of it.
    assert.equal(find(stats({tokensLaunched: 1}), "Burned"), undefined);
  });

  it("points at nothing that is not on the page", () => {
    // The page's "What is not here, and why" section was deleted, and the Swaps
    // hint used to end in "See below". A hint that refers a reader somewhere
    // that does not exist is worse than a hint that says less.
    for (const f of padFigures(stats({tokensLaunched: 1, marketCapUsdc6: 5n, burnedValueUsdc6: 1n}))) {
      assert.ok(!/\bsee (below|above the|the section)\b/i.test(f.hint), `hint: ${f.hint}`);
    }
  });

  it("gives every figure a hint, because a page of bare numbers reads as a report", () => {
    for (const f of padFigures(stats({tokensLaunched: 1}))) {
      assert.ok(f.hint.trim().length > 0, `no hint on ${f.label}`);
    }
  });
});

describe("pricing a burn against the market cap it sits inside", () => {
  /// ARGUS as it stood on 4 September 2026: 1,000,000,000 supply at 18dp, of
  /// which 6,234,262.44 sit at 0x…dEaD, priced off its own pool. The figures
  /// below are the ones the page renders, so a change in the arithmetic shows
  /// up here as a changed dollar amount rather than as a passing test.
  const ARGUS: BoardEntry = {
    address: "0xece5ca8bf9220718e5727754026757512212cb3c",
    name: "Argus",
    symbol: "ARGUS",
    decimals: 18,
    marketCapUsdc6: "127150458594",
    priceUsdc6X18: "127150458594292331289",
    boardingBps: null,
    graduated: false,
    /// Nothing below reads it - these tests are about pricing - and null rather
    /// than an address because the rest of this fixture is a real launch with
    /// real figures, so an invented deployer would be the one made-up fact in it.
    creator: null,
    pool: "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02",
    /// Hookless, so there is no v4 pool id to stand in for the pool above.
    poolId: null,
    /// Unread here - these tests are about pricing - and null rather than a
    /// number for the same reason `creator` is: the rest of this fixture is a
    /// real launch with real figures, so an invented tick would be the one
    /// made-up fact in it. `canBond` never sees this row, and on the v3 line it
    /// would not read the tick anyway.
    bondTick: null,
    tokenIsToken0: false,
    logo: null,
    buyTaxBps: null,
    sellTaxBps: null,
    taxSplitBps: null,
    /// ARGUS itself trades against USDC, in the v3 pool above.
    quoteAsset: "0x3600000000000000000000000000000000000000",
  };
  const SUPPLY = 1_000_000_000n * 10n ** 18n;
  const BURNED = 6_234_262_444_247_798_064_110_556n;

  it("prices the whole supply to exactly the market cap the board already carries", () => {
    // The reason `pricedUsdc6` exists rather than the conversion being written
    // out at the call site: a burn priced under a different convention from the
    // cap it is stated against could exceed it, and both numbers would still
    // look reasonable.
    assert.equal(pricedUsdc6(ARGUS, SUPPLY), fullyDilutedUsdc6(ARGUS));
  });

  it("prices a burn in the same 6dp dollars, which is the only unit that adds up", () => {
    // 6.23M ARGUS is $792.69. A second launch's burn is a different unit of
    // token and the same unit of dollar, and only the second can be summed.
    assert.equal(pricedUsdc6(ARGUS, BURNED), 792_689_328n);
  });

  it("keeps a burn below the cap it is a share of, at any size", () => {
    assert.ok(pricedUsdc6(ARGUS, BURNED) < fullyDilutedUsdc6(ARGUS));
    assert.equal(pricedUsdc6(ARGUS, 0n), 0n);
  });

  it("is the token's own supply share only because there is ONE token here", () => {
    // 0.6234% of supply and 0.62% of the pad's market cap are the same ratio
    // today with the price cancelled out. At two launches they are not, which
    // is why the page names the market cap as its denominator.
    const supplyShare = Number((BURNED * 1_000_000n) / SUPPLY) / 10_000;
    const valueShare =
      Number((pricedUsdc6(ARGUS, BURNED) * 1_000_000n) / fullyDilutedUsdc6(ARGUS)) / 10_000;
    assert.ok(Math.abs(supplyShare - valueShare) < 0.0001, `${supplyShare} vs ${valueShare}`);
  });
});

/// The daily series behind the bars on /stats.
///
/// It comes out of the SAME array as the 24h and all-time windows, so the tests
/// that matter are about bucketing and about what it refuses to draw, not about
/// addition.
describe("folding swaps into days", () => {
  const DAY = 86_400;
  // A Thursday midnight UTC, so the arithmetic is easy to check by hand.
  const D0 = 1_788_480_000;
  const at = (dayOffset: number, hour: number) => D0 + dayOffset * DAY + hour * 3_600;
  // `token18` is present only to satisfy the widened `WindowSwap`. Nothing in
  // the daily fold reads it: these buckets are dollars.
  const sw = (tsSec: number, usdc6: bigint) => ({
    pool: "0xp",
    block: 1,
    tsSec,
    usdc6,
    token18: 0n,
  });
  // "Now" is mid-morning three days after D0, so D0, D0+1 and D0+2 are complete.
  const now = at(3, 10);

  it("buckets by UTC day and counts both sides as magnitude", () => {
    const d = foldDaily(
      [sw(at(0, 1), 100n), sw(at(0, 23), -50n), sw(at(1, 5), 7n)],
      now
    );
    assert.equal(d.length, 3);
    assert.deepEqual(
      d.map((b) => [b.dayStartSec, b.volumeUsdc6, b.swapCount]),
      [
        [D0, 150n, 2],
        [D0 + DAY, 7n, 1],
        [D0 + 2 * DAY, 0n, 0],
      ]
    );
  });

  // THE ONE THIS EXISTS FOR. Today is a few hours old whenever the page loads,
  // so drawn beside yesterday it is a short bar that reads as a collapse.
  it("never draws the day in progress", () => {
    const d = foldDaily([sw(at(0, 1), 100n), sw(at(3, 9), 999n)], now);
    assert.equal(d.at(-1)?.dayStartSec, D0 + 2 * DAY);
    assert.ok(d.every((b) => b.volumeUsdc6 !== 999n));
  });

  // A quiet day is a fact. Bucketing only the days that traded would close the
  // gap and draw a continuous rise across a week the pad was silent.
  it("fills a silent day with a zero rather than closing the gap", () => {
    const d = foldDaily([sw(at(0, 1), 5n), sw(at(2, 1), 5n)], now);
    assert.deepEqual(d.map((b) => b.swapCount), [1, 0, 1]);
  });

  it("drops a swap with no timestamp rather than guessing its day", () => {
    const d = foldDaily(
      [sw(at(0, 1), 5n), {pool: "0xp", block: 1, tsSec: null, usdc6: 999n, token18: 0n}],
      now
    );
    assert.equal(d.reduce((a, b) => a + b.swapCount, 0), 1);
  });

  it("caps the window and keeps the newest days", () => {
    const many = Array.from({length: 30}, (_, i) => sw(D0 + i * DAY + 3_600, 1n));
    const d = foldDaily(many, D0 + 30 * DAY + 10 * 3_600, 7);
    assert.equal(d.length, 7);
    assert.equal(d.at(-1)?.dayStartSec, D0 + 29 * DAY);
  });

  it("says nothing at all when there is nothing complete to say", () => {
    assert.deepEqual(foldDaily([], now), []);
    // Only today has traded, and today is not drawable.
    assert.deepEqual(foldDaily([sw(at(3, 9), 5n)], now), []);
  });
});

/// The bars against the 24h figure printed beside them.
///
/// 🔴 WHAT LOOKED LIKE A BUG AND WAS NOT. On 2026-09-11 /stats showed VOLUME 24H
/// $437.1K above a newest bar of $54.8K: eight times apart, on one page, from
/// one walk. Reconciled against Arc the same day, by re-walking the last 3.2
/// days of Swap logs on both lines: the two closed days came back EXACTLY as
/// drawn ($76,447.55 / 583 swaps for 9 Sep, $54,805.61 / 410 for 10 Sep), and
/// the 24h window was $435,492.15 of the day IN PROGRESS plus a $2,074.89 tail
/// of the day before it. No swap in the walk was missing a `blockTimestamp`, so
/// none was dropped from a bucket. The series was right; the caption did not say
/// today was missing from it.
///
/// So what is pinned here is the IDENTITY that makes the two reconcilable, not
/// the caption's wording - that is asserted off the source in lib/pages.test.ts.
/// If a venue is ever missed or a walk truncated, the bars and the window go
/// wrong TOGETHER and this stays green; what it catches is the two drifting
/// apart, which is what a second fold or a moved day boundary would do.
describe("the bars and the 24h figure come out of one walk", () => {
  const DAY = 86_400;
  const D0 = 1_788_480_000;
  const at = (d: number, h: number) => D0 + d * DAY + h * 3_600;
  const sw = (tsSec: number, usdc6: bigint) => ({
    pool: "0xp",
    block: 1,
    tsSec,
    usdc6,
    token18: 0n,
  });
  /// Evening of day 2, so days 0 and 1 are complete and day 2 is in progress -
  /// the same shape as the live page, where the walk's head sat at 22:54 UTC.
  const now = at(2, 20);

  /// Day 2 is the spike, the way 11 September was.
  const swaps = [
    sw(at(0, 3), 10_000_000n),
    sw(at(1, 9), -20_000_000n),
    /// Inside the rolling window AND inside yesterday's bar: the "tail" that
    /// makes the 24h figure larger than today alone.
    sw(at(1, 22), -5_000_000n),
    sw(at(2, 1), 300_000_000n),
    sw(at(2, 19), -100_000_000n),
  ];
  const magnitude = (from: number) =>
    swaps
      .filter((s) => s.tsSec >= from)
      .reduce((a, s) => a + (s.usdc6 < 0n ? -s.usdc6 : s.usdc6), 0n);

  it("draws every complete day and leaves exactly the day in progress out", () => {
    const bars = foldDaily(swaps, now);
    const drawn = bars.reduce((a, b) => a + b.volumeUsdc6, 0n);
    const everything = foldWindow(swaps, 0, 0n).volumeUsdc6;
    // The whole claim, as one equation: bars + today = the walk. Nothing else
    // is missing from the chart, and today is.
    assert.equal(drawn + magnitude(at(2, 0)), everything);
    assert.equal(bars.at(-1)?.dayStartSec, at(1, 0), "the newest bar is not yesterday");
  });

  it("is mostly the day the bars do not draw, which is why they look far apart", () => {
    const bars = foldDaily(swaps, now);
    const w = foldWindow(swaps, now - 24 * 3_600, 0n);
    const newest = bars.at(-1)?.volumeUsdc6 ?? 0n;
    // $405 of window over a $25 newest bar, from the same five swaps. The gap
    // is the day in progress, not a missing venue.
    assert.equal(w.volumeUsdc6, 405_000_000n);
    assert.equal(newest, 25_000_000n);
    assert.ok(w.volumeUsdc6 > newest * 10n);
  });

  it("leaves a tail of yesterday in the window that IS inside yesterday's bar", () => {
    // The check the live reconciliation turned on: 24h minus today must be a
    // subset of the last complete day. Negative or larger than the bar would
    // mean the two folds disagree about a trade.
    const bars = foldDaily(swaps, now);
    const w = foldWindow(swaps, now - 24 * 3_600, 0n);
    const tail = w.volumeUsdc6 - magnitude(at(2, 0));
    const newest = bars.at(-1)?.volumeUsdc6 ?? 0n;
    assert.equal(tail, 5_000_000n);
    assert.ok(tail >= 0n && tail <= newest, `tail ${tail} is not a subset of ${newest}`);
  });
});
