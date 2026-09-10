/// The trades table's data layer, checked against logs the CHAIN produced.
///
/// WHY EVERY FIXTURE HERE IS A REAL LOG. Nothing in lib/trades.ts is an
/// invention; it is a reading of three conventions somebody else wrote - v3's
/// `Swap` shape, v4's `Swap` shape, and the sign both of them use. A test that
/// encodes my understanding of a convention and then checks it against my own
/// encoding of that same understanding measures nothing at all, and this
/// repository has the receipt: lib/v4.test.ts records a hand-decode of a real
/// v4 log that got the sign backwards and looked entirely plausible.
///
/// The five logs below were pulled off Arc mainnet on 2026-09-08 with
/// `eth_getLogs` and pasted whole - block numbers, timestamps, topics and all -
/// rather than retyped field by field. They cover BOTH VENUES and BOTH
/// ORIENTATIONS, which is the matrix that matters:
///
///   $ARGUS  0xeCe5cA8b…  v3 pool 0x6a3bacaa…  token is currency1
///   $ARCASH 0x0BFFa97f…  v3 pool 0x7dbcec05…  token is currency0
///   $LOCK   0x7c216797…  v4 pool id 0x3ffd6f86…  token is currency1
///   $GARC   0x6B5092e9…  v4 pool id 0x1ed028b7…  token is currency1
///
/// $ARCASH is the load-bearing one. It is the only launch of the four that
/// sorted BELOW the quote asset, so it is the only fixture where an orientation
/// bug changes the answer - and an orientation bug does not throw, it reads the
/// token leg as the dollar leg and calls every buy a sell.
import {strict as assert} from "node:assert";
import {test} from "node:test";

import {formatTokenPrice} from "./arc";
import {decodeSwap, usdcPerTokenX18} from "./candles";
import {
  attachAccounts,
  byNewestFirst,
  classifyVia,
  decodeTradePage,
  decodeV3Trades,
  decodeV4Trades,
  priceWadFromLegs,
  spanLabelFor,
  readBatchAnswers,
  tradeLogFilter,
  venueCacheKey,
  type Trade,
  type TradeLog,
  type TradeVenue,
  type TxParties,
} from "./trades";
import {decodeSwapLog, V4_SWAP_TOPIC} from "./v4";

/* -------------------------------- the venues ------------------------------- */

/// Read from the Portals' own `launches` records on 2026-09-08, not inferred by
/// sorting addresses. `tokenIsToken0` is the field a launch record states, and
/// deriving it instead agrees today and stops agreeing the day the quote asset
/// moves - silently.
const ARGUS: Extract<TradeVenue, {kind: "v3"}> = {
  kind: "v3",
  pool: "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02",
  tokenIsToken0: false,
  decimals: 18,
};

const ARCASH: Extract<TradeVenue, {kind: "v3"}> = {
  kind: "v3",
  pool: "0x7dbcec05f12b14e21a79a0dc15ea9859322a4ab2",
  tokenIsToken0: true,
  decimals: 18,
};

/// Built as `poolIdFor(token, {fee: 10000, tickSpacing: 200, hooks: <the
/// launch's hook>})` and CONFIRMED against the chain: `StateView.getSlot0` on
/// this id answers a non-zero sqrt price, and the same id at spacing 2000
/// answers zero. A pool id built from the wrong spacing is not a wrong number,
/// it names a pool that does not exist and every read against it answers zero
/// without failing.
const LOCK: Extract<TradeVenue, {kind: "v4"}> = {
  kind: "v4",
  poolId: "0x3ffd6f8627ba1bd81f74259e376a20face4736640bcc958ca92f10eb4e346f1c",
  tokenIsToken0: false,
  decimals: 18,
};

const GARC: Extract<TradeVenue, {kind: "v4"}> = {
  kind: "v4",
  poolId: "0x1ed028b7656656cd4451b96464e3142f1037862af920be1c58a4f4279eef83ff",
  tokenIsToken0: false,
  decimals: 18,
};

/* ------------------------------- the fixtures ------------------------------ */

/// $ARGUS, block 19,883,602. topics[1] is `sender` and it is SwapRouter02
/// (`0x53bf6b06…`), which is exactly the address a naive "Trader" column would
/// print on nearly every row of this pool.
const ARGUS_BUY: TradeLog = {
  address: "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02",
  topics: [
    "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
    "0x00000000000000000000000053bf6b0684ec7ef91e1387da3d1a1769bc5a6f77",
    "0x000000000000000000000000f0979b4c5b9b609342d84ebe3998a6a3b29f5a94",
  ],
  data:
    "0x" +
    "00000000000000000000000000000000000000000000000000000000013090c0" +
    "fffffffffffffffffffffffffffffffffffffffffffff9d811c48c225c718c78" +
    "00000000000000000000000000000000024926d3617961a859b1281d39da8256" +
    "0000000000000000000000000000000000000000000000001bcc51bd981a8970" +
    "000000000000000000000000000000000000000000000000000000000005544d",
  blockNumber: "0x12f6652",
  blockTimestamp: "0x6aa0aa69",
  transactionHash: "0x417eddea451c44b4f08ddc2d4ff3a5b7391cd8e1584ac2fc430802f7e5ad1169",
  logIndex: "0xc",
};

