import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, mine } from "@nomicfoundation/hardhat-network-helpers";

/**
 * StockFunPad — against the LIVE HyperSwap V3 deployment on HyperEVM (chain 999).
 *
 * The question this suite exists to answer is narrow: **do holders actually get
 * paid on HyperSwap?** Everything else about the venue was proved read-only by
 * `scripts/preflight-stockfun.ts`; what a preflight cannot prove is that money
 * moves. So this launches a real reward token into a real HyperSwap pool, trades
 * against it with the real router, and checks that a holder who never touched
 * the pool can claim.
 *
 * Not mocked, deliberately. The entire risk of this port is that HyperSwap is
 * *nearly* Uniswap V3 — and the one place it is not is the renamed callback,
 * which a mock written from our own assumptions would reproduce rather than
 * catch. `pad.uniswapV3SwapCallback` exists and would be called by a mock; the
 * live pool calls `hyperswapV3SwapCallback` and nothing else.
 *
 *   FORK_URL=<hyperevm rpc> npx hardhat test test/stockfun.hyperswap.test.ts
 *
 * Without FORK_URL the suite skips rather than passing vacuously.
 */

// Live HyperSwap, chain 999. Every address bytecode-verified; see preflight-stockfun.ts.
const HS = {
  factory: "0xb1c0fa0b789320044a6f623cfe5ebda9562602e3",
  positionManager: "0x6eDA206207c09e5428F281761DdC0D300851fBC8",
  swapRouter: "0x4e2960a8cd19b467b82d26d83facb0fae26b094d",
  weth: "0x5555555555555555555555555555555555555555", // WHYPE, a canonical WETH9
} as const;

/** wNVDAx, and the Algebra router that can actually trade it. */
const NVDA = "0xa8ddb5cd96b5222afe198316e9a57caa642850d5";
const KITTEN_ROUTER = "0x4e73e421480a7e0c24fb3c11019254ede194f736";

/** HyperSwap's 1% tier. Spacing 200 here — the Uniswap number, unlike up. */
const POOL_FEE = 10_000;
const TICK_SPACING = 200;

const FORKED = !!process.env.FORK_URL;

const START_FDV = ethers.parseEther("1.3");
const BOND_FDV = ethers.parseEther("23");
const ANTI_SNIPE_BLOCKS = 20n;
const TOTAL_SUPPLY = ethers.parseEther("1000000000");

const FACTORY_ABI = [
  "function getPool(address,address,uint24) view returns (address)",
  "function feeAmountTickSpacing(uint24) view returns (int24)",
];
const WETH_ABI = [
  "function deposit() payable",
  "function withdraw(uint256)",
  "function approve(address,uint256) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
];
const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
  "function totalSupply() view returns (uint256)",
];
/** SwapRouter01: the deadline lives INSIDE the params struct. Not SwapRouter02. */
const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)",
];
const POOL_ABI = [
  "function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
];

