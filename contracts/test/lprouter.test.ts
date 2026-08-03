import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";

import FactoryArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json";
import PoolArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Pool.sol/UniswapV3Pool.json";
import NPMArtifact from "@uniswap/v3-periphery/artifacts/contracts/NonfungiblePositionManager.sol/NonfungiblePositionManager.json";
import SwapRouterArtifact from "@uniswap/v3-periphery/artifacts/contracts/SwapRouter.sol/SwapRouter.json";

/**
 * PotatoLPRouter — real-NPM tests. Deploys an actual Uniswap v3 stack (WETH9,
 * factory, NonfungiblePositionManager, SwapRouter) from the prebuilt periphery
 * artifacts, so the router's mint/collect/refundETH/WETH-unwrap paths
 * run against the exact code the deployment targets. A MockERC20 stands in for
 * the memecoin; every fee-split assertion is checked for BOTH token orderings
 * (WETH is token0, and WETH is token1), which is where an ordering bug bites.
 */

const POOL_FEE = 10_000; // 1% tier, tick spacing 200
const LOWER = -887_200; // full range, aligned to spacing 200
const UPPER = 887_200;
const SQRT_1_1 = 79228162514264337593543950336n; // 2^96 -> price 1:1, tick 0
const FEE_BPS = 100n; // 1%
const E = 10n ** 18n;

const bp = (addr: string) => BigInt(addr);

async function deadline() {
  const b = await ethers.provider.getBlock("latest");
  return b!.timestamp + 600;
}

/** Pull a decoded event's args from a receipt by name, using a contract's ABI. */
function eventArgs(rc: any, contract: any, name: string): any {
  for (const log of rc.logs) {
    try {
      const p = contract.interface.parseLog(log);
      if (p && p.name === name) return p.args;
    } catch {
      /* not our event */
    }
  }
  throw new Error(`event ${name} not found`);
}

/** Every decoded occurrence of an event in a receipt, in order. */
function allEventArgs(rc: any, contract: any, name: string): any[] {
  const out: any[] = [];
  for (const log of rc.logs) {
    try {
      const p = contract.interface.parseLog(log);
      if (p && p.name === name) out.push(p.args);
    } catch {
      /* not our event */
    }
  }
  return out;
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

/** Deploy MockERC20s until one sorts on the requested side of WETH. */
async function deployTokenSide(ctx: any, wethIsToken0: boolean) {
  const w = bp(ctx.weth.target);
  for (let i = 0; i < 80; i++) {
    const tok = await (await ethers.getContractFactory("MockERC20")).deploy("Mock", "MOCK");
    if (w < bp(tok.target) === wethIsToken0) return tok;
  }
  throw new Error("could not grind a token sorting on the requested side of WETH");
}

/** Create + initialize the WETH/token pool at 1:1. */
async function createPool(ctx: any, tokenAddr: string) {
  const w0 = bp(ctx.weth.target) < bp(tokenAddr);
  const [t0, t1] = w0 ? [ctx.weth.target, tokenAddr] : [tokenAddr, ctx.weth.target];
  await ctx.factory.createPool(t0, t1, POOL_FEE);
  const poolAddr = await ctx.factory.getPool(t0, t1, POOL_FEE);
  const pool = await ethers.getContractAtFromArtifact(PoolArtifact, poolAddr);
  await pool.initialize(SQRT_1_1);
  return pool;
}

/** Mint a full-range position DIRECTLY via the NPM (test setup, not the router). */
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
  return ret[0] as bigint; // tokenId
}