/// The same pool the other way round, block 19,882,833.
const ARGUS_SELL: TradeLog = {
  address: "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02",
  topics: [
    "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
    "0x00000000000000000000000053bf6b0684ec7ef91e1387da3d1a1769bc5a6f77",
    "0x00000000000000000000000021247d6c3444495e73799defdf6b158e9265e1dd",
  ],
  data:
    "0x" +
    "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffe820080" +
    "0000000000000000000000000000000000000000000007e0862588ca70a8dd25" +
    "0000000000000000000000000000000002495f84871550f23e01637d3d32d10c" +
    "0000000000000000000000000000000000000000000000001bcc51bd981a8970" +
    "0000000000000000000000000000000000000000000000000000000000055455",
  blockNumber: "0x12f6351",
  blockTimestamp: "0x6aa0a8e4",
  transactionHash: "0x36bbf56e84c7e731576ef0f20c39c291cdec3e13505e7748e00638fd8cfa0501",
  logIndex: "0x7",
};

/// $ARCASH, block 19,882,693. THE ORIENTATION FLIP: this token sorted BELOW
/// `0x3600…`, so the dollar leg is `amount1` here where it is `amount0` on
/// $ARGUS. Same decoder, opposite word.
const ARCASH_BUY: TradeLog = {
  address: "0x7dbcec05f12b14e21a79a0dc15ea9859322a4ab2",
  topics: [
    "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
    "0x00000000000000000000000053bf6b0684ec7ef91e1387da3d1a1769bc5a6f77",
    "0x000000000000000000000000db115ab22b8226c72eedd60524c382cfef749b59",
  ],
  data:
    "0x" +
    "ffffffffffffffffffffffffffffffffffffffffffffe872e9eaa6f2d9bf7c65" +
    "0000000000000000000000000000000000000000000000000000000002f34f60" +
    "00000000000000000000000000000000000000000000005a379067b47bfc52ea" +
    "00000000000000000000000000000000000000000000000017ea990f17a24f7d" +
    "fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa9acc",
  blockNumber: "0x12f62c5",
  blockTimestamp: "0x6aa0a89d",
  transactionHash: "0x82c92581a503a6f7ed1251ed3105caf4dd2465c6600a384046b24c32ddf497e4",
  logIndex: "0xd",
};

/// $LOCK, block 19,884,662. Emitted by the PoolManager singleton, so `address`
/// says nothing and `topics[1]` - the pool id - is the only thing that makes
/// this $LOCK's swap rather than any other v4 pool's on the chain. `topics[2]`
/// is the UniversalRouter, which carried every v4 swap measured on this chain.
const LOCK_SELL: TradeLog = {
  address: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
  topics: [
    V4_SWAP_TOPIC,
    "0x3ffd6f8627ba1bd81f74259e376a20face4736640bcc958ca92f10eb4e346f1c",
    "0x0000000000000000000000004fca4a51ab4f23a7447b3284fbd7d73289a89fb1",
  ],
  data:
    "0x" +
    "00000000000000000000000000000000000000000000000000000000167fb256" +
    "ffffffffffffffffffffffffffffffffffffffffffe83354569fb6e9f4585443" +
    "0000000000000000000000000000000010ebdcd411e19b05a186badea162b219" +
    "00000000000000000000000000000000000000000000000015dba887cc46b791" +
    "000000000000000000000000000000000000000000000000000000000005f0b5" +
    "0000000000000000000000000000000000000000000000000000000000002710",
  blockNumber: "0x12f6a76",
  blockTimestamp: "0x6aa0ac82",
  transactionHash: "0x7c49a2acbdf6bf0c066002ebfbccdbb51e4ed6651ac2b18bf065126082699b27",
  logIndex: "0x3",
};

