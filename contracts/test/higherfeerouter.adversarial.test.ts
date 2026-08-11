import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";

/**
 * ADVERSARIAL suite for HigherFeeRouter, against the LIVE up. deployment.
 *
 * The central claim under test: up.'s SwapRouter ends every entrypoint with
 * `refundETH()`, which sends its ENTIRE ETH balance to `msg.sender`. When a swap
 * does not consume the full input (the pool's liquidity runs out inside the
 * band), that unspent ETH is refunded to whoever called the router. Calling the
 * router directly, that is the buyer. Calling it through HigherFeeRouter, that is
 * HigherFeeRouter -- which accepts it in `receive()` and never forwards it on.
 *
 * Run with a fork:
 *   FORK_URL=https://rpc.mainnet.chain.robinhood.com npx hardhat test test/higherfeerouter.adversarial.test.ts
 */

const UP = {
  clFactory: "0x1ac9dB4a2608ba45D6127B1737949b51Bb54B7F3",
  positionManager: "0x07F44c47743A2f36414A82b9F558ECFCf0EEdCEf",
  swapRouter: "0xC062b870E813fcA720f1e002c234369Ab3aB9415",
  weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
} as const;

const TICK_SPACING = 2000;
const FEE_BPS = 100n; // 1%
const SQRT_1_1 = 79228162514264337593543950336n; // 2^96 -> tick 0, price 1:1

const FACTORY_ABI = [
  "function createPool(address tokenA,address tokenB,int24 tickSpacing,uint160 sqrtPriceX96) returns (address)",
  "function getPool(address,address,int24) view returns (address)",
];
const NPM_ABI = [
  "function mint((address token0,address token1,int24 tickSpacing,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline,uint160 sqrtPriceX96)) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)",
];
const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn,address tokenOut,int24 tickSpacing,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)",
];

const FORKED = !!process.env.FORK_URL;

/** Gas actually burned by a sent tx, so ETH deltas can be attributed exactly. */
async function gasCost(tx: any): Promise<bigint> {
  const rc = await tx.wait();
  return BigInt(rc.gasUsed) * BigInt(rc.gasPrice ?? 0n);
}

