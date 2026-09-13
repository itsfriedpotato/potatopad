/// Tests for the three places the board's "last buy" order goes silently wrong.
///
/// Nothing here opens a socket. `readLastTrades` is a walk over an RPC, and a test
/// that stubbed the walk would only assert the stub was called. What IS
/// exercised is every pure function the walk hands its answers to, because that
/// is where a wrong result still looks like a right one: a sell counted as a
/// buy, a token nobody has bought sorted to the FRONT of a recency order instead
/// of the back, and a two-hour lookback reported as a lifetime.
///
/// The fixtures are the same two REAL Swap logs from the ARGUS pool
/// 0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02 that lib/padStats.test.ts uses,
/// pulled on 2026-09-03, and they are shared for a reason rather than copied out
/// of convenience: the sign convention this file reads is the one that file
/// decodes, so the two must never end up asserting it against different bytes.
/// USDC's 0x3600 view sorts below 0xece5..., so USDC is token0 in that pool and
/// the Portal's launch record agrees by recording tokenIsToken0 false.
import assert from "node:assert/strict";
import {describe, it} from "node:test";

import {decodePage} from "./padStats";
import {
  LAST_TRADE_MIN_USDC6,
  LOOKBACK_LABEL,
  TAPE_MIN_USDC6,
  aboveTapeDust,
  byLastTrade,
  countsAsLastTrade,
  formatAge,
  LOOKBACK_SECS,
  formatSpan,
  lastTradeLabel,
  newestTrades,
  newestV4Trades,
  orderTape,
  pricedRows,
  tapeTradesFrom,
  tradeAgeLabel,
  tradeUsdc6,
  v4TapeTrades,
  venueKey,
  type QuoteOf,
  type TapeTrade,
} from "./lastTrade";
import {USDC_QUOTE, type QuoteUsd} from "./quotePricing";
import {V4_SWAP_TOPIC} from "./v4";

const POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02";
const OTHER = "0x0069cb6f70e2f848405f4483f232274c720ce6f9";

/// EVERY VENUE QUOTED IN ARC USDC, which is what all but five of the pad's
/// launches are and what every fixture below assumes unless it says otherwise.
/// {USDC_QUOTE} composes as the exact identity, so the assertions in this file
/// carry the same literals they did before the tape learned about quotes - which
/// is the point: the 6dp path must not have moved.
const inUsdc: QuoteOf = () => USDC_QUOTE;

/// ARGUS AS THE PAD ACTUALLY HOLDS IT: an 18-decimal ERC-20 worth $0.002092,
/// read off Arc on 2026-09-13 with the launch record and the pool this repo's
/// own `readQuoteUsd` reads. Five Portal #6 launches trade against it.
///
/// `priceUsdc6X18` is USDC 6dp units per WHOLE ARGUS scaled by 1e18, so
/// 2_092_957_492_812_051_191_641 is $0.002092957492812051.
const ARGUS_QUOTE: QuoteUsd = {
  address: "0xece5ca8bf9220718e5727754026757512212cb3c",
  symbol: "ARGUS",
  decimals: 18,
  priceUsdc6X18: 2_092_957_492_812_051_191_641n,
};
const inArgus: QuoteOf = () => ARGUS_QUOTE;

/// A BUY: 59.40 USDC into the pool at block 0x1204565, 543,413.44 tokens out.
/// amount0 positive.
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

/// A SELL, and it is LATER than the buy: block 0x1204925 against 0x1204565.
/// That ordering is the whole point of the fixture - a walk that ranked on "most
/// recent swap" rather than "most recent buy" would quote this one, and it does
/// not error, it just answers a different question under the same label.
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

const SELL_BLOCK = 0x1204925;
const SELL_TS = 1788410993;

/// USDC is token0 for this pool, so the dollar side is amount0.
const usdcIsToken0 = (pool: string) => (pool === POOL ? true : undefined);

describe("picking the newest trade out of a page", () => {
  // REVERSED DELIBERATELY. This used to assert the buy and ignore the later
  // sell, back when the board's sentence was about buying; the column says
  // "Last trade" now, so the LATER of the two wins whichever way it went.
  it("takes the later swap, buy or sell", () => {
    const found = newestTrades(decodePage([BUY, SELL], usdcIsToken0), inUsdc);
    assert.equal(found.size, 1);
    assert.deepEqual(found.get(POOL), {block: SELL_BLOCK, tsSec: SELL_TS});
  });

  // Also reversed. A pool being actively sold used to read as "No buy in the
  // last 2h" while its price moved, which is the opposite of what a recency
  // column is for - the sell was on a page the walk had already fetched.
  it("finds the sell in a page that only sold", () => {
    const found = newestTrades(decodePage([SELL], usdcIsToken0), inUsdc);
    assert.equal(found.size, 1);
    assert.deepEqual(found.get(POOL), {block: SELL_BLOCK, tsSec: SELL_TS});
  });

  // The one thing the widening must NOT swallow: a swap that moved no dollars
  // is not a trade anybody made, and it must not stamp a fresh age on a pool.
  it("still drops a zero-dollar swap", () => {
    assert.equal(newestTrades(new Map([[POOL, [{block: 9, tsSec: 1, usdc6: 0n}]]]), inUsdc).size, 0);
  });

  it("classifies every swap backwards when the orientation is inverted", () => {
    // Not a supported configuration - it is what happens when `tokenIsToken0` is
    // read the wrong way round. It does not throw. It reads the token leg as
    // dollars, so the SELL's positive token amount presents as a buy and the
    // real buy disappears, and the board reorders under a label still saying
    // "Last trade". This is why the orientation comes off the Portal's launch
    // record rather than from sorting the two addresses.
    const found = newestTrades(decodePage([BUY, SELL], () => false), inUsdc);
    assert.equal(found.get(POOL)?.block, 0x1204925);
  });

  it("drops a log from a pool the caller did not ask about", () => {
    // topic0 is unauthenticated: any contract on Arc can emit the Swap topic
    // carrying any payload, so the address filter on the request is the only
    // thing making this a pad reading, and decodePage restates it over the
    // answer. A stranger's log must not become somebody's last buy.
    const found = newestTrades(decodePage([{...BUY, address: OTHER}], usdcIsToken0), inUsdc);
    assert.equal(found.size, 0);
  });

  it("keeps the highest block when a pool bought more than once", () => {
    const found = newestTrades(
      decodePage([{...BUY, blockNumber: "0x1204999", blockTimestamp: "0x6a98fd00"}, BUY], usdcIsToken0),
      inUsdc
    );
    assert.equal(found.get(POOL)?.block, 0x1204999);
  });
});

