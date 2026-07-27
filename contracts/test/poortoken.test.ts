import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, mine } from "@nomicfoundation/hardhat-toolbox/network-helpers";

import FactoryArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Factory.sol/UniswapV3Factory.json";
import PoolArtifact from "@uniswap/v3-core/artifacts/contracts/UniswapV3Pool.sol/UniswapV3Pool.json";
import NPMArtifact from "@uniswap/v3-periphery/artifacts/contracts/NonfungiblePositionManager.sol/NonfungiblePositionManager.json";
import RouterArtifact from "@uniswap/v3-periphery/artifacts/contracts/SwapRouter.sol/SwapRouter.json";

const E = 10n ** 18n;
const TOTAL_SUPPLY = 1_000_000_000n * E;
const MAX_WALLET = TOTAL_SUPPLY / 50n;
const POOL_FEE = 10_000;
const START_FDV = 3n * E;
const BOND_FDV = 75n * E;
const ANTI_SNIPE = 10;
const NO_META = { imageURI: "", website: "", twitter: "", telegram: "" };
const salt = (s: string) => ethers.id(s);
const eth = (s: string) => ethers.parseEther(s);

const NONE = 0;
const POOR = 1;

async function deployRealUniswap() {
  const weth = await (await ethers.getContractFactory("WETH9")).deploy();
  const v3Factory = await (await ethers.getContractFactoryFromArtifact(FactoryArtifact)).deploy();
  const npm = await (
    await ethers.getContractFactoryFromArtifact(NPMArtifact)
  ).deploy(v3Factory.target, weth.target, ethers.ZeroAddress);
  const router = await (
    await ethers.getContractFactoryFromArtifact(RouterArtifact)
  ).deploy(v3Factory.target, weth.target);
  return { weth, v3Factory, npm, router };
}

async function deployFixture() {
  const [deployer, treasury, creator, alice, bob, churner] = await ethers.getSigners();
  const { weth, v3Factory, npm, router } = await deployRealUniswap();
  const registry = await (await ethers.getContractFactory("PoorRegistry")).deploy(deployer.address);
  const nonce = await deployer.getNonce();
  const padAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 2 });
  const lockerAddr = ethers.getCreateAddress({ from: padAddr, nonce: 1 });
  const tokenFactory = await (await ethers.getContractFactory("PotatoTokenFactory")).deploy(
    padAddr, npm.target, lockerAddr, weth.target, TOTAL_SUPPLY, MAX_WALLET, ANTI_SNIPE,
  );
  const poorFactory = await (await ethers.getContractFactory("PotatoPoorTokenFactory")).deploy(
    padAddr, npm.target, lockerAddr, weth.target, registry.target, TOTAL_SUPPLY, MAX_WALLET, ANTI_SNIPE,
  );
  const pad = await (
    await ethers.getContractFactory("PotatoCurvePad")
  ).deploy(
    treasury.address, START_FDV, BOND_FDV, ANTI_SNIPE,
    v3Factory.target, npm.target, weth.target,
    deployer.address, [], registry.target, tokenFactory.target, poorFactory.target,
  );
  const locker = await ethers.getContractAt("PotatoFeeLocker", await pad.locker());
  return { deployer, treasury, creator, alice, bob, churner, weth, v3Factory, npm, router, pad, locker, registry };
}

/** Launches a Give-the-Poor token with an optional dev buy. */
async function launchPoor(ctx: any, devBuyEth = 0n) {
  const args = ["Sprout", "SPRT", NO_META, salt("Sprout"), 0] as const;
  const tokenAddr: string = await ctx.pad
    .connect(ctx.creator)
    .createPoorToken.staticCall(...args, { value: devBuyEth });
  await ctx.pad.connect(ctx.creator).createPoorToken(...args, { value: devBuyEth });
  const token = await ethers.getContractAt("PotatoPoorToken", tokenAddr);
  const info = await ctx.pad.curves(tokenAddr);
  const pool = await ethers.getContractAtFromArtifact(PoolArtifact, info.pool);
  return { ...ctx, token, tokenAddr, info, pool };
}

async function buy(ctx: any, buyer: any, tokenAddr: string, value: bigint) {
  const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
  return ctx.router.connect(buyer).exactInputSingle(
    {
      tokenIn: ctx.weth.target, tokenOut: tokenAddr, fee: POOL_FEE,
      recipient: buyer.address, deadline, amountIn: value,
      amountOutMinimum: 0, sqrtPriceLimitX96: 0,
    },
    { value },
  );
}

