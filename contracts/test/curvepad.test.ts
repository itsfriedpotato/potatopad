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
const BANNED_NAME = "Scam"; // seeded into the pad blacklist by the fixture
const POOL_FEE = 10_000;
const START_FDV = 3n * E; // opening FDV
const BOND_FDV = 75n * E; // bond FDV (25x start → ~80% sold at bond over the wide range)
const ANTI_SNIPE = 10;
// Enough WETH to push the price past the bond tick (~80% sold). Bond cost ≈ 4x
// startFdv for the wide [floor, extreme] range, so ~12 ETH bonds; 15 clears it.
const FILL_ETH = ethers.parseEther("15");
const NO_META = { imageURI: "", website: "", twitter: "", telegram: "" };
const salt = (s: string) => ethers.id(s);
const isToken0 = (t: string, w: string) => t.toLowerCase() < w.toLowerCase();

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
  const [deployer, treasury, creator, alice, bob] = await ethers.getSigners();
  const { weth, v3Factory, npm, router } = await deployRealUniswap();
  const registry = await (await ethers.getContractFactory("PoorRegistry")).deploy(deployer.address);
  // The factories are deployed BEFORE the pad (their initcode can't ride inside
  // it): predict the pad address (nonce+2) and its locker (its first CREATE).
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
    deployer.address, [BANNED_NAME], registry.target,
    tokenFactory.target, poorFactory.target,
  );
  const locker = await ethers.getContractAt("PotatoFeeLocker", await pad.locker());
  return { deployer, treasury, creator, alice, bob, weth, v3Factory, npm, router, pad, locker, registry, tokenFactory, poorFactory };
}

async function createFixture() {
  const ctx = await deployFixture();
  const tokenAddr: string = await ctx.pad
    .connect(ctx.creator)
    .createToken.staticCall("Spud", "SPUD", NO_META, salt("Spud"));
  await ctx.pad.connect(ctx.creator).createToken("Spud", "SPUD", NO_META, salt("Spud"));
  const token = await ethers.getContractAt("PotatoToken", tokenAddr);
  const info = await ctx.pad.curves(tokenAddr);
  const pool = await ethers.getContractAtFromArtifact(PoolArtifact, info.pool);
  return { ...ctx, token, tokenAddr, info, pool, tokenIs0: isToken0(tokenAddr, ctx.weth.target as string) };
}

const FULL_RANGE_LOWER = -887200;
const FULL_RANGE_UPPER = 887200;

/** Buy WETH->token on the token's Uniswap pool via the real SwapRouter. */
async function buy(ctx: any, buyer: any, tokenAddr: string, value: bigint) {
  const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
  return ctx.router.connect(buyer).exactInputSingle(
    {
      tokenIn: ctx.weth.target,
      tokenOut: tokenAddr,
      fee: POOL_FEE,
      recipient: buyer.address,
      deadline,
      amountIn: value,
      amountOutMinimum: 0,
      sqrtPriceLimitX96: 0,
    },
    { value },
  );
}

/** Sell token->WETH on the pool via the router. */
async function sell(ctx: any, seller: any, tokenAddr: string, amount: bigint) {
  const token = await ethers.getContractAt("PotatoToken", tokenAddr);
  const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
  await token.connect(seller).approve(ctx.router.target, amount);
  await ctx.router.connect(seller).exactInputSingle({
    tokenIn: tokenAddr,
    tokenOut: ctx.weth.target,
    fee: POOL_FEE,
    recipient: seller.address,
    deadline,
    amountIn: amount,
    amountOutMinimum: 0,
    sqrtPriceLimitX96: 0,
  });
}

/** Launch a token whose address sorts on the requested side of WETH (grind salt). */
async function createWithOrientation(ctx: any, want0: boolean, name: string, symbol: string) {
  for (let i = 0; i < 200; i++) {
    const s = salt(`${name}-${i}`);
    const addr: string = await ctx.pad.connect(ctx.creator).createToken.staticCall(name, symbol, NO_META, s);
    if (isToken0(addr, ctx.weth.target as string) === want0) {
      await ctx.pad.connect(ctx.creator).createToken(name, symbol, NO_META, s);
      return addr;
    }
  }
  throw new Error(`could not grind a token${want0 ? "0" : "1"} salt`);
}

