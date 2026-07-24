import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FULL_RANGE, positionAmounts, sqrtRatioAtTick, tokenForWeth } from "./lp";

const Q96 = 1n << 96n;
const E18 = 10n ** 18n;

/** sqrtPriceX96 for a float price (token1 per token0, raw ratio). */
function sqrtX96ForPrice(p: number): bigint {
  return BigInt(Math.round(Math.sqrt(p) * 2 ** 96));
}

/** Relative-error comparison for bigint magnitudes (float-tolerant). */
function relClose(a: bigint, b: bigint, tol: number): boolean {
  if (a === 0n || b === 0n) return a === b;
  const diff = a > b ? a - b : b - a;
  return Number(diff) / Number(b) < tol;
}

describe("FULL_RANGE", () => {
  it("is spacing-200 aligned and inside Uniswap's tick bounds", () => {
    assert.ok(FULL_RANGE.tickLower % 200 === 0);
    assert.ok(FULL_RANGE.tickUpper % 200 === 0);
    assert.ok(FULL_RANGE.tickLower >= -887272);
    assert.ok(FULL_RANGE.tickUpper <= 887272);
    assert.ok(FULL_RANGE.tickLower < FULL_RANGE.tickUpper);
  });
});

describe("tokenForWeth", () => {
  const ONE = E18;

  it("is exact at price 1 (sqrt = 2^96), both orderings", () => {
    assert.equal(tokenForWeth(ONE, Q96, true), ONE);
    assert.equal(tokenForWeth(ONE, Q96, false), ONE);
  });

  it("matches the float price ratio (token1/WETH when WETH is token0)", () => {
    // WETH is token0 → token is token1 → (sqrt/2^96)² = token1/token0 = tokens per WETH.
    for (const p of [1.3e-9, 2.3e-8, 0.00042, 1, 9000]) {
      const s = sqrtX96ForPrice(p);
      const got = tokenForWeth(ONE, s, true);
      assert.ok(
        relClose(got, BigInt(Math.round(p * 1e18)), 1e-6),
        `wethIsToken0 p=${p}: got ${got}`,
      );
    }
  });

  it("matches the inverse ratio when WETH is token1", () => {
    // WETH is token1 → (sqrt/2^96)² = WETH per token → tokens per WETH = 1/price.
    for (const p of [1.3e-9, 0.00042, 1, 9000]) {
      const s = sqrtX96ForPrice(p);
      const got = tokenForWeth(ONE, s, false);
      assert.ok(
        relClose(got, BigInt(Math.round((1 / p) * 1e18)), 1e-6),
        `wethIsToken1 p=${p}: got ${got}`,
      );
    }
  });

  it("orderings are reciprocal: f(w,s,true) · f(w,s,false) ≈ w²", () => {
    for (const p of [1.3e-9, 0.00042, 7.7, 12345]) {
      const s = sqrtX96ForPrice(p);
      const a = tokenForWeth(ONE, s, true);
      const b = tokenForWeth(ONE, s, false);
      // a·b ≈ ONE² — compare via division to stay in float range.
      const product = Number(a) * Number(b);
      assert.ok(Math.abs(product - 1e36) / 1e36 < 1e-6, `p=${p}: ${product}`);
    }
  });

  it("returns 0 for a zero price", () => {
    assert.equal(tokenForWeth(ONE, 0n, true), 0n);
    assert.equal(tokenForWeth(ONE, 0n, false), 0n);
  });
});

describe("positionAmounts", () => {
  const L = 10n ** 24n; // arbitrary liquidity
  const LO = -1000;
  const HI = 1000;

  it("below the band the position is 100% token0", () => {
    const s = sqrtRatioAtTick(LO - 4000);
    const asWeth0 = positionAmounts(L, s, LO, HI, true);
    assert.equal(asWeth0.token, 0n); // token1 side empty
    assert.ok(asWeth0.weth > 0n);
    const asWeth1 = positionAmounts(L, s, LO, HI, false);
    assert.equal(asWeth1.weth, 0n); // WETH is token1 here → WETH side empty
    assert.ok(asWeth1.token > 0n);
  });

  it("above the band the position is 100% token1", () => {
    const s = sqrtRatioAtTick(HI + 4000);
    const asWeth0 = positionAmounts(L, s, LO, HI, true);
    assert.equal(asWeth0.weth, 0n);
    assert.ok(asWeth0.token > 0n);
    const asWeth1 = positionAmounts(L, s, LO, HI, false);
    assert.equal(asWeth1.token, 0n);
    assert.ok(asWeth1.weth > 0n);
  });

  it("at a symmetric mid-band (P=1) both sides hold equal value", () => {
    // At tick 0 the price is exactly 1, so equal value means equal raw amounts.
    const { weth, token } = positionAmounts(L, Q96, LO, HI, true);
    assert.ok(relClose(weth, token, 1e-6), `weth=${weth} token=${token}`);
  });

  it("full-range band matches the closed-form amounts", () => {
    // For ±887200 the bounds are effectively 0/∞: amount0 = L·2^96/s, amount1 = L·s/2^96.
    const s = sqrtX96ForPrice(1.3e-9); // bonding-curve floor territory
    const { weth, token } = positionAmounts(
      L,
      s,
      FULL_RANGE.tickLower,
      FULL_RANGE.tickUpper,
      true,
    );
    const closed0 = (L << 96n) / s;
    const closed1 = (L * s) >> 96n;
    assert.ok(relClose(weth, closed0, 1e-6), `weth=${weth} closed=${closed0}`);
    assert.ok(relClose(token, closed1, 1e-6), `token=${token} closed=${closed1}`);
  });

  it("mirrors sides for the opposite token ordering", () => {
    const s = sqrtX96ForPrice(0.00042);
    const a = positionAmounts(L, s, LO, HI, true);
    const b = positionAmounts(L, s, LO, HI, false);
    assert.equal(a.weth, b.token);
    assert.equal(a.token, b.weth);
  });

  it("degenerates to zeros", () => {
    assert.deepEqual(positionAmounts(0n, Q96, LO, HI, true), { weth: 0n, token: 0n });
    assert.deepEqual(positionAmounts(L, 0n, LO, HI, true), { weth: 0n, token: 0n });
  });
});