describe("ordering the board by last trade", () => {
  const row = (address: string, lastTradeBlock: number | null, cap = "0") => ({
    address,
    lastTradeBlock,
    marketCapUsdc6: cap,
  });

  /// The comparator AS THE BOARD CHAINS IT, which is the thing worth asserting:
  /// `byLastTrade` deliberately declines the two-null tie, so testing it alone
  /// would assert half a behaviour. This mirrors the chain in
  /// components/BoardControls.tsx - recency, then market cap, then address.
  const boardOrder = (a: ReturnType<typeof row>, b: ReturnType<typeof row>) =>
    byLastTrade(a, b) ||
    (BigInt(b.marketCapUsdc6) > BigInt(a.marketCapUsdc6)
      ? 1
      : BigInt(b.marketCapUsdc6) < BigInt(a.marketCapUsdc6)
        ? -1
        : 0) ||
    a.address.localeCompare(b.address);

  it("puts the most recent buy first", () => {
    const sorted = [row("0xa", 100), row("0xb", 300), row("0xc", 200)]
      .sort(boardOrder)
      .map((r) => r.address);
    assert.deepEqual(sorted, ["0xb", "0xc", "0xa"]);
  });

  it("sorts a token with no buy in the lookback LAST, not first", () => {
    // The trap this comparator exists for. A null read as 0 sorts to the back by
    // luck; a null read as anything else, or compared with `-` against a number,
    // yields NaN and leaves the array in whatever order the engine's sort
    // happened to touch it in. Asserted with the null FIRST in the input so a
    // comparator that simply preserved order would fail.
    const sorted = [row("0xa", null), row("0xb", 300), row("0xc", null), row("0xd", 100)]
      .sort(boardOrder)
      .map((r) => r.address);
    assert.deepEqual(sorted, ["0xb", "0xd", "0xa", "0xc"]);
  });

  it("orders the untraded tail by market cap, not by address", () => {
    // On a quiet pad the tail is most of the board, so whatever settles it
    // settles the page. `byLastTrade` returns 0 for two nulls precisely so this
    // can be a fact a reader can act on rather than a hex-address shuffle - the
    // input is deliberately in ascending address order so an address tie-break
    // would pass it through unchanged and fail here.
    const sorted = [row("0xa", null, "5"), row("0xb", null, "300"), row("0xc", null, "40")]
      .sort(boardOrder)
      .map((r) => r.address);
    assert.deepEqual(sorted, ["0xb", "0xc", "0xa"]);
  });

  it("declines the two-null tie itself, leaving it to the caller", () => {
    // Asserted directly, because the whole tail behaviour above depends on this
    // returning 0 rather than an ordering of its own.
    assert.equal(byLastTrade({lastTradeBlock: null}, {lastTradeBlock: null}), 0);
  });

  it("breaks a full tie by address, so a re-render cannot reshuffle", () => {
    const sorted = [row("0xb", 100, "9"), row("0xa", 100, "9")]
      .sort(boardOrder)
      .map((r) => r.address);
    assert.deepEqual(sorted, ["0xa", "0xb"]);
  });
});

describe("what the board says about an age", () => {
  const NOW = 1788410507;

  it("says minutes and hours, and never seconds", () => {
    assert.equal(formatAge(NOW, NOW), "just now");
    assert.equal(formatAge(NOW - 59, NOW), "just now");
    assert.equal(formatAge(NOW - 60, NOW), "1m ago");
    assert.equal(formatAge(NOW - 90 * 60, NOW), "1h ago");
    assert.equal(formatAge(NOW - 50 * 3600, NOW), "2d ago");
  });

  it("clamps a timestamp ahead of head rather than printing a negative age", () => {
    // Possible on a re-org, and "-3m ago" is a rendering bug on screen.
    assert.equal(formatAge(NOW + 200, NOW), "just now");
  });
});