/** A third party buys some token, then seeds its own full-range LP in the pool. */
async function addExternalLP(ctx: any, who: any, tokenAddr: string, buyEth: bigint, wethAmt: bigint) {
  await buy(ctx, who, tokenAddr, buyEth);
  const token = await ethers.getContractAt("PotatoToken", tokenAddr);
  const tokBal = await token.balanceOf(who.address);
  await ctx.weth.connect(who).deposit({ value: wethAmt });
  await token.connect(who).approve(ctx.npm.target, tokBal);
  await ctx.weth.connect(who).approve(ctx.npm.target, wethAmt);
  const tokenIs0 = isToken0(tokenAddr, ctx.weth.target as string);
  const [t0, t1] = tokenIs0 ? [tokenAddr, ctx.weth.target] : [ctx.weth.target, tokenAddr];
  const [a0, a1] = tokenIs0 ? [tokBal, wethAmt] : [wethAmt, tokBal];
  const deadline = (await ethers.provider.getBlock("latest"))!.timestamp + 600;
  await ctx.npm.connect(who).mint({
    token0: t0,
    token1: t1,
    fee: POOL_FEE,
    tickLower: FULL_RANGE_LOWER,
    tickUpper: FULL_RANGE_UPPER,
    amount0Desired: a0,
    amount1Desired: a1,
    amount0Min: 0,
    amount1Min: 0,
    recipient: who.address,
    deadline,
  });
}

