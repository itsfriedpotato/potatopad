/// The v4 read layer, checked against a pool that actually exists on Arc.
///
/// WHY A LIVE POOL AND NOT A FIXTURE. Every function here is a translation of a
/// convention somebody else wrote - v4's PoolId hash, its sqrt price encoding,
/// its amount signs. A test that encodes my understanding of the convention and
/// then checks it against my own encoding of the same understanding measures
/// nothing. The pool below is real: `0x08943d44…` is a live 1% USDC-paired pool
/// on Arc, and if `poolId()` did not reproduce it from the five fields, this
/// module would be naming pools that do not exist.
import {strict as assert} from "node:assert";
import {test} from "node:test";

import {
    decodeSwapLog,
    fdvUsdc6,
    orderCurrencies,
    poolExists,
    poolId,
    poolIdFor,
    priceFromSqrtX96,
    readSwapLegs,
    swapLogFilter,
    USDC_6,
    V4_SWAP_TOPIC,
} from "./v4";

/// A live 1% pool on Arc: `(0x3600…, 0x936df335…b665, fee 10000, spacing 200,
/// no hook)`. Its id, price and tick were read off the chain with `cast call`,
/// not copied from a report, and the contract suite pins the same three in
/// `test/fork/V4PortalMutationCanary.t.sol`.
const LIVE = {
    token: "0x936df3353746682013a0219CB1B01DABE238b665" as const,
    id: "0x08943d44f361b511f8419a8e8cf4d24ab8c40abf3eb452a6dfdbfef0c85f2768" as const,
    sqrt: 35_431_911_422_859_142_059_240_686_464_290_402_612n,
    tick: 398_390,
    fee: 10_000,
    tickSpacing: 200,
};

test("poolId reproduces a REAL Arc pool from its five fields", () => {
    const {id} = poolIdFor(LIVE.token, {fee: LIVE.fee, tickSpacing: LIVE.tickSpacing});
    assert.equal(id, LIVE.id);
});

test("every field is load-bearing: change one and the pool is a different pool", () => {
    const base = poolIdFor(LIVE.token, {fee: LIVE.fee, tickSpacing: LIVE.tickSpacing}).id;
    // The control the test above needs: without it, a `poolId` that ignored its
    // arguments and returned a constant would pass.
    const wrongFee = poolIdFor(LIVE.token, {fee: 3_000, tickSpacing: LIVE.tickSpacing}).id;
    const wrongSpacing = poolIdFor(LIVE.token, {fee: LIVE.fee, tickSpacing: 60}).id;
    const wrongHook = poolIdFor(LIVE.token, {
        fee: LIVE.fee,
        tickSpacing: LIVE.tickSpacing,
        hooks: "0x0000000000000000000000000000000000004444",
    }).id;
    assert.notEqual(base, wrongFee);
    assert.notEqual(base, wrongSpacing);
    // 🔴 THE HOOK IS PART OF THE POOL'S IDENTITY. This is the one that will bite:
    // the hooked and hookless lines launch the SAME token against the SAME quote
    // at the SAME fee, and they are different pools. A lookup that forgets the
    // hook silently reads the other line's pool.
    assert.notEqual(base, wrongHook);
});

test("orientation is read, never assumed", () => {
    // `0x936df33…` sorts ABOVE `0x3600…`, so this token is currency1.
    const above = orderCurrencies(LIVE.token);
    assert.equal(above.tokenIsToken0, false);
    assert.equal(above.currency0, USDC_6);

    // A token below the quote sorts the other way, and 40.2% of live Arc pools
    // are this case, so it is the common branch rather than an edge.
    const below = orderCurrencies("0x0000000000000000000000000000000000001111");
    assert.equal(below.tokenIsToken0, true);
    assert.equal(below.currency1, USDC_6);
});

test("a pool that has never been initialized reads as absent", () => {
    assert.equal(poolExists(0n), false);
    assert.equal(poolExists(LIVE.sqrt), true);
});

