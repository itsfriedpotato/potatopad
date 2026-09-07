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
  LOOKBACK_LABEL,
  byLastTrade,
  formatAge,
  lastTradeLabel,
  newestTrades,
  newestV4Trades,
  venueKey,
} from "./lastTrade";
import {V4_SWAP_TOPIC} from "./v4";

const POOL = "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02";
const OTHER = "0x0069cb6f70e2f848405f4483f232274c720ce6f9";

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
    const found = newestTrades(decodePage([BUY, SELL], usdcIsToken0));
    assert.equal(found.size, 1);
    assert.deepEqual(found.get(POOL), {block: SELL_BLOCK, tsSec: SELL_TS});
  });

  // Also reversed. A pool being actively sold used to read as "No buy in the
  // last 2h" while its price moved, which is the opposite of what a recency
  // column is for - the sell was on a page the walk had already fetched.
  it("finds the sell in a page that only sold", () => {
    const found = newestTrades(decodePage([SELL], usdcIsToken0));
    assert.equal(found.size, 1);
    assert.deepEqual(found.get(POOL), {block: SELL_BLOCK, tsSec: SELL_TS});
  });

  // The one thing the widening must NOT swallow: a swap that moved no dollars
  // is not a trade anybody made, and it must not stamp a fresh age on a pool.
  it("still drops a zero-dollar swap", () => {
    assert.equal(newestTrades(new Map([[POOL, [{block: 9, tsSec: 1, usdc6: 0n}]]])).size, 0);
  });

  it("classifies every swap backwards when the orientation is inverted", () => {
    // Not a supported configuration - it is what happens when `tokenIsToken0` is
    // read the wrong way round. It does not throw. It reads the token leg as
    // dollars, so the SELL's positive token amount presents as a buy and the
    // real buy disappears, and the board reorders under a label still saying
    // "Last trade". This is why the orientation comes off the Portal's launch
    // record rather than from sorting the two addresses.
    const found = newestTrades(decodePage([BUY, SELL], () => false));
    assert.equal(found.get(POOL)?.block, 0x1204925);
  });

  it("drops a log from a pool the caller did not ask about", () => {
    // topic0 is unauthenticated: any contract on Arc can emit the Swap topic
    // carrying any payload, so the address filter on the request is the only
    // thing making this a pad reading, and decodePage restates it over the
    // answer. A stranger's log must not become somebody's last buy.
    const found = newestTrades(decodePage([{...BUY, address: OTHER}], usdcIsToken0));
    assert.equal(found.size, 0);
  });

  it("keeps the highest block when a pool bought more than once", () => {
    const found = newestTrades(
      decodePage([{...BUY, blockNumber: "0x1204999", blockTimestamp: "0x6a98fd00"}, BUY], usdcIsToken0)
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
    const found = newestV4Trades([V4_LOG], tokenIsToken0);
    assert.deepEqual(found.get(V4_POOL), {block: 0x1204565, tsSec: 1788410507});
  });

  it("buckets by TOPIC, so two pools sharing the PoolManager do not merge", () => {
    // The v3 path buckets on `log.address` and every log here carries the same
    // one. If this bucketed the same way, the second pool's trade would
    // overwrite the first's and one of the two would vanish.
    const other = "0x11d552bac6b992aff0da540b1d5241d9fc5d597801d3ffd4967631fe7a4c6132";
    const second = {...V4_LOG, blockNumber: "0x1204999", topics: [V4_SWAP_TOPIC, other, V4_LOG.topics[2]]};
    const found = newestV4Trades([V4_LOG, second], (id) =>
      id === V4_POOL || id === other ? true : undefined
    );
    assert.equal(found.size, 2);
    assert.equal(found.get(V4_POOL)?.block, 0x1204565);
    assert.equal(found.get(other)?.block, 0x1204999);
  });

  it("drops a pool the caller did not ask about", () => {
    // topic0 is unauthenticated and the filter is only as good as the request,
    // so the answer is filtered again. A stranger's pool must not become
    // somebody's last trade.
    assert.equal(newestV4Trades([V4_LOG], () => undefined).size, 0);
  });

  it("ignores a log that is not a v4 Swap", () => {
    const notSwap = {...V4_LOG, topics: ["0xdeadbeef", V4_POOL]};
    assert.equal(newestV4Trades([notSwap], tokenIsToken0).size, 0);
  });

  it("keeps the highest block when a pool traded more than once", () => {
    const later = {...V4_LOG, blockNumber: "0x1204999", blockTimestamp: "0x6a98fd00"};
    const found = newestV4Trades([later, V4_LOG], tokenIsToken0);
    assert.equal(found.get(V4_POOL)?.block, 0x1204999);
  });
});