/// $GARC, block 19,884,699. Same emitter as $LOCK, different pool id - which is
/// the whole reason the v4 decoder buckets on the topic.
const GARC_BUY: TradeLog = {
  address: "0x8366a39cc670b4001a1121b8f6a443a643e40951",
  topics: [
    V4_SWAP_TOPIC,
    "0x1ed028b7656656cd4451b96464e3142f1037862af920be1c58a4f4279eef83ff",
    "0x0000000000000000000000004fca4a51ab4f23a7447b3284fbd7d73289a89fb1",
  ],
  data:
    "0x" +
    "fffffffffffffffffffffffffffffffffffffffffffffffffffffffff72611e0" +
    "000000000000000000000000000000000000000000052fd19e3747ff46ad5dae" +
    "000000000000000000000000000000000c311048b53f3931d9d5bc38169f78e2" +
    "00000000000000000000000000000000000000000000000015dba887cc46b791" +
    "000000000000000000000000000000000000000000000000000000000005d718" +
    "0000000000000000000000000000000000000000000000000000000000002710",
  blockNumber: "0x12f6a9b",
  blockTimestamp: "0x6aa0ac94",
  transactionHash: "0xc026d644e4a8f727bd409e6b7ff5a31f1e7971af14856f55e78b706422dfcf29",
  logIndex: "0x1a",
};

const only = (page: {trades: Trade[]}): Trade => {
  assert.equal(page.trades.length, 1, "expected exactly one decoded trade");
  return page.trades[0];
};

/* --------------------------------- pricing -------------------------------- */

test("price is USDC 6dp-units per whole token at 1e18, the convention this app already renders", () => {
  // One whole 18dp token for two whole dollars.
  const p = priceWadFromLegs(2_000_000n, 10n ** 18n, 18);
  assert.equal(p, 2n * 10n ** 24n);
  // 🔴 THE ASSERTION THAT PINS THE SCALE. `formatTokenPrice` divides by 1e24,
  // so if this were v4.ts's `priceFromSqrtX96` convention - whole USDC rather
  // than 6dp units, a factor of 1e6 smaller - the same number would render as
  // "$0.000002" and look like a perfectly reasonable memecoin price.
  assert.equal(formatTokenPrice(p.toString()), "$2.00");
});

test("a zero token leg answers zero rather than dividing by it", () => {
  assert.equal(priceWadFromLegs(1_000_000n, 0n, 18), 0n);
  assert.equal(priceWadFromLegs(0n, 10n ** 18n, 18), 0n);
});

/* ----------------------------------- v3 ----------------------------------- */

test("a REAL v3 buy decodes with the dollar leg, the token leg and the side it actually had", () => {
  const t = only(decodeV3Trades([ARGUS_BUY], ARGUS));
  assert.equal(t.side, "buy");
  // $19.96 in the 6-decimal view. A native-18 read of the same word would be
  // 19,960,000 wei of an 18dp balance, which is $0.00000000000000002.
  assert.equal(t.usdc6, 19_960_000n);
  assert.equal(t.token18, 29_070_788_357_892_965_561_224n);
  assert.equal(t.priceWad, 686_599_886_947_362_084_110n);
  assert.equal(formatTokenPrice(t.priceWad.toString()), "$0.0006865");
  assert.equal(t.block, 19_883_602);
  assert.equal(t.tsSec, 1_788_914_281);
  assert.equal(t.logIndex, 12);
  assert.equal(t.txHash, ARGUS_BUY.transactionHash);
});

test("a REAL v3 sell decodes as a sell, from the same pool and the same decoder", () => {
  const t = only(decodeV3Trades([ARGUS_SELL], ARGUS));
  assert.equal(t.side, "sell");
  assert.equal(t.usdc6, 25_034_624n);
  assert.equal(t.token18, 37_198_302_335_176_731_581_733n);
  // Sells fill BELOW buys in the same pool - the 1% fee tier sits on the input
  // leg either way - so a decoder that had the side backwards would also have
  // these two prices the wrong way round.
  assert.ok(t.priceWad < 686_599_886_947_362_084_110n);
});

test("the OTHER orientation decodes with the same code: $ARCASH sorts below the quote", () => {
  const t = only(decodeV3Trades([ARCASH_BUY], ARCASH));
  assert.equal(t.side, "buy");
  // 🔴 THE DOLLAR LEG IS `amount1` HERE. Read at $ARGUS's orientation this
  // would report a "$0.000000000000111217" trade for 49.5 tokens.
  assert.equal(t.usdc6, 49_500_000n);
  assert.equal(t.token18, 111_217_011_296_351_243_240_347n);
  assert.equal(t.priceWad, 445_075_797_515_375_000_233n);
});

test("reading the orientation backwards inverts the side AND moves the price by 1e12", () => {
  const right = only(decodeV3Trades([ARGUS_BUY], ARGUS));
  const wrong = only(decodeV3Trades([ARGUS_BUY], {...ARGUS, tokenIsToken0: true}));
  // Neither of these throws, which is the entire point of asserting it. The
  // wrong one is a complete, plausible-looking row.
  assert.equal(right.side, "buy");
  assert.equal(wrong.side, "sell");
  assert.equal(right.usdc6, wrong.token18);
  assert.equal(right.token18, wrong.usdc6);
  // ~1e-3 dollars against ~1e9 dollars: a factor of 1e12 in the price, exactly
  // the gap between the 18dp and 6dp views of Arc's one USDC balance.
  assert.ok(wrong.priceWad / right.priceWad > 10n ** 11n);
});

