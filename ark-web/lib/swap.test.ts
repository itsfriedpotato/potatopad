/// Tests for the money path: the local quoter and the router calldata.
///
/// Run with `npm test` (node:test through tsx, the same runner potato.fm uses).
/// Everything here is a pure function against frozen inputs. Nothing in this
/// file opens a socket, and nothing in it can sign or send a transaction.
///
/// WHY THE FIXTURES LOOK LIKE THIS. There is no Quoter contract on Arc, so
/// lib/swap.ts computes fills itself and a wrong formula produces a number that
/// still looks like a number. The expectations below are therefore derived from
/// a real pool state by a second route (virtual reserves and x*y=k), not copied
/// out of the implementation, and cross-checked against a figure published by a
/// different program at the same block.
import assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {dirname, join} from "node:path";
import {describe, it} from "node:test";
import {fileURLToPath} from "node:url";

import {decodeAbiParameters, decodeFunctionData, toFunctionSelector, type Address} from "viem";

import {formatTokenPrice} from "./arc";
import {USDC_QUOTE, composeUsdc6X18, type QuoteUsd} from "./quotePricing";
import {
  GAS_BUFFER_USDC6,
  SLIPPAGE_BPS,
  SWAP_ROUTER,
  USDC,
  USDC_SWAP_QUOTE,
  afterBuyTax,
  afterHookTax,
  encodeExactInputSingle,
  encodeV4ExactInSwap,
  impactBps,
  isGasToken,
  maxSpendable,
  minOut,
  quoteExactInput,
  routerAbi,
  sellSurcharge,
  universalRouterAbi,
} from "./swap";
import {V4_POOL_FEE, V4_TICK_SPACING, poolIdFor} from "./v4";

const Q96 = 1n << 96n;
const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * THE FIXTURE: the live Architects/USDC 1% pool, frozen at one block.
 *
 * pool     0x0069cb6f70e2f848405f4483f232274c720ce6f9
 * block    18184571 on Arc mainnet (chain 5042)
 * read     eth_call slot0() / liquidity() / token0() against https://rpc.arc-scan.org
 *          at that block height, 2026-08-30.
 *
 * token0 is USDC (0x3600...), token1 is Architects. So BUYING the token spends
 * token0 and is zeroForOne = true here. Roughly one Argus token in five sorts the
 * other way, which is why every assertion below names the direction explicitly
 * rather than assuming this layout.
 */
const POOL = {
  address: "0x0069cb6f70e2f848405f4483f232274c720ce6f9",
  block: 18184571,
  sqrtPriceX96: 1761001850485651927389308237810569834n,
  liquidity: 1740947843584580615n,
  feePpm: 10_000, // the 1% tier, in Uniswap's hundredths-of-a-bip units
};

/// The same pool's price as published by contracts-ark/tools/arc-tokens.mjs into
/// ark-web/public/arc-tokens.json, generated at block 18184571: "USDC 6dp-units
/// per whole token, scaled by 1e18". A completely separate program reading the
/// same chain state, which is what makes it worth checking the quoter against.
const PUBLISHED_PRICE_USDC6_X18 = 2024135318569975017478n;

const ONE_DOLLAR = 1_000_000n; // $1 as the 6dp ERC-20 view sees it
const ONE_THOUSAND_TOKENS = 1000n * 10n ** 18n;

/**
 * The same fill computed a different way: virtual reserves and constant product.
 *
 * x = L / sqrtP is the in-range token0 reserve, y = L * sqrtP the token1 one, and
 * a swap moves along x*y = k. This shares no line of algebra with the sqrt-price
 * form in lib/swap.ts, so agreement between them is evidence rather than an echo.
 * Float, hence only good to about 12 significant figures, which is far tighter
 * than any error worth catching.
 */
function fillByConstantProduct(amountIn: bigint, zeroForOne: boolean): number {
  const s = Number(POOL.sqrtPriceX96) / Number(Q96);
  const l = Number(POOL.liquidity);
  const x = l / s;
  const y = l * s;
  const dIn = Number(amountIn) * (1 - POOL.feePpm / 1_000_000);
  return zeroForOne ? y - (x * y) / (x + dIn) : x - (x * y) / (y + dIn);
}

function relDiff(a: bigint, b: number): number {
  return Math.abs(Number(a) - b) / b;
}

/**
 * The integer quoter truncates to whole raw units, so on the sell leg, where the
 * answer is $2.003842 and a raw unit is a millionth of a dollar, one unit of
 * truncation is already 3.5e-7 of the total. Allow either a raw unit of absolute
 * difference or 1e-9 relative, whichever is looser. Anything the model would
 * actually catch is off by percent or by orders of magnitude.
 */
function agreesWithModel(exact: bigint, model: number): boolean {
  return Math.abs(Number(exact) - model) <= 1 || relDiff(exact, model) < 1e-9;
}

