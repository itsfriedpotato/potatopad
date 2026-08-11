import { expect } from "chai";
import { ethers } from "hardhat";

/**
 * AUDIT — claim 3: "coarse-grid tick math".
 *
 * `HigherCurvePad` snaps its opening and bond ticks to multiples of 2000 where
 * `PotatoCurvePad` snaps to 200, using the SAME `_alignToSpacing` / `_rangeFor` /
 * `_sqrtPriceX96FromFdv` / `_fdvFromSqrtPriceX96` source. The question this file
 * answers by EXECUTION rather than by arithmetic is whether the 10x coarser grid
 * can put a tick outside `TickMath`'s range, invert the band, or make the pad
 * deploy with a band that silently disagrees with what it reports.
 *
 * The pad derives its whole band BEFORE it verifies the token-factory wiring, so
 * driving the constructor with {MockPadWiringStub} observes the real derivation
 * at a fraction of the cost of a full deployment. No fork needed: none of this
 * touches a pool.
 *
 *   npx hardhat test test/curvepad.up.tickband.audit.test.ts
 */

const TOTAL_SUPPLY = 10n ** 27n;
const Q192 = 1n << 192n;

/** Integer sqrt, matching OpenZeppelin `Math.sqrt`'s floor semantics. */
function isqrt(n: bigint): bigint {
  if (n === 0n) return 0n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** The pad's `_sqrtPriceX96FromFdv`, minus the uint160 cast — see the dead-cast test. */
function sqrtPriceFromFdv(fdv: bigint): bigint {
  return isqrt((fdv * Q192) / TOTAL_SUPPLY);
}

type Outcome =
  | { ok: true; tickFloor: bigint; tickCeil: bigint; startFdv: bigint; topFdv: bigint }
  | { ok: false; reason: string };

describe("AUDIT: HigherCurvePad coarse-grid tick band (claim 3)", function () {
  this.timeout(600_000);

  async function harness() {
    const [deployer, treasury] = await ethers.getSigners();

    const clFactory = await (await ethers.getContractFactory("MockCLFactoryRightTier")).deploy();
    await clFactory.waitForDeployment();
    const stub = await (await ethers.getContractFactory("MockPadWiringStub")).deploy();
    await stub.waitForDeployment();

    const upPad = await ethers.getContractFactory("HigherCurvePad");
    const uniPad = await ethers.getContractFactory("PotatoCurvePad");

    // Any non-zero address passes the pad's zero-checks; nothing in the
    // constructor's band derivation calls either of these.
    const DUMMY_NPM = "0x00000000000000000000000000000000000000A1";
    const DUMMY_WETH = "0x00000000000000000000000000000000000000B2";

    /**
     * Runs one pad constructor at (startFdv, bondFdv) and reports the band it
     * derived, or the reason it refused. The stub must name the pad address, and
     * setting it costs a transaction, so the pad lands one nonce later.
     */
    async function band(which: "up" | "uni", startFdv: bigint, bondFdv: bigint): Promise<Outcome> {
      const factory = which === "up" ? upPad : uniPad;
      const nonce = await ethers.provider.getTransactionCount(deployer.address);
      const padAddress = ethers.getCreateAddress({ from: deployer.address, nonce: nonce + 1 });
      const lockerAddress = ethers.getCreateAddress({ from: padAddress, nonce: 1 });
      await (await stub.set(padAddress, lockerAddress)).wait();

      try {
        // The two pads no longer share a constructor. HigherCurvePad ships a
        // single launch type, so it dropped the tier registry and the poor-token
        // factory; PotatoCurvePad still takes both. Same band derivation either
        // way, which is the whole point of comparing them here.
        // HigherCurvePad no longer takes an anti-snipe window: the max-wallet cap
        // it governed has been removed. PotatoCurvePad still takes one.
        const common = [
          treasury.address,
          startFdv,
          bondFdv,
          which === "up" ? await clFactory.getAddress() : DUMMY_NPM,
          DUMMY_NPM,
          DUMMY_WETH,
          deployer.address,
          [] as string[],
        ];
        const pad = await factory.deploy(
          ...(which === "up"
            ? [...common, await stub.getAddress()]
            : [
                treasury.address, startFdv, bondFdv, 20n, DUMMY_NPM, DUMMY_NPM, DUMMY_WETH,
                deployer.address, [] as string[], ethers.ZeroAddress,
                await stub.getAddress(), ethers.ZeroAddress,
              ]),
        );
        await pad.waitForDeployment();
        expect(await pad.getAddress()).to.equal(padAddress);
        return {
          ok: true,
          tickFloor: BigInt(await (pad as any).tickFloor()),
          tickCeil: BigInt(await (pad as any).tickCeil()),
          startFdv: BigInt(await (pad as any).actualStartFdv()),
          topFdv: BigInt(await (pad as any).actualTopFdv()),
        };
      } catch (e: any) {
        const s = `${e.shortMessage ?? ""} ${e.message ?? ""}`;
        // A failed deploy leaves the nonce consumed, which is fine: every sample
        // re-reads it. Classify by what the pad refused with.
        if (s.includes("TickRangeInvalid")) return { ok: false, reason: "TickRangeInvalid" };
        if (s.includes("InvalidConfig")) return { ok: false, reason: "InvalidConfig" };
        if (s.includes("out-of-bounds") || s.includes("overflow") || s.includes("0x11")) {
          return { ok: false, reason: "Panic(overflow)" };
        }
        if (s.includes("'T'") || s.includes(" T ") || s.includes("reverted with reason string 'T'")) {
          return { ok: false, reason: "TickMath('T')" };
        }
        return { ok: false, reason: s.slice(0, 120) };
      }
    }

    return { band };
  }

  describe("the band is well-formed wherever the pad agrees to deploy", () => {
    it("never lands a tick outside TickMath's range, never inverts, and always reports the snapped band", async () => {
      const { band } = await harness();

      // Log-spaced across every FDV a launchpad could plausibly be configured
      // with, plus four decades past it, plus the pathological tail.
      const targets: bigint[] = [];
      for (const exp of [0, 3, 6, 9, 12, 15, 18, 20, 22, 24, 27, 30, 36, 42, 45]) {
        targets.push(10n ** BigInt(exp));
        targets.push(10n ** BigInt(exp) * 3n);
      }

      let deployed = 0;
      const refusals: Record<string, number> = {};

      for (const t of targets) {
        const r = await band("up", t, t * 20n);
        if (!r.ok) {
          refusals[r.reason] = (refusals[r.reason] ?? 0) + 1;
          continue;
        }
        deployed++;

        // 1. Both ticks are on the 2000 grid and inside TickMath's range. A tick
        //    outside it would have reverted, but assert the invariant anyway so a
        //    future grid change is caught rather than assumed.
        expect(r.tickFloor % 2000n, `floor ${r.tickFloor} off-grid at fdv ${t}`).to.equal(0n);
        expect(r.tickCeil % 2000n, `ceil ${r.tickCeil} off-grid at fdv ${t}`).to.equal(0n);
        for (const tick of [r.tickFloor, r.tickCeil]) {
          expect(tick).to.be.greaterThanOrEqual(-887272n);
          expect(tick).to.be.lessThanOrEqual(887272n);
        }
        // `_rangeFor` mirrors tickFloor for a token1 launch, so -tickFloor must be
        // a legal tick too — the mirrored bound is what the position is minted at.
        expect(-r.tickFloor).to.be.greaterThanOrEqual(-887272n);
        expect(-r.tickCeil).to.be.greaterThanOrEqual(-887272n);

        // 2. The band is ordered, and the reported FDVs agree with that order.
        expect(r.tickCeil, `band inverted at fdv ${t}`).to.be.greaterThan(r.tickFloor);
        expect(r.topFdv, `reported FDVs inverted at fdv ${t}`).to.be.greaterThan(r.startFdv);

        // 3. The reported FDVs are the SNAPPED ones, within the grid's own step.
        //    Rounding to the nearest multiple of 2000 moves price by at most
        //    1.0001^1000 ~ 10.5%, so the report must sit inside that of the ask.
        //
        //    Only meaningful once the FDV is large enough that integer division
        //    is not the dominant error: `_fdvFromSqrtPriceX96` floors, so an ask
        //    of a few wei legitimately reports 0. That is a reporting artifact of
        //    a nonsensical configuration, not a band defect — the tick checks
        //    above still apply to it.
        if (t >= 10n ** 12n) {
          expect(r.startFdv).to.be.greaterThan((t * 88n) / 100n);
          expect(r.startFdv).to.be.lessThan((t * 113n) / 100n);
        }
      }

      console.log(`        deployed ${deployed}/${targets.length}; refusals:`, refusals);
      expect(deployed).to.be.greaterThan(15);
    });

    it("moves both bounds monotonically with the requested FDV", async () => {
      const { band } = await harness();

      // Within the operational range, a higher ask must never produce a lower
      // band. A non-monotone step would mean the snap is mis-signed somewhere.
      let prevFloor = -(2n ** 30n);
      let prevCeil = -(2n ** 30n);
      for (let i = 0; i <= 24; i++) {
        const start = ethers.parseEther("0.001") * 3n ** BigInt(i);
        const r = await band("up", start, start * 20n);
        expect(r.ok, `unexpected refusal at ${start}`).to.equal(true);
        if (!r.ok) continue;
        expect(r.tickFloor, `floor went backwards at ${start}`).to.be.greaterThanOrEqual(prevFloor);
        expect(r.tickCeil, `ceil went backwards at ${start}`).to.be.greaterThanOrEqual(prevCeil);
        prevFloor = r.tickFloor;
        prevCeil = r.tickCeil;
      }
    });
  });

  describe("the uint160 truncation in _sqrtPriceX96FromFdv", () => {
    it("is unreachable: mulDiv reverts long before the sqrt could exceed 2^160", async () => {
      const { band } = await harness();

      // `_sqrtPriceX96FromFdv` casts to uint160 WITHOUT a bounds check, so a
      // wrapped sqrt would silently open a curve at an unrelated price. That is
      // only reachable if `Math.mulDiv(fdv, 1<<192, TOTAL_SUPPLY)` can produce a
      // value whose sqrt exceeds 2^160 — i.e. a product above 2^320, which does
      // not fit uint256. OpenZeppelin's mulDiv reverts there instead of wrapping.
      const maxProductFdv = ((1n << 256n) - 1n) / (Q192 / TOTAL_SUPPLY);
      const widest = sqrtPriceFromFdv(maxProductFdv - 1n);
      expect(widest).to.be.lessThan(1n << 160n);
      // The ceiling is sqrt(2^256) = 2^128, i.e. 2^32 times BELOW the uint160 the
      // cast would truncate at. The cast can never fire.
      expect(widest).to.be.lessThan((1n << 128n) * 2n);
      console.log(`        widest reachable sqrtPriceX96 ~ 2^${widest.toString(2).length - 1}, cast truncates at 2^160`);

      // And the pad refuses that whole region anyway, loudly.
      const r = await band("up", maxProductFdv, maxProductFdv * 2n);
      expect(r.ok).to.equal(false);
      if (!r.ok) console.log(`        top-of-range ask refused with: ${r.reason}`);
    });
  });

  describe("differential against the 200 grid", () => {
    it("accepts every operational FDV the Uniswap pad accepts, and reports a band within ~11% of it", async () => {
      const { band } = await harness();

      for (let i = 0; i <= 14; i++) {
        const start = ethers.parseEther("0.01") * 4n ** BigInt(i);
        const up = await band("up", start, start * 20n);
        const uni = await band("uni", start, start * 20n);

        expect(uni.ok, `Uniswap pad refused an operational FDV ${start}`).to.equal(true);
        expect(up.ok, `up. pad refused ${start} that the Uniswap pad accepted`).to.equal(true);
        if (!up.ok || !uni.ok) continue;

        // The bands DIFFER by design (different grids). What must hold is that the
        // up. band brackets the Uniswap one within one 2000-tick step, i.e. the
        // coarse snap is a rounding of the same underlying price, not a shift.
        expect(up.tickFloor - uni.tickFloor).to.be.greaterThan(-2000n);
        expect(up.tickFloor - uni.tickFloor).to.be.lessThan(2000n);
        expect(up.tickCeil - uni.tickCeil).to.be.greaterThan(-2000n);
        expect(up.tickCeil - uni.tickCeil).to.be.lessThan(2000n);
      }
    });

    it("differs from the 200 grid only at FDVs no pad can be configured with", async () => {
      const { band } = await harness();

      // The two grids can only disagree about ACCEPTANCE where rounding pushes a
      // tick across a TickMath / overflow boundary. Locate that frontier and show
      // it sits astronomically far above any reachable configuration. Reported,
      // not asserted to a hardcoded number, so this stays true if the pad's
      // parameters change.
      let lastBothOk = 0n;
      let firstDivergence: { fdv: bigint; up: string; uni: string } | null = null;

      for (let exp = 18; exp <= 60; exp += 2) {
        const start = 10n ** BigInt(exp);
        const up = await band("up", start, start * 20n);
        const uni = await band("uni", start, start * 20n);
        if (up.ok && uni.ok) {
          lastBothOk = start;
          continue;
        }
        if (up.ok !== uni.ok && firstDivergence === null) {
          firstDivergence = {
            fdv: start,
            up: up.ok ? "accepted" : up.reason,
            uni: uni.ok ? "accepted" : uni.reason,
          };
        }
      }

      console.log(`        both grids accept up to ~1e${lastBothOk.toString().length - 1} wei of FDV`);
      console.log(`        first acceptance divergence:`, firstDivergence ?? "none in range");

      // 1e30 wei is a quintillion ETH. Any real launchpad sits below 1e24.
      expect(lastBothOk).to.be.greaterThan(10n ** 30n);
    });
  });
});
