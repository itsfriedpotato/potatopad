import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";

import FactoryArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json";
import PoolArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Pool.sol/UniswapV3Pool.json";
import NPMArtifact from "@uniswap/v3-periphery/artifacts/contracts/NonfungiblePositionManager.sol/NonfungiblePositionManager.json";
import SwapRouterArtifact from "@uniswap/v3-periphery/artifacts/contracts/SwapRouter.sol/SwapRouter.json";

/**
 * ADVERSARIAL suite for PotatoLPRouter. Scratch/audit file — separate from
 * lprouter.test.ts, which pins the happy path. Everything here is written to
 * make the router lose someone money, or to prove that it cannot.
 */

const POOL_FEE = 10_000; // 1% tier, tick spacing 200
const LOWER = -887_200;
const UPPER = 887_200;
const SQRT_1_1 = 79228162514264337593543950336n;
const FEE_BPS = 100n; // 1%
const E = 10n ** 18n;
const MAX_U128 = (1n << 128n) - 1n;

const bp = (addr: string) => BigInt(addr);

async function deadline() {
  const b = await ethers.provider.getBlock("latest");
  return b!.timestamp + 600;
}

function eventArgs(rc: any, contract: any, name: string): any {
  for (const log of rc.logs) {
    try {
      const p = contract.interface.parseLog(log);
      if (p && p.name === name) return p.args;
    } catch {
      /* not ours */
    }
  }
  throw new Error(`event ${name} not found`);
}

async function deployFixture() {
  const [deployer, treasury, alice, bob] = await ethers.getSigners();
  const weth = await (await ethers.getContractFactory("WETH9")).deploy();
  const factory = await (await ethers.getContractFactoryFromArtifact(FactoryArtifact)).deploy();
  const npm = await (
    await ethers.getContractFactoryFromArtifact(NPMArtifact)
  ).deploy(factory.target, weth.target, ethers.ZeroAddress);
  const swap = await (
    await ethers.getContractFactoryFromArtifact(SwapRouterArtifact)
  ).deploy(factory.target, weth.target);
  const router = await (
    await ethers.getContractFactory("PotatoLPRouter")
  ).deploy(npm.target, weth.target, treasury.address, Number(FEE_BPS));
  return { deployer, treasury, alice, bob, weth, factory, npm, swap, router };
}

/** Deploy `name` contracts until one sorts on the requested side of WETH. */
async function grindSide(ctx: any, wethIsToken0: boolean, name = "MockERC20", args: any[] = ["Mock", "MOCK"]) {
  const w = bp(ctx.weth.target);
  for (let i = 0; i < 120; i++) {
    const tok = await (await ethers.getContractFactory(name)).deploy(...args);
    if (w < bp(tok.target) === wethIsToken0) return tok;
  }
  throw new Error("could not grind a token on the requested side of WETH");
}

async function createPool(ctx: any, tokenAddr: string) {
  const w0 = bp(ctx.weth.target) < bp(tokenAddr);
  const [t0, t1] = w0 ? [ctx.weth.target, tokenAddr] : [tokenAddr, ctx.weth.target];
  await ctx.factory.createPool(t0, t1, POOL_FEE);
  const pool = await ethers.getContractAtFromArtifact(PoolArtifact, await ctx.factory.getPool(t0, t1, POOL_FEE));
  await pool.initialize(SQRT_1_1);
  return pool;
}

/** Mint a full-range position DIRECTLY via the NPM (setup, not the router). */
async function mintFullRange(ctx: any, who: any, token: any, wethAmt: bigint, tokAmt: bigint) {
  await ctx.weth.connect(who).deposit({ value: wethAmt });
  await ctx.weth.connect(who).approve(ctx.npm.target, wethAmt);
  await token.mint(who.address, tokAmt);
  await token.connect(who).approve(ctx.npm.target, tokAmt);
  const w0 = bp(ctx.weth.target) < bp(token.target);
  const [t0, t1] = w0 ? [ctx.weth.target, token.target] : [token.target, ctx.weth.target];
  const [a0, a1] = w0 ? [wethAmt, tokAmt] : [tokAmt, wethAmt];
  const params = {
    token0: t0,
    token1: t1,
    fee: POOL_FEE,
    tickLower: LOWER,
    tickUpper: UPPER,
    amount0Desired: a0,
    amount1Desired: a1,
    amount0Min: 0,
    amount1Min: 0,
    recipient: who.address,
    deadline: await deadline(),
  };
  const ret = await ctx.npm.connect(who).mint.staticCall(params);
  await ctx.npm.connect(who).mint(params);
  return ret[0] as bigint;
}

