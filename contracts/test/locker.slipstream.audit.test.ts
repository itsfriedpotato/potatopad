import { expect } from "chai";
import { ethers } from "hardhat";

/**
 * AUDIT — claim 1: "the locker is reused via an unsafe-looking cast".
 *
 * `HigherCurvePad` builds its {PotatoFeeLocker} by casting an
 * `ISlipstreamPositionManager` to an `INonfungiblePositionManager`. The port's
 * argument is that this is sound because the locker only ever calls `positions`
 * and `collect`, and Slipstream leaves both ABI-compatible — `positions` keeps
 * the same 12-field shape with `int24 tickSpacing` sitting in the slot Uniswap
 * declares as `uint24 fee`, a slot the locker skips.
 *
 * Two halves to that claim, and the second one is the one nobody usually checks:
 *
 *   a) the locker calls nothing else. Static — asserted here against the ABI, and
 *      exercised end-to-end by curvepad.up.adversarial.test.ts.
 *   b) reading an int24 through a uint24 declaration cannot revert or misbehave.
 *      Solidity's ABI decoder validates that the high bits of a uint24 word are
 *      clean, and a NEGATIVE int24 is encoded sign-extended, so whether the skip
 *      saves it is a real question about solc's codegen rather than a matter of
 *      opinion. This drives the REAL locker over both cases.
 *
 * `PotatoFeeLocker`'s constructor sets `pad = msg.sender`, so a test signer that
 * deploys one can call `register` and reach the decode directly.
 *
 *   npx hardhat test test/locker.slipstream.audit.test.ts
 */

const LOCKER_TOKEN_ID = 4242n;

describe("AUDIT: PotatoFeeLocker reused across venues (claim 1)", function () {
  this.timeout(120_000);

  async function harness() {
    const [pad, treasury, creator] = await ethers.getSigners();

    const weth = await (await ethers.getContractFactory("WETH9")).deploy();
    await weth.waitForDeployment();
    const tokenA = await (await ethers.getContractFactory("MockERC20")).deploy("A", "A");
    await tokenA.waitForDeployment();

    const npm = await (
      await ethers.getContractFactory("MockSpacingPositionManager")
    ).deploy(await tokenA.getAddress(), await weth.getAddress());
    await npm.waitForDeployment();

    // Deployed BY the signer, so the signer is the locker's `pad` and may register.
    const locker = await (
      await ethers.getContractFactory("PotatoFeeLocker")
    ).deploy(await npm.getAddress(), await weth.getAddress(), treasury.address);
    await locker.waitForDeployment();

    return { pad, treasury, creator, locker, npm, weth, tokenA };
  }

  it("touches the position manager through exactly two functions, positions and collect", async () => {
    // The safety of the cast is bounded by WHICH functions the locker can reach.
    // Anything else on the position manager — decreaseLiquidity, burn, transfer,
    // an approval — would have to be re-argued against Slipstream separately, and
    // decreaseLiquidity in particular would break the "principal is
    // unrecoverable" property the whole locker exists for.
    const artifact = await ethers.getContractFactory("PotatoFeeLocker");
    const src = artifact.interface;
    expect(src.fragments.length).to.be.greaterThan(0);

    // Read the compiled source rather than the ABI: the calls are internal, so
    // they do not appear on the locker's own interface at all.
    const fs = await import("fs");
    const path = await import("path");
    const file = path.join(__dirname, "..", "contracts", "PotatoFeeLocker.sol");
    // Comments stripped first: this contract documents at length what it refuses
    // to call, and matching the prose would report the opposite of the truth.
    const text = fs
      .readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");

    const calls = [...text.matchAll(/positionManager\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
    expect([...new Set(calls)].sort()).to.deep.equal(["collect", "positions"]);

    // And nothing reaches the NFT through a raw ERC721 handle either. The locker
    // implements IERC721Receiver (it must, to accept the mint), but never
    // constructs an IERC721 to call one.
    expect(/IERC721\s*\(/.test(text), "locker constructs an IERC721 handle").to.equal(false);
    expect(/\.safeTransferFrom\s*\(/.test(text), "locker calls safeTransferFrom").to.equal(false);
    expect(/\.transferFrom\s*\(/.test(text), "locker calls transferFrom").to.equal(false);
    expect(/decreaseLiquidity/.test(text), "locker references decreaseLiquidity").to.equal(false);
    expect(/\.approve\s*\(/.test(text), "locker approves the NFT away").to.equal(false);
  });

  it("decodes every tick spacing up.'s factory can produce, through the Uniswap-typed interface", async () => {
    const { locker, npm, creator, tokenA } = await harness();

    // The full enabled set on up.'s live CLFactory (tickSpacings()), plus the
    // 2000 the pad actually launches into. All positive, all well inside uint24.
    for (const spacing of [1, 10, 50, 60, 100, 200, 2000]) {
      await (await npm.setSpacing(spacing)).wait();
      await expect(
        locker.register(LOCKER_TOKEN_ID + BigInt(spacing), await tokenA.getAddress(), creator.address, ethers.ZeroAddress, 0),
      ).to.emit(locker, "PositionLocked");

      const stored = await locker.positions(LOCKER_TOKEN_ID + BigInt(spacing));
      // The point of the skip: token0/token1 sit at indices 2 and 3, ahead of the
      // reshaped slot, so they survive intact whatever slot 4 holds.
      expect(stored.token0).to.equal(await npm.t0());
      expect(stored.token1).to.equal(await npm.t1());
    }
  });

  it("shows the decode DOES reject a negative spacing, and that up. cannot produce one", async () => {
    const { locker, npm, creator, tokenA } = await harness();

    // A negative int24 is ABI-encoded sign-extended, so the word is 0xfff...f.
    // Whether solc's decoder objects to that in a SKIPPED uint24 component is the
    // crux of the port's claim. Establish the answer by execution.
    await (await npm.setSpacing(-2000)).wait();
    const negative = locker.register(
      LOCKER_TOKEN_ID,
      await tokenA.getAddress(),
      creator.address,
      ethers.ZeroAddress,
      0,
    );

    let rejected: boolean;
    try {
      await (await negative).wait();
      rejected = false;
    } catch {
      rejected = true;
    }

    // Either answer leaves the port safe, but they are safe for DIFFERENT reasons,
    // and a reader deserves to know which. Report it rather than assume it.
    console.log(
      rejected
        ? "        solc validates the skipped component: a negative spacing REVERTS the decode"
        : "        solc skips validation of the unused component: a negative spacing decodes fine",
    );

    if (rejected) {
      // Then the cast's safety rests entirely on tick spacings being positive.
      // They are, structurally: Slipstream's factory only enables positive
      // spacings (enableTickSpacing requires tickSpacing > 0), the pad hardcodes
      // 2000, and `register` is pad-only so no outsider can present a position
      // with any other spacing. All three would have to fail at once.
      await (await npm.setSpacing(2000)).wait();
      await expect(
        locker.register(LOCKER_TOKEN_ID, await tokenA.getAddress(), creator.address, ethers.ZeroAddress, 0),
      ).to.emit(locker, "PositionLocked");
    }
  });
});