async function sellAll(ctx: any, seller: any, tokenAddr: string) {
  const token = await ethers.getContractAt("PotatoPoorToken", tokenAddr);
  const bal = await token.balanceOf(seller.address);
  if (bal === 0n) return;
  await token.connect(seller).approve(ctx.router.target, bal);
  const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
  await ctx.router.connect(seller).exactInputSingle(
    {
      tokenIn: tokenAddr, tokenOut: ctx.weth.target, fee: POOL_FEE,
      recipient: seller.address, deadline, amountIn: bal,
      amountOutMinimum: 0, sqrtPriceLimitX96: 0,
    },
  );
}

/** Fee-generating volume: buy + immediately sell back (small, cap-safe clips). */
async function churn(ctx: any, tokenAddr: string, value: bigint, rounds = 1) {
  for (let i = 0; i < rounds; i++) {
    await buy(ctx, ctx.churner, tokenAddr, value);
    await sellAll(ctx, ctx.churner, tokenAddr);
  }
}

/** Keeper helper: set a tier on-chain, then sync the token's reward inclusion. */
async function promote(ctx: any, token: any, account: string) {
  await ctx.registry.connect(ctx.deployer).setTiers([account], [POOR]);
  await token.connect(ctx.deployer).syncTier(account);
}
async function demote(ctx: any, token: any, account: string) {
  await ctx.registry.connect(ctx.deployer).setTiers([account], [NONE]);
  await token.connect(ctx.deployer).syncTier(account);
}

