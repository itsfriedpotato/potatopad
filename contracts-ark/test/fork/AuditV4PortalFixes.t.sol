// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {
    ArgusV4Portal,
    IPermit2,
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
import {BaseLaunchToken, PostLaunchMintableToken} from "./AuditV4PortalTokenSeam.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    AUDIT LINE C - THE FOUR SELF-CAUGHT ERRORS: THE FIXES, NOT THE FINDINGS
//////////////////////////////////////////////////////////////////////////*/
contract AuditV4PortalFixesTest is ArcPoolFixture {
    uint256 internal constant AUDIT_PIN = 19_120_000;
    uint256 internal constant INT128_MAX = 170_141_183_460_469_231_731_687_303_715_884_105_727;

    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC4EA702);
    address internal stranger = address(0x57A);
    ArgusV4Portal internal portal;
    ArgusV4Portal internal mintablePortal;

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), AUDIT_PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();
        portal = _mk(address(new BaseLaunchToken()));
        mintablePortal = _mk(address(new PostLaunchMintableToken()));
    }

    function _mk(address impl) internal returns (ArgusV4Portal) {
        return new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            impl,
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            10_000
        );
    }

    function _salt(ArgusV4Portal p, bool w) internal view returns (bytes32) {
        for (uint256 i; i < 4096; ++i) {
            if ((uint160(p.predictToken(creator, bytes32(i))) < uint160(ArgusUnits.USDC)) == w) return bytes32(i);
        }
        revert("no salt");
    }

    function _try(ArgusV4Portal p, bool t0, uint256 sup, uint256 fdv)
        internal
        returns (bool ok, bytes memory ret)
    {
        bytes32 s = _salt(p, t0);
        vm.prank(creator);
        (ok, ret) = address(p).call(
            abi.encodeCall(
                ArgusV4Portal.launch,
                (
                    V4LaunchParams({name: "C", symbol: "C", totalSupply: sup, startFdvUsdc6: fdv}),
                    V4TokenMeta({imageURI: "", website: "", twitter: "", telegram: "", description: ""}),
                    s
                )
            )
        );
    }

    /*------------------------------------------------------------------
        C2 - THE SUPPLY CEILING, BOTH SIDES, BOTH ORIENTATIONS
    ------------------------------------------------------------------*/

    function test_C2_supplyCeilingBothSidesBothOrientations() public {
        for (uint256 o; o < 2; ++o) {
            bool t0 = o == 0;
            // POSITIVE CONTROL: exactly type(int128).max must LAUNCH.
            (bool ok, bytes memory r) = _try(portal, t0, INT128_MAX, 2_500e6);
            console2.log(t0 ? "  token0 @ int128.max     :" : "  token1 @ int128.max     :", ok);
            if (!ok) console2.log("    revert:", vm.toString(r.length >= 4 ? bytes4(r) : bytes4(0)));
            assertTrue(ok, "the boundary value itself must launch, or the guard is off by one");

            // One above must be refused AT THE ENTRY POINT, not four calls later.
            (ok, r) = _try(portal, t0, INT128_MAX + 1, 2_500e6);
            assertFalse(ok, "int128.max + 1 must be refused");
            assertEq(bytes4(r), ArgusV4Portal.SupplyTooLarge.selector, "refused by the Portal, not by v4");
            console2.log("    +1 -> SupplyTooLarge (not v4's SafeCastOverflow)");
        }
    }

    /*------------------------------------------------------------------
        C1 - THE mulDiv PANIC: FIXED AT ONE SITE, NOT AT THE CLASS
    ------------------------------------------------------------------*/

    /// @notice The guard added to `_sqrtPriceX96FromFdv` really is exact - the
    ///        error a caller sees at the boundary is the Portal's own.
    function test_C1_ratioGuardIsExactAtTheEntryPoint() public {
        // ratio >= 2^128 : refused, named.
        (bool ok, bytes memory r) = _try(portal, true, 1, (1 << 128));
        assertFalse(ok);
        assertEq(bytes4(r), ArgusV4Portal.PriceOutOfRange.selector);
        console2.log("  supply 1, fdv 2^128       -> PriceOutOfRange");
        // one below the boundary : NOT refused by the ratio guard; it reaches
        // the range check, which is the report's claim about the guard changing
        // no launch outcome.
        (ok, r) = _try(portal, true, 1, (1 << 128) - 1);
        console2.log("  supply 1, fdv 2^128 - 1   -> ok:", ok);
        if (!ok) console2.log("    revert:", vm.toString(bytes4(r)));
        assertEq(bytes4(r), ArgusV4Portal.PriceOutOfRange.selector, "still refused, by the RANGE check");
    }

    /// @notice THE CLASS IS NOT CLOSED. `_fdvFromTick` - reached by the public
    ///        `launchFdv` - has an unguarded `Math.mulDiv` whose input is
    ///        `IERC20(token).totalSupply()`, a number `launch` never bounds.
    function test_C1_theOtherMulDivIsStillUnguarded() public {
        (bool ok,) = _try(mintablePortal, true, 1e6, 1e30);
        assertTrue(ok, "the launch this needs must succeed");
        address token = mintablePortal.allTokens(mintablePortal.tokenCount() - 1);
        console2.log("  launched supply 1e6 at fdv 1e30; launchFdv now:", mintablePortal.launchFdv(token));

        // Mint the total supply past the point where `supply * s / Q96` passes
        // 2**256. 1.161e65 is the computed threshold for this tick.
        vm.prank(creator);
        PostLaunchMintableToken(token).mint(creator, 2e65);
        console2.log("  totalSupply now:", IERC20(token).totalSupply());

        (bool ok2, bytes memory r) =
            address(mintablePortal).call(abi.encodeCall(ArgusV4Portal.launchFdv, (token)));
        console2.log("  launchFdv ok:", ok2, "returndata bytes:", r.length);
        assertFalse(ok2, "launchFdv must have panicked");
        assertEq(bytes4(r), bytes4(0x4e487b71), "Panic(uint256)");
        assertEq(abi.decode(_body(r), (uint256)), 0x11, "arithmetic overflow");
        console2.log("  -> Panic(0x11) from _fdvFromTick, on a live public view");
    }

    /*------------------------------------------------------------------
        C3 - THE FOUR LAYERS, REMOVED ONE AT A TIME
    ------------------------------------------------------------------*/

    /// @notice LAYER 3 IS NOT A PROPERTY THE PORTAL CONTROLS. "The Portal is not
    ///        payable and holds no quote at all" is presented as a layer of the
    ///        single-sidedness stack. Any stranger can falsify the second half.
    function test_C3_layerThreeIsPermissionlesslyFalsifiable() public {
        assertEq(IERC20(ArgusUnits.USDC).balanceOf(address(portal)), 0, "starts empty");

        // Arc's quote asset IS the native balance, so a credit needs no code on
        // the recipient - the Portal's missing `receive()` does not stop it.
        vm.deal(address(portal), 5_000e18);
        uint256 held = IERC20(ArgusUnits.USDC).balanceOf(address(portal));
        console2.log("  after a donation, the Portal holds (6dp):", held);
        assertGt(held, 0, "layer 3 falsified: the Portal holds quote");

        // AND THE LAUNCH IS UNHARMED - the delta receipt is a delta, so the
        // donation moves both readings equally. The report's claim, confirmed.
        (bool ok,) = _try(portal, true, 1e27, 2_500e6);
        assertTrue(ok, "a donation must not be able to brick the pad");
        assertEq(IERC20(ArgusUnits.USDC).balanceOf(address(portal)), held, "the quote is untouched and stuck");
        console2.log("  the launch still succeeds, and the donation is stranded forever");
    }

    /// @notice LAYER 2 IS THE ONE THAT BITES, AND IT BITES EVEN WHEN LAYER 3 IS
    ///        GONE. With the Portal funded, a mint that tried to pay a quote leg
    ///        would still die at Permit2, because the Portal never arms an
    ///        allowance there for the quote asset.
    function test_C3_permit2AllowanceOnTheQuoteAssetIsNeverArmed() public {
        (bool ok,) = _try(portal, true, 1e27, 2_500e6);
        assertTrue(ok);
        // The Portal's ERC-20 allowance to Permit2 on the QUOTE asset: never set.
        assertEq(
            IERC20(ArgusUnits.USDC).allowance(address(portal), ArgusV4Portal(portal).PERMIT2()),
            0,
            "the Portal never approves Permit2 on the quote asset"
        );
        console2.log("  ERC20 allowance(portal -> Permit2) on 0x3600: 0");
        console2.log("  so layer 2 holds even with the Portal funded (layer 3 gone)");
    }

    function _body(bytes memory r) internal pure returns (bytes memory b) {
        b = new bytes(r.length - 4);
        for (uint256 i = 4; i < r.length; ++i) {
            b[i - 4] = r[i];
        }
    }
}