describe("the sentence for a token with no trade", () => {
  const at = {nowSec: 1788410507, nowBlock: 0x1204600, lookbackLabel: LOOKBACK_LABEL};

  it("names the window it actually looked at, and never claims more", () => {
    const said = lastTradeLabel(null, at);
    assert.equal(said, `No trade in the last ${LOOKBACK_LABEL}`);
    // The claim a short walk is not entitled to make. Asserted as a STRING
    // absence because the failure mode is an edit to the wording, not to the
    // logic: "never traded" about a pool nobody looked past two hours of is the
    // one thing this feature must not say.
    assert.ok(!/never|no trades|24h/i.test(said));
  });

  it("says the age against the head block when the log carried its own timestamp", () => {
    assert.equal(lastTradeLabel({block: 0x1204565, tsSec: 1788410507 - 300}, at), "Last trade 5m ago");
  });

  it("marks a block-derived age as an estimate", () => {
    // The path a proxy that strips `blockTimestamp` would take. 0x9b blocks back
    // at the measured 0.506s cadence is 78 seconds, which is a minute, and the
    // word "about" is what separates it from a figure read off the chain.
    const said = lastTradeLabel({block: 0x1204600 - 0x9b, tsSec: null}, at);
    assert.equal(said, "Last trade about 1m ago");
  });
});

/// The v4 half, which is a different chain fact reached a different way: one
/// shared PoolManager, the pool as a TOPIC rather than as the emitting address,
/// and amounts signed from the pool's perspective.
///
/// The log below is REAL, lifted verbatim from lib/v4.test.ts rather than
/// authored here, and that is the only reason these assertions mean anything: a
/// fixture I encoded myself would prove the decoder inverts my own encoder and
/// nothing else. Its `amount0` is negative - token0 leaving the pool - and its
/// pool id sits in topics[1].
const V4_POOL = "0x29d552bac6b992aff0da540b1d5241d9fc5d597801d3ffd4967631fe7a4c6132";

const V4_LOG = {
  address: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
  blockNumber: "0x1204565",
  blockTimestamp: "0x6a98fa8b", // 1788410507
  topics: [
    V4_SWAP_TOPIC,
    V4_POOL,
    "0x00000000000000000000000038a006cc0c8c9eb4669280145e40cade99e1b3db",
  ],
  data:
    "0x" +
    "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffff5da572" +
    "00000000000000000000000000000000000000000000019206b4fe2457854277" +
    "0000000000000000000000000000000001b3ad907059c98fccc4b1eca2ae81d5" +
    "000000000000000000000000000000000000000000000000009e7253cbcaad20" +
    "0000000000000000000000000000000000000000000000000000000000053d42" +
    "00000000000000000000000000000000000000000000000000000000000249f0",
};

describe("which venue a row's trades live on", () => {
  it("keys a hookless launch on its pool address", () => {
    assert.equal(
      venueKey({pool: "0x6A3BACAA6493734C1AC221EBF42CF530A96C1E02", poolId: null}),
      "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02"
    );
  });

  it("keys a hooked launch on its pool id, never on its zero pool", () => {
    // THE TRAP. Every v4 launch carries the same zero pool by construction, so
    // keying on `pool` would collapse the whole hooked line onto one entry and
    // each of those tokens would quote whichever of them traded last. Asserted
    // as two DIFFERENT keys for two launches that share a pool address.
    const a = venueKey({pool: "0x0000000000000000000000000000000000000000", poolId: V4_POOL});
    const b = venueKey({
      pool: "0x0000000000000000000000000000000000000000",
      poolId: "0x11d552bac6b992aff0da540b1d5241d9fc5d597801d3ffd4967631fe7a4c6132",
    });
    assert.notEqual(a, b);
    assert.equal(a, V4_POOL);
  });
});

describe("picking the newest v4 trade out of a page", () => {
  // token0 is the one leaving the pool in this log, so `tokenIsToken0: true`
  // makes it a buy and either way the quote leg is non-zero, which is all this
  // function needs to count it as a trade.
  const tokenIsToken0 = (id: string) => (id === V4_POOL ? true : undefined);

  it("finds the trade and carries the log's own timestamp", () => {
    const found = newestV4Trades([V4_LOG], tokenIsToken0, inUsdc);
    assert.deepEqual(found.get(V4_POOL), {block: 0x1204565, tsSec: 1788410507});
  });

  it("buckets by TOPIC, so two pools sharing the PoolManager do not merge", () => {
    // The v3 path buckets on `log.address` and every log here carries the same
    // one. If this bucketed the same way, the second pool's trade would
    // overwrite the first's and one of the two would vanish.
    const other = "0x11d552bac6b992aff0da540b1d5241d9fc5d597801d3ffd4967631fe7a4c6132";
    const second = {...V4_LOG, blockNumber: "0x1204999", topics: [V4_SWAP_TOPIC, other, V4_LOG.topics[2]]};
    const found = newestV4Trades([V4_LOG, second], (id) =>
      id === V4_POOL || id === other ? true : undefined,
      inUsdc
    );
    assert.equal(found.size, 2);
    assert.equal(found.get(V4_POOL)?.block, 0x1204565);
    assert.equal(found.get(other)?.block, 0x1204999);
  });

  it("drops a pool the caller did not ask about", () => {
    // topic0 is unauthenticated and the filter is only as good as the request,
    // so the answer is filtered again. A stranger's pool must not become
    // somebody's last trade.
    assert.equal(newestV4Trades([V4_LOG], () => undefined, inUsdc).size, 0);
  });

  it("ignores a log that is not a v4 Swap", () => {
    const notSwap = {...V4_LOG, topics: ["0xdeadbeef", V4_POOL]};
    assert.equal(newestV4Trades([notSwap], tokenIsToken0, inUsdc).size, 0);
  });

  it("keeps the highest block when a pool traded more than once", () => {
    const later = {...V4_LOG, blockNumber: "0x1204999", blockTimestamp: "0x6a98fd00"};
    const found = newestV4Trades([later, V4_LOG], tokenIsToken0, inUsdc);
    assert.equal(found.get(V4_POOL)?.block, 0x1204999);
  });
});