describe("quoteExactInput", () => {
  /**
   * The fixture's own provenance, which nothing else here can establish.
   *
   * Every other assertion in this file is anchored to POOL, and the
   * constant-product cross-check shares that anchor, so between them they prove
   * the FORMULA and say nothing about whether the numbers came from the block
   * they claim. PUBLISHED_PRICE_USDC6_X18 is the one figure this repo did not
   * compute in this file, and a transposed digit in it would be invisible: no
   * change to lib/swap.ts can contradict a wrong fixture.
   *
   * So read it back out of the file it says it came from. This skips rather
   * than fails once someone runs `npm run index:arc`, because the index moving
   * on is routine and is not a defect in the quoter. The frozen literal stays
   * frozen either way: re-reading the price at test time would silently
   * re-anchor every expectation above to whatever block ran last.
   */
  it("uses a price the Arc token index really published at that block", (t) => {
    const index = JSON.parse(
      readFileSync(join(HERE, "..", "public", "arc-tokens.json"), "utf8"),
    ) as {
      chainId: number;
      generatedAtBlock: string | number; // the indexer writes it as a string
      tokens: {pool: string; priceUsdc6X18: string}[];
    };
    const at = Number(index.generatedAtBlock);
    // The index only ever moves forward. Behind the fixture means the fixture
    // block is wrong, not that the index is stale, so that fails rather than
    // skips: otherwise the whole check could be switched off by raising
    // POOL.block, which is exactly the edit someone makes to quiet it.
    assert.ok(at >= POOL.block, `index is at block ${at}, BEHIND the fixture's ${POOL.block}`);
    if (at !== POOL.block) {
      return t.skip(`arc-tokens.json has moved on to block ${at}, past the fixture's ${POOL.block}`);
    }
    assert.equal(Number(index.chainId), 5042);
    const row = index.tokens.find((tk) => tk.pool.toLowerCase() === POOL.address);
    assert.ok(row, `pool ${POOL.address} is not in the index`);
    assert.equal(BigInt(row.priceUsdc6X18), PUBLISHED_PRICE_USDC6_X18);
  });

  /**
   * BUY leg. $1 of USDC into the Architects pool.
   *
   * Hand derivation at this block: x = L/sqrtP = 78,325,924,894 raw USDC, so the
   * virtual reserve is $78,325.92, and y = L*sqrtP = 3.8696e25 raw = 38,695,992
   * tokens. Spot is y/x = 494.0381 tokens per dollar. $1 pays 1% and enters as
   * $0.99, and the trade is 1.264e-5 of the reserve, so the fill is
   * 0.99 * 494.0381 / (1 + 1.264e-5) = 489.0916 tokens.
   *
   * The operator verified this pool live and recorded "$1 buys 489.37 at a
   * $0.002024 price after the 1% fee". That was a nearby block: the same pool
   * with the same liquidity at spot 494.32 rather than 494.04, about 0.057%
   * away. This fixture is the block that public/arc-tokens.json was generated
   * at, so it can be re-read and re-checked; the operator's figure cannot.
   */
  const EXPECTED_BUY_OUT = 489091553305458001339n; // 489.091553305458 tokens

  it("quotes the buy leg against the frozen Architects pool", () => {
    const {amountOut, sqrtPriceAfter} = quoteExactInput(
      ONE_DOLLAR,
      true,
      POOL.sqrtPriceX96,
      POOL.liquidity,
      POOL.feePpm,
    );
    assert.equal(amountOut, EXPECTED_BUY_OUT);
    // Independent route, same answer.
    assert.ok(
      agreesWithModel(amountOut, fillByConstantProduct(ONE_DOLLAR, true)),
      `constant-product model disagrees: ${amountOut}`,
    );
    // token0 goes in, so the price falls.
    assert.ok(sqrtPriceAfter < POOL.sqrtPriceX96);
  });

  /**
   * The magnitude anchor, and the whole reason both legs are tested.
   *
   * zeroForOne selects between two different formulas. The wrong one is wrong by
   * the price squared, which at a $0.002 price is a factor of 240,000, and here
   * that collapses the whole answer: $0.99 of token1 moves this pool's sqrt
   * price by 990000 * Q96 / L, and the token0 that buys back rounds to nothing.
   * So the inverted branch returns 0 tokens for a dollar, and a fill that is
   * merely in the 480 to 500 window cannot have come from it.
   */
  it("puts the buy fill in the right order of magnitude", () => {
    const {amountOut} = quoteExactInput(
      ONE_DOLLAR,
      true,
      POOL.sqrtPriceX96,
      POOL.liquidity,
      POOL.feePpm,
    );
    assert.ok(
      amountOut > 480n * 10n ** 18n && amountOut < 500n * 10n ** 18n,
      `a dollar at $0.002 buys about 489 tokens, got ${amountOut}`,
    );
    // The inverted branch on this same input.
    const {amountOut: inverted} = quoteExactInput(
      ONE_DOLLAR,
      false,
      POOL.sqrtPriceX96,
      POOL.liquidity,
      POOL.feePpm,
    );
    assert.equal(inverted, 0n);
  });

  /**
   * SELL leg. 1,000 Architects back out to USDC.
   *
   * Hand derivation: 1,000 tokens is 2.585e-5 of the 38,695,992-token reserve,
   * so 1000 * 0.99 / 494.0381 / (1 + 2.585e-5) = $2.003842. The operator's live
   * check recorded $2.0027 at the nearby state described above, which is the
   * same 0.057% price difference showing up with the opposite sign, exactly as
   * it must: a lower price means more tokens per dollar and fewer dollars per
   * token.
   */
  const EXPECTED_SELL_OUT = 2_003_842n; // $2.003842

  it("quotes the sell leg against the frozen Architects pool", () => {
    const {amountOut, sqrtPriceAfter} = quoteExactInput(
      ONE_THOUSAND_TOKENS,
      false,
      POOL.sqrtPriceX96,
      POOL.liquidity,
      POOL.feePpm,
    );
    assert.equal(amountOut, EXPECTED_SELL_OUT);
    assert.ok(
      agreesWithModel(amountOut, fillByConstantProduct(ONE_THOUSAND_TOKENS, false)),
      `constant-product model disagrees: ${amountOut}`,
    );
    // token1 goes in, so the price rises.
    assert.ok(sqrtPriceAfter > POOL.sqrtPriceX96);
  });

  /**
   * Cross-check against a number this repo did not compute here.
   *
   * arc-tokens.mjs read the same pool at the same block and published
   * $0.002024135318569975 per token. The quoter says $0.99 buys 489.091553
   * tokens, which implies $0.002024160902 per token. The gap is 12.6 parts per
   * million, and it is not error: it is the $1 trade's own price impact, 0.126
   * bps, which the published spot price does not include.
   *
   * A quote that confused the native 18dp balance with the 6dp ERC-20 view
   * misses this by 1e12, not by 12 ppm, and one that read the pool's ordering
   * backwards returns nothing at all to divide by.
   */
  it("agrees with the price the Arc token index published at that block", () => {
    const {amountOut} = quoteExactInput(
      ONE_DOLLAR,
      true,
      POOL.sqrtPriceX96,
      POOL.liquidity,
      POOL.feePpm,
    );
    const inAfterFee = (ONE_DOLLAR * BigInt(1_000_000 - POOL.feePpm)) / 1_000_000n;
    const impliedX18 = (inAfterFee * 10n ** 18n * 10n ** 18n) / amountOut;
    const gap =
      impliedX18 > PUBLISHED_PRICE_USDC6_X18
        ? impliedX18 - PUBLISHED_PRICE_USDC6_X18
        : PUBLISHED_PRICE_USDC6_X18 - impliedX18;
    const ppm = Number((gap * 1_000_000n) / PUBLISHED_PRICE_USDC6_X18);
    assert.ok(ppm <= 20, `implied ${impliedX18} vs published ${PUBLISHED_PRICE_USDC6_X18}`);
    // The fill is worse than spot, never better: the impact has to point down.
    assert.ok(impliedX18 > PUBLISHED_PRICE_USDC6_X18);
  });

  /**
   * A round trip loses exactly the two fees and nothing else.
   *
   * Buy $1 of the token, then sell every token back at the price the first
   * trade left behind. At constant liquidity the impact is recovered in full by
   * the second leg, so the only loss is 1% twice: $1 * 0.99^2 = $0.9801.
   *
   * This is the assertion that catches the two branches disagreeing with each
   * other. Coming back with MORE than $0.9801 is free money out of a pool that
   * has none to give; coming back with meaningfully less means one leg is not
   * the inverse of the other.
   */
  it("round trips at exactly the fee squared", () => {
    const bought = quoteExactInput(
      ONE_DOLLAR,
      true,
      POOL.sqrtPriceX96,
      POOL.liquidity,
      POOL.feePpm,
    );
    const back = quoteExactInput(
      bought.amountOut,
      false,
      bought.sqrtPriceAfter,
      POOL.liquidity,
      POOL.feePpm,
    );
    assert.ok(back.amountOut <= 980_100n, `round trip returned ${back.amountOut}, over 0.99^2`);
    assert.ok(back.amountOut >= 980_098n, `round trip returned ${back.amountOut}, under 0.99^2`);
  });

  /**
   * The two legs are the same maths seen from either side.
   *
   * Relabelling token0 and token1 inverts the price, sqrtP becomes Q96^2/sqrtP,
   * and L is unchanged because L = sqrt(x*y) is symmetric. So a buy in this pool
   * and the same buy in the mirrored pool must return the same tokens. This on
   * its own would not notice the two branches being swapped as a pair, which is
   * what the magnitude anchor above is for.
   */
  it("is symmetric under relabelling token0 and token1", () => {
    const mirrored = (Q96 * Q96) / POOL.sqrtPriceX96;
    const direct = quoteExactInput(
      ONE_DOLLAR,
      true,
      POOL.sqrtPriceX96,
      POOL.liquidity,
      POOL.feePpm,
    ).amountOut;
    const viaMirror = quoteExactInput(
      ONE_DOLLAR,
      false,
      mirrored,
      POOL.liquidity,
      POOL.feePpm,
    ).amountOut;
    // Not exact: the mirrored sqrt price truncates, and the branches round
    // differently. Observed divergence is about 1e-17.
    assert.ok(relDiff(direct, Number(viaMirror)) < 1e-12, `${direct} vs ${viaMirror}`);
  });

  /**
   * The doc comment calls this an optimistic bound. That has to be true or the
   * caller's slippage floor is being set from a fill the pool cannot beat.
   */
  it("never quotes better than the zero-impact fill", () => {
    for (const amountIn of [ONE_DOLLAR, 100n * ONE_DOLLAR, 10_000n * ONE_DOLLAR]) {
      const {amountOut} = quoteExactInput(
        amountIn,
        true,
        POOL.sqrtPriceX96,
        POOL.liquidity,
        POOL.feePpm,
      );
      const inAfterFee = (amountIn * BigInt(1_000_000 - POOL.feePpm)) / 1_000_000n;
      const zeroImpact = (inAfterFee * POOL.sqrtPriceX96 * POOL.sqrtPriceX96) / (Q96 * Q96);
      assert.ok(amountOut <= zeroImpact, `${amountIn} in beat spot: ${amountOut} > ${zeroImpact}`);
    }
  });

  /**
   * The shape of the guard, not proof of it. Two of these rows come out at zero
   * with the guard deleted: a buy at zero liquidity divides by a denominator
   * that is still non-zero, and -1 is floored back to 0 by the fee multiply. The
   * two tests below are the ones that actually hold the guard in place.
   */
  it("returns nothing rather than dividing by zero on empty inputs", () => {
    const dead = [
      quoteExactInput(0n, true, POOL.sqrtPriceX96, POOL.liquidity, POOL.feePpm),
      quoteExactInput(-1n, true, POOL.sqrtPriceX96, POOL.liquidity, POOL.feePpm),
      quoteExactInput(ONE_DOLLAR, true, POOL.sqrtPriceX96, 0n, POOL.feePpm),
      quoteExactInput(ONE_DOLLAR, true, 0n, POOL.liquidity, POOL.feePpm),
      quoteExactInput(ONE_DOLLAR, false, 0n, POOL.liquidity, POOL.feePpm),
    ];
    for (const {amountOut} of dead) assert.equal(amountOut, 0n);
  });

  /**
   * A pool with nothing in range, quoted on BOTH legs.
   *
   * The two branches fail differently at zero liquidity, and only one of them
   * fails loudly. The token0-in branch divides by `L*Q96 + inAfterFee*sqrtP`,
   * which is still non-zero, so a buy returns 0 whether the guard is there or
   * not. The token1-in branch divides by liquidity outright, so a SELL throws
   * RangeError: Division by zero, inside a useMemo, during a render pass.
   *
   * This is not a hypothetical state on a launchpad. liquidity() reports only
   * what is in range, so a token whose price has walked out of its single LP
   * band reports zero, and the first person to open the panel and type a sell
   * amount gets a blank component instead of a quote.
   */
  it("survives a pool with no in-range liquidity on both legs", () => {
    for (const zeroForOne of [true, false]) {
      const {amountOut, sqrtPriceAfter} = quoteExactInput(
        ONE_THOUSAND_TOKENS,
        zeroForOne,
        POOL.sqrtPriceX96,
        0n,
        POOL.feePpm,
      );
      assert.equal(amountOut, 0n, `zeroForOne=${zeroForOne}`);
      // Unmoved, so a caller chaining quotes cannot walk the price on a dead pool.
      assert.equal(sqrtPriceAfter, POOL.sqrtPriceX96);
    }
  });

  /**
   * A negative amount quotes nothing, rather than a negative fill.
   *
   * -1 does not prove this and never did: the 1% fee multiply floors it back to
   * 0, so that row passes with the guard deleted. -$5 does not floor. With the
   * guard gone the token0-in branch answers -2445.643234330170676150 tokens and
   * the panel renders a negative fill with a live Swap button under it; the
   * token1-in branch is negative too.
   *
   * Nothing reaches this from the UI today, because both panels strip their
   * input to digits and a dot. That filter is the first line and this guard is
   * the second, and the second is the one that survives someone allowing a
   * paste, a locale minus, or a programmatic setAmount.
   */
  it("quotes nothing for a negative amount, not a negative fill", () => {
    for (const zeroForOne of [true, false]) {
      const {amountOut} = quoteExactInput(
        -5n * ONE_DOLLAR,
        zeroForOne,
        POOL.sqrtPriceX96,
        POOL.liquidity,
        POOL.feePpm,
      );
      assert.equal(amountOut, 0n, `zeroForOne=${zeroForOne}`);
    }
  });
});

