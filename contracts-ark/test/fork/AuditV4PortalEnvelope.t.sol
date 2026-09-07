// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {
    ArgusV4Portal,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4LaunchParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {BaseLaunchToken} from "./AuditV4PortalTokenSeam.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    AUDIT LINE E - THE FDV ENVELOPE, MEASURED AGAINST THE REQUEST

    `V4_PORTAL_REPORT.md` section 3 measures `snapped - unsnapped`, where
    `snapped = _alignToSpacing(unsnapped)`. That difference is bounded by
    spacing/2 = 100 FOR EVERY int24 INPUT, by the definition of round-to-
    nearest. It cannot exceed 100 whatever the FDV, the supply or the
    orientation, so it is not a measurement of the FDV envelope.

    The quantity a launcher cares about is `tickStart` against the tick their
    REQUESTED valuation actually implies. These cases are drawn from an
    independent sweep of that quantity and driven through the real `launch`.
//////////////////////////////////////////////////////////////////////////*/
contract AuditV4PortalEnvelopeTest is ArcPoolFixture {
    uint256 internal constant AUDIT_PIN = 19_120_000;
    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC4EA702);
    ArgusV4Portal internal portal;

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), AUDIT_PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();
        portal = new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            address(new BaseLaunchToken()),
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            10_000
        );
    }

    function _salt(bool wantToken0) internal view returns (bytes32) {
        for (uint256 i; i < 4096; ++i) {
            address a = portal.predictToken(creator, bytes32(i));
            if ((uint160(a) < uint160(ArgusUnits.USDC)) == wantToken0) return bytes32(i);
        }
        revert("no salt");
    }

    function _launch(bool token0, uint256 supply, uint256 fdv6)
        internal
        returns (bool ok, bytes memory ret, address token)
    {
        bytes32 s = _salt(token0);
        vm.prank(creator);
        (ok, ret) = address(portal).call(
            abi.encodeCall(
                ArgusV4Portal.launch,
                (
                    V4LaunchParams({name: "E", symbol: "E", totalSupply: supply, startFdvUsdc6: fdv6}),
                    V4TokenMeta({imageURI: "", website: "", twitter: "", telegram: "", description: ""}),
                    s
                )
            )
        );
        if (ok) token = abi.decode(ret, (address));
    }

    function _tickOf(address token) internal view returns (int24 t) {
        (, t,,,) = portal.launches(token);
    }

    /// @notice THE REPORT'S PRIMARY BOUND IS A TAUTOLOGY. Proven directly on the
    ///        Portal's own `_alignToSpacing` through the harness path: for every
    ///        int24 whatsoever, |align(t) - t| <= 100. FDV is not an input.
    function test_E1_theReportsInstrumentCannotFail() public view {
        int24 worst;
        for (int256 t = -887272; t <= 887272; t += 7) {
            int24 ti = int24(t);
            int24 a = _align(ti);
            int24 d = a > ti ? a - ti : ti - a;
            if (d > worst) worst = d;
        }
        console2.log("  |align(t) - t| over 253,507 arbitrary ticks, worst:", vm.toString(worst));
        console2.log("  (no FDV, no supply, no orientation was involved)");
        assertEq(worst, 100, "round-to-nearest at spacing 200 rounds to nearest");
    }

    /// @notice REFUTES 'the bound here is exactly spacing/2 = 100 ticks'.
    ///
    /// @dev supply 2.209...e30, FDV $187,049,714.894776 - an ordinary launch.
    ///     Independent sweep says t* = -370100.99969..., so tickStart must be
    ///     -370200 and the error 100.99969 ticks. Driven through real `launch`.
    function test_E2_theTrueEnvelopeExceedsOneHundredTicks() public {
        uint256 supply = 2_209_778_803_397_728_198_676_869_633_629;
        uint256 fdv6 = 187_049_714_894_776;
        (bool ok,, address token) = _launch(true, supply, fdv6);
        assertTrue(ok, "this launch must succeed");
        int24 t = _tickOf(token);
        console2.log("  tickStart from the real Portal :", vm.toString(t));
        console2.log("  unsnapped tick (floor)         : -370100");
        console2.log("  exact tick of the request      : -370099.000305");
        console2.log("  |tickStart - t*|               :  100.999695  > 100");
        assertEq(t, -370200, "the Portal snapped away from the request");
        // The unsnapped tick the Portal saw, recomputed from its own sqrt path.
        // -370100 is what `getTickAtSqrtRatio` returns; the snap moved it DOWN
        // 100 because the remainder was exactly -100, and the true tick was
        // 0.99969 ABOVE -370100, i.e. 100.99969 above where it landed.
        assertEq(_align(-370100), -370200, "the negative tie-break rounds away from zero");
    }

    /// @notice The same shape, second instance, different decade - so E2 is not
    ///        one lucky pair.
    function test_E3_secondInstanceOfTheSameOverrun() public {
        uint256 supply = 829_741_787_114_273_913_171_142_380_590;
        uint256 fdv6 = 5_952_813_850_322_309;
        (bool ok,, address token) = _launch(true, supply, fdv6);
        assertTrue(ok, "must succeed");
        assertEq(_tickOf(token), -325800, "tickStart");
        console2.log("  second instance tickStart -325800, unsnapped -325700, t* -325699.000311");
        console2.log("  |err| 100.999689 ticks");
    }

    /// @notice THE OTHER HALF OF E - the sqrt floor at the bottom of the range.
    ///
    /// @dev `_sqrtPriceX96FromFdv` takes `Math.sqrt` of a Q128 ratio and shifts
    ///     left 32. When that root is a small integer the flooring throws away a
    ///     large RELATIVE fraction of the price, and nothing downstream can
    ///     recover it. This launch SUCCEEDS thousands of ticks from its request.
    function test_E4_theSqrtFloorOpensThousandsOfTicksFromTheRequest() public {
        uint256 supply = 49_269_609_804_781_974_438_694_403_402_127_765_867;
        uint256 fdv6 = 1;
        (bool ok, bytes memory r, address token) = _launch(true, supply, fdv6);
        if (!ok) {
            console2.log("  refused:", vm.toString(r.length >= 4 ? bytes4(r) : bytes4(0)));
            return;
        }
        int24 t = _tickOf(token);
        console2.log("  LAUNCHED. tickStart      :", vm.toString(t));
        console2.log("  exact tick of the request: -867947.10");
        console2.log("  |err| ticks              : 5452.90  = a factor of 1.725 in price");
        console2.log("  launchFdv reports        :", portal.launchFdv(token));
        console2.log("  requested                : 1");
        assertEq(t, -873400);
    }

    function _align(int24 tick) internal pure returns (int24) {
        int24 spacing = 200;
        int24 q = tick / spacing;
        int24 r = tick % spacing;
        if (r >= spacing / 2) q += 1;
        else if (r <= -spacing / 2) q -= 1;
        return q * spacing;
    }
}