/// THE TAPE, which is the same logs the walk above already fetched, kept instead
/// of discarded.
///
/// Everything here is pure and everything here is where a plausible-looking row
/// is a false one: a sell printed as a buy, a token leg rendered as dollars, a
/// list sorted the wrong way up, and a list that looks complete and is not.

describe("keeping a whole page of v3 swaps for the tape", () => {
  it("keeps every swap, not one per pool", () => {
    // The whole difference from `newestTrades` beside it. Two swaps on one pool
    // are two rows on a tape and one entry on the board.
    const rows = tapeTradesFrom(decodePage([BUY, SELL], usdcIsToken0)).get(POOL) ?? [];
    assert.equal(rows.length, 2);
  });

  it("reads the side off the sign of the dollar leg and nothing else", () => {
    const rows = tapeTradesFrom(decodePage([BUY, SELL], usdcIsToken0)).get(POOL) ?? [];
    assert.deepEqual(rows.map((r) => r.side), ["buy", "sell"]);
  });

  it("carries both legs as magnitudes, the quote one and the token one", () => {
    // 🔴 THE TWO NUMBERS MUST NOT BE THE SAME WORD. `quoteRaw` is this pool's
    // quote leg, 6dp because this pool is quoted in USDC, and `token18` is the
    // token's own base units, 1e18 here, so a swapped pair is not a rounding
    // difference: it is a $59 buy rendered as $543 billion.
    const [buy, sell] = tapeTradesFrom(decodePage([BUY, SELL], usdcIsToken0)).get(POOL) ?? [];
    assert.equal(buy.quoteRaw, 59_400_000n);
    assert.equal(buy.token18, 543_413_436_909_258_294_599_833n);
    // The sell's dollar leg is negative on the log and a magnitude here: the
    // sign moved into `side`, so nothing downstream has to remember it.
    assert.equal(sell.quoteRaw, 861_975_730n);
    assert.equal(sell.token18, 8_359_020_943_138_928_630_440_155n);
  });

  it("numbers rows in log order and keys them to the venue", () => {
    const rows = tapeTradesFrom(decodePage([BUY, SELL], usdcIsToken0)).get(POOL) ?? [];
    assert.deepEqual(rows.map((r) => r.seq), [0, 1]);
    assert.deepEqual(rows.map((r) => r.venue), [POOL, POOL]);
  });

  it("classifies every row backwards when the orientation is inverted", () => {
    // Not a supported configuration. It is what an orientation read the wrong
    // way round does, and it does not throw: the token leg becomes the dollar
    // leg, so the buy above presents as a sell at a size 1e12 too large. This is
    // why the value comes off the Portal's launch record rather than from
    // sorting two addresses.
    const rows = tapeTradesFrom(decodePage([BUY, SELL], () => false)).get(POOL) ?? [];
    assert.deepEqual(rows.map((r) => r.side), ["sell", "buy"]);
    assert.equal(rows[0].quoteRaw, 543_413_436_909_258_294_599_833n);
  });

  it("inherits every drop the decode already made", () => {
    // A stranger's log, a zero-dollar swap and a malformed payload are all gone
    // before this function sees them. Asserted so the tape cannot grow a second
    // opinion about a question `decodePage` has already answered.
    assert.equal(tapeTradesFrom(decodePage([{...BUY, address: OTHER}], usdcIsToken0)).size, 0);
  });
});