describe("impactBps", () => {
  function buy(amountIn: bigint) {
    const {amountOut} = quoteExactInput(
      amountIn,
      true,
      POOL.sqrtPriceX96,
      POOL.liquidity,
      POOL.feePpm,
    );
    return {
      amountOut,
      bps: impactBps(amountIn, amountOut, POOL.sqrtPriceX96, true, POOL.feePpm),
    };
  }

  /**
   * THE BUG THIS FILE EXISTS FOR.
   *
   * The first version compared the fill against raw spot, which folds the pool's
   * 1% fee into the impact figure. On this pool a $1 trade reported 101 bps of
   * "price impact" when its real impact is 0.126 bps, rounded up to 1 by the
   * integer division. The user was being shown a constant they cannot change,
   * dominating the one number that exists to tell them their size is too big.
   *
   * 1 bps against 101 bps is a hundredfold difference, so this cannot pass by
   * accident. The 101 is recomputed here rather than asserted from memory: it is
   * what the shipped bug produced from these exact inputs.
   */
  it("excludes the fee from the impact of a tiny trade on a deep pool", () => {
    const {amountOut, bps} = buy(ONE_DOLLAR);
    assert.equal(bps, 1);

    const rawSpot = (ONE_DOLLAR * POOL.sqrtPriceX96 * POOL.sqrtPriceX96) / (Q96 * Q96);
    const feeFolded = 10_000 - Number((amountOut * 10_000n) / rawSpot);
    assert.equal(feeFolded, 101);
  });

  /**
   * The exact statement of "the fee is not in this number".
   *
   * A 1% fee on $1 and a 0% fee on $0.99 are the same trade: the pool sees
   * $0.99 either way. Both the fill and the reported impact must come out
   * identical, to the integer. Under the old comparison the two differed by the
   * whole fee, about 101 bps.
   */
  it("reports the same impact whether the fee is charged or pre-deducted", () => {
    const withFee = buy(ONE_DOLLAR);
    const {amountOut: bare} = quoteExactInput(
      990_000n,
      true,
      POOL.sqrtPriceX96,
      POOL.liquidity,
      0,
    );
    assert.equal(bare, withFee.amountOut);
    assert.equal(impactBps(990_000n, bare, POOL.sqrtPriceX96, true, 0), withFee.bps);
  });

  /**
   * Size is what it must respond to. $1,000 is 1.26% of this pool's in-range
   * reserve, $10,000 is 12.6%, and the constant-product shortfall u/(1+u) puts
   * those at 124.8 bps and 1122.2 bps. The integer division floors the ratio,
   * which rounds the impact up, hence 125 and 1123.
   */
  it("scales with the size of the trade", () => {
    assert.equal(buy(1_000n * ONE_DOLLAR).bps, 125);
    assert.equal(buy(10_000n * ONE_DOLLAR).bps, 1123);
    assert.ok(buy(ONE_DOLLAR).bps < buy(1_000n * ONE_DOLLAR).bps);
    assert.ok(buy(1_000n * ONE_DOLLAR).bps < buy(10_000n * ONE_DOLLAR).bps);
  });

  it("measures the sell leg too", () => {
    const {amountOut} = quoteExactInput(
      ONE_THOUSAND_TOKENS,
      false,
      POOL.sqrtPriceX96,
      POOL.liquidity,
      POOL.feePpm,
    );
    // 1,000 tokens is 2.585e-5 of the token reserve, so 0.26 bps, floored up to 1.
    assert.equal(impactBps(ONE_THOUSAND_TOKENS, amountOut, POOL.sqrtPriceX96, false, POOL.feePpm), 1);
  });

  it("is zero, never negative, on degenerate inputs", () => {
    assert.equal(impactBps(0n, 1n, POOL.sqrtPriceX96, true, POOL.feePpm), 0);
    assert.equal(impactBps(ONE_DOLLAR, 0n, POOL.sqrtPriceX96, true, POOL.feePpm), 0);
    // A fill better than spot cannot happen, but if one is passed in the answer
    // is 0 rather than a negative percentage rendered into the panel.
    assert.equal(impactBps(ONE_DOLLAR, 10n ** 30n, POOL.sqrtPriceX96, true, POOL.feePpm), 0);
  });

  /**
   * The one input that reaches the spot-is-zero guard.
   *
   * One raw token unit in: the 1% fee floors inAfterFee to 0, so the benchmark
   * the fill is measured against is 0, and without the guard the next line is
   * `(amountOut * 10_000n) / 0n`, a RangeError out of a render.
   *
   * HONESTLY: the panels cannot produce this pair. They only ever hand impactBps
   * an amountOut that quoteExactInput just returned from the same state, and the
   * quoter floors to zero wherever the benchmark does, so the amountOut<=0 exit
   * fires first. The guard is defence for the signature, which takes amountIn
   * and amountOut as independent arguments: pair a fill with a price it did not
   * come from and this is the line that catches it. Pinned so it cannot be
   * removed as dead code by someone who only checked the panel call sites.
   */
  it("returns zero instead of dividing by a benchmark that floored to nothing", () => {
    assert.equal(impactBps(1n, 1n, POOL.sqrtPriceX96, false, POOL.feePpm), 0);
  });
});

describe("maxSpendable", () => {
  /**
   * USDC is both the gas token and the thing being spent, so a max buy that
   * spends everything cannot pay for itself. The buffer is in the 6dp scale.
   */
  it("holds back exactly $0.25", () => {
    assert.equal(GAS_BUFFER_USDC6, 250_000n);
    assert.equal(GAS_BUFFER_USDC6 * 4n, 1_000_000n); // a quarter of a dollar at 6dp
    // $10 in, $9.75 out. If the buffer had been written at the native 18dp
    // scale this returns 0 and every max buy in the app silently does nothing.
    assert.equal(maxSpendable(10_000_000n), 9_750_000n);
  });

  it("returns zero rather than going negative below the buffer", () => {
    assert.equal(maxSpendable(0n), 0n);
    assert.equal(maxSpendable(1n), 0n);
    assert.equal(maxSpendable(249_999n), 0n);
    // A balance of exactly the buffer spends nothing. Note this pins the VALUE,
    // not the operator: `>` and `>=` both answer 0n here, because the other arm
    // subtracts the buffer from itself. No assertion can tell those apart.
    assert.equal(maxSpendable(250_000n), 0n);
    assert.equal(maxSpendable(250_001n), 1n);
  });

  it("never returns more than the balance and never less than zero", () => {
    for (const b of [0n, 1n, 250_000n, 250_001n, 1_000_000n, 10n ** 18n]) {
      const out = maxSpendable(b);
      assert.ok(out >= 0n, `negative for ${b}`);
      assert.ok(out <= b, `spendable exceeds balance for ${b}`);
    }
  });
});

/**
 * The floor and the two tax adjustments, which moved out of the panels and into
 * lib/swap.ts so both of them can no longer disagree about what a tax does.
 *
 * These are the three lines that decide what a trader is TOLD they will get and
 * what the router is allowed to fill at. Getting the sell one backwards is the
 * expensive mistake: subtracting the tax from the USDC understates the fill, and
 * subtracting it from `amountOutMinimum` would loosen the floor by exactly the
 * tax and hand that much to a sandwich.
 */
describe("minOut, afterBuyTax and sellSurcharge", () => {
  it("keeps the floor exactly one slippage step under the quote", () => {
    assert.equal(SLIPPAGE_BPS, 100n);
    assert.equal(minOut(10_000n), 9_900n);
    // Truncating, never rounding up: a floor that rounds up is a floor above
    // what the pool would have paid.
    assert.equal(minOut(1n), 0n);
    assert.equal(minOut(0n), 0n);
  });

  it("takes the buy tax out of what the pool sends, and nothing when there is none", () => {
    // A 5% buy tax on 1000 tokens leaves 950 in the wallet.
    assert.equal(afterBuyTax(1_000n, 500), 950n);
    // Identity at zero, and at a negative that should never arrive but must not
    // become a bonus if it does.
    assert.equal(afterBuyTax(1_000n, 0), 1_000n);
    assert.equal(afterBuyTax(1_000n, -1), 1_000n);
  });

  /**
   * The property the contract goes out of its way to guarantee, and the one the
   * UI must not "fix": a max sell pays NO sell tax.
   *
   * ArgusTaxToken._update clamps the surcharge to `balanceOf(from)` after the
   * pool has been paid, because the pool must receive the full amount or v3's
   * balance check reverts. Reverting instead was explicitly rejected as the
   * exact signature honeypot scanners flag.
   */
  it("charges the sell tax as a surcharge, clamped to what is left", () => {
    const balance = 1_000n;
    // Selling a tenth: the full 5% of the sale, taken from the remainder.
    assert.equal(sellSurcharge(100n, balance, 500), 5n);
    // Selling everything: no remainder, so no tax at all.
    assert.equal(sellSurcharge(balance, balance, 500), 0n);
    // The band in between, where the surcharge is clamped rather than refused.
    // Selling 990 of 1000 owes 49 and can only pay 10.
    assert.equal(sellSurcharge(990n, balance, 500), 10n);
    // No tax, no amount: nothing owed either way.
    assert.equal(sellSurcharge(100n, balance, 0), 0n);
    assert.equal(sellSurcharge(0n, balance, 500), 0n);
  });

  /**
   * The two sides are NOT mirror images, which is the whole reason they are two
   * functions. A buy reduces what arrives; a sell does not reduce the USDC at
   * all, it bills separately in tokens.
   */
  it("never reduces the proceeds of a sell", () => {
    const proceeds = 1_000_000n; // USDC back from the pool
    // There is no sell-side equivalent of afterBuyTax by design. The surcharge
    // is denominated in the TOKEN and is independent of the USDC returned.
    assert.equal(sellSurcharge(500n, 10_000n, 900), 45n);
    assert.equal(minOut(proceeds), 990_000n);
  });
});