test("a v3 page drops a log from a pool the caller did not ask about", () => {
  // topic0 is unauthenticated, so the address filter on the REQUEST is the only
  // thing making these one pool's trades. This is that filter restated over the
  // answer: two real pools, one venue, one row.
  const page = decodeV3Trades([ARGUS_BUY, ARCASH_BUY], ARGUS);
  assert.equal(page.trades.length, 1);
  assert.equal(page.trades[0].txHash, ARGUS_BUY.transactionHash);
});

/* ----------------------------------- v4 ----------------------------------- */

/// 🔴 THESE TWO FIXTURES WERE NAMED FOR THE WRONG SIDE UNTIL 2026-09-09, and
/// the tests asserted the wrong name back. The decoder shared one sign
/// convention between v3 and v4, and v4 does not use it - so every hooked
/// launch on the pad showed its buys as sells and its sells as buys, on the
/// token page, on the tape, and in `argus_fills.kind`.
///
/// The sides below are now established from the ERC-20 `Transfer` logs in the
/// SAME transaction - where the token actually went - which is independent of
/// the `Swap` event's amount signs and therefore cannot be wrong in the same
/// way as the thing it is checking. Both were read off Arc mainnet:
///
///   0x7c49a2ac  trader 0xde317b11 PAID 28,771,823,211,713,832,182,852,541
///               $LOCK and RECEIVED 362,482,020 USDC   -> a SELL
///   0xc026d644  trader 0xec57c016 PAID 148,500,000 USDC and RECEIVED $GARC
///               -> a BUY. The swap leg is the GROSS 6,270,447,092,939,567,
///               934,561,710; the trader got 6,207,742,622,010,172,255,216,093
///               and the hook's 1% went to the splitter. The two sum exactly,
///               which is what proves it is this trade and not a neighbour.
///
/// Check a decoder change against these AND against $ARCASH: ARCASH is a v3
/// canary and cannot see a v4 convention error at all.
test("a REAL v4 sell decodes: the trader paid the token and took dollars", () => {
  const t = only(decodeV4Trades([LOCK_SELL], LOCK));
  assert.equal(t.side, "sell");
  assert.equal(t.usdc6, 377_467_478n);
  assert.equal(t.token18, 28_771_823_211_713_832_182_852_541n);
  assert.equal(t.priceWad, 13_119_345_104_495_226_882n);
  assert.equal(formatTokenPrice(t.priceWad.toString()), "$0.00001311");
  assert.equal(t.block, 19_884_662);
  assert.equal(t.tsSec, 1_788_914_818);
  assert.equal(t.logIndex, 3);
});

test("a REAL v4 buy decodes: the trader paid dollars and took the token", () => {
  const t = only(decodeV4Trades([GARC_BUY], GARC));
  assert.equal(t.side, "buy");
  assert.equal(t.usdc6, 148_500_000n);
  assert.equal(t.token18, 6_270_447_092_939_567_934_561_710n);
  assert.equal(t.priceWad, 23_682_521_804_100_514_034n);
});

test("v4 buckets by POOL ID, not by the address every v4 pool shares", () => {
  // 🔴 THE TWO LOGS HAVE THE SAME `address`. A decoder that keyed on it
  // would hand $GARC's orientation to $LOCK's swap and count both as one pool's
  // - which is fine today with two hooked launches priced similarly, and stops
  // being fine the moment one of them sorts the other side of the quote.
  assert.equal(LOCK_SELL.address, GARC_BUY.address);
  const page = decodeV4Trades([LOCK_SELL, GARC_BUY], LOCK);
  assert.equal(page.trades.length, 1);
  assert.equal(page.trades[0].txHash, LOCK_SELL.transactionHash);
});

test("neither venue's decoder accepts the other's log, because the events differ entirely", () => {
  // Same event NAME, different topic0, different word widths. A v4 log fed to
  // the v3 decoder must not produce an int256 read of two int128 fields.
  assert.equal(decodeV3Trades([LOCK_SELL], {...ARGUS, pool: LOCK_SELL.address as `0x${string}`}).trades.length, 0);
  assert.equal(decodeV4Trades([ARGUS_BUY], {...LOCK, poolId: ARGUS_BUY.topics![1] as `0x${string}`}).trades.length, 0);
});

test("the dispatcher sends each venue to its own decoder", () => {
  assert.equal(decodeTradePage([ARGUS_BUY], ARGUS).trades.length, 1);
  assert.equal(decodeTradePage([LOCK_SELL], LOCK).trades.length, 1);
  assert.equal(decodeTradePage([ARGUS_BUY], LOCK).trades.length, 0);
});