describe("PotatoLPRouter", () => {
  describe("constructor fee cap", () => {
    it("reverts above 10% and accepts exactly 10%", async () => {
      const { npm, weth, treasury, router } = await loadFixture(deployFixture);
      const F = await ethers.getContractFactory("PotatoLPRouter");
      await expect(F.deploy(npm.target, weth.target, treasury.address, 1001)).to.be.revertedWithCustomError(
        router,
        "FeeTooHigh",
      );
      const ok = await F.deploy(npm.target, weth.target, treasury.address, 1000);
      expect(await ok.feeBps()).to.equal(1000);
    });

    it("exposes the configured immutables", async () => {
      const { npm, weth, treasury, router } = await loadFixture(deployFixture);
      expect(await router.npm()).to.equal(npm.target);
      expect(await router.weth()).to.equal(weth.target);
      expect(await router.treasury()).to.equal(treasury.address);
      expect(await router.feeBps()).to.equal(FEE_BPS);
      expect(await router.MAX_POSITIONS()).to.equal(20);
    });
  });

  // Every fee-split invariant, run for both orderings of WETH in the pool.
  for (const wethIsToken0 of [true, false]) {
    const label = wethIsToken0 ? "WETH=token0" : "WETH=token1";

    describe(`add two-sided (${label})`, () => {
      it("skims exactly feeBps of the ETH side to treasury, mints to user", async () => {
        const ctx = await loadFixture(deployFixture);
        const { alice, treasury, router, npm } = ctx;
        const token = await deployTokenSide(ctx, wethIsToken0);
        await createPool(ctx, token.target);
        await token.mint(alice.address, 1000n * E);
        await token.connect(alice).approve(router.target, ethers.MaxUint256);

        const value = 1n * E;
        const treasBefore = await ethers.provider.getBalance(treasury.address);
        const nftBefore = await npm.balanceOf(alice.address);

        const tx = await router
          .connect(alice)
          .addTwoSided(token.target, POOL_FEE, LOWER, UPPER, 100n * E, 0, 0, await deadline(), { value });
        const rc = await tx.wait();

        const expectFee = (value * FEE_BPS) / 10000n;
        expect((await ethers.provider.getBalance(treasury.address)) - treasBefore).to.equal(expectFee);
        expect((await npm.balanceOf(alice.address)) - nftBefore).to.equal(1n);

        const args = eventArgs(rc, router, "LiquidityAdded");
        expect(args.ethFee).to.equal(expectFee);
        expect(args.singleSided).to.equal(false);
        expect(await npm.ownerOf(args.tokenId)).to.equal(alice.address);

        // Router keeps nothing.
        expect(await ethers.provider.getBalance(router.target)).to.equal(0);
        expect(await token.balanceOf(router.target)).to.equal(0);
        expect(await ctx.weth.balanceOf(router.target)).to.equal(0);
      });
    });

    describe(`add single-sided (${label})`, () => {
      it("skims exactly feeBps of the token side to treasury", async () => {
        const ctx = await loadFixture(deployFixture);
        const { alice, treasury, router, npm } = ctx;
        const token = await deployTokenSide(ctx, wethIsToken0);
        await createPool(ctx, token.target);
        await token.mint(alice.address, 1000n * E);
        await token.connect(alice).approve(router.target, ethers.MaxUint256);

        // Band entirely on one side of tick 0 so the deposit is token-only. When
        // WETH is token0 the memecoin is token1 (deposit needs a band BELOW price);
        // when WETH is token1 the memecoin is token0 (band ABOVE price).
        const [lo, hi] = wethIsToken0 ? [-1200, -200] : [200, 1200];
        const tokenAmount = 100n * E;

        const treasTokBefore = await token.balanceOf(treasury.address);
        const tx = await router
          .connect(alice)
          .addSingleSided(token.target, POOL_FEE, lo, hi, tokenAmount, 0, await deadline());
        const rc = await tx.wait();

        const expectFee = (tokenAmount * FEE_BPS) / 10000n;
        expect((await token.balanceOf(treasury.address)) - treasTokBefore).to.equal(expectFee);

        const args = eventArgs(rc, router, "LiquidityAdded");
        expect(args.tokenFee).to.equal(expectFee);
        expect(args.singleSided).to.equal(true);
        expect(await npm.ownerOf(args.tokenId)).to.equal(alice.address);
        expect(await token.balanceOf(router.target)).to.equal(0);
      });
    });

    describe(`collect fees (${label})`, () => {
      it("fee = feeBps of WETH fees to treasury, rest to owner; owner-only", async () => {
        const ctx = await loadFixture(deployFixture);
        const { alice, bob, treasury, router, npm, weth, swap } = ctx;
        const token = await deployTokenSide(ctx, wethIsToken0);
        await createPool(ctx, token.target);
        const tokenId = await mintFullRange(ctx, alice, token, 20n * E, 20n * E);

        // Generate swap fees on BOTH sides. WETH->token accrues a WETH-side fee.
        await swap.connect(bob).exactInputSingle(
          {
            tokenIn: weth.target,
            tokenOut: token.target,
            fee: POOL_FEE,
            recipient: bob.address,
            deadline: await deadline(),
            amountIn: 2n * E,
            amountOutMinimum: 0,
            sqrtPriceLimitX96: 0,
          },
          { value: 2n * E },
        );
        // token->WETH accrues a token-side fee (so tokenOut > 0 too).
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

        await npm.connect(alice).setApprovalForAll(router.target, true);

        const treasWethBefore = await weth.balanceOf(treasury.address);
        const aliceTokBefore = await token.balanceOf(alice.address);
        const aliceEthBefore = await ethers.provider.getBalance(alice.address);

        const tx = await router.connect(alice).collectFees(tokenId);
        const rc = await tx.wait();
        const gas = rc!.gasUsed * rc!.gasPrice;

        const { wethOut, wethFee, tokenOut } = eventArgs(rc, router, "FeesCollected");
        expect(wethOut).to.be.greaterThan(0n); // WETH-side swap fee accrued
        expect(wethFee).to.equal((wethOut * FEE_BPS) / 10000n);
        expect((await weth.balanceOf(treasury.address)) - treasWethBefore).to.equal(wethFee);

        expect((await token.balanceOf(alice.address)) - aliceTokBefore).to.equal(tokenOut);
        const ethDelta = (await ethers.provider.getBalance(alice.address)) - aliceEthBefore;
        expect(ethDelta + gas).to.equal(wethOut - wethFee);

        expect(await weth.balanceOf(router.target)).to.equal(0);
        expect(await token.balanceOf(router.target)).to.equal(0);
        expect(await ethers.provider.getBalance(router.target)).to.equal(0);

        await expect(router.connect(bob).collectFees(tokenId)).to.be.revertedWithCustomError(router, "NotOwner");
      });
    });
  }

  describe("add two-sided many", () => {
    it("skims the fee ONCE off the total, mints N positions to the user", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, router, npm } = ctx;
      const token = await deployTokenSide(ctx, true); // WETH=token0
      await createPool(ctx, token.target);
      await token.mint(alice.address, 1000n * E);
      await token.connect(alice).approve(router.target, ethers.MaxUint256);

      const value = 1n * E;
      const ethFee = (value * FEE_BPS) / 10000n; // 0.01 ETH
      const lpEach = (value - ethFee) / 3n; // 0.33 ETH each, sum <= value - fee
      const positions = [
        { tickLower: -600, tickUpper: 600, amountEth: lpEach, amountToken: 50n * E, amountEthMin: 0, amountTokenMin: 0 },
        { tickLower: -1200, tickUpper: 1200, amountEth: lpEach, amountToken: 50n * E, amountEthMin: 0, amountTokenMin: 0 },
        { tickLower: -1800, tickUpper: 1800, amountEth: lpEach, amountToken: 50n * E, amountEthMin: 0, amountTokenMin: 0 },
      ];

      const treasBefore = await ethers.provider.getBalance(treasury.address);
      const nftBefore = await npm.balanceOf(alice.address);
      const tx = await router.connect(alice).addTwoSidedMany(token.target, POOL_FEE, positions, await deadline(), {
        value,
      });
      const rc = await tx.wait();

      expect((await ethers.provider.getBalance(treasury.address)) - treasBefore).to.equal(ethFee);
      expect((await npm.balanceOf(alice.address)) - nftBefore).to.equal(3n);
      const args = eventArgs(rc, router, "LiquidityAddedMany");
      expect(args.count).to.equal(3n);
      expect(args.ethFee).to.equal(ethFee);
      expect(await ethers.provider.getBalance(router.target)).to.equal(0);
      expect(await token.balanceOf(router.target)).to.equal(0);
    });

    it("mints an all-ETH (WETH-only) tiling with no memecoin pulled", async () => {
      // Range entirely on the WETH side of spot -> every bin is WETH-only (the
      // frontend's range-order shape). Previously this reverted; the guard now
      // allows sumToken == 0. WETH=token0 -> WETH-only bins sit ABOVE spot.
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, router, npm, weth } = ctx;
      const token = await deployTokenSide(ctx, true);
      await createPool(ctx, token.target);
      // alice deliberately never approves `token` — an all-ETH add must not pull any.

      const value = 1n * E;
      const ethFee = (value * FEE_BPS) / 10000n;
      const each = (value - ethFee) / 3n;
      const positions = [
        { tickLower: 200, tickUpper: 600, amountEth: each, amountToken: 0, amountEthMin: 0, amountTokenMin: 0 },
        { tickLower: 600, tickUpper: 1000, amountEth: each, amountToken: 0, amountEthMin: 0, amountTokenMin: 0 },
        { tickLower: 1000, tickUpper: 1400, amountEth: each, amountToken: 0, amountEthMin: 0, amountTokenMin: 0 },
      ];

      const treasBefore = await ethers.provider.getBalance(treasury.address);
      const nftBefore = await npm.balanceOf(alice.address);
      await (
        await router.connect(alice).addTwoSidedMany(token.target, POOL_FEE, positions, await deadline(), { value })
      ).wait();

      expect((await ethers.provider.getBalance(treasury.address)) - treasBefore).to.equal(ethFee);
      expect((await npm.balanceOf(alice.address)) - nftBefore).to.equal(3n);
      expect(await ethers.provider.getBalance(router.target)).to.equal(0);
      expect(await weth.balanceOf(router.target)).to.equal(0);
      expect(await token.balanceOf(router.target)).to.equal(0);
    });

    it("mints the mixed tiling shape across spot (per-bin zero sides)", async () => {
      // Adjacent, non-overlapping bins tiling [-900,900] across spot — exactly what
      // computeStrategy emits: below-spot bins are memecoin-only, above-spot bins
      // are WETH-only, one straddles. WETH=token0.
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, router, npm } = ctx;
      const token = await deployTokenSide(ctx, true);
      await createPool(ctx, token.target);
      await token.mint(alice.address, 1000n * E);
      await token.connect(alice).approve(router.target, ethers.MaxUint256);

      const value = 1n * E;
      const ethFee = (value * FEE_BPS) / 10000n;
      // Ticks aligned to the 1% tier's 200 spacing.
      const positions = [
        { tickLower: -800, tickUpper: -200, amountEth: 0, amountToken: 40n * E, amountEthMin: 0, amountTokenMin: 0 }, // memecoin-only
        { tickLower: -200, tickUpper: 200, amountEth: (3n * E) / 10n, amountToken: 40n * E, amountEthMin: 0, amountTokenMin: 0 }, // both
        { tickLower: 200, tickUpper: 800, amountEth: (3n * E) / 10n, amountToken: 0, amountEthMin: 0, amountTokenMin: 0 }, // WETH-only
      ];

      const treasBefore = await ethers.provider.getBalance(treasury.address);
      const nftBefore = await npm.balanceOf(alice.address);
      await (
        await router.connect(alice).addTwoSidedMany(token.target, POOL_FEE, positions, await deadline(), { value })
      ).wait();

      expect((await ethers.provider.getBalance(treasury.address)) - treasBefore).to.equal(ethFee);
      expect((await npm.balanceOf(alice.address)) - nftBefore).to.equal(3n);
      expect(await ethers.provider.getBalance(router.target)).to.equal(0);
      expect(await token.balanceOf(router.target)).to.equal(0);
    });

    it("mints MAX_POSITIONS (20) positions in one tx (fits a block)", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, router, npm } = ctx;
      const token = await deployTokenSide(ctx, true);
      await createPool(ctx, token.target);

      const value = 1n * E;
      const ethFee = (value * FEE_BPS) / 10000n;
      const each = (value - ethFee) / 20n;
      const positions = [];
      for (let i = 0; i < 20; i++) {
        positions.push({
          tickLower: 200 + 200 * i,
          tickUpper: 400 + 200 * i,
          amountEth: each,
          amountToken: 0,
          amountEthMin: 0,
          amountTokenMin: 0,
        });
      }

      const treasBefore = await ethers.provider.getBalance(treasury.address);
      const nftBefore = await npm.balanceOf(alice.address);
      await (
        await router.connect(alice).addTwoSidedMany(token.target, POOL_FEE, positions, await deadline(), { value })
      ).wait();
      expect((await ethers.provider.getBalance(treasury.address)) - treasBefore).to.equal(ethFee);
      expect((await npm.balanceOf(alice.address)) - nftBefore).to.equal(20n);
    });

    it("reverts AmountMismatch when per-position ETH + fee exceeds msg.value", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, router } = ctx;
      const token = await deployTokenSide(ctx, true);
      await createPool(ctx, token.target);
      await token.mint(alice.address, 1000n * E);
      await token.connect(alice).approve(router.target, ethers.MaxUint256);

      const value = 1n * E;
      // sumEth == value leaves no room for the fee -> guard trips.
      const positions = [
        { tickLower: -600, tickUpper: 600, amountEth: value, amountToken: 50n * E, amountEthMin: 0, amountTokenMin: 0 },
      ];
      await expect(
        router.connect(alice).addTwoSidedMany(token.target, POOL_FEE, positions, await deadline(), { value }),
      ).to.be.revertedWithCustomError(router, "AmountMismatch");
    });

    it("reverts BadPositionCount for 0 and >20 positions", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, router } = ctx;
      const token = await deployTokenSide(ctx, true);
      await createPool(ctx, token.target);
      const one = {
        tickLower: -600,
        tickUpper: 600,
        amountEth: 1n,
        amountToken: 1n,
        amountEthMin: 0,
        amountTokenMin: 0,
      };
      await expect(
        router.connect(alice).addTwoSidedMany(token.target, POOL_FEE, [], await deadline(), { value: 1n * E }),
      ).to.be.revertedWithCustomError(router, "BadPositionCount");
      await expect(
        router
          .connect(alice)
          .addTwoSidedMany(token.target, POOL_FEE, new Array(21).fill(one), await deadline(), { value: 1n * E }),
      ).to.be.revertedWithCustomError(router, "BadPositionCount");
    });
  });

  describe("add single-sided many", () => {
    it("skims feeBps off the gross token ONCE, mints N one-sided positions", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, router, npm } = ctx;
      const token = await deployTokenSide(ctx, true); // WETH=token0 -> memecoin is token1 -> band BELOW price
      await createPool(ctx, token.target);
      await token.mint(alice.address, 1000n * E);
      await token.connect(alice).approve(router.target, ethers.MaxUint256);

      const tokenAmount = 300n * E;
      const tokenFee = (tokenAmount * FEE_BPS) / 10000n;
      const lpToken = tokenAmount - tokenFee;
      const each = lpToken / 3n;
      const positions = [
        { tickLower: -1800, tickUpper: -1200, amountEth: 0, amountToken: each, amountEthMin: 0, amountTokenMin: 0 },
        { tickLower: -1200, tickUpper: -600, amountEth: 0, amountToken: each, amountEthMin: 0, amountTokenMin: 0 },
        { tickLower: -600, tickUpper: -200, amountEth: 0, amountToken: each, amountEthMin: 0, amountTokenMin: 0 },
      ];

      const treasTokBefore = await token.balanceOf(treasury.address);
      const nftBefore = await npm.balanceOf(alice.address);
      const tx = await router
        .connect(alice)
        .addSingleSidedMany(token.target, POOL_FEE, tokenAmount, positions, await deadline());
      const rc = await tx.wait();

      expect((await token.balanceOf(treasury.address)) - treasTokBefore).to.equal(tokenFee);
      expect((await npm.balanceOf(alice.address)) - nftBefore).to.equal(3n);
      const args = eventArgs(rc, router, "LiquidityAddedMany");
      expect(args.tokenFee).to.equal(tokenFee);
      expect(args.count).to.equal(3n);
      expect(await token.balanceOf(router.target)).to.equal(0);
    });

    it("reverts AmountMismatch when the positions want more than the net", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, router } = ctx;
      const token = await deployTokenSide(ctx, true);
      await createPool(ctx, token.target);
      await token.mint(alice.address, 1000n * E);
      await token.connect(alice).approve(router.target, ethers.MaxUint256);

      const tokenAmount = 100n * E;
      // Ask for the full gross (ignores the fee) -> sum > net -> revert.
      const positions = [
        { tickLower: -1200, tickUpper: -200, amountEth: 0, amountToken: tokenAmount, amountEthMin: 0, amountTokenMin: 0 },
      ];
      await expect(
        router.connect(alice).addSingleSidedMany(token.target, POOL_FEE, tokenAmount, positions, await deadline()),
      ).to.be.revertedWithCustomError(router, "AmountMismatch");
    });
  });

  describe("NFT single-token approval", () => {
    it("collectFees works with approve(router, tokenId) (not just setApprovalForAll)", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, bob, treasury, router, npm, weth, swap } = ctx;
      const token = await deployTokenSide(ctx, true);
      await createPool(ctx, token.target);
      const tokenId = await mintFullRange(ctx, alice, token, 20n * E, 20n * E);

      // Accrue a WETH-side swap fee to alice's position.
      await swap.connect(bob).exactInputSingle(
        {
          tokenIn: weth.target,
          tokenOut: token.target,
          fee: POOL_FEE,
          recipient: bob.address,
          deadline: await deadline(),
          amountIn: 2n * E,
          amountOutMinimum: 0,
          sqrtPriceLimitX96: 0,
        },
        { value: 2n * E },
      );

      // Per-token approval only — no setApprovalForAll.
      await npm.connect(alice).approve(router.target, tokenId);

      const treasWethBefore = await weth.balanceOf(treasury.address);
      const tx = await router.connect(alice).collectFees(tokenId);
      const rc = await tx.wait();
      const { wethOut, wethFee } = eventArgs(rc, router, "FeesCollected");

      expect(wethOut).to.be.greaterThan(0n);
      expect(wethFee).to.equal((wethOut * FEE_BPS) / 10000n);
      expect((await weth.balanceOf(treasury.address)) - treasWethBefore).to.equal(wethFee);
      expect(await weth.balanceOf(router.target)).to.equal(0);
    });
  });

  describe("collectFees on a non-WETH pair", () => {
    it("reverts NotWethPair", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, npm, router } = ctx;
      // Two non-WETH tokens -> a pool with no WETH side.
      const a = await (await ethers.getContractFactory("MockERC20")).deploy("A", "A");
      const b = await (await ethers.getContractFactory("MockERC20")).deploy("B", "B");
      const w0 = bp(a.target) < bp(b.target);
      const [t0, t1] = w0 ? [a.target, b.target] : [b.target, a.target];
      await ctx.factory.createPool(t0, t1, POOL_FEE);
      const pool = await ethers.getContractAtFromArtifact(PoolArtifact, await ctx.factory.getPool(t0, t1, POOL_FEE));
      await pool.initialize(SQRT_1_1);

      await a.mint(alice.address, 10n * E);
      await b.mint(alice.address, 10n * E);
      await a.connect(alice).approve(npm.target, ethers.MaxUint256);
      await b.connect(alice).approve(npm.target, ethers.MaxUint256);
      const params = {
        token0: t0,
        token1: t1,
        fee: POOL_FEE,
        tickLower: LOWER,
        tickUpper: UPPER,
        amount0Desired: 5n * E,
        amount1Desired: 5n * E,
        amount0Min: 0,
        amount1Min: 0,
        recipient: alice.address,
        deadline: await deadline(),
      };
      const ret = await npm.connect(alice).mint.staticCall(params);
      await npm.connect(alice).mint(params);
      const tokenId = ret[0] as bigint;
      await npm.connect(alice).setApprovalForAll(router.target, true);

      await expect(router.connect(alice).collectFees(tokenId)).to.be.revertedWithCustomError(router, "NotWethPair");
    });
  });

  /**
   * collectFeesMany — the batch claim. This is the path "Collect all" uses, and
   * before it existed the frontend batched through NPM.multicall instead, which
   * skipped the router and so took NO fee on any batched claim. These tests pin
   * the property that actually matters: a batched claim is fee'd identically to
   * the same claims made one at a time.
   */
  describe("collect fees many", () => {
    /** N full-range positions for alice in one WETH pool, with fees accrued on both sides. */
    async function positionsWithFees(ctx: any, n: number) {
      const { alice, bob, weth, swap, npm, router } = ctx;
      const token = await deployTokenSide(ctx, true);
      await createPool(ctx, token.target);
      const ids: bigint[] = [];
      for (let i = 0; i < n; i++) ids.push(await mintFullRange(ctx, alice, token, 3n * E, 3n * E));
      await swap.connect(bob).exactInputSingle(
        { tokenIn: weth.target, tokenOut: token.target, fee: POOL_FEE, recipient: bob.address, deadline: await deadline(), amountIn: 2n * E, amountOutMinimum: 0, sqrtPriceLimitX96: 0 },
        { value: 2n * E },
      );
      const bobTok = await token.balanceOf(bob.address);
      await token.connect(bob).approve(swap.target, bobTok);
      await swap.connect(bob).exactInputSingle({
        tokenIn: token.target, tokenOut: weth.target, fee: POOL_FEE, recipient: bob.address,
        deadline: await deadline(), amountIn: bobTok, amountOutMinimum: 0, sqrtPriceLimitX96: 0,
      });
      await npm.connect(alice).setApprovalForAll(router.target, true);
      return { token, ids };
    }

    it("fees EVERY position in the batch at feeBps, and leaves nothing behind", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, treasury, router, weth } = ctx;
      const { token, ids } = await positionsWithFees(ctx, 3);

      const treasBefore = await weth.balanceOf(treasury.address);
      const aliceEthBefore = await ethers.provider.getBalance(alice.address);

      const ethTotal = await router.connect(alice).collectFeesMany.staticCall(ids);
      const rc = await (await router.connect(alice).collectFeesMany(ids)).wait();
      const gas = rc!.gasUsed * rc!.gasPrice;

      const evs = allEventArgs(rc, router, "FeesCollected");
      expect(evs.length).to.equal(3); // one per position, not one per batch
      let feeSum = 0n;
      let outSum = 0n;
      for (const e of evs) {
        expect(e.wethOut).to.be.greaterThan(0n);
        expect(e.wethFee).to.equal((e.wethOut * FEE_BPS) / 10000n);
        feeSum += e.wethFee;
        outSum += e.wethOut;
      }
      expect(feeSum).to.be.greaterThan(0n);
      expect((await weth.balanceOf(treasury.address)) - treasBefore).to.equal(feeSum);
      expect(ethTotal).to.equal(outSum - feeSum);
      expect((await ethers.provider.getBalance(alice.address)) - aliceEthBefore + gas).to.equal(outSum - feeSum);

      // the router is a pass-through: no dust may stick to it
      expect(await weth.balanceOf(router.target)).to.equal(0);
      expect(await token.balanceOf(router.target)).to.equal(0);
      expect(await ethers.provider.getBalance(router.target)).to.equal(0);
    });

    it("takes the same total fee as claiming the same positions one at a time", async () => {
      const batchCtx = await loadFixture(deployFixture);
      const batch = await positionsWithFees(batchCtx, 3);
      const treasBefore1 = await batchCtx.weth.balanceOf(batchCtx.treasury.address);
      await (await batchCtx.router.connect(batchCtx.alice).collectFeesMany(batch.ids)).wait();
      const batched = (await batchCtx.weth.balanceOf(batchCtx.treasury.address)) - treasBefore1;

      // Same fixture, same swaps, same positions — claimed individually instead.
      const oneCtx = await loadFixture(deployFixture);
      const singles = await positionsWithFees(oneCtx, 3);
      const treasBefore2 = await oneCtx.weth.balanceOf(oneCtx.treasury.address);
      for (const id of singles.ids) await (await oneCtx.router.connect(oneCtx.alice).collectFees(id)).wait();
      const individually = (await oneCtx.weth.balanceOf(oneCtx.treasury.address)) - treasBefore2;

      expect(batched).to.be.greaterThan(0n);
      expect(batched).to.equal(individually);
    });

    it("is owner-only", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, bob, router } = ctx;
      const { ids } = await positionsWithFees(ctx, 2);
      await expect(router.connect(bob).collectFeesMany(ids)).to.be.revertedWithCustomError(router, "NotOwner");
      // a batch that is mostly the caller's still fails on the one that is not
      const mixed = [ids[0], ids[1]];
      await expect(router.connect(bob).collectFeesMany(mixed)).to.be.revertedWithCustomError(router, "NotOwner");
    });

    it("reverts BadPositionCount for 0 and for more than MAX_POSITIONS", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, router } = ctx;
      const { ids } = await positionsWithFees(ctx, 1);
      await expect(router.connect(alice).collectFeesMany([])).to.be.revertedWithCustomError(router, "BadPositionCount");
      const tooMany = Array.from({ length: 21 }, () => ids[0]);
      await expect(router.connect(alice).collectFeesMany(tooMany)).to.be.revertedWithCustomError(router, "BadPositionCount");
    });

    it("reverts NotWethPair when ANY id in the batch is not WETH-paired", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, npm, router, factory } = ctx;
      const { ids } = await positionsWithFees(ctx, 1); // one good, WETH-paired id

      // ...plus a position in a pool with no WETH side at all.
      const a = await (await ethers.getContractFactory("MockERC20")).deploy("A", "A");
      const b = await (await ethers.getContractFactory("MockERC20")).deploy("B", "B");
      const w0 = bp(a.target) < bp(b.target);
      const [t0, t1] = w0 ? [a.target, b.target] : [b.target, a.target];
      await factory.createPool(t0, t1, POOL_FEE);
      const pool = await ethers.getContractAtFromArtifact(PoolArtifact, await factory.getPool(t0, t1, POOL_FEE));
      await pool.initialize(SQRT_1_1);
      await a.mint(alice.address, 10n * E);
      await b.mint(alice.address, 10n * E);
      await a.connect(alice).approve(npm.target, ethers.MaxUint256);
      await b.connect(alice).approve(npm.target, ethers.MaxUint256);
      const params = {
        token0: t0, token1: t1, fee: POOL_FEE, tickLower: LOWER, tickUpper: UPPER,
        amount0Desired: 5n * E, amount1Desired: 5n * E, amount0Min: 0, amount1Min: 0,
        recipient: alice.address, deadline: await deadline(),
      };
      const ret = await npm.connect(alice).mint.staticCall(params);
      await npm.connect(alice).mint(params);

      // Fails loudly rather than silently skipping the unroutable position — the
      // frontend must filter to WETH-paired positions before calling.
      await expect(
        router.connect(alice).collectFeesMany([ids[0], ret[0] as bigint]),
      ).to.be.revertedWithCustomError(router, "NotWethPair");
    });

    it("fits a block at 8 and at MAX_POSITIONS (20)", async () => {
      const ctx = await loadFixture(deployFixture);
      const { alice, router } = ctx;
      const { ids } = await positionsWithFees(ctx, 20);

      const rc8 = await (await router.connect(alice).collectFeesMany(ids.slice(0, 8))).wait();
      const rc12 = await (await router.connect(alice).collectFeesMany(ids.slice(8))).wait();
      const blockLimit = (await ethers.provider.getBlock("latest"))!.gasLimit;
      console.log(`      collectFeesMany gas: 8 ids = ${rc8!.gasUsed}, 12 ids = ${rc12!.gasUsed}`);
      expect(rc8!.gasUsed).to.be.lessThan(blockLimit / 2n);
      expect(rc12!.gasUsed).to.be.lessThan(blockLimit / 2n);
    });
  });
});
