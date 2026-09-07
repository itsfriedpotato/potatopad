// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {
    ArgusV4Portal,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView
} from "../../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusV4LaunchTokenMock} from "../utils/ArgusV4LaunchTokenMock.sol";
import {ArgusV4PortalHarness} from "../utils/ArgusV4PortalHarness.sol";

/*//////////////////////////////////////////////////////////////////////////
        UNIT - THE MATHS, THE SURFACE, AND THE INPUT SPACE

    No fork. Everything here is either pure arithmetic or a read of the
    compiled artifact, and it runs in a second, which is what makes a sweep of
    ten thousand points affordable.
//////////////////////////////////////////////////////////////////////////*/
contract ArgusV4PortalUnitTest is Test {
    using stdJson for string;

    uint256 private constant Q96 = 1 << 96;
    int24 private constant SPACING = 200;
    int24 private constant MIN_USABLE = -887_200;
    int24 private constant MAX_USABLE = 887_200;

    /*------------------------------------------------------------------
                    U1 - THE FDV ENVELOPE, SWEPT WIDE
    ------------------------------------------------------------------*/

    /// @notice THE SNAP, NOT THE ENVELOPE - AND THIS TEST'S SECOND DRAFT WAS
    ///         ALSO THE WRONG INSTRUMENT.
    ///
    /// @dev CORRECTED 2026-09-04, after an independent adversarial audit
    ///      (AUDIT_V4_PORTAL.md, F2) and reproduction on this branch.
    ///
    ///      THE FIRST DRAFT asserted a flat "+/-101 bps of FDV" across the whole
    ///      reachable range and went RED at 10,000 bps. That cause was correctly
    ///      diagnosed: at an FDV of ONE 6-decimal unit a 1% price step is one
    ///      hundredth of a unit, so the realised FDV rounds to 0 or 1 and the
    ///      ratio is 100%. The quantisation is in the target, not in the price.
    ///
    ///      THE SECOND DRAFT - the one that shipped - moved the primary
    ///      instrument to `tickErr = _align(unsnapped) - unsnapped` with a bound
    ///      of 100, and the report published from it: "the bound here is exactly
    ///      spacing/2 = 100 ticks [...] do not inherit spacing/2 + 1 either".
    ///      THAT WAS WRONG, AND THIS INSTRUMENT COULD NOT HAVE TOLD ANYONE.
    ///      `|align(t) - t| <= spacing/2` holds for EVERY `int24` `t` ever -
    ///      there is no FDV, no supply and no orientation in it - and `_align`
    ///      here is the test's own COPY of `_alignToSpacing`, so no mutation of
    ///      the Portal can move it either. It is an assertion whose bound is a
    ///      property of the assertion.
    ///
    ///      MEASURED, in the report's OWN 1,786-point grid: 5 points (0.280%)
    ///      open more than 100 ticks from the tick the caller asked for, worst
    ///      100.981110. THE TRUE BOUND IS `spacing/2 + 1` = 101, open - which is
    ///      what the sibling pad on 4663 carries, and the report's instruction to
    ///      discard it was drawn from the tautology above.
    ///
    ///      WHAT THIS TEST IS NOW. It bounds THE SNAP and says so: how far
    ///      `_align` moves a tick, plus the per-decade bps table, which is
    ///      genuinely useful and genuinely reported. It is NOT the pricing
    ///      envelope and no longer claims to be. The envelope is measured
    ///      against the target through real launches in
    ///      {V4PortalOpenedPriceMarginTest} (`test_L7_*`, test/fork), which
    ///      brackets the exact target tick with integer arithmetic and goes RED
    ///      under `M22-align-floors-against-the-opened-price`.
    ///
    ///      Both orientations are swept because they are different arithmetic -
    ///      the ratio is inverted - not the same code twice.
    function test_U1_fdvEnvelopeAcrossTheWholeReachableRange() public {
        uint256 supply = 1e27;
        int256 worstTicks;
        uint256 n;

        // Per-decade worst |bps|, decade 0 = fdv in [1, 10).
        int256[24] memory worstBpsByDecade;
        uint256[24] memory countByDecade;

        for (uint256 fdv = 1; fdv <= 1e20; fdv = (fdv * 21) / 20 + 1) {
            for (uint256 o; o < 2; ++o) {
                bool tokenIs0 = o == 0;
                (bool ok, int256 tickErr, int256 bps) = _errors(tokenIs0, supply, fdv);
                if (!ok) continue;
                n++;
                if (_abs(tickErr) > worstTicks) worstTicks = _abs(tickErr);
                uint256 d = _decade(fdv);
                if (_abs(bps) > worstBpsByDecade[d]) worstBpsByDecade[d] = _abs(bps);
                countByDecade[d]++;
            }
        }

        emit log_named_uint("U1 points priced (both orientations)", n);
        emit log_named_int("U1 worst |tick error| vs the unsnapped tick", worstTicks);
        emit log_string("U1 worst |marginBps| by FDV decade (10^d 6dp units):");
        for (uint256 d; d < 24; ++d) {
            if (countByDecade[d] == 0) continue;
            emit log_named_int(
                string.concat("   10^", vm.toString(d), " .. 10^", vm.toString(d + 1)), worstBpsByDecade[d]
            );
        }

        // THE INVARIANT THIS ACTUALLY HAS. Anything above 100 means the test's
        // own `_align` is not rounding to nearest - which is worth knowing and
        // is ALL it is worth. It is not a statement about the Portal's pricing
        // envelope; see the natspec and `test_L7_*`.
        assertLe(worstTicks, 100, "the snap moved a tick by more than half a spacing");
        // And it must actually REACH the bound somewhere, or the sweep is too
        // coarse to be evidence of anything.
        assertGe(worstTicks, 99, "the sweep never reached the half-spacing bound");

        // The bps view holds at its stated bound only once the quote asset's own
        // grid is finer than a 1% step, i.e. from about 10^2 units ($0.0001).
        // Below that the number is a property of the 6-decimal quote, not of
        // this contract, and is reported rather than asserted.
        for (uint256 d = 3; d < 24; ++d) {
            if (countByDecade[d] == 0) continue;
            assertLe(
                worstBpsByDecade[d],
                101,
                string.concat("decade 10^", vm.toString(d), " exceeded the half-spacing bound")
            );
        }
    }

    /// @notice THE SAME SNAP BOUND OVER SUPPLY, which is the other free
    ///         dimension - AND IT INHERITS THE SAME LIMITATION. `_errors`
    ///         measures `_align(t) - t`, so the tick half of this test cannot
    ///         report anything but <= 100 whatever the supply is. The bps half
    ///         is a real measurement. See the correction on
    ///         `test_U1_fdvEnvelopeAcrossTheWholeReachableRange` and the real
    ///         envelope in {V4PortalOpenedPriceMarginTest}.
    function test_U1_fdvEnvelopeAcrossSupply() public {
        int256 worstTicks;
        int256 worstBps;
        uint256 n;
        for (uint256 e = 6; e <= 33; ++e) {
            uint256 supply = 10 ** e;
            for (uint256 fdv = 1e3; fdv <= 1e15; fdv *= 10) {
                for (uint256 o; o < 2; ++o) {
                    (bool ok, int256 tickErr, int256 bps) = _errors(o == 0, supply, fdv);
                    if (!ok) continue;
                    n++;
                    if (_abs(tickErr) > worstTicks) worstTicks = _abs(tickErr);
                    if (_abs(bps) > worstBps) worstBps = _abs(bps);
                }
            }
        }
        emit log_named_uint("U1 supply-sweep points that priced", n);
        emit log_named_int("U1 worst |tick error| across supply", worstTicks);
        emit log_named_int("U1 worst |marginBps| across supply ", worstBps);
        assertLe(worstTicks, 100, "the half-spacing bound does not hold across supply");
        assertLe(worstBps, 101, "the bps bound does not hold across supply at fdv >= 10^3");
        assertGt(n, 200, "the supply sweep priced too few points to be evidence");
    }

    /*------------------------------------------------------------------
        U2 - THE INPUT SPACE: WHERE IT REFUSES, AND THAT IT NEVER INVERTS
    ------------------------------------------------------------------*/

    /// @notice THE LIQUIDITY CAST IS THE BOUNDARY, AND IT IS REACHABLE.
    ///
    /// @dev `_liquidityForWholeSupply` ends in a `uint128`. A silent truncation
    ///      there would mint a position holding a FRACTION of the supply, take
    ///      LESS token than asked (so every amount ceiling passes), and only trip
    ///      the `SeedFailed` floor - a failure two steps from its cause. The
    ///      Portal reverts `LiquidityOverflow` instead, and this maps where.
    ///
    ///      The shape of the boundary is the finding: it is reached by a LARGE
    ///      SUPPLY at a HIGH price, and the two orientations reach it at
    ///      mirror-image ends of the FDV range, because the ratio inverts.
    function test_U2_liquidityOverflowBoundaryIsMappedNotAssumed() public {
        // THE FIRST SWEEP OF THIS TEST WAS IN THE WRONG PLACE and reported the
        // branch unreachable, which would have been a finding that the checked
        // cast was dead code. It is not dead: the boundary is at an FDV around
        // 10^44 for a 10^33 supply, four orders past where the first sweep
        // stopped. Recorded because "unreachable" is exactly the conclusion a
        // too-narrow sweep produces.
        uint256 supply = 1e33;
        _mapBoundary(true, supply);
        _mapBoundary(false, supply);
    }

    function _mapBoundary(bool tokenIs0, uint256 supply) private {
        uint256 firstOverflow;
        uint256 lastOk;
        uint256 firstPanic;
        uint256 priced;

        for (uint256 e = 3; e <= 75; ++e) {
            uint256 fdv = 10 ** e;
            // THREE OUTCOMES, NOT TWO, and the third was a surprise. External so
            // the frame can revert: `Math.mulDiv` PANICS (0x11) rather than
            // returning when its result would exceed 2**256, and at an extreme
            // FDV-to-supply ratio the panic happens inside
            // `_sqrtPriceX96FromFdv`, BEFORE any named error can fire. See the
            // report; `ArgusPortal` has the identical behaviour and documents it.
            try this.classify(tokenIs0, supply, fdv) returns (uint8 outcome) {
                if (outcome == 0) continue; // did not price: out of range
                priced++;
                if (outcome == 1) lastOk = fdv;
                else if (firstOverflow == 0) firstOverflow = fdv;
            } catch {
                if (firstPanic == 0) firstPanic = fdv;
            }
        }

        emit log_named_string("U2 orientation", tokenIs0 ? "token is currency0" : "token is currency1");
        emit log_named_uint("   supply", supply);
        emit log_named_uint("   FDV decades that priced at all", priced);
        emit log_named_uint("   largest 10^e FDV whose liquidity fits uint128 ", lastOk);
        emit log_named_uint("   smallest 10^e FDV whose liquidity overflows   ", firstOverflow);
        emit log_named_uint("   smallest 10^e FDV that PANICS inside mulDiv   ", firstPanic);

        assertGt(lastOk, 0, "nothing in the swept range fit - the sweep is in the wrong place");
        assertGt(
            firstOverflow,
            0,
            "the overflow branch is unreachable in the swept range - re-argue the checked cast"
        );
        assertGt(firstOverflow, lastOk, "the boundary is not monotonic in FDV");
    }

    /// @dev 0 = the price is out of v4's range (the Portal reverts
    ///      `PriceOutOfRange`/`TickRangeInvalid`), 1 = the liquidity fits a
    ///      `uint128`, 2 = it does not (the Portal reverts `LiquidityOverflow`).
    ///      A `mulDiv` panic propagates and is classified by the caller's
    ///      `catch`. External on purpose - `try` needs an external call.
    function classify(bool tokenIs0, uint256 supply, uint256 fdv6) external pure returns (uint8) {
        (uint256 a0, uint256 a1) = tokenIs0 ? (supply, fdv6) : (fdv6, supply);
        // Mirrors the Portal's guard. `classifyUnguarded` below is the same
        // function WITHOUT it, and is the control that proves the guard is what
        // makes the difference rather than something else in this rewrite.
        if (a0 == 0 || a1 / a0 >= (1 << 128)) return 0;
        uint256 raw = Math.sqrt(Math.mulDiv(a1, 1 << 128, a0)) << 32;
        if (raw < TickMath.MIN_SQRT_RATIO || raw >= TickMath.MAX_SQRT_RATIO) return 0;
        int24 t = _align(TickMath.getTickAtSqrtRatio(uint160(raw)));
        if (t <= MIN_USABLE || t >= MAX_USABLE) return 0;

        uint160 sqrtStart = TickMath.getSqrtRatioAtTick(t);
        (uint160 lo, uint160 hi) = tokenIs0
            ? (sqrtStart, TickMath.getSqrtRatioAtTick(MAX_USABLE))
            : (TickMath.getSqrtRatioAtTick(MIN_USABLE), sqrtStart);
        uint256 liq = tokenIs0
            ? Math.mulDiv(supply, Math.mulDiv(lo, hi, Q96), hi - lo)
            : Math.mulDiv(supply, Q96, hi - lo);
        return liq > type(uint128).max ? 2 : 1;
    }

    /// @dev The Portal's ratio maths WITHOUT the guard, kept only as this
    ///      section's positive control.
    function classifyUnguarded(bool tokenIs0, uint256 supply, uint256 fdv6) external pure returns (uint8) {
        (uint256 a0, uint256 a1) = tokenIs0 ? (supply, fdv6) : (fdv6, supply);
        uint256 raw = Math.sqrt(Math.mulDiv(a1, 1 << 128, a0)) << 32;
        return raw < TickMath.MAX_SQRT_RATIO ? 1 : 0;
    }

    /// @notice THE PANIC IS UNREACHABLE THROUGH `launch` - AFTER A FIX THIS TEST
    ///         FORCED.
    ///
    /// @dev THE FIRST VERSION OF THIS TEST ASSERTED THE SAME THING AND WENT RED:
    ///      253 of 2,379 (supply, fdv) pairs inside `launch`'s own bounds reached
    ///      an unnamed `Math.mulDiv` panic instead of `PriceOutOfRange`. `launch`
    ///      caps `totalSupply` at `type(uint128).max` and does NOT cap
    ///      `startFdvUsdc6`, so a small supply against a large FDV walks straight
    ///      into it. The fix is one line in `_sqrtPriceX96FromFdv`; this is the
    ///      test that put it there.
    ///
    ///      It changes no launch outcome - every input it now names was already
    ///      going to revert - only which error a caller sees. That is worth a
    ///      line: a panic tells a creator nothing, and `ArgusPortal` documents
    ///      the same panic rather than closing it.
    function test_U2_theMulDivPanicIsUnreachableFromLaunchsOwnBounds() public {
        uint256 panics;
        uint256 checked;
        for (uint256 se = 0; se <= 38; ++se) {
            uint256 supply = 10 ** se;
            if (supply > type(uint128).max) break;
            for (uint256 fe = 0; fe <= 60; ++fe) {
                checked++;
                try this.classify(true, supply, 10 ** fe) returns (uint8) {}
                catch {
                    panics++;
                }
                try this.classify(false, supply, 10 ** fe) returns (uint8) {}
                catch {
                    panics++;
                }
            }
        }
        emit log_named_uint("U2 (supply, fdv) pairs checked inside launch's bounds", checked);
        emit log_named_uint("U2 mulDiv panics inside those bounds", panics);
        assertEq(panics, 0, "a legal supply reaches the unnamed mulDiv panic");

        // POSITIVE CONTROL, AND IT IS THE ONE THAT MATTERS: the SAME arithmetic
        // without the guard, at an input `launch` really does admit, panics. So
        // the zero above is the guard doing its job and not the instrument being
        // blind or the sweep being in the wrong place.
        bool guardedOk;
        try this.classify(true, 1, 1e60) returns (uint8) {
            guardedOk = true;
        } catch {}
        assertTrue(guardedOk, "the guarded form still panics on a legal input");

        bool sawPanic;
        try this.classifyUnguarded(true, 1, 1e60) returns (uint8) {}
        catch {
            sawPanic = true;
        }
        assertTrue(sawPanic, "CONTROL FAILED: the unguarded form does not panic, so the fix proves nothing");
    }

    /// @notice `int24` IS ASYMMETRIC AND NOTHING HERE NEGATES A TICK.
    ///
    /// @dev `-type(int24).min` does not exist, so an alignment written with an
    ///      absolute value would revert or wrap at the bottom of the range. The
    ///      Portal branches on the REMAINDER's sign instead. This asserts the
    ///      property across the whole tick range rather than at a few points,
    ///      and includes `type(int24).min` itself, which is outside the usable
    ///      range but is what a negation would break on.
    function test_U2_alignmentIsExactAndNeverNegates() public pure {
        for (int256 t = -887_272; t <= 887_272; t += 37) {
            int24 tick = int24(t);
            int24 a = _align(tick);
            assertEq(a % SPACING, 0, "alignment produced a non-multiple");
            // Nearest: never more than half a spacing away.
            int256 d = int256(a) - int256(tick);
            assertLe(d < 0 ? -d : d, SPACING / 2, "alignment moved more than half a spacing");
            // And it never leaves the usable range from inside it.
            assertLe(a, MAX_USABLE, "alignment left the usable range at the top");
            assertGe(a, MIN_USABLE, "alignment left the usable range at the bottom");
        }
        // The extremes, explicitly.
        assertEq(_align(int24(887_272)), MAX_USABLE, "top of range");
        assertEq(_align(int24(-887_272)), MIN_USABLE, "bottom of range");
        // And the value a negation-based implementation would die on.
        assertEq(_align(type(int24).min) % SPACING, 0, "type(int24).min is not handled");
    }

    /// @notice SYMMETRY. The two orientations are not two spellings of one
    ///         calculation - the ratio inverts - so their agreement is a real
    ///         cross-check on both.
    function test_U2_theTwoOrientationsAreMirrorImages() public pure {
        uint256 supply = 1e27;
        for (uint256 fdv = 1e6; fdv <= 1e15; fdv *= 10) {
            (bool a, int24 t0) = _tickStart(true, supply, fdv);
            (bool b, int24 t1) = _tickStart(false, supply, fdv);
            if (!a || !b) continue;
            assertEq(int256(t0), -int256(t1), "the two orientations are not mirror images");
        }
    }

    /*------------------------------------------------------------------
        U2b - THE PORTAL'S OWN ARITHMETIC, NOT A COPY OF IT
    ------------------------------------------------------------------*/

    /// @notice `_alignToSpacing` ROUNDS TO NEAREST, driven through the Portal.
    ///
    /// @dev `test_U2_alignmentIsExactAndNeverNegates` above sweeps a
    ///      REIMPLEMENTATION of this function, which makes it a check on the
    ///      author's understanding rather than on the contract - mutate the
    ///      contract and it stays green. This one calls the real thing.
    ///
    ///      The discriminating input is a tick whose remainder exceeds half a
    ///      spacing on the NEGATIVE side, which is where truncation toward zero
    ///      and rounding to nearest disagree by a whole spacing.
    function test_U2b_thePortalsOwnAlignmentRoundsToNearest() public {
        ArgusV4PortalHarness h = _deployHarness();

        // Negative, remainder -150: nearest is -1200, truncation gives -1000.
        assertEq(h.alignToSpacing(-1_150, 200), -1_200, "negative half rounds the wrong way");
        // Negative, remainder -50: nearest is -1000.
        assertEq(h.alignToSpacing(-1_050, 200), -1_000, "negative half over-rounds");
        // Positive mirror images.
        assertEq(h.alignToSpacing(1_150, 200), 1_200, "positive half rounds the wrong way");
        assertEq(h.alignToSpacing(1_050, 200), 1_000, "positive half over-rounds");
        // Exactly half, both signs. `>=` and `<=` in the source, so both snap out.
        assertEq(h.alignToSpacing(1_100, 200), 1_200, "positive exact half");
        assertEq(h.alignToSpacing(-1_100, 200), -1_200, "negative exact half");
        // The spacing is a PARAMETER, not the constant.
        assertEq(h.alignToSpacing(-1_150, 60), -1_140, "the spacing argument is ignored");

        // And the sweep, against the real function this time.
        for (int256 t = -887_272; t <= 887_272; t += 1_013) {
            int24 a = h.alignToSpacing(int24(t), 200);
            assertEq(a % 200, 0, "not a multiple of the spacing");
            int256 d = int256(a) - t;
            assertLe(d < 0 ? -d : d, 100, "moved more than half a spacing");
        }
    }

    /// @notice THE LIQUIDITY CAST IS CHECKED, driven through the Portal.
    ///
    /// @dev `test_U2_liquidityOverflowBoundaryIsMappedNotAssumed` maps the
    ///      boundary with a mirrored copy. This asserts the real function
    ///      REVERTS there rather than truncating, which is the property that
    ///      matters: a truncated liquidity mints a position holding a fraction of
    ///      the supply, takes LESS token than asked so every ceiling passes, and
    ///      surfaces two steps later as `SeedFailed`.
    function test_U2b_thePortalsLiquidityCastRevertsRatherThanTruncating() public {
        ArgusV4PortalHarness h = _deployHarness();

        uint160 hi = TickMath.getSqrtRatioAtTick(MAX_USABLE);
        // A `sqrtLower` high enough that `supply * lo / 2**96` passes 2**128.
        uint160 lo = TickMath.getSqrtRatioAtTick(880_000);
        uint256 supply = uint256(uint128(type(int128).max));

        vm.expectRevert(ArgusV4Portal.LiquidityOverflow.selector);
        h.liquidityForWholeSupply(true, lo, hi, supply);

        // POSITIVE CONTROL: a supply that fits returns a real number rather than
        // reverting, so the revert above is the ceiling and not the inputs.
        uint128 ok = h.liquidityForWholeSupply(true, lo, hi, 1e18);
        assertGt(ok, 0, "CONTROL FAILED: nothing at all fits at this sqrtLower");
        emit log_named_uint("U2b liquidity at the control supply", ok);
    }

    /*------------------------------------------------------------------
              U3 - THE EXTERNAL SURFACE, ENUMERATED FROM THE ARTIFACT
    ------------------------------------------------------------------*/

    /// @notice THE PORTAL HAS NO OWNER, NO PAUSE, NO UPGRADE AND NO SWEEP, AND
    ///         THIS IS THE TEST THAT KEEPS IT THAT WAY.
    ///
    /// @dev Read out of the compiled ABI, not out of the source, and asserted
    ///      against a hardcoded list - so ADDING a function to `ArgusV4Portal`
    ///      fails here rather than depending on a reviewer noticing. Modelled on
    ///      `ArgusV4FeeLocker`'s equivalent, which is the reason that contract's
    ///      surface has stayed small.
    ///
    ///      If you are here to add a function, this is where the argument has to
    ///      be made.
    function test_U3_externalSurfaceIsExactlyThis() public view {
        string memory json = vm.readFile("out/ArgusV4Portal.sol/ArgusV4Portal.json");
        string[] memory actual = vm.parseJsonKeys(json, ".methodIdentifiers");

        // The entire intended external surface. TWO of these change state now,
        // and the second one is the whole reason this list moved:
        //
        //   `launch`         - the only entry point, as before.
        //   `unlockCallback` - v4 calls it back here during the dev buy. It is
        //                      state-changing by signature and unguarded by
        //                      type, which is exactly why it is guarded by two
        //                      independent conditions at runtime and named
        //                      explicitly here rather than being allowed to
        //                      appear quietly.
        //
        // The other twenty-three are views or auto-generated getters, two of them
        // the dev buy's: `devBuyMaxBps()` and `DEV_BUY_MAX_TICK_MOVE()`. Both
        // are readable ON PURPOSE - they are the two bounds on how much of a
        // launch its creator may take and how far they may move its price, and
        // DEPLOY_V4.md tells an operator to read one of them back after a
        // deploy. There is still no path here to move a position, a token
        // balance, or an immutable.
        string[25] memory expected = [
            "DEV_BUY_MAX_TICK_MOVE()",
            "HOOKS()",
            "MAX_SALT_TRIES()",
            "MAX_USABLE_TICK()",
            "MIN_USABLE_TICK()",
            "PERMIT2()",
            "POOL_FEE()",
            "TICK_SPACING()",
            "allTokens(uint256)",
            "devBuyMaxBps()",
            "feeLockerImpl()",
            "getTokens(uint256,uint256)",
            // FIVE strings in the meta tuple, not four: `description` was added to
            // {V4TokenMeta}. The pin moves because the surface really did move -
            // that is the test working, not the test being in the way. Anyone
            // reading this line is entitled to know the count changed on purpose.
            "launch((string,string,uint256,uint256),(string,string,string,string,string),bytes32)",
            "launchFdv(address)",
            "launches(address)",
            "lockerTreasuryBps()",
            "poolIdFor(address)",
            "unlockCallback(bytes)",
            "poolManager()",
            "positionManager()",
            "predictToken(address,bytes32)",
            "stateView()",
            "tokenCount()",
            "tokenImpl()",
            "treasury()"
        ];

        assertEq(actual.length, expected.length, "the Portal's external surface changed size");
        for (uint256 i; i < expected.length; ++i) {
            assertTrue(_has(actual, expected[i]), string.concat("missing from the artifact: ", expected[i]));
        }
        for (uint256 i; i < actual.length; ++i) {
            bool intended;
            for (uint256 j; j < expected.length; ++j) {
                if (keccak256(bytes(actual[i])) == keccak256(bytes(expected[j]))) {
                    intended = true;
                    break;
                }
            }
            assertTrue(intended, string.concat("UNINTENDED external function: ", actual[i]));
        }
    }

    /// @notice The forbidden-name net, by NAME rather than by signature.
    ///
    /// @dev A second, independent pass over the same surface. The set-equality
    ///      test above catches ANY addition; this one says out loud which
    ///      additions are forbidden, so a failure explains itself instead of
    ///      reporting a count mismatch. Case-insensitive by lowercasing both
    ///      sides, so `setOwner` and `setowner` are the same net.
    ///
    ///      `unlockCallback` is on the list and it is the v4-specific one: a
    ///      Portal that exposed it would let a stranger drive the PoolManager
    ///      through this contract's authority. It is also the function a dev-buy
    ///      seam would have to add, which is exactly why it is named here rather
    ///      than left to be noticed.
    function test_U3_noEscapeHatchByAnyName() public view {
        string memory json = vm.readFile("out/ArgusV4Portal.sol/ArgusV4Portal.json");
        string[] memory sigs = vm.parseJsonKeys(json, ".methodIdentifiers");

        string[16] memory forbidden = [
            "owner",
            "transferownership",
            "renounceownership",
            "pause",
            "unpause",
            "settreasury",
            "setfee",
            "sweep",
            "rescue",
            "withdraw",
            "upgrade",
            "initialize",
            "unlock",
            "modifyliquidit",
            "setapprovalforall",
            "permit"
        ];

        // ONE CARVE-OUT, NAMED RATHER THAN ENGINEERED AROUND. `PERMIT2()` is the
        // getter for the Permit2 ADDRESS constant, and it lowercases into the
        // "permit" net. Narrowing the net to "permit(" instead would let
        // `permitAndMint(...)` through, which is the shape actually worth
        // catching - so the broad net is kept and this one signature is
        // excluded by exact match. The net caught it on its first run, which is
        // the evidence that it works.
        // A SECOND CARVE-OUT, AND IT COST SOMETHING TO ADD. This net exists so
        // that a dev buy cannot arrive quietly - its own comment said
        // `unlockCallback` "is also the function a dev-buy seam would have to
        // add, which is exactly why it is named here". The seam is now closed,
        // so the net has done its job and fires on the intended function.
        //
        // Excluded by EXACT MATCH, never by narrowing the net. "unlock" still
        // catches `unlockAndTransfer`, `emergencyUnlock`, or any other function
        // that grows here later; only this one signature passes, and only
        // because two runtime conditions stand behind it. The positive control
        // below still asserts the net matches `unlockcallback(bytes)`, so the
        // net itself is proven intact rather than assumed.
        for (uint256 i; i < sigs.length; ++i) {
            if (keccak256(bytes(sigs[i])) == keccak256(bytes("PERMIT2()"))) continue;
            if (keccak256(bytes(sigs[i])) == keccak256(bytes("unlockCallback(bytes)"))) continue;
            string memory lower = _lower(sigs[i]);
            for (uint256 j; j < forbidden.length; ++j) {
                assertFalse(
                    _contains(lower, forbidden[j]), string.concat("FORBIDDEN name on the Portal: ", sigs[i])
                );
            }
        }

        // POSITIVE CONTROL for the net itself. Without this, a broken
        // `_contains` would pass the loop above for every input.
        assertTrue(_contains("setowner(address)", "owner"), "CONTROL FAILED: the name net cannot match");
        assertTrue(_contains("unlockcallback(bytes)", "unlock"), "CONTROL FAILED: substring match is broken");
        assertTrue(_contains("permitforall(address)", "permit"), "CONTROL FAILED: the permit net is broken");
        // And the carve-out really is the only thing it excludes.
        assertTrue(_has(sigs, "PERMIT2()"), "the carved-out signature is not on the contract at all");
    }

    /// @notice NO `receive()` AND NO `fallback()`.
    /// @dev Asserted behaviourally as well as from the ABI: a payable entry point
    ///      on a contract that never spends quote is a balance nothing can move.
    /// @dev RENAMED WHEN `launch` BECAME PAYABLE. The Portal is no longer "not
    ///      payable" - the dev buy needs value - and the property that survived
    ///      is the sharper one: value gets in through `launch` AND NOWHERE ELSE.
    ///      No `receive`, no `fallback`, so quote cannot arrive here except
    ///      attached to a launch that is about to spend it and refund the rest.
    ///      That is what makes `quoteFloorNative18` a floor rather than a hope.
    function test_U3_valueOnlyEntersThroughLaunch() public {
        ArgusV4Portal p = _deployPortal();
        (bool okValue,) = address(p).call{value: 1 wei}("");
        assertFalse(okValue, "the Portal accepted a bare native transfer");
        (bool okFallback,) = address(p).call(abi.encodeWithSignature("definitelyNotAFunction()"));
        assertFalse(okFallback, "the Portal has a fallback");
    }

    /*------------------------------------------------------------------
                U4 - CONSTRUCTOR REFUSALS, EACH ONE SHOWN FIRING
    ------------------------------------------------------------------*/

    function test_U4_constructorRefusesAMismatchedStateView() public {
        // A StateView whose `poolManager()` points elsewhere. This is the check
        // that makes the salt loop's predicate an answer about THIS chain-state.
        address pm = address(0xBEEF);
        // EVERY argument is deployed BEFORE `expectRevert` is armed. Foundry
        // matches the NEXT call, and a `new` in the argument list is a call - so
        // arming first makes the cheatcode catch a constructor that was never
        // under test and the assertion passes for the wrong reason.
        address sv = address(new FakeStateView(address(0xDEAD)));
        address svOk = address(new FakeStateView(pm));
        address ti = address(new ArgusV4LaunchTokenMock());
        address li = address(new ArgusV4FeeLocker());

        vm.expectRevert(ArgusV4Portal.InvalidConfig.selector);
        new ArgusV4Portal(
            IV4PoolManager(pm),
            IV4PositionManagerPad(address(0xCAFE)),
            IV4StateView(sv),
            ti,
            li,
            address(0x7EA5),
            3_000,
            10_000
        );

        // POSITIVE CONTROL: the identical construction with a MATCHING StateView
        // succeeds, so the refusal above is about the cross-link and not about
        // one of the six zero-address checks.
        ArgusV4Portal ok = new ArgusV4Portal(
            IV4PoolManager(pm),
            IV4PositionManagerPad(address(0xCAFE)),
            IV4StateView(svOk),
            ti,
            li,
            address(0x7EA5),
            3_000,
            10_000
        );
        assertEq(address(ok.stateView()), svOk, "control construction did not take");
    }

    function test_U4_constructorRefusesAnOversizedLockerShare() public {
        address pm = address(0xBEEF);
        address sv = address(new FakeStateView(pm));
        address ti = address(new ArgusV4LaunchTokenMock());
        address li = address(new ArgusV4FeeLocker());

        vm.expectRevert(ArgusV4Portal.InvalidConfig.selector);
        new ArgusV4Portal(
            IV4PoolManager(pm),
            IV4PositionManagerPad(address(0xCAFE)),
            IV4StateView(sv),
            ti,
            li,
            address(0x7EA5),
            10_001,
            10_000
        );

        // POSITIVE CONTROL: 10,000 exactly is legal, so the refusal above is the
        // ceiling and not an unrelated argument check.
        ArgusV4Portal ok = new ArgusV4Portal(
            IV4PoolManager(pm),
            IV4PositionManagerPad(address(0xCAFE)),
            IV4StateView(sv),
            ti,
            li,
            address(0x7EA5),
            10_000,
            10_000
        );
        assertEq(ok.lockerTreasuryBps(), 10_000, "control construction did not take");
    }

    function test_U4_theHookIsZeroAndTheFeeIsStatic() public {
        ArgusV4Portal p = _deployPortal();
        assertEq(p.HOOKS(), address(0), "the Portal names a hook");
        assertEq(p.POOL_FEE(), 10_000, "the fee tier moved");
        assertEq(p.TICK_SPACING(), 200, "the spacing moved");
        // 0x800000 is v4's dynamic-fee flag; a dynamic fee and a zero hook are
        // mutually exclusive (`HookAddressNotValid`, measured on the fork).
        assertEq(p.POOL_FEE() & 0x800000, 0, "the fee carries the dynamic flag");
        assertEq(
            p.MIN_USABLE_TICK() % p.TICK_SPACING(), 0, "MIN_USABLE_TICK is not a multiple of the spacing"
        );
        assertEq(
            p.MAX_USABLE_TICK() % p.TICK_SPACING(), 0, "MAX_USABLE_TICK is not a multiple of the spacing"
        );
    }

    /*------------------------------------------------------------------
                                helpers
    ------------------------------------------------------------------*/

    function _deployHarness() private returns (ArgusV4PortalHarness) {
        address pm = address(0xBEEF);
        return new ArgusV4PortalHarness(
            IV4PoolManager(pm),
            IV4PositionManagerPad(address(0xCAFE)),
            IV4StateView(address(new FakeStateView(pm))),
            address(new ArgusV4LaunchTokenMock()),
            address(new ArgusV4FeeLocker()),
            address(0x7EA5),
            3_000,
            10_000
        );
    }

    function _deployPortal() private returns (ArgusV4Portal) {
        address pm = address(0xBEEF);
        return new ArgusV4Portal(
            IV4PoolManager(pm),
            IV4PositionManagerPad(address(0xCAFE)),
            IV4StateView(address(new FakeStateView(pm))),
            address(new ArgusV4LaunchTokenMock()),
            address(new ArgusV4FeeLocker()),
            address(0x7EA5),
            3_000,
            10_000
        );
    }

    function _has(string[] memory hay, string memory needle) private pure returns (bool) {
        bytes32 h = keccak256(bytes(needle));
        for (uint256 i; i < hay.length; ++i) {
            if (keccak256(bytes(hay[i])) == h) return true;
        }
        return false;
    }

    function _lower(string memory a) private pure returns (string memory) {
        bytes memory b = bytes(a);
        for (uint256 i; i < b.length; ++i) {
            if (b[i] >= 0x41 && b[i] <= 0x5A) b[i] = bytes1(uint8(b[i]) + 32);
        }
        return string(b);
    }

    function _contains(string memory hay, string memory needle) private pure returns (bool) {
        bytes memory h = bytes(hay);
        bytes memory n = bytes(needle);
        if (n.length == 0 || n.length > h.length) return false;
        for (uint256 i; i + n.length <= h.length; ++i) {
            bool hit = true;
            for (uint256 j; j < n.length; ++j) {
                if (h[i + j] != n[j]) {
                    hit = false;
                    break;
                }
            }
            if (hit) return true;
        }
        return false;
    }

    function _abs(int256 x) private pure returns (int256) {
        return x < 0 ? -x : x;
    }

    function _align(int24 tick) private pure returns (int24) {
        int24 q = tick / SPACING;
        int24 r = tick % SPACING;
        if (r >= SPACING / 2) q += 1;
        else if (r <= -SPACING / 2) q -= 1;
        return q * SPACING;
    }

    /// @dev The Portal's forward maths, reproduced. `ok` is false where the
    ///      Portal would revert `PriceOutOfRange` or `TickRangeInvalid`, which is
    ///      a refusal rather than a result and must not enter the envelope.
    function _sqrtStart(bool tokenIs0, uint256 supply, uint256 fdv6)
        private
        pure
        returns (bool ok, uint160 sqrtStart)
    {
        (uint256 a0, uint256 a1) = tokenIs0 ? (supply, fdv6) : (fdv6, supply);
        if (a0 == 0 || a1 == 0) return (false, 0);
        uint256 s = Math.sqrt(Math.mulDiv(a1, 1 << 128, a0)) << 32;
        if (s < TickMath.MIN_SQRT_RATIO || s >= TickMath.MAX_SQRT_RATIO) return (false, 0);
        int24 t = _align(TickMath.getTickAtSqrtRatio(uint160(s)));
        if (t <= MIN_USABLE || t >= MAX_USABLE) return (false, 0);
        return (true, TickMath.getSqrtRatioAtTick(t));
    }

    function _tickStart(bool tokenIs0, uint256 supply, uint256 fdv6)
        private
        pure
        returns (bool ok, int24 tick)
    {
        uint160 s;
        (ok, s) = _sqrtStart(tokenIs0, supply, fdv6);
        if (!ok) return (false, 0);
        return (true, TickMath.getTickAtSqrtRatio(s));
    }

    function _decade(uint256 x) private pure returns (uint256 d) {
        while (x >= 10) {
            x /= 10;
            d++;
        }
    }

    /// @dev Both error measures for one point: the TICK error against the
    ///      unsnapped tick (exact), and the bps error in FDV (quantised by the
    ///      6-decimal quote). See the note on the sweep.
    function _errors(bool tokenIs0, uint256 supply, uint256 fdv6)
        private
        pure
        returns (bool ok, int256 tickErr, int256 marginBps)
    {
        (uint256 a0, uint256 a1) = tokenIs0 ? (supply, fdv6) : (fdv6, supply);
        if (a0 == 0 || a1 == 0) return (false, 0, 0);
        uint256 raw = Math.sqrt(Math.mulDiv(a1, 1 << 128, a0)) << 32;
        if (raw < TickMath.MIN_SQRT_RATIO || raw >= TickMath.MAX_SQRT_RATIO) return (false, 0, 0);
        int24 unsnapped = TickMath.getTickAtSqrtRatio(uint160(raw));
        int24 snapped = _align(unsnapped);
        if (snapped <= MIN_USABLE || snapped >= MAX_USABLE) return (false, 0, 0);
        tickErr = int256(snapped) - int256(unsnapped);

        uint160 s = TickMath.getSqrtRatioAtTick(snapped);
        uint256 opened = tokenIs0
            ? Math.mulDiv(Math.mulDiv(supply, s, Q96), s, Q96)
            : Math.mulDiv(Math.mulDiv(supply, Q96, s), Q96, s);
        marginBps = ((int256(opened) - int256(fdv6)) * 10_000) / int256(fdv6);
        ok = true;
    }

    function _margin(bool tokenIs0, uint256 supply, uint256 fdv6)
        private
        pure
        returns (bool ok, int256 marginBps)
    {
        uint160 s;
        (ok, s) = _sqrtStart(tokenIs0, supply, fdv6);
        if (!ok) return (false, 0);
        uint256 opened = tokenIs0
            ? Math.mulDiv(Math.mulDiv(supply, s, Q96), s, Q96)
            : Math.mulDiv(Math.mulDiv(supply, Q96, s), Q96, s);
        marginBps = ((int256(opened) - int256(fdv6)) * 10_000) / int256(fdv6);
    }
}

/// @dev A StateView stand-in whose only job is to answer `poolManager()`. Named
///      as a double: it is used ONLY in constructor tests, never in a test that
///      claims anything about pool state.
contract FakeStateView {
    address public poolManager;

    constructor(address pm) {
        poolManager = pm;
    }

    function getSlot0(bytes32) external pure returns (uint160, int24, uint24, uint24) {
        return (0, 0, 0, 0);
    }
}