describe("keeping a whole page of v4 swaps for the tape", () => {
  const tokenIsToken0 = (id: string) => (id === V4_POOL ? true : undefined);

  it("decodes the real log into one row with both legs", () => {
    const [row] = v4TapeTrades([V4_LOG], tokenIsToken0).get(V4_POOL) ?? [];
    // 🔴 token0 is NEGATIVE in this log, and on v4 that is the leg the SWAPPER
    // PAID - not the leg that left the pool. With the token on side zero, the
    // swapper paid the token, so this is a SELL. This assertion said "buy"
    // until the convention was measured; see lib/v4.ts, which pins a real Arc
    // pair proving it from `sqrtPriceX96`.
    //
    // The figures are the log's own two words; the orientation is chosen to
    // exercise the path rather than because it is this pool's real one, exactly
    // as the `newestV4Trades` block above notes.
    assert.equal(row.side, "sell");
    assert.equal(row.token18, 10_640_014n);
    assert.equal(row.quoteRaw, 7_416_074_408_123_315_864_183n);
    assert.equal(row.block, 0x1204565);
    assert.equal(row.tsSec, 1788410507);
  });

  it("swaps both legs AND the side when the orientation inverts", () => {
    // 🔴 THE SHARPEST EDGE ON THIS LINE. The same log, one boolean different,
    // and every number in the row moves to the other column while the row still
    // renders perfectly. `readSwapLegs` owns this, and it owns the VENUE too:
    // lib/v4.ts pins a real Arc v4 pair because the shared convention this once
    // used was measured wrong.
    const [row] = v4TapeTrades([V4_LOG], () => false).get(V4_POOL) ?? [];
    assert.equal(row.side, "buy");
    assert.equal(row.token18, 7_416_074_408_123_315_864_183n);
    assert.equal(row.quoteRaw, 10_640_014n);
  });

  it("numbers rows per pool, so two pools sharing the PoolManager do not share a key", () => {
    // Every v4 log on the chain comes from one emitter, so a counter kept across
    // the page rather than per pool would hand two rows in different pools the
    // same `seq` only by luck, and React would key one of them onto the other.
    const other = "0x11d552bac6b992aff0da540b1d5241d9fc5d597801d3ffd4967631fe7a4c6132";
    const twin = {...V4_LOG, topics: [V4_SWAP_TOPIC, other, V4_LOG.topics[2]]};
    const out = v4TapeTrades([V4_LOG, twin], () => true);
    assert.equal(out.get(V4_POOL)?.[0].seq, 0);
    assert.equal(out.get(other)?.[0].seq, 0);
  });

  it("drops a pool the caller did not ask about, and a log that is not a Swap", () => {
    assert.equal(v4TapeTrades([V4_LOG], () => undefined).size, 0);
    const notSwap = {...V4_LOG, topics: ["0xdeadbeef", V4_POOL]};
    assert.equal(v4TapeTrades([notSwap], tokenIsToken0).size, 0);
  });
});

describe("ordering the tape", () => {
  const row = (block: number, seq: number, venue = "0xa"): TapeTrade => ({
    venue,
    side: "buy",
    quoteRaw: 1n,
    token18: 1n,
    block,
    tsSec: null,
    seq,
  });

  it("puts the newest first", () => {
    const out = orderTape([row(10, 0), row(30, 0), row(20, 0)], 0, 10);
    assert.deepEqual(out.map((r) => r.block), [30, 20, 10]);
  });

  it("breaks a same-block tie on log order, latest log first", () => {
    // Two trades in one block are the same second, so this only decides which of
    // them a reader sees at the top. Later in the block is later in execution.
    const out = orderTape([row(10, 0), row(10, 2), row(10, 1)], 0, 10);
    assert.deepEqual(out.map((r) => r.seq), [2, 1, 0]);
  });

  it("shows no more than it was asked for", () => {
    assert.equal(orderTape([row(3, 0), row(2, 0), row(1, 0)], 0, 2).length, 2);
    assert.equal(orderTape([row(1, 0)], 0, 0).length, 0);
  });

  // 🔴 THE ONE THIS FUNCTION EXISTS FOR, and the only test here whose absence
  // would ship a strip that looks right and is not.
  //
  // The walk narrows: a pool is removed from the request the moment it answers,
  // so the second page is fetched only for pools that were SILENT on the first.
  // Rows read below the newest page are therefore a sample biased towards
  // whatever was quiet, and a tape that mixes them in is not "every trade,
  // newest first". It is that, plus a tail that omits exactly the pools a reader
  // is most likely to be watching. Below the floor there is no answer.
  it("drops every row below the completeness floor", () => {
    const busy = row(9_100, 0, "0xbusy");
    const quiet = row(8_900, 0, "0xquiet");
    const out = orderTape([busy, quiet], 9_000, 10);
    assert.deepEqual(out.map((r) => r.venue), ["0xbusy"]);
  });

  it("returns nothing when the floor is above every row", () => {
    // How a walk that asked about no pools at all renders: empty rather than
    // partial. `readLastTrades` floors the tape at head in that case.
    assert.deepEqual(orderTape([row(10, 0)], 11, 10), []);
  });
});

describe("what one tape row says about its age", () => {
  const at = {nowSec: 1788410507, nowBlock: 0x1204600};

  it("uses the log's own timestamp when it has one", () => {
    assert.equal(tradeAgeLabel({block: 0x1204565, tsSec: at.nowSec - 300}, at), "5m ago");
  });

  it("marks a block-derived age as an estimate", () => {
    // The path a proxy that strips `blockTimestamp` would take. A guessed clock
    // rendered as a real one is worse than an absent one, so it says "about".
    assert.equal(tradeAgeLabel({block: 0x1204600 - 0x9b, tsSec: null}, at), "about 1m ago");
  });
});

describe("the span the tape claims", () => {
  it("floors, so it never claims coverage the walk did not have", () => {
    assert.equal(formatSpan(119), "1m");
    assert.equal(formatSpan(60 * 60 - 1), "59m");
    assert.equal(formatSpan(3 * 3_600 + 59 * 60 + 59), "3h 59m");
  });

  it("says whole hours plainly", () => {
    assert.equal(formatSpan(3_600), "1h");
    assert.equal(formatSpan(2 * 3_600), "2h");
  });

  // 🔴 THE TWO SPANS ON ONE SCREEN MUST NOT CONTRADICT EACH OTHER. The tape
  // clamps its own span at the board's promise, and the clamp is only worth
  // anything if the clamped value RENDERS as that promise. It did not at first:
  // clamping against the raw block span gave "2h 31m" beside rows printing "No
  // trade in the last 2h", which is a pad claiming a wider window for the whole
  // board than for any token on it. Asserted against the constants rather than
  // against "2h" so that changing MAX_PAGES cannot quietly reopen the gap.
  it("renders the clamped span as exactly the phrase every row prints", () => {
    assert.equal(formatSpan(LOOKBACK_SECS), LOOKBACK_LABEL);
  });

  it("never prints 0m, which reads as a bug rather than as a short window", () => {
    // Reachable: the floor is a page boundary on an absolute grid, so head sits
    // one block above it roughly once every 9,000 blocks.
    assert.equal(formatSpan(0), "<1m");
    assert.equal(formatSpan(59), "<1m");
  });
});