test("price inverts with orientation rather than being computed one way", () => {
    const asToken1 = priceFromSqrtX96(LIVE.sqrt, false);
    const asToken0 = priceFromSqrtX96(LIVE.sqrt, true);
    assert.ok(asToken1 > 0n, "a live pool priced at zero");
    assert.ok(asToken0 > 0n, "a live pool priced at zero");
    // They are reciprocals, so on a pool this far from parity they cannot be
    // close. A price function that ignored orientation would return the same
    // number twice, which is exactly the bug this catches.
    assert.notEqual(asToken0, asToken1);
});

test("the 1e12 decimal gap is applied, and applied once", () => {
    // A pool exactly at parity in BASE units: sqrt(1) * 2**96.
    const q96 = 2n ** 96n;
    // token is currency0, 18 decimals, quote 6 decimals. One base unit of token
    // buys one base unit of quote, so one WHOLE token (1e18 base units) buys
    // 1e18 base units of quote, which is 1e12 whole quote.
    const price = priceFromSqrtX96(q96, true, 18, 6);
    assert.equal(price, 10n ** 12n * 10n ** 18n);
});

test("fdv does not apply the decimal correction a second time", () => {
    // One whole token costs 2 whole quote; supply is 1,000 whole tokens.
    const priceWad = 2n * 10n ** 18n;
    const supply = 1_000n * 10n ** 18n;
    // 2,000 quote, in the quote's own 6 decimals.
    assert.equal(fdvUsdc6(priceWad, supply), 2_000n * 1_000_000n);
});

test("zero and absent inputs answer zero rather than throwing", () => {
    assert.equal(priceFromSqrtX96(0n, true), 0n);
    assert.equal(priceFromSqrtX96(-1n, true), 0n);
    assert.equal(fdvUsdc6(0n, 1n), 0n);
    assert.equal(fdvUsdc6(1n, 0n), 0n);
});

test("swap legs follow v4's sign convention, from the POOL's side", () => {
    // Token is currency0. Tokens leaving the pool is a buy.
    const buy = readSwapLegs(-500n, 1_000n, true);
    assert.deepEqual(buy, {isBuy: true, tokenAmount: 500n, quoteAmount: 1_000n});

    const sell = readSwapLegs(500n, -1_000n, true);
    assert.deepEqual(sell, {isBuy: false, tokenAmount: 500n, quoteAmount: 1_000n});

    // Same trade, token as currency1: the legs swap and the verdict does not.
    const buyFlipped = readSwapLegs(1_000n, -500n, false);
    assert.deepEqual(buyFlipped, {isBuy: true, tokenAmount: 500n, quoteAmount: 1_000n});
});

test("poolId hashes the struct, not a packed concatenation", () => {
    // Two keys that differ only in a field that packing would collapse. If
    // `poolId` packed rather than padding each field to a word, a 24-bit fee of
    // 10000 and a 24-bit spacing of 200 could be confused with other splits of
    // the same bytes. Padded encoding keeps them apart.
    const a = poolId({
        currency0: USDC_6,
        currency1: LIVE.token,
        fee: 10_000,
        tickSpacing: 200,
        hooks: "0x0000000000000000000000000000000000000000",
    });
    const b = poolId({
        currency0: USDC_6,
        currency1: LIVE.token,
        fee: 200,
        tickSpacing: 10_000,
        hooks: "0x0000000000000000000000000000000000000000",
    });
    assert.notEqual(a, b);
    // And the first is still the live pool, so the padding is the RIGHT padding.
    assert.equal(a, LIVE.id);
});

/// A REAL `Swap` log, taken off Arc mainnet at block 0x12b0402 from the live
/// PoolManager. Every field below was produced by the chain, not by me, which
/// is the only reason the decode test means anything: a fixture I encoded
/// myself would only prove the decoder inverts my own encoder.
const REAL_SWAP = {
    topics: [
        V4_SWAP_TOPIC,
        "0x29d552bac6b992aff0da540b1d5241d9fc5d597801d3ffd4967631fe7a4c6132",
        "0x00000000000000000000000038a006cc0c8c9eb4669280145e40cade99e1b3db",
    ],
    // Six ABI words, split programmatically from the raw log rather than
    // retyped. The first attempt at this fixture was hand-transcribed and
    // dropped a character, which moved the tick from 343,362 to 5,493,792 -
    // outside v4's range, and the only reason it was caught is that the test
    // asserts the range. A fixture typed by hand is a fixture I authored.
    data:
        "0x" +
        "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffff5da572" +
        "00000000000000000000000000000000000000000000019206b4fe2457854277" +
        "0000000000000000000000000000000001b3ad907059c98fccc4b1eca2ae81d5" +
        "000000000000000000000000000000000000000000000000009e7253cbcaad20" +
        "0000000000000000000000000000000000000000000000000000000000053d42" +
        "00000000000000000000000000000000000000000000000000000000000249f0",
};

