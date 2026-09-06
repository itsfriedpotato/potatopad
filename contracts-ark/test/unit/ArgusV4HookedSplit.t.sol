// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusV4HookedSplitter, SplitterConfig} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookedSplitterHarness} from "../utils/ArgusV4HookedPortalHarness.sol";

/*//////////////////////////////////////////////////////////////////////////
    THE ALLOCATION ARITHMETIC, FUZZED

    Five outputs from one input, four truncating divisions, and the property
    that has to hold on every launch of every size in both currencies is
    CONSERVATION: the five parts sum to the input EXACTLY. A spot check at
    one convenient number would not see the case where three truncations
    lose 3 wei and the fifth bucket is computed rather than derived.

    No fork, no pool, no swap - this is arithmetic and it is tested as
    arithmetic.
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

    function setUp() public {
        impl = new ArgusV4HookedSplitterHarness();
        A = address(impl);
    }

    function _mk(uint16 treasuryBps, uint16[4] memory alloc)
        internal
        returns (ArgusV4HookedSplitterHarness h)
    {
        h = ArgusV4HookedSplitterHarness(payable(Clones.clone(address(impl))));
        h.initialize(
            SplitterConfig({
                token: A,
                hook: A,
                locker: A,
                poolManager: A,
                quoteAsset: A,
                treasury: A,
                creator: A,
                poolFee: 10_000,
                tickSpacing: 200,
                quoteIsToken0: false,
                treasuryBps: treasuryBps,
                allocation: alloc
            })
        );
    }

    function testFuzz_R1_theFivePartsAlwaysSumToTheInputEXACTLY(
        uint256 amount,
        uint16 treasuryBps,
        uint16 a,
        uint16 b,
        uint16 c
    ) public {
        amount = bound(amount, 0, type(uint128).max);
        treasuryBps = uint16(bound(treasuryBps, 0, 10_000));
        a = uint16(bound(a, 0, 10_000));
        b = uint16(bound(b, 0, 10_000 - a));
        c = uint16(bound(c, 0, 10_000 - a - b));
        uint16 d = uint16(10_000 - a - b - c);

        ArgusV4HookedSplitterHarness h = _mk(treasuryBps, [a, b, c, d]);
        (uint256 t, uint256 cr, uint256 bu, uint256 di, uint256 li) = h.splitOf(amount);

        assertEq(t + cr + bu + di + li, amount, "the split lost or created value");
    }

    /// @notice ROUNDING IS DOWN, AND THE REMAINDER GOES TO LIQUIDITY.
    /// @dev The v3 processor pushes its dust to the PROTOCOL FEE. Here it goes to
    ///      the liquidity bucket, which is the one destination that cannot be a
    ///      named address and therefore cannot be quietly enriched by rounding.
    function testFuzz_R2_aBucketSetToZeroReceivesEXACTLYZero(uint256 amount) public {
        amount = bound(amount, 0, type(uint128).max);
        // creator 0, burn 5000, dividend 5000, liquidity 0.
        ArgusV4HookedSplitterHarness h = _mk(1000, [uint16(0), 5000, 5000, 0]);
        (, uint256 cr,,, uint256 li) = h.splitOf(amount);
        assertEq(cr, 0, "a zero creator allocation still received something");
        // Liquidity is the REMAINDER bucket, so it takes the truncation dust even
        // at a zero allocation. That is stated rather than asserted away: at most
        // 2 wei, and it is what makes R1 hold.
        assertLe(li, 2, "the remainder bucket took more than the truncation dust");
    }

    function test_R3_theTreasuryCutComesOffTheTopAndTheCreatorSplitsTheREST() public {
        ArgusV4HookedSplitterHarness h = _mk(1000, [uint16(4000), 2000, 3000, 1000]);
        (uint256 t, uint256 cr, uint256 bu, uint256 di, uint256 li) = h.splitOf(1_000_000);

        assertEq(t, 100_000, "treasury is not 10% of the gross");
        uint256 rest = 900_000;
        assertEq(cr, rest * 4000 / 10_000, "creator is not 40% of the REST");
        assertEq(bu, rest * 2000 / 10_000, "burn");
        assertEq(di, rest * 3000 / 10_000, "dividend");
        assertEq(li, rest * 1000 / 10_000, "liquidity");
        assertEq(t + cr + bu + di + li, 1_000_000, "conservation");
    }

    /// @notice A zero-treasury Portal gives the creator's slider the whole thing.
    function test_R4_atZeroTreasuryBpsTheCreatorAllocationGovernsEverything() public {
        ArgusV4HookedSplitterHarness h = _mk(0, [uint16(10000), 0, 0, 0]);
        (uint256 t, uint256 cr,,,) = h.splitOf(777_777);
        assertEq(t, 0, "treasury took something at 0 bps");
        assertEq(cr, 777_777, "the creator did not get all of it");
    }

    function test_R5_anAllocationThatDoesNotSumTo10000IsRefusedAtInitialize() public {
        ArgusV4HookedSplitterHarness h =
            ArgusV4HookedSplitterHarness(payable(Clones.clone(address(impl))));
        vm.expectRevert(ArgusV4HookedSplitter.InvalidAllocation.selector);
        h.initialize(
            SplitterConfig({
                token: A,
                hook: A,
                locker: A,
                poolManager: A,
                quoteAsset: A,
                treasury: A,
                creator: A,
                poolFee: 10_000,
                tickSpacing: 200,
                quoteIsToken0: false,
                treasuryBps: 1000,
                allocation: [uint16(1), 1, 1, 1]
            })
        );
    }

    /// @notice `initialize` against a CODELESS token reverts, and it is
    ///         unreachable on the launch path.
    /// @dev See the note on {A}. Pinned so the behaviour is recorded rather than
    ///      rediscovered.
    function test_R7_initializeAgainstACodelessTokenReverts() public {
        ArgusV4HookedSplitterHarness h =
            ArgusV4HookedSplitterHarness(payable(Clones.clone(address(impl))));
        vm.expectRevert();
        h.initialize(
            SplitterConfig({
                token: address(0xDEAD00),
                hook: A,
                locker: A,
                poolManager: A,
                quoteAsset: A,
                treasury: A,
                creator: A,
                poolFee: 10_000,
                tickSpacing: 200,
                quoteIsToken0: false,
                treasuryBps: 0,
                allocation: [uint16(10000), 0, 0, 0]
            })
        );
    }

    /// @notice The implementation itself can never be initialized.
    /// @dev An EIP-1167 clone target sitting on chain with an un-run
    ///      `initialize` is claimable by whoever calls it first, and for this
    ///      contract that means choosing where a launch's whole fee stream goes.
    function test_R6_theImplementationIsPermanentlyUninitializable() public {
        vm.expectRevert();
        impl.initialize(
            SplitterConfig({
                token: A,
                hook: A,
                locker: A,
                poolManager: A,
                quoteAsset: A,
                treasury: A,
                creator: A,
                poolFee: 10_000,
                tickSpacing: 200,
                quoteIsToken0: false,
                treasuryBps: 0,
                allocation: [uint16(10000), 0, 0, 0]
            })
        );
    }
}