/// THE BOARD'S $4 FLOOR. `/` opens sorted by last trade and someone kept a token
/// at the top with a stream of tiny buys, so the owner's rule is that a trade
/// under $4, buy or sell, does not count as a token's last trade.
///
/// The fixtures are the REAL logs above with only their two amount words resized;
/// every other word stays as the chain wrote it. The first test proves each one
/// really is the buy or the sell it is named for, and that is the whole risk on
/// this line: v3 signs from the pool's side and v4 from the swapper's, so a
/// boundary test that quietly exercised one direction twice would pass and prove
/// nothing about the other.
describe("the board's $4 floor on a last trade", () => {
  /// One ABI word for a signed amount, two's complement across all 32 bytes,
  /// which is how both real logs above carry a negative leg.
  const word = (n: bigint) => (n < 0n ? (1n << 256n) + n : n).toString(16).padStart(64, "0");
  const ONE_TOKEN = 10n ** 18n;
  const hexBlock = (b: number) => "0x" + b.toString(16);

  // v3, the ARGUS pool: USDC is token0, so amount0 is the dollar leg, signed from
  // the POOL's side. Dollars in and tokens out is a buy.
  const v3 = (pool: string, amount0: bigint, amount1: bigint, block: number) => ({
    ...BUY,
    address: pool,
    data: "0x" + word(amount0) + word(amount1) + BUY.data.slice(2 + 128),
    blockNumber: hexBlock(block),
  });
  const v3Buy = (usdc6: bigint, block = 100, pool = POOL) => v3(pool, usdc6, -ONE_TOKEN, block);
  const v3Sell = (usdc6: bigint, block = 100, pool = POOL) => v3(pool, -usdc6, ONE_TOKEN, block);
  const v3Usdc0 = (pool: string) => (pool === POOL || pool === OTHER ? true : undefined);

  // v4: with `tokenIsToken0` false USDC is token0 again, but the sign is the
  // SWAPPER's. Paying dollars and receiving tokens is a buy.
  const V4_OTHER = "0x11d552bac6b992aff0da540b1d5241d9fc5d597801d3ffd4967631fe7a4c6132";
  const v4 = (poolId: string, amount0: bigint, amount1: bigint, block: number) => ({
    ...V4_LOG,
    topics: [V4_SWAP_TOPIC, poolId, V4_LOG.topics[2]],
    data: "0x" + word(amount0) + word(amount1) + V4_LOG.data.slice(2 + 128),
    blockNumber: hexBlock(block),
  });
  const v4Buy = (usdc6: bigint, block = 100, id = V4_POOL) => v4(id, -usdc6, ONE_TOKEN, block);
  const v4Sell = (usdc6: bigint, block = 100, id = V4_POOL) => v4(id, usdc6, -ONE_TOKEN, block);
  const v4TokenFirst = (id: string) => (id === V4_POOL || id === V4_OTHER ? false : undefined);

  /// The board's chain from components/BoardControls.tsx, down to the address
  /// tie-break. The addresses are chosen so that tie-break puts the SPAMMER
  /// first: if the floor ever stops working and both rows read alike, the
  /// assertions below fail rather than passing on alphabetical luck.
  const lead = (spammer: number | null, quiet: number | null) =>
    [
      {address: "a-spammer", lastTradeBlock: spammer},
      {address: "b-quiet", lastTradeBlock: quiet},
    ]
      .sort((a, b) => byLastTrade(a, b) || a.address.localeCompare(b.address))
      .map((r) => r.address);

  it("is four dollars in USDC's 6dp units, not 18dp", () => {
    assert.equal(LAST_TRADE_MIN_USDC6, 4_000_000n);
  });

  it("builds a real buy and a real sell on each venue", () => {
    // Read back through the tape's own side reading, which owns each venue's
    // sign convention. Every test below leans on this one.
    const v3Rows =
      tapeTradesFrom(decodePage([v3Buy(4_000_000n), v3Sell(4_000_000n)], v3Usdc0)).get(POOL) ?? [];
    assert.deepEqual(
      v3Rows.map((r) => [r.side, r.quoteRaw]),
      [
        ["buy", 4_000_000n],
        ["sell", 4_000_000n],
      ]
    );
    const v4Rows = v4TapeTrades([v4Buy(4_000_000n), v4Sell(4_000_000n)], v4TokenFirst).get(V4_POOL) ?? [];
    assert.deepEqual(
      v4Rows.map((r) => [r.side, r.quoteRaw]),
      [
        ["buy", 4_000_000n],
        ["sell", 4_000_000n],
      ]
    );
  });

  it("does not count a $3.99 buy or a $3.99 sell on v3", () => {
    assert.equal(newestTrades(decodePage([v3Buy(3_990_000n)], v3Usdc0), inUsdc).size, 0);
    assert.equal(newestTrades(decodePage([v3Sell(3_990_000n)], v3Usdc0), inUsdc).size, 0);
  });

  it("counts a $4.00 buy and a $4.00 sell on v3", () => {
    assert.equal(newestTrades(decodePage([v3Buy(4_000_000n, 101)], v3Usdc0), inUsdc).get(POOL)?.block, 101);
    assert.equal(newestTrades(decodePage([v3Sell(4_000_000n, 102)], v3Usdc0), inUsdc).get(POOL)?.block, 102);
  });

  it("does not count a $3.99 buy or a $3.99 sell on v4", () => {
    assert.equal(newestV4Trades([v4Buy(3_990_000n)], v4TokenFirst, inUsdc).size, 0);
    assert.equal(newestV4Trades([v4Sell(3_990_000n)], v4TokenFirst, inUsdc).size, 0);
  });

  it("counts a $4.00 buy and a $4.00 sell on v4", () => {
    assert.equal(newestV4Trades([v4Buy(4_000_000n, 101)], v4TokenFirst, inUsdc).get(V4_POOL)?.block, 101);
    assert.equal(newestV4Trades([v4Sell(4_000_000n, 102)], v4TokenFirst, inUsdc).get(V4_POOL)?.block, 102);
  });

  it("sits exactly on $4: one base unit under is out, whichever way it is signed", () => {
    assert.equal(countsAsLastTrade(3_999_999n), false);
    assert.equal(countsAsLastTrade(-3_999_999n), false);
    assert.equal(countsAsLastTrade(4_000_000n), true);
    assert.equal(countsAsLastTrade(-4_000_000n), true);
    assert.equal(countsAsLastTrade(0n), false);
  });

  it("quotes the real trade under a later run of small ones, not the newest swap", () => {
    const v3Page = decodePage(
      [v3Buy(10_000_000n, 100), v3Buy(500_000n, 101), v3Sell(3_000_000n, 102)],
      v3Usdc0
    );
    assert.equal(newestTrades(v3Page, inUsdc).get(POOL)?.block, 100);
    const v4Page = [v4Buy(10_000_000n, 100), v4Buy(500_000n, 101), v4Sell(3_000_000n, 102)];
    assert.equal(newestV4Trades(v4Page, v4TokenFirst, inUsdc).get(V4_POOL)?.block, 100);
  });

  // 🔴 THE OWNER'S COMPLAINT, AS A TEST. The spammer's last real trade is OLDER
  // than the quiet token's, then thirty $3.99 buys land after both - every one
  // newer than anything the quiet token did, and each a cent under the floor.
  // Before the floor the spammer led the board; now the burst moves nothing.
  it("does not let a burst of tiny buys move a v3 token up the board", () => {
    const burst = Array.from({length: 30}, (_, i) => v3Buy(3_990_000n, 201 + i));
    const found = newestTrades(
      decodePage([v3Buy(20_000_000n, 150), ...burst, v3Buy(20_000_000n, 200, OTHER)], v3Usdc0),
      inUsdc
    );
    assert.equal(found.get(POOL)?.block, 150);
    assert.equal(found.get(OTHER)?.block, 200);
    assert.deepEqual(lead(found.get(POOL)?.block ?? null, found.get(OTHER)?.block ?? null), [
      "b-quiet",
      "a-spammer",
    ]);
  });

  it("does not let a burst of tiny buys move a v4 token up the board", () => {
    const burst = Array.from({length: 30}, (_, i) => v4Buy(3_990_000n, 201 + i));
    const found = newestV4Trades(
      [v4Buy(20_000_000n, 150), ...burst, v4Buy(20_000_000n, 200, V4_OTHER)],
      v4TokenFirst,
      inUsdc
    );
    assert.equal(found.get(V4_POOL)?.block, 150);
    assert.equal(found.get(V4_OTHER)?.block, 200);
    assert.deepEqual(lead(found.get(V4_POOL)?.block ?? null, found.get(V4_OTHER)?.block ?? null), [
      "b-quiet",
      "a-spammer",
    ]);
  });

  // The choice for this case: no last trade in the window. It sorts behind every
  // token with a real trade and prints the sentence a pool with no swaps at all
  // prints, so nothing about it reads as freshly traded.
  it("reads a token whose only trades were under $4 exactly like a quiet one", () => {
    const burst = Array.from({length: 30}, (_, i) => v3Buy(3_990_000n, 201 + i));
    const found = newestTrades(decodePage([...burst, v3Buy(20_000_000n, 100, OTHER)], v3Usdc0), inUsdc);
    assert.equal(found.get(POOL), undefined);
    assert.deepEqual(lead(found.get(POOL)?.block ?? null, found.get(OTHER)?.block ?? null), [
      "b-quiet",
      "a-spammer",
    ]);
    const at = {nowSec: 1788410507, nowBlock: 0x1204600, lookbackLabel: LOOKBACK_LABEL};
    assert.equal(lastTradeLabel(found.get(POOL), at), `No trade in the last ${LOOKBACK_LABEL}`);
    assert.equal(lastTradeLabel(found.get(POOL), at, true), lastTradeLabel(null, at, true));
  });

  it("leaves the tape's $1 floor where it was", () => {
    // Two floors, two questions. A $2 swap happened, so the tape prints it; it is
    // not big enough to be a token's last trade, so the board ignores it.
    assert.equal(TAPE_MIN_USDC6, 1_000_000n);
    const v3Page = decodePage([v3Buy(2_000_000n)], v3Usdc0);
    assert.equal(
      pricedRows(tapeTradesFrom(v3Page).get(POOL) ?? [], inUsdc).filter(aboveTapeDust).length,
      1
    );
    assert.equal(newestTrades(v3Page, inUsdc).size, 0);
    const v4Page = [v4Sell(2_000_000n)];
    assert.equal(
      pricedRows(v4TapeTrades(v4Page, v4TokenFirst).get(V4_POOL) ?? [], inUsdc).filter(aboveTapeDust)
        .length,
      1
    );
    assert.equal(newestV4Trades(v4Page, v4TokenFirst, inUsdc).size, 0);
  });
});

