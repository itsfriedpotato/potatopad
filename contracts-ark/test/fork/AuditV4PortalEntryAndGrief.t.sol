// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";

import {ArgusV4FeeLocker, V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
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
import {ArcV4, IStateViewMin} from "../utils/ArcV4.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {BaseLaunchToken} from "./AuditV4PortalTokenSeam.t.sol";

interface IV3Factory {
    function createPool(address a, address b, uint24 fee) external returns (address);
}

interface IV3Pool {
    function initialize(uint160 sqrtPriceX96) external;
}

/*//////////////////////////////////////////////////////////////////////////
    AUDIT LINE F - THE ENTRY POINT AND THE GRIEF ECONOMICS

    The report's two most consequential venue claims are re-measured here from
    RAW RETURNDATA rather than from a decoded value, at a different pin, with
    fixtures this audit built.
//////////////////////////////////////////////////////////////////////////*/
contract AuditV4PortalEntryTest is ArcPoolFixture {
    uint256 internal constant AUDIT_PIN = 19_120_000;
    address internal treasury = address(0x7EA5);
    address internal creator = address(0xC4EA702);
    address internal attacker = address(0xBAD);
    ArgusV4Portal internal portal;
    address internal tokenImpl;

    /// @dev `initializePool(PoolKey,uint160)` on the v4 PositionManager.
    bytes4 internal constant INITIALIZE_POOL = 0xf7020405;

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), AUDIT_PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc");
        (nativeShim, blocklistShim) = ArcPrecompiles.install();
        tokenImpl = address(new BaseLaunchToken());
        portal = new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            tokenImpl,
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            10_000
        );
    }

    function _key(address token) internal pure returns (V4PoolKey memory) {
        (address c0, address c1) =
            uint160(token) < uint160(ArgusUnits.USDC) ? (token, ArgusUnits.USDC) : (ArgusUnits.USDC, token);
        return V4PoolKey({currency0: c0, currency1: c1, fee: 10_000, tickSpacing: 200, hooks: address(0)});
    }

    /// @notice VERIFY THE SELECTOR ITSELF BEFORE RELYING ON IT. `0xf7020405` is
    ///        asserted by the mutation harness and nothing in `src/` names it.
    function test_F0_theInitializePoolSelectorIsWhatWeThinkItIs() public pure {
        assertEq(bytes4(keccak256("initializePool((address,address,uint24,int24,address),uint160)")), INITIALIZE_POOL);
        console2.log("  initializePool((address,address,uint24,int24,address),uint160) = 0xf7020405");
    }

    /// @notice THE TWO ENTRY POINTS, RAW.
    function test_F1_twoEntryPointsMeasuredFromRawReturndata() public {
        address t = address(uint160(uint256(keccak256("audit-F1-a"))));
        V4PoolKey memory k = _key(t);

        // POSITIVE CONTROL on PoolManager.initialize: a virgin pool opens.
        (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER.call(
            abi.encodeWithSelector(IV4PoolManager.initialize.selector, k, TickMath.getSqrtRatioAtTick(0))
        );
        assertTrue(ok, "control: a virgin pool must open");
        assertEq(abi.decode(ret, (int24)), int24(0), "control tick");

        // The claim: a SECOND call at a DIFFERENT price reverts, 4 bytes.
        (ok, ret) = ArcV4.POOL_MANAGER.call(
            abi.encodeWithSelector(IV4PoolManager.initialize.selector, k, TickMath.getSqrtRatioAtTick(600))
        );
        assertFalse(ok, "PoolManager.initialize must refuse a second call");
        console2.log("  PoolManager.initialize  #2 -> revert, bytes:", ret.length);
        console2.log("  selector:", vm.toString(bytes4(ret)));
        assertEq(ret.length, 4, "a bare selector, no arguments");
        assertEq(bytes4(ret), bytes4(0x7983c051));

        // And the price did not move.
        (, int24 tk,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(keccak256(abi.encode(k)));
        assertEq(tk, int24(0), "the refused call must not re-price");

        // The other entry point, on the SAME already-open pool.
        (ok, ret) = ArcV4.POSITION_MANAGER.call(
            abi.encodeWithSelector(INITIALIZE_POOL, k, TickMath.getSqrtRatioAtTick(-600))
        );
        console2.log("  POSM.initializePool on an OPEN pool -> ok:", ok, "bytes:", ret.length);
        assertTrue(ok, "the PositionManager must SWALLOW the failure");
        int24 swallowed = abi.decode(ret, (int24));
        console2.log("  returned tick:", vm.toString(swallowed));
        assertEq(swallowed, type(int24).max, "8388607");
        (, tk,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(keccak256(abi.encode(k)));
        assertEq(tk, int24(0), "and it did not re-price either");

        // POSITIVE CONTROL on the other entry point: a virgin pool really opens
        // and really returns its tick, so 8388607 is a failure signal and not
        // what this function always returns.
        V4PoolKey memory k2 = _key(address(uint160(uint256(keccak256("audit-F1-b")))));
        (ok, ret) = ArcV4.POSITION_MANAGER.call(
            abi.encodeWithSelector(INITIALIZE_POOL, k2, TickMath.getSqrtRatioAtTick(1200))
        );
        assertTrue(ok);
        assertEq(abi.decode(ret, (int24)), int24(1200), "control: it does return a real tick");
        console2.log("  CONTROL: POSM.initializePool on a virgin pool returned 1200");
    }

    /// @notice THE GRIEF PRICE, MEASURED HERE RATHER THAN CITED.
    function test_F2_priceOfOneSquatV4VersusV3() public {
        address t = address(uint160(uint256(keccak256("audit-F2"))));
        V4PoolKey memory k = _key(t);
        uint256 g0 = gasleft();
        IV4PoolManager(ArcV4.POOL_MANAGER).initialize(k, TickMath.getSqrtRatioAtTick(0));
        uint256 v4Gas = g0 - gasleft();

        address a = address(uint160(uint256(keccak256("audit-F2-v3a"))));
        (address x, address y) = a < Arc.USDC ? (a, Arc.USDC) : (Arc.USDC, a);
        g0 = gasleft();
        address pool = IV3Factory(Arc.V3_FACTORY).createPool(x, y, 10_000);
        uint256 createGas = g0 - gasleft();
        g0 = gasleft();
        IV3Pool(pool).initialize(TickMath.getSqrtRatioAtTick(0));
        uint256 initGas = g0 - gasleft();

        console2.log("  v4 PoolManager.initialize        :", v4Gas);
        console2.log("  v3 factory.createPool            :", createGas);
        console2.log("  v3 pool.initialize               :", initGas);
        console2.log("  v3 total                         :", createGas + initGas);
        console2.log("  ratio (v3 / v4)                  :", (createGas + initGas) / v4Gas);
        // At the LIVE gas price measured off Arc (eth_gasPrice = 40 gwei) and
        // Arc's gas token being USDC at 18dp, one squat costs:
        console2.log("  one v4 squat, micro-USDC @40 gwei:", (v4Gas * 40e9) / 1e12);
        console2.log("  64 squats,   micro-USDC @40 gwei :", (v4Gas * 64 * 40e9) / 1e12);
    }

    /// @notice WHAT A FUNDED ATTACKER ACTUALLY GETS - the question the report
    ///        priced but did not ask.
    function test_F3_whatTheAttackerAchieves() public {
        bytes32 userSalt = bytes32(uint256(0xDEAD));

        // 1. Enumerate the whole candidate sequence the way the Portal does.
        uint256 seed = uint256(keccak256(abi.encode(creator, userSalt)));
        address[64] memory cand;
        for (uint256 i; i < 64; ++i) {
            cand[i] = _predict(bytes32(seed + i));
        }

        // 2. Squat every one of them, and price it.
        uint256 g0 = gasleft();
        vm.startPrank(attacker);
        for (uint256 i; i < 64; ++i) {
            IV4PoolManager(ArcV4.POOL_MANAGER).initialize(_key(cand[i]), TickMath.getSqrtRatioAtTick(12_000));
        }
        vm.stopPrank();
        uint256 squatGas = g0 - gasleft();
        console2.log("  64 squats, total gas:", squatGas);

        // 3. The launch is denied.
        vm.prank(creator);
        vm.expectRevert(ArgusV4Portal.LaunchGriefed.selector);
        portal.launch(_p(), _m(), userSalt);
        console2.log("  the launch reverts LaunchGriefed");

        // 4. BUT: a different salt, same creator, same block, launches. The
        //    denial is per-sequence and has to be re-bought for every attempt.
        vm.prank(creator);
        address token = portal.launch(_p(), _m(), bytes32(uint256(0xBEEF)));
        assertTrue(token != address(0), "a fresh salt still launches in the same block");
        console2.log("  a fresh salt launches in the SAME block:", token);

        // 5. What did the attacker end up owning? 64 pools for tokens that do
        //    not exist and now never will at those addresses.
        (uint160 sp,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(portal.poolIdFor(cand[0]));
        assertTrue(sp != 0, "the squatted pool exists");
        assertEq(cand[0].code.length, 0, "and there is no token behind it");
        console2.log("  the attacker owns 64 priced pools for addresses with no code");
    }

    /// @notice CAN THE ATTACKER STEER THE ORIENTATION? Squat every candidate on
    ///        one side of the quote asset and the launch is forced to the other.
    function test_F4_theAttackerCanChooseTheLaunchsOrientation() public {
        bytes32 userSalt = bytes32(uint256(0xC0FFEE));
        uint256 seed = uint256(keccak256(abi.encode(creator, userSalt)));

        address natural = portal.predictToken(creator, userSalt);
        bool naturalIs0 = uint160(natural) < uint160(ArgusUnits.USDC);

        uint256 squats;
        vm.startPrank(attacker);
        for (uint256 i; i < 64; ++i) {
            address c = _predict(bytes32(seed + i));
            if ((uint160(c) < uint160(ArgusUnits.USDC)) == naturalIs0) {
                IV4PoolManager(ArcV4.POOL_MANAGER).initialize(_key(c), TickMath.getSqrtRatioAtTick(12_000));
                squats++;
            }
        }
        vm.stopPrank();

        vm.prank(creator);
        (bool ok, bytes memory r) =
            address(portal).call(abi.encodeCall(ArgusV4Portal.launch, (_p(), _m(), userSalt)));
        console2.log("  natural orientation tokenIsToken0:", naturalIs0);
        console2.log("  squats needed to remove it       :", squats);
        if (ok) {
            address token = abi.decode(r, (address));
            (,, bool is0,,) = portal.launches(token);
            console2.log("  forced orientation tokenIsToken0 :", is0);
            assertTrue(is0 != naturalIs0, "the orientation was steered");
        } else {
            console2.log("  the whole sequence was one orientation; launch denied instead");
        }
    }

    function _predict(bytes32 salt) internal view returns (address) {
        return _clonePredict(tokenImpl, salt, address(portal));
    }

    function _clonePredict(address impl, bytes32 salt, address deployer) internal pure returns (address) {
        bytes20 t = bytes20(impl);
        bytes memory bc = abi.encodePacked(
            hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", t, hex"5af43d82803e903d91602b57fd5bf3"
        );
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), deployer, salt, keccak256(bc))))));
    }

    function _p() internal pure returns (V4LaunchParams memory) {
        return V4LaunchParams({name: "F", symbol: "F", totalSupply: 1e27, startFdvUsdc6: 2_500e6});
    }

    function _m() internal pure returns (V4TokenMeta memory) {
        return V4TokenMeta({imageURI: "", website: "", twitter: "", telegram: "", description: ""});
    }
}
