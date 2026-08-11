import { expect } from "chai";
import { ethers, network } from "hardhat";
import { loadFixture, mine } from "@nomicfoundation/hardhat-network-helpers";

/**
 * HigherCurvePad — against the LIVE up. (Slipstream) deployment on Robinhood Chain.
 *
 * This suite deliberately does NOT mock the DEX. The entire risk surface of the up.
 * port is ABI compatibility with one specific deployed `CLPool` implementation, and
 * a hand-written mock would reproduce our assumptions about that implementation
 * rather than test them. In particular the `ticks()` field order — Slipstream's two
 * extra fields push `feeGrowthOutside0/1X128` from indices 2,3 to 3,4 — is exactly
 * the kind of bug a mock written from the same misunderstanding would hide.
 *
 * Run it with a fork:
 *
 *   FORK_URL=https://rpc.mainnet.chain.robinhood.com \
 *     npx hardhat test test/curvepad.up.test.ts
 *
 * Without FORK_URL the whole suite skips rather than passing vacuously — a green
 * run that never touched Slipstream would be worse than no run at all.
 */

// Live up. deployment, chainId 4663. Source: https://up33.xyz/docs/security
const UP = {
  clFactory: "0x1ac9dB4a2608ba45D6127B1737949b51Bb54B7F3",
  positionManager: "0x07F44c47743A2f36414A82b9F558ECFCf0EEdCEf",
  swapRouter: "0xC062b870E813fcA720f1e002c234369Ab3aB9415",
  quoter: "0x03983AB2C057a2eac211ff01738a1e49ff325B49",
  weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
} as const;

/** up.'s 1% tier. NOT 200, which is 1% on Uniswap V3 and 0.3% here. */
const TICK_SPACING = 2000;
const POOL_FEE = 10_000;

const CL_FACTORY_ABI = [
  "function getPool(address,address,int24) view returns (address)",
  "function tickSpacingToFee(int24) view returns (uint24)",
  "function getSwapFee(address) view returns (uint24)",
  "function getUnstakedFee(address) view returns (uint24)",
];
const CL_POOL_ABI = [
  "function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,bool)",
  "function feeGrowthGlobal0X128() view returns (uint256)",
  "function feeGrowthGlobal1X128() view returns (uint256)",
  "function fee() view returns (uint24)",
  "function tickSpacing() view returns (int24)",
  "function gauge() view returns (address)",
  "function unstakedFee() view returns (uint24)",
  "function token0() view returns (address)",
  "function liquidity() view returns (uint128)",
];
const NPM_ABI = [
  "function positions(uint256) view returns (uint96,address,address token0,address token1,int24 tickSpacing,int24 tickLower,int24 tickUpper,uint128 liquidity,uint256,uint256,uint128,uint128)",
  "function ownerOf(uint256) view returns (address)",
];
const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn,address tokenOut,int24 tickSpacing,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)",
];
const WETH_ABI = [
  "function deposit() payable",
  "function approve(address,uint256) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
];

/**
 * Pulls the `TokenCreated` args out of a launch receipt.
 *
 * The receipt also carries logs from up.'s factory, pool and NPM, which this
 * pad's interface cannot decode, so `parseLog` throws on them rather than
 * returning null. Hence the try/catch filter.
 */