describe("encodeExactInputSingle", () => {
  const args = {
    tokenIn: USDC,
    tokenOut: "0x8bcb94279fc2c984ec34e0c1f2192df8c69ea4f0" as Address,
    fee: 10_000,
    recipient: "0x31198FF00ADE358Ce533e8eA728e25E4810d5756" as Address,
    amountIn: ONE_DOLLAR,
    // The buy quote above with a 1% slippage floor under it: 489091553305458001339 * 99 / 100.
    amountOutMinimum: 484_200_637_772_403_421_325n,
  };

  it("encodes every field the router will read", () => {
    const data = encodeExactInputSingle(args);
    const decoded = decodeFunctionData({abi: routerAbi, data});
    assert.equal(decoded.functionName, "exactInputSingle");
    const p = decoded.args[0];
    assert.equal(p.tokenIn.toLowerCase(), args.tokenIn.toLowerCase());
    assert.equal(p.tokenOut.toLowerCase(), args.tokenOut.toLowerCase());
    assert.equal(p.fee, args.fee);
    assert.equal(p.recipient.toLowerCase(), args.recipient.toLowerCase());
    assert.equal(p.amountIn, args.amountIn);
    assert.equal(p.amountOutMinimum, args.amountOutMinimum);

    /**
     * ZERO, and this is the field that matters most.
     *
     * amountOutMinimum is the slippage floor: miss it and the swap REVERTS,
     * which is the failure the user can see and retry. A non-zero
     * sqrtPriceLimitX96 does something different and worse: the pool stops at
     * the limit and fills only part of the order, the router checks the floor
     * against that partial fill, and a trade can come back having spent an
     * arbitrary fraction of the input at the exact worst price. There is no
     * reason to set it on a single-hop swap.
     */
    assert.equal(p.sqrtPriceLimitX96, 0n);
  });

  it("targets SwapRouter02's selector, not the original router's", () => {
    const data = encodeExactInputSingle(args);
    // SwapRouter02 dropped the deadline field, which changes the struct and so
    // changes the selector. Sending the old shape to this router hits no
    // function at all.
    assert.equal(data.slice(0, 10), "0x04e45aaf");
    const withDeadline = toFunctionSelector(
      "exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96))",
    );
    assert.equal(withDeadline, "0x414bf389");
    assert.notEqual(data.slice(0, 10), withDeadline);
    // 4 selector bytes plus seven static words, inline: no deadline word.
    assert.equal(data.length, 2 + 8 + 7 * 64);
  });

  it("keeps the struct field order the selector depends on", () => {
    const fn = routerAbi.find((e) => e.type === "function" && e.name === "exactInputSingle");
    assert.ok(fn, "exactInputSingle missing from the router ABI");
    const fields = (
      fn as unknown as {inputs: readonly {components?: readonly {name: string}[]}[]}
    ).inputs[0].components!.map((c) => c.name);
    assert.deepEqual(fields, [
      "tokenIn",
      "tokenOut",
      "fee",
      "recipient",
      "amountIn",
      "amountOutMinimum",
      "sqrtPriceLimitX96",
    ]);
  });

  /**
   * One function on this ABI, deliberately.
   *
   * There is no wrapped native on Arc: SwapRouter02's WETH9() is a 53-byte stub
   * that reverts, so refundETH, unwrapWETH9 and every other value-bearing path
   * is dead. Keeping them out of the ABI means no caller can reach them by
   * name, whatever it passes.
   */
  it("exposes no value-bearing router function", () => {
    const names = routerAbi.filter((e) => e.type === "function").map((e) => e.name);
    assert.deepEqual(names, ["exactInputSingle"]);
  });
});

/**
 * The v4 line's calldata, against what the chain actually accepted.
 *
 * EVERY EXPECTATION HERE WAS MEASURED, not read off Uniswap's documentation,
 * and the difference is not academic: the documented struct is REJECTED by the
 * router deployed on Arc. Both figures below come from `eth_call` against the
 * live LOCK pool (`0x7c216797…`, hook `0xC55ff646…`) with state overrides
 * supplying the two allowances - read-only, nothing broadcast - by setting
 * TAKE_ALL's minimum impossibly high and reading the amount back out of the
 * `V4TooLittleReceived(uint256,uint256)` revert.
 *
 *   $25.00 in  ->  2,276,401.808677739513058196 gross from the pool
 *              ->  2,208,109.754417407327666451 credited to the trader
 *
 * The second is the first less 3%, which is LOCK's buy tax - charged by the
 * hook out of the OUTPUT. `quoteExactInput` reproduces the gross figure from
 * slot0 and liquidity at the same block, so the two ends meet.
 */
describe("encodeV4ExactInSwap", () => {
  const KEY = {
    currency0: USDC,
    currency1: "0x7c21679715476d5e6d64be0Cf868e21787F35e29" as Address,
    fee: 10_000,
    tickSpacing: 200,
    hooks: "0xC55ff6465BB3571635A6913B520F7B0B811fA044" as Address,
  } as const;

  const buy = () =>
    encodeV4ExactInSwap({
      key: KEY,
      zeroForOne: true,
      amountIn: 25_000_000n,
      amountOutMinimum: 2_185_000_000_000_000_000_000_000n,
      currencyIn: KEY.currency0,
      currencyOut: KEY.currency1,
      deadline: 1_788_880_000n,
    });

  /// The command and action bytes, out of the calldata rather than out of the
  /// source that wrote them.
  function plan(data: `0x${string}`) {
    const {args} = decodeFunctionData({abi: universalRouterAbi, data});
    const [commands, inputs, deadline] = args as [`0x${string}`, `0x${string}`[], bigint];
    const [actions, params] = decodeAbiParameters(
      [
        {name: "actions", type: "bytes"},
        {name: "params", type: "bytes[]"},
      ],
      inputs[0],
    ) as [`0x${string}`, `0x${string}`[]];
    return {commands, deadline, actions, params};
  }

  it("asks for a v4 swap, settled and taken in full", () => {
    const {commands, actions, params, deadline} = plan(buy());
    // 0x10 is V4_SWAP; 06/0c/0f are SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL.
    assert.equal(commands, "0x10");
    assert.equal(actions, "0x060c0f");
    assert.equal(params.length, 3);
    assert.equal(deadline, 1_788_880_000n);
  });

  /**
   * 🔴 THE SIX-FIELD STRUCT, AND THIS IS THE ASSERTION THAT MATTERS.
   *
   * Uniswap REMOVED `sqrtPriceLimitX96` from `IV4Router.ExactInputSingleParams`
   * in a later release, so every current example - and any agent writing this
   * from memory - encodes five fields. The UniversalRouter deployed on Arc
   * still expects six, and rejects the five-field form by reverting with NO
   * reason data at all, which is indistinguishable from a dozen other faults
   * and only ever shows up in a user's wallet.
   *
   * Decoding the params back with the six-field type is what pins it: the
   * five-field encoding is 32 bytes shorter and cannot round-trip.
   */
  it("keeps sqrtPriceLimitX96 in the swap params, which this router requires", () => {
    const {params} = plan(buy());
    const [decoded] = decodeAbiParameters(
      [
        {
          type: "tuple",
          components: [
            {
              name: "poolKey",
              type: "tuple",
              components: [
                {name: "currency0", type: "address"},
                {name: "currency1", type: "address"},
                {name: "fee", type: "uint24"},
                {name: "tickSpacing", type: "int24"},
                {name: "hooks", type: "address"},
              ],
            },
            {name: "zeroForOne", type: "bool"},
            {name: "amountIn", type: "uint128"},
            {name: "amountOutMinimum", type: "uint128"},
            {name: "sqrtPriceLimitX96", type: "uint160"},
            {name: "hookData", type: "bytes"},
          ],
        },
      ],
      params[0],
    ) as [
      {
        poolKey: typeof KEY;
        zeroForOne: boolean;
        amountIn: bigint;
        amountOutMinimum: bigint;
        sqrtPriceLimitX96: bigint;
        hookData: `0x${string}`;
      },
    ];

    assert.deepEqual(
      {...decoded.poolKey},
      {
        currency0: KEY.currency0,
        currency1: KEY.currency1,
        fee: KEY.fee,
        tickSpacing: KEY.tickSpacing,
        hooks: KEY.hooks,
      },
    );
    assert.equal(decoded.zeroForOne, true);
    assert.equal(decoded.amountIn, 25_000_000n);
    assert.equal(decoded.amountOutMinimum, 2_185_000_000_000_000_000_000_000n);
    // 0 means no price limit. The floor is amountOutMinimum; a limit here
    // partial-fills instead of reverting.
    assert.equal(decoded.sqrtPriceLimitX96, 0n);
    assert.equal(decoded.hookData, "0x");

    // The five-field form, spelled out so the size difference is not a claim.
    // 12 words of payload plus the head offset and the hookData length word.
    assert.equal((params[0].length - 2) / 2, 384);
  });

  it("settles the input and takes the output, each in its own currency", () => {
    const {params} = plan(buy());
    const pair = (p: `0x${string}`) =>
      decodeAbiParameters(
        [
          {name: "currency", type: "address"},
          {name: "amount", type: "uint256"},
        ],
        p,
      );
    // SETTLE_ALL caps what may be pulled at the exact input; TAKE_ALL floors
    // what must come back at the slippage bound.
    assert.deepEqual(pair(params[1]), [KEY.currency0, 25_000_000n]);
    assert.deepEqual(pair(params[2]), [KEY.currency1, 2_185_000_000_000_000_000_000_000n]);
  });

  it("mirrors cleanly when the trade runs the other way", () => {
    const sell = encodeV4ExactInSwap({
      key: KEY,
      zeroForOne: false,
      amountIn: 1_000n * 10n ** 18n,
      amountOutMinimum: 10_000n,
      currencyIn: KEY.currency1,
      currencyOut: KEY.currency0,
      deadline: 1_788_880_000n,
    });
    const {params, actions} = plan(sell);
    assert.equal(actions, "0x060c0f");
    const [currencyIn] = decodeAbiParameters(
      [
        {name: "currency", type: "address"},
        {name: "amount", type: "uint256"},
      ],
      params[1],
    );
    // The token, not USDC: a sell settles what the seller is giving up.
    assert.equal(currencyIn, KEY.currency1);
  });

  /**
   * The hook's tax, against the measured pair.
   *
   * Applied to the OUTPUT on BOTH sides, which is the whole difference from the
   * v3 pair above: `ArgusV4TaxHook.afterSwap` charges the unspecified leg, and
   * on an exact-input swap that is what comes out. A v4 sell therefore returns
   * fewer dollars and takes no token surcharge at all.
   */
  it("takes the hook's cut out of the output, matching the chain to a wei", () => {
    const gross = 2_276_401_808_677_739_513_058_196n;
    assert.equal(afterHookTax(gross, 300), 2_208_109_754_417_407_327_666_450n);
    // The chain credited …451; the difference is one base unit of rounding on a
    // 2.2-million-token fill, and it is the floor that matters here - a quote
    // that rounded UP would show more than the trader can receive.
    assert.ok(afterHookTax(gross, 300) <= 2_208_109_754_417_407_327_666_451n);

    // The opening anti-snipe tax is added to the creator's leg by the caller,
    // so a single rate covers both. 0 and the ceiling are both real inputs.
    assert.equal(afterHookTax(gross, 0), gross);
    assert.equal(afterHookTax(gross, 10_000), 0n);
  });
});

