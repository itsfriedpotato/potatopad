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

import {
  decodePage,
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
    assert.deepEqual(foldWindow([], cutoff, floor), {
      volumeUsdc6: 0n,
      swapCount: 0,
      tokensTraded: 0,
    });
  });
});

describe("what the page is willing to say", () => {
  const stats = (over: Partial<PadStats> = {}): PadStats => ({
    tokensLaunched: 0,
    graduated: 0,
    marketCapUsdc6: 0n,
    liquidityUsdc6: 0n,
    window: {volumeUsdc6: 0n, swapCount: 0, tokensTraded: 0},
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
  });

  it("treats an unreadable figure as nothing to report, not as a zero", () => {
    // Null everywhere is a pad we could not read, which is the same non-event
    // as an empty one. It must not put seven dashes on the page either.
    assert.equal(
      nothingToReport(padFigures(stats({liquidityUsdc6: null, window: null}))),
      true
    );
  });

  it("prints a DASH for an unread figure and never $0", () => {
    // The line this page was written to hold. `?? 0` here would print $0 and
    // claim the pad has never traded, which is a claim, and a failed walk is
    // not evidence for it.
    const s = stats({tokensLaunched: 1, liquidityUsdc6: null, window: null});
    assert.equal(find(s, "Liquidity")?.known, null);
    assert.equal(find(s, "Volume, 24h")?.known, null);
    assert.equal(find(s, "Swaps, 24h")?.known, null);
    assert.equal(find(s, "Coins launched")?.known, "1");
  });

  it("takes all three window figures down together, never one at a time", () => {
    // They come from one walk over one set of swaps, so a page failure costs
    // all three. A swap count that survived a failed volume would be a total
    // short by up to a page, rendered with the confidence of a correct one.
    const f = padFigures(stats({tokensLaunched: 1, window: null}));
    const windowed = f.filter((x) => x.label.endsWith("24h"));
    assert.equal(windowed.length, 3);
    assert.deepEqual(windowed.map((x) => x.known), [null, null, null]);
  });

  it("prints $0 for a liquidity that really IS zero", () => {
    // An Argus launch opens single-sided, so a new pool holds no dollars at
    // all. That zero is the truth about it and is not the same as an unread one.
    assert.equal(find(stats({tokensLaunched: 1}), "Liquidity")?.known, "$0");
  });

  it("puts the window in every windowed label, so none can read as all-time", () => {
    const labels = padFigures(stats()).map((f) => f.label);
    assert.ok(labels.includes("Volume, 24h"));
    assert.ok(labels.includes("Swaps, 24h"));
    assert.ok(labels.includes("Coins traded, 24h"));
    assert.ok(padFigures(stats({windowHours: 6})).map((f) => f.label).includes("Volume, 6h"));
  });

  it("never calls a swap count a trader count", () => {
    // The measured trap: over this window the pools saw hundreds of swaps
    // carrying four distinct callers, three of them routers. Any figure here
    // labelled or hinted as traders would be reporting contracts as people.
    for (const f of padFigures(stats({tokensLaunched: 1}))) {
      assert.ok(!/trader|holder|wallet|user/i.test(f.label), `label: ${f.label}`);
      assert.ok(!/traders?/i.test(f.hint), `hint: ${f.hint}`);
    }
  });

  it("states graduation as a count against the launch total, not as a rate", () => {
    // "1" beside "Coins launched 1" is a 100% graduation RATE to anyone reading
    // it as a ratio, and that is not the claim being made.
    const g = find(stats({tokensLaunched: 4, graduated: 1}), "Graduated");
    assert.equal(g?.known, "1");
    assert.match(g?.hint ?? "", /Of 4 launched/);
    assert.ok(!/%/.test(g?.hint ?? ""));
  });

  it("gives every figure a hint, because a page of bare numbers reads as a report", () => {
    for (const f of padFigures(stats({tokensLaunched: 1}))) {
      assert.ok(f.hint.trim().length > 0, `no hint on ${f.label}`);
    }
  });
});
