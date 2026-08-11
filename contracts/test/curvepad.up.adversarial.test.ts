import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, mine } from "@nomicfoundation/hardhat-network-helpers";

/**
 * HigherCurvePad — adversarial, against the LIVE up. deployment on Robinhood.
 *
 * Scoped to the pad as it actually ships: ONE launch type, whose fees split
 * between the creator and the treasury. The holder-rewards and Give-the-Poor
 * lines were removed from this pad, and with them the `ticks()` read that was the
 * port's only silent-failure mode, so the suites that covered those are gone too.
 *
 * What remains is what can still go wrong: the locked position, the fee split,
 * launch griefing, callback authentication, and the fact that BOTH token
 * orientations have to behave identically on a tick grid where the sign flips.
 *
 *   FORK_URL=https://rpc.mainnet.chain.robinhood.com npx hardhat test test/curvepad.up.adversarial.test.ts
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

const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn,address tokenOut,int24 tickSpacing,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)",
];
const WETH_ABI = [
  "function deposit() payable",
  "function approve(address,uint256) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
];
const NPM_ABI = [
  "function ownerOf(uint256) view returns (address)",
  "function positions(uint256) view returns (uint96,address,address,address,int24,int24,int24,uint128 liquidity,uint256,uint256,uint128,uint128)",
  "function decreaseLiquidity((uint256,uint128,uint256,uint256,uint256)) payable returns (uint256,uint256)",
  "function safeTransferFrom(address,address,uint256)",
];
const CL_FACTORY_ABI = [
  "function createPool(address,address,int24,uint160) returns (address)",
  "function getSwapFee(address) view returns (uint24)",
];

const lc = (a: string) => a.toLowerCase();
const FORKED = !!process.env.FORK_URL;

describe("HigherCurvePad — adversarial (live up. fork)", function () {
  this.timeout(600_000);

  before(function () {
    if (!FORKED) {
      console.log("\n    SKIPPED: set FORK_URL to a Robinhood Chain RPC.\n");
      this.skip();
    }
  });

  async function deployPad() {
    const [deployer, treasury, alice, bob, attacker] = await ethers.getSigners();

    // The pad is the deployer's SECOND tx from here: factory, then pad.
    const nonce = await ethers.provider.getTransactionCount(deployer.address);
    const padAddress = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 1 });
    const lockerAddress = ethers.getCreateAddress({ from: padAddress, nonce: 1 });
    const TOTAL_SUPPLY = ethers.parseEther("1000000000");

    const tokenFactory = await (await ethers.getContractFactory("HigherTokenFactory")).deploy(
      padAddress, UP.positionManager, lockerAddress, UP.weth,
      TOTAL_SUPPLY,
    );
    await tokenFactory.waitForDeployment();

    const pad = await (await ethers.getContractFactory("HigherCurvePad")).deploy(
      treasury.address, START_FDV, BOND_FDV,
      UP.clFactory, UP.positionManager, UP.weth, deployer.address, [],
      await tokenFactory.getAddress(),
    );
    await pad.waitForDeployment();
    expect(await pad.getAddress()).to.equal(padAddress);

    const locker = await ethers.getContractAt("HigherFeeLocker", await pad.locker());
    const weth = new ethers.Contract(UP.weth, WETH_ABI, deployer);
    const router = new ethers.Contract(UP.swapRouter, ROUTER_ABI, deployer);
    const npm = new ethers.Contract(UP.positionManager, NPM_ABI, deployer);

    return { deployer, treasury, alice, bob, attacker, pad, locker, tokenFactory, weth, router, npm };
  }

  type Ctx = Awaited<ReturnType<typeof deployPad>>;

  function parseCreated(pad: any, rc: any) {
    for (const log of rc.logs) {
      try {
        const p = pad.interface.parseLog(log);
        if (p?.name === "TokenCreated") {
          return { token: p.args.token as string, pool: p.args.pool as string };
        }
      } catch {
        /* up.'s own logs */
      }
    }
    throw new Error("no TokenCreated");
  }

  /**
   * Grinds a salt until the launch lands on the requested side of WETH.
   *
   * Token ordering is not cosmetic here: it decides the sign of every tick the
   * pad computes and which side of the pool the curve sits on. Half the code
   * paths are only reachable from one orientation, so a suite that takes whatever
   * ordering it happens to get is testing half the pad.
   */
  async function saltFor(ctx: Ctx, sender: string, name: string, symbol: string, wantToken0: boolean) {
    const deployer = await ctx.tokenFactory.getAddress();
    const initCodeHash = await ctx.tokenFactory.initCodeHash(name, symbol);
    const coder = ethers.AbiCoder.defaultAbiCoder();
    for (let i = 0; i < 20_000; i++) {
      const salt = ethers.hexlify(ethers.randomBytes(32));
      const seed = ethers.keccak256(coder.encode(["address", "bytes32"], [sender, salt]));
      const predicted = ethers.getCreate2Address(deployer, seed, initCodeHash);
      if ((lc(predicted) < lc(UP.weth)) === wantToken0) return { salt, predicted };
    }
    throw new Error("no salt found for the requested orientation");
  }

  async function launch(
    ctx: Ctx,
    opts: { name: string; symbol: string; token0: boolean; value?: bigint; who?: any },
  ) {
    const who = opts.who ?? ctx.deployer;
    const { salt, predicted } = await saltFor(ctx, who.address, opts.name, opts.symbol, opts.token0);
    const meta = { imageURI: "", website: "", twitter: "", telegram: "" };
    const tx = await (ctx.pad.connect(who) as any).createToken(
      opts.name, opts.symbol, meta, salt, { value: opts.value ?? 0n },
    );
    const rc = await tx.wait();
    const { token, pool } = parseCreated(ctx.pad, rc);
    // The pad's CREATE2 derivation must match reality, or every orientation test
    // below silently degrades into random sampling.
    expect(lc(token), "landed at the predicted address").to.equal(lc(predicted));
    expect(lc(token) < lc(UP.weth), "landed on the requested side of WETH").to.equal(opts.token0);
    const info = await ctx.pad.curves(token);
    return { token, pool, positionId: info.positionId };
  }

  async function buy(ctx: Ctx, who: any, token: string, ethIn: bigint) {
    const weth = ctx.weth.connect(who) as any;
    await weth.deposit({ value: ethIn });
    await weth.approve(UP.swapRouter, ethIn);
    await (ctx.router.connect(who) as any).exactInputSingle({
      tokenIn: UP.weth, tokenOut: token, tickSpacing: TICK_SPACING, recipient: who.address,
      deadline: (await ethers.provider.getBlock("latest"))!.timestamp + 600,
      amountIn: ethIn, amountOutMinimum: 0, sqrtPriceLimitX96: 0,
    });
  }

  for (const token0 of [true, false]) {
    const side = token0 ? "token0 (below WETH)" : "token1 (above WETH)";

    describe(`orientation: ${side}`, () => {
      it("opens single-sided, holding the whole supply and no WETH", async () => {
        const ctx = await loadFixture(deployPad);
        const l = await launch(ctx, { name: `S ${token0}`, symbol: "SIDE", token0 });

        expect(await ctx.weth.balanceOf(l.pool)).to.equal(0n);
        const erc20 = await ethers.getContractAt("HigherToken", l.token);
        const supply = await ctx.pad.TOTAL_SUPPLY();
        expect(await erc20.balanceOf(l.pool)).to.be.closeTo(supply, supply / 1000n);
        expect(await ctx.npm.ownerOf(l.positionId)).to.equal(await ctx.locker.getAddress());
      });

      it("progresses monotonically and bonds at the ceiling", async () => {
        const ctx = await loadFixture(deployPad);
        const l = await launch(ctx, { name: `B ${token0}`, symbol: "BND", token0 });

        expect(await ctx.pad.curveProgressBps(l.token)).to.equal(0n);
        let prev = 0n;
        for (const amt of ["0.5", "1", "2"]) {
          await buy(ctx, ctx.alice, l.token, ethers.parseEther(amt));
          const p = await ctx.pad.curveProgressBps(l.token);
          expect(p, "progress must never go backwards").to.be.gte(prev);
          expect(p).to.be.lte(10_000n);
          prev = p;
        }

        await buy(ctx, ctx.alice, l.token, ethers.parseEther("40"));
        expect(await ctx.pad.bondable(l.token)).to.equal(true);
        await expect(ctx.pad.bond(l.token)).to.emit(ctx.pad, "Bonded");
        expect(await ctx.pad.curveProgressBps(l.token)).to.equal(10_000n);
        await expect(ctx.pad.bond(l.token)).to.be.revertedWithCustomError(ctx.pad, "AlreadyBonded");
      });
    });
  }

  describe("the locker: principal is unrecoverable", () => {
    async function locked() {
      const ctx = await loadFixture(deployPad);
      const l = await launch(ctx, { name: "Locked", symbol: "LOCK", token0: true });
      return { ctx, l };
    }

    it("nobody can move the position NFT or pull liquidity out of it", async () => {
      const { ctx, l } = await locked();
      const lockerAddr = await ctx.locker.getAddress();

      for (const who of [ctx.deployer, ctx.treasury, ctx.attacker]) {
        await expect(
          (ctx.npm.connect(who) as any).safeTransferFrom(lockerAddr, who.address, l.positionId),
        ).to.be.reverted;
        await expect(
          (ctx.npm.connect(who) as any).decreaseLiquidity([l.positionId, 1n, 0n, 0n, 2n ** 32n]),
        ).to.be.reverted;
      }
      expect(await ctx.npm.ownerOf(l.positionId)).to.equal(lockerAddr);
    });

    it("exposes no function that could ever move the position (frozen ABI)", async () => {
      const { ctx } = await locked();
      const mutators = ctx.locker.interface.fragments
        .filter((f: any) => f.type === "function" && !["view", "pure"].includes(f.stateMutability))
        .map((f: any) => f.name)
        .sort();
      // Anything new here is a deliberate expansion of what the locker can do with
      // custodied liquidity, and should fail until this list is updated on purpose.
      expect(mutators).to.deep.equal([
        "claim", "collect", "collectAndClaim", "redirectFees", "register", "setTreasuryShare",
      ]);
    });

    it("register is pad-only, so no outsider can attach a position", async () => {
      const { ctx, l } = await locked();
      await expect(
        (ctx.locker.connect(ctx.attacker) as any).register(
          l.positionId, l.token, ctx.attacker.address, ethers.ZeroAddress, 0,
        ),
      ).to.be.revertedWithCustomError(ctx.locker, "OnlyPad");
    });

    it("the principal survives real trading and repeated harvests, to the wei", async () => {
      const { ctx, l } = await locked();
      const before = (await ctx.npm.positions(l.positionId))[7];
      for (let i = 0; i < 3; i++) {
        await buy(ctx, ctx.alice, l.token, ethers.parseEther("0.4"));
        await (ctx.locker.connect(ctx.attacker) as any).collect(l.positionId);
      }
      // Harvesting takes FEES. It must never touch the position's liquidity.
      expect((await ctx.npm.positions(l.positionId))[7]).to.equal(before);
    });
  });

  describe("the fee split", () => {
    it("pays treasury and creator exactly, with nothing created or lost", async () => {
      const ctx = await loadFixture(deployPad);
      const l = await launch(ctx, { name: "Split", symbol: "SPL", token0: true, who: ctx.alice });
      await buy(ctx, ctx.bob, l.token, ethers.parseEther("1"));

      const treasuryBefore = await ethers.provider.getBalance(ctx.treasury.address);
      const rc = await (await (ctx.locker.connect(ctx.attacker) as any).collect(l.positionId)).wait();

      let weth0 = 0n;
      for (const log of rc.logs) {
        try {
          const p = ctx.locker.interface.parseLog(log);
          if (p?.name === "FeesCollected") {
            // WETH is token1 whenever the LAUNCH token sorts below it, which is
            // the orientation this test forces. Picking the wrong leg here reads
            // the launched-token fees, which the locker burns, so the assertion
            // would look like "no fees" rather than like a bug.
            weth0 = (lc(UP.weth) < lc(l.token) ? p.args.amount0 : p.args.amount1) as bigint;
          }
        } catch {
          /* not ours */
        }
      }
      expect(weth0, "the buy must have booked WETH fees").to.be.gt(0n);

      // Mirror the locker's rounding DIRECTION, not just its ratio. It floors the
      // treasury cut and hands the creator the remainder; computing the creator
      // side first and subtracting rounds the other way and lands 1 wei out on an
      // odd amount. A test that disagrees by a wei is a test that will flake.
      const treasuryBps = await ctx.locker.treasuryShareBps(l.positionId);
      const treasuryCut = (weth0 * treasuryBps) / 10_000n;
      const creatorCut = weth0 - treasuryCut;

      // Treasury is PUSHED, creator is PULL. Together they are the whole fee.
      expect(await ethers.provider.getBalance(ctx.treasury.address)).to.equal(
        treasuryBefore + treasuryCut,
      );
      expect(await ctx.locker.claimable(UP.weth, ctx.alice.address)).to.equal(creatorCut);
      expect(treasuryCut + creatorCut).to.equal(weth0);
      // And nothing is credited to the caller who cranked it.
      expect(await ctx.locker.claimable(UP.weth, ctx.attacker.address)).to.equal(0n);
    });
  });

  describe("launch griefing", () => {
    it("relocates around an attacker's pre-created hostile pool", async () => {
      const ctx = await loadFixture(deployPad);
      const name = "Grief";
      const symbol = "GRF";
      const { salt, predicted } = await saltFor(ctx, ctx.alice.address, name, symbol, true);

      // The attacker front-runs the launch by opening the pool at the address the
      // pad is about to use, at a price of their choosing.
      const factory = new ethers.Contract(UP.clFactory, CL_FACTORY_ABI, ctx.attacker);
      await (factory as any).createPool(predicted, UP.weth, TICK_SPACING, 2n ** 96n);

      // The pad must not adopt it. Its salt loop skips any candidate that already
      // has a pool, so the launch lands somewhere else rather than opening a curve
      // at a price the pad did not choose.
      const meta = { imageURI: "", website: "", twitter: "", telegram: "" };
      const rc = await (await (ctx.pad.connect(ctx.alice) as any).createToken(
        name, symbol, meta, salt,
      )).wait();
      const { token } = parseCreated(ctx.pad, rc);
      expect(lc(token), "must NOT have adopted the hostile pool").to.not.equal(lc(predicted));
    });

    it("rejects bond() and curveProgressBps() for a token it never launched", async () => {
      const ctx = await loadFixture(deployPad);
      await expect(ctx.pad.bond(UP.weth)).to.be.revertedWithCustomError(ctx.pad, "UnknownToken");
      await expect(ctx.pad.curveProgressBps(UP.weth)).to.be.revertedWithCustomError(
        ctx.pad, "UnknownToken",
      );
      expect(await ctx.pad.bondable(UP.weth)).to.equal(false);
    });
  });

  describe("callback authentication", () => {
    it("rejects a forged swap callback from a stranger", async () => {
      const ctx = await loadFixture(deployPad);
      const l = await launch(ctx, { name: "CB", symbol: "CB", token0: true });
      const data = ethers.AbiCoder.defaultAbiCoder().encode(["address"], [l.token]);

      // `_expectedPoolCallback` is only set for the duration of the pad's own dev
      // buy, so outside one there is no caller the pad will accept — including the
      // real pool.
      for (const who of [ctx.attacker, ctx.deployer]) {
        await expect(
          (ctx.pad.connect(who) as any).uniswapV3SwapCallback(1n, 1n, data),
        ).to.be.revertedWithCustomError(ctx.pad, "UnexpectedCallback");
      }
    });

    it("refuses stray ETH from anyone but WETH", async () => {
      const ctx = await loadFixture(deployPad);
      await expect(
        ctx.attacker.sendTransaction({
          to: await ctx.pad.getAddress(),
          value: ethers.parseEther("1"),
        }),
      ).to.be.reverted;
    });
  });

  describe("dynamic swap fees", () => {
    it("accounts fees at whatever rate the fee module returns, never a hardcoded 1%", async () => {
      const ctx = await loadFixture(deployPad);
      const l = await launch(ctx, { name: "Dyn", symbol: "DYN", token0: true });

      const factory = new ethers.Contract(UP.clFactory, CL_FACTORY_ABI, ethers.provider);
      const live = Number(await (factory as any).getSwapFee(l.pool));

      const ethIn = ethers.parseEther("1");
      await buy(ctx, ctx.alice, l.token, ethIn);
      const rc = await (await (ctx.locker.connect(ctx.attacker) as any).collect(l.positionId)).wait();
      let weth0 = 0n;
      for (const log of rc.logs) {
        try {
          const p = ctx.locker.interface.parseLog(log);
          if (p?.name === "FeesCollected") {
            weth0 = (lc(UP.weth) < lc(l.token) ? p.args.amount0 : p.args.amount1) as bigint;
          }
        } catch {
          /* not ours */
        }
      }

      // Derived from the LIVE rate rather than from 1%. up. resolves the fee
      // per-swap through a replaceable module, so a hardcoded expectation here
      // would pass today and start lying the moment that module is retuned.
      const expected = (ethIn * BigInt(live)) / 1_000_000n;
      expect(weth0).to.be.gt(0n);
      expect(weth0).to.be.closeTo(expected, expected / 20n);
    });
  });
});