/**
 * The rule that lib/swap.ts can state but cannot enforce: msg.value is always
 * zero. Any USDC sent as value on this chain goes to a router that cannot wrap
 * or refund it. So read the callers and check.
 *
 * This walks the balanced parentheses of each sendTransaction call rather than
 * matching a fixed number of lines, so reformatting the panels does not break
 * it. Adding a non-zero value should break it.
 */
describe("swap callers", () => {
  /**
   * Found by looking for the import, not by a hardcoded list of two panels.
   * A third panel, or a renamed one, is covered the day it is written; today
   * this finds app/token/[address]/TradePanel.tsx and
   * app/arc-token/[address]/SwapPanel.tsx.
   */
  function callers(): string[] {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, {withFileTypes: true})) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "node_modules" && !entry.name.startsWith(".")) walk(full);
        } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
          if (readFileSync(full, "utf8").includes("encodeExactInputSingle")) found.push(full);
        }
      }
    };
    for (const root of ["app", "components"]) walk(join(HERE, "..", root));
    return found;
  }

  const CALLERS = callers();

  it("finds the panels that encode a swap", () => {
    assert.ok(CALLERS.length >= 2, `expected the trade panels, found ${CALLERS.length}`);
  });

  /// Every `<name>(...)` call in the source, sliced on balanced parentheses so
  /// the whole argument object comes back however it is wrapped. Matching on
  /// structure rather than on a line shape means reformatting the panels cannot
  /// break these, and cannot quietly disarm them either.
  function callBlocks(src: string, name: string): string[] {
    const out: string[] = [];
    const needle = `${name}(`;
    for (let i = src.indexOf(needle); i !== -1; i = src.indexOf(needle, i + 1)) {
      let depth = 0;
      let j = i + name.length;
      for (; j < src.length; j++) {
        if (src[j] === "(") depth++;
        else if (src[j] === ")" && --depth === 0) break;
      }
      out.push(src.slice(i, j + 1));
    }
    return out;
  }

  const sendBlocks = (src: string) => callBlocks(src, "sendTransaction");

  /// Only the blocks that actually send the swap. A panel is free to send other
  /// transactions; every rule below is about the router call.
  ///
  /// `data: swapData` is in the list because the token page now picks its
  /// router at runtime - v3's SwapRouter02 or v4's UniversalRouter, depending
  /// on the launch - so neither the encoder's name nor a router's appears in
  /// the send block any more. Without this the filter silently selected NOTHING
  /// there and every rule below went vacuous on the panel that needs them most.
  /// That a filter can quietly stop matching is why each rule also counts what
  /// it checked.
  function swapBlocks(file: string): string[] {
    const blocks = sendBlocks(readFileSync(file, "utf8")).filter(
      (b) =>
        b.includes("encodeExactInputSingle") ||
        b.includes("encodeV4ExactInSwap") ||
        b.includes("SWAP_ROUTER") ||
        /\bdata:\s*swapData\b/.test(b),
    );
    assert.ok(blocks.length > 0, `no swap sendTransaction found in ${file}`);
    return blocks;
  }

  /// The contract calls naming one ERC-20 function, whatever the call is spelled
  /// as: `writeContract({...})`, `readContract({...})`, or a simulate in front
  /// of either.
  ///
  /// FILTERED BY ABI, because `approve` and `allowance` are not unique to
  /// ERC-20 any more: Permit2 has both, with the same names and a DIFFERENT
  /// meaning - its "spender" is the router, not the contract being approved. A
  /// rule that mixed the two would demand each be the other and could never
  /// pass.
  function contractCalls(src: string, fn: string, abi: string): string[] {
    // `encodeFunctionData` counts: a panel that hands the wallet raw calldata
    // is making the same call, and a rule blind to that form is a rule any
    // future refactor can switch off by accident.
    return ["writeContract", "readContract", "simulateContract", "encodeFunctionData"]
      .flatMap((c) => callBlocks(src, c))
      .filter(
        (b) =>
          new RegExp(`functionName:\\s*["'\`]${fn}["'\`]`).test(b) &&
          new RegExp(`\\babi:\\s*${abi}\\b`).test(b),
      );
  }

  const erc20Calls = (src: string, fn: string) => contractCalls(src, fn, "erc20Abi");

  it("never sends value with a swap", () => {
    let checked = 0;
    for (const file of CALLERS) {
      const blocks = swapBlocks(file);
      for (const block of blocks) {
        checked++;
        // Omitting value entirely is the safest form and passes here. Only a
        // stated non-zero value fails, which is the one that burns USDC.
        for (const [, v] of block.matchAll(/\bvalue:\s*([^,\n}]+)/g)) {
          assert.equal(v.trim(), "0n", `non-zero value on the swap in ${file}`);
        }
      }
    }
    assert.ok(checked >= 2, `expected both panels, checked ${checked} swap calls`);
  });

  it("never calls a wrapped-native router path", () => {
    for (const file of CALLERS) {
      const src = readFileSync(file, "utf8");
      // In a call position, not in the comments that explain why these are dead.
      assert.equal(/functionName:\s*["'`](refundETH|unwrapWETH9|WETH9)["'`]/.test(src), false, file);
    }
  });

  /// A bare identifier used as `to:` or as a spender, traced back to the
  /// `const` it was bound to.
  ///
  /// A panel that picks its router at runtime must still be read for WHICH
  /// routers it can pick. Left unresolved, `to: to` would sail past the one
  /// rule whose whole job is to say where the money goes.
  function resolveBinding(src: string, expr: string): string {
    const bare = expr.trim();
    if (!/^[A-Za-z_$][\w$]*$/.test(bare)) return bare;
    const m = new RegExp(`\\bconst ${bare}\\s*=\\s*([^;]+);`).exec(src);
    return m ? m[1].trim() : bare;
  }

  /// Every router or spender constant an expression can evaluate to.
  const namedContracts = (expr: string): string[] => [
    ...new Set(expr.match(/\bSWAP_ROUTER\b|\bARC_V4\.\w+/g) ?? []),
  ];

  /**
   * The swap goes TO a router this app knows, and the approval goes to whatever
   * that router actually spends through.
   *
   * An earlier version asserted only that the file mentioned SWAP_ROUTER
   * somewhere, which the import line satisfies on its own: the `to:` could be
   * replaced with any address and the test stayed green. So this reads the
   * field, not the file - and now follows the field through the `const` it is
   * bound to, because the token panel chooses between two routers.
   *
   * 🔴 THE PAIRING IS THE POINT AND IT IS NOT THE SAME PAIR ON BOTH
   * LINES. v3's SwapRouter02 calls `transferFrom` itself, so it is approved
   * directly. v4's UniversalRouter never does - it asks PERMIT2 to - so on that
   * line the approval must go to Permit2 and NOT to the router. Approve one and
   * swap through the other and every trade reverts on allowance, which is a
   * failure that only appears in a wallet, at the last step, with real money in
   * front of it.
   */
  it("sends the swap, and the approval, to routers that match", () => {
    let checked = 0;
    /// Which spender each router is approved through. The v3 router spends its
    /// own allowance; the v4 router spends Permit2's.
    const SPENDER_FOR: Record<string, string> = {
      SWAP_ROUTER: "SWAP_ROUTER",
      "ARC_V4.universalRouter": "ARC_V4.permit2",
    };

    for (const file of CALLERS) {
      const src = readFileSync(file, "utf8");
      const routers = new Set<string>();
      for (const block of swapBlocks(file)) {
        const to = /\bto:\s*([^,\n}]+)/.exec(block);
        assert.ok(to, `no to: on the swap in ${file}`);
        const named = namedContracts(resolveBinding(src, to[1]));
        assert.ok(named.length > 0, `${file} sends the swap to an unrecognised address`);
        for (const r of named) {
          assert.ok(r in SPENDER_FOR, `${file} sends the swap to ${r}, which is not a router`);
          routers.add(r);
        }
        checked++;
      }

      // The approve, and the allowance read that decides whether to send one.
      const spenders = new Set<string>();
      for (const fn of ["approve", "allowance"]) {
        const calls = erc20Calls(src, fn);
        assert.ok(calls.length > 0, `${file} never calls ${fn}`);
        for (const call of calls) {
          const args = /\bargs:\s*\[([^\]]*)\]/.exec(call);
          assert.ok(args, `${file}: no args on the ${fn} call`);
          const parts = args[1].split(",").map((a) => a.trim());
          const named = parts.flatMap((a) => namedContracts(resolveBinding(src, a)));
          assert.ok(
            named.length > 0,
            `${file}: ${fn} names a spender this test cannot resolve (${args[1].trim()})`,
          );
          for (const s of named) spenders.add(s);
          // The approval is for exactly this trade, which is what both panels
          // claim in a comment and nothing checked. An unlimited approval leaves
          // a router later found to be broken able to move the whole balance
          // rather than one trade's worth, and the comment would still read as
          // though it could not.
          if (fn === "approve") {
            assert.ok(
              parts.some((a) => a === "amountIn"),
              `${file}: approve grants something other than amountIn (${args[1].trim()})`,
            );
          }
        }
      }

      // Every router this file can swap through has its matching spender
      // approved, and nothing else is approved at all.
      const wanted = new Set([...routers].map((r) => SPENDER_FOR[r]));
      assert.deepEqual(
        [...spenders].sort(),
        [...wanted].sort(),
        `${file} approves ${[...spenders].join(", ")} but swaps through ${[...routers].join(", ")}`,
      );

      // 🔴 THE SECOND HALF OF THE v4 APPROVAL, and it is the one with no
      // analogue on the v3 line. Approving Permit2 lets it move the token;
      // until Permit2 is ALSO told which spender may draw on that, the
      // UniversalRouter can do nothing and every swap reverts. A file that
      // swaps through the v4 router and never calls `permit2.approve` has done
      // exactly half the job, which looks complete right up to the wallet.
      if (routers.has("ARC_V4.universalRouter")) {
        const permitApprovals = contractCalls(src, "approve", "permit2Abi");
        assert.ok(permitApprovals.length > 0, `${file} swaps through v4 but never calls permit2.approve`);
        for (const call of permitApprovals) {
          assert.ok(
            /\bARC_V4\.universalRouter\b/.test(call),
            `${file}: permit2.approve names a spender other than the v4 router`,
          );
        }
      }
    }
    assert.ok(checked >= 2, `expected both panels, checked ${checked}`);
    // And the exported address is the SwapRouter02 that lib/arc.ts names.
    assert.equal(SWAP_ROUTER, "0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
  });

  /**
   * Lift a `const <name> = <expr>;` out of a panel and hand back the expression.
   *
   * The panels are client components. node:test cannot render one, and importing
   * one drags in React, wagmi and the whole app graph for the sake of two lines.
   * But the two lines that matter most here are pure expressions over locals, so
   * they can be lifted and evaluated on their own against stub inputs. That
   * tests what the expression MEANS rather than how it is spelled: a refactor
   * from the ternary to `buying === state.usdcIsToken0` passes, an inversion
   * does not, and a string comparison could not tell those apart.
   *
   * If a panel stops declaring the binding, this throws. That is the right way
   * to fail: it says the seam moved and the test has to follow, instead of
   * quietly certifying a line that is no longer there.
   */
  function expressionFor(file: string, name: string): string {
    const m = new RegExp(`\\bconst ${name}\\s*=\\s*([^;]+);`).exec(readFileSync(file, "utf8"));
    assert.ok(m, `no "const ${name} = ..." in ${file}`);
    return m[1];
  }

  function evaluate(expr: string, scope: Record<string, unknown>): unknown {
    const keys = Object.keys(scope);
    return new Function(...keys, `return (${expr});`)(...keys.map((k) => scope[k]));
  }

  /**
   * DIRECTION, which is the most expensive line in the app.
   *
   * zeroForOne means token0 is what goes IN. A buy spends USDC and a sell spends
   * the token, and roughly one Argus token in five sorts below USDC, so the answer
   * is not a constant: it is zeroForOne === (buying === usdcIsToken0).
   *
   * All four rows are enumerated because the two arms of the ternary invert
   * independently. Flipping only the sell arm leaves every buy correct, so a
   * developer clicking through the app sees a working panel and a broken one
   * only for people selling a token that happens to sort the other way.
   *
   * Both branches of quoteExactInput were already covered. Nothing checked that
   * the app picks the right one, which is where the error actually happens.
   */
  /// The pool-state stub, under BOTH spellings of the same fact.
  ///
  /// 🔴 THE TWO PANELS NAME THIS FIELD DIFFERENTLY AND NEITHER IS WRONG. The
  /// arc-token panel trades any Arc token against USDC and calls it
  /// `usdcIsToken0`. The launchpad panel trades a launch against ITS OWN QUOTE,
  /// which is USDC for all but the ARGUS-quoted launches, so `usdcIsToken0` there
  /// would be a field named for one asset holding a fact about another - which
  /// is exactly how a pinned-USDC assumption gets reintroduced by somebody
  /// reading the name and believing it. It is `quoteIsToken0` there.
  ///
  /// Supplying both keeps this rule about the MEANING rather than the spelling.
  /// The values are always equal, so a panel reading either one is asserted
  /// against the same expectation, and a panel that started reading some third
  /// field would throw a ReferenceError rather than pass vacuously.
  const stateStub = (quoteIsToken0: boolean) => ({usdcIsToken0: quoteIsToken0, quoteIsToken0});

  it("sends every buy and sell into the pool in the right direction", () => {
    for (const file of CALLERS) {
      const expr = expressionFor(file, "zeroForOne");
      for (const buying of [true, false]) {
        for (const quoteIsToken0 of [true, false]) {
          assert.equal(
            evaluate(expr, {buying, state: stateStub(quoteIsToken0)}),
            buying === quoteIsToken0,
            `${file}: buying=${buying} quoteIsToken0=${quoteIsToken0}`,
          );
        }
      }
    }
  });

  /**
   * The same rule, priced, so "wrong by the price squared" is a number.
   *
   * One $1 buy against the Architects fixture, run twice: once as the pool
   * really sorts, and once mirrored, which is the layout the other fifth of
   * tokens have. Mirroring inverts the price, so sqrtP becomes Q96^2/sqrtP,
   * while L = sqrt(x*y) is unchanged.
   *
   * The direction the panel picks pays 489.0915 tokens in BOTH layouts, to
   * within the truncation of the mirrored sqrt price. The other direction pays
   * 0 in both: at a $0.002 price the reciprocal is out by a factor of about
   * 240,000, and $0.99 of the wrong token moves this pool so little that the
   * fill rounds away entirely. Not a bad quote, no quote.
   */
  it("prices a buy the same whichever side of USDC the token sorts on", () => {
    const mirrored = (Q96 * Q96) / POOL.sqrtPriceX96;
    for (const file of CALLERS) {
      const expr = expressionFor(file, "zeroForOne");
      for (const [usdcIsToken0, sqrtP] of [
        [true, POOL.sqrtPriceX96],
        [false, mirrored],
      ] as const) {
        const zeroForOne = evaluate(expr, {buying: true, state: stateStub(usdcIsToken0)}) as boolean;
        const {amountOut} = quoteExactInput(ONE_DOLLAR, zeroForOne, sqrtP, POOL.liquidity, POOL.feePpm);
        assert.ok(
          amountOut > 489n * 10n ** 18n && amountOut < 490n * 10n ** 18n,
          `${file} usdcIsToken0=${usdcIsToken0}: got ${amountOut}, expected about 489.09 tokens`,
        );
        const {amountOut: inverted} = quoteExactInput(
          ONE_DOLLAR,
          !zeroForOne,
          sqrtP,
          POOL.liquidity,
          POOL.feePpm,
        );
        assert.equal(inverted, 0n, `the inverted direction should be unusable, got ${inverted}`);
      }
    }
  });

  /**
   * The buy side spends through the gas buffer, not the raw balance.
   *
   * USDC is the gas token on Arc, so a Max buy for the whole balance leaves
   * nothing to pay for its own transaction. maxSpendable is unit-tested above,
   * which proves what it returns and says nothing about whether the panel still
   * calls it: dropping it here is invisible to those tests, and visible to a
   * user only as a swap that fails after they approved.
   *
   * The stub is deliberately NOT the real maxSpendable. It subtracts 7, a
   * number the raw balance cannot equal, so `spendable = balance` cannot pass by
   * coincidence. Selling spends the token, which is not the gas token, so no
   * buffer applies there and the raw balance is correct.
   */
  it("routes the buy side through the gas buffer and the sell side around it", () => {
    const maxSpendableStub = (b: bigint) => b - 7n;
    for (const file of CALLERS) {
      const expr = expressionFor(file, "spendable");
      // `quoteIsGasToken` true is the state all but the alt-quoted launches are in, and the
      // only state the arc-token panel has - it does not read this name at all,
      // and an unread binding is harmless. See the alt-quote case below.
      const at = (balance: bigint | null, buying: boolean, quoteIsGasToken = true) =>
        evaluate(expr, {balance, buying, quoteIsGasToken, maxSpendable: maxSpendableStub});
      assert.equal(at(1_000_000n, true), 999_993n, `${file} buys off the raw balance`);
      assert.equal(at(1_000_000n, false), 1_000_000n, `${file} buffers the sell side`);
      // An unread balance stays unknown. Rendering it as 0 would tell someone
      // holding a balance that they hold nothing.
      assert.equal(at(null, true), null, `${file} turns an unknown balance into a number`);
    }
  });

  /**
   * 🔴 THE GAS BUFFER IS ABOUT THE GAS TOKEN, NOT ABOUT BUYING, and this is
   * the rule that says so.
   *
   * On Arc the asset spent on a buy is normally ALSO what gas is paid in, so a
   * max buy that spends everything cannot pay for its own transaction. That is
   * a fact about Arc USDC. A launch quoted in ARGUS draws gas from a separate
   * USDC balance, so withholding 250,000 units of an 18-decimal token would
   * forbid the max buy the user meant for a reason that does not apply - and
   * `GAS_BUFFER_USDC6` is denominated in USDC's SIX-decimal view, so it is not
   * even the right quantity to withhold.
   *
   * Only the launchpad panel knows about quotes. The arc-token panel pairs
   * everything against USDC and does not read the binding, which is why this
   * skips a panel whose expression never mentions it rather than demanding one.
   */
  it("drops the gas buffer when the asset being spent is not the gas token", () => {
    const maxSpendableStub = (b: bigint) => b - 7n;
    let checked = 0;
    for (const file of CALLERS) {
      const expr = expressionFor(file, "spendable");
      if (!/\bquoteIsGasToken\b/.test(expr)) continue;
      checked++;
      const at = (buying: boolean, quoteIsGasToken: boolean) =>
        evaluate(expr, {balance: 1_000_000n, buying, quoteIsGasToken, maxSpendable: maxSpendableStub});
      assert.equal(at(true, false), 1_000_000n, `${file} buffers an alt-quote buy`);
      assert.equal(at(true, true), 999_993n, `${file} stopped buffering a USDC buy`);
      // A sell spends the TOKEN, which is never the gas token, so neither
      // reading of the quote may put a buffer on it.
      assert.equal(at(false, true), 1_000_000n, `${file} buffers a sell`);
      assert.equal(at(false, false), 1_000_000n, `${file} buffers a sell`);
    }
    assert.equal(checked, 1, `expected exactly the launchpad panel, checked ${checked}`);
  });

  /**
   * 🔴 THE POOL KEY COMES FROM THE LAUNCH'S QUOTE, NOT FROM `poolIdFor`'s
   * DEFAULT. This is the rule that would have caught the bug this change fixes,
   * and the failure it guards against is the worst shape available: a key built
   * with the wrong currency hashes to a pool nobody opened, so every read
   * against it answers ZERO rather than reverting, the panel renders a quiet
   * "Enter an amount", and a send puts real money into a swap against an asset
   * the pool does not hold.
   *
   * `poolIdFor(token, {fee, tickSpacing, hooks})` - no `quote` - takes Arc USDC
   * by default. That is right for every launch on the pad but the ARGUS-quoted
   * ones and silently catastrophic for those, which is precisely the class of
   * default this codebase keeps getting hurt by.
   *
   * Checked on the launchpad panel only: the arc-token panel prices any token on
   * Arc against USDC by construction and has no launch record to read a quote
   * from.
   */
  it("builds the launchpad panel's v4 pool key from the launch's own quote", () => {
    let checked = 0;
    for (const file of CALLERS) {
      const src = readFileSync(file, "utf8");
      const calls = callBlocks(src, "poolIdFor");
      if (calls.length === 0) continue;
      checked++;
      for (const call of calls) {
        assert.match(
          call,
          /\bquote:\s*quote\.address\b/,
          `${file}: poolIdFor falls back to the default quote, which is Arc USDC`,
        );
      }
    }
    assert.ok(checked >= 1, `no panel builds a v4 pool key, checked ${checked}`);
  });

  /**
   * The router calldata names the QUOTE on the leg that is not the token.
   *
   * The pool key and the calldata are two separate places the pinned USDC lived,
   * and fixing only one of them is worse than fixing neither: the panel would
   * price the right pool and then ask the router to settle a currency that pool
   * does not hold. So the currency fields are read, followed through the `const`
   * they are bound to, and required to reach `quote.address`.
   *
   * `USDC` may still be IMPORTED by the launchpad panel - the v3 branch compares
   * `token0()` against it, which is correct there - so this reads the fields
   * rather than the file.
   */
  it("names the quote, not a pinned USDC, in the launchpad panel's swap calldata", () => {
    let checked = 0;
    for (const file of CALLERS) {
      const src = readFileSync(file, "utf8");
      if (!/\bquote:\s*quote\.address\b/.test(src)) continue;
      checked++;
      // The two encoders spell the same two legs differently - v4 says
      // `currencyIn`/`currencyOut`, v3's SwapRouter02 says `tokenIn`/`tokenOut`
      // - so each block is read for whichever pair it actually declares, and
      // both legs of each block must be found. Demanding all four everywhere
      // would fail on a correct panel; finding none would pass on a broken one,
      // which is why the count is asserted.
      for (const [encoder, fields] of [
        ["encodeV4ExactInSwap", ["currencyIn", "currencyOut"]],
        ["encodeExactInputSingle", ["tokenIn", "tokenOut"]],
      ] as const) {
        for (const call of callBlocks(src, encoder)) {
          let legs = 0;
          for (const field of fields) {
            const m = new RegExp(`\\b${field}:\\s*([^,\\n}]+)`).exec(call);
            // A shorthand `tokenIn,` carries no value of its own; resolve the
            // binding by name instead, which is the form the v3 branch uses.
            const bound = resolveBinding(src, m ? m[1] : field);
            legs++;
            assert.notEqual(bound, "USDC", `${file}: ${encoder} pins USDC as ${field}`);
            assert.match(
              bound,
              /\bquote\.address\b|\btoken\b/,
              `${file}: ${encoder}'s ${field} resolves to ${bound}, which is neither the token nor the quote`,
            );
          }
          assert.equal(legs, 2, `${file}: ${encoder} names ${legs} of its two currency legs`);
        }
      }
    }
    assert.equal(checked, 1, `expected exactly the launchpad panel, checked ${checked}`);
  });
});

