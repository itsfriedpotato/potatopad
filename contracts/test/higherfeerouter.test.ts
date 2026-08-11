import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, mine } from "@nomicfoundation/hardhat-network-helpers";

/**
 * HigherFeeRouter against the LIVE up. deployment on Robinhood Chain.
 *
 * Two things are being established here, and only the first is about arithmetic:
 *
 *   1. The fee is actually taken, in ETH, and bounded.
 *   2. Routing through this contract changes NOTHING about the market. The swap
 *      still lands in up.'s pool, moves its price, and pays the locked LP its
 *      fee, exactly as a direct router call would. If that stopped being true the
 *      pad would have quietly forked its own liquidity, which is the one outcome
 *      this whole design exists to avoid.
 *
 * Run with a fork:
 *   FORK_URL=https://rpc.mainnet.chain.robinhood.com npx hardhat test test/higherfeerouter.test.ts
 */

const UP = {
  clFactory: "0x1ac9dB4a2608ba45D6127B1737949b51Bb54B7F3",
  positionManager: "0x07F44c47743A2f36414A82b9F558ECFCf0EEdCEf",
  swapRouter: "0xC062b870E813fcA720f1e002c234369Ab3aB9415",
  weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
} as const;

const TICK_SPACING = 2000;
const START_FDV = ethers.parseEther("1.3");
const BOND_FDV = ethers.parseEther("23");
const ANTI_SNIPE_BLOCKS = 20n;
const FEE_BPS = 100n; // 1%

const POOL_ABI = [
  "function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,bool)",
  "function feeGrowthGlobal0X128() view returns (uint256)",
  "function feeGrowthGlobal1X128() view returns (uint256)",
];
const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn,address tokenOut,int24 tickSpacing,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)",
];
const QUOTER_ABI = [
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,int24 tickSpacing,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160,uint32,uint256)",
];

function created(pad: any, rc: any): { token: string; pool: string } {
  for (const log of rc.logs) {
    let parsed: any;
    try {
      parsed = pad.interface.parseLog(log);
    } catch {
      continue;
    }
    if (parsed?.name === "TokenCreated") {
      return { token: parsed.args.token as string, pool: parsed.args.pool as string };
    }
  }
  throw new Error("launch receipt carried no TokenCreated event");
}

const FORKED = !!process.env.FORK_URL;