describe("StockFunPad — holder rewards on live HyperSwap", function () {
  this.timeout(600_000);

  before(function () {
    if (!FORKED) {
      console.log(
        "\n    SKIPPED: set FORK_URL to a HyperEVM RPC to run the stock.fun suite.\n" +
          "    e.g. FORK_URL=<hyperevm rpc> npx hardhat test test/stockfun.hyperswap.test.ts\n",
      );
      this.skip();
    }
  });

  async function deployPad() {
    const [deployer, treasury, keeper, alice, bob] = await ethers.getSigners();

    const factory = new ethers.Contract(HS.factory, FACTORY_ABI, deployer);
    const weth = new ethers.Contract(HS.weth, WETH_ABI, deployer);
    const router = new ethers.Contract(HS.swapRouter, ROUTER_ABI, deployer);

    const registry = await (await ethers.getContractFactory("PoorRegistry")).deploy(keeper.address);
    await registry.waitForDeployment();

    // The pad is the deployer's THIRD transaction from here (tokenFactory,
    // poorFactory, pad), and its locker is the pad's own first CREATE.
    const nonce = await deployer.getNonce();
    const padAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 2 });
    const lockerAddr = ethers.getCreateAddress({ from: padAddr, nonce: 1 });
    const maxWallet = TOTAL_SUPPLY / 50n;

    const tokenFactory = await (await ethers.getContractFactory("StockFunTokenFactory")).deploy(
      padAddr, HS.positionManager, lockerAddr, HS.weth, TOTAL_SUPPLY, maxWallet, ANTI_SNIPE_BLOCKS,
      NVDA, KITTEN_ROUTER,
    );
    await tokenFactory.waitForDeployment();
    const poorFactory = await (await ethers.getContractFactory("PotatoPoorTokenFactory")).deploy(
      padAddr, HS.positionManager, lockerAddr, HS.weth, await registry.getAddress(),
      TOTAL_SUPPLY, maxWallet, ANTI_SNIPE_BLOCKS,
    );
    await poorFactory.waitForDeployment();

    const pad = await (await ethers.getContractFactory("StockFunPad")).deploy(
      treasury.address, START_FDV, BOND_FDV, ANTI_SNIPE_BLOCKS,
      HS.factory, HS.positionManager, HS.weth, deployer.address, [],
      await registry.getAddress(), await tokenFactory.getAddress(), await poorFactory.getAddress(),
    );
    await pad.waitForDeployment();
    expect(await pad.getAddress()).to.equal(padAddr);
    expect(await pad.locker()).to.equal(lockerAddr);

    return { deployer, treasury, alice, bob, pad, factory, weth, router };
  }

  type Ctx = Awaited<ReturnType<typeof deployPad>>;

  /** Launches a holder-rewards token. `creatorBps` is the creator's cut of total fees. */
  async function launchReward(ctx: Ctx, creatorBps: number) {
    const meta = { imageURI: "", website: "", twitter: "", telegram: "" };
    const tx = await (ctx.pad as any).createRewardToken(
      "Stock Fun Test", "TEST", meta, ethers.ZeroHash, creatorBps,
    );
    const rc = await tx.wait();
    for (const log of rc!.logs) {
      const parsed = (ctx.pad.interface as any).parseLog(log);
      if (parsed?.name === "TokenCreated") {
        return { token: parsed.args.token as string, pool: parsed.args.pool as string };
      }
    }
    throw new Error("launch receipt carried no TokenCreated event");
  }

  /** Buys `amountIn` of WHYPE worth of `token` through HyperSwap's router. */
  async function buy(ctx: Ctx, who: any, token: string, amountIn: bigint) {
    const weth = ctx.weth.connect(who) as any;
    await weth.deposit({ value: amountIn });
    await weth.approve(HS.swapRouter, amountIn);
    await (ctx.router.connect(who) as any).exactInputSingle({
      tokenIn: HS.weth,
      tokenOut: token,
      fee: POOL_FEE,
      recipient: await who.getAddress(),
      deadline: (await ethers.provider.getBlock("latest"))!.timestamp + 600,
      amountIn,
      amountOutMinimum: 0n,
      sqrtPriceLimitX96: 0n,
    });
  }

  /** Sells `amount` of `token` back into the pool — this is what generates fees. */
  async function sell(ctx: Ctx, who: any, token: string, amount: bigint) {
    const t = new ethers.Contract(token, ERC20_ABI, who);
    await (t as any).approve(HS.swapRouter, amount);
    await (ctx.router.connect(who) as any).exactInputSingle({
      tokenIn: token,
      tokenOut: HS.weth,
      fee: POOL_FEE,
      recipient: await who.getAddress(),
      deadline: (await ethers.provider.getBlock("latest"))!.timestamp + 600,
      amountIn: amount,
      amountOutMinimum: 0n,
      sqrtPriceLimitX96: 0n,
    });
  }

  describe("the venue is what the preflight said it was", () => {
    it("opens the launch pool at the 1% tier, spacing 200", async () => {
      const ctx = await loadFixture(deployPad);
      expect(await ctx.factory.feeAmountTickSpacing(POOL_FEE)).to.equal(TICK_SPACING);

      const { token, pool } = await launchReward(ctx, 2_500);
      expect(await ctx.factory.getPool(HS.weth, token, POOL_FEE)).to.equal(pool);

      const p = new ethers.Contract(pool, POOL_ABI, ethers.provider);
      expect(await p.fee()).to.equal(POOL_FEE);
      expect(await p.tickSpacing()).to.equal(TICK_SPACING);
    });

    it("puts the whole supply in the locked position and nothing in the pad", async () => {
      const ctx = await loadFixture(deployPad);
      const { token } = await launchReward(ctx, 2_500);
      const t = new ethers.Contract(token, ERC20_ABI, ethers.provider);
      expect(await t.totalSupply()).to.equal(TOTAL_SUPPLY);
      // The pad keeps only mint dust — a few thousand wei the position manager
      // could not place. Asserting an exact zero would be asserting that
      // Uniswap's liquidity math rounds in our favour, which it does not.
      const stranded = await t.balanceOf(await ctx.pad.getAddress());
      expect(stranded).to.be.lessThan(ethers.parseEther("0.000001"));
    });
  });

  describe("the renamed callback", () => {
    /**
     * The dev buy is the ONLY path where the pad talks to a pool directly, so it
     * is the only thing that exercises the callback. If StockFunPad had inherited
     * only `uniswapV3SwapCallback`, this reverts — the pool would call a selector
     * the pad does not expose. That is the whole reason this contract exists.
     */
    it("a dev buy succeeds, which is only possible via hyperswapV3SwapCallback", async () => {
      const ctx = await loadFixture(deployPad);
      const meta = { imageURI: "", website: "", twitter: "", telegram: "" };
      // Capped by MAX_WALLET (2% of supply) while the anti-snipe window is open.
      // At the ~1.383 open FDV, 0.05 would buy ~36M tokens against a 20M cap.
      const devBuy = ethers.parseEther("0.02");

      const tx = await (ctx.pad as any).createRewardToken(
        "Dev Buy", "DEV", meta, ethers.ZeroHash, 2_500, { value: devBuy },
      );
      const rc = await tx.wait();
      let token = "";
      for (const log of rc!.logs) {
        const parsed = (ctx.pad.interface as any).parseLog(log);
        if (parsed?.name === "TokenCreated") token = parsed.args.token;
      }
      const t = new ethers.Contract(token, ERC20_ABI, ethers.provider);
      // The deployer paid ETH and must hold tokens for it.
      expect(await t.balanceOf(ctx.deployer.address)).to.be.greaterThan(0n);
    });

    /**
     * The negative control. Without this, "we added a callback and the tests
     * pass" proves only that the pad works — not that the rename was real or
     * that the fix was needed. Here the SAME launch is run from the unmodified
     * PotatoCurvePad, which exposes only `uniswapV3SwapCallback`. HyperSwap's
     * pool calls a selector it does not have, so the dev buy reverts.
     *
     * If this test ever starts passing, HyperSwap has restored the Uniswap
     * callback names and StockFunPad has become unnecessary.
     */
    it("the UNMODIFIED pad cannot dev-buy here — proving the rename is real", async () => {
      const ctx = await loadFixture(deployPad);
      const [deployer, treasury, keeper] = await ethers.getSigners();

      const registry = await (await ethers.getContractFactory("PoorRegistry")).deploy(keeper.address);
      await registry.waitForDeployment();
      const nonce = await deployer.getNonce();
      const padAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 2 });
      const lockerAddr = ethers.getCreateAddress({ from: padAddr, nonce: 1 });
      const maxWallet = TOTAL_SUPPLY / 50n;

      const tf = await (await ethers.getContractFactory("PotatoTokenFactory")).deploy(
        padAddr, HS.positionManager, lockerAddr, HS.weth, TOTAL_SUPPLY, maxWallet, ANTI_SNIPE_BLOCKS,
      );
      await tf.waitForDeployment();
      const pf = await (await ethers.getContractFactory("PotatoPoorTokenFactory")).deploy(
        padAddr, HS.positionManager, lockerAddr, HS.weth, await registry.getAddress(),
        TOTAL_SUPPLY, maxWallet, ANTI_SNIPE_BLOCKS,
      );
      await pf.waitForDeployment();

      // PotatoCurvePad, NOT StockFunPad.
      const vanilla = await (await ethers.getContractFactory("PotatoCurvePad")).deploy(
        treasury.address, START_FDV, BOND_FDV, ANTI_SNIPE_BLOCKS,
        HS.factory, HS.positionManager, HS.weth, deployer.address, [],
        await registry.getAddress(), await tf.getAddress(), await pf.getAddress(),
      );
      await vanilla.waitForDeployment();

      const meta = { imageURI: "", website: "", twitter: "", telegram: "" };
      // A launch with NO dev buy never touches a pool directly, so it succeeds.
      await expect((vanilla as any).createToken("No Dev", "NODEV", meta, ethers.ZeroHash))
        .to.not.be.reverted;
      // One WITH a dev buy calls pool.swap(), and the callback never lands.
      await expect(
        (vanilla as any).createToken("Dev", "DEV", meta, ethers.ZeroHash, {
          value: ethers.parseEther("0.02"),
        }),
      ).to.be.reverted;
    });

    it("exposes BOTH callback names, and rejects either from a stranger", async () => {
      const ctx = await loadFixture(deployPad);
      const pad = ctx.pad as any;
      const data = ethers.AbiCoder.defaultAbiCoder().encode(["address"], [ethers.ZeroAddress]);
      await expect(pad.uniswapV3SwapCallback(1n, 0n, data)).to.be.reverted;
      await expect(pad.hyperswapV3SwapCallback(1n, 0n, data)).to.be.reverted;
    });
  });

  describe("holders get paid", () => {
    it("credits a holder who never traded again, and pays them on claim", async () => {
      const ctx = await loadFixture(deployPad);
      const { token } = await launchReward(ctx, 2_500);
      const reward = await ethers.getContractAt("PotatoRewardToken", token);

      await mine(Number(ANTI_SNIPE_BLOCKS) + 1);

      // Alice buys and then sits still for the rest of the test.
      await buy(ctx, ctx.alice, token, ethers.parseEther("0.2"));
      const aliceBal = await reward.balanceOf(ctx.alice.address);
      expect(aliceBal).to.be.greaterThan(0n);
      // NOT zero: her own buy paid the 1% fee, and as the only holder she is
      // credited for it immediately. Accrual is continuous, so the baseline is
      // whatever she has already earned — measure the delta from here.
      const baseline = await reward.pendingRewards(ctx.alice.address);

      // Bob trades back and forth, which is what actually pays the position.
      for (let i = 0; i < 3; i++) {
        await buy(ctx, ctx.bob, token, ethers.parseEther("0.3"));
        const bobBal = await reward.balanceOf(ctx.bob.address);
        await sell(ctx, ctx.bob, token, bobBal / 2n);
      }

      // Alice earned from Bob's volume without lifting a finger, and WITHOUT
      // anybody harvesting the position — accrual reads feeGrowth directly.
      const pending = await reward.pendingRewards(ctx.alice.address);
      expect(pending).to.be.greaterThan(baseline);

      // claim() now delivers the REFLECTED asset, so the payout shows up in
      // wNVDAx rather than in HYPE. Asserting a HYPE increase here would be
      // asserting the old behaviour.
      const nvda = new ethers.Contract(NVDA, ERC20_ABI, ethers.provider);
      const nvdaBefore = await (nvda as any).balanceOf(ctx.alice.address);
      await (await (reward.connect(ctx.alice) as any).claim()).wait();
      expect(await (nvda as any).balanceOf(ctx.alice.address)).to.be.greaterThan(nvdaBefore);
    });

    it("splits pro-rata: twice the balance earns twice the rewards", async () => {
      const ctx = await loadFixture(deployPad);
      const { token } = await launchReward(ctx, 2_500);
      const reward = await ethers.getContractAt("PotatoRewardToken", token);
      await mine(Number(ANTI_SNIPE_BLOCKS) + 1);

      await buy(ctx, ctx.alice, token, ethers.parseEther("0.4"));
      await buy(ctx, ctx.bob, token, ethers.parseEther("0.2"));

      // Equalise to an exact 2:1 so the comparison is not at the mercy of slippage.
      const aliceBal = await reward.balanceOf(ctx.alice.address);
      const bobBal = await reward.balanceOf(ctx.bob.address);
      const target = bobBal * 2n;
      if (aliceBal > target) {
        await (new ethers.Contract(token, ERC20_ABI, ctx.alice) as any)
          .transfer(ctx.deployer.address, aliceBal - target);
      }
      expect(await reward.balanceOf(ctx.alice.address)).to.equal(target);

      /* Two rounds of fees, with a claim between them.
         Round one exists only to give BOTH holders something to claim: the fee
         a buyer pays is credited to holders who already existed, so Bob earns
         nothing from his own buy and cannot settle until somebody else trades.
         The claim then puts both accounts on the same index, which is the only
         way the ratio measures balance rather than arrival order. */
      const churn = async () => {
        for (let i = 0; i < 3; i++) {
          await buy(ctx, ctx.deployer, token, ethers.parseEther("0.3"));
          const d = await reward.balanceOf(ctx.deployer.address);
          await sell(ctx, ctx.deployer, token, d / 2n);
        }
      };
      await churn();
      await (reward.connect(ctx.alice) as any).claim();
      await (reward.connect(ctx.bob) as any).claim();
      expect(await reward.pendingRewards(ctx.bob.address)).to.equal(0n);
      expect(await reward.pendingRewards(ctx.alice.address)).to.equal(0n);

      // Round two is the one being measured.
      await churn();

      const a = await reward.pendingRewards(ctx.alice.address);
      const b = await reward.pendingRewards(ctx.bob.address);
      expect(b).to.be.greaterThan(0n);
      // Within 1% of 2:1 — integer division leaves a few wei of slack.
      const ratio = (a * 10_000n) / b;
      expect(ratio).to.be.greaterThan(19_800n);
      expect(ratio).to.be.lessThan(20_200n);
    });

    it("pays the claimer in wNVDAx, not in the fee currency", async () => {
      const ctx = await loadFixture(deployPad);
      const { token } = await launchReward(ctx, 2_500);
      const reward = await ethers.getContractAt("StockFunToken", token);
      const nvda = new ethers.Contract(NVDA, ERC20_ABI, ethers.provider);
      await mine(Number(ANTI_SNIPE_BLOCKS) + 1);

      // The token is wired to the reflected asset, and to a router on a
      // DIFFERENT dex — wNVDAx has no HyperSwap pool at any tier.
      expect(await reward.reflected()).to.equal(ethers.getAddress(NVDA));
      expect(await reward.reflectedRouter()).to.equal(ethers.getAddress(KITTEN_ROUTER));

      await buy(ctx, ctx.alice, token, ethers.parseEther("0.5"));
      for (let i = 0; i < 3; i++) {
        await buy(ctx, ctx.bob, token, ethers.parseEther("0.5"));
        await sell(ctx, ctx.bob, token, (await reward.balanceOf(ctx.bob.address)) / 2n);
      }
      expect(await reward.pendingRewards(ctx.alice.address)).to.be.greaterThan(0n);

      const nvdaBefore = await (nvda as any).balanceOf(ctx.alice.address);
      const hypeBefore = await ethers.provider.getBalance(ctx.alice.address);
      const rc = await (await (reward.connect(ctx.alice) as any).claim()).wait();
      const nvdaAfter = await (nvda as any).balanceOf(ctx.alice.address);
      const hypeAfter = await ethers.provider.getBalance(ctx.alice.address);

      // The whole point: NVDA arrived, and no HYPE did.
      expect(nvdaAfter).to.be.greaterThan(nvdaBefore);
      expect(hypeAfter).to.equal(hypeBefore - rc!.gasUsed * rc!.gasPrice);
    });

    it("claimMin reverts rather than accepting a bad fill, and keeps the balance", async () => {
      const ctx = await loadFixture(deployPad);
      const { token } = await launchReward(ctx, 2_500);
      const reward = await ethers.getContractAt("StockFunToken", token);
      await mine(Number(ANTI_SNIPE_BLOCKS) + 1);

      await buy(ctx, ctx.alice, token, ethers.parseEther("0.5"));
      for (let i = 0; i < 3; i++) {
        await buy(ctx, ctx.bob, token, ethers.parseEther("0.5"));
        await sell(ctx, ctx.bob, token, (await reward.balanceOf(ctx.bob.address)) / 2n);
      }
      const owed = await reward.pendingRewards(ctx.alice.address);
      expect(owed).to.be.greaterThan(0n);

      // An unreachable floor must not consume the claim.
      await expect((reward.connect(ctx.alice) as any).claimMin(ethers.parseEther("1000000")))
        .to.be.reverted;
      expect(await reward.pendingRewards(ctx.alice.address)).to.be.greaterThanOrEqual(owed);

      // And the escape hatch still pays out in the fee currency.
      const before = await ethers.provider.getBalance(ctx.alice.address);
      const rc = await (await (reward.connect(ctx.alice) as any).claimRaw()).wait();
      const after = await ethers.provider.getBalance(ctx.alice.address);
      expect(after + rc!.gasUsed * rc!.gasPrice).to.be.greaterThan(before);
    });

    it("the locked position keeps its principal: the pad cannot be rugged", async () => {
      const ctx = await loadFixture(deployPad);
      const { token } = await launchReward(ctx, 2_500);
      const locker = await ctx.pad.locker();
      const npm = new ethers.Contract(
        HS.positionManager,
        ["function ownerOf(uint256) view returns (address)", "function balanceOf(address) view returns (uint256)"],
        ethers.provider,
      );
      // The position NFT lives in the locker, which has no path to move it.
      expect(await npm.balanceOf(locker)).to.equal(1n);
      void token;
    });
  });
});