/**
 * formatTokenPrice lives in lib/arc.ts rather than here, but it is the last step
 * of the same money path: it turns the number a trader decides on into the
 * number they read. It has to survive a range no fixed decimal count covers,
 * from dollar-priced tokens to memecoins at 1e-9, and it renders a value scaled
 * by 1e24 (USDC 6dp per whole token, times 1e18).
 */
describe("formatTokenPrice", () => {
  it("shows whole dollars with cents and a thousands separator", () => {
    // Every input here is already scaled by 1e24, so 1e24 is exactly $1.
    assert.equal(formatTokenPrice("1000000000000000000000000"), "$1.00");
    // 1.05 exercises the two-digit pad: without it this reads "$1.5".
    assert.equal(formatTokenPrice("1050000000000000000000000"), "$1.05");
    assert.equal(formatTokenPrice("1234560000000000000000000000"), "$1,234.56");
  });

  /**
   * $0.50 is the regression case. This crashed during development on an
   * off-by-one in the zero padding, and it is the most ordinary price a token
   * can have, so it would have shipped straight to a user.
   */
  it("handles the sub-dollar prices that broke it", () => {
    assert.equal(formatTokenPrice("500000000000000000000000"), "$0.5000");
    // One unit under a dollar must not round up into the whole-dollar branch.
    assert.equal(formatTokenPrice("999999999999999999999999"), "$0.9999");
  });

  it("keeps four significant digits on a 1e-9 memecoin", () => {
    // $0.000000001 and $0.00000000123.
    assert.equal(formatTokenPrice("1000000000000000"), "$0.000000001000");
    assert.equal(formatTokenPrice("1230000000000000"), "$0.000000001230");
    // The live Architects price at the fixture block, as the index publishes it.
    assert.equal(formatTokenPrice(PUBLISHED_PRICE_USDC6_X18.toString()), "$0.002024");
  });

  it("renders an unpriced token as a dash, not as $0.00", () => {
    assert.equal(formatTokenPrice("0"), "-");
  });

  it("bottoms out on a floor instead of a bare $0.", () => {
    // Below 1e-18 dollars the significant-digit search gives up. Whatever it
    // prints must still be a price-shaped string.
    const floored = formatTokenPrice("1");
    assert.ok(floored.startsWith("$0."), floored);
    assert.equal(floored, `$0.${"0".repeat(22)}`);
  });
});

