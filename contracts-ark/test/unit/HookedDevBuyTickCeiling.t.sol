// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {ArgusV4DevBuy} from "../../src/libraries/ArgusV4DevBuy.sol";

/// @title HookedDevBuyTickCeilingTest
/// @notice The dev buy's tick ceiling is written down ONCE, and this refuses the
///         second copy that used to exist beside it.
///
/// @dev 🔴 THIS EXISTS BECAUSE THE TWO COPIES WERE ALREADY DIFFERENT JOBS AND
///      NOTHING SAID SO.
///
///      `DEV_BUY_MAX_TICK_MOVE` was declared twice: a `public constant` on
///      {ArgusV4HookedPortal}, and a `private constant` in {ArgusV4DevBuy}, the
///      library the Portal DELEGATECALLs for the opening buy. Only the library's
///      is ever read at run time, by `ArgusV4DevBuy._priceLimit`. The Portal's
///      is read by nothing in `src/` at all - only by an operator following
///      `DEPLOY_V4.md` §6 and by the fork suite that checks the ceiling.
///
///      MEASURED, BOTH DIRECTIONS:
///
///        Portal's copy   13,863 -> 20,000   `HookedDevBuyPriceCeilingTest` GREEN
///        library's copy  13,863 -> 20,000   RED, "walked past the ceiling:
///                                           20000 > 13863"
///
///      The green row is the defect, and the reason it is green is worth stating
///      because it is the trap in any test of this shape: that suite bounds the
///      OBSERVED tick move by `portal.DEV_BUY_MAX_TICK_MOVE()`, so raising the
///      published number loosens the test's own bound and the still-enforced
///      13,863 fits comfortably inside it. The published ceiling was free to move
///      anywhere, in either direction, with every test in the repository green -
///      including looser than the truth, which is the direction that misleads.
///
///      `POOL_FEE` and `TICK_SPACING` are duplicated into that same library and
///      are NOT in this class: a mismatch there builds a different `PoolKey`, so
///      the opening swap lands on a pool nobody opened and the launch reverts.
///      `MIN_SQRT_LIMIT` and `MAX_SQRT_LIMIT` are `TickMath.MIN_SQRT_RATIO + 1`
///      and `MAX_SQRT_RATIO - 1` on both sides, so they cannot drift
///      independently of the vendored library either. This one constant was the
///      only silent copy.
///
///      ------------------------------------------------------------------
///      THE FIX, AND WHY A TEST IS STILL NEEDED AFTER IT
///      ------------------------------------------------------------------
///      The literal now exists once, in the library, and the Portal's public
///      constant is DEFINED AS that one. Drift is not detected, it is
///      impossible: the compiler resolves both to the same value and there is no
///      second number to disagree with.
///
///      What remains possible is a re-divorce - somebody types a literal back
///      into the Portal, which is precisely how the pair came apart the first
///      time. It compiles, it deploys, and it changes nothing anywhere except
///      the number an operator is told to read back. That is what this refuses.
///
///      ------------------------------------------------------------------
///      🔴 WHAT THIS INSTRUMENT IS, AND WHAT IT CANNOT SEE
///      ------------------------------------------------------------------
///      It reads the Portal's SOURCE, because the property is a source property
///      and 0.8.24 gives no other route to it: `ArgusV4HookedPortal
///      .DEV_BUY_MAX_TICK_MOVE` does not compile - solc exposes constants
///      through a contract NAME only for libraries and interfaces, not contracts
///      - and the alternative, a deployed Portal, needs six wired contracts and
///      a fork, which is the RPC this test exists to do without.
///
///      So it cannot see a value; it sees a DECLARATION. A second copy written
///      some other way than `NAME = ` - a getter that returns a literal, say -
///      is outside it. `test_C3` is the in-run control that the detector fires
///      at all, because a scan that reports an absence proves nothing until it
///      has been shown finding a presence.
contract HookedDevBuyTickCeilingTest is Test {
    string internal constant SUBJECT = "src/ArgusV4HookedPortal.sol";

    /// @dev The declaration the Portal is required to carry, verbatim.
    string internal constant DERIVED =
        "int24 public constant DEV_BUY_MAX_TICK_MOVE = ArgusV4DevBuy.DEV_BUY_MAX_TICK_MOVE;";

    /// @dev Any assignment to the name at all. Exactly one may exist and it must
    ///      be {DERIVED}, so this counts the whole class rather than blacklisting
    ///      the literal `13_863` - a blacklist would welcome `20_000`.
    string internal constant ANY_ASSIGNMENT = "DEV_BUY_MAX_TICK_MOVE = ";

    function test_C1_thePortalDerivesTheCeilingRatherThanRestatingIt() public view {
        assertEq(
            _count(vm.readFile(SUBJECT), DERIVED),
            1,
            "ArgusV4HookedPortal no longer defines DEV_BUY_MAX_TICK_MOVE as ArgusV4DevBuy's. See this file's header: do not fix this by making two literals agree."
        );
    }

    function test_C2_thereIsNoSecondCopyToDriftFrom() public view {
        assertEq(
            _count(vm.readFile(SUBJECT), ANY_ASSIGNMENT),
            1,
            "ArgusV4HookedPortal assigns DEV_BUY_MAX_TICK_MOVE more than once: the published ceiling and the enforced ceiling can disagree again. See this file's header."
        );
    }

    /// @notice 🔴 IN-RUN POSITIVE CONTROL. Both scans above report a count, and a
    ///         count is only evidence once the counter has been seen to count.
    function test_C3_control_theDetectorFiresOnAPlantedSecondCopy() public pure {
        string memory planted =
            "    int24 public constant DEV_BUY_MAX_TICK_MOVE = 20_000;\n    int24 private constant DEV_BUY_MAX_TICK_MOVE = 13_863;";
        assertEq(
            _count(planted, ANY_ASSIGNMENT), 2, "CONTROL FAILED: the scan cannot see two assignments"
        );
        assertEq(_count(planted, DERIVED), 0, "CONTROL FAILED: the scan mistakes a literal for the derived form");
    }

    /// @dev The value itself, read where it lives. An equality between two zeroes
    ///      would pass while saying nothing and `int24` defaults to zero, so the
    ///      shared number is required to be a real bound: positive, and inside
    ///      the tick domain a v4 pool can address.
    function test_C4_theSharedValueIsARealBound() public pure {
        int24 v = ArgusV4DevBuy.DEV_BUY_MAX_TICK_MOVE;
        assertGt(v, 0, "the dev-buy tick ceiling is not a positive offset");
        assertLt(v, 887_272, "the dev-buy tick ceiling is outside the v4 tick domain");
    }

    /// @dev Occurrences of `needle` in `hay`. `vm.indexOf` finds the first only,
    ///      and the whole question here is whether there is a SECOND.
    function _count(string memory hay, string memory needle) internal pure returns (uint256 n) {
        bytes memory h = bytes(hay);
        bytes memory x = bytes(needle);
        if (x.length == 0 || h.length < x.length) return 0;
        for (uint256 i; i <= h.length - x.length; ++i) {
            bool hit = true;
            for (uint256 j; j < x.length; ++j) {
                if (h[i + j] != x[j]) {
                    hit = false;
                    break;
                }
            }
            if (hit) ++n;
        }
    }
}