describe("HigherFeeRouter - adversarial (live up. fork)", function () {
  this.timeout(600_000);

  before(function () {
    if (!FORKED) {
      console.log("\n    SKIPPED: set FORK_URL to a Robinhood Chain RPC.\n");
      this.skip();
    }
  });

  /**
   * A pool with a FINITE band of liquidity, which is what every real pad pool is:
   * {PotatoPad} mints across [tickFloor, tickCeil] (top ~530 ETH FDV), and any
   * third-party concentrated position is narrower still. Once price walks off the
   * edge of the band there is nothing left to buy and the swap partially fills.
   *
   * WETH sorts as token0 here (its address begins 0x0B), so buying the token is
   * zeroForOne and price walks DOWN; the band therefore sits below the opening
   * tick and is single-sided in the token.
   */
  async function deployAll() {
    const [deployer, treasury, alice, bob] = await ethers.getSigners();

    const factory = new ethers.Contract(UP.clFactory, FACTORY_ABI, deployer);
    const npm = new ethers.Contract(UP.positionManager, NPM_ABI, deployer);

    const feeRouter = await (
      await ethers.getContractFactory("HigherFeeRouter")
    ).deploy(UP.swapRouter, UP.weth, treasury.address, FEE_BPS, deployer.address);
    await feeRouter.waitForDeployment();

    /** One banded pool + its token. Two are made: one per swap path. */
    async function bandedPool() {
      let token: any;
      for (let i = 0; i < 60; i++) {
        token = await (await ethers.getContractFactory("MockERC20")).deploy("Mock", "MOCK");
        await token.waitForDeployment();
        if (BigInt(UP.weth) < BigInt(await token.getAddress())) break;
        token = undefined;
      }
      if (!token) throw new Error("could not grind a token sorting above WETH");
      const tokenAddr = await token.getAddress();

      await (await factory.createPool(UP.weth, tokenAddr, TICK_SPACING, SQRT_1_1)).wait();

      // Single-sided in the token across exactly one tick spacing below the open.
      // ~1e18 tokens in a 2000-tick band absorbs ~1.1 ETH before it is exhausted.
      const bandTokens = ethers.parseEther("1");
      await (await token.mint(deployer.address, bandTokens)).wait();
      await (await token.approve(UP.positionManager, bandTokens)).wait();
      await (
        await npm.mint({
          token0: UP.weth,
          token1: tokenAddr,
          tickSpacing: TICK_SPACING,
          tickLower: -TICK_SPACING,
          tickUpper: 0,
          amount0Desired: 0,
          amount1Desired: bandTokens,
          amount0Min: 0,
          amount1Min: 0,
          recipient: deployer.address,
          deadline: (await ethers.provider.getBlock("latest"))!.timestamp + 600,
          sqrtPriceX96: 0,
        })
      ).wait();

      return { token, tokenAddr, bandTokens };
    }

    const routed = await bandedPool();
    const direct = await bandedPool();

    return { deployer, treasury, alice, bob, feeRouter, routed, direct };
  }

  describe("unspent input ETH", () => {
    it("a partially-filled buy refunds the buyer, and bills only what traded", async () => {
      const ctx = await loadFixture(deployAll);
      const feeRouterAddr = await ctx.feeRouter.getAddress();
      const ethIn = ethers.parseEther("5"); // the band absorbs only ~1.1 ETH
      const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;

      const before = await ethers.provider.getBalance(ctx.alice.address);
      const tx = await (ctx.feeRouter.connect(ctx.alice) as any).buy(
        ctx.routed.tokenAddr,
        TICK_SPACING,
        0,
        deadline,
        ctx.alice.address,
        { value: ethIn },
      );
      const gas = await gasCost(tx);
      const after = await ethers.provider.getBalance(ctx.alice.address);

      // Alice is out ONLY what the pool absorbed plus the fee on that amount.
      // Before the fix she was out the full 5 ETH and the remainder sat in this
      // contract, unaccounted and sweepable to the treasury. Calling up.'s router
      // directly has always refunded the caller, so leaving this unfixed made
      // routing through here strictly worse than not using it.
      const paid = before - after - gas;
      expect(paid).to.be.lt(ethIn);
      expect(paid).to.be.lt(ethers.parseEther("1.3"));

      // The band was exhausted: she holds essentially the whole 1e18 of it.
      const got = await ctx.routed.token.balanceOf(ctx.alice.address);
      expect(got).to.be.gt(ctx.routed.bandTokens - ctx.routed.bandTokens / 100n);

      // Nothing is left behind for anyone to sweep.
      const stranded = await ethers.provider.getBalance(feeRouterAddr);
      console.log(
        `      buyer attached ${ethers.formatEther(ethIn)} ETH, paid ` +
          `${ethers.formatEther(paid)} ETH, router kept ${ethers.formatEther(stranded)} ETH`,
      );
      expect(stranded).to.equal(0n);
      expect(await ctx.feeRouter.totalParkedFees()).to.equal(0n);

      // The event tells the whole story, so a partial fill is visible downstream
      // instead of looking like a full 5 ETH trade.
      const rc = await tx.wait();
      const bought = rc.logs
        .map((l: any) => {
          try {
            return ctx.feeRouter.interface.parseLog(l);
          } catch {
            return null;
          }
        })
        .find((p: any) => p?.name === "Bought");
      expect(bought.args.ethIn).to.equal(ethIn);
      expect(bought.args.refunded).to.be.gt(0n);
      // The identity the accounting rests on.
      expect(bought.args.ethSpent + bought.args.feePaid + bought.args.refunded).to.equal(ethIn);
      // And the fee really is charged on what traded, not on what was offered.
      expect(bought.args.feePaid).to.equal((bought.args.ethSpent * FEE_BPS) / 10_000n);
    });

    it("CONTROL: the same partial fill called DIRECTLY refunds the buyer", async () => {
      const ctx = await loadFixture(deployAll);
      const router = new ethers.Contract(UP.swapRouter, ROUTER_ABI, ctx.bob);
      const ethIn = ethers.parseEther("5");

      const before = await ethers.provider.getBalance(ctx.bob.address);
      const tx = await (router as any).exactInputSingle(
        {
          tokenIn: UP.weth,
          tokenOut: ctx.direct.tokenAddr,
          tickSpacing: TICK_SPACING,
          recipient: ctx.bob.address,
          deadline: (await ethers.provider.getBlock("latest"))!.timestamp + 600,
          amountIn: ethIn,
          amountOutMinimum: 0,
          sqrtPriceLimitX96: 0,
        },
        { value: ethIn },
      );
      const gas = await gasCost(tx);
      const after = await ethers.provider.getBalance(ctx.bob.address);

      // up. gave the unspent ETH back. Bob paid only what the pool actually took.
      const paid = before - after - gas;
      console.log(`      direct call paid ${ethers.formatEther(paid)} ETH of 5`);
      expect(paid).to.be.lt(ethers.parseEther("2"));
      expect(await ethers.provider.getBalance(UP.swapRouter)).to.equal(0n);
    });

    it("a FULLY exhausted pool reverts instead, so the loss ceiling is <100%", async () => {
      const ctx = await loadFixture(deployAll);
      const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
      const buy = (v: bigint) =>
        (ctx.feeRouter.connect(ctx.alice) as any).buy(
          ctx.routed.tokenAddr,
          TICK_SPACING,
          0,
          deadline,
          ctx.alice.address,
          { value: v },
        );

      await buy(ethers.parseEther("5")); // walks price to the edge of the band
      // With nothing left to fill, the pool's own price-limit check rejects the
      // swap rather than taking the ETH and returning zero tokens. So the buyer
      // can lose an arbitrary FRACTION of the input but never all of it.
      await expect(buy(ethers.parseEther("1"))).to.be.reverted;
    });

    it("leaves nothing for the owner to sweep after a partial fill", async () => {
      const ctx = await loadFixture(deployAll);
      const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
      await (ctx.feeRouter.connect(ctx.alice) as any).buy(
        ctx.routed.tokenAddr,
        TICK_SPACING,
        0,
        deadline,
        ctx.alice.address,
        { value: ethers.parseEther("5") },
      );

      // The refund already went back to Alice, so the sweep has no target. This
      // is the assertion that would have caught the original bug: previously the
      // owner could move a buyer's unspent ETH to the treasury with one call.
      expect(await ethers.provider.getBalance(await ctx.feeRouter.getAddress())).to.equal(0n);
      await expect(ctx.feeRouter.sweepStuckEth()).to.be.revertedWithCustomError(
        ctx.feeRouter,
        "NothingToClaim",
      );
    });
  });

  describe("sweepStuckEth vs the parking mechanism", () => {
    it("a rejecting feeRecipient parks only the FEE; the buyer is still refunded", async () => {
      const ctx = await loadFixture(deployAll);
      const bad = await (await ethers.getContractFactory("RejectingRecipient")).deploy();
      await bad.waitForDeployment();
      await (await ctx.feeRouter.setFeeRecipient(await bad.getAddress())).wait();

      const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
      await (ctx.feeRouter.connect(ctx.alice) as any).buy(
        ctx.routed.tokenAddr,
        TICK_SPACING,
        0,
        deadline,
        ctx.alice.address,
        { value: ethers.parseEther("5") },
      );

      // A broken recipient costs the TREASURY its fee, never the buyer their
      // refund. The contract holds exactly the parked fee and not one wei more,
      // so there is no "stuck" balance for a sweep to reach.
      const bal = await ethers.provider.getBalance(await ctx.feeRouter.getAddress());
      const parked = await ctx.feeRouter.totalParkedFees();
      expect(parked).to.be.gt(0n);
      expect(bal).to.equal(parked);
      await expect(ctx.feeRouter.sweepStuckEth()).to.be.revertedWithCustomError(
        ctx.feeRouter,
        "NothingToClaim",
      );
    });

    it("with balance == totalParkedFees the bound is correct (no underflow, no over-take)", async () => {
      // This is the ZERO case, and it is the only case higherfeerouter.test.ts:306
      // covers when it asserts NothingToClaim and reads it as "a sweep cannot reach
      // money that is owed". The non-zero case is the test above.
      const ctx = await loadFixture(deployAll);
      const bad = await (await ethers.getContractFactory("RejectingRecipient")).deploy();
      await bad.waitForDeployment();
      await (await ctx.feeRouter.setFeeRecipient(await bad.getAddress())).wait();
      const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;

      // A buy small enough to fill completely: no refund, so balance == parked.
      await (ctx.feeRouter.connect(ctx.alice) as any).buy(
        ctx.routed.tokenAddr,
        TICK_SPACING,
        0,
        deadline,
        ctx.alice.address,
        { value: ethers.parseEther("0.1") },
      );
      const addr = await ctx.feeRouter.getAddress();
      expect(await ethers.provider.getBalance(addr)).to.equal(
        await ctx.feeRouter.totalParkedFees(),
      );
      await expect(ctx.feeRouter.sweepStuckEth()).to.be.revertedWithCustomError(
        ctx.feeRouter,
        "NothingToClaim",
      );
      // The bound itself is correct (no underflow, no over-take); it is only the
      // test that proves less than it claims.
    });
  });

  describe("baseline", () => {
    // NOT a reentrancy test. Re-entry was analysed, not exercised: nonReentrant is
    // shared across buy/claimFees, sweepStuckEth is onlyOwner, and a malicious
    // token that re-enters up.'s SwapRouter.refundETH() during the output transfer
    // reverts the whole call because pay() then falls through to
    // safeTransferFrom(WETH9, HigherFeeRouter, ...) with no balance and no
    // allowance. This only establishes that a buy inside the band fully fills,
    // which the balance == totalParkedFees case above depends on.
    it("a buy inside the band fills completely and strands nothing", async () => {
      const ctx = await loadFixture(deployAll);
      const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
      await expect(
        (ctx.feeRouter.connect(ctx.alice) as any).buy(
          ctx.routed.tokenAddr,
          TICK_SPACING,
          0,
          deadline,
          ctx.alice.address,
          { value: ethers.parseEther("0.1") },
        ),
      ).to.not.be.reverted;
      expect(await ethers.provider.getBalance(await ctx.feeRouter.getAddress())).to.equal(0n);
    });
  });
});