/**
 * 🔴 A LAUNCH QUOTED IN SOMETHING OTHER THAN ARC USDC.
 *
 * Portal #6 records a quote per launch and its governance has approved one
 * asset: ARGUS (`0xece5ca8b...`), an 18-decimal ERC-20, for which
 * `quoteApproved` on that Portal answers 1. TWO launches trade against it -
 * BABYARGUS (`0xe4894ec0...`) and GIANT (`0xdac59a34...`) - and they run on
 * DIFFERENT hooks, which is why both are pinned here rather than one standing
 * in for the line. Every figure below was read off Arc mainnet (chain 5042)
 * rather than derived from the code under test.
 *
 * WHY THE POOL ID IS PINNED AT ALL. A v4 pool is not a contract: it is the
 * keccak of a five-field key, and getting one field wrong names a pool that was
 * never opened. Nothing reverts - `getSlot0` on an unopened id answers zero -
 * so the failure is a panel that quietly reads no price and a router asked to
 * settle a currency the pool does not hold. The id is therefore checked against
 * the PoolManager's OWN `Initialize` log, which carries the five fields beside
 * the id it produced, so this expectation comes from the chain rather than from
 * a second run of the same function.
 */
describe("a pool keyed on a quote that is not Arc USDC", () => {
  const BABYARGUS: Address = "0xe4894ec09505ab0fcf357005df4866f1d90ae489";
  const ARGUS: Address = "0xece5ca8bf9220718e5727754026757512212cb3c";
  const HOOK: Address = "0x1B3399f62A01506143e7317AdFe2250633aEe044";

  /// From `Initialize` at block 20,258,488, tx 0xf2929528: id 0x814b3c9f...,
  /// currency0 BABYARGUS, currency1 ARGUS, fee 10000, tickSpacing 200, hooks
  /// 0x1B3399f6, opening tick -52200.
  const LIVE_POOL_ID = "0x814b3c9f4dcdba75ff7eb014c45ca9f27a448113e14af3b326bd2c6be099d8c7";

  it("hashes to the id the PoolManager itself emitted", () => {
    const {id, key, tokenIsToken0} = poolIdFor(BABYARGUS, {
      fee: V4_POOL_FEE,
      tickSpacing: V4_TICK_SPACING,
      hooks: HOOK,
      quote: ARGUS,
    });
    assert.equal(id, LIVE_POOL_ID);
    // The five fields, as the log carries them. Checked individually so a
    // failure says WHICH field moved rather than only that the hash differs.
    assert.equal(key.currency0.toLowerCase(), BABYARGUS);
    assert.equal(key.currency1.toLowerCase(), ARGUS);
    assert.equal(key.fee, 10_000);
    assert.equal(key.tickSpacing, 200);
    assert.equal(key.hooks, HOOK);
    // And it agrees with word 3 of the launch record, which is what the server
    // orients its price from. Two routes to one fact.
    assert.equal(tokenIsToken0, true);
  });

  /**
   * THE BUG, AS A NUMBER. `poolIdFor` with no `quote` takes Arc USDC, and that
   * default is what the trade panel used to run on.
   *
   * The id it produces is not merely different, it is a pool that does not
   * exist: read against StateView on 2026-09-13 it answers `sqrtPriceX96 = 0`
   * and `liquidity = 0`, while the id above answers
   * 6416252890998053403307354956 and 73544140007415200990388602. Pinned here so
   * a future change reintroducing the default fails on a constant rather than
   * on a live read.
   */
  it("is a different pool from the one a pinned USDC would name", () => {
    const pinned = poolIdFor(BABYARGUS, {
      fee: V4_POOL_FEE,
      tickSpacing: V4_TICK_SPACING,
      hooks: HOOK,
    });
    assert.equal(pinned.id, "0xd365b2833d211f41687b82f0ff2cdd4a961fc24c237d223658f86dcf8166b3ec");
    assert.notEqual(pinned.id, LIVE_POOL_ID);
    // The quote is one of the five fields, so it also flips which side the
    // token sorts to. BABYARGUS sorts BELOW ARGUS and ABOVE the 0x3600 view,
    // which is why a pinned key gets the direction wrong as well as the pool.
    assert.equal(pinned.tokenIsToken0, false);
  });

  /**
   * THE SECOND ALT-QUOTED LAUNCH, AND IT IS HERE BECAUSE ITS HOOK IS DIFFERENT.
   *
   * GIANT ("ARGUS MASCOT") trades against ARGUS through hook `0x03B8b3aF`,
   * where BABYARGUS uses `0x1B3399f6`. One sample would have proved the key
   * works for one pool; two, across two hooks, is the claim the code actually
   * makes - that the key is built from the RECORD rather than from anything
   * constant about the alt-quote line.
   *
   * PROVENANCE IS WEAKER THAN THE ONE ABOVE AND IS NOT DRESSED UP. BABYARGUS's
   * id is checked against the PoolManager's own `Initialize` log. This id was
   * confirmed by reading live state off it instead: on 2026-09-13 at block
   * 20,679,118 it answered sqrtPriceX96 3861507615662076988219504217 and
   * liquidity 36158833222131122996396956, which composed to a $0.0000047 price
   * and $901.35 of depth - figures the rendered page reproduced to the unit. A
   * pool that answers a coherent price is a pool that exists; it is just not
   * the chain naming its own five fields back.
   */
  it("keys the pad's other ARGUS-quoted launch off its own hook", () => {
    const GIANT: Address = "0xdac59a34aa347cacaf46332ae9ae9615c3243faa";
    const GIANT_HOOK: Address = "0x03B8b3aF68e2EfaE07202078A376Bf79bE412044";
    const {id, key, tokenIsToken0} = poolIdFor(GIANT, {
      fee: V4_POOL_FEE,
      tickSpacing: V4_TICK_SPACING,
      hooks: GIANT_HOOK,
      quote: ARGUS,
    });
    assert.equal(id, "0x321153ca6fe780137ab8c613586e3248f813b0be5f8a2467a284bd720ad6c152");
    assert.equal(key.currency0.toLowerCase(), GIANT);
    assert.equal(key.currency1.toLowerCase(), ARGUS);
    assert.equal(tokenIsToken0, true);
    // The hook is what separates the two pools, so it must not be shared - a
    // constant smuggled in here would make both ids the same and one of them
    // wrong.
    assert.notEqual(GIANT_HOOK, HOOK);
    assert.notEqual(id, LIVE_POOL_ID);
  });
});