test("decodes a REAL Arc v4 swap, and the negative leg is actually negative", () => {
    const s = decodeSwapLog(REAL_SWAP);
    assert.ok(s, "a real Swap log failed to decode");

    // 🔴 THE SIGN IS THE WHOLE TEST. `amount0` arrives sign-extended across the
    // full 32-byte word, so reading it as unsigned gives a number near 2**256 -
    // which does not throw, it plots. My own hand-decode of this exact log got
    // it wrong, which is why the arithmetic lives in tested code.
    assert.ok(s.amount0 < 0n, "amount0 should be negative on this swap");
    assert.ok(s.amount1 > 0n, "amount1 should be positive on this swap");
    assert.ok(
        s.amount0 > -(2n ** 127n) && s.amount1 < 2n ** 127n,
        "amounts must land inside int128",
    );

    // Every remaining field has a range the protocol guarantees. A decoder that
    // read the words in the wrong ORDER would still produce numbers, and these
    // are what catch that.
    assert.ok(s.sqrtPriceX96 > 0n, "a live pool cannot have a zero price");
    assert.ok(s.liquidity > 0n, "a swap needs liquidity to happen");
    assert.ok(s.tick > -887272 && s.tick < 887272, `tick out of v4 range: ${s.tick}`);
    assert.ok(s.fee <= 1_000_000, `fee out of range: ${s.fee}`);
    assert.equal(s.sender, "0x38a006cc0c8c9eb4669280145e40cade99e1b3db");
});

test("the decoder refuses what is not a v4 swap, rather than guessing", () => {
    assert.equal(decodeSwapLog({topics: [], data: "0x"}), null);
    // A v3 Swap topic. Same event NAME, different shape entirely.
    assert.equal(
        decodeSwapLog({
            topics: ["0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67"],
            data: REAL_SWAP.data,
        }),
        null,
    );
    // Right topic, truncated body: a page that lost bytes must lose the log,
    // not silently decode a short one.
    assert.equal(decodeSwapLog({topics: REAL_SWAP.topics, data: "0x00"}), null);
});

test("the log filter selects one pool by topic, not by sifting the chain", () => {
    const {id} = poolIdFor(LIVE.token, {fee: LIVE.fee, tickSpacing: LIVE.tickSpacing});
    const f = swapLogFilter(id, 100n, 200n);
    // The address is the singleton every pool shares, so the POOL has to be a
    // topic or the node returns every swap on the chain.
    assert.equal(f.address, "0x8366a39CC670B4001A1121B8F6A443A643e40951");
    assert.deepEqual(f.topics, [V4_SWAP_TOPIC, id]);
    assert.equal(f.fromBlock, "0x64");
    assert.equal(f.toBlock, "0xc8");
});

test("a real swap's legs read as a trade in both orientations", () => {
    const s = decodeSwapLog(REAL_SWAP)!;
    // amount0 is negative, so currency0 left the pool. Whoever holds currency0
    // as "the token" was bought; whoever holds currency1 as the token was sold.
    assert.equal(readSwapLegs(s.amount0, s.amount1, true).isBuy, true);
    assert.equal(readSwapLegs(s.amount0, s.amount1, false).isBuy, false);
    // The magnitudes are the same trade either way round.
    const a = readSwapLegs(s.amount0, s.amount1, true);
    const b = readSwapLegs(s.amount0, s.amount1, false);
    assert.equal(a.tokenAmount, b.quoteAmount);
    assert.equal(a.quoteAmount, b.tokenAmount);
});