/* ------------------------- what a page must not render --------------------- */

test("a swap with no dollar leg is the pool's own move and is not a trade", () => {
  const zeroQuote: TradeLog = {
    ...ARGUS_BUY,
    data:
      "0x" +
      "0000000000000000000000000000000000000000000000000000000000000000" +
      "fffffffffffffffffffffffffffffffffffffffffffff9d811c48c225c718c78" +
      "00000000000000000000000000000000024926d3617961a859b1281d39da8256" +
      "0000000000000000000000000000000000000000000000001bcc51bd981a8970" +
      "000000000000000000000000000000000000000000000000000000000005544d",
  };
  const page = decodeV3Trades([zeroQuote], ARGUS);
  assert.equal(page.trades.length, 0);
  // Not a sign violation and not a malformed log. It is a real event that is
  // not a trade, so nothing is counted either.
  assert.equal(page.signViolations, 0);
  assert.equal(page.unidentified, 0);
});

test("two same-signed legs are counted as a decode failure, never rendered", () => {
  // A real swap has one leg in and one out. Both positive can only mean the
  // int256 read is wrong, in which case the row is nonsense rather than small.
  const impossible: TradeLog = {
    ...ARGUS_BUY,
    data:
      "0x" +
      "00000000000000000000000000000000000000000000000000000000013090c0" +
      "0000000000000000000000000000000000000000000006286ee3b7dda38e7388" +
      "00000000000000000000000000000000024926d3617961a859b1281d39da8256" +
      "0000000000000000000000000000000000000000000000001bcc51bd981a8970" +
      "000000000000000000000000000000000000000000000000000000000005544d",
  };
  const page = decodeV3Trades([impossible], ARGUS);
  assert.equal(page.trades.length, 0);
  assert.equal(page.signViolations, 1);
});

test("a log with no transaction hash is dropped and counted, not rendered without one", () => {
  // Without a hash there is no trader to look up and no way to say the row is
  // the same trade as another; without a log index two trades in one block
  // cannot be ordered. Both known Arc endpoints send both, so this is the path
  // a proxy in front of one would take - and it must lose the row visibly.
  const {transactionHash: _h, ...noHash} = ARGUS_BUY;
  const {logIndex: _i, ...noIndex} = ARGUS_BUY;
  const page = decodeV3Trades([noHash as TradeLog, noIndex as TradeLog], ARGUS);
  assert.equal(page.trades.length, 0);
  assert.equal(page.unidentified, 2);
});

test("a timestamp the endpoint did not send is null, never an estimate", () => {
  const {blockTimestamp: _t, ...noTs} = ARGUS_BUY;
  assert.equal(only(decodeV3Trades([noTs as TradeLog], ARGUS)).tsSec, null);
});

/* --------------------------------- ordering -------------------------------- */

test("newest first orders by block, then by log index inside a block", () => {
  const at = (block: number, logIndex: number): Trade => ({
    side: "buy",
    usdc6: 1n,
    token18: 1n,
    priceWad: 1n,
    account: null,
    accountSource: "unknown",
    via: null,
    viaKind: null,
    tsSec: null,
    block,
    txHash: "0x00",
    logIndex,
  });
  const rows = [at(10, 0), at(12, 1), at(12, 5), at(11, 9)];
  rows.sort(byNewestFirst);
  assert.deepEqual(
    rows.map((r) => [r.block, r.logIndex]),
    [
      [12, 5],
      [12, 1],
      [11, 9],
      [10, 0],
    ],
  );
});

/* --------------------------------- viaKind --------------------------------- */

/// $ARGUS's own machinery, off the launch record. The token itself appeared as
/// `via` on 2.6% of live rows and $ARCASH's on 4.5%: those are tax swap-backs,
/// where the submitter is a keeper rather than somebody who chose to trade.
const ARGUS_SELF = ["0xece5ca8bf9220718e5727754026757512212cb3c"] as const;

test("a transaction sent to the launch's OWN machinery is not a trader's", () => {
  // 🔴 10.4% OF LIVE ROWS. Rendering one of these as somebody's BUY under an
  // account heading fabricates a trade that nobody made.
  assert.equal(classifyVia("0xece5ca8bf9220718e5727754026757512212cb3c", ARGUS_SELF), "self");
  // Case must not decide it. The launch record is checksummed and a log is not.
  assert.equal(classifyVia("0xECE5CA8BF9220718E5727754026757512212CB3C", ARGUS_SELF), "self");
});

test("an ordinary routed trade is 'contract', which claims nothing about which", () => {
  // 0x919c548e... carried 35.6% of live rows and appears in no repo constant.
  // There is deliberately no "router" member to put it in.
  assert.equal(classifyVia("0x919c548ea8a779e0e551ef35f6aba65565b140a7", ARGUS_SELF), "contract");
});