describe("PotatoPoorToken (Give the Poor Mode)", () => {
  describe("launch & wiring", () => {
    it("launches with registry wired, rewards bound, terms recorded", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, info, pad, registry } = await launchPoor(ctx);
      expect(await token.isPoorToken()).to.equal(true);
      expect(await token.isHolderRewardToken()).to.equal(true);
      expect(await token.poorRegistry()).to.equal(registry.target);
      expect(info.creator).to.equal(ctx.creator.address);
      expect(await token.positionBound()).to.equal(true);
      const terms = await pad.rewardTerms(tokenAddr);
      expect(terms.enabled).to.equal(true);
      // nobody is reward-included at genesis; the denominator starts at zero
      expect(await token.eligibleSupply()).to.equal(0n);
    });

    it("rejects a dev buy above the default 1% cap (creator is capped too)", async () => {
      const ctx = await loadFixture(deployFixture);
      const args = ["Sprout", "SPRT", NO_META, salt("Sprout"), 0] as const;
      // 0.045 ETH ≈ 1.2–1.5% of supply: under the pad's own 2% dev-buy cap,
      // over the 1% default tier cap — so the token's PoorCapExceeded is what
      // reverts (dev-buy tokens transfer directly, not via the pool).
      await expect(
        ctx.pad.connect(ctx.creator).createPoorToken(...args, { value: eth("0.045") }),
      ).to.be.revertedWithCustomError(await ethers.getContractFactory("PotatoPoorToken"), "PoorCapExceeded");
    });

    it("accepts a small dev buy under the cap", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token } = await launchPoor(ctx, eth("0.01"));
      const bal = await token.balanceOf(ctx.creator.address);
      expect(bal).to.be.gt(0n);
      expect(bal).to.be.lte(await token.capFor(ctx.creator.address));
    });
  });

  describe("tier buy caps", () => {
    it("default tier: ≤1% ok, above 1% reverts; sells always work", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, alice } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2); // exit the base anti-snipe window

      // small buy passes
      await buy(ctx, alice, tokenAddr, eth("0.02"));
      const smallBal = await token.balanceOf(alice.address);
      expect(smallBal).to.be.gt(0n);
      expect(smallBal).to.be.lte(await token.capFor(alice.address));

      // big buy that would push the balance over 1% reverts
      await expect(buy(ctx, alice, tokenAddr, eth("0.3"))).to.be.revertedWith("TF");

      // sells are never restricted: exit the small position entirely
      await sellAll(ctx, alice, tokenAddr);
      expect(await token.balanceOf(alice.address)).to.equal(0n);
    });

    it("POOR tier: 2.5% ok, above 2.5% reverts", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, alice } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2);
      await promote(ctx, token, alice.address);

      // ~1.3-1.6% buy passes the 2.5% cap (would have failed at 1%)
      await buy(ctx, alice, tokenAddr, eth("0.05"));
      const bal = await token.balanceOf(alice.address);
      expect(bal).to.be.gt(TOTAL_SUPPLY / 100n); // provably above the default 1% cap
      expect(bal).to.be.lte(await token.capFor(alice.address));

      // another big buy pushes past 2.5% → reverts
      await expect(buy(ctx, alice, tokenAddr, eth("0.3"))).to.be.revertedWith("TF");
    });

    it("cap follows tier changes immediately (no sync needed for caps)", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, alice } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2);

      await buy(ctx, alice, tokenAddr, eth("0.02"));
      await expect(buy(ctx, alice, tokenAddr, eth("0.3"))).to.be.revertedWith("TF");
      // promote ONLY on the registry — the cap flips on the very next transfer
      await ctx.registry.connect(ctx.deployer).setTiers([alice.address], [POOR]);
      expect(await token.capFor(alice.address)).to.equal((TOTAL_SUPPLY * 250n) / 10_000n);
    });

    it("wallet-to-wallet transfers are capped for the recipient", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, alice, bob } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2);
      await promote(ctx, token, alice.address);

      await buy(ctx, alice, tokenAddr, eth("0.05"));
      const bal = await token.balanceOf(alice.address);
      // alice (POOR, 2.5% cap) sends her whole bag to bob (default, 1% cap)
      await expect(
        token.connect(alice).transfer(bob.address, bal),
      ).to.be.revertedWithCustomError(token, "PoorCapExceeded");
      // a partial transfer within bob's cap works
      const okAmt = TOTAL_SUPPLY / 200n; // 0.5%
      await token.connect(alice).transfer(bob.address, okAmt);
      expect(await token.balanceOf(bob.address)).to.equal(okAmt);
    });
  });

  describe("tiered holder rewards (weighted 9x)", () => {
    it("default-tier holders earn at 1x from their first token", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, alice } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2);

      await buy(ctx, alice, tokenAddr, eth("0.02"));
      const aliceBal = await token.balanceOf(alice.address);
      // a default wallet is weighted 1x and counts toward the denominator
      expect(await token.rewardWeight(alice.address)).to.equal(1n);
      expect(await token.rewardShares(alice.address)).to.equal(aliceBal);
      expect(await token.eligibleSupply()).to.equal(aliceBal);

      await churn(ctx, tokenAddr, eth("0.02"), 3);
      // and it actually accrues (no longer earns nothing)
      expect(await token.pendingRewards(alice.address)).to.be.gt(0n);
    });

    it("weights are exact: POOR = 9x, default = 1x, denominator sums them", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, alice, bob } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2);

      await buy(ctx, alice, tokenAddr, eth("0.02")); // default
      await buy(ctx, bob, tokenAddr, eth("0.02"));
      await promote(ctx, token, bob.address); // POOR (9x)

      const aliceBal = await token.balanceOf(alice.address);
      const bobBal = await token.balanceOf(bob.address);
      expect(await token.rewardWeight(alice.address)).to.equal(1n);
      expect(await token.rewardWeight(bob.address)).to.equal(9n);
      expect(await token.rewardShares(alice.address)).to.equal(aliceBal);
      expect(await token.rewardShares(bob.address)).to.equal(9n * bobBal);
      // weighted denominator = 1·alice + 9·bob (they are the only holders)
      expect(await token.eligibleSupply()).to.equal(aliceBal + 9n * bobBal);
    });

    it("a POOR token earns ~9x a default token over the same window", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, alice, bob } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2);

      await buy(ctx, alice, tokenAddr, eth("0.02")); // default (1x)
      await buy(ctx, bob, tokenAddr, eth("0.02"));
      await promote(ctx, token, bob.address); // POOR (9x)
      const aliceBal = await token.balanceOf(alice.address);
      const bobBal = await token.balanceOf(bob.address);

      // Isolate ONE clean window: measure the pending DELTA across the churn, so
      // each wallet's frozen debt from setup cancels out and only the weighted
      // per-token rate remains.
      const a0 = await token.pendingRewards(alice.address);
      const b0 = await token.pendingRewards(bob.address);
      await churn(ctx, tokenAddr, eth("0.03"), 6);
      const da = (await token.pendingRewards(alice.address)) - a0;
      const db = (await token.pendingRewards(bob.address)) - b0;
      expect(da).to.be.gt(0n);
      expect(db).to.be.gt(0n);

      // db/bobBal should be 9x da/aliceBal → db·aliceBal ≈ 9·da·bobBal (±1%).
      const lhs = db * aliceBal;
      const rhs = 9n * da * bobBal;
      const diff = lhs > rhs ? lhs - rhs : rhs - lhs;
      expect(diff * 100n <= rhs).to.equal(true);
    });

    it("promotion re-weights FORWARD only; the 1x window is never boosted", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, alice } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2);

      // alice holds a full window as a default (1x) wallet and earns something
      await buy(ctx, alice, tokenAddr, eth("0.02"));
      await churn(ctx, tokenAddr, eth("0.02"), 3);
      const earned1x = await token.pendingRewards(alice.address);
      expect(earned1x).to.be.gt(0n);

      // promotion settles the 1x window into claimable — not retroactively 9x'd
      await promote(ctx, token, alice.address);
      const settled = await token.claimable(alice.address);
      expect(settled).to.equal(earned1x); // exact: the past stays at 1x
      expect(await token.rewardWeight(alice.address)).to.equal(9n);

      // from here she accrues at 9x on top of what was banked
      await churn(ctx, tokenAddr, eth("0.02"), 3);
      expect(await token.pendingRewards(alice.address)).to.be.gt(settled);
    });

    it("demotion banks the 9x earnings, then keeps earning at 1x", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, alice, bob } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2);

      await buy(ctx, alice, tokenAddr, eth("0.02"));
      await promote(ctx, token, alice.address);
      await churn(ctx, tokenAddr, eth("0.02"), 3);
      const earned9x = await token.pendingRewards(alice.address);
      expect(earned9x).to.be.gt(0n);

      await demote(ctx, token, alice.address);
      // the 9x window is crystallized into claimable, kept in full
      const banked = await token.claimable(alice.address);
      expect(banked).to.equal(earned9x);
      expect(await token.rewardWeight(alice.address)).to.equal(1n);

      // a demoted wallet is NOT excluded — it keeps earning, now at 1x
      await churn(ctx, tokenAddr, eth("0.02"), 3);
      expect(await token.pendingRewards(alice.address)).to.be.gt(banked);

      // ...and the banked 9x earnings remain fully withdrawable
      await token.harvest();
      const before = await ethers.provider.getBalance(alice.address);
      const tx = await token.connect(alice).claim();
      const rcpt = await tx.wait();
      const gas = rcpt!.gasUsed * rcpt!.gasPrice;
      const after = await ethers.provider.getBalance(alice.address);
      expect(after - before + gas).to.be.gt(0n);
      expect(await token.claimable(bob.address)).to.equal(0n);
    });

    it("weighted eligibleSupply is exact across buys, sells, and flips", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr, alice, bob } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2);

      // a default buyer enters at weight 1 immediately (no keeper needed)
      await buy(ctx, alice, tokenAddr, eth("0.02"));
      const aliceBal = await token.balanceOf(alice.address);
      expect(await token.eligibleSupply()).to.equal(aliceBal);

      // promotion re-weights alice's float 1x → 9x
      await promote(ctx, token, alice.address);
      expect(await token.eligibleSupply()).to.equal(9n * aliceBal);

      // a second default buyer adds at weight 1
      await buy(ctx, bob, tokenAddr, eth("0.02"));
      const bobBal = await token.balanceOf(bob.address);
      expect(await token.eligibleSupply()).to.equal(9n * aliceBal + bobBal);

      // promote bob → 9x
      await promote(ctx, token, bob.address);
      expect(await token.eligibleSupply()).to.equal(9n * aliceBal + 9n * bobBal);

      // bob sells everything → his 9x float leaves
      await sellAll(ctx, bob, tokenAddr);
      expect(await token.eligibleSupply()).to.equal(9n * aliceBal);

      // demote alice → back to weight 1 (still holding, still earning)
      await demote(ctx, token, alice.address);
      expect(await token.eligibleSupply()).to.equal(aliceBal);

      // alice sells out → denominator empties
      await sellAll(ctx, alice, tokenAddr);
      expect(await token.eligibleSupply()).to.equal(0n);
    });

    it("invariant: eligibleSupply == Σ weight·balance after a long random walk", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, tokenAddr } = await launchPoor(ctx);
      await mine(ANTI_SNIPE + 2);

      const actors = [ctx.alice, ctx.bob, ctx.churner, ctx.treasury];
      const all = [...actors, ctx.creator];

      // Deterministic PRNG so any failure reproduces exactly.
      let seed = 0x1234_5678;
      const rnd = () => {
        seed = (seed * 1_103_515_245 + 12_345) & 0x7fff_ffff;
        return seed / 0x7fff_ffff;
      };
      const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];

      const sumShares = async () => {
        let total = 0n;
        for (const s of all) total += await token.rewardShares(s.address);
        return total;
      };

      for (let i = 0; i < 45; i++) {
        const op = Math.floor(rnd() * 5);
        try {
          if (op === 0) {
            await buy(ctx, pick(actors), tokenAddr, eth("0.01"));
          } else if (op === 1) {
            await sellAll(ctx, pick(actors), tokenAddr);
          } else if (op === 2) {
            const from = pick(actors);
            const bal = await token.balanceOf(from.address);
            if (bal > 0n) await token.connect(from).transfer(pick(actors).address, bal / 3n);
          } else if (op === 3) {
            await promote(ctx, token, pick(actors).address);
          } else {
            await demote(ctx, token, pick(actors).address);
          }
        } catch {
          // Cap-exceeded / slippage reverts roll back the whole op, so the
          // invariant still holds — just move on.
        }
        // The invariant must hold after EVERY op, not just at the end: any drift
        // would eventually underflow eligibleSupply and brick _update.
        expect(await token.eligibleSupply()).to.equal(await sumShares());
      }
    });
  });

  describe("permissions", () => {
    it("registry: only the keeper can setTiers", async () => {
      const ctx = await loadFixture(deployFixture);
      await expect(
        ctx.registry.connect(ctx.alice).setTiers([ctx.bob.address], [POOR]),
      ).to.be.revertedWithCustomError(ctx.registry, "OwnableUnauthorizedAccount");
      await expect(ctx.registry.connect(ctx.deployer).setTiers([ctx.bob.address], [POOR])).to.not.be
        .reverted;
      expect(await ctx.registry.tierOf(ctx.bob.address)).to.equal(POOR);
    });

    it("syncTier: only the registry owner (keeper) can call", async () => {
      const ctx = await loadFixture(deployFixture);
      const { token, alice } = await launchPoor(ctx);
      await ctx.registry.connect(ctx.deployer).setTiers([alice.address], [POOR]);
      await expect(token.connect(alice).syncTier(alice.address)).to.be.revertedWithCustomError(
        token,
        "OnlyKeeper",
      );
      await expect(token.connect(ctx.deployer).syncTier(alice.address)).to.not.be.reverted;
      expect(await token.isPoorTier(alice.address)).to.equal(true);
      expect(await token.rewardWeight(alice.address)).to.equal(9n);
    });

    it("pad rejects poor launches when the mode is disabled (registry = 0)", async () => {
      const [deployer, treasury] = await ethers.getSigners();
      const { weth, v3Factory, npm } = await deployRealUniswap();
      const nonce = await deployer.getNonce();
      const padAddr = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 1 });
      const lockerAddr = ethers.getCreateAddress({ from: padAddr, nonce: 1 });
      const tokenFactory = await (await ethers.getContractFactory("PotatoTokenFactory")).deploy(
        padAddr, npm.target, lockerAddr, weth.target, TOTAL_SUPPLY, MAX_WALLET, ANTI_SNIPE,
      );
      const pad = await (
        await ethers.getContractFactory("PotatoCurvePad")
      ).deploy(
        treasury.address, START_FDV, BOND_FDV, ANTI_SNIPE,
        v3Factory.target, npm.target, weth.target,
        deployer.address, [], ethers.ZeroAddress, tokenFactory.target, ethers.ZeroAddress,
      );
      await expect(
        pad.createPoorToken("X", "X", NO_META, salt("X"), 0),
      ).to.be.revertedWithCustomError(pad, "InvalidConfig");
      // plain + reward launches still work on the same pad
      await expect(pad.createToken("Y", "Y", NO_META, salt("Y"))).to.not.be.reverted;
    });

    it("createPoorToken rejects a non-zero creator cut; rewards still accept one", async () => {
      const ctx = await loadFixture(deployFixture);
      // Give-the-Poor is cashback-only: the creator never takes a cut, even via a
      // direct contract call. Any non-zero creatorFeeBps reverts; only 0 is accepted.
      await expect(
        ctx.pad.connect(ctx.creator).createPoorToken("Cut", "CUT", NO_META, salt("Cut"), 1),
      ).to.be.revertedWithCustomError(ctx.pad, "InvalidConfig");
      // A 0 cut (the only valid poor cut) still launches.
      await expect(
        ctx.pad.connect(ctx.creator).createPoorToken("Zero", "ZERO", NO_META, salt("Zero"), 0),
      ).to.not.be.reverted;
      // Holder-rewards is UNCHANGED: a reward token can still set an adjustable cut.
      await expect(
        ctx.pad.connect(ctx.creator).createRewardToken("Reward", "RWD", NO_META, salt("Reward"), 1000),
      ).to.not.be.reverted;
    });
  });
});