describe("PotatoCurvePad (single-sided-v3 curve, 100% in Uniswap, no migration)", () => {
  describe("deployment", () => {
    it("exposes constants, derives floor<ceil, deploys a locker", async () => {
      const { pad, treasury, locker } = await loadFixture(deployFixture);
      expect(await pad.TOTAL_SUPPLY()).to.equal(TOTAL_SUPPLY);
      expect(await pad.POOL_FEE()).to.equal(POOL_FEE);
      expect(await pad.targetTopFdv()).to.equal(BOND_FDV);
      expect(await pad.treasury()).to.equal(treasury.address);
      expect(await locker.pad()).to.equal(await pad.getAddress());
      expect(await pad.tickFloor()).to.be.lessThan(await pad.tickCeil());
    });
  });

  describe("launch (open the curve)", () => {
    it("deposits the WHOLE supply single-sided into a LOCKER-owned position at launch; pad holds no tokens", async () => {
      const { pad, creator, token, tokenAddr, info, pool, npm, weth, locker } = await loadFixture(createFixture);
      expect(info.creator).to.equal(creator.address);
      expect(info.bonded).to.equal(false);
      expect(info.positionId).to.be.gt(0);
      // The position is locked in the fee locker from LAUNCH (fees flow from day one),
      // and registered so the locker knows the creator.
      expect(await npm.ownerOf(info.positionId)).to.equal(await locker.getAddress());
      expect((await locker.positions(info.positionId)).creator).to.equal(creator.address);
      const pos = await npm.positions(info.positionId);
      expect(pos.liquidity).to.be.gt(0);
      // 100% in Uniswap: the pool holds ~all the supply, zero WETH.
      expect(await token.balanceOf(info.pool)).to.be.closeTo(TOTAL_SUPPLY, TOTAL_SUPPLY / 1000n);
      expect(await weth.balanceOf(info.pool)).to.equal(0);
      // The pad holds NO tokens (no reserve stash) — only mint-rounding dust.
      expect(await token.balanceOf(await pad.getAddress())).to.be.lt(TOTAL_SUPPLY / 100000n);
      expect((await pool.slot0()).sqrtPriceX96).to.be.gt(0);
      expect(await pad.curveProgressBps(tokenAddr)).to.be.lt(100); // ~0% at open
    });

    it("emits TokenCreated with metadata and CurveOpened", async () => {
      const ctx = await loadFixture(deployFixture);
      const meta = { imageURI: "ipfs://x", website: "w", twitter: "t", telegram: "g" };
      await expect(ctx.pad.connect(ctx.creator).createToken("Meta", "META", meta, salt("Meta")))
        .to.emit(ctx.pad, "TokenCreated")
        .and.to.emit(ctx.pad, "CurveOpened");
    });

    it("runs an atomic dev-buy (capped by max-wallet in the window)", async () => {
      const ctx = await loadFixture(deployFixture);
      const value = ethers.parseEther("0.05");
      const tokenAddr: string = await ctx.pad
        .connect(ctx.creator)
        .createToken.staticCall("Dev", "DEV", NO_META, salt("Dev"), { value });
      await ctx.pad.connect(ctx.creator).createToken("Dev", "DEV", NO_META, salt("Dev"), { value });
      const token = await ethers.getContractAt("PotatoToken", tokenAddr);
      const bal = await token.balanceOf(ctx.creator.address);
      expect(bal).to.be.gt(0);
      expect(bal).to.be.lte(MAX_WALLET);
    });

    it("reverts a dev-buy that would exceed the 2% cap with a clear error", async () => {
      const ctx = await loadFixture(deployFixture);
      await expect(
        ctx.pad
          .connect(ctx.creator)
          .createToken("Big", "BIG", NO_META, salt("Big"), { value: ethers.parseEther("1") }),
      ).to.be.revertedWithCustomError(ctx.pad, "DevBuyExceedsCap");
    });
  });

  describe("trading on the curve (plain Uniswap)", () => {
    it("a buy walks the price up and delivers tokens; a sell works too", async () => {
      const ctx = await loadFixture(createFixture);
      await mine(ANTI_SNIPE + 1);
      const { pad, alice, tokenAddr, token, pool } = ctx;

      const p0 = (await pool.slot0()).sqrtPriceX96;
      await buy(ctx, alice, tokenAddr, ethers.parseEther("1"));
      const p1 = (await pool.slot0()).sqrtPriceX96;
      const got = await token.balanceOf(alice.address);
      expect(got).to.be.gt(0);
      expect(ctx.tokenIs0 ? p1 > p0 : p1 < p0).to.equal(true);
      expect(await pad.curveProgressBps(tokenAddr)).to.be.gt(0);

      await sell(ctx, alice, tokenAddr, got / 2n);
      expect(await ctx.weth.balanceOf(alice.address)).to.be.gt(0);
    });

    it("caps buys at 2% during the anti-snipe window", async () => {
      const ctx = await loadFixture(createFixture);
      await expect(buy(ctx, ctx.alice, ctx.tokenAddr, ethers.parseEther("1"))).to.be.reverted;
    });
  });

  describe("bond (lock the position)", () => {
    it("bond reverts before the curve bonds", async () => {
      const ctx = await loadFixture(createFixture);
      await mine(ANTI_SNIPE + 1);
      await buy(ctx, ctx.alice, ctx.tokenAddr, ethers.parseEther("1"));
      expect(await ctx.pad.bondable(ctx.tokenAddr)).to.equal(false);
      await expect(ctx.pad.bond(ctx.tokenAddr)).to.be.revertedWithCustomError(ctx.pad, "NotBonded");
    });

    it("bonds on a big buy (~80% sold) — latches the milestone; the position was already locked at launch", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, token, tokenAddr, npm, locker, weth } = ctx;
      await mine(ANTI_SNIPE + 1);

      // The locker owns the position from LAUNCH (not the pad).
      const before = await pad.curves(tokenAddr);
      expect(await npm.ownerOf(before.positionId)).to.equal(await locker.getAddress());

      await buy(ctx, ctx.alice, tokenAddr, FILL_ETH);
      expect(await pad.bondable(tokenAddr)).to.equal(true);
      expect(await pad.curveProgressBps(tokenAddr)).to.equal(10000);
      const poolWethBefore = await weth.balanceOf(before.pool);
      const poolTokBefore = await token.balanceOf(before.pool);

      await expect(pad.bond(tokenAddr)).to.emit(pad, "Bonded");
      const info = await pad.curves(tokenAddr);
      expect(info.bonded).to.equal(true);

      // bond() moves NOTHING — same position, same owner (locker), same pool balances.
      expect(info.positionId).to.equal(before.positionId);
      expect(await npm.ownerOf(info.positionId)).to.equal(await locker.getAddress());
      expect(await weth.balanceOf(info.pool)).to.equal(poolWethBefore);
      expect(await token.balanceOf(info.pool)).to.equal(poolTokBefore);

      await expect(pad.bond(tokenAddr)).to.be.revertedWithCustomError(pad, "AlreadyBonded");
      expect(await pad.bondable(tokenAddr)).to.equal(false);
    });

    it("PRE-BOND trading fees are collectable via the locker (even if it never bonds)", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, alice, creator, treasury, tokenAddr, token, locker, weth } = ctx;
      await mine(ANTI_SNIPE + 1);

      // Trade both ways WITHOUT bonding (stay well below the bond price).
      await buy(ctx, alice, tokenAddr, ethers.parseEther("1"));
      await sell(ctx, alice, tokenAddr, (await token.balanceOf(alice.address)) / 2n);
      expect(await pad.bondable(tokenAddr)).to.equal(false); // never bonded
      expect((await pad.curves(tokenAddr)).bonded).to.equal(false);

      // The locker already owns the position, so it can collect + split the fees now.
      const posId = (await pad.curves(tokenAddr)).positionId;
      await expect(locker.collect(posId)).to.emit(locker, "FeesCollected");
      const feeW = await locker.claimable(weth.target, creator.address);
      const feeT = await locker.claimable(tokenAddr, creator.address);
      expect(feeW + feeT).to.be.gt(0); // creator has claimable fees pre-bond
      if (feeW > 0n) {
        await expect(locker.connect(creator).claim(weth.target)).to.changeEtherBalance(creator, feeW);
      }
    });

    it("bonds a token1-orientation launch (token sorts above WETH)", async () => {
      const ctx = await loadFixture(deployFixture);
      const tokenAddr = await createWithOrientation(ctx, false, "Upper", "UP");
      expect(isToken0(tokenAddr, ctx.weth.target as string)).to.equal(false);
      await mine(ANTI_SNIPE + 1);

      await buy(ctx, ctx.alice, tokenAddr, FILL_ETH);
      expect(await ctx.pad.bondable(tokenAddr)).to.equal(true);
      expect(await ctx.pad.curveProgressBps(tokenAddr)).to.equal(10000);
      await expect(ctx.pad.bond(tokenAddr)).to.emit(ctx.pad, "Bonded");
      const info = await ctx.pad.curves(tokenAddr);
      expect(info.bonded).to.equal(true);
      expect(await ctx.npm.ownerOf(info.positionId)).to.equal(await ctx.locker.getAddress());
    });

    it("post-bond: trading continues and the locker collects LP fees 50/50", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, alice, bob, creator, tokenAddr, token, locker, weth } = ctx;
      await mine(ANTI_SNIPE + 1);
      await buy(ctx, alice, tokenAddr, FILL_ETH); // bond
      await pad.bond(tokenAddr);
      const info = await pad.curves(tokenAddr);

      // Trade both ways on the still-live pool to accrue fees.
      await buy(ctx, bob, tokenAddr, ethers.parseEther("2"));
      await sell(ctx, bob, tokenAddr, (await token.balanceOf(bob.address)) / 2n);
      expect(await token.balanceOf(bob.address)).to.be.gt(0);

      await expect(locker.collect(info.positionId)).to.emit(locker, "FeesCollected");
      const feeW = await locker.claimable(weth.target, creator.address);
      const feeT = await locker.claimable(tokenAddr, creator.address);
      expect(feeW + feeT).to.be.gt(0);
      if (feeW > 0n) {
        await expect(locker.connect(creator).claim(weth.target)).to.changeEtherBalance(creator, feeW);
      }
    });
  });

  describe("admin: owner, moderation, fee redirect (restored regressions)", () => {
    it("exposes owner() and supports owner-only transfer/renounce", async () => {
      const { pad, deployer, alice } = await loadFixture(deployFixture);
      expect(await pad.owner()).to.equal(deployer.address);
      await expect(pad.connect(alice).transferOwnership(alice.address))
        .to.be.revertedWithCustomError(pad, "OnlyOwner");
      await expect(pad.transferOwnership(alice.address)).to.emit(pad, "OwnershipTransferred");
      expect(await pad.owner()).to.equal(alice.address);
    });

    it("rejects a launch whose name OR symbol is blacklisted (normalized: case/space-insensitive)", async () => {
      const { pad, creator } = await loadFixture(deployFixture);
      await expect(pad.connect(creator).createToken(BANNED_NAME, "OK", NO_META, salt("m1")))
        .to.be.revertedWithCustomError(pad, "Banned");
      // seeded "Scam" as a symbol too, padded + lowercased, still caught by _normHash
      await expect(pad.connect(creator).createToken("Fine", "  scam ", NO_META, salt("m2")))
        .to.be.revertedWithCustomError(pad, "Banned");
      await expect(pad.connect(creator).createToken("Clean", "CLN", NO_META, salt("m3"))).to.not.be
        .reverted;
    });

    it("setBanned is owner-only and blocks future launches by name", async () => {
      const { pad, creator, alice } = await loadFixture(deployFixture);
      await expect(pad.connect(alice).setBanned("Villain", true))
        .to.be.revertedWithCustomError(pad, "OnlyOwner");
      await expect(pad.setBanned("Villain", true)).to.emit(pad, "BannedSet");
      await expect(pad.connect(creator).createToken("Villain", "VIL", NO_META, salt("m4")))
        .to.be.revertedWithCustomError(pad, "Banned");
    });

    it("redirectFees works for the pad owner (was bricked without owner()) and rejects non-owners", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, locker, creator, alice, bob, tokenAddr, weth } = ctx;
      await mine(ANTI_SNIPE + 1);
      const posId = (await pad.curves(tokenAddr)).positionId;

      // Non-owner cannot redirect.
      await expect(locker.connect(alice).redirectFees(posId, bob.address))
        .to.be.revertedWithCustomError(locker, "OnlyOwner");

      // The pad owner (deployer) redirects FUTURE creator fees to bob.
      await expect(locker.redirectFees(posId, bob.address)).to.emit(locker, "FeesRedirected");
      expect(await locker.beneficiaryOf(posId)).to.equal(bob.address);

      // Fees accrued AFTER the redirect land with bob, not the creator.
      await buy(ctx, alice, tokenAddr, ethers.parseEther("2"));
      await locker.collect(posId);
      expect(await locker.claimable(weth.target, bob.address)).to.be.gt(0);
      expect(await locker.claimable(weth.target, creator.address)).to.equal(0);
    });
  });

  describe("admin: adjustable treasury share (partner deals)", () => {
    it("defaults to 50/50 and lets the pad owner set a per-token split", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, locker, alice, tokenAddr } = ctx;
      await mine(ANTI_SNIPE + 1);
      const posId = (await pad.curves(tokenAddr)).positionId;

      expect(await locker.treasuryShareBps(posId)).to.equal(5000n); // default 50%

      // Non-owner cannot change it.
      await expect(locker.connect(alice).setTreasuryShare(posId, 1000))
        .to.be.revertedWithCustomError(locker, "OnlyOwner");
      // > 100% rejected.
      await expect(locker.setTreasuryShare(posId, 10001))
        .to.be.revertedWithCustomError(locker, "InvalidTreasuryShare");

      // Owner sets treasury to 10% (creator keeps 90%).
      await expect(locker.setTreasuryShare(posId, 1000)).to.emit(locker, "TreasuryShareSet");
      expect(await locker.treasuryShareBps(posId)).to.equal(1000n);
    });

    it("splits FUTURE fees at the new ratio (treasury 10 / creator 90)", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, locker, alice, bob, creator, treasury, tokenAddr, token, weth } = ctx;
      await mine(ANTI_SNIPE + 1);
      const posId = (await pad.curves(tokenAddr)).positionId;

      await locker.setTreasuryShare(posId, 1000); // 10% treasury

      // Accrue WETH fees: buy then sell so the WETH side of fees is non-trivial.
      await buy(ctx, alice, tokenAddr, ethers.parseEther("3"));
      await sell(ctx, alice, tokenAddr, (await token.balanceOf(alice.address)) / 2n);
      await buy(ctx, bob, tokenAddr, ethers.parseEther("2"));

      // Treasury's WETH cut is unwrapped and PUSHED as native ETH; the creator's
      // side is held as claimable WETH. Measure each in its own denomination.
      const treBefore = await ethers.provider.getBalance(treasury.address);
      await locker.collect(posId);
      const treGot = (await ethers.provider.getBalance(treasury.address)) - treBefore;
      const creGot = await locker.claimable(weth.target, creator.address);

      expect(treGot).to.be.gt(0);
      expect(creGot).to.be.gt(0);
      // Creator ~9x the treasury (allow rounding + the burned token side is separate).
      expect(creGot).to.be.gt(treGot * 8n);
      expect(creGot).to.be.lt(treGot * 10n);
    });

    it("is future-only: accrued fees crystallize at the OLD split before the change", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, locker, alice, creator, treasury, tokenAddr, token, weth } = ctx;
      await mine(ANTI_SNIPE + 1);
      const posId = (await pad.curves(tokenAddr)).positionId;

      // Accrue at the default 50/50 first.
      await buy(ctx, alice, tokenAddr, ethers.parseEther("3"));
      await sell(ctx, alice, tokenAddr, (await token.balanceOf(alice.address)) / 2n);

      const treBefore = await ethers.provider.getBalance(treasury.address);
      // Setting the share auto-collects the accrued fees at the OLD 50/50 split.
      await locker.setTreasuryShare(posId, 1000);
      const treAtOld = (await ethers.provider.getBalance(treasury.address)) - treBefore;
      const creAtOld = await locker.claimable(weth.target, creator.address);
      // ~50/50 on what accrued before the change.
      expect(treAtOld).to.be.gt(0);
      expect(creAtOld).to.be.gt(0);
      expect(creAtOld).to.be.lt(treAtOld * 2n); // not yet the 9x ratio
    });

    it("refuses to touch a holder-rewards token (its launch split is a promise)", async () => {
      const ctx = await loadFixture(deployFixture);
      const args = ["Rewarded", "RWD", NO_META, salt("Rewarded"), 2500] as const;
      const tokenAddr: string = await ctx.pad.connect(ctx.creator).createRewardToken.staticCall(...args);
      await ctx.pad.connect(ctx.creator).createRewardToken(...args);
      const posId = (await ctx.pad.curves(tokenAddr)).positionId;
      await expect(ctx.locker.setTreasuryShare(posId, 1000))
        .to.be.revertedWithCustomError(ctx.locker, "RewardSplitLocked");
    });

    it("rejects an unknown position", async () => {
      const { locker } = await loadFixture(deployFixture);
      await expect(locker.setTreasuryShare(999999, 1000))
        .to.be.revertedWithCustomError(locker, "UnknownPosition");
    });

    it("edge: 0% treasury sends the whole WETH side to the creator", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, locker, alice, creator, treasury, tokenAddr, weth } = ctx;
      await mine(ANTI_SNIPE + 1);
      const posId = (await pad.curves(tokenAddr)).positionId;
      await locker.setTreasuryShare(posId, 0);
      expect(await locker.treasuryShareBps(posId)).to.equal(0n);

      await buy(ctx, alice, tokenAddr, ethers.parseEther("2"));
      const treBefore = await ethers.provider.getBalance(treasury.address);
      await locker.collect(posId);
      expect((await ethers.provider.getBalance(treasury.address)) - treBefore).to.equal(0n);
      expect(await locker.claimable(weth.target, creator.address)).to.be.gt(0);
    });

    it("edge: 100% treasury leaves the creator nothing (owner power, like redirect)", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, locker, alice, creator, treasury, tokenAddr, weth } = ctx;
      await mine(ANTI_SNIPE + 1);
      const posId = (await pad.curves(tokenAddr)).positionId;
      await locker.setTreasuryShare(posId, 10000);

      await buy(ctx, alice, tokenAddr, ethers.parseEther("2"));
      const treBefore = await ethers.provider.getBalance(treasury.address);
      await locker.collect(posId);
      expect((await ethers.provider.getBalance(treasury.address)) - treBefore).to.be.gt(0);
      expect(await locker.claimable(weth.target, creator.address)).to.equal(0);
    });

    it("composes with redirect: treasury 10% + creator side redirected = partner gets 90%", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, locker, alice, bob, creator, tokenAddr, weth } = ctx;
      await mine(ANTI_SNIPE + 1);
      const posId = (await pad.curves(tokenAddr)).positionId;

      await locker.setTreasuryShare(posId, 1000); // 10% treasury
      await locker.redirectFees(posId, bob.address); // 90% creator side to partner bob

      await buy(ctx, alice, tokenAddr, ethers.parseEther("2"));
      await locker.collect(posId);
      expect(await locker.claimable(weth.target, bob.address)).to.be.gt(0);
      expect(await locker.claimable(weth.target, creator.address)).to.equal(0);
    });
  });

  describe("holder rewards ON the curve", () => {
    /** Launch a reward-token curve and return its handles. */
    async function rewardFixture(creatorFeeBps = 2500) {
      const ctx = await loadFixture(deployFixture);
      const args = ["Rewarded", "RWD", NO_META, salt("Rewarded"), creatorFeeBps] as const;
      const tokenAddr: string = await ctx.pad
        .connect(ctx.creator)
        .createRewardToken.staticCall(...args);
      await ctx.pad.connect(ctx.creator).createRewardToken(...args);
      const token = await ethers.getContractAt("PotatoRewardToken", tokenAddr);
      const info = await ctx.pad.curves(tokenAddr);
      return { ...ctx, token, tokenAddr, info };
    }

    it("launches a reward token through the factory and records its terms", async () => {
      const { pad, tokenAddr, info, creator, locker, npm } = await rewardFixture();
      const terms = await pad.rewardTerms(tokenAddr);
      expect(terms.enabled).to.equal(true);
      expect(terms.creatorFeeBps).to.equal(2500);
      // Same curve mechanics as a plain launch: whole supply locked in the locker.
      expect(info.creator).to.equal(creator.address);
      expect(info.bonded).to.equal(false);
      expect(await npm.ownerOf(info.positionId)).to.equal(await locker.getAddress());
    });

    it("rejects a creator cut at or above the whole creator half", async () => {
      const ctx = await loadFixture(deployFixture);
      const half = await ctx.locker.CREATOR_FEE_SHARE_BPS();
      await expect(
        ctx.pad.connect(ctx.creator).createRewardToken("X", "X", NO_META, salt("X"), half),
      ).to.be.revertedWithCustomError(ctx.pad, "InvalidConfig");
    });

    it("credits holders as the curve is bought, with NO collect() needed", async () => {
      const ctx = await rewardFixture();
      await mine(ANTI_SNIPE + 1);
      await buy(ctx, ctx.alice, ctx.tokenAddr, ethers.parseEther("1"));
      // Alice holds a slice of circulating supply, so swap fees accrue to her
      // straight off the locked position's fee growth.
      expect(await ctx.token.pendingRewards(ctx.alice.address)).to.be.gt(0n);
    });

    it("keeps crediting ABOVE the bond price (the curve runs to maxTick)", async () => {
      const ctx = await rewardFixture();
      await mine(ANTI_SNIPE + 1);
      await buy(ctx, ctx.alice, ctx.tokenAddr, FILL_ETH); // cross the bond tick
      expect(await ctx.pad.bondable(ctx.tokenAddr)).to.equal(true);
      await ctx.pad.bond(ctx.tokenAddr);

      const before = await ctx.token.pendingRewards(ctx.alice.address);
      // Trade well past the bond price: an unbounded upper range means the position
      // is still in range, so holders keep earning instead of stopping at bond.
      await buy(ctx, ctx.bob, ctx.tokenAddr, ethers.parseEther("5"));
      expect(await ctx.token.pendingRewards(ctx.alice.address)).to.be.gt(before);
    });

    it("a plain curve launch has no reward terms and pays the creator the whole half", async () => {
      const ctx = await loadFixture(createFixture);
      const terms = await ctx.pad.rewardTerms(ctx.tokenAddr);
      expect(terms.enabled).to.equal(false);
      expect(terms.creatorFeeBps).to.equal(0);
    });
  });

  describe("security + edge cases (adversarial)", () => {
    it("rejects a forged swap callback from anyone who is not the mid-swap pool", async () => {
      const { pad, alice, tokenAddr } = await loadFixture(createFixture);
      // Outside a dev-buy `_expectedPoolCallback` is address(0), so every caller is
      // rejected. A successful forge would drain the pad's token balance.
      const data = ethers.AbiCoder.defaultAbiCoder().encode(["address"], [tokenAddr]);
      await expect(
        pad.connect(alice).uniswapV3SwapCallback(1, 0, data),
      ).to.be.revertedWithCustomError(pad, "UnexpectedCallback");
    });

    it("reverts bond()/curveProgressBps() for a token the pad never launched", async () => {
      const { pad, weth } = await loadFixture(createFixture);
      const stranger = weth.target as string;
      await expect(pad.bond(stranger)).to.be.revertedWithCustomError(pad, "UnknownToken");
      await expect(pad.curveProgressBps(stranger)).to.be.revertedWithCustomError(pad, "UnknownToken");
      expect(await pad.bondable(stranger)).to.equal(false); // view must not revert
    });

    it("renouncing ownership freezes both admin powers, and the blacklist stays enforced", async () => {
      const { pad, deployer, creator } = await loadFixture(deployFixture);
      await pad.transferOwnership(ethers.ZeroAddress);
      expect(await pad.owner()).to.equal(ethers.ZeroAddress);
      await expect(pad.setBanned("anything", true)).to.be.revertedWithCustomError(pad, "OnlyOwner");
      await expect(pad.transferOwnership(deployer.address)).to.be.revertedWithCustomError(pad, "OnlyOwner");
      // Frozen, not cleared: already-banned words keep rejecting launches.
      await expect(pad.connect(creator).createToken(BANNED_NAME, "OK", NO_META, salt("frozen")))
        .to.be.revertedWithCustomError(pad, "Banned");
    });

    it("redirectFees(address(0)) resets the beneficiary back to the creator", async () => {
      const ctx = await loadFixture(createFixture);
      const { pad, locker, creator, bob, tokenAddr } = ctx;
      const posId = (await pad.curves(tokenAddr)).positionId;
      await locker.redirectFees(posId, bob.address);
      expect(await locker.beneficiaryOf(posId)).to.equal(bob.address);
      await locker.redirectFees(posId, ethers.ZeroAddress);
      expect(await locker.beneficiaryOf(posId)).to.equal(creator.address);
    });

    it("bonding is permissionless: a non-creator, non-owner can crank it", async () => {
      const ctx = await loadFixture(createFixture);
      await mine(ANTI_SNIPE + 1);
      await buy(ctx, ctx.alice, ctx.tokenAddr, FILL_ETH);
      await expect(ctx.pad.connect(ctx.bob).bond(ctx.tokenAddr)).to.emit(ctx.pad, "Bonded");
    });

    it("curveProgressBps stays clamped to 0..10000 across the curve in BOTH orientations", async () => {
      for (const want0 of [true, false]) {
        const ctx = await loadFixture(deployFixture);
        const tokenAddr = await createWithOrientation(ctx, want0, `Bounds${want0}`, "BND");
        await mine(ANTI_SNIPE + 1);
        expect(await ctx.pad.curveProgressBps(tokenAddr)).to.be.lt(10000n); // ~0 at open
        await buy(ctx, ctx.alice, tokenAddr, ethers.parseEther("1"));
        const mid = await ctx.pad.curveProgressBps(tokenAddr);
        expect(mid).to.be.gt(0n);
        expect(mid).to.be.lte(10000n);
        // Overshoot far past the bond tick: must clamp, never wrap or overflow.
        await buy(ctx, ctx.bob, tokenAddr, ethers.parseEther("40"));
        expect(await ctx.pad.curveProgressBps(tokenAddr)).to.equal(10000n);
      }
    });
  });
});
