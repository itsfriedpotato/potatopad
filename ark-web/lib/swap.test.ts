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

import {decodeFunctionData, toFunctionSelector, type Address} from "viem";

import {formatTokenPrice} from "./arc";
import {
  GAS_BUFFER_USDC6,
  SWAP_ROUTER,
  USDC,
  encodeExactInputSingle,
  impactBps,
  maxSpendable,
  quoteExactInput,
  routerAbi,
} from "./swap";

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
 * token0 and is zeroForOne = true here. Roughly one Ark token in five sorts the
 * other way, which is why every assertion below names the direction explicitly
 * rather than assuming this layout.
 */
const POOL = {
  sqrtPriceX96: 1761001850485651927389308237810569834n,
  liquidity: 1740947843584580615n,
  feePpm: 10_000, // the 1% tier, in Uniswap's hundredths-of-a-bip units
  usdcIsToken0: true,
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
  it("scales with size, not with the fee tier", () => {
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
    // Exactly the buffer is not spendable: the comparison is strict.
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

  function sendBlocks(src: string): string[] {
    const out: string[] = [];
    for (let i = src.indexOf("sendTransaction("); i !== -1; i = src.indexOf("sendTransaction(", i + 1)) {
      let depth = 0;
      let j = i + "sendTransaction".length;
      for (; j < src.length; j++) {
        if (src[j] === "(") depth++;
        else if (src[j] === ")" && --depth === 0) break;
      }
      out.push(src.slice(i, j + 1));
    }
    return out;
  }

  it("never sends value with a swap", () => {
    for (const file of CALLERS) {
      const blocks = sendBlocks(readFileSync(file, "utf8"));
      assert.ok(blocks.length > 0, `no sendTransaction found in ${file}`);
      for (const block of blocks) {
        assert.ok(/to:\s*SWAP_ROUTER/.test(block), `sendTransaction not aimed at the router in ${file}`);
        const values = [...block.matchAll(/\bvalue:\s*([^,\n}]+)/g)].map((m) => m[1].trim());
        assert.deepEqual(values, ["0n"], `non-zero value in ${file}`);
      }
    }
  });

  it("never calls a wrapped-native router path", () => {
    for (const file of CALLERS) {
      const src = readFileSync(file, "utf8");
      // In a call position, not in the comments that explain why these are dead.
      assert.equal(/functionName:\s*["'`](refundETH|unwrapWETH9|WETH9)["'`]/.test(src), false, file);
    }
  });

  it("approves and swaps through the exported router address", () => {
    for (const file of CALLERS) {
      assert.ok(readFileSync(file, "utf8").includes("SWAP_ROUTER"), `${file} hardcodes a router`);
    }
    assert.ok(CALLERS.length >= 2);
    // And the exported address is the SwapRouter02 that lib/arc.ts names.
    assert.equal(SWAP_ROUTER, "0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77");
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