test("no callee at all means the submitter reached the pool directly", () => {
  // The one case where the account is unambiguously the trader, and it needs no
  // list to decide: the absence of a `to` is itself the fact.
  assert.equal(classifyVia(null, ARGUS_SELF), "eoa");
  assert.equal(classifyVia(null, undefined), "eoa");
});

test("without the launch's addresses it says NOTHING rather than 'ordinary'", () => {
  // 🔴 THE DEGRADATION DIRECTION IS THE POINT. A caller that forgets to pass
  // `selfAddresses` must get null, meaning "we cannot say", and not "contract",
  // which a table would render as an ordinary trader. Silence is recoverable; a
  // confident wrong label is not.
  assert.equal(classifyVia("0xece5ca8bf9220718e5727754026757512212cb3c", undefined), null);
  assert.equal(classifyVia("0x919c548ea8a779e0e551ef35f6aba65565b140a7", undefined), null);
  // An unresolved account cannot be classified either, whatever the list says.
  assert.equal(classifyVia(null, ARGUS_SELF, false), null);
});

test("attachAccounts tags the row, and an unresolved row is tagged null not 'contract'", () => {
  const t = only(decodeV3Trades([ARGUS_BUY], ARGUS));
  const machinery = new Map<string, TxParties>([
    [t.txHash.toLowerCase(), {from: "0x60a5ea5697ed94ed2e2d5d2b7e79e273e04ed0a1", to: ARGUS_SELF[0]}],
  ]);
  const [tagged] = attachAccounts([t], machinery, ARGUS_SELF);
  assert.equal(tagged.viaKind, "self");
  assert.equal(tagged.account, "0x60a5ea5697ed94ed2e2d5d2b7e79e273e04ed0a1");

  const [untagged] = attachAccounts([t], new Map(), ARGUS_SELF);
  assert.equal(untagged.account, null);
  assert.equal(untagged.viaKind, null);
});

/* ----------------------------------- span ---------------------------------- */

test("a span is floored to a whole unit, so the sentence never over-claims", () => {
  // 108,000 blocks at the measured 0.506s is 15.18 hours, and the label says 15.
  assert.equal(spanLabelFor(108_000), "15h");
  assert.equal(spanLabelFor(9_000), "1h");
  assert.equal(spanLabelFor(1_000), "8m");
  assert.equal(spanLabelFor(0), "0m");
  assert.equal(spanLabelFor(1_000_000), "5d");
});

/* --------------------------------- identity -------------------------------- */

test("the account is the transaction's submitter, and it is NOT the log's sender", () => {
  const t = only(decodeV3Trades([ARGUS_BUY], ARGUS));
  // Both of these came off the chain: `sender` in topics[1] is SwapRouter02,
  // and `eth_getTransactionByHash` on the same trade answered a different
  // address entirely. This is the measurement the whole discriminator exists
  // for - the router is not the trader, and on this pool it is the SAME router
  // on nearly every row.
  const router = "0x53bf6b0684ec7ef91e1387da3d1a1769bc5a6f77";
  const submitter = "0xf0979b4c5b9b609342d84ebe3998a6a3b29f5a94";
  const calledContract = "0xf28c138a39c234554c847dbef467b073ddbd7451";
  assert.equal(ARGUS_BUY.topics![1], "0x" + "0".repeat(24) + router.slice(2));

  const [row] = attachAccounts([t], new Map([[t.txHash.toLowerCase(), {from: submitter, to: calledContract}]]));
  assert.equal(row.account, submitter);
  assert.equal(row.accountSource, "tx-sender");
  // `via` is what lets a UI say "through 0xf28c…" rather than asserting the
  // strong reading. This one is neither SwapRouter02 nor the UniversalRouter -
  // it is a third contract, which is exactly the case where the submitter may
  // not be the beneficiary.
  assert.equal(row.via, calledContract);
  assert.notEqual(row.account, router);
});

test("an account that could not be resolved stays BLANK rather than falling back", () => {
  const t = only(decodeV3Trades([ARGUS_BUY], ARGUS));
  // 🔴 THE FALLBACK THAT MUST NOT EXIST. Every address in reach at this
  // point - the log's `sender`, its `recipient`, the previous row's trader - is
  // a router or somebody else, and a table of plausible wrong addresses is
  // worse than a table of blanks because nothing about it looks wrong.
  const [row] = attachAccounts([t], new Map());
  assert.equal(row.account, null);
  assert.equal(row.accountSource, "unknown");
  assert.equal(row.via, null);
});

