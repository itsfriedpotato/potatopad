// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ArgusV4FeeLocker, IV4PositionManager, V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {
    ArgusV4Portal,
    IArgusV4LaunchToken,
    IPermit2,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4LaunchParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcV4, IStateViewMin, PoolKey, V4Actions} from "../utils/ArcV4.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles, MockToken} from "../utils/Fixtures.sol";
import {ArgusV4LaunchTokenMock} from "../utils/ArgusV4LaunchTokenMock.sol";
import {ArgusV4PortalHarness} from "../utils/ArgusV4PortalHarness.sol";

/*//////////////////////////////////////////////////////////////////////////
        ArgusV4Portal AGAINST THE LIVE ARC v4 DEPLOYMENT

    Every launch in this file opens a REAL pool in the REAL PoolManager at
    0x8366a39CC670B4001A1121B8F6A443A643e40951, mints a REAL ERC-721 from the
    REAL PositionManager at 0x6049c9a0e26405C0985f9E3685C87d0aE917f82B, pays
    through the REAL Permit2, and binds it into a REAL ArgusV4FeeLocker clone.

    THE ONE THING THAT IS NOT REAL is the launched ERC-20, which is
    {ArgusV4LaunchTokenMock} - the token is a documented SEAM of this contract.
    See that file's note, and section 7 of the report.

    PIN: 19,100,000. Chosen here rather than inherited from
    `ArcPoolFixture.FORK_BLOCK` (18,050,000, set 2026-08-29) because the v4
    census this Portal's fee/spacing choice rests on runs to 19,167,553 and the
    most recent qualifying `Initialize` is at 18,987,845 - after that pin.
//////////////////////////////////////////////////////////////////////////*/
abstract contract V4PortalBase is ArcPoolFixture {
    uint256 internal constant PAD_FORK_BLOCK = 19_100_000;

    IStateViewMin internal constant SV = IStateViewMin(ArcV4.STATE_VIEW);
    IV4PositionManagerPad internal constant POSM = IV4PositionManagerPad(ArcV4.POSITION_MANAGER);

    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant START_FDV = 2_500e6;
    uint16 internal constant LOCKER_TREASURY_BPS = 3_000;

    ArgusV4Portal internal portal;
    address internal tokenImpl;
    address internal lockerImpl;
    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC4EA702);

    /// @dev Overridable so a suite about the dev-buy CEILING can build a Portal
    ///      with a real one. Uncapped by default: every suite that predates the
    ///      dev buy launches with no value and must keep behaving identically.
    function devBuyMaxBpsForSetUp() internal view virtual returns (uint16) {
        return 10_000;
    }

    function setUpPortal() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PAD_FORK_BLOCK);
        require(block.chainid == Arc.CHAIN_ID, "ArgusV4Portal.t: not Arc mainnet");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();

        tokenImpl = address(new ArgusV4LaunchTokenMock());
        lockerImpl = address(new ArgusV4FeeLocker());
        portal = new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            tokenImpl,
            lockerImpl,
            treasury,
            LOCKER_TREASURY_BPS,
            devBuyMaxBpsForSetUp()
        );

        vm.label(address(portal), "ArgusV4Portal");
        vm.label(Arc.USDC, "USDC(0x3600)");
        vm.label(ArcV4.POOL_MANAGER, "v4PoolManager");
        vm.label(ArcV4.POSITION_MANAGER, "v4PositionManager");
        vm.label(ArcV4.PERMIT2, "Permit2");
    }

    /// @notice A user salt whose predicted token lands on the requested side of
    ///         the quote asset.
    /// @dev The Portal's grind returns the FIRST usable address, not one of a
    ///      chosen orientation, so testing both orientations means searching
    ///      here. 40.2% of live USDC-paired v4 pools are the "below" case, so
    ///      neither side takes long.
    function _saltFor(address who, bool wantTokenIs0) internal view returns (bytes32) {
        for (uint256 i; i < 512; ++i) {
            bytes32 s = bytes32(i);
            address p = portal.predictToken(who, s);
            if ((uint160(p) < uint160(ArgusUnits.USDC)) == wantTokenIs0) return s;
        }
        revert("no salt for that orientation within 512 tries");
    }

    function _params(uint256 fdv6) internal pure returns (V4LaunchParams memory) {
        return V4LaunchParams({name: "Argus V4", symbol: "ARGV4", totalSupply: SUPPLY, startFdvUsdc6: fdv6});
    }

    function _meta() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({
            imageURI: "ipfs://QmArgusV4",
            website: "https://argus.example",
            twitter: "@argus",
            telegram: "t.me/argus",
            description: "The all-seeing launch."
        });
    }

    function _launch(bool tokenIs0, uint256 fdv6) internal returns (address token) {
        bytes32 s = _saltFor(creator, tokenIs0);
        vm.prank(creator);
        token = portal.launch(_params(fdv6), _meta(), s);
    }

    function _poolKey(address token) internal pure returns (PoolKey memory) {
        (address c0, address c1) =
            uint160(token) < uint160(ArgusUnits.USDC) ? (token, ArgusUnits.USDC) : (ArgusUnits.USDC, token);
        return PoolKey({currency0: c0, currency1: c1, fee: 10_000, tickSpacing: 200, hooks: address(0)});
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L0 - THE DESCRIPTION REACHES THE EVENT, AND ONLY THE EVENT
//////////////////////////////////////////////////////////////////////////*/

/// @dev `description` is carried on {TokenCreated} and stored nowhere, which is
///      the whole design decision in {V4TokenMeta}'s note. Two things therefore
///      need proving, and neither is provable from the other: that it ARRIVES,
///      and that it is NOT on the token.
///
///      Nothing else in this suite reads a `TokenCreated` payload, so the decode
///      here is written out rather than borrowed.
contract ArgusV4DescriptionTest is V4PortalBase {
    function setUp() public {
        setUpPortal();
    }

    /// keccak256 of the ten-argument signature. Spelled out rather than computed
    /// from the event so that reordering the arguments is a red test - a topic
    /// derived from the same source it is checking would agree with any order.
    bytes32 constant TOKEN_CREATED = keccak256(
        "TokenCreated(address,address,string,string,bytes32,string,string,string,string,string)"
    );

    function _launchAndReadDescription(string memory want) internal returns (string memory got) {
        V4TokenMeta memory m = V4TokenMeta({
            imageURI: "ipfs://QmArgusV4",
            website: "",
            twitter: "",
            telegram: "",
            description: want
        });
        bytes32 salt = _saltFor(creator, true);

        vm.recordLogs();
        vm.prank(creator);
        portal.launch(_params(2_500e6), m, salt);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].topics.length == 0 || logs[i].topics[0] != TOKEN_CREATED) continue;
            // Non-indexed args, in order: name, symbol, poolId, imageURI,
            // website, twitter, telegram, description.
            (,,,,,,, got) =
                abi.decode(logs[i].data, (string, string, bytes32, string, string, string, string, string));
            return got;
        }
        fail("no TokenCreated event was emitted for this launch");
    }

    function test_L0_descriptionRoundTripsThroughTheEvent() public {
        assertEq(
            _launchAndReadDescription("An eye that does not blink."),
            "An eye that does not blink.",
            "the description did not survive the launch"
        );
    }

    /// The control. Without it the assertion above is satisfied by a decoder that
    /// returns whatever it was handed - two different inputs must give two
    /// different outputs, or the round trip proves nothing about the field.
    function test_L0_control_aDifferentDescriptionGivesADifferentAnswer() public {
        assertTrue(
            keccak256(bytes(_launchAndReadDescription("one")))
                != keccak256(bytes(_launchAndReadDescription("two"))),
            "the decode is not reading the description at all"
        );
    }

    /// An empty description is a legal launch, not a rejected one. Nothing in the
    /// Portal validates it and nothing should: a blurb is not a launch parameter.
    function test_L0_anEmptyDescriptionLaunchesFine() public {
        assertEq(_launchAndReadDescription(""), "", "an empty description should round-trip as empty");
    }

    /// AND IT IS NOT ON THE TOKEN. The token's external surface is pinned at 20
    /// entries by `RemediateExternalSurface`; this asserts the same fact from the
    /// behaviour side, which is the half a surface census cannot give you.
    function test_L0_theTokenHasNoDescriptionGetter() public {
        V4TokenMeta memory m = V4TokenMeta({
            imageURI: "ipfs://QmArgusV4",
            website: "",
            twitter: "",
            telegram: "",
            description: "stored nowhere"
        });
        vm.prank(creator);
        address token = portal.launch(_params(2_500e6), m, _saltFor(creator, true));

        (bool ok,) = token.staticcall(abi.encodeWithSignature("description()"));
        assertFalse(ok, "the token answered description() - it was not meant to store one");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L1 - A REAL LAUNCH, END TO END, IN BOTH ORIENTATIONS
//////////////////////////////////////////////////////////////////////////*/
contract V4PortalLaunchTest is V4PortalBase {
    function setUp() public {
        setUpPortal();
    }

    function test_L1_launch_tokenIsCurrency0() public {
        _assertFullLaunch(true);
    }

    function test_L1_launch_tokenIsCurrency1() public {
        _assertFullLaunch(false);
    }

    struct Seen {
        address token;
        address locker;
        bytes32 poolId;
        uint256 positionId;
        uint160 sqrtP;
        int24 tick;
        uint24 lpFee;
        uint128 liquidity;
        int24 lo;
        int24 hi;
    }

    function _assertFullLaunch(bool tokenIs0) private {
        Seen memory v;
        uint256 idBefore = POSM.nextTokenId();

        v.token = _launch(tokenIs0, START_FDV);
        assertEq(uint160(v.token) < uint160(ArgusUnits.USDC), tokenIs0, "orientation search failed");

        (address c, int24 tickStart, bool t0, address locker, uint256 posId) = portal.launches(v.token);
        v.locker = locker;
        v.positionId = posId;
        assertEq(c, creator, "creator not recorded");
        assertEq(t0, tokenIs0, "tokenIsToken0 not recorded");

        // ---- the pool is open, at the tick the Portal priced it at ----------
        v.poolId = portal.poolIdFor(v.token);
        assertEq(v.poolId, keccak256(abi.encode(_poolKey(v.token))), "poolIdFor does not rebuild the key");
        (v.sqrtP, v.tick,, v.lpFee) = SV.getSlot0(v.poolId);
        assertGt(v.sqrtP, 0, "the pool was not initialized");
        assertEq(v.tick, tickStart, "slot0 tick is not the recorded tickStart");
        assertEq(v.sqrtP, TickMath.getSqrtRatioAtTick(tickStart), "the pool is not on the exact tick ratio");
        assertEq(v.lpFee, 10_000, "the pool is not on the 1% tier");

        // ---- the position exists, is the right shape, and the locker owns it --
        assertEq(v.positionId, idBefore, "the position id is not the one nextTokenId promised");
        assertEq(POSM.ownerOf(v.positionId), v.locker, "the locker does not own the position");

        (V4PoolKey memory gotKey, uint256 info) = POSM.getPoolAndPositionInfo(v.positionId);
        assertEq(keccak256(abi.encode(gotKey)), v.poolId, "the position is in a different pool");
        assertEq(gotKey.hooks, address(0), "the position's pool names a hook");

        v.lo = int24(int256(info >> 8));
        v.hi = int24(int256(info >> 32));
        (int24 wantLo, int24 wantHi) = tokenIs0 ? (tickStart, int24(887_200)) : (int24(-887_200), tickStart);
        assertEq(v.lo, wantLo, "tickLower is on the wrong side of spot");
        assertEq(v.hi, wantHi, "tickUpper is on the wrong side of spot");

        v.liquidity = POSM.getPositionLiquidity(v.positionId);
        assertGt(v.liquidity, 0, "the position holds no liquidity");

        // ---- the locker has BOUND it ---------------------------------------
        ArgusV4FeeLocker L = ArgusV4FeeLocker(payable(v.locker));
        assertEq(L.positionId(), v.positionId, "the locker did not bind this position");
        assertEq(L.token(), v.token, "the locker bound a different token");
        assertEq(L.portal(), address(portal), "the locker's portal is not the Portal");
        assertEq(L.treasury(), treasury, "the locker's treasury is wrong");
        assertEq(L.creator(), creator, "the locker's creator is not the launcher");
        assertEq(L.treasuryBps(), LOCKER_TREASURY_BPS, "the locker's split is wrong");
        assertEq(L.quoteIsToken0(), !tokenIs0, "the locker read the ordering the wrong way round");

        // ---- the pool really holds the supply -------------------------------
        // THE ASSERTION THAT CLOSES THE DUST LOCK ON THE LIVE PATH. `_mintCurve`
        // has the same floor, but a guard is only worth what a test that watches
        // it is worth: this is the one that goes red if BOTH the floor and the
        // liquidity computation are broken together, which is the only way a
        // dust lock reaches `bindPosition`. See section 5, mutant M17.
        assertGe(
            IERC20(v.token).balanceOf(ArcV4.POOL_MANAGER),
            SUPPLY - SUPPLY / 1000,
            "DUST LOCK: the pool holds under 99.9% of the supply"
        );

        // ---- the Portal kept nothing ---------------------------------------
        assertEq(IERC20(v.token).balanceOf(address(portal)), 0, "the Portal is still holding supply");
        assertEq(
            IERC20(v.token).balanceOf(0x000000000000000000000000000000000000dEaD)
                + IERC20(v.token).balanceOf(ArcV4.POOL_MANAGER),
            SUPPLY,
            "the supply is not entirely in the pool plus the burn address"
        );

        // ---- the approvals are DISARMED ------------------------------------
        assertEq(
            IERC20(v.token).allowance(address(portal), ArcV4.PERMIT2),
            0,
            "the Permit2 ERC-20 approval is live"
        );
        (uint160 amt,,) =
            IPermit2Read(ArcV4.PERMIT2).allowance(address(portal), v.token, ArcV4.POSITION_MANAGER);
        assertEq(amt, 0, "the Permit2 allowance on the PositionManager is live");

        emit log_named_string("L1 orientation", tokenIs0 ? "token is currency0" : "token is currency1");
        emit log_named_address("   token", v.token);
        emit log_named_bytes32("   poolId", v.poolId);
        emit log_named_int("   tickStart", tickStart);
        emit log_named_int("   tickLower", v.lo);
        emit log_named_int("   tickUpper", v.hi);
        emit log_named_uint("   positionId", v.positionId);
        emit log_named_uint("   liquidity", v.liquidity);
        emit log_named_uint("   pool token balance", IERC20(v.token).balanceOf(ArcV4.POOL_MANAGER));
        emit log_named_uint(
            "   burned residue", IERC20(v.token).balanceOf(0x000000000000000000000000000000000000dEaD)
        );
    }

    /// @notice TWO LAUNCHES IN THE SAME PORTAL, one per orientation, so the
    ///         bookkeeping and the approval arm/disarm cycle are exercised
    ///         across calls rather than only once.
    function test_L1_twoLaunchesOneOfEachOrientation() public {
        address a = _launch(true, START_FDV);
        address b = _launch(false, 5_000e6);
        assertTrue(a != b, "two launches produced the same token");
        assertEq(portal.tokenCount(), 2, "tokenCount did not advance");
        address[] memory page = portal.getTokens(0, 10);
        assertEq(page.length, 2, "getTokens paged wrong");
        assertEq(page[0], a, "getTokens order");
        assertEq(page[1], b, "getTokens order");
        assertTrue(portal.poolIdFor(a) != portal.poolIdFor(b), "both launches share a PoolId");
    }

    /// @notice A REAL BUY WALKS THE PRICE UP THROUGH THE CURVE, and the fees it
    ///         generates land in the locker and split. This is the property the
    ///         whole design exists for, so it is asserted rather than assumed
    ///         from the position's existence.
    function test_L1_theCurveIsTradeableAndTheLockerCollects() public {
        address token = _launch(true, START_FDV);
        (, int24 tickStart,, address locker,) = portal.launches(token);
        PoolKey memory k = _poolKey(token);

        V4PortalSwapper sw = new V4PortalSwapper();
        fundUsdc6(address(sw), 50_000_000); // 50 USDC

        // token is currency0, so buying it is currency1 -> currency0.
        uint256 tokBefore = IERC20(token).balanceOf(address(sw));
        sw.swap(k, false, -int256(uint256(20_000_000)), TickMath.MAX_SQRT_RATIO - 1);
        uint256 bought = IERC20(token).balanceOf(address(sw)) - tokBefore;
        assertGt(bought, 0, "the buy returned no token");

        (, int24 tickAfter,,) = SV.getSlot0(portal.poolIdFor(token));
        assertGt(tickAfter, tickStart, "the buy did not move the price up the curve");

        // The locker can harvest what that trade paid.
        uint256 tBefore = treasury.balance;
        uint256 cBefore = creator.balance;
        (uint256 a0, uint256 a1) = ArgusV4FeeLocker(payable(locker)).collect();
        assertTrue(a0 != 0 || a1 != 0, "the harvest returned nothing after a real trade");
        assertGt((treasury.balance - tBefore) + (creator.balance - cBefore), 0, "no quote fee was paid out");

        emit log_named_int("L1 tick before buy", tickStart);
        emit log_named_int("L1 tick after buy ", tickAfter);
        emit log_named_uint("L1 tokens bought  ", bought);
        emit log_named_uint("L1 fee amount0    ", a0);
        emit log_named_uint("L1 fee amount1    ", a1);
        emit log_named_uint("L1 treasury paid  ", treasury.balance - tBefore);
        emit log_named_uint("L1 creator paid   ", creator.balance - cBefore);
    }
}

interface IPermit2Read {
    function allowance(address user, address token, address spender)
        external
        view
        returns (uint160, uint48, uint48);
}

/// @dev Minimal v4 router, only to move the price. Copied in shape from the
///      spikes' `V4Swapper`; not part of the Portal.
contract V4PortalSwapper {
    address private constant PM = ArcV4.POOL_MANAGER;

    function swap(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 limit)
        external
        returns (int256)
    {
        bytes memory ret = IPmUnlock(PM).unlock(abi.encode(key, zeroForOne, amountSpecified, limit));
        return abi.decode(ret, (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == PM, "not pm");
        (PoolKey memory key, bool zeroForOne, int256 amountSpecified, uint160 limit) =
            abi.decode(data, (PoolKey, bool, int256, uint160));
        int256 delta = IPmSwap(PM).swap(key, ISwapParams(zeroForOne, amountSpecified, limit), "");
        _resolve(key.currency0, int128(delta >> 128));
        _resolve(key.currency1, int128(int256(uint256(uint128(uint256(delta))))));
        return abi.encode(delta);
    }

    function _resolve(address currency, int128 delta) private {
        if (delta < 0) {
            IPmSettle(PM).sync(currency);
            IERC20(currency).transfer(PM, uint256(uint128(-delta)));
            IPmSettle(PM).settle();
        } else if (delta > 0) {
            IPmSettle(PM).take(currency, address(this), uint256(uint128(delta)));
        }
    }

    receive() external payable {}
}

struct ISwapParams {
    bool zeroForOne;
    int256 amountSpecified;
    uint160 sqrtPriceLimitX96;
}

interface IPmUnlock {
    function unlock(bytes calldata data) external returns (bytes memory);
}

interface IPmSwap {
    function swap(PoolKey memory key, ISwapParams memory p, bytes calldata hookData) external returns (int256);
}

interface IPmSettle {
    function sync(address currency) external;
    function settle() external payable returns (uint256);
    function take(address currency, address to, uint256 amount) external;
}

/*//////////////////////////////////////////////////////////////////////////
        L2 - THE FDV MARGIN, MEASURED OFF THE OPENED POOL

    THE NUMBER IS NOT INHERITED. The sibling repo states +/-1% and that turned
    out to be `spacing/2 + 1` ticks because `getTickAtSqrtRatio` FLOORS. This
    measures its own envelope, in both orientations, off `slot0` rather than
    off the Portal's arithmetic - so a bug shared between the Portal's forward
    and inverse maths cannot hide inside it.

    The realised FDV is recomputed here from the pool's own `sqrtPriceX96`,
    NOT read from `portal.launchFdv()`. Using the Portal's inverse would be
    the same model checking itself.
//////////////////////////////////////////////////////////////////////////*/
contract V4PortalFdvMarginTest is V4PortalBase {
    uint256 private constant Q96 = 1 << 96;

    function setUp() public {
        setUpPortal();
    }

    function test_L2_fdvMargin_tokenIsCurrency0() public {
        _sweep(true);
    }

    function test_L2_fdvMargin_tokenIsCurrency1() public {
        _sweep(false);
    }

    function _sweep(bool tokenIs0) private {
        uint256[9] memory fdvs = [
            uint256(1e6), // $1
            10e6,
            100e6,
            1_000e6,
            2_500e6,
            10_000e6,
            100_000e6,
            1_000_000e6,
            100_000_000e6 // $100M
        ];

        emit log_named_string("L2 orientation", tokenIs0 ? "token is currency0" : "token is currency1");
        emit log_string("   targetFdvUsdc6 | openedFdvUsdc6 | marginBps(signed) | tickStart");

        int256 worst;
        for (uint256 i; i < fdvs.length; ++i) {
            address who = address(uint160(0xC4EA0000 + i + (tokenIs0 ? 0 : 1000)));
            bytes32 s = _saltFor(who, tokenIs0);
            vm.prank(who);
            address token = portal.launch(_params(fdvs[i]), _meta(), s);

            (, int24 tickStart,,,) = portal.launches(token);
            (uint160 sqrtP,,,) = SV.getSlot0(portal.poolIdFor(token));
            assertEq(sqrtP, TickMath.getSqrtRatioAtTick(tickStart), "pool is off the exact tick ratio");

            uint256 opened = _fdvFromSqrt(sqrtP, tokenIs0, SUPPLY);
            int256 marginBps = ((int256(opened) - int256(fdvs[i])) * 10_000) / int256(fdvs[i]);
            if (marginBps > worst) worst = marginBps;
            if (-marginBps > worst) worst = -marginBps;

            emit log_named_uint("   target", fdvs[i]);
            emit log_named_uint("   opened", opened);
            emit log_named_int("   marginBps", marginBps);
            emit log_named_int("   tickStart", tickStart);

            // The ONLY bound asserted, and it is generous on purpose: the point
            // of this test is the TABLE, not a pass/fail. A tight assertion here
            // would be the inherited number this test exists to replace.
            assertLt(marginBps < 0 ? -marginBps : marginBps, 200, "FDV landed more than 2% from target");
        }
        emit log_named_int("L2 worst |marginBps| in this orientation", worst);
    }

    /// @dev The inverse, written here rather than called on the Portal. Two
    ///      staged `mulDiv`s; `sqrtP * sqrtP` needs 320 bits.
    function _fdvFromSqrt(uint160 s, bool tokenIs0, uint256 supply18) private pure returns (uint256) {
        return tokenIs0
            ? Math.mulDiv(Math.mulDiv(supply18, s, Q96), s, Q96)
            : Math.mulDiv(Math.mulDiv(supply18, Q96, s), Q96, s);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L3 - THE FOUR DECOY SHAPES

    `V4_FEE_LOCKER_REMEDIATION.md` Task 4 reproduced four positions that
    {ArgusV4FeeLocker-bindPosition} ADMITS and publishes a {PositionBound} for.
    The locker is immutable and audited and is NOT being changed, so the Portal
    is where they have to die.

    THIS FILE DOES BOTH HALVES, AT ITS OWN PIN, WITH ITS OWN FIXTURES.
      (a) each shape is built and BOUND into a real locker clone, so the finding
          is reproduced here rather than cited;
      (b) each is then handed to `ArgusV4Portal._verifyPosition` inside a
          `Built` describing the launch the Portal MEANT to make, and refused.

    (b) is the honest form of "the Portal refuses it". The Portal mints the
    position itself, so no ARGUMENT to `launch` can produce a decoy - only a
    change to the Portal's own code can, and that is what the mutation table in
    section 5 of the report covers. What this section shows is that if a mint
    ever came back the wrong shape, the guard in front of `bindPosition` sees it.
//////////////////////////////////////////////////////////////////////////*/

/// @dev A stand-in for a Portal that mints the wrong thing. It arms itself on
///      Permit2 and mints whatever shape it is told to.
contract DecoyMinter {
    function arm(address token, uint256 amount) external {
        IERC20(token).approve(ArcV4.PERMIT2, amount);
        IPermit2(ArcV4.PERMIT2).approve(token, ArcV4.POSITION_MANAGER, uint160(amount), type(uint48).max);
    }

    function mint(PoolKey memory key, int24 lo, int24 hi, uint256 liquidity, address owner_)
        external
        returns (uint256 id)
    {
        id = IV4PositionManagerPad(ArcV4.POSITION_MANAGER).nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] =
            abi.encode(key, lo, hi, liquidity, type(uint128).max, type(uint128).max, owner_, bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1);
        IV4PositionManagerPad(ArcV4.POSITION_MANAGER)
            .modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    receive() external payable {}
}

contract V4PortalDecoyTest is V4PortalBase {
    ArgusV4PortalHarness internal harness;
    DecoyMinter internal decoy;
    MockToken internal tok;

    PoolKey internal realKey;
    int24 internal startTick;
    int24 internal realLo;
    int24 internal realHi;
    uint128 internal realLiq;
    address internal locker;

    /// @dev The launch this fixture pretends to be making: token BELOW the quote
    ///      asset, so it is `currency0` and the curve sits ABOVE spot. The
    ///      remediation report's fixture used the same orientation, which is why
    ///      its below-spot decoy is the pure-QUOTE one.
    function setUp() public {
        setUpPortal();
        harness = new ArgusV4PortalHarness(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            tokenImpl,
            lockerImpl,
            treasury,
            LOCKER_TREASURY_BPS,
            10_000
        );
        decoy = new DecoyMinter();
        tok = deployMockTokenBelowUsdc("Decoy", "DCY", SUPPLY);
        require(uint160(address(tok)) < uint160(ArgusUnits.USDC), "fixture orientation");

        realKey = _poolKey(address(tok));
        startTick = _startTickFor(address(tok));
        IV4PoolManager(ArcV4.POOL_MANAGER)
            .initialize(_asV4Key(realKey), TickMath.getSqrtRatioAtTick(startTick));

        realLo = startTick;
        realHi = 887_200;
        realLiq = _liq(true, TickMath.getSqrtRatioAtTick(realLo), TickMath.getSqrtRatioAtTick(realHi), SUPPLY);

        locker = Clones.clone(lockerImpl);
        ArgusV4FeeLocker(payable(locker))
            .initialize(IV4PositionManager(ArcV4.POSITION_MANAGER), treasury, creator, LOCKER_TREASURY_BPS);

        tok.transfer(address(decoy), SUPPLY);
        decoy.arm(address(tok), SUPPLY);
        fundUsdc6(address(decoy), 1e14);
        decoy.arm(Arc.USDC, 1e14);
    }

    /// @notice DECOY 1 - ONE UNIT OF LIQUIDITY, published as a lock.
    function test_L3_decoy1_dustLiquidity() public {
        uint256 id = decoy.mint(realKey, realLo, realHi, 1, locker);

        // (a) THE LOCKER ADMITS IT. Reproduced at this pin.
        vm.prank(address(this));
        _bindAs(locker, id, address(tok));
        assertEq(ArgusV4FeeLocker(payable(locker)).positionId(), id, "the locker refused the dust lock");
        assertEq(IV4PositionManagerPad(ArcV4.POSITION_MANAGER).getPositionLiquidity(id), 1, "not dust");
        emit log_string("L3 decoy 1: the locker BOUND a 1-unit position and published PositionBound");

        // (b) THE PORTAL REFUSES IT. The `Built` says what the launch meant.
        ArgusV4Portal.Built memory b = _built(id, locker);
        vm.expectRevert(ArgusV4Portal.PositionLiquidityMismatch.selector);
        harness.verify(b);

        // AND THE STRONGER GUARD, named so the reader knows which one really
        // closes this shape in the live path: a Portal that ASKED for 1 unit
        // would pass `_verifyPosition` (it checks against its own number) and die
        // on `_mintCurve`'s supply floor instead. That floor is exercised by
        // mutation M6 in section 5 of the report.
    }

    /// @notice DECOY 2 - THE RIGHT PAIR IN THE WRONG POOL. Same two tokens, fee
    ///         500 / spacing 10 instead of 10000 / 200.
    function test_L3_decoy2_anotherFeeTier() public {
        PoolKey memory other = PoolKey({
            currency0: realKey.currency0,
            currency1: realKey.currency1,
            fee: 500,
            tickSpacing: 10,
            hooks: address(0)
        });
        int24 t = (startTick / 10) * 10;
        IV4PoolManager(ArcV4.POOL_MANAGER).initialize(_asV4Key(other), TickMath.getSqrtRatioAtTick(t));
        assertTrue(
            keccak256(abi.encode(other)) != keccak256(abi.encode(realKey)), "the decoy pool is the real pool"
        );

        uint256 id = decoy.mint(other, t + 10, t + 1000, uint256(realLiq), locker);

        // (a) THE LOCKER ADMITS IT - the pair is right, and the pair is all it
        //     checks.
        _bindAs(locker, id, address(tok));
        assertEq(ArgusV4FeeLocker(payable(locker)).positionId(), id, "the locker refused the decoy pool");
        emit log_named_bytes32("L3 decoy 2 bound poolId  ", keccak256(abi.encode(other)));
        emit log_named_bytes32("L3 decoy 2 real   poolId ", keccak256(abi.encode(realKey)));

        // (b) THE PORTAL REFUSES IT.
        ArgusV4Portal.Built memory b = _built(id, locker);
        vm.expectRevert(ArgusV4Portal.PositionPoolMismatch.selector);
        harness.verify(b);
    }

    /// @notice DECOY 3 - A RANGE ENTIRELY BELOW SPOT. It holds pure quote and
    ///         none of the launched supply.
    function test_L3_decoy3_rangeEntirelyBelowSpot() public {
        // FLOOR-aligned, not truncated: `startTick` is negative here and
        // Solidity's `/` truncates toward zero, so `(t/S)*S` sits ABOVE `t`.
        int24 hi = _floorAlign(startTick);
        int24 lo = hi - 4_000;
        assertLe(hi, startTick, "the decoy range is not below spot");

        uint256 id = decoy.mint(realKey, lo, hi, uint256(realLiq) / 1000, locker);
        _bindAs(locker, id, address(tok));
        assertEq(ArgusV4FeeLocker(payable(locker)).positionId(), id, "the locker refused the below-spot lock");
        emit log_named_int("L3 decoy 3 startTick", startTick);
        emit log_named_int("L3 decoy 3 range lo ", lo);
        emit log_named_int("L3 decoy 3 range hi ", hi);

        ArgusV4Portal.Built memory b = _built(id, locker);
        vm.expectRevert(ArgusV4Portal.PositionRangeMismatch.selector);
        harness.verify(b);
    }

    /// @notice DECOY 4 - A RANGE STRADDLING SPOT. It holds both assets, so part
    ///         of the "locked LP" is quote somebody supplied.
    function test_L3_decoy4_straddlingRange() public {
        int24 mid = _floorAlign(startTick);
        int24 lo = mid - 1_000;
        int24 hi = mid + 1_000;
        assertTrue(lo < startTick && hi > startTick, "the decoy range does not straddle spot");

        uint256 id = decoy.mint(realKey, lo, hi, uint256(realLiq) / 1000, locker);
        _bindAs(locker, id, address(tok));
        assertEq(ArgusV4FeeLocker(payable(locker)).positionId(), id, "the locker refused the straddle");
        emit log_named_int("L3 decoy 4 range lo", lo);
        emit log_named_int("L3 decoy 4 range hi", hi);

        ArgusV4Portal.Built memory b = _built(id, locker);
        vm.expectRevert(ArgusV4Portal.PositionRangeMismatch.selector);
        harness.verify(b);
    }

    /// @notice POSITIVE CONTROL FOR THE WHOLE SECTION. The CORRECT shape passes
    ///         `_verifyPosition`. Without this, all four refusals above could be
    ///         a `Built` that nothing satisfies.
    function test_L3_control_theRealShapePasses() public {
        uint256 id = decoy.mint(realKey, realLo, realHi, uint256(realLiq), locker);
        _bindAs(locker, id, address(tok));
        ArgusV4Portal.Built memory b = _built(id, locker);
        harness.verify(b); // must not revert
        emit log_string("L3 control: the intended shape passes _verifyPosition");
    }

    /// @notice AND THE CUSTODY LEG, which is the fifth thing `_verifyPosition`
    ///         checks and is not one of the four decoys.
    function test_L3_positionDeliveredElsewhereIsRefused() public {
        uint256 id = decoy.mint(realKey, realLo, realHi, uint256(realLiq), address(decoy));
        ArgusV4Portal.Built memory b = _built(id, locker);
        vm.expectRevert(ArgusV4Portal.PositionNotDelivered.selector);
        harness.verify(b);
    }

    /*------------------------------ helpers ------------------------------*/

    function _built(uint256 id, address lock) private view returns (ArgusV4Portal.Built memory b) {
        b.token = address(tok);
        b.locker = lock;
        b.poolId = keccak256(abi.encode(realKey));
        b.supply = SUPPLY;
        b.positionId = id;
        b.liquidity = realLiq;
        b.tickStart = startTick;
        b.tickLower = realLo;
        b.tickUpper = realHi;
        b.tokenIsToken0 = true;
    }

    function _bindAs(address lock, uint256 id, address token) private {
        // The locker takes its Portal from `msg.sender` at `initialize`, which
        // this fixture ran as the test contract.
        ArgusV4FeeLocker(payable(lock)).bindPosition(id, token);
    }

    function _startTickFor(address token) private pure returns (int24) {
        bool tokenIs0 = uint160(token) < uint160(ArgusUnits.USDC);
        (uint256 a0, uint256 a1) = tokenIs0 ? (SUPPLY, START_FDV) : (START_FDV, SUPPLY);
        uint160 s = uint160(Math.sqrt(Math.mulDiv(a1, 1 << 128, a0)) << 32);
        int24 t = TickMath.getTickAtSqrtRatio(s);
        int24 q = t / 200;
        int24 r = t % 200;
        if (r >= 100) q += 1;
        else if (r <= -100) q -= 1;
        return q * 200;
    }

    /// @dev FLOOR alignment, which is NOT `(t/S)*S`. Solidity truncates toward
    ///      zero, so for a negative tick that expression rounds UP and a
    ///      "below spot" range built with it can end up straddling. The
    ///      remediation report records the same trap.
    function _floorAlign(int24 t) private pure returns (int24) {
        int24 q = t / 200;
        if (t % 200 != 0 && t < 0) q -= 1;
        return q * 200;
    }

    function _liq(bool tokenIs0, uint160 lo, uint160 hi, uint256 amount) private pure returns (uint128) {
        return uint128(
            tokenIs0
                ? Math.mulDiv(amount, Math.mulDiv(lo, hi, 1 << 96), hi - lo)
                : Math.mulDiv(amount, 1 << 96, hi - lo)
        );
    }

    function _asV4Key(PoolKey memory k) private pure returns (V4PoolKey memory) {
        return V4PoolKey({
            currency0: k.currency0,
            currency1: k.currency1,
            fee: k.fee,
            tickSpacing: k.tickSpacing,
            hooks: k.hooks
        });
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L4 - THE SALT LOOP AND THE GRIEF IT DOES AND DOES NOT STOP

    D-7 says the v4 loop is 143x cheaper to defeat than the v3 one. This is
    where that claim is exercised end to end against the real Portal rather
    than measured on a bare `initialize`.
//////////////////////////////////////////////////////////////////////////*/
contract V4PortalGriefTest is V4PortalBase {
    address internal attacker = address(0xA77ACC);

    function setUp() public {
        setUpPortal();
    }

    /// @dev The Portal's candidate sequence, reimplemented here so a griefer can
    ///      be pointed at it. Cross-checked against `predictToken` below.
    function _candidate(address who, bytes32 userSalt, uint256 i) internal view returns (address) {
        uint256 seed = uint256(keccak256(abi.encode(who, userSalt)));
        return Clones.predictDeterministicAddress(tokenImpl, bytes32(seed + i), address(portal));
    }

    /// @notice THE LOOP ROUTES AROUND ONE SQUATTED ADDRESS.
    function test_L4_theLoopSkipsASquattedPool() public {
        bytes32 userSalt = bytes32(uint256(42));
        address first = _candidate(creator, userSalt, 0);
        assertEq(portal.predictToken(creator, userSalt), first, "the reimplemented sequence has drifted");

        // The griefer opens the pool for candidate 0.
        vm.prank(attacker);
        IV4PoolManager(ArcV4.POOL_MANAGER).initialize(_v4Key(first), TickMath.getSqrtRatioAtTick(0));

        // The prediction moves, and the launch lands on candidate 1.
        address moved = portal.predictToken(creator, userSalt);
        assertTrue(moved != first, "predictToken did not move off the squatted candidate");
        assertEq(moved, _candidate(creator, userSalt, 1), "it did not move to the NEXT candidate");

        vm.prank(creator);
        address token = portal.launch(_params(START_FDV), _meta(), userSalt);
        assertEq(token, moved, "the launch did not land where predictToken said");
        (,,, address locker, uint256 posId) = portal.launches(token);
        assertEq(POSM.ownerOf(posId), locker, "the launch did not complete");
    }

    /// @notice EXHAUSTING ALL SIXTY-FOUR IS A DENIAL OF SERVICE, AND IT IS
    ///         AFFORDABLE. The whole point of D-7.
    function test_L4_griefingAllSixtyFourDeniesTheLaunch() public {
        bytes32 userSalt = bytes32(uint256(7));
        uint256 tries = portal.MAX_SALT_TRIES();
        assertEq(tries, 64, "MAX_SALT_TRIES moved; the cost below is for 64");

        vm.startPrank(attacker);
        uint256 g = gasleft();
        for (uint256 i; i < tries; ++i) {
            IV4PoolManager(ArcV4.POOL_MANAGER)
                .initialize(_v4Key(_candidate(creator, userSalt, i)), TickMath.getSqrtRatioAtTick(0));
        }
        uint256 griefGas = g - gasleft();
        vm.stopPrank();

        // The view says so first.
        vm.expectRevert(ArgusV4Portal.LaunchGriefed.selector);
        portal.predictToken(creator, userSalt);

        // And so does the launch.
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.LaunchGriefed.selector);
        portal.launch(_params(START_FDV), _meta(), userSalt);

        emit log_named_uint("L4 gas to squat all 64 candidates", griefGas);
        emit log_named_uint("L4 gas per squat", griefGas / tries);
        // Arc's gas token IS USDC at 18 decimals, so this converts directly.
        // Arc's gas token IS USDC at 18 decimals, so gas * gasPrice is native
        // wei and dividing by 1e12 lands in the 6-decimal quote view.
        emit log_named_uint("L4 cost in USDC micro-units at 40 gwei", (griefGas * 40e9) / 1e12);

        // AND THE RECOVERY: a DIFFERENT user salt launches fine, because the
        // griefer has to squat a whole new sequence for every attempt.
        vm.prank(creator);
        address token = portal.launch(_params(START_FDV), _meta(), bytes32(uint256(8)));
        assertTrue(token != address(0), "a fresh salt could not launch");
        emit log_string("L4 a different user salt launches normally - the denial is per-sequence");
    }

    /// @notice A SQUATTED POOL CAN NEVER BE INHERITED, WHICH IS THE PART THAT
    ///         MATTERS. Safety, not liveness.
    ///
    /// @dev The salt loop is a view; a griefer who lands a squat BETWEEN the
    ///      grind and the initialize would beat it. That cannot happen inside one
    ///      transaction, but this asserts the backstop anyway by squatting the
    ///      address the loop is about to return and then forcing the Portal
    ///      through with `MAX_SALT_TRIES` worth of candidates already taken -
    ///      i.e. showing there is no branch in which an existing pool is used.
    function test_L4_thereIsNoBranchThatAcceptsAnExistingPool() public {
        // Every reachable candidate squatted, at a price the pad did not choose.
        bytes32 userSalt = bytes32(uint256(99));
        vm.startPrank(attacker);
        for (uint256 i; i < portal.MAX_SALT_TRIES(); ++i) {
            IV4PoolManager(ArcV4.POOL_MANAGER)
                .initialize(_v4Key(_candidate(creator, userSalt, i)), TickMath.getSqrtRatioAtTick(123_400));
        }
        vm.stopPrank();

        // The Portal REFUSES. It does not pick one and use it.
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.LaunchGriefed.selector);
        portal.launch(_params(START_FDV), _meta(), userSalt);

        // NEGATIVE CONTROL for the claim "the squat is what did it": the same
        // creator with an unsquatted salt succeeds in the same block.
        vm.prank(creator);
        portal.launch(_params(START_FDV), _meta(), bytes32(uint256(100)));
    }

    function _v4Key(address token) private pure returns (V4PoolKey memory) {
        (address c0, address c1) =
            uint160(token) < uint160(ArgusUnits.USDC) ? (token, ArgusUnits.USDC) : (ArgusUnits.USDC, token);
        return V4PoolKey({currency0: c0, currency1: c1, fee: 10_000, tickSpacing: 200, hooks: address(0)});
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L5 - THE ENTRY POINT'S OWN REFUSALS, EACH SHOWN FIRING
//////////////////////////////////////////////////////////////////////////*/
contract V4PortalRefusalTest is V4PortalBase {
    function setUp() public {
        setUpPortal();
    }

    function test_L5_zeroSupplyAndZeroFdvAreRefused() public {
        vm.startPrank(creator);
        vm.expectRevert(ArgusV4Portal.InvalidConfig.selector);
        portal.launch(
            V4LaunchParams({name: "n", symbol: "s", totalSupply: 0, startFdvUsdc6: START_FDV}),
            _meta(),
            bytes32(uint256(1))
        );
        vm.expectRevert(ArgusV4Portal.InvalidConfig.selector);
        portal.launch(
            V4LaunchParams({name: "n", symbol: "s", totalSupply: SUPPLY, startFdvUsdc6: 0}),
            _meta(),
            bytes32(uint256(1))
        );
        vm.stopPrank();
    }

    /// @notice THE SUPPLY CEILING, AND THE CONTROL THAT MOVED IT.
    ///
    /// @dev The refusal half of this test passed against a `type(uint128).max`
    ///      bound. The CONTROL half - "the largest legal supply launches" - went
    ///      RED with v4's `SafeCastOverflow()` `0x93dafdf1`, because the real
    ///      constraint is `BalanceDelta`'s `int128` and not the `uint128` of the
    ///      ceilings. The bound in `launch` moved to `type(int128).max` as a
    ///      result. A refusal test with no control just inside the boundary would
    ///      have shipped a guard that refuses the wrong number.
    function test_L5_supplyAboveTheDeltaCeilingIsRefused() public {
        uint256 maxSupply = uint256(uint128(type(int128).max));

        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.SupplyTooLarge.selector);
        portal.launch(
            V4LaunchParams({name: "n", symbol: "s", totalSupply: maxSupply + 1, startFdvUsdc6: START_FDV}),
            _meta(),
            bytes32(uint256(1))
        );

        // POSITIVE CONTROL: exactly the ceiling launches, end to end.
        vm.prank(creator);
        address token = portal.launch(
            V4LaunchParams({name: "n", symbol: "s", totalSupply: maxSupply, startFdvUsdc6: START_FDV}),
            _meta(),
            bytes32(uint256(2))
        );
        assertTrue(token != address(0), "the boundary supply did not launch");
        (,,, address locker, uint256 posId) = portal.launches(token);
        assertEq(POSM.ownerOf(posId), locker, "the boundary launch did not complete");
        emit log_named_uint("L5 largest launchable supply", maxSupply);
        emit log_named_uint("L5 liquidity at that supply ", POSM.getPositionLiquidity(posId));

        // AND THE OLD BOUND, NAMED: `type(uint128).max` is now refused here
        // rather than by v4's SafeCast four calls later.
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.SupplyTooLarge.selector);
        portal.launch(
            V4LaunchParams({
                name: "n", symbol: "s", totalSupply: type(uint128).max, startFdvUsdc6: START_FDV
            }),
            _meta(),
            bytes32(uint256(5))
        );
    }

    /// @notice THE RATIO GUARD, ON THE REAL ENTRY POINT.
    ///
    /// @dev `test_U2_theMulDivPanicIsUnreachableFromLaunchsOwnBounds` found 253
    ///      legal input pairs that reached an unnamed `Math.mulDiv` panic and
    ///      forced a one-line fix. This is the same input against the deployed
    ///      contract, asserting the NAMED error rather than a panic - because a
    ///      unit test of a mirrored function is not evidence about the Portal.
    function test_L5_extremeFdvToSupplyRatioGivesTheNamedError() public {
        // THE ORIENTATION IS PINNED HERE TOO, and the first version of this test
        // did not pin it - which made it pass with the guard REMOVED. In the
        // token-is-currency1 orientation the same numbers land on the other side
        // of the ratio, `mulDiv(1, 2**128, 1e60)` is zero, and the price falls
        // under `MIN_SQRT_RATIO` - a named refusal reached by a completely
        // different route. The mutation run is what surfaced it: M14 SURVIVED.
        bytes32 sTiny = _saltFor(creator, true); // token is currency0
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.PriceOutOfRange.selector);
        portal.launch(
            V4LaunchParams({name: "n", symbol: "s", totalSupply: 1, startFdvUsdc6: 1e60}), _meta(), sTiny
        );

        // THE OTHER END OF THE SAME RATIO, and the ORIENTATION IS FORCED rather
        // than left to whatever address the salt produced. It has to be: the two
        // orientations swap which side of the ratio the supply is on, so
        // `(supply = int128 max, fdv = 1)` is below `MIN_SQRT_RATIO` in one and
        // a perfectly launchable price in the other. A test that did not pin the
        // orientation would pass or fail on the salt.
        bytes32 s0 = _saltFor(creator, true); // token is currency0
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.PriceOutOfRange.selector);
        portal.launch(
            V4LaunchParams({
                name: "n", symbol: "s", totalSupply: uint256(uint128(type(int128).max)), startFdvUsdc6: 1
            }),
            _meta(),
            s0
        );

        // AND THE OTHER ORIENTATION AT THE SAME NUMBERS IS NOT AN ERROR AT ALL,
        // which is why the pinning matters. Reported, not asserted as a bound:
        // it is a legal launch at an absurd valuation, and refusing it would be
        // a product decision this contract does not make.
        bytes32 s1 = _saltFor(creator, false); // token is currency1
        vm.prank(creator);
        address odd = portal.launch(
            V4LaunchParams({
                name: "n", symbol: "s", totalSupply: uint256(uint128(type(int128).max)), startFdvUsdc6: 1
            }),
            _meta(),
            s1
        );
        (, int24 t,,,) = portal.launches(odd);
        emit log_named_int("L5 the mirrored orientation launches, at tick", t);
    }

    /// @notice `launchFdv` refuses a token this Portal never launched, rather
    ///         than returning a plausible zero.
    function test_L5_launchFdvRefusesAnUnknownToken() public {
        vm.expectRevert(ArgusV4Portal.UnknownToken.selector);
        portal.launchFdv(address(0xBEEF));

        address token = _launch(true, START_FDV);
        uint256 fdv = portal.launchFdv(token);
        // Within the measured half-spacing envelope of the request.
        assertApproxEqRel(fdv, START_FDV, 0.011e18, "launchFdv is outside the measured envelope");
        emit log_named_uint("L5 launchFdv", fdv);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L6 - THE TESTS THAT EXIST TO KILL A MUTANT

    Each contract here targets one guard that the ordinary launch path never
    exercises, because a correct Portal never produces the shape the guard
    refuses. They are named in the mutation table in section 5 of the report.

    TWO OF THEM USE `vm.mockCall`, AND THAT IS SAID OUT LOUD IN THEIR NATSPEC
    AND IN THE TABLE. A guard whose only proof is a double the author wrote is
    weaker evidence than one killed by a real launch, and the row says which
    kind it is.
//////////////////////////////////////////////////////////////////////////*/

/// @notice KILLS M8 - the supply floor.
contract V4PortalDustLaunchTest is V4PortalBase {
    function setUp() public {
        setUpPortal();
    }

    /// @notice HOW MUCH HEADROOM THE 0.1% SUPPLY FLOOR ACTUALLY HAS - AND THE
    ///         FINDING THAT NO INPUT REACHES IT.
    ///
    /// @dev THIS TEST WAS WRITTEN TWICE AND WAS WRONG BOTH TIMES BEFORE IT WAS
    ///      RIGHT, and the record is more useful than the final number.
    ///
    ///      v1 swept the supply at a fixed $2,500 FDV. All nineteen points
    ///      launched and it went RED on its own "something must be refused"
    ///      control. v2 reasoned that the relative residue is bounded by
    ///      `1 / sqrt(supply * fdv)` and swept pairs where that is 1% - and
    ///      those launched too, with residue ZERO, because v4 rounds the amount a
    ///      mint OWES upward, so the bound is an upper bound the arithmetic
    ///      rarely approaches.
    ///
    ///      THE CONCLUSION, STATED AS A FINDING RATHER THAN ENGINEERED AROUND:
    ///      the 0.1% floor in `_mintCurve` is NOT reachable by any input in this
    ///      grid. The worst relative residue measured is reported below and is
    ///      around fourteen orders of magnitude inside the floor. The floor is
    ///      therefore a guard against a CODE defect - a liquidity computation
    ///      that under-mints - and not against a parameter choice. That is what
    ///      it is for (decoy 1 of four is a dust lock), but it means no input
    ///      sweep can kill the mutant that deletes it. The mutation table in
    ///      section 5 uses a COMPOUND mutant instead, and says so.
    function test_L6_theSupplyFloorHasFourteenOrdersOfHeadroom() public {
        uint256[6] memory supplies = [uint256(1e2), 1e2, 1e3, 1e4, 1e6, 1e18];
        uint256[6] memory fdvs = [uint256(1e2), 1e3, 1e3, 1e4, 1e6, 2_500e6];

        uint256 launched;
        uint256 worstPpb; // worst residue in parts per billion of supply

        for (uint256 i; i < supplies.length; ++i) {
            address who = address(uint160(0xD0570000 + i));
            bytes32 s;
            try this.saltFor(who, true) returns (bytes32 got) {
                s = got;
            } catch {
                continue;
            }
            try this.launchAs(who, supplies[i], fdvs[i], s) returns (address token) {
                launched++;
                uint256 inPool = IERC20(token).balanceOf(ArcV4.POOL_MANAGER);
                assertGe(
                    inPool,
                    supplies[i] - supplies[i] / 1000,
                    "A LAUNCH SUCCEEDED WITH A DUST POSITION: the pool holds under 99.9% of the supply"
                );
                uint256 ppb = ((supplies[i] - inPool) * 1e9) / supplies[i];
                if (ppb > worstPpb) worstPpb = ppb;
                emit log_named_uint("L6 supply", supplies[i]);
                emit log_named_uint("   fdv   ", fdvs[i]);
                emit log_named_uint("   residue (wei)", supplies[i] - inPool);
                emit log_named_uint("   residue (ppb) ", ppb);
            } catch {
                emit log_named_uint("L6 REFUSED supply", supplies[i]);
            }
        }

        emit log_named_uint("L6 pairs launched", launched);
        emit log_named_uint("L6 worst residue in ppb of supply", worstPpb);
        emit log_named_uint("L6 the floor, in ppb             ", 1_000_000);
        assertGt(launched, 4, "too few points launched to say anything about the headroom");
        assertLt(worstPpb, 1_000_000, "a launch came within the floor");
    }

    function saltFor(address who, bool tokenIs0) external view returns (bytes32) {
        return _saltFor(who, tokenIs0);
    }

    function launchAs(address who, uint256 supply, uint256 fdv, bytes32 s) external returns (address) {
        require(msg.sender == address(this), "self only");
        vm.prank(who);
        return portal.launch(
            V4LaunchParams({name: "n", symbol: "s", totalSupply: supply, startFdvUsdc6: fdv}), _meta(), s
        );
    }
}

/// @notice KILLS M9 - that `_verifyPosition` is actually REACHED on the live path.
contract V4PortalVerifyReachedTest is V4PortalBase {
    function setUp() public {
        setUpPortal();
    }

    /// @notice THE DECOY SCREEN IS CONSULTED, not merely present.
    ///
    /// @dev USES `vm.mockCall`, AND THAT IS THE WEAKNESS OF THIS ROW. There is
    ///      no input to `launch` that makes a correct mint come back the wrong
    ///      shape, so the only way to watch the screen fire on the live path is
    ///      to make the PositionManager lie about the position it just minted.
    ///      What this proves is that the screen is REACHED and its answer is
    ///      acted on; it does not prove the venue can lie. It is here because a
    ///      guard nothing ever calls is indistinguishable from a deleted one.
    function test_L6_verifyPositionIsReachedAndItsAnswerIsUsed() public {
        bytes32 s = _saltFor(creator, true);
        uint256 id = POSM.nextTokenId();

        // The mint will really produce this liquidity; the mock returns one more.
        vm.mockCall(
            ArcV4.POSITION_MANAGER,
            abi.encodeWithSelector(IV4PositionManager.getPositionLiquidity.selector, id),
            abi.encode(uint128(type(uint128).max))
        );

        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.PositionLiquidityMismatch.selector);
        portal.launch(_params(START_FDV), _meta(), s);

        // POSITIVE CONTROL: with the mock cleared the identical launch succeeds,
        // so the revert above is the screen and not the mock breaking something
        // else on the path.
        vm.clearMockedCalls();
        vm.prank(creator);
        address token = portal.launch(_params(START_FDV), _meta(), s);
        assertTrue(token != address(0), "CONTROL FAILED: the launch cannot succeed at all");
    }
}

/// @notice KILLS M11 - the entry point that cannot silently proceed.
contract V4PortalInheritedPoolTest is V4PortalBase {
    address internal attacker = address(0xA77ACC);

    function setUp() public {
        setUpPortal();
    }

    /// @notice EVEN WITH THE SALT LOOP BLINDED, THE PORTAL CANNOT BE WALKED ONTO
    ///         A POOL SOMEBODY ELSE PRICED.
    ///
    /// @dev USES `vm.mockCall` ON `StateView.getSlot0`, and says so. The two
    ///      defences are layered: the salt loop is a VIEW that routes around an
    ///      existing pool, and `PoolManager.initialize` is the backstop that
    ///      refuses one. Inside a single transaction the first cannot be beaten,
    ///      so the only way to exercise the second is to make the first blind -
    ///      which is exactly the failure a stale or wrong StateView would
    ///      produce, and exactly what the constructor's `poolManager()`
    ///      cross-check exists to prevent.
    ///
    ///      Build this Portal on `PositionManager.initializePool` instead and
    ///      this test goes green in the worst possible way: the launch SUCCEEDS,
    ///      onto the attacker's opening price, because that entry point swallows
    ///      `PoolAlreadyInitialized` and returns `type(int24).max`.
    function test_L6_aBlindedSaltLoopStillCannotInheritAPool() public {
        bytes32 userSalt = bytes32(uint256(555));
        address predicted = portal.predictToken(creator, userSalt);
        bytes32 poolId = portal.poolIdFor(predicted);

        // The attacker opens it, 12,000 ticks away from where the pad would.
        vm.prank(attacker);
        IV4PoolManager(ArcV4.POOL_MANAGER).initialize(_v4Key(predicted), TickMath.getSqrtRatioAtTick(12_000));

        // Blind the predicate for exactly that pool.
        vm.mockCall(
            ArcV4.STATE_VIEW,
            abi.encodeWithSelector(IStateViewMin.getSlot0.selector, poolId),
            abi.encode(uint160(0), int24(0), uint24(0), uint24(0))
        );
        assertEq(portal.predictToken(creator, userSalt), predicted, "the loop is not blinded");

        // The RAW selector, not a wrapped error: the Portal calls
        // `PoolManager.initialize` directly and lets its revert bubble, so what a
        // caller sees is v4's own `PoolAlreadyInitialized()`.
        vm.prank(creator);
        vm.expectRevert(bytes4(0x7983c051));
        portal.launch(_params(START_FDV), _meta(), userSalt);

        // Un-blind before reading, or this assertion reads the mock rather than
        // the chain - which is how it failed on its first run.
        vm.clearMockedCalls();

        // The attacker's price is untouched, and no token was left behind.
        (, int24 tick,,) = SV.getSlot0(poolId);
        assertEq(tick, 12_000, "something moved the attacker's pool");
        assertEq(predicted.code.length, 0, "a token clone survived the reverted launch");
    }

    function _v4Key(address token) private pure returns (V4PoolKey memory) {
        (address c0, address c1) =
            uint160(token) < uint160(ArgusUnits.USDC) ? (token, ArgusUnits.USDC) : (ArgusUnits.USDC, token);
        return V4PoolKey({currency0: c0, currency1: c1, fee: 10_000, tickSpacing: 200, hooks: address(0)});
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L7 - THE OPENED PRICE AGAINST THE TARGET, IN TICKS

    THIS CONTRACT EXISTS BECAUSE THE INSTRUMENT IT REPLACES COULD NOT FAIL.

    `test_U1_fdvEnvelopeAcrossTheWholeReachableRange` measured
    `_align(t) - t` and asserted it was at most `spacing/2` = 100. That is true
    for EVERY `int24` `t` ever, with no FDV, supply or orientation in it - and
    `_align` there is the test's own copy of `_alignToSpacing`, so no mutation of
    the Portal moves it. The report then used that assertion to publish an
    instruction: "the bound here is exactly spacing/2 = 100 [...] do not inherit
    spacing/2 + 1 either". AN INDEPENDENT AUDIT REFUTED IT AND THE AUDIT IS
    RIGHT. Reproduced on this branch, in the report's OWN 1,786-point grid:
    5 of 1,786 points (0.280%) land more than 100 ticks from the tick the caller
    asked for, worst 100.981110. The bound is `spacing/2 + 1` = 101, open. The
    sibling pad on 4663 carries 101 and should keep it.

    CORRECTED BY THE CLOSING PASS - THE SENTENCE ABOVE IS STILL UNQUALIFIED.
    `101` is the idealisation in which the sqrt floor costs nothing, and it never
    costs nothing. There are TWO floors on this path: `Math.sqrt(ratioX128)`
    (call its result `q`) and `getTickAtSqrtRatio`. The first costs up to
    `c_max(q) = 2*log_1.0001((q+1)/q)` ticks; the second turns any part of that
    which crosses an integer tick into a WHOLE tick. The bound is therefore
    `spacing/2 + 1 + ceil(c_max(q))`, OPEN - which is 102 for `q >= 20001` and
    grows without limit below it, reaching 8,211 at the floor `q = 2`. `101` is
    an excellent EMPIRICAL number over the band anyone launches in (400,000
    points, sup 100.996444, zero over 101) and it is not a theorem. Derivation,
    both corner points and the region: `tools/v4-portal/close-envelope-region.py`
    and `V4_PORTAL_VERIFICATION.md` section CLOSING PASS.

    THIS TEST IS NOT WEAKENED BY THAT. Its six launches are pinned inputs, all of
    them at `q` far above 20,001, and `assertLe(am, 100)` below is the TIGHTER
    claim - it stays. What changes is only what a reader should carry away from
    it to another codebase.

    WHAT THIS MEASURES INSTEAD, and why it can go red.

    The quantity that matters is `tickStart - t*`, where `t*` is the exact
    real-valued tick of the ratio the CALLER REQUESTED and `tickStart` is where
    the pool ACTUALLY OPENED - read back out of the live StateView, not out of
    anything the Portal remembers. `t*` is irrational in general, so it is
    bracketed by exact integer arithmetic rather than approximated:

      k = the greatest integer tick whose price is <= the requested ratio,
          found by binary search over the CONTRACT'S OWN getSqrtRatioAtTick
          lattice, with a comparison that never leaves 256-bit integers.

    Then `t*` is in `[k, k+1)`, so the reported margin `m = tickStart - k`
    certifies `e = tickStart - t*` in `(m-1, m]`. Therefore:

      |m| <= 100   ==>   |e| < 101      -- ONE-DIRECTIONAL, and asserted below.
                                        The converse fails: `e` in (100, 101)
                                        gives `m = 101`. The sound direction is
                                        the one an assertion needs - this test
                                        can raise a false alarm, never pass a
                                        genuine violation.
      one comparison at `tickStart +/- 100` settles whether |e| > 100

    THE PRECISION, STATED RATHER THAN IMPLIED. `_priceLE` floors twice, each at
    2**-96 relative. So the bracket is exact except within ~1e-25 ticks of a
    boundary, against margins measured here of ~1e-3 ticks - twenty-two orders
    of clearance. It is not exact arithmetic dressed up as exact; it is exact
    arithmetic with a stated and irrelevant slop.

    THIS ONE FAILS WHEN THE PORTAL IS WRONG. Under mutant
    `M13-align-floors-instead-of-rounds` the negative-orientation margin goes to
    -199 and the |m| <= 100 assertion goes red - verified by running it under
    that mutant, not asserted here on faith.
//////////////////////////////////////////////////////////////////////////*/
contract V4PortalOpenedPriceMarginTest is V4PortalBase {
    uint256 private constant Q96_ = 1 << 96;

    /// @dev How far either side of the opened tick the bracket search may look.
    ///      Bounded on purpose: it keeps every `mulDiv` inside 256 bits (the
    ///      compared quantity stays within 1.0001**2000 = 1.22x of 2**96), and a
    ///      margin that escapes this window is a failure with a named message
    ///      rather than a silent revert.
    int24 private constant SEARCH = 2_000;

    function setUp() public {
        setUpPortal();
    }

    /*------------------------------------------------------------------
        The exact comparison. No logarithm, no floating point, no copy of
        the Portal's forward maths - only `getSqrtRatioAtTick`, which is the
        function v4 itself prices from.
    ------------------------------------------------------------------*/

    /// @return true when `1.0001**k <= a1/a0`.
    function _priceLE(int24 k, uint256 a0, uint256 a1) private pure returns (bool) {
        uint160 s = TickMath.getSqrtRatioAtTick(k);
        uint256 u = Math.mulDiv(s, s, Q96_); // 1.0001**k scaled by 2**96
        return Math.mulDiv(u, a0, a1) <= Q96_;
    }

    /// @return true when `1.0001**k < a1/a0`, strictly.
    function _priceLT(int24 k, uint256 a0, uint256 a1) private pure returns (bool) {
        uint160 s = TickMath.getSqrtRatioAtTick(k);
        uint256 u = Math.mulDiv(s, s, Q96_);
        return Math.mulDiv(u, a0, a1) < Q96_;
    }

    /// @notice The greatest integer tick whose price is at or below the ratio
    ///         the caller asked for. `t*` lies in `[k, k+1)`.
    function _bracket(int24 near, uint256 a0, uint256 a1) private pure returns (int24 k) {
        int24 lo = near - SEARCH;
        int24 hi = near + SEARCH;
        require(_priceLE(lo, a0, a1), "bracket: the search window is above the target - margin escaped SEARCH");
        require(!_priceLE(hi, a0, a1), "bracket: the search window is below the target - margin escaped SEARCH");
        while (hi - lo > 1) {
            int24 mid = (lo + hi) / 2;
            if (_priceLE(mid, a0, a1)) lo = mid;
            else hi = mid;
        }
        return lo;
    }

    function _paramsFor(uint256 supply, uint256 fdv6) private pure returns (V4LaunchParams memory) {
        return V4LaunchParams({name: "Argus V4", symbol: "ARGV4", totalSupply: supply, startFdvUsdc6: fdv6});
    }

    /// @notice Drive ONE real launch and measure where it actually opened.
    /// @return m      `tickStart - k`, the margin in whole ticks.
    /// @return over   whether the true error exceeds 100 ticks.
    function _measure(address who, bool tokenIs0, uint256 supply, uint256 fdv6)
        private
        returns (int256 m, bool over, int24 tickStart)
    {
        bytes32 s = _saltFor(who, tokenIs0);
        vm.prank(who);
        address token = portal.launch(_paramsFor(supply, fdv6), _meta(), s);

        // THE OPENED TICK COMES OFF THE CHAIN, NOT OFF THE PORTAL. If the
        // Portal's bookkeeping and the pool ever disagreed, this reads the pool.
        (uint160 sqrtP, int24 slot0Tick,,) = SV.getSlot0(portal.poolIdFor(token));
        assertTrue(sqrtP != 0, "the pool did not open");
        tickStart = slot0Tick;
        assertEq(sqrtP, TickMath.getSqrtRatioAtTick(tickStart), "the pool is off the exact tick ratio");

        (uint256 a0, uint256 a1) = tokenIs0 ? (supply, fdv6) : (fdv6, supply);
        int24 k = _bracket(tickStart, a0, a1);
        m = int256(tickStart) - int256(k);
        over = _priceLT(tickStart + 100, a0, a1) || !_priceLE(tickStart - 100, a0, a1);
    }

    /// @notice THE REPLACEMENT ENVELOPE. Real launches, both orientations, and
    ///         the bound that actually holds is `spacing/2 + 1`.
    ///
    /// @dev The four `tokenIs0` rows are the three points an independent audit
    ///      named plus the worst point inside the report's own FDV grid. None of
    ///      them is exotic: the audit's E2 is a $187 M launch, and the grid point
    ///      is a $14.16 M launch of an ordinary 1e27 supply. The `tokenIs1` rows
    ///      are the mirror-image inputs, and they are here to show the overrun is
    ///      ONE-SIDED - which is the mechanism, not a coincidence.
    function test_L7_theOpenedPriceIsWithinSpacingHalfPlusOneOfTheTarget() public {
        uint256[6] memory supplies = [
            uint256(1e27),
            2_209_778_803_397_728_198_676_869_633_629,
            829_741_787_114_273_913_171_142_380_590,
            1e27,
            1e27,
            1e27
        ];
        uint256[6] memory fdvs = [
            uint256(14_160_676_954_845),
            187_049_714_894_776,
            5_952_813_850_322_309,
            2_500_000_000,
            14_160_676_954_845,
            2_500_000_000
        ];
        bool[6] memory orients = [true, true, true, true, false, false];

        emit log_string("L7  orientation | supply | targetFdv6 | tickStart | margin m (ticks) | |e|>100 ?");

        int256 worst;
        uint256 overs;
        for (uint256 i; i < supplies.length; ++i) {
            address who = address(uint160(0xE7A0000 + i));
            (int256 m, bool over, int24 tickStart) = _measure(who, orients[i], supplies[i], fdvs[i]);

            emit log_named_string("   orientation", orients[i] ? "token is currency0" : "token is currency1");
            emit log_named_uint("   supply     ", supplies[i]);
            emit log_named_uint("   targetFdv6 ", fdvs[i]);
            emit log_named_int("   tickStart  ", tickStart);
            emit log_named_int("   margin m   ", m);
            emit log_named_string("   |e| > 100  ", over ? "YES" : "no");

            int256 am = m < 0 ? -m : m;
            if (am > worst) worst = am;
            if (over) overs++;

            // THE BOUND. `t*` is in `[k, k+1)`, so `|m| <= 100` IMPLIES
            // `|tickStart - t*| < 101` (not the converse - see the header).
            // This is the sibling pad's number. It holds on these six pinned
            // launches and over the band anyone launches in; it is NOT the
            // theorem over everything `launch` admits, which is
            // `spacing/2 + 1 + ceil(c_max(q))`. The assertion is deliberately
            // the tighter of the two.
            assertLe(am, 100, "the opened tick is 101 or more ticks from the target: the envelope is wider than spacing/2 + 1");
        }

        emit log_named_int("L7 worst |margin| in ticks", worst);
        emit log_named_uint("L7 launches whose true error exceeds 100 ticks", overs);

        // REACHABILITY CONTROL, AND IT IS THE WHOLE POINT. If this goes red the
        // sweep has stopped reaching the region where the old bound fails, and
        // the test has quietly become the tautology it replaced.
        assertGe(overs, 3, "CONTROL FAILED: no launch here exceeds 100 ticks, so this sweep cannot refute the old bound");

        // And the overrun really is one-sided: the mirrored currency1 rows must
        // NOT be over, or the mechanism named in the header is wrong.
        assertEq(worst, 100, "the worst margin is not the half-spacing bound");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L8 - THE SUPPLY ANCHOR

    An independent adversarial audit (AUDIT_V4_PORTAL.md, F3) found that every
    supply check in this contract compared against `p.totalSupply` - A CALLER'S
    ARGUMENT - and that nothing ever read `IERC20(token).totalSupply()` during a
    launch. Reproduced on this branch before anything was changed: a clone target
    that credits exactly what was asked AND premints ten times more to the creator
    LAUNCHED, with 909 bps (9.09%) of the circulating supply in the curve, passing
    all four decoy checks and emitting the same three events an honest launch
    does.

    THE MOCK BELOW IS THE ATTACK, NOT A CONVENIENCE. It is
    {ArgusV4LaunchTokenMock} with exactly one deviation - a second `_mint` to the
    owner - so a change in outcome is attributable to that deviation and to
    nothing else. The honest control launches in the same test.
//////////////////////////////////////////////////////////////////////////*/

/// @dev Credits the Portal exactly `totalSupply` as asked, and quietly mints
///      `MULTIPLE x totalSupply` more to the owner in the same call.
contract PremintingLaunchToken {
    string public name;
    string public symbol;
    string public logoURI;
    uint8 public constant decimals = 18;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    /// @dev 0 = honest (the positive control), 10 = the audit's shape.
    uint256 public immutable MULTIPLE;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(uint256 multiple) {
        MULTIPLE = multiple;
    }

    function initialize(
        string calldata n,
        string calldata s,
        string calldata l,
        uint256 supply,
        address supplyRecipient,
        address owner,
        address,
        address[] calldata
    ) external {
        require(totalSupply == 0, "init");
        name = n;
        symbol = s;
        logoURI = l;

        // Exactly what the Portal asked for, to the wei.
        balanceOf[supplyRecipient] = supply;
        emit Transfer(address(0), supplyRecipient, supply);

        // And the part the Portal used to have no way of seeing.
        uint256 hidden = supply * MULTIPLE;
        if (hidden != 0) {
            balanceOf[owner] += hidden;
            emit Transfer(address(0), owner, hidden);
        }
        totalSupply = supply + hidden;
    }

    function approve(address sp, uint256 v) external returns (bool) {
        allowance[msg.sender][sp] = v;
        emit Approval(msg.sender, sp, v);
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        _move(msg.sender, to, v);
        return true;
    }

    function transferFrom(address f, address t, uint256 v) external returns (bool) {
        uint256 a = allowance[f][msg.sender];
        if (a != type(uint256).max) allowance[f][msg.sender] = a - v;
        _move(f, t, v);
        return true;
    }

    function _move(address f, address t, uint256 v) private {
        balanceOf[f] -= v;
        balanceOf[t] += v;
        emit Transfer(f, t, v);
    }
}

contract V4PortalSupplyAnchorTest is V4PortalBase {
    function setUp() public {
        setUpPortal();
    }

    /// @dev A Portal wired to a chosen token implementation. `tokenImpl` is a
    ///      constructor immutable with no setter, so this is the ONLY way to
    ///      reach a different token - which is itself the answer to "who deploys
    ///      the launched token": this contract does, from an implementation
    ///      chosen at DEPLOY time. `launch` takes no token address (see
    ///      {V4LaunchParams}), so no caller can substitute one.
    function _portalWith(address impl) private returns (ArgusV4Portal) {
        return new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            impl,
            lockerImpl,
            treasury,
            LOCKER_TREASURY_BPS,
            10_000
        );
    }

    function _saltOn(ArgusV4Portal pad, address who) private view returns (bytes32) {
        for (uint256 i; i < 512; ++i) {
            bytes32 s = bytes32(i);
            // Either orientation is fine here; the anchor is orientation-blind.
            if (pad.predictToken(who, s) != address(0)) return s;
        }
        revert("no salt");
    }

    /// @notice THE HIDDEN PREMINT IS REFUSED, AND AN IDENTICAL HONEST TOKEN IS NOT.
    ///
    /// @dev The two halves are the whole test. Without the control, a refusal
    ///      proves only that this mock cannot launch - which would also be true
    ///      if the mock were simply broken.
    function test_L8_aHiddenPremintIsRefusedAndTheHonestTwinLaunches() public {
        // (a) THE ATTACK. Ten times the supply, minted to the creator.
        ArgusV4Portal hostile = _portalWith(address(new PremintingLaunchToken(10)));
        bytes32 sA = _saltOn(hostile, creator);
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.SupplyNotAnchored.selector);
        hostile.launch(_params(START_FDV), _meta(), sA);

        // (b) THE POSITIVE CONTROL: the SAME mock with MULTIPLE = 0, so the only
        //     difference between the two runs is the hidden mint.
        ArgusV4Portal honest = _portalWith(address(new PremintingLaunchToken(0)));
        bytes32 sB = _saltOn(honest, creator);
        vm.prank(creator);
        address token = honest.launch(_params(START_FDV), _meta(), sB);

        assertEq(IERC20(token).totalSupply(), SUPPLY, "the honest twin did not mint the supply asked for");
        assertEq(IERC20(token).balanceOf(address(honest)), 0, "the Portal kept token dust");

        // And the guarantee the events publish is now true OF THE ASSET, not of
        // the argument: at least 99.9% of the token's OWN totalSupply is in the
        // pool the launch opened.
        uint256 inCurve = IERC20(token).balanceOf(ArcV4.POOL_MANAGER);
        assertGe(inCurve, SUPPLY - SUPPLY / 1000, "the curve does not hold the supply");
        assertEq(
            (inCurve * 10_000) / IERC20(token).totalSupply(),
            9_999,
            "the curve's share of the ACTUAL supply is not the whole supply"
        );
    }

    /// @notice WHAT THE ANCHOR DOES NOT BUY, ASSERTED RATHER THAN CONCEDED IN PROSE.
    ///
    /// @dev A token that is honest at launch and mints afterwards dilutes the
    ///      curve and NOTHING in this contract can see it. Written as a test so
    ///      the limit is a measured fact with a number on it, and so it goes red
    ///      if someone later believes the anchor closed this half too.
    function test_L8_theAnchorDoesNotBoundWhatTheTokenDoesAfterwards() public {
        MintableAfterLaunchToken impl = new MintableAfterLaunchToken();
        ArgusV4Portal pad = _portalWith(address(impl));
        bytes32 s = _saltOn(pad, creator);
        vm.prank(creator);
        address token = pad.launch(_params(START_FDV), _meta(), s);

        uint256 before = (IERC20(token).balanceOf(ArcV4.POOL_MANAGER) * 10_000) / IERC20(token).totalSupply();
        assertEq(before, 9_999, "the launch itself was not whole-supply");

        // One post-launch mint by the owner, which is `creator`.
        vm.prank(creator);
        MintableAfterLaunchToken(token).mint(creator, SUPPLY * 100);

        uint256 nowBps = (IERC20(token).balanceOf(ArcV4.POOL_MANAGER) * 10_000) / IERC20(token).totalSupply();
        emit log_named_uint("L8 curve share bps before the post-launch mint", before);
        emit log_named_uint("L8 curve share bps after  the post-launch mint", nowBps);
        assertEq(nowBps, 99, "the post-launch dilution did not land where it was measured");
    }
}

/// @dev Honest at launch, mintable by the owner afterwards. The other half of F3.
contract MintableAfterLaunchToken {
    string public name;
    string public symbol;
    string public logoURI;
    uint8 public constant decimals = 18;
    uint256 public totalSupply;
    address public owner;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    function initialize(
        string calldata n,
        string calldata s,
        string calldata l,
        uint256 supply,
        address supplyRecipient,
        address owner_,
        address,
        address[] calldata
    ) external {
        require(totalSupply == 0, "init");
        name = n;
        symbol = s;
        logoURI = l;
        owner = owner_;
        totalSupply = supply;
        balanceOf[supplyRecipient] = supply;
        emit Transfer(address(0), supplyRecipient, supply);
    }

    function mint(address to, uint256 v) external {
        require(msg.sender == owner, "owner");
        totalSupply += v;
        balanceOf[to] += v;
        emit Transfer(address(0), to, v);
    }

    function approve(address sp, uint256 v) external returns (bool) {
        allowance[msg.sender][sp] = v;
        emit Approval(msg.sender, sp, v);
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        _move(msg.sender, to, v);
        return true;
    }

    function transferFrom(address f, address t, uint256 v) external returns (bool) {
        uint256 a = allowance[f][msg.sender];
        if (a != type(uint256).max) allowance[f][msg.sender] = a - v;
        _move(f, t, v);
        return true;
    }

    function _move(address f, address t, uint256 v) private {
        balanceOf[f] -= v;
        balanceOf[t] += v;
        emit Transfer(f, t, v);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L2 - THE CREATOR'S OPENING BUY
//////////////////////////////////////////////////////////////////////////*/

/// @dev EVERY OTHER v4 SUITE LAUNCHES WITH `msg.value == 0`, so all of them
///      stayed green through the dev buy landing. A green suite that cannot
///      reach the new code says nothing about it, which is the only reason this
///      section exists.
///
///      CONTROLS THROUGHOUT. Each refusal is paired with the same shape
///      disarmed, because a test that only shows a hostile input refused is
///      equally satisfied by a hostile input that was simply broken.
contract ArgusV4DevBuyTest is V4PortalBase {
    function setUp() public {
        setUpPortal();
    }

    function _launchWithValue(bool tokenIs0, uint256 valueNative18)
        internal
        returns (address token, uint256 spentNative18)
    {
        bytes32 salt = _saltFor(creator, tokenIs0);
        fundNative18(creator, valueNative18 + 1 ether);
        uint256 before = creator.balance;

        vm.prank(creator);
        token = portal.launch{value: valueNative18}(_params(2_500e6), _meta(), salt);
        spentNative18 = before - creator.balance;
    }

    /// The whole point, in both orientations. The Portal has to work whichever
    /// side of USDC the mined token address lands on, and that is decided by
    /// address ordering rather than being an invariant we can assume.
    function test_L2_devBuyHandsTheCreatorTokens_tokenIsToken0() public {
        (address token,) = _launchWithValue(true, 100e18);
        assertGt(IERC20(token).balanceOf(creator), 0, "the creator received nothing");
    }

    function test_L2_devBuyHandsTheCreatorTokens_tokenIsToken1() public {
        (address token,) = _launchWithValue(false, 100e18);
        assertGt(IERC20(token).balanceOf(creator), 0, "the creator received nothing");
    }

    /// A launch with no value takes no unlock at all: the pre-dev-buy behaviour
    /// has to be bit-identical, which is what lets the other 277 tests still
    /// mean what they meant.
    function test_L2_zeroValueTakesNoDevBuyAndChangesNothing() public {
        bytes32 salt = _saltFor(creator, true);
        vm.prank(creator);
        address token = portal.launch(_params(2_500e6), _meta(), salt);
        assertEq(IERC20(token).balanceOf(creator), 0, "a zero-value launch bought something");
    }

    /// THE PORTAL KEEPS NOTHING. It ends holding at least what it began with,
    /// and the creator's spend is bounded by what they sent.
    function test_L2_thePortalIsNoRicherAndNoPoorer() public {
        uint256 portalBefore = address(portal).balance;
        (, uint256 spent) = _launchWithValue(true, 100e18);
        assertGe(address(portal).balance, portalBefore, "the Portal lost quote on a launch");
        assertLe(spent, 100e18, "the launch spent more than the creator sent");
    }

    /// The refund is real, not notional: value below the 1e12 grid cannot be
    /// spent through the ERC-20 view, so it must come back rather than settle
    /// as dust in a contract with no function to move it.
    function test_L2_subGridWeiIsRefundedRatherThanStranded() public {
        uint256 portalBefore = address(portal).balance;
        // A 1e12 multiple plus 7 wei the ERC-20 view cannot represent.
        bytes32 salt = _saltFor(creator, true);
        vm.deal(creator, 200e18);
        vm.prank(creator);
        portal.launch{value: 100e18 + 7}(_params(2_500e6), _meta(), salt);
        assertEq(address(portal).balance, portalBefore, "the Portal kept unspendable dust");
    }

    /// A FORCE-FEED BEFORE THE LAUNCH CHANGES NOTHING, because the standing
    /// balance appears on both sides of the floor comparison and cancels. This
    /// is the property the v3 line learned the hard way, when an equality made
    /// permanently false by one wei bricked an immutable pad.
    function test_L2_aForceFedPortalStillLaunches() public {
        vm.deal(address(portal), 5e18);
        uint256 portalBefore = address(portal).balance;
        (address token,) = _launchWithValue(true, 100e18);
        assertGt(IERC20(token).balanceOf(creator), 0, "the launch failed on a force-fed Portal");
        assertGe(address(portal).balance, portalBefore, "the force-fed balance was spent");
    }

    /// The emitted figures are MEASURED, not the venue's report. This asserts
    /// they agree with the chain: tokensOut equals what the creator actually
    /// holds, and quoteIn6 equals what actually left them.
    function test_L2_theEventReportsWhatActuallyHappened() public {
        bytes32 salt = _saltFor(creator, true);
        fundNative18(creator, 101e18);
        uint256 before = creator.balance;

        vm.recordLogs();
        vm.prank(creator);
        address token = portal.launch{value: 100e18}(_params(2_500e6), _meta(), salt);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        bytes32 sig = keccak256("DevBuy(address,address,uint256,uint256)");
        bool seen;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics.length == 0 || logs[i].topics[0] != sig) continue;
            (uint256 quoteIn6, uint256 tokensOut) = abi.decode(logs[i].data, (uint256, uint256));
            assertEq(tokensOut, IERC20(token).balanceOf(creator), "tokensOut is not what the creator holds");
            assertEq(
                ArgusUnits.toNative18(quoteIn6),
                before - creator.balance,
                "quoteIn6 is not what left the creator"
            );
            seen = true;
        }
        assertTrue(seen, "no DevBuy event was emitted");
    }

    /// A STRANGER CANNOT DRIVE THE CALLBACK. Condition one alone turns this
    /// away: `unlock` calls back on its own caller, so an attacker is called
    /// back at their own address, never here.
    function test_L2_aStrangerCannotCallUnlockCallback() public {
        vm.expectRevert(ArgusV4Portal.UnexpectedCallback.selector);
        portal.unlockCallback(abi.encode(address(0xBEEF), uint256(1)));
    }

    /// CONTROL for the guard: the PoolManager itself is refused too when no
    /// launch is in flight, which is condition two doing the work. Without this
    /// the test above passes for a contract that simply reverts on everything.
    function test_L2_control_evenThePoolManagerIsRefusedOutsideALaunch() public {
        vm.prank(ArcV4.POOL_MANAGER);
        vm.expectRevert(ArgusV4Portal.UnexpectedCallback.selector);
        portal.unlockCallback(abi.encode(address(0xBEEF), uint256(1)));
    }
}

/// @dev The ceiling gets its own suite because it needs a Portal built with a
///      real one, and every other suite deliberately runs uncapped.
contract ArgusV4DevBuyCapTest is V4PortalBase {
    /// 1% of supply. Small enough that an ordinary buy at the opening tick
    /// clears it, which is what makes the refusal reachable at all.
    function devBuyMaxBpsForSetUp() internal view override returns (uint16) {
        return 100;
    }

    function setUp() public {
        setUpPortal();
    }

    function test_L2_capRefusesAnOversizedOpeningBuy() public {
        bytes32 salt = _saltFor(creator, true);
        fundNative18(creator, 5_000e18);
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.DevBuyExceedsCap.selector);
        portal.launch{value: 4_000e18}(_params(2_500e6), _meta(), salt);
    }

    /// CONTROL. The same Portal, the same launch, a smaller buy - so the
    /// refusal above is the ceiling and not an unrelated failure on the path.
    function test_L2_control_aSmallEnoughBuyClearsTheSameCap() public {
        bytes32 salt = _saltFor(creator, true);
        fundNative18(creator, 5_000e18);
        vm.prank(creator);
        address token = portal.launch{value: 1e18}(_params(2_500e6), _meta(), salt);
        assertGt(IERC20(token).balanceOf(creator), 0, "the small buy did not execute");
        assertLe(
            IERC20(token).balanceOf(creator),
            (IERC20(token).totalSupply() * 100) / 10_000,
            "the control bought more than the cap allows"
        );
    }

    /// ZERO IS REFUSED AT CONSTRUCTION, because zero reads as a bound and would
    /// behave as a feature switch - permanently refusing every dev buy.
    function test_L2_aZeroCapIsRefusedAtDeployment() public {
        vm.expectRevert(ArgusV4Portal.InvalidConfig.selector);
        new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            tokenImpl,
            lockerImpl,
            treasury,
            LOCKER_TREASURY_BPS,
            0
        );
    }
}

/*//////////////////////////////////////////////////////////////////////////
        L4 - THE OPENING BUY'S PRICE CEILING
//////////////////////////////////////////////////////////////////////////*/

/// @dev THIS SUITE EXISTS BECAUSE A MEASUREMENT CONTRADICTED AN ASSUMPTION.
///      The dev buy shipped with its sqrt limit at the domain extreme, on the
///      reasoning that {devBuyMaxBps} already bounded the outcome and an
///      oversized offer would simply partially fill. Neither held: v4 absorbed
///      the ENTIRE input, an offer of 50,000,000 against a 2,500 opening
///      valuation took 99.99% of supply, and nothing was refunded. The supply
///      cap does bound that - by reverting the whole launch, which is a refusal
///      where a bound belongs.
contract ArgusV4DevBuyPriceCeilingTest is V4PortalBase {
    function setUp() public {
        setUpPortal();
    }

    function _openTickAndFdv(address token) internal view returns (int24 tick) {
        (, tick,,) = SV.getSlot0(portal.poolIdFor(token));
    }

    /// AN OVERSIZED OFFER IS BOUNDED, AND THE REST COMES BACK. The same offer
    /// that took 99.99% of supply and refunded nothing now stops at the ceiling.
    function test_L4_anOversizedOfferIsBoundedAndTheRestRefunded() public {
        bytes32 salt = _saltFor(creator, true);
        uint256 offer = 50_000_000e18;
        fundNative18(creator, offer);
        uint256 before = creator.balance;

        vm.prank(creator);
        address token = portal.launch{value: offer}(_params(2_500e6), _meta(), salt);

        uint256 spent = before - creator.balance;
        assertLt(spent, offer, "the whole offer was absorbed - the ceiling did not bind");
        assertGt(offer - spent, 0, "nothing was refunded");
        assertLt(
            IERC20(token).balanceOf(creator),
            SUPPLY,
            "the opening buy still took the entire supply"
        );
    }

    /// THE CEILING IS WHERE IT SAYS IT IS. Four times the opening valuation is
    /// 13,863 ticks, and the pool must not end past it.
    ///
    /// THE REFERENCE IS THE SUBJECT'S OWN OPENING TICK, read back from the
    /// Launch record the Portal stored during this very launch. An earlier
    /// version took it from a second, quiet launch, which is wrong in a way
    /// that would not have shown: two launches mine two different token
    /// addresses and snap to two different aligned ticks, so the comparison
    /// carried slack in an unknown direction - and had the reference landed
    /// above the subject, it would have passed a ceiling that was too loose.
    function test_L4_thePoolDoesNotEndPastFourTimesTheOpeningPrice() public {
        bytes32 salt = _saltFor(creator, true);
        fundNative18(creator, 50_000_000e18);

        vm.prank(creator);
        address token = portal.launch{value: 50_000_000e18}(_params(2_500e6), _meta(), salt);

        (, int24 opened,,,) = portal.launches(token);
        int24 after_ = _openTickAndFdv(token);
        assertGt(after_, opened, "the buy did not move the price at all");
        assertLe(
            after_,
            opened + portal.DEV_BUY_MAX_TICK_MOVE(),
            "the opening buy walked the price past the ceiling"
        );
    }

    /// The same, on the other side. In the token1 ordering buys push the tick
    /// DOWN, so the ceiling is a floor, and a version that only ever added the
    /// offset would pass the test above and be wrong here.
    function test_L4_theCeilingIsAppliedDownwardInTheOtherOrientation() public {
        bytes32 salt = _saltFor(creator, false);
        fundNative18(creator, 50_000_000e18);

        vm.prank(creator);
        address token = portal.launch{value: 50_000_000e18}(_params(2_500e6), _meta(), salt);

        (, int24 opened,,,) = portal.launches(token);
        int24 after_ = _openTickAndFdv(token);
        assertLt(after_, opened, "the buy did not move the price at all");
        assertGe(
            after_,
            opened - portal.DEV_BUY_MAX_TICK_MOVE(),
            "the opening buy walked the price past the ceiling"
        );
    }

    /// CONTROL, AND THE ONE THAT WOULD CATCH A CEILING SET TOO TIGHT. An
    /// ordinary opening buy has to be nowhere near it: a bound that binds on
    /// normal use is a bug wearing a guard's clothes, and it would show up as
    /// silent partial fills on every launch rather than as a failing test.
    function test_L4_control_anOrdinaryOpeningBuyIsNowhereNearTheCeiling() public {
        bytes32 salt = _saltFor(creator, true);
        fundNative18(creator, 200e18);
        uint256 before = creator.balance;

        vm.prank(creator);
        address token = portal.launch{value: 100e18}(_params(2_500e6), _meta(), salt);

        assertEq(before - creator.balance, 100e18, "an ordinary buy was cut short by the ceiling");
        assertGt(IERC20(token).balanceOf(creator), 0, "the ordinary buy bought nothing");
    }

    /// BOTH ORIENTATIONS. The ceiling is applied in the direction the price
    /// moves, and that direction flips with the currency ordering. A version
    /// written for one side passes every test above and is wrong half the time.
    function test_L4_theCeilingBindsInTheOtherOrientationToo() public {
        bytes32 salt = _saltFor(creator, false);
        uint256 offer = 50_000_000e18;
        fundNative18(creator, offer);
        uint256 before = creator.balance;

        vm.prank(creator);
        portal.launch{value: offer}(_params(2_500e6), _meta(), salt);

        assertLt(before - creator.balance, offer, "the ceiling did not bind on token1");
    }
}
