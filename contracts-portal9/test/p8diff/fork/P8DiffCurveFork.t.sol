// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {ArgusV6LaunchMath} from "../../../src/libraries/ArgusV6LaunchMath.sol";
import {P8DiffCurveHarness} from "../P8DiffCurveHarness.sol";
import {P8, IP8Curve} from "../P8DiffPortal8.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice R16b, DIFFERENTIAL_PLAN §2 (curve and ticks), Arc fork at 23,926,200. Portal 8 is the DEPLOYED
///         `ArgusV4Curve` library at `0x307a…5C18`, called directly; V6 is `ArgusV6LaunchMath` from src/ (and its private
///         unrounded tick through `P8DiffCurveHarness`, pinned to the library by `test_DCURVE_harnessIsTheLibrary`).
///
///         The shared core: the quote-raw FDV `F` of the whole 1e27 supply. Portal 8 takes `F` from its registry
///         (`startFdvQuote`); V6 takes `mcap * 10^dec / priceUsd` (§6.15). The tests turn one into the other EXACTLY
///         with `priceUsd = 1e18` and `mcap = F * 10^(18 - dec)`, so `mcap * 10^dec / priceUsd = F` with no rounding.
///
///         Orientation names: `q0` = the quote is currency0 (V6's flag) = `!tokenIsToken0` (Portal 8's flag).
contract P8DiffCurveForkTest is Test {
    IP8Curve constant CURVE = IP8Curve(P8.CURVE);
    P8DiffCurveHarness h;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), P8.FORK_BLOCK);
        assertEq(block.chainid, 5042);
        assertGt(P8.CURVE.code.length, 0, "Portal 8's ArgusV4Curve is deployed at the pin");
        h = new P8DiffCurveHarness();
    }

    // ================================================================ helpers
    /// @dev Portal 8's UNROUNDED tick, entirely through the deployed library: `tickForFdv` with spacing 1 is
    ///      `alignToSpacing(rawTick, 1)`, and `alignToSpacing(t, 1)` is exactly `t + 1` (`ArgusV4Curve.sol`: `r = t % 1 = 0`
    ///      and `spacing / 2 = 0`, so `r >= spacing / 2` always adds one). Cross-checked against v4-core's TickMath on
    ///      the deployed `sqrtPriceX96FromFdv`, which also shows the two TickMath copies agree on the input.
    function _p8Raw(bool tokenIsToken0, uint256 fdv) internal pure returns (int24 raw, uint160 sqrtP) {
        sqrtP = CURVE.sqrtPriceX96FromFdv(tokenIsToken0, P8.SUPPLY, fdv);
        raw = CURVE.tickForFdv(tokenIsToken0, P8.SUPPLY, fdv, 1) - 1;
        assertEq(raw, TickMath.getTickAtSqrtPrice(sqrtP), "Portal 8 raw tick == v4-core TickMath on Portal 8's sqrt");
    }

    function _decimals(uint256 i) internal pure returns (uint8) {
        uint8[3] memory d = [uint8(6), 8, 18];
        return d[i % 3];
    }

    /// @dev The exact USD input for a quote-raw FDV `fdv`: price $1 (1e18), mcap = fdv * 10^(18 - dec).
    function _usd(uint256 fdv, uint8 dec) internal pure returns (uint256 mcap, uint256 price) {
        return (fdv * 10 ** (18 - dec), 1e18);
    }

    // ================================================================ the harness pin
    /// @notice The copied private functions ARE the library: for any (start, bond, price, decimals, orientation) the
    ///         harness's composition equals the deployed-in-test `ArgusV6LaunchMath.anchorTicks`, tick for tick.
    function testFuzz_DCURVE_harnessIsTheLibrary(uint256 fdvS, uint256 mult, uint256 price, uint256 di, bool q0)
        public
        view
    {
        uint8 dec = _decimals(di);
        fdvS = bound(fdvS, 1e3, 1e28);
        uint256 fdvB = fdvS * bound(mult, 2, 100);
        price = bound(price, 1e12, 1e24);
        (uint256 s,) = _usd(fdvS, dec);
        (uint256 b,) = _usd(fdvB, dec);
        (int24 hs, int24 hb) = h.anchorTicks(s, b, price, dec, q0);
        (int24 ls, int24 lb) = ArgusV6LaunchMath.anchorTicks(s, b, price, dec, q0);
        assertEq(hs, ls, "start: harness == library");
        assertEq(hb, lb, "bond: harness == library");
    }

    // ================================================================ D-CURVE-1 (exact)
    /// @notice D-CURVE-1, quote = currency1 (Portal 8 `tokenIsToken0 = true`): both lines compute the floor tick of
    ///         `quote per token` from the SAME floored ratio and floored square root.
    ///         - V6's round-DOWN tick (the bond's) == Portal 8's raw tick, exactly.
    ///         - V6's round-UP tick (the start's) is Portal 8's raw tick, or one more ONLY when the next tick's sqrt
    ///           price lies within one sqrt-ulp (2^32 in X96) above Portal 8's sqrt price: the ceiling square root of the
    ///           ceiling ratio exceeds the floor root of the floor ratio by at most 1.
    function testFuzz_DCURVE1_quoteIsCurrency1(uint256 fdv, uint256 di) public view {
        uint8 dec = _decimals(di);
        fdv = bound(fdv, 1e3, 1e30);
        (int24 r5, uint160 s5) = _p8Raw(true, fdv);
        (uint256 mcap, uint256 price) = _usd(fdv, dec);
        int24 down = h.tickOf(mcap, price, dec, false);
        int24 up = h.tickOf(mcap, price, dec, true);
        assertEq(down, r5, "V6 round-down tick == Portal 8 raw tick");
        if (up != r5) {
            assertEq(up, r5 + 1, "round-up adds at most one tick");
            assertLe(uint256(TickMath.getSqrtPriceAtTick(r5 + 1)), uint256(s5) + (1 << 32), "only within one sqrt-ulp");
        }
    }

    /// @notice D-CURVE-1, quote = currency0 (Portal 8 `tokenIsToken0 = false`): Portal 8 computes the RECIPROCAL price
    ///         (`token per quote`) and floors its tick; V6 never forms the reciprocal, it negates its own `quote per token`
    ///         tick: the start's pre-spacing tick is `-(up + 1)`, the bond's `-down` (`ArgusV6LaunchMath.anchorTicks`).
    ///         For a ratio that is not a whole power of 1.0001, `floor(-x) = -floor(x) - 1`, so Portal 8's raw tick equals
    ///         V6's start pre-spacing tick `-(up + 1)` and is one below V6's bond pre-spacing tick `-down`. Asserted
    ///         exactly, with the boundary exception stated as the one-sqrt-ulp condition on each side.
    function testFuzz_DCURVE1_quoteIsCurrency0(uint256 fdv, uint256 di) public view {
        uint8 dec = _decimals(di);
        fdv = bound(fdv, 1e3, 1e30);
        (int24 r5,) = _p8Raw(false, fdv);
        (, uint160 s5t) = _p8Raw(true, fdv); // Portal 8's sqrt of quote-per-token: what V6's ticks are taken from
        (uint256 mcap, uint256 price) = _usd(fdv, dec);
        int24 down = h.tickOf(mcap, price, dec, false);
        int24 up = h.tickOf(mcap, price, dec, true);
        int24 startPre = -(up + 1);
        int24 bondPre = -down;
        bool upBumped = up != down;
        bool exactTick = TickMath.getSqrtPriceAtTick(down) == s5t;
        if (!upBumped && !exactTick) {
            assertEq(r5, startPre, "Portal 8 raw tick == V6 start pre-spacing tick");
            assertEq(r5, bondPre - 1, "Portal 8 raw tick == V6 bond pre-spacing tick - 1");
        } else {
            // The boundary: within one sqrt-ulp of a whole tick. Portal 8's floor of the reciprocal sits between them.
            assertGe(r5, startPre, "Portal 8 never below V6's start pre-spacing tick");
            assertLe(r5, bondPre, "Portal 8 never above V6's bond pre-spacing tick");
        }
    }

    // ================================================================ D-CURVE-2 (bounded, intended)
    /// @notice D-CURVE-2 (Q-D4, §6.15 R-MCAP-2): after spacing, V6's start is Portal 8's nearest-rounded start or ONE
    ///         spacing closer to the bond, never further; V6's bond is Portal 8's bond or one spacing closer to the
    ///         start, never further. The difference is asserted as the exact expression: V6 = the directed rounding of
    ///         the same raw tick, Portal 8 = `alignToSpacing` (nearest) of it, both from the deployed/real code.
    function testFuzz_DCURVE2_spacedTicks(uint256 fdvS, uint256 mult, uint256 di, bool q0) public view {
        uint8 dec = _decimals(di);
        fdvS = bound(fdvS, 1e3, 1e28);
        uint256 fdvB = fdvS * bound(mult, 2, 100);
        (uint256 s, uint256 price) = _usd(fdvS, dec);
        (uint256 b,) = _usd(fdvB, dec);
        (int24 v6s, int24 v6b) = ArgusV6LaunchMath.anchorTicks(s, b, price, dec, q0);
        int24 v5s = CURVE.tickForFdv(!q0, P8.SUPPLY, fdvS, P8.SPACING);
        int24 v5b = CURVE.tickForFdv(!q0, P8.SUPPLY, fdvB, P8.SPACING);
        // "Toward the bond": the bond is ABOVE the start when the quote is currency1, BELOW when it is currency0.
        int24 sDiff = q0 ? v5s - v6s : v6s - v5s; // > 0: V6 nearer the bond
        int24 bDiff = q0 ? v6b - v5b : v5b - v6b; // > 0: V6 nearer the start
        assertTrue(sDiff == 0 || sDiff == 200, "start: same, or one spacing toward the bond");
        assertTrue(bDiff == 0 || bDiff == 200, "bond: same, or one spacing toward the start");
        // Exact: each side is a directed rounding of the shared unrounded tick.
        int24 up = h.tickOf(s, price, dec, true);
        int24 down = h.tickOf(b, price, dec, false);
        assertEq(v6s, q0 ? h.floorSpacing(-(up + 1)) : h.ceilSpacing(up + 1));
        assertEq(v6b, q0 ? h.ceilSpacing(-down) : h.floorSpacing(down));
        assertEq(v5s, CURVE.alignToSpacing(_p8RawTick(!q0, fdvS), P8.SPACING));
        assertEq(v5b, CURVE.alignToSpacing(_p8RawTick(!q0, fdvB), P8.SPACING));
    }

    function _p8RawTick(bool tokenIsToken0, uint256 fdv) internal pure returns (int24 raw) {
        (raw,) = _p8Raw(tokenIsToken0, fdv);
    }

    /// @notice D-CURVE-2's USD reading of the same fact (R-MCAP-2): V6 never opens below its USD start and is never
    ///         late on its bond; Portal 8's nearest rounding can do either, by up to half a spacing (~1%).
    function testFuzz_DCURVE2_usdSide(uint256 fdvS, uint256 di, bool q0) public pure {
        uint8 dec = _decimals(di);
        fdvS = bound(fdvS, 1e3, 1e28);
        uint256 fdvB = fdvS * 18;
        (uint256 s, uint256 price) = _usd(fdvS, dec);
        (uint256 b,) = _usd(fdvB, dec);
        (int24 v6s, int24 v6b) = ArgusV6LaunchMath.anchorTicks(s, b, price, dec, q0);
        // quote-per-token sqrt at each V6 tick (pool tick -> quote/token: as-is when quote = currency1, negated when 0).
        uint160 startQpt = TickMath.getSqrtPriceAtTick(q0 ? -v6s : v6s);
        uint160 bondQpt = TickMath.getSqrtPriceAtTick(q0 ? -v6b : v6b);
        uint160 tgtS = CURVE.sqrtPriceX96FromFdv(true, P8.SUPPLY, fdvS); // floor sqrt of the start target
        uint160 tgtB = CURVE.sqrtPriceX96FromFdv(true, P8.SUPPLY, fdvB);
        assertGe(startQpt, tgtS, "V6 start price >= the start target");
        assertLe(bondQpt, uint256(tgtB) + (1 << 32), "V6 bond price <= the bond target (to one sqrt-ulp)");
    }

    // ================================================================ D-CURVE-3 (exact)
    /// @notice D-CURVE-3: the whole-supply single-sided liquidity over the same range is identical. V6
    ///         `seedRange(q0, tickStart)` (LiquidityAmounts) vs Portal 8 `liquidityForWholeSupply(!q0, …)` on the
    ///         deployed library, with Portal 8's range for that start (`ArgusV5Portal.sol:697-698`: the far end is
    ///         `alignToSpacing(MAX_TICK | MIN_TICK, 200)`, equal to v4's max/min usable tick). Over every spaced start
    ///         tick: equal liquidity, or BOTH refuse (the liquidity does not fit uint128: Portal 8 `LiquidityOverflow`,
    ///         V6 `SafeCastOverflow`; no launch reaches it, R-MCAP-2 starts are near ±400,000).
    function testFuzz_DCURVE3_seedLiquidity(int24 tickStart, bool q0) public view {
        tickStart = int24(bound(tickStart, -887_000, 887_000) / 200 * 200);
        int24 far = q0 ? CURVE.alignToSpacing(TickMath.MIN_TICK, 200) : CURVE.alignToSpacing(TickMath.MAX_TICK, 200);
        (int24 lo5, int24 hi5) = q0 ? (far, tickStart) : (tickStart, far);
        bool ok5;
        uint128 liq5;
        try CURVE.liquidityForWholeSupply(
            !q0, TickMath.getSqrtPriceAtTick(lo5), TickMath.getSqrtPriceAtTick(hi5), P8.SUPPLY
        ) returns (uint128 l) {
            (ok5, liq5) = (true, l);
        } catch {}
        try this.seedRangeExt(q0, tickStart) returns (uint160 sqrtStart, int24 lo, int24 hi, uint128 liq6) {
            assertTrue(ok5, "V6 fits only where Portal 8 fits");
            assertEq(lo, lo5, "same range: lower");
            assertEq(hi, hi5, "same range: upper");
            assertEq(sqrtStart, TickMath.getSqrtPriceAtTick(tickStart));
            assertEq(liq6, liq5, "same liquidity");
        } catch {
            assertFalse(ok5, "V6 refuses only where Portal 8 refuses");
        }
    }

    /// @dev External so the fuzz can catch a revert from the (DELEGATECALLed) library.
    function seedRangeExt(bool q0, int24 tickStart) external pure returns (uint160, int24, int24, uint128) {
        return ArgusV6LaunchMath.seedRange(q0, tickStart);
    }

    /// @notice D-CURVE-3 on the live Portal 8 economics: for each quote's registry start (below), the seed liquidity
    ///         from V6's start tick and from Portal 8's start tick, each computed by both libraries, is equal per tick.
    function test_DCURVE3_onSampleStarts() public pure {
        int24[6] memory ticks = [int24(405_400), 376_400, -405_400, -376_400, 0, 200];
        for (uint256 i; i < ticks.length; ++i) {
            for (uint256 o; o < 2; ++o) {
                bool q0 = o == 0;
                (,,, uint128 liq6) = ArgusV6LaunchMath.seedRange(q0, ticks[i]);
                int24 far = q0 ? int24(-887_200) : int24(887_200);
                (int24 lo, int24 hi) = q0 ? (far, ticks[i]) : (ticks[i], far);
                uint128 liq5 = CURVE.liquidityForWholeSupply(
                    !q0, TickMath.getSqrtPriceAtTick(lo), TickMath.getSqrtPriceAtTick(hi), P8.SUPPLY
                );
                assertEq(liq6, liq5);
            }
        }
    }
}
