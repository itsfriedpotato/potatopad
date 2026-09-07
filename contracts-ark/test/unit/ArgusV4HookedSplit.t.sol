// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusV4HookedSplitter, SplitterConfig} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4Liquidity} from "../../src/libraries/ArgusV4Liquidity.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusV4HookedSplitterHarness} from "../utils/ArgusV4HookedPortalHarness.sol";

/*//////////////////////////////////////////////////////////////////////////
    THE VALUE MODEL'S ARITHMETIC, FUZZED

    Under the per-leg model this file fuzzed ONE identity: five parts of one
    leg summing to that leg. The value model splits the question in two and
    both halves have to hold independently:

      1. WEIGHTS. Four allocations, a tracker's payout asset and a pool's own
         add ratio collapse into TWO per-currency weights, and they must sum
         to exactly BPS at every price and every allocation. If they do not,
         the netting is sized against a total that is not 100% of the value
         and every bucket is wrong by the same unnoticed factor.

      2. SHARES. Each realised pot is divided by those weights with two
         truncating divisions and a remainder, and the three parts must sum
         to the pot EXACTLY.

    No fork, no pool, no swap - this is arithmetic and it is tested as
    arithmetic. What the arithmetic is APPLIED to is a fork question and
    lives in `HookedNettingTest`.
//////////////////////////////////////////////////////////////////////////*/
contract HookedSplitTest is Test {
    /// @dev A CONTRACT ADDRESS, NOT AN EOA, AND THAT IS A MEASUREMENT RATHER
    ///      THAN A CONVENIENCE. {ArgusV4HookedSplitter-initialize} reads the
    ///      token's `rewardTracker()` inside a `try`, and Solidity's `try` does
    ///      NOT catch the `extcodesize` failure that a call to a CODELESS address
    ///      produces - it reverts uncatchably. The first version of this fixture
    ///      used `address(0xA11CE)` and every case reverted for that reason
    ///      rather than for anything to do with the arithmetic.
    ///
    ///      It is not a defect in the contract: `ArgusV4HookedPortal._deployParts`
    ///      passes a clone it deployed three statements earlier, so a codeless
    ///      token is unreachable on the launch path. `test_R7` pins the behaviour
    ///      so a future reader does not rediscover it as a bug.
    address internal A;

    ArgusV4HookedSplitterHarness internal impl;

    /// @dev A range wide enough that a fuzzed price lands inside it most of the
    ///      time and outside it sometimes - both branches of
    ///      {ArgusV4Liquidity-quoteShareBps} matter to the identity in R1.
    int24 internal constant LO = -405_400;
    int24 internal constant HI = 887_200;

    function setUp() public {
        impl = new ArgusV4HookedSplitterHarness();
        A = address(impl);
    }

    function _mk(uint16 treasuryBps, uint16[4] memory alloc)
        internal
        returns (ArgusV4HookedSplitterHarness h)
    {
        h = ArgusV4HookedSplitterHarness(payable(Clones.clone(address(impl))));
        h.initialize(_cfg(treasuryBps, alloc));
        h.bindRange(LO, HI);
    }

    function _cfg(uint16 treasuryBps, uint16[4] memory alloc)
        internal
        view
        returns (SplitterConfig memory)
    {
        return SplitterConfig({
            token: A,
            hook: A,
            locker: A,
            poolManager: A,
            stateView: A,
            quoteAsset: A,
            treasury: A,
            creator: A,
            poolFee: 10_000,
            tickSpacing: 200,
            quoteIsToken0: false,
            treasuryBps: treasuryBps,
            allocation: alloc
        });
    }

    /*//////////////////////////////////////////////////////////////
                        1 - THE WEIGHTS
    //////////////////////////////////////////////////////////////*/

    /// @notice THE IDENTITY THE WHOLE NETTING RESTS ON.
    /// @dev `wQuote + wToken == BPS`, at every allocation and every price. It is
    ///      what makes "the quote claimants want `wQuote/BPS` of the total value"
    ///      a statement about 100% of the value rather than about some other
    ///      number nobody checked.
    function testFuzz_R1_theTwoWeightsAlwaysSumToBPS(
        uint16 a,
        uint16 b,
        uint16 c,
        uint160 sqrtP
    ) public {
        a = uint16(bound(a, 0, 10_000));
        b = uint16(bound(b, 0, 10_000 - a));
        c = uint16(bound(c, 0, 10_000 - a - b));
        uint16 d = uint16(10_000 - a - b - c);
        sqrtP = uint160(bound(sqrtP, TickMath.MIN_SQRT_RATIO, TickMath.MAX_SQRT_RATIO - 1));

        ArgusV4HookedSplitterHarness h = _mk(1000, [a, b, c, d]);
        (uint16 wQ, uint16 wT,,,) = h.weightsOf(sqrtP);
        assertEq(uint256(wQ) + wT, 10_000, "the two weights do not sum to BPS");
    }

    /// @notice With no tracker, the dividend allocation folds into liquidity and
    ///         says so.
    /// @dev The fixture's "token" is the harness, which has no `rewardTracker()`,
    ///      so `initialize` catches and leaves the tracker unset - the same state
    ///      a `RewardMode.NONE` launch reaches.
    function test_R8_withNoTrackerTheDividendAllocationFoldsIntoLiquidity() public {
        ArgusV4HookedSplitterHarness h = _mk(1000, [uint16(0), 0, 10_000, 0]);
        assertEq(h.rewardTracker(), address(0), "the fixture unexpectedly has a tracker");

        uint160 mid = TickMath.getSqrtRatioAtTick(0);
        (uint16 wQ, uint16 wT, uint16 dQ, uint16 dT, bytes32 reason) = h.weightsOf(mid);

        assertEq(dQ, 0, "a dividend weight survived with no tracker");
        assertEq(dT, 0, "a dividend weight survived with no tracker");
        assertEq(reason, bytes32("NO_REWARD_TRACKER"), "the reroute was not disclosed");
        // The whole 100% became liquidity, split by the pool's own add ratio.
        assertEq(uint256(wQ) + wT, 10_000, "conservation");
        assertGt(wQ, 0, "at a mid-range price the liquidity bucket wants some quote");
        assertGt(wT, 0, "at a mid-range price the liquidity bucket wants some token");
    }

    /// @notice BELOW THE RANGE THE LIQUIDITY BUCKET IS 100% TOKEN.
    /// @dev This is the state a single-sided launch reaches whenever spot falls
    ///      under the start price, and it is precisely where the OLD design's
    ///      `donate` failed outright for want of in-range liquidity. Here it is
    ///      an ordinary answer from the ratio function.
    function test_R9_belowTheRangeTheLiquidityBucketWantsNoQuote() public {
        ArgusV4HookedSplitterHarness h = _mk(1000, [uint16(0), 0, 0, 10_000]);
        // `quoteIsToken0` is false in the fixture, so "token" is currency0 and a
        // price at the LOWER edge is a position holding only currency0.
        (uint16 wQ, uint16 wT,,,) = h.weightsOf(TickMath.getSqrtRatioAtTick(LO));
        assertEq(wQ, 0, "the liquidity bucket wanted quote below its own range");
        assertEq(wT, 10_000, "and it should have wanted all token");
    }

    /*//////////////////////////////////////////////////////////////
                        2 - THE SHARES
    //////////////////////////////////////////////////////////////*/

    /// @notice CONSERVATION, over the whole input space.
    function testFuzz_R2_theThreeSharesAlwaysSumToThePotEXACTLY(
        uint256 pot,
        uint16 wNamed,
        uint16 wDividend
    ) public view {
        pot = bound(pot, 0, type(uint128).max);
        wNamed = uint16(bound(wNamed, 0, 10_000));
        wDividend = uint16(bound(wDividend, 0, 10_000 - wNamed));
        uint16 wTotal = uint16(bound(uint256(wNamed) + wDividend, 0, 10_000));
        if (wTotal < wNamed + wDividend) wTotal = wNamed + wDividend;

        (uint256 n, uint256 d, uint256 r) = impl.sharesOf(pot, wNamed, wDividend, wTotal);
        if (wTotal == 0) {
            assertEq(n + d + r, 0, "a pot with no claimants was distributed");
        } else {
            assertEq(n + d + r, pot, "the shares lost or created value");
        }
    }

    /// @notice A BUCKET SET TO ZERO RECEIVES EXACTLY ZERO, and the remainder
    ///         bucket absorbs the truncation.
    function testFuzz_R3_aBucketSetToZeroReceivesEXACTLYZero(uint256 pot) public view {
        pot = bound(pot, 0, type(uint128).max);
        (uint256 n, uint256 d, uint256 r) = impl.sharesOf(pot, 0, 6000, 10_000);
        assertEq(n, 0, "a zero-weight bucket received something");
        assertEq(n + d + r, pot, "conservation");
        // The remainder takes at most the dust of two truncating divisions.
        assertLe(r, pot - d, "the remainder exceeded what was left");
    }

    /// @notice EACH POT IS DIVIDED BY ITS OWN CLAIMANTS' WEIGHTS, not by their
    ///         share of the whole allocation.
    /// @dev A 40% creator whose only quote-side company is a 20% dividend takes
    ///      40/60 of the quote pot - because the swap was sized to make that pot
    ///      60% of value in the first place. Getting this wrong by dividing by
    ///      BPS instead would under-pay every bucket and silently leave the
    ///      difference in the contract.
    function test_R4_aPotIsDividedByTheWeightsOfItsOwnClaimants() public view {
        (uint256 creator, uint256 dividend, uint256 rest) = impl.sharesOf(600_000, 4000, 2000, 6000);
        assertEq(creator, 400_000, "creator did not take 40/60 of the pot");
        assertEq(dividend, 200_000, "dividend did not take 20/60 of the pot");
        assertEq(rest, 0, "there should be nothing left when the weights are exhausted");
    }

    /// @notice A POT WITH NO CLAIMANTS IS LEFT ALONE.
    function test_R5_aPotWithNoClaimantsIsNotDistributed() public view {
        (uint256 n, uint256 d, uint256 r) = impl.sharesOf(12_345, 0, 0, 0);
        assertEq(n + d + r, 0, "a pot nobody wants was paid to somebody");
    }

    /*//////////////////////////////////////////////////////////////
                    3 - INITIALIZE AND BIND
    //////////////////////////////////////////////////////////////*/

    function test_R6_anAllocationThatDoesNotSumTo10000IsRefusedAtInitialize() public {
        ArgusV4HookedSplitterHarness h =
            ArgusV4HookedSplitterHarness(payable(Clones.clone(address(impl))));
        vm.expectRevert(ArgusV4HookedSplitter.InvalidAllocation.selector);
        h.initialize(_cfg(1000, [uint16(1), 1, 1, 1]));
    }

    /// @notice `initialize` against a CODELESS token reverts, and it is
    ///         unreachable on the launch path.
    function test_R7_initializeAgainstACodelessTokenReverts() public {
        ArgusV4HookedSplitterHarness h =
            ArgusV4HookedSplitterHarness(payable(Clones.clone(address(impl))));
        SplitterConfig memory cfg = _cfg(0, [uint16(10_000), 0, 0, 0]);
        cfg.token = address(0xDEAD00);
        vm.expectRevert();
        h.initialize(cfg);
    }

    /// @notice The implementation itself can never be initialized.
    function test_R10_theImplementationIsPermanentlyUninitializable() public {
        vm.expectRevert();
        impl.initialize(_cfg(0, [uint16(10_000), 0, 0, 0]));
    }

    /// @notice A ZERO stateView is refused. It is the only new required address
    ///         in the config and it is the one the netting cannot run without.
    function test_R11_aZeroStateViewIsRefused() public {
        ArgusV4HookedSplitterHarness h =
            ArgusV4HookedSplitterHarness(payable(Clones.clone(address(impl))));
        SplitterConfig memory cfg = _cfg(0, [uint16(10_000), 0, 0, 0]);
        cfg.stateView = address(0);
        vm.expectRevert();
        h.initialize(cfg);
    }

    /// @notice The range is Portal-only and one-shot.
    function test_R12_bindRangeIsPortalOnlyAndOneShot() public {
        ArgusV4HookedSplitterHarness h = _mk(1000, [uint16(10_000), 0, 0, 0]);
        vm.expectRevert(ArgusV4HookedSplitter.RangeAlreadyBound.selector);
        h.bindRange(LO, HI);

        ArgusV4HookedSplitterHarness g =
            ArgusV4HookedSplitterHarness(payable(Clones.clone(address(impl))));
        g.initialize(_cfg(1000, [uint16(10_000), 0, 0, 0]));
        vm.prank(address(0xB0B));
        vm.expectRevert();
        g.bindRange(LO, HI);
    }

    /// @notice AN UNBOUND SPLITTER DISTRIBUTES NOTHING.
    /// @dev Fail-closed rather than guessing the liquidity bucket's currency mix.
    ///      Unreachable in production - the Portal binds inside `launch`, before
    ///      the pool has traded - and asserted so it stays that way.
    function test_R13_anUnboundSplitterDistributesNothing() public {
        ArgusV4HookedSplitterHarness g =
            ArgusV4HookedSplitterHarness(payable(Clones.clone(address(impl))));
        g.initialize(_cfg(1000, [uint16(10_000), 0, 0, 0]));
        (uint256 q, uint256 t) = g.distribute();
        assertEq(q, 0, "an unbound splitter distributed quote");
        assertEq(t, 0, "an unbound splitter distributed token");
    }

    /// @notice The shipped cap is the number the ladder chose.
    /// @dev Asserted against a literal so that moving the constant without
    ///      re-running `HookedSandwichLadderTest` fails a test rather than
    ///      quietly shipping an unmeasured bound.
    function test_R14_theShippedSwapCapIsTheMeasuredOne() public view {
        assertEq(impl.swapCapPpm(), 5_000, "the swap cap moved without the ladder moving");
        assertEq(impl.swapLimitPpm(), 20_000, "the price-limit belt moved");
    }
}