describe("HigherFeeRouter (live up. fork)", function () {
  this.timeout(300_000);

  before(function () {
    if (!FORKED) {
      console.log(
        "\n    SKIPPED: set FORK_URL to a Robinhood Chain RPC to run the fee-router suite.\n",
      );
      this.skip();
    }
  });

  async function deployAll() {
    const [deployer, treasury, alice, bob] = await ethers.getSigners();

    // A real pad launch, so the pool under test is exactly the pool higher.fm
    // creates rather than a hand-made stand-in.
    const padNonce = await ethers.provider.getTransactionCount(deployer.address);
    const padAddress = ethers.getCreateAddress({ from: deployer.address, nonce: padNonce + 1 });
    const lockerAddress = ethers.getCreateAddress({ from: padAddress, nonce: 1 });
    const TOTAL_SUPPLY = ethers.parseEther("1000000000");

    const tokenFactory = await (await ethers.getContractFactory("HigherTokenFactory")).deploy(
      padAddress, UP.positionManager, lockerAddress, UP.weth, TOTAL_SUPPLY,
    );
    await tokenFactory.waitForDeployment();
    const pad = await (await ethers.getContractFactory("HigherCurvePad")).deploy(
      treasury.address, START_FDV, BOND_FDV, UP.clFactory, UP.positionManager,
      UP.weth, deployer.address, [],       await tokenFactory.getAddress(),
    );
    await pad.waitForDeployment();

    const feeRouter = await (await ethers.getContractFactory("HigherFeeRouter")).deploy(
      UP.swapRouter, UP.weth, treasury.address, FEE_BPS, deployer.address,
    );
    await feeRouter.waitForDeployment();

    const rc = await (
      await pad.createToken(
        "Higher", "HIGHER",
        { imageURI: "", website: "", twitter: "", telegram: "" },
        ethers.hexlify(ethers.randomBytes(32)),
      )
    ).wait();
    const { token, pool } = created(pad, rc!);

    return { deployer, treasury, alice, bob, pad, feeRouter, token, pool };
  }

  /** Buys through the fee router, quoting the POST-fee amount as a caller must. */
  async function buyVia(ctx: any, who: any, ethIn: bigint, slippageBps = 500n) {
    const [, swapIn] = await ctx.feeRouter.previewFee(ethIn);
    const quoter = new ethers.Contract(
      "0x03983AB2C057a2eac211ff01738a1e49ff325B49", QUOTER_ABI, ethers.provider,
    );
    const quoted = await quoter.quoteExactInputSingle.staticCall({
      tokenIn: UP.weth, tokenOut: ctx.token, amountIn: swapIn,
      tickSpacing: TICK_SPACING, sqrtPriceLimitX96: 0,
    });
    const minOut = (quoted[0] * (10_000n - slippageBps)) / 10_000n;
    const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
    return (ctx.feeRouter.connect(who) as any).buy(
      ctx.token, TICK_SPACING, minOut, deadline, who.address, { value: ethIn },
    );
  }

  describe("the fee", () => {
    it("takes exactly buyFeeBps of the ETH in, and pays it in ETH", async () => {
      const ctx = await loadFixture(deployAll);
      const ethIn = ethers.parseEther("0.5");
      const treasuryBefore = await ethers.provider.getBalance(ctx.treasury.address);

      await buyVia(ctx, ctx.alice, ethIn);

      const expectedFee = (ethIn * FEE_BPS) / 10_000n;
      expect(await ethers.provider.getBalance(ctx.treasury.address)).to.equal(
        treasuryBefore + expectedFee,
      );
      // In ETH, not in the launched token. The whole point of not using up.'s
      // sweepTokenWithFee is that the treasury never has to hold the memecoin.
      const erc20 = await ethers.getContractAt("PotatoToken", ctx.token);
      expect(await erc20.balanceOf(ctx.treasury.address)).to.equal(0n);
    });

    it("routes the REMAINDER, so the buyer is charged once and only once", async () => {
      const ctx = await loadFixture(deployAll);
      const ethIn = ethers.parseEther("0.4");
      const [fee, swapIn] = await ctx.feeRouter.previewFee(ethIn);
      expect(fee + swapIn).to.equal(ethIn);

      const erc20 = await ethers.getContractAt("PotatoToken", ctx.token);
      await buyVia(ctx, ctx.alice, ethIn);
      const got = await erc20.balanceOf(ctx.alice.address);

      // What Alice received must match a DIRECT swap of the post-fee amount, to
      // the wei. Any gap would mean the router is skimming somewhere else too.
      const direct = await loadFixture(deployAll);
      const router = new ethers.Contract(UP.swapRouter, ROUTER_ABI, direct.bob);
      const wethC = await ethers.getContractAt(
        ["function deposit() payable", "function approve(address,uint256) returns (bool)"] as any,
        UP.weth, direct.bob,
      );
      await (wethC as any).deposit({ value: swapIn });
      await (wethC as any).approve(UP.swapRouter, swapIn);
      await (router as any).exactInputSingle({
        tokenIn: UP.weth, tokenOut: direct.token, tickSpacing: TICK_SPACING,
        recipient: direct.bob.address,
        deadline: (await ethers.provider.getBlock("latest"))!.timestamp + 600,
        amountIn: swapIn, amountOutMinimum: 0, sqrtPriceLimitX96: 0,
      });
      const directErc20 = await ethers.getContractAt("PotatoToken", direct.token);
      expect(got).to.equal(await directErc20.balanceOf(direct.bob.address));
    });

    it("is bounded by MAX_FEE_BPS, which the owner cannot raise", async () => {
      const ctx = await loadFixture(deployAll);
      const max = await ctx.feeRouter.MAX_FEE_BPS();
      await expect(ctx.feeRouter.setBuyFeeBps(max + 1n)).to.be.revertedWithCustomError(
        ctx.feeRouter, "FeeTooHigh",
      );
      await expect(ctx.feeRouter.setBuyFeeBps(max)).to.not.be.reverted;
      expect(await ctx.feeRouter.buyFeeBps()).to.equal(max);
      // 3%, stated in code rather than in a settable variable.
      expect(max).to.equal(300n);
    });

    it("is settable to zero, making the router a pure pass-through", async () => {
      const ctx = await loadFixture(deployAll);
      await ctx.feeRouter.setBuyFeeBps(0);
      const treasuryBefore = await ethers.provider.getBalance(ctx.treasury.address);
      const [fee, swapIn] = await ctx.feeRouter.previewFee(ethers.parseEther("1"));
      expect(fee).to.equal(0n);
      expect(swapIn).to.equal(ethers.parseEther("1"));

      await buyVia(ctx, ctx.alice, ethers.parseEther("0.3"));
      expect(await ethers.provider.getBalance(ctx.treasury.address)).to.equal(treasuryBefore);
    });

    it("only the owner can move the fee or the recipient", async () => {
      const ctx = await loadFixture(deployAll);
      await expect(
        (ctx.feeRouter.connect(ctx.alice) as any).setBuyFeeBps(50),
      ).to.be.revertedWithCustomError(ctx.feeRouter, "OnlyOwner");
      await expect(
        (ctx.feeRouter.connect(ctx.alice) as any).setFeeRecipient(ctx.alice.address),
      ).to.be.revertedWithCustomError(ctx.feeRouter, "OnlyOwner");
    });
  });

  describe("it does not fork the market", () => {
    it("the swap lands in up.'s pool: price moves and the locked LP earns", async () => {
      const ctx = await loadFixture(deployAll);
      const pool = new ethers.Contract(ctx.pool, POOL_ABI, ethers.provider);

      const tickBefore = (await pool.slot0())[1];
      const wethIsToken0 = UP.weth.toLowerCase() < ctx.token.toLowerCase();
      const growthBefore = wethIsToken0
        ? await pool.feeGrowthGlobal0X128()
        : await pool.feeGrowthGlobal1X128();

      await buyVia(ctx, ctx.alice, ethers.parseEther("0.5"));

      // Same pool, same price curve. Routing through our contract is invisible to
      // the market: liquidity is not split, and the locked position still collects.
      expect((await pool.slot0())[1]).to.not.equal(tickBefore);
      const growthAfter = wethIsToken0
        ? await pool.feeGrowthGlobal0X128()
        : await pool.feeGrowthGlobal1X128();
      expect(growthAfter, "the locked LP must still earn from a routed buy").to.be.gt(growthBefore);
    });

  });

  describe("a fee recipient that cannot receive ETH", () => {
    // The failure this guards against is mundane and permanent: point the fee at a
    // multisig or any contract without a payable fallback and, under a naive
    // implementation, EVERY buy through the router starts reverting. The fee is
    // ours; the trading is not, and it must not be collateral.
    it("does not brick buys; the fee is parked and claimable instead", async () => {
      const ctx = await loadFixture(deployAll);
      const bad = await (await ethers.getContractFactory("RejectingRecipient")).deploy();
      await bad.waitForDeployment();
      await ctx.feeRouter.setFeeRecipient(await bad.getAddress());

      const erc20 = await ethers.getContractAt("PotatoToken", ctx.token);
      const ethIn = ethers.parseEther("0.4");

      // The buy still goes through, and the buyer still gets their tokens.
      await expect(buyVia(ctx, ctx.alice, ethIn)).to.not.be.reverted;
      expect(await erc20.balanceOf(ctx.alice.address)).to.be.gt(0n);

      // The fee is not lost, just parked.
      const expectedFee = (ethIn * FEE_BPS) / 10_000n;
      expect(await ctx.feeRouter.claimableFees(await bad.getAddress())).to.equal(expectedFee);
      expect(await ctx.feeRouter.totalParkedFees()).to.equal(expectedFee);
      expect(await ethers.provider.getBalance(await ctx.feeRouter.getAddress())).to.equal(expectedFee);
    });

    it("parked fees are protected: no one else can take them, and no sweep reaches them", async () => {
      // NOTE the limitation this pins down rather than solves. A fee parked under
      // an address that can NEVER receive ETH is stuck: `claimFees` is a raw ETH
      // send that will always fail for it, and `sweepStuckEth` is deliberately
      // bounded away from parked balances. Only reachable by pointing
      // `feeRecipient` at such an address in the first place, which is an
      // operational mistake, but there is no admin recovery once made. Fixing it
      // would mean an owner power to move funds credited to someone else, which is
      // a worse trade than the risk it removes.
      const ctx = await loadFixture(deployAll);
      const bad = await (await ethers.getContractFactory("RejectingRecipient")).deploy();
      await bad.waitForDeployment();
      await ctx.feeRouter.setFeeRecipient(await bad.getAddress());
      await buyVia(ctx, ctx.alice, ethers.parseEther("0.4"));

      // Nobody else can take them.
      await expect(
        (ctx.feeRouter.connect(ctx.alice) as any).claimFees(),
      ).to.be.revertedWithCustomError(ctx.feeRouter, "NothingToClaim");

      // And a sweep cannot reach money that is owed.
      await expect(ctx.feeRouter.sweepStuckEth()).to.be.revertedWithCustomError(
        ctx.feeRouter, "NothingToClaim",
      );
    });
  });

  describe("safety", () => {
    it("takes no custody: no token or ETH is left in the router", async () => {
      const ctx = await loadFixture(deployAll);
      await buyVia(ctx, ctx.alice, ethers.parseEther("0.5"));
      const erc20 = await ethers.getContractAt("PotatoToken", ctx.token);
      const addr = await ctx.feeRouter.getAddress();
      expect(await erc20.balanceOf(addr)).to.equal(0n);
      expect(await ethers.provider.getBalance(addr)).to.equal(0n);
    });

    it("honours amountOutMinimum against the POST-fee swap", async () => {
      const ctx = await loadFixture(deployAll);
      const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
      const ethIn = ethers.parseEther("0.3");
      const [, swapIn] = await ctx.feeRouter.previewFee(ethIn);

      // A minimum quoted against the GROSS amount is unreachable once the fee is
      // taken, so the buy must revert rather than silently deliver less. This is
      // the integration trap: a caller that forgets previewFee sees every buy fail.
      const quoter = new ethers.Contract(
        "0x03983AB2C057a2eac211ff01738a1e49ff325B49", QUOTER_ABI, ethers.provider,
      );
      const grossQuote = await quoter.quoteExactInputSingle.staticCall({
        tokenIn: UP.weth, tokenOut: ctx.token, amountIn: ethIn,
        tickSpacing: TICK_SPACING, sqrtPriceLimitX96: 0,
      });
      await expect(
        (ctx.feeRouter.connect(ctx.alice) as any).buy(
          ctx.token, TICK_SPACING, grossQuote[0], deadline, ctx.alice.address, { value: ethIn },
        ),
      ).to.be.reverted;

      // The same buy with a minimum quoted against `swapIn` succeeds.
      const netQuote = await quoter.quoteExactInputSingle.staticCall({
        tokenIn: UP.weth, tokenOut: ctx.token, amountIn: swapIn,
        tickSpacing: TICK_SPACING, sqrtPriceLimitX96: 0,
      });
      await expect(
        (ctx.feeRouter.connect(ctx.alice) as any).buy(
          ctx.token, TICK_SPACING, netQuote[0], deadline, ctx.alice.address, { value: ethIn },
        ),
      ).to.not.be.reverted;
    });

    it("exposes no way to redirect a swap: the router and WETH are frozen", async () => {
      const ctx = await loadFixture(deployAll);
      const names = ctx.feeRouter.interface.fragments
        .filter((f: any) => f.type === "function")
        .map((f: any) => f.name)
        .sort();

      // The ceiling on a compromised owner key is the point of this assertion.
      // `upRouter` and `weth` are immutable, so the only destination a buyer's ETH
      // can reach is up.'s router and, from there, up.'s pool. If a setter for
      // either ever appears, a compromised key could point buys at an attacker's
      // contract and drain every trade, which is a categorically worse failure
      // than anything else in this contract.
      expect(names).to.not.include("setUpRouter");
      expect(names).to.not.include("setWeth");
      expect(names).to.not.include("setRouter");

      // The complete set of state-changing functions. Anything new here is a
      // deliberate expansion of admin power and should fail this test until the
      // list is updated on purpose.
      const mutators = ctx.feeRouter.interface.fragments
        .filter((f: any) => f.type === "function" && f.stateMutability !== "view" && f.stateMutability !== "pure")
        .map((f: any) => f.name)
        .sort();
      expect(mutators).to.deep.equal([
        "buy",
        "claimFees",
        "setBuyFeeBps",
        "setFeeRecipient",
        "sweepStuckEth",
        "transferOwnership",
      ]);
    });

    it("a compromised owner cannot reach a buyer's tokens or a parked fee", async () => {
      const ctx = await loadFixture(deployAll);
      const bad = await (await ethers.getContractFactory("RejectingRecipient")).deploy();
      await bad.waitForDeployment();
      await ctx.feeRouter.setFeeRecipient(await bad.getAddress());
      await buyVia(ctx, ctx.alice, ethers.parseEther("0.4"));

      const erc20 = await ethers.getContractAt("PotatoToken", ctx.token);
      const aliceTokens = await erc20.balanceOf(ctx.alice.address);
      const parked = await ctx.feeRouter.totalParkedFees();
      expect(aliceTokens).to.be.gt(0n);
      expect(parked).to.be.gt(0n);

      // Point the fee at the owner and sweep: neither reaches Alice's tokens nor
      // the fee already credited to the previous recipient.
      await ctx.feeRouter.setFeeRecipient(ctx.deployer.address);
      await expect(ctx.feeRouter.sweepStuckEth()).to.be.revertedWithCustomError(
        ctx.feeRouter, "NothingToClaim",
      );
      expect(await erc20.balanceOf(ctx.alice.address)).to.equal(aliceTokens);
      expect(await ctx.feeRouter.totalParkedFees()).to.equal(parked);
    });

    it("rejects a zero-value buy and stray ETH", async () => {
      const ctx = await loadFixture(deployAll);
      const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
      await expect(
        (ctx.feeRouter.connect(ctx.alice) as any).buy(
          ctx.token, TICK_SPACING, 0, deadline, ctx.alice.address, { value: 0 },
        ),
      ).to.be.revertedWithCustomError(ctx.feeRouter, "NothingIn");

      await expect(
        ctx.alice.sendTransaction({
          to: await ctx.feeRouter.getAddress(),
          value: ethers.parseEther("1"),
        }),
      ).to.be.reverted;
    });
  });
});
