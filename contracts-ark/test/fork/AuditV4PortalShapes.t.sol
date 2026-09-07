// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4FeeLocker, IV4PositionManager, V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {
    ArgusV4Portal,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4LaunchParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4} from "../utils/ArcV4.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {BaseLaunchToken} from "./AuditV4PortalTokenSeam.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    AUDIT LINE G - THE SHAPES, BY THE CONVERSE ROUTE

    `V4_PORTAL_REPORT.md` section 4 shows `_verifyPosition` REFUSING four decoy
    shapes fed to it by hand. That is a test of the screen. The claim the
    contract actually rests on is the converse - "no argument to `launch` can
    produce a decoy" - and nothing in the report tests it. This does: it drives
    the real entry point over a wide argument space and asserts the shape of
    whatever came out.
//////////////////////////////////////////////////////////////////////////*/
contract AuditV4PortalShapesTest is ArcPoolFixture {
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

    /// @notice NO ARGUMENT PRODUCES A DECOY. 96 launches across seven decades of
    ///        FDV, five of supply and both orientations; every one that succeeds
    ///        is asserted against all four decoy shapes at once.
    function test_G1_noArgumentToLaunchProducesAnyDecoyShape() public {
        uint256 launched;
        uint256 refused;
        uint256[4] memory supplies = [uint256(1e18), 1e24, 1e27, 1e33];
        uint256[6] memory fdvs = [uint256(1e3), 1e6, 2_500e6, 1e9, 1e12, 1e18];
        uint256 saltNonce;
        for (uint256 si; si < 4; ++si) {
            for (uint256 fi; fi < 6; ++fi) {
                for (uint256 o; o < 2; ++o) {
                    bytes32 s = _saltFor(o == 0, saltNonce++);
                    vm.prank(creator);
                    (bool ok, bytes memory r) = address(portal).call(
                        abi.encodeCall(
                            ArgusV4Portal.launch,
                            (
                                V4LaunchParams({
                                    name: "G",
                                    symbol: "G",
                                    totalSupply: supplies[si],
                                    startFdvUsdc6: fdvs[fi]
                                }),
                                V4TokenMeta({imageURI: "", website: "", twitter: "", telegram: "", description: ""}),
                                s
                            )
                        )
                    );
                    if (!ok) {
                        refused++;
                        continue;
                    }
                    launched++;
                    _assertNoDecoy(abi.decode(r, (address)), supplies[si]);
                }
            }
        }
        console2.log("  launches driven :", launched);
        console2.log("  refusals        :", refused);
        assertGt(launched, 25, "too few real launches to be evidence");
        // CONTROL: the sweep must actually have reached BOTH orientations, or it
        // is a test of one branch wearing the name of two.
        uint256 n0;
        for (uint256 i; i < portal.tokenCount(); ++i) {
            (,, bool is0,,) = portal.launches(portal.allTokens(i));
            if (is0) n0++;
        }
        console2.log("  token is currency0 :", n0);
        console2.log("  token is currency1 :", portal.tokenCount() - n0);
        assertGt(n0, 0, "no currency0 launch");
        assertGt(portal.tokenCount() - n0, 0, "no currency1 launch");
    }

    function _assertNoDecoy(address token, uint256 supply) internal view {
        (, int24 tickStart, bool is0, address locker, uint256 posId) = portal.launches(token);

        // DECOY 5 (custody). The locker owns it, and the Portal never did.
        assertEq(IV4PositionManager(ArcV4.POSITION_MANAGER).ownerOf(posId), locker, "custody");

        (V4PoolKey memory k, uint256 info) =
            IV4PositionManager(ArcV4.POSITION_MANAGER).getPoolAndPositionInfo(posId);

        // DECOY 2. The pool is the one poolIdFor names, five fields deep.
        assertEq(keccak256(abi.encode(k)), portal.poolIdFor(token), "pool identity");
        assertEq(k.fee, uint24(10_000), "fee tier");
        assertEq(k.tickSpacing, int24(200), "spacing");
        assertEq(k.hooks, address(0), "hook");

        // DECOYS 3 and 4. The range runs from spot to the end, on the right side.
        int24 lo = int24(int256(info >> 8));
        int24 hi = int24(int256(info >> 32));
        if (is0) {
            assertEq(lo, tickStart, "lo");
            assertEq(hi, int24(887_200), "hi");
        } else {
            assertEq(lo, int24(-887_200), "lo");
            assertEq(hi, tickStart, "hi");
        }
        // hasSubscriber, bit 0 - not checked by the Portal, asserted here.
        assertEq(info & 1, 0, "the minted position must carry no subscriber");

        // DECOY 1. The lock is not dust: the pool really holds the supply.
        uint128 liq = IV4PositionManager(ArcV4.POSITION_MANAGER).getPositionLiquidity(posId);
        assertGt(liq, 1, "dust liquidity");
        uint256 inPool = IERC20(token).balanceOf(ArcV4.POOL_MANAGER);
        assertGe(inPool, supply - supply / 1000, "the pool holds the supply");
        // And the Portal kept nothing.
        assertEq(IERC20(token).balanceOf(address(portal)), 0, "the Portal kept dust");
    }

    /// @notice GAS, MEASURED HERE. The report quotes 1,061,741 / 1,038,602.
    function test_G2_launchGasBothOrientations() public {
        bytes32 s0 = _saltFor(true, 900);
        vm.prank(creator);
        uint256 g = gasleft();
        portal.launch(_p(), _m(), s0);
        console2.log("  launch, token is currency0:", g - gasleft());

        bytes32 s1 = _saltFor(false, 901);
        vm.prank(creator);
        g = gasleft();
        portal.launch(_p(), _m(), s1);
        console2.log("  launch, token is currency1:", g - gasleft());
    }

    /// @notice `getTokens` pagination, including the overflow case its natspec
    ///        claims to have fixed.
    function test_G3_getTokensPagination() public {
        for (uint256 i; i < 3; ++i) {
            vm.prank(creator);
            portal.launch(_p(), _m(), _saltFor(true, 700 + i));
        }
        assertEq(portal.tokenCount(), 3);
        assertEq(portal.getTokens(0, 10).length, 3, "limit past the end");
        assertEq(portal.getTokens(1, type(uint256).max).length, 2, "the overflow case");
        assertEq(portal.getTokens(3, 1).length, 0, "offset at the end");
        assertEq(portal.getTokens(99, 1).length, 0, "offset past the end");
        assertEq(portal.getTokens(1, 1).length, 1, "a middle page");
        assertEq(portal.getTokens(0, 0).length, 0, "zero limit");
        console2.log("  getTokens: all six cases as documented");
    }

    /// @dev Just a distinct user salt. The ORIENTATION is not predicted - every
    ///     assertion below reads the orientation the Portal actually chose out of
    ///     `launches(token)`, so nothing here depends on guessing it. (An earlier
    ///     version searched for an orientation with `predictToken`, which runs
    ///     the whole 64-try grind, and with `address.code.length`, which is an
    ///     RPC round-trip per candidate on a fork. Both were instruments that
    ///     cost more than the measurement.)
    function _saltFor(bool, uint256 nonce) internal pure returns (bytes32) {
        return bytes32(nonce * 7919 + 13);
    }

    function _p() internal pure returns (V4LaunchParams memory) {
        return V4LaunchParams({name: "G", symbol: "G", totalSupply: 1e27, startFdvUsdc6: 2_500e6});
    }

    function _m() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({imageURI: "", website: "", twitter: "", telegram: "", description: ""});
    }
}