test("accounts are matched by transaction hash, not by position", () => {
  // Several logs share one transaction routinely - an aggregator splitting an
  // order, a tax swap-back riding a user's trade - so the map is keyed rather
  // than zipped. Zipping is how every row would get somebody else's trader on a
  // page where one lookup failed.
  const page = decodeV3Trades([ARGUS_BUY, ARGUS_SELL], ARGUS);
  const parties = new Map<string, TxParties>([
    [ARGUS_SELL.transactionHash!.toLowerCase(), {from: "0x21247d6c3444495e73799defdf6b158e9265e1dd", to: null}],
  ]);
  const rows = attachAccounts(page.trades, parties);
  const buy = rows.find((r) => r.txHash === ARGUS_BUY.transactionHash)!;
  const sell = rows.find((r) => r.txHash === ARGUS_SELL.transactionHash)!;
  assert.equal(buy.account, null);
  assert.equal(sell.account, "0x21247d6c3444495e73799defdf6b158e9265e1dd");
});

/* --------------------------------- batching -------------------------------- */

test("the page cache key separates everything a decoded page depends on", () => {
  // 🔴 WHAT IS CACHED IS A DECODED PAGE, NOT RAW LOGS, so the key has to
  // name the orientation and the decimals as well as the pool. Keyed on the
  // pool alone, a second caller reading the same pool at the other orientation
  // would be SERVED the first one's rows - every buy labelled a sell at a price
  // 1e12 out, with no request made and so nothing to notice.
  const base = venueCacheKey(ARGUS);
  assert.notEqual(base, venueCacheKey({...ARGUS, tokenIsToken0: true}));
  assert.notEqual(base, venueCacheKey({...ARGUS, decimals: 6}));
  assert.notEqual(base, venueCacheKey(ARCASH));
  assert.notEqual(venueCacheKey(LOCK), venueCacheKey(GARC));
  // The two venues cannot collide even if a pool address and a pool id ever
  // shared a hex prefix, because the kind leads the key.
  assert.ok(venueCacheKey(LOCK).startsWith("v4:"));
  assert.ok(base.startsWith("v3:"));
  // Case cannot fork an entry: the same venue written checksummed and lowercase
  // is one pool and must be one key.
  assert.equal(venueCacheKey({...ARGUS, pool: ARGUS.pool.toUpperCase() as `0x${string}`}), base);
});

test("Infura's refusal is an ARRAY of per-entry errors, and it must trigger the fallback", () => {
  // 🔴 THIS EXACT BODY, CAPTURED FROM arc-mainnet.infura.io, the endpoint the
  // DEPLOYED app reads through. It is the shape this module originally assumed
  // could not happen, and the assumption cost every account on every row: the
  // decoder took the is-an-array branch, skipped all entries for carrying an
  // error, returned an EMPTY MAP - and an empty Map is truthy, so the caller's
  // `if (answered)` guard fired, the sequential fallback was skipped, and the
  // refusal latch never flipped. A blank Account column, on every page, forever.
  //
  // Note `id: 0` on both entries, an id nothing was ever sent under. That is a
  // second reason results are matched by id rather than by position.
  const infura =
    '[{"jsonrpc":"2.0","id":0,"error":{"code":-32600,"message":"batch disabled for this project"}},' +
    '{"jsonrpc":"2.0","id":0,"error":{"code":-32600,"message":"batch disabled for this project"}}]';
  assert.equal(readBatchAnswers(infura), null);
});

test("entries came back and none was usable: a refusal, however it was dressed", () => {
  // The rule is USABILITY rather than a shape, because the shape was guessed
  // wrong once already and the guess was verified against itself. Any batch
  // that answers with entries and yields nothing wants the sequential retry.
  assert.equal(readBatchAnswers('[{"jsonrpc":"2.0","id":1,"error":{"code":-32000}}]'), null);
  // Unusable ids are the same case: nothing can be matched back to a request.
  assert.equal(readBatchAnswers('[{"jsonrpc":"2.0","id":"x","result":{"from":"0xab"}}]'), null);
});

test("a batch refused as a single object is detected too", () => {
  // The other shape. Kept because arc-scan and our own /api/rpc proxy both
  // answer a malformed batch this way, and it is one line to keep working.
  assert.equal(
    readBatchAnswers('{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"batch disabled for this project"}}'),
    null,
  );
  // A single successful answer is still not a batch.
  assert.equal(readBatchAnswers('{"jsonrpc":"2.0","id":1,"result":{"from":"0xabc"}}'), null);
  assert.equal(readBatchAnswers("not json at all"), null);
  // An EMPTY array is a real, honoured batch of nothing - distinct from all of
  // the above, and it must not send the caller down the fallback path.
  assert.deepEqual(readBatchAnswers("[]"), new Map());
});