function created(
  pad: any,
  rc: any,
): { token: string; pool: string } {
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

// Live pad parameters. On the 2000 grid these snap to ~1.383 ETH open and
// ~22.74 ETH bond — see docs/UP_PORT.md for why the targets and the actuals differ
// by more here than they do on Uniswap's 200 grid.
const START_FDV = ethers.parseEther("1.3");
const BOND_FDV = ethers.parseEther("23");
const ANTI_SNIPE_BLOCKS = 20n;

describe("HigherCurvePad (live up./Slipstream fork)", function () {
  this.timeout(300_000);

  before(function () {
    if (!FORKED) {
      console.log(
        "\n    SKIPPED: set FORK_URL to a Robinhood Chain RPC to run the up. suite.\n" +
          "    e.g. FORK_URL=https://rpc.mainnet.chain.robinhood.com npx hardhat test test/curvepad.up.test.ts\n",
      );
      this.skip();
    }
  });

  async function deployPad() {
    const [deployer, treasury, alice, bob] = await ethers.getSigners();

    const clFactory = new ethers.Contract(UP.clFactory, CL_FACTORY_ABI, deployer);
    const npm = new ethers.Contract(UP.positionManager, NPM_ABI, deployer);
    const weth = new ethers.Contract(UP.weth, WETH_ABI, deployer);
    const router = new ethers.Contract(UP.swapRouter, ROUTER_ABI, deployer);

    // The pad's locker is its own first CREATE (nonce 1), and the factory must
    // name both pad and locker before the pad exists — so predict both. The pad is
    // the deployer's SECOND transaction from here: tokenFactory, then the pad.
    const padNonce = await ethers.provider.getTransactionCount(deployer.address);
    const padAddress = ethers.getCreateAddress({ from: deployer.address, nonce: padNonce + 1 });
    const lockerAddress = ethers.getCreateAddress({ from: padAddress, nonce: 1 });

    const TOTAL_SUPPLY = ethers.parseEther("1000000000");
    const MAX_WALLET = TOTAL_SUPPLY / 50n;

    const tokenFactory = await (
      await ethers.getContractFactory("HigherTokenFactory")
    ).deploy(
      padAddress,
      UP.positionManager,
      lockerAddress,
      UP.weth,
      TOTAL_SUPPLY,
    );
    await tokenFactory.waitForDeployment();

    const pad = await (
      await ethers.getContractFactory("HigherCurvePad")
    ).deploy(
      treasury.address,
      START_FDV,
      BOND_FDV,
      UP.clFactory,
      UP.positionManager,
      UP.weth,
      deployer.address,
      [],
      await tokenFactory.getAddress(),
    );
    await pad.waitForDeployment();
    expect(await pad.getAddress()).to.equal(padAddress);
    expect(await pad.locker()).to.equal(lockerAddress);

    return { deployer, treasury, alice, bob, pad, clFactory, npm, weth, router };
  }

  /**
   * Buys `ethIn` worth of `token` through up.'s router, as `who`.
   *
   * Callers must mine past the anti-snipe window first (see {openWindow}) for any
   * buy above 2% of supply. When {PotatoToken} rejects an over-cap transfer,
   * Slipstream's TransferHelper swallows the custom error and re-reverts with the
   * bare string 'TF' — so an anti-snipe rejection surfaces here as an unhelpful
   * transfer failure rather than as `MaxWalletExceeded`. Worth knowing before
   * debugging a 'TF' on a fresh launch.
   */
  async function buy(ctx: Awaited<ReturnType<typeof deployPad>>, who: any, token: string, ethIn: bigint) {
    const weth = ctx.weth.connect(who) as any;
    await weth.deposit({ value: ethIn });
    await weth.approve(UP.swapRouter, ethIn);
    await (ctx.router.connect(who) as any).exactInputSingle({
      tokenIn: UP.weth,
      tokenOut: token,
      tickSpacing: TICK_SPACING,
      recipient: who.address,
      deadline: (await ethers.provider.getBlock("latest"))!.timestamp + 600,
      amountIn: ethIn,
      amountOutMinimum: 0,
      sqrtPriceLimitX96: 0,
    });
  }

  describe("the venue itself", () => {
    it("up.'s factory agrees that spacing 2000 is the 1% tier (and 200 is not)", async () => {
      const { clFactory } = await loadFixture(deployPad);
      // This is the whole reason TICK_SPACING is 2000 rather than the 200 copied
      // across from the Uniswap pad. If this assertion ever flips, the pad's
      // constructor guard will refuse to deploy — which is the intended outcome.
      expect(await clFactory.tickSpacingToFee(TICK_SPACING)).to.equal(POOL_FEE);
      expect(await clFactory.tickSpacingToFee(200)).to.equal(3000);
    });

    it("the pad refuses to deploy against a factory whose 2000 is not 1%", async () => {
      const [deployer, treasury] = await ethers.getSigners();
      // A REAL factory that answers 0.3% for spacing 2000 — the failure mode worth
      // guarding, since a factory that simply lacks the function would revert for
      // the trivial reason that the call has no target.
      const wrong = await (await ethers.getContractFactory("MockCLFactoryWrongTier")).deploy();
      await wrong.waitForDeployment();

      const padFactory = await ethers.getContractFactory("HigherCurvePad");
      await expect(
        padFactory.deploy(
          treasury.address,
          START_FDV,
          BOND_FDV,
          await wrong.getAddress(),
          UP.positionManager,
          UP.weth,
          deployer.address,
          [],
        ethers.ZeroAddress,
        ),
      ).to.be.revertedWithCustomError(padFactory, "WrongFeeTier");
    });
  });

  describe("launching", () => {
    it("opens a single-sided 1% curve in a real up. pool, held by the locker", async () => {
      const ctx = await loadFixture(deployPad);
      const { pad, clFactory, npm } = ctx;

      const tx = await pad.createToken(
        "Up Potato",
        "UPTATO",
        { imageURI: "ipfs://x", website: "", twitter: "", telegram: "" },
        ethers.hexlify(ethers.randomBytes(32)),
      );
      const rc = await tx.wait();
      const { token, pool } = created(pad, rc!);

      // The pool is a genuine up. pool at the spacing we asked for.
      expect(await clFactory.getPool(token, UP.weth, TICK_SPACING)).to.equal(pool);
      const p = new ethers.Contract(pool, CL_POOL_ABI, ethers.provider);
      expect(await p.tickSpacing()).to.equal(TICK_SPACING);
      expect(await p.fee()).to.equal(POOL_FEE);
      // NB: the pool's ACTIVE `liquidity()` is deliberately not asserted here. It
      // is orientation-dependent for a single-sided position and legitimately zero
      // half the time: when the launch token sorts as token1 the range is
      // [minTick, -tickFloor] and the pool opens exactly AT the upper bound, which
      // is exclusive. The position is still fully funded either way — that is what
      // the balance and `positions()` assertions below actually establish.

      // No gauge, so the locked position is unstaked and keeps 100% of its fees.
      // If this ever stops holding, the locker's revenue is being skimmed — see
      // docs/UP_PORT.md.
      expect(await p.gauge()).to.equal(ethers.ZeroAddress);
      expect(await p.unstakedFee()).to.equal(0);
      expect(await clFactory.getUnstakedFee(pool)).to.equal(0);

      // The position: single-sided, at our spacing, owned by the locker forever.
      const info = await pad.curves(token);
      const pos = await npm.positions(info.positionId);
      expect(pos.tickSpacing).to.equal(TICK_SPACING);
      expect(pos.liquidity).to.be.gt(0n);
      expect(await npm.ownerOf(info.positionId)).to.equal(await pad.locker());

      // Opened at the floor tick, so every token sits above the price: the pool
      // custodies the entire supply and not one wei of WETH. This is the actual
      // single-sided guarantee — the pad's own `NotSingleSided` check enforces it
      // at mint, and this confirms it survived the round trip through up.'s NPM.
      const wethErc20 = new ethers.Contract(UP.weth, WETH_ABI, ethers.provider);
      expect(await wethErc20.balanceOf(pool)).to.equal(0n);
      const launched = await ethers.getContractAt("PotatoToken", token);
      expect(await launched.balanceOf(pool)).to.be.closeTo(
        await pad.TOTAL_SUPPLY(),
        (await pad.TOTAL_SUPPLY()) / 1000n, // the mint tolerates <0.1% dust
      );
    });

    it("reports the SNAPPED open/bond FDVs, not the targets", async () => {
      const { pad } = await loadFixture(deployPad);
      expect(await pad.targetStartFdv()).to.equal(START_FDV);
      expect(await pad.targetTopFdv()).to.equal(BOND_FDV);

      // The 2000 grid moves both, and the pad is honest about where they landed.
      const openEth = Number(ethers.formatEther(await pad.actualStartFdv()));
      const bondEth = Number(ethers.formatEther(await pad.actualTopFdv()));
      expect(openEth).to.be.closeTo(1.383, 0.01);
      expect(bondEth).to.be.closeTo(22.74, 0.05);
      expect(await pad.tickFloor()).to.equal(-204000);
      expect(await pad.tickCeil()).to.equal(-176000);
    });
  });

  describe("the curve", () => {
    it("progresses and bonds as price crosses the ceiling", async () => {
      const ctx = await loadFixture(deployPad);
      const { pad, alice } = ctx;

      const rc = await (
        await pad.createToken(
          "Up Bond",
          "UPBOND",
          { imageURI: "", website: "", twitter: "", telegram: "" },
          ethers.hexlify(ethers.randomBytes(32)),
        )
      ).wait();
      const { token } = created(pad, rc!);

      expect(await pad.curveProgressBps(token)).to.equal(0n);
      expect(await pad.bondable(token)).to.equal(false);
      await buy(ctx, alice, token, ethers.parseEther("2"));
      const mid = await pad.curveProgressBps(token);
      expect(mid).to.be.gt(0n);
      expect(mid).to.be.lt(10_000n);

      // Push past the bond price. The curve holds the entire supply, so this takes
      // real ETH — that is the point of the ceiling.
      await buy(ctx, alice, token, ethers.parseEther("40"));
      expect(await pad.bondable(token)).to.equal(true);
      await expect(pad.bond(token)).to.emit(pad, "Bonded");
      expect(await pad.curveProgressBps(token)).to.equal(10_000n);
      expect((await pad.curves(token)).bonded).to.equal(true);
      await expect(pad.bond(token)).to.be.revertedWithCustomError(pad, "AlreadyBonded");
    });

    it("a dev buy has NO wallet cap: a large one lands in full", async () => {
      const ctx = await loadFixture(deployPad);
      const { pad, alice } = ctx;

      // This is the inverse of the assertion that used to live here. The pad no
      // longer enforces a max wallet, so a dev buy that would once have reverted
      // with DevBuyExceedsCap now simply fills, and the creator can hold as much
      // of the curve as their ETH reaches.
      const rc = await (
        await (pad.connect(alice) as any).createToken(
          "Up Dev",
          "UPDEV",
          { imageURI: "", website: "", twitter: "", telegram: "" },
          ethers.hexlify(ethers.randomBytes(32)),
          { value: ethers.parseEther("5") },
        )
      ).wait();
      const { token } = created(pad, rc!);
      const erc20 = await ethers.getContractAt("HigherToken", token);

      const held = await erc20.balanceOf(alice.address);
      const supply = await pad.TOTAL_SUPPLY();
      expect(held).to.be.gt(0n);
      // Well past the old 2% ceiling, which is the point.
      expect(held).to.be.gt(supply / 50n);
    });
  });
});