/// 🔴 THE QUOTE LEG IS NOT DOLLARS, WHICH IS THE DEFECT THIS BLOCK PINS.
///
/// Portal #6 records a quote per launch and five of its 168 launches trade
/// against ARGUS, an 18-decimal ERC-20, rather than against USDC's 6dp view.
/// Every figure in this file used to read the raw quote leg as 6dp dollars, so
/// those five rows were overstated by exactly 1e12 everywhere at once: the tape
/// printed "over $1,000T" beside real trades, and the $4 floor that keeps a
/// spammer off the top of the board was cleared by a swap worth a hundredth of
/// a cent.
///
/// The fixtures are the real Arc numbers. BABYARGUS block 20,677,090 is a buy
/// of 23,048.963250963843601576 ARGUS, which at $0.002092957492812051 is $48.24.
describe("a launch quoted in something other than USDC", () => {
  const ARGUS_BUY_RAW = 23_048_963_250_963_843_601_576n;
  const ARGUS_BUY_USDC6 = 48_240_500n;

  it("composes the quote leg into dollars instead of reading it as dollars", () => {
    assert.equal(tradeUsdc6(ARGUS_BUY_RAW, ARGUS_QUOTE), ARGUS_BUY_USDC6);
  });

  it("is the exact identity on a USDC-quoted launch, at every size", () => {
    // 🔴 THIS IS WHAT MAKES "COMPOSE EVERY ROW" SAFE RATHER THAN MERELY TIDY.
    // {USDC_QUOTE} carries 10**24 per whole unit at 6 decimals, so the
    // composition is `raw * 10**24 / 10**6 / 10**18`, and those cancel in
    // bigint with no truncation. If they did not, 163 of the pad's 168 launches
    // would have moved by a rounding step to fix five.
    for (const raw of [
      0n,
      1n,
      999_999n,
      1_000_000n,
      4_000_000n,
      59_400_000n,
      861_975_730n,
      123_456_789_012_345n,
      10n ** 24n + 7n,
    ]) {
      assert.equal(tradeUsdc6(raw, USDC_QUOTE), raw);
    }
  });

  it("has no dollar figure at all when the quote has no price", () => {
    // Never zero and never the raw leg wearing a dollar sign. The board drops
    // such a launch before a row exists, so this is the backstop.
    assert.equal(tradeUsdc6(ARGUS_BUY_RAW, null), null);
    assert.equal(countsAsLastTrade(null), false);
  });

  it("drops an unpriceable row rather than printing it", () => {
    const raw: TapeTrade = {
      venue: "0xa",
      side: "buy",
      quoteRaw: ARGUS_BUY_RAW,
      token18: 1n,
      block: 1,
      tsSec: null,
      seq: 0,
    };
    assert.equal(pricedRows([raw], () => null).length, 0);
    assert.deepEqual(
      pricedRows([raw], inArgus).map((r) => r.usdc6),
      [ARGUS_BUY_USDC6]
    );
  });

  it("stops an ARGUS swap worth a hundredth of a cent clearing the $4 floor", () => {
    // 🔴 THE FARMING THE OWNER'S RULE EXISTS TO STOP, WIDE OPEN ON FIVE ROWS.
    // 1e16 base units is 0.01 ARGUS, about two hundredths of a cent, and read
    // as a raw 6dp figure it is ten billion dollars. The floor saw ten billion.
    const dust = 10n ** 16n;
    assert.equal(countsAsLastTrade(dust), true, "the raw leg passes, which was the bug");
    assert.equal(countsAsLastTrade(tradeUsdc6(dust, ARGUS_QUOTE)), false);
    // And a real $48 trade still counts, so the fix is not simply a stricter
    // floor that hides the five rows.
    assert.equal(countsAsLastTrade(tradeUsdc6(ARGUS_BUY_RAW, ARGUS_QUOTE)), true);
  });

  it("keeps the tape's $1 floor meaningful on an ARGUS pool", () => {
    // 400 ARGUS is $0.83, under the strip's dollar; 500 is $1.04, over it.
    // Both are astronomically over the floor when read as raw 6dp units, which
    // is why the strip's dust rule did nothing at all on these launches.
    const under = 400n * 10n ** 18n;
    const over = 500n * 10n ** 18n;
    const row = (quoteRaw: bigint, seq: number): TapeTrade => ({
      venue: "0xa",
      side: "buy",
      quoteRaw,
      token18: 1n,
      block: 1,
      tsSec: null,
      seq,
    });
    const kept = pricedRows([row(under, 0), row(over, 1)], inArgus).filter(aboveTapeDust);
    assert.deepEqual(kept.map((r) => r.seq), [1]);
  });
});