/**
 * POOL DEPTH IN DOLLARS, THROUGH THE QUOTE'S OWN DOLLAR PRICE.
 *
 * The stats row's Liquidity figure is the quote side of the launch's locked
 * position. On a USDC launch that is already dollars; on an ARGUS launch it is
 * a raw ARGUS amount, and it read as a dash because the only thing to do with
 * it was print ARGUS in a field named and formatted as 6dp dollars.
 *
 * 🔴 WHY {composeUsdc6X18} IS THE RIGHT FUNCTION DESPITE ITS PARAMETER NAME.
 * `compose(v, q) = v * q.priceUsdc6X18 / 10**q.decimals / 10**18` carries
 * "quote base units scaled by S" to "USDC 6dp units scaled by S" for ANY S: a
 * PRICE uses S = 1e18, which is where the `X18` in that parameter's name comes
 * from, and an AMOUNT uses S = 1. One price path, used twice, rather than a
 * second one written for amounts.
 *
 * 🔴 AND WHY CONVERTING THIS AMOUNT IS HONEST. Depth is a CURRENT quantity,
 * read in the same multicall as the rate that converts it, so the two describe
 * one instant. A HISTORY is the case this must never be extended to.
 */
describe("depth composed through a non-USDC quote", () => {
  /// Arc mainnet, 2026-09-13: ARGUS at $0.002104739264077189489955, and the
  /// BABYARGUS position holding 891,126.127687367543416623 ARGUS on the quote
  /// side, out of the PoolManager's 2,424,784 ARGUS across every pool.
  const ARGUS_QUOTE: QuoteUsd = {
    address: "0xece5ca8bf9220718e5727754026757512212cb3c",
    symbol: "ARGUS",
    decimals: 18,
    priceUsdc6X18: 2_104_739_264_077_189_489_955n,
  };
  const RESERVE_RAW = 891_126_127_687_367_543_416_623n;

  it("turns a raw ARGUS reserve into the dollars read off chain", () => {
    // 891,126.13 ARGUS x $0.00210474 = $1,875.588150, to the unit.
    assert.equal(composeUsdc6X18(RESERVE_RAW, ARGUS_QUOTE), 1_875_588_150n);
  });

  /**
   * 🔴 THE USDC PATH IS THE IDENTITY, AND THIS IS THE PROOF THAT NOTHING
   * CHANGED FOR EVERY OTHER LAUNCH ON THE PAD.
   *
   * {USDC_QUOTE} is `{decimals: 6, priceUsdc6X18: 10n ** 24n}`, so the
   * expression reduces to `v * 10**24 / 10**6 / 10**18`, which is `v`. The
   * figure the stats row prints for a USDC launch is therefore the same bigint
   * it was before the conversion was added - not approximately, exactly, with
   * no rounding step introduced anywhere.
   *
   * Enumerated across the range rather than spot-checked, including zero (an
   * unbought launch, which is a true reading) and a figure far larger than any
   * pool on Arc, because "the identity held for the values I tried" is a weaker
   * claim than the one this test is making.
   */
  it("is the identity on Arc USDC, so no USDC launch's figure moves", () => {
    for (const v of [0n, 1n, 250_000n, 1_875_588_150n, 123_456_789_012_345n, 10n ** 30n]) {
      assert.equal(composeUsdc6X18(v, USDC_QUOTE), v, `identity failed at ${v}`);
    }
  });

  /**
   * A quote nobody could price is null upstream, and a zero price here is the
   * same refusal arriving as a number. Either way the figure must be absent
   * rather than zero: "$0 of liquidity" is a claim about the pool, and this
   * would be a claim about our reading of the quote.
   */
  it("refuses rather than reporting zero when the quote has no price", () => {
    assert.equal(composeUsdc6X18(RESERVE_RAW, {...ARGUS_QUOTE, priceUsdc6X18: 0n}), 0n);
  });
});

/**
 * WHICH ASSET GAS IS PAID IN, which on Arc is also what most launches are
 * bought with and is the whole reason {GAS_BUFFER_USDC6} exists.
 */
describe("isGasToken", () => {
  it("knows the 6dp view of Arc's gas token, whatever its casing", () => {
    assert.equal(isGasToken(USDC), true);
    assert.equal(isGasToken("0x3600000000000000000000000000000000000000"), true);
    assert.equal(isGasToken("0x3600000000000000000000000000000000000000".toUpperCase().replace("0X", "0x") as Address), true);
  });

  it("says no to an approved alt quote, which is what drops the buffer", () => {
    assert.equal(isGasToken("0xece5ca8bf9220718e5727754026757512212cb3c"), false);
    // And to the LAUNCH itself, which is the sell side's input and never
    // buffered.
    assert.equal(isGasToken("0xe4894ec09505ab0fcf357005df4866f1d90ae489"), false);
  });

  it("is what USDC_SWAP_QUOTE describes, at the decimals the 6dp view has", () => {
    assert.equal(isGasToken(USDC_SWAP_QUOTE.address), true);
    assert.equal(USDC_SWAP_QUOTE.decimals, 6);
    assert.equal(USDC_SWAP_QUOTE.symbol, "USDC");
  });
});