/** Round-trip swaps so a position accrues fees on BOTH sides. */
async function accrueFees(ctx: any, token: any, amountIn = 2n * E) {
  const { bob, weth, swap } = ctx;
  await swap.connect(bob).exactInputSingle(
    {
      tokenIn: weth.target,
      tokenOut: token.target,
      fee: POOL_FEE,
      recipient: bob.address,
      deadline: await deadline(),
      amountIn,
      amountOutMinimum: 0,
      sqrtPriceLimitX96: 0,
    },
    { value: amountIn },
  );
  const bobTok = await token.balanceOf(bob.address);
  await token.connect(bob).approve(swap.target, bobTok);
  await swap.connect(bob).exactInputSingle({
    tokenIn: token.target,
    tokenOut: weth.target,
    fee: POOL_FEE,
    recipient: bob.address,
    deadline: await deadline(),
    amountIn: bobTok,
    amountOutMinimum: 0,
    sqrtPriceLimitX96: 0,
  });
}

describe("PotatoLPRouter — adversarial", () => {
  /* ═══════════════════════════════════════════════════════════════════════════
   * 1. PRINCIPAL IS TAXED after an external decreaseLiquidity.
   *
   * The contract header claims "Principal is never taxed." decreaseLiquidity
   * moves principal into tokensOwed, and the router's collect sweeps tokensOwed
   * wholesale — it cannot tell principal from earned fees. ZERO swaps happen in
   * these tests, so every wei collected is provably principal.
   * ═══════════════════════════════════════════════════════════════════════════ */
  describe("principal taxed via tokensOwed", () => {
    it("collectFees skims 1% of PRINCIPAL parked by an external decreaseLiquidity", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, router, npm, weth } = ctx;
      const token = await grindSide(ctx, true); // WETH = token0
      await createPool(ctx, token.target);

      const tokenId = await mintFullRange(ctx, alice, token, 20n * E, 20n * E);
      // NO SWAPS. Earned fees are exactly zero.

      const pos = await npm.positions(tokenId);
      const liq = pos[7] as bigint;
      expect(pos[10]).to.equal(0n); // tokensOwed0 == 0
      expect(pos[11]).to.equal(0n); // tokensOwed1 == 0

      // The user pulls HALF their principal out straight on the NPM, and does not
      // collect in the same tx (a partial exit, an interrupted close, or any
      // third-party UI that decreases without collecting).
      const dec = {
        tokenId,
        liquidity: liq / 2n,
        amount0Min: 0,
        amount1Min: 0,
        deadline: await deadline(),
      };
      const [p0, p1] = await npm.connect(alice).decreaseLiquidity.staticCall(dec);
      await npm.connect(alice).decreaseLiquidity(dec);

      const principalWeth = p0 as bigint; // WETH is token0
      expect(principalWeth).to.be.greaterThan(9n * E); // ~10 WETH of principal

      // tokensOwed now holds PRINCIPAL, not fees.
      const after = await npm.positions(tokenId);
      expect(after[10]).to.equal(principalWeth);
      expect(after[11]).to.equal(p1);

      // Now the user hits "Collect" in the terminal (the UI reads claimable via a
      // collect simulation, so this position shows up as fee-bearing).
      await npm.connect(alice).setApprovalForAll(router.target, true);
      const treasBefore = await weth.balanceOf(treasury.address);
      const rc = await (await router.connect(alice).collectFees(tokenId)).wait();

      const { wethOut, wethFee } = eventArgs(rc, router, "FeesCollected");
      expect(wethOut).to.equal(principalWeth);
      expect(wethFee).to.equal((principalWeth * FEE_BPS) / 10000n);
      // The treasury just took 1% of the user's PRINCIPAL.
      expect((await weth.balanceOf(treasury.address)) - treasBefore).to.equal(wethFee);
      expect(wethFee).to.be.greaterThan(9n * 10n ** 16n); // > 0.09 ETH of principal

      console.log(
        `      principal withdrawn: ${ethers.formatEther(principalWeth)} WETH ` +
          `-> taxed ${ethers.formatEther(wethFee)} WETH (zero swaps, zero earned fees)`,
      );
    });

    it("collectFeesMany does it too, across every id in the batch", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, router, npm, weth } = ctx;
      const token = await grindSide(ctx, true);
      await createPool(ctx, token.target);

      const ids: bigint[] = [];
      for (let i = 0; i < 3; i++) ids.push(await mintFullRange(ctx, alice, token, 5n * E, 5n * E));
      // NO SWAPS.

      let principalTotal = 0n;
      let feeExpected = 0n; // per-position floor, not floor of the sum
      for (const id of ids) {
        const liq = (await npm.positions(id))[7] as bigint;
        const dec = { tokenId: id, liquidity: liq, amount0Min: 0, amount1Min: 0, deadline: await deadline() };
        const [p0] = await npm.connect(alice).decreaseLiquidity.staticCall(dec);
        await npm.connect(alice).decreaseLiquidity(dec);
        principalTotal += p0 as bigint;
        feeExpected += ((p0 as bigint) * FEE_BPS) / 10000n;
      }

      await npm.connect(alice).setApprovalForAll(router.target, true);
      const treasBefore = await weth.balanceOf(treasury.address);
      await (await router.connect(alice).collectFeesMany(ids)).wait();

      const taken = (await weth.balanceOf(treasury.address)) - treasBefore;
      expect(taken).to.equal(feeExpected);
      // Rounding is floor per position, so the batch never over-charges vs the sum.
      expect(taken).to.be.lessThanOrEqual((principalTotal * FEE_BPS) / 10000n);
      expect(taken).to.be.greaterThan(0n);
      console.log(
        `      batch principal: ${ethers.formatEther(principalTotal)} WETH -> taxed ${ethers.formatEther(taken)} WETH`,
      );
    });

    it("REMEDIATION CHECK: collected - tokensOwed(before) isolates the earned fees", async () => {
      // The proposed fix taxes the DELTA instead of the whole sweep.
      // `_positionWethSide` already calls npm.positions(); widening its
      // destructuring to keep tokensOwed0/1 costs no extra external call.
      const ctx = await loadFixture(deployFixture);
      const { alice, npm } = ctx;
      const token = await grindSide(ctx, true); // WETH = token0
      await createPool(ctx, token.target);
      const tokenId = await mintFullRange(ctx, alice, token, 20n * E, 20n * E);

      await accrueFees(ctx, token); // fees accrue, still un-poked
      const liq = (await npm.positions(tokenId))[7] as bigint;
      // decreaseLiquidity pokes the pool: principal AND the fees so far land in
      // tokensOwed together.
      const dec = { tokenId, liquidity: liq / 2n, amount0Min: 0, amount1Min: 0, deadline: await deadline() };
      const [p0] = await npm.connect(alice).decreaseLiquidity.staticCall(dec);
      await npm.connect(alice).decreaseLiquidity(dec);
      const principalWeth = p0 as bigint;

      const preOwed = (await npm.positions(tokenId))[10] as bigint; // tokensOwed0
      await accrueFees(ctx, token, 1n * E); // MORE fees, earned after the decrease

      const collected = (await npm.connect(alice).collect.staticCall({
        tokenId,
        recipient: alice.address,
        amount0Max: MAX_U128,
        amount1Max: MAX_U128,
      })) as any;
      const wethOut = collected[0] as bigint;

      // What the router charges today vs what the delta rule would charge.
      const feeToday = (wethOut * FEE_BPS) / 10000n;
      const feeFixed = ((wethOut - preOwed) * FEE_BPS) / 10000n;

      expect(wethOut).to.be.greaterThan(preOwed); // new fees really did accrue
      expect(preOwed).to.be.greaterThan(principalWeth); // = principal + fees at poke
      expect(feeFixed).to.be.lessThan(feeToday);
      // The delta rule never taxes the parked principal...
      expect(feeFixed).to.be.lessThan((principalWeth * FEE_BPS) / 10000n);
      // ...and it under-taxes (never over-taxes) relative to today's behaviour.
      expect(feeFixed).to.be.lessThanOrEqual(feeToday);
      console.log(
        `      wethOut ${ethers.formatEther(wethOut)} | preOwed ${ethers.formatEther(preOwed)} | ` +
          `fee now ${ethers.formatEther(feeToday)} -> fee with delta rule ${ethers.formatEther(feeFixed)}`,
      );
    });

    it("the SAFE case: an atomic decrease+collect (the app's Close button) is untaxed", async () => {
      // Control. The frontend closes with NPM.multicall([decreaseLiquidity,
      // collect]) straight to the NPM, so the router never sees the principal.
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, npm, weth } = ctx;
      const token = await grindSide(ctx, true);
      await createPool(ctx, token.target);
      const tokenId = await mintFullRange(ctx, alice, token, 20n * E, 20n * E);
      const liq = (await npm.positions(tokenId))[7] as bigint;

      const treasBefore = await weth.balanceOf(treasury.address);
      const calls = [
        npm.interface.encodeFunctionData("decreaseLiquidity", [
          { tokenId, liquidity: liq, amount0Min: 0, amount1Min: 0, deadline: await deadline() },
        ]),
        npm.interface.encodeFunctionData("collect", [
          { tokenId, recipient: alice.address, amount0Max: MAX_U128, amount1Max: MAX_U128 },
        ]),
      ];
      await (await npm.connect(alice).multicall(calls)).wait();
      expect((await weth.balanceOf(treasury.address)) - treasBefore).to.equal(0n);
    });
  });

  /* ═══════════════════════════════════════════════════════════════════════════
   * 2. The ADD fee is charged on SUBMITTED value, not DEPLOYED value.
   * ═══════════════════════════════════════════════════════════════════════════ */
  describe("fee charged on submitted, not deployed, capital", () => {
    it("addTwoSided fees the full msg.value even when the mint deploys ZERO ETH", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, router, npm } = ctx;
      const token = await grindSide(ctx, true); // WETH = token0, spot at tick 0
      await createPool(ctx, token.target);
      await token.mint(alice.address, 1000n * E);
      await token.connect(alice).approve(router.target, ethers.MaxUint256);

      // A band entirely BELOW spot is memecoin-only when WETH is token0: the mint
      // consumes 0 WETH. This is what a user's in-range band becomes if the price
      // runs away between quoting and landing (or if it is sandwiched there).
      const value = 1n * E;
      const treasBefore = await ethers.provider.getBalance(treasury.address);
      const rc = await (
        await router
          .connect(alice)
          .addTwoSided(token.target, POOL_FEE, -1200, -200, 100n * E, 0, 0, await deadline(), { value })
      ).wait();

      const { tokenId, ethFee } = eventArgs(rc, router, "LiquidityAdded");
      const expectFee = (value * FEE_BPS) / 10000n;
      expect(ethFee).to.equal(expectFee);
      expect((await ethers.provider.getBalance(treasury.address)) - treasBefore).to.equal(expectFee);

      // ...and the position holds no WETH whatsoever: the fee bought nothing.
      const pos = await npm.positions(tokenId);
      const [, , , , , tl, tu, liq] = pos;
      expect(liq).to.be.greaterThan(0n);
      expect(Number(tl)).to.equal(-1200);
      expect(Number(tu)).to.equal(-200);

      // Everything the router did NOT deploy came back, but 1% was already gone.
      expect(await ethers.provider.getBalance(router.target)).to.equal(0);
      console.log(
        `      deployed 0 ETH, still paid ${ethers.formatEther(expectFee)} ETH fee (1% of ${ethers.formatEther(value)})`,
      );
    });

    it("addSingleSidedMany fees the gross even when the positions deploy a fraction of it", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, router } = ctx;
      const token = await grindSide(ctx, true);
      await createPool(ctx, token.target);
      await token.mint(alice.address, 1000n * E);
      await token.connect(alice).approve(router.target, ethers.MaxUint256);

      const gross = 100n * E;
      // Positions ask for only 1 token in total; the other ~98 are refunded.
      const positions = [
        { tickLower: -1200, tickUpper: -600, amountEth: 0, amountToken: 1n * E, amountEthMin: 0, amountTokenMin: 0 },
      ];
      const treasBefore = await token.balanceOf(treasury.address);
      const aliceBefore = await token.balanceOf(alice.address);
      await (
        await router.connect(alice).addSingleSidedMany(token.target, POOL_FEE, gross, positions, await deadline())
      ).wait();

      const fee = (gross * FEE_BPS) / 10000n; // 1% of 100, not of the 1 deployed
      expect((await token.balanceOf(treasury.address)) - treasBefore).to.equal(fee);
      // Net cost to alice = the 1 token deployed + the full 1-token fee: a 100%
      // effective rate on deployed capital.
      const spent = aliceBefore - (await token.balanceOf(alice.address));
      expect(spent).to.equal(fee + 1n * E);
      console.log(`      deployed 1 token, paid ${ethers.formatEther(fee)} token fee (1% of gross 100)`);
    });
  });

  /* ═══════════════════════════════════════════════════════════════════════════
   * 3. REENTRANCY. Trying to break the loop in collectFeesMany.
   * ═══════════════════════════════════════════════════════════════════════════ */
  describe("reentrancy", () => {
    const REENTRANT = ethers.id("Reentrant()").slice(0, 10);

    /** Give a ReentrantOwner contract two fee-bearing positions. */
    async function ownerWithPositions(ctx: any) {
      const { alice, npm, router } = ctx;
      const token = await grindSide(ctx, true);
      await createPool(ctx, token.target);
      const idA = await mintFullRange(ctx, alice, token, 5n * E, 5n * E);
      const idB = await mintFullRange(ctx, alice, token, 5n * E, 5n * E);
      await accrueFees(ctx, token);

      const attacker = await (await ethers.getContractFactory("ReentrantOwner")).deploy();
      await npm.connect(alice).transferFrom(alice.address, attacker.target, idA);
      await npm.connect(alice).transferFrom(alice.address, attacker.target, idB);
      await attacker.exec(
        npm.target,
        0,
        npm.interface.encodeFunctionData("setApprovalForAll", [router.target, true]),
      );
      return { attacker, token, idA, idB };
    }

    for (const [mode, label] of [
      [1n, "collectFees"],
      [2n, "collectFeesMany"],
      [3n, "addTwoSided"],
    ] as const) {
      it(`a contract owner re-entering ${label} from the ETH payout is rejected (Reentrant)`, async () => {
        const ctx = await loadFixture(deployFixture);
        const { router, weth, treasury } = ctx;
        const { attacker, token, idA, idB } = await ownerWithPositions(ctx);

        await attacker.arm(router.target, mode, idB, token.target);
        const treasBefore = await weth.balanceOf(treasury.address);

        // Batch both positions: the ETH payout for idA hands control to the
        // attacker BEFORE idB's iteration runs.
        await attacker.exec(
          router.target,
          0,
          router.interface.encodeFunctionData("collectFeesMany", [[idA, idB]]),
        );

        expect(await attacker.attempted()).to.equal(true); // control really was handed over
        expect(await attacker.succeeded()).to.equal(false); // ...and the re-entry failed
        expect(await attacker.lastReturn()).to.equal(REENTRANT);

        // The batch still settled correctly and the router kept nothing.
        expect((await weth.balanceOf(treasury.address)) - treasBefore).to.be.greaterThan(0n);
        expect(await weth.balanceOf(router.target)).to.equal(0);
        expect(await token.balanceOf(router.target)).to.equal(0);
        expect(await ethers.provider.getBalance(router.target)).to.equal(0);
      });
    }

    it("a malicious ERC20 re-entering from _push cannot drain the router", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, bob, treasury, router, npm, weth, swap } = ctx;
      const evil = await grindSide(ctx, true, "ReentrantToken", []);
      await createPool(ctx, evil.target);

      const idA = await mintFullRange(ctx, alice, evil, 5n * E, 5n * E);
      const idB = await mintFullRange(ctx, alice, evil, 5n * E, 5n * E);
      await accrueFees(ctx, evil);
      await npm.connect(alice).setApprovalForAll(router.target, true);

      // Re-enter collectFees(idB) from inside the token transfer that pays out idA.
      await evil.arm(router.target, 1n, idB);

      const treasBefore = await weth.balanceOf(treasury.address);
      const rc = await (await router.connect(alice).collectFeesMany([idA, idB])).wait();

      expect(await evil.attempted()).to.equal(true);
      expect(await evil.succeeded()).to.equal(false);
      expect(await evil.lastReturn()).to.equal(REENTRANT);

      expect((await weth.balanceOf(treasury.address)) - treasBefore).to.be.greaterThan(0n);
      expect(await weth.balanceOf(router.target)).to.equal(0);
      expect(await evil.balanceOf(router.target)).to.equal(0);
      expect(await ethers.provider.getBalance(router.target)).to.equal(0);
      void rc;
      void bob;
      void swap;
    });
  });

  /* ═══════════════════════════════════════════════════════════════════════════
   * 4. The standing setApprovalForAll(router) operator grant.
   *
   * `token` is caller-supplied and reaches a raw `.call`, so the router can be
   * pointed at the NPM itself. The router IS an approved operator for every user
   * who granted it. Prove that primitive still cannot touch anyone else's NFT.
   * ═══════════════════════════════════════════════════════════════════════════ */
  describe("operator grant cannot be turned against other users", () => {
    it("token = NPM cannot make the router move a victim's position NFT", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, bob, router, npm } = ctx;
      const token = await grindSide(ctx, true);
      await createPool(ctx, token.target);

      // The victim grants the operator approval the claim path requires.
      const victimId = await mintFullRange(ctx, bob, token, 5n * E, 5n * E);
      await npm.connect(bob).setApprovalForAll(router.target, true);
      expect(await npm.isApprovedForAll(bob.address, router.target)).to.equal(true);
      expect(await npm.ownerOf(victimId)).to.equal(bob.address);

      // The attacker points the router's ERC20 plumbing at the NPM and passes the
      // victim's tokenId as the "amount": _pull -> npm.transferFrom(alice, router,
      // victimId). `from` is hardcoded to msg.sender, so it fails the owner check.
      await expect(
        router
          .connect(alice)
          .addTwoSided(npm.target, POOL_FEE, -1200, -200, victimId, 0, 0, await deadline(), { value: 1n * E }),
      ).to.be.reverted;
      expect(await npm.ownerOf(victimId)).to.equal(bob.address);

      // Same via the token-only path (its _push is `transfer`, which ERC721 lacks).
      await expect(
        router.connect(alice).addSingleSided(npm.target, POOL_FEE, -1200, -200, victimId, 0, await deadline()),
      ).to.be.reverted;
      expect(await npm.ownerOf(victimId)).to.equal(bob.address);
    });

    it("collect paths are owner-gated even with the operator grant standing", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, bob, router, npm } = ctx;
      const token = await grindSide(ctx, true);
      await createPool(ctx, token.target);
      const victimId = await mintFullRange(ctx, bob, token, 5n * E, 5n * E);
      await accrueFees(ctx, token);
      await npm.connect(bob).setApprovalForAll(router.target, true);

      await expect(router.connect(alice).collectFees(victimId)).to.be.revertedWithCustomError(router, "NotOwner");
      await expect(router.connect(alice).collectFeesMany([victimId])).to.be.revertedWithCustomError(
        router,
        "NotOwner",
      );
    });
  });

  /* ═══════════════════════════════════════════════════════════════════════════
   * 5. Batch robustness / gas across POOLS (the portfolio Collect-all shape).
   * ═══════════════════════════════════════════════════════════════════════════ */
  describe("batch robustness", () => {
    it("20 ids spanning 4 different pools still fits a block", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, router, npm } = ctx;
      const ids: bigint[] = [];
      for (let p = 0; p < 4; p++) {
        const token = await grindSide(ctx, true);
        await createPool(ctx, token.target);
        for (let i = 0; i < 5; i++) ids.push(await mintFullRange(ctx, alice, token, 2n * E, 2n * E));
        await accrueFees(ctx, token, 1n * E);
      }
      await npm.connect(alice).setApprovalForAll(router.target, true);
      expect(ids.length).to.equal(20);

      const rc = await (await router.connect(alice).collectFeesMany(ids)).wait();
      const blockLimit = (await ethers.provider.getBlock("latest"))!.gasLimit;
      console.log(`      cross-pool collectFeesMany(20) gas: ${rc!.gasUsed} / block limit ${blockLimit}`);
      expect(rc!.gasUsed).to.be.lessThan(blockLimit);
    });

    it("a zero-fee position in the batch is a no-op, not a revert", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, router, npm, weth, treasury } = ctx;
      const token = await grindSide(ctx, true);
      await createPool(ctx, token.target);
      const hot = await mintFullRange(ctx, alice, token, 5n * E, 5n * E);
      await accrueFees(ctx, token);
      const cold = await mintFullRange(ctx, alice, token, 1n * E, 1n * E); // minted after the swaps
      await npm.connect(alice).setApprovalForAll(router.target, true);

      const treasBefore = await weth.balanceOf(treasury.address);
      await (await router.connect(alice).collectFeesMany([cold, hot, cold])).wait();
      expect((await weth.balanceOf(treasury.address)) - treasBefore).to.be.greaterThan(0n);
      expect(await weth.balanceOf(router.target)).to.equal(0);
    });

    it("duplicate ids in a batch are not double-charged", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, router, npm, weth, treasury } = ctx;
      const token = await grindSide(ctx, true);
      await createPool(ctx, token.target);
      const id = await mintFullRange(ctx, alice, token, 5n * E, 5n * E);
      await accrueFees(ctx, token);
      await npm.connect(alice).setApprovalForAll(router.target, true);

      const owed = (await npm.connect(alice).collect.staticCall({
        tokenId: id,
        recipient: alice.address,
        amount0Max: MAX_U128,
        amount1Max: MAX_U128,
      })) as any;
      const wethOwed = owed[0] as bigint; // WETH = token0

      const treasBefore = await weth.balanceOf(treasury.address);
      await (await router.connect(alice).collectFeesMany([id, id, id])).wait();
      // The 2nd and 3rd sweeps find nothing: the fee is charged exactly once.
      expect((await weth.balanceOf(treasury.address)) - treasBefore).to.equal((wethOwed * FEE_BPS) / 10000n);
    });
  });

  /* ═══════════════════════════════════════════════════════════════════════════
   * 6. increaseTwoSided / increaseSingleSided — two fee-taking entrypoints with
   *    NO ownerOf check and (before this file) zero test coverage anywhere.
   * ═══════════════════════════════════════════════════════════════════════════ */
  describe("increase* deposits into an arbitrary tokenId", () => {
    it("increaseTwoSided funds a STRANGER's position and still charges the caller a fee", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, bob, treasury, router, npm } = ctx;
      const token = await grindSide(ctx, true);
      await createPool(ctx, token.target);

      // Bob's position. Alice has no claim on it whatsoever.
      const bobId = await mintFullRange(ctx, bob, token, 5n * E, 5n * E);
      const liqBefore = (await npm.positions(bobId))[7] as bigint;

      await token.mint(alice.address, 1000n * E);
      await token.connect(alice).approve(router.target, ethers.MaxUint256);

      const value = 1n * E;
      const treasBefore = await ethers.provider.getBalance(treasury.address);
      // No revert: NPM.increaseLiquidity is permissionless and the router adds no
      // ownership gate of its own.
      await (
        await router.connect(alice).increaseTwoSided(bobId, token.target, 100n * E, 0, 0, await deadline(), { value })
      ).wait();

      // Alice paid the fee; the liquidity is Bob's, permanently.
      expect((await ethers.provider.getBalance(treasury.address)) - treasBefore).to.equal(
        (value * FEE_BPS) / 10000n,
      );
      expect((await npm.positions(bobId))[7] as bigint).to.be.greaterThan(liqBefore);
      expect(await npm.ownerOf(bobId)).to.equal(bob.address);
      // ...and the router has no path that could ever give it back.
      expect(await ethers.provider.getBalance(router.target)).to.equal(0);
      expect(await token.balanceOf(router.target)).to.equal(0);
    });

    it("increaseSingleSided does the same on the token side", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, bob, treasury, router, npm } = ctx;
      const token = await grindSide(ctx, true); // WETH=token0 -> token-only band BELOW spot
      await createPool(ctx, token.target);

      // Bob owns a token-only band; alice tops it up.
      await token.mint(bob.address, 100n * E);
      await token.connect(bob).approve(npm.target, ethers.MaxUint256);
      const params = {
        token0: ctx.weth.target,
        token1: token.target,
        fee: POOL_FEE,
        tickLower: -1200,
        tickUpper: -200,
        amount0Desired: 0,
        amount1Desired: 10n * E,
        amount0Min: 0,
        amount1Min: 0,
        recipient: bob.address,
        deadline: await deadline(),
      };
      const ret = await npm.connect(bob).mint.staticCall(params);
      await npm.connect(bob).mint(params);
      const bobId = ret[0] as bigint;

      await token.mint(alice.address, 1000n * E);
      await token.connect(alice).approve(router.target, ethers.MaxUint256);
      const amount = 50n * E;
      const treasBefore = await token.balanceOf(treasury.address);
      await (
        await router.connect(alice).increaseSingleSided(bobId, token.target, amount, 0, await deadline())
      ).wait();

      expect((await token.balanceOf(treasury.address)) - treasBefore).to.equal((amount * FEE_BPS) / 10000n);
      expect(await npm.ownerOf(bobId)).to.equal(bob.address);
      expect(await token.balanceOf(router.target)).to.equal(0);
    });
  });

  /* ═══════════════════════════════════════════════════════════════════════════
   * 7. Treasury liveness. treasury is immutable and the ADD paths push native ETH.
   * ═══════════════════════════════════════════════════════════════════════════ */
  describe("treasury liveness", () => {
    it("an ETH-rejecting treasury permanently bricks every ETH-fee ADD path", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, npm, weth } = ctx;
      const badTreasury = await (await ethers.getContractFactory("RevertingTreasury")).deploy();
      const router = await (
        await ethers.getContractFactory("PotatoLPRouter")
      ).deploy(npm.target, weth.target, badTreasury.target, Number(FEE_BPS));

      const token = await grindSide(ctx, true);
      await createPool(ctx, token.target);
      await token.mint(alice.address, 1000n * E);
      await token.connect(alice).approve(router.target, ethers.MaxUint256);

      await expect(
        router
          .connect(alice)
          .addTwoSided(token.target, POOL_FEE, -600, 600, 100n * E, 0, 0, await deadline(), { value: 1n * E }),
      ).to.be.revertedWithCustomError(router, "EthTransferFailed");

      // The CLAIM path survives: its fee is pushed as WETH (an ERC20), not ETH.
      const tokenId = await mintFullRange(ctx, alice, token, 5n * E, 5n * E);
      await accrueFees(ctx, token);
      await npm.connect(alice).setApprovalForAll(router.target, true);
      await expect(router.connect(alice).collectFees(tokenId)).to.not.be.reverted;
      expect(await weth.balanceOf(badTreasury.target)).to.be.greaterThan(0n);
    });
  });
});