test("batch answers are matched by id, so an out-of-order response cannot shuffle traders", () => {
  // JSON-RPC does not promise request order. Read by POSITION, a reordered
  // response gives every row somebody else's trader - a table that is entirely
  // wrong and looks entirely normal.
  const out = readBatchAnswers(
    JSON.stringify([
      {jsonrpc: "2.0", id: 3, result: {from: "0xcccccccccccccccccccccccccccccccccccccccc"}},
      {jsonrpc: "2.0", id: 1, result: {from: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}},
      {jsonrpc: "2.0", id: 2, result: {from: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}},
    ]),
  );
  assert.ok(out);
  assert.deepEqual(out.get(1), {from: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"});
  assert.deepEqual(out.get(2), {from: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"});
  assert.deepEqual(out.get(3), {from: "0xcccccccccccccccccccccccccccccccccccccccc"});
});

test("one failed entry in a batch costs one account, not the batch", () => {
  const out = readBatchAnswers(
    JSON.stringify([
      {jsonrpc: "2.0", id: 1, result: {from: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}},
      {jsonrpc: "2.0", id: 2, error: {code: -32000, message: "not found"}},
      // A transaction the node simply does not have answers `null`, which is not
      // an error and is also not an account.
      {jsonrpc: "2.0", id: 3, result: null},
    ]),
  );
  assert.ok(out);
  assert.equal(out.size, 2);
  assert.equal(out.has(2), false);
  assert.equal(out.get(3), null);
});

/* ---------------------------------- filter --------------------------------- */

test("the log filter INVERTS between the two venues", () => {
  const v3 = tradeLogFilter(ARGUS, 100n, 200n);
  // v3: the address selects the pool, the topic selects the event.
  assert.equal(v3.address, ARGUS.pool);
  assert.deepEqual(v3.topics, ["0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67"]);

  const v4 = tradeLogFilter(LOCK, 100n, 200n);
  // v4: the address is the singleton EVERY pool shares, so the pool has to be a
  // topic or the node hands back every swap on Arc's v4 deployment. Filtering
  // client-side is not merely slower here - under the 10,000-block cap a
  // chain-wide sweep truncates before it reaches this pool.
  assert.equal(v4.address, "0x8366a39CC670B4001A1121B8F6A443A643e40951");
  assert.deepEqual(v4.topics, [V4_SWAP_TOPIC, LOCK.poolId]);
  assert.equal(v4.fromBlock, "0x64");
  assert.equal(v4.toBlock, "0xc8");
});

/* ------------------------- the independent scale check --------------------- */

test("each trade's price agrees with the pool price the SAME log reports", () => {
  // 🔴 TWO COMPUTATIONS THAT SHARE NO ARITHMETIC. `priceWad` comes from the
  // trade's own two legs; `usdcPerTokenX18` comes from the third word of the
  // same log, the sqrt price AFTER the swap. They cannot both be off by 1e6 or
  // 1e12 for the same reason, so agreement to within a small factor is the
  // check that a scale error cannot survive - and it holds on both venues and
  // both orientations, which no single-token fixture could show.
  //
  // The BAND IS LOOSE ON PURPOSE. The two figures are not meant to be equal:
  // the pool's 1% fee sits on the input leg, price impact moves the marginal
  // price away from the average fill, and the hooked v4 line takes a further
  // 1-3% tax. Measured over 48 consecutive trades across these four pools the
  // ratio stayed inside 0.94-1.06; the assertion allows a factor of two, which
  // still fails by six orders of magnitude if a decimal correction is dropped.
  const cases: [string, TradeLog, TradeVenue][] = [
    ["ARGUS buy", ARGUS_BUY, ARGUS],
    ["ARGUS sell", ARGUS_SELL, ARGUS],
    ["ARCASH buy", ARCASH_BUY, ARCASH],
    ["LOCK buy", LOCK_SELL, LOCK],
    ["GARC sell", GARC_BUY, GARC],
  ];

  for (const [name, log, venue] of cases) {
    const t = only(decodeTradePage([log], venue));
    const sqrtPriceX96 =
      venue.kind === "v3" ? decodeSwap(log.data!)!.sqrtPriceX96 : decodeSwapLog(log)!.sqrtPriceX96;
    // `usdcPerTokenX18` takes `usdcIsToken0`, the INVERSE of the venue's own
    // flag. The two names are inverses of each other on purpose - see
    // lib/lastTrade.ts - and storing one and negating it at the far call site
    // is exactly how the two paths would come to disagree.
    const poolPrice = usdcPerTokenX18(sqrtPriceX96, !venue.tokenIsToken0, venue.decimals);
    assert.ok(poolPrice > 0n, `${name}: the pool priced at zero`);
    assert.ok(t.priceWad * 2n > poolPrice, `${name}: trade price far below the pool's`);
    assert.ok(t.priceWad < poolPrice * 2n, `${name}: trade price far above the pool's`);
  }
});
