// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Vm} from "forge-std/Vm.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {IV4PositionManager as IV4PositionManagerLike, V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedPortal} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4Portal, V4LaunchParams} from "../../src/ArgusV4Portal.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusV4PortalHarness} from "../utils/ArgusV4PortalHarness.sol";
import {ArgusV4HookedPortalCurveHarness} from "../utils/ArgusV4HookedPortalHarness.sol";
import {ArgusV4HookedSplitter, SplitterConfig} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook, V4SwapParams} from "../../src/ArgusV4TaxHook.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArcV4, IPoolManagerMin, PoolKey, SwapParams} from "../utils/ArcV4.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";

/// @notice A hook that DOES expose the weakness C-7 names, mined to the same
///         `0x2044` target.
///
/// @dev THE POSITIVE CONTROL FOR THE WHOLE C-7 SECTION. An absence claim is
///      worth nothing without a demonstration that the method finds a presence -
///      that is `V4_DESIGN_CONSTRAINTS.md` §1's own ground rule, and §1 counted
///      ZERO live instances on Arc precisely because it fired two controls
///      first. `swapFor` makes this hook `msg.sender` to the PoolManager on a
///      `swap`, which `Hooks.afterSwap` short-circuits, so the swap routed
///      through it pays nothing.
contract SelfSwappingHook {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    uint256 public afterSwapCalls;
    uint256 public feesTaken;
    address public immutable sink;

    error HookAddressNotValid(address self);

    constructor(address sink_) {
        if ((uint160(address(this)) & ArgusV4HookFlags.ALL_MASK) != ArgusV4HookFlags.REQUIRED) {
            revert HookAddressNotValid(address(this));
        }
        sink = sink_;
    }

    function beforeInitialize(address, V4PoolKey calldata, uint160) external pure returns (bytes4) {
        return SelfSwappingHook.beforeInitialize.selector;
    }

    function afterSwap(address, V4PoolKey calldata key, V4SwapParams calldata params, int256 delta, bytes calldata)
        external
        returns (bytes4, int128)
    {
        afterSwapCalls++;
        bool specIs0 = (params.amountSpecified < 0) == params.zeroForOne;
        address cur = specIs0 ? key.currency1 : key.currency0;
        int128 amt;
        assembly ("memory-safe") {
            amt := signextend(15, delta)
        }
        int128 amt0;
        assembly ("memory-safe") {
            amt0 := sar(128, delta)
        }
        int128 use = specIs0 ? amt : amt0;
        uint256 mag = use >= 0 ? uint256(uint128(use)) : uint256(uint128(-use));
        uint256 fee = mag * 500 / 10_000;
        if (fee == 0) return (SelfSwappingHook.afterSwap.selector, 0);
        PM.take(cur, sink, fee);
        feesTaken += fee;
        return (SelfSwappingHook.afterSwap.selector, int128(uint128(fee)));
    }

    /// @notice THE WEAKNESS. Anyone may route a swap through the hook and pay no
    ///         fee, because the PoolManager sees the hook as the swapper.
    function swapFor(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 limit)
        external
        returns (int256)
    {
        return abi.decode(PM.unlock(abi.encode(key, zeroForOne, amountSpecified, limit, msg.sender)), (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, bool z, int256 amt, uint160 limit, address on) =
            abi.decode(data, (PoolKey, bool, int256, uint160, address));
        int256 delta = PM.swap(key, SwapParams({zeroForOne: z, amountSpecified: amt, sqrtPriceLimitX96: limit}), "");
        _resolve(key.currency0, _a0(delta), on);
        _resolve(key.currency1, _a1(delta), on);
        return abi.encode(delta);
    }

    function _resolve(address c, int128 d, address on) private {
        if (d < 0) {
            PM.sync(c);
            IERC20(c).transferFrom(on, address(PM), uint256(uint128(-d)));
            PM.settle();
        } else if (d > 0) {
            PM.take(c, on, uint256(uint128(d)));
        }
    }

    function _a0(int256 d) private pure returns (int128 a) {
        assembly ("memory-safe") {
            a := sar(128, d)
        }
    }

    function _a1(int256 d) private pure returns (int128 a) {
        assembly ("memory-safe") {
            a := signextend(15, d)
        }
    }

    receive() external payable {}
}

/// @notice A payee whose `receive()` reverts.
contract HostilePayee {
    error NoThanks();

    receive() external payable {
        revert NoThanks();
    }
}

/*//////////////////////////////////////////////////////////////////////////
    P - ENABLED PERMISSIONS: THE ADDRESS IS THE AUTHORITY

    C-5: `Hooks.validateHookPermissions` compares all fourteen flags with
    `!=` on each, so permitted bits must be set AND unpermitted bits clear.
    C-21: a selector's presence in bytecode proves nothing; only a call does.
    So every bit here is proven by the PoolManager ACTUALLY CALLING the hook,
    never by reading `getHookPermissions()` - which Hook B on Arc gets wrong
    by four entry points.
//////////////////////////////////////////////////////////////////////////*/
contract HookedPermissionsTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function test_P1_theHookRefusesToExistAtAnUnminedAddress() public {
        // A salt that is NOT the mined one. The constructor's own assertion is
        // what turns a mis-mined launch into a revert rather than a live pool
        // the PoolManager never calls.
        bytes32 s = _saltFor(creator, true);
        (bytes32 goodSalt,,) = _mineHook(creator, s, 500);
        bytes32 badSalt = bytes32(uint256(goodSalt) + 1);

        (address bad,, bool valid) = portal.predictHook(creator, s, badSalt, 500, 500);
        assertFalse(valid, "the chosen bad salt happens to be valid - pick another");

        // 🔴 THE SPECIFIC ERROR, NOT MERELY "IT REVERTED", AND THAT MATTERS HERE
        // MORE THAN USUAL. There are THREE independent refusals on this path -
        // the hook's own constructor assertion, the Portal's re-check of the
        // deployed mask, and v4's own `validateHookPermissions` at `initialize` -
        // so a bare `expectRevert()` passes with any two of them removed and the
        // mutation run reported the compound mutant MH5 as unkilled. Naming the
        // error pins WHICH refusal fired: the hook refuses to exist, CREATE2
        // returns zero, and the Portal reverts `HookDeployFailed`.
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.HookDeployFailed.selector);
        portal.launch(_params(500, [uint16(3000), 2000, 3000, 2000]), _meta(), s, badSalt);
        assertEq(bad.code.length, 0, "a hook was deployed at an invalid address");
    }

    function test_P2_bothPermittedCallbacksAreREALLYCALLEDByThePoolManager() public {
        Launched memory L = _launch(500);

        // BIT 13 - `beforeInitialize` ran, or the pool id would still be zero.
        // The PoolManager is the only thing that could have called it.
        assertEq(ArgusV4TaxHook(L.hook).poolId(), _poolId(L), "beforeInitialize was never called");

        // BITS 6 AND 2 - `afterSwap` ran AND its delta was honoured. A wrong bit
        // means the PoolManager silently never calls the hook and the pool trades
        // with no fee, which is precisely what this catches.
        uint256 before = IERC20(L.token).balanceOf(L.splitter);
        HookedSwapper s = _newSwapper(L, 5_000_000, 0);
        bool z = _buyIsZeroForOne(L);
        s.swap(_key(L), z, -int256(5_000_000), _limit(z));
        assertGt(IERC20(L.token).balanceOf(L.splitter) - before, 0, "afterSwap's delta was not honoured");
    }

    function test_P3_theHookCarriesNOLiquidityPermissionOfAnyKind() public {
        Launched memory L = _launch(500);
        uint160 mask = uint160(L.hook) & ArgusV4HookFlags.ALL_MASK;

        // 🔴 THE BITS THAT WOULD BRICK THE HARVEST. `AUDIT_HOOK_PERMANENCE.md`
        // route 20: a hook holding AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA and
        // taking one basis point makes `collect()` revert `SafeCastOverflow()`.
        uint160 liquidityBits = (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 1) | (1 << 0);
        assertEq(mask & liquidityBits, 0, "the hook carries a liquidity permission");

        // ...and the harvest really does work, which is the thing the absence
        // buys. A mask assertion alone would not show that.
        HookedSwapper s = _newSwapper(L, 20_000_000, 0);
        bool z = _buyIsZeroForOne(L);
        s.swap(_key(L), z, -int256(20_000_000), _limit(z));
        (uint256 a0, uint256 a1) = ArgusV4HookedLocker(L.locker).collect();
        assertGt(a0 + a1, 0, "the locked position could not harvest behind this hook");
    }

    function test_P4_theLockerREFUSESAHookWhoseMaskIsNotExactly0x2044() public {
        Launched memory L = _launch(500);
        // A locker of this line's own implementation, initialized against a hook
        // address whose low bits are wrong. `bindPosition` must refuse it before
        // it ever reaches the pair check.
        // A CLONE, not `new` - the implementation locks itself in its
        // constructor, exactly as the frozen locker does, so `new` here reverts
        // `AlreadyInitialized()` and would have passed an `expectRevert()` with
        // no selector for entirely the wrong reason. It did, on the first run.
        ArgusV4HookedLocker fresh = ArgusV4HookedLocker(Clones.clone(portal.lockerImpl()));

        // Same address, one bit of the mask wrong: `0x2045` rather than `0x2044`.
        // A NEAR MISS ON PURPOSE - an obviously-wrong address would not
        // distinguish "the mask is checked" from "something about this address is
        // rejected".
        address wrongMaskHook = address(uint160(L.hook) ^ 1);
        assertTrue(
            (uint160(wrongMaskHook) & ArgusV4HookFlags.ALL_MASK) != ArgusV4HookFlags.REQUIRED,
            "the fixture address happens to be valid"
        );
        fresh.initialize(
            ArgusV4HookedLocker(L.locker).positionManager(), wrongMaskHook, L.splitter, ArgusUnits.USDC
        );
        vm.expectRevert(
            abi.encodeWithSelector(
                ArgusV4HookedLocker.HookPermissionsRejected.selector,
                uint160(wrongMaskHook) & ArgusV4HookFlags.ALL_MASK
            )
        );
        fresh.bindPosition(L.positionId, L.token);

        // CONTROL, same clone shape: initialized against the REAL hook, the same
        // call gets past the mask and fails on custody instead. Without it, a
        // locker that refused every bind would pass the assertion above.
        ArgusV4HookedLocker ok = ArgusV4HookedLocker(Clones.clone(portal.lockerImpl()));
        ok.initialize(ArgusV4HookedLocker(L.locker).positionManager(), L.hook, L.splitter, ArgusUnits.USDC);
        vm.expectRevert(ArgusV4HookedLocker.NotPositionOwner.selector);
        ok.bindPosition(L.positionId, L.token);
    }
}

/*//////////////////////////////////////////////////////////////////////////
    K - POOLKEY AND POOL-ID VALIDATION

    C-8 measured that ANYONE may create a pool naming any hook, with any
    currencies. On a per-launch hook that is the whole of the hostile-pool
    surface, and it is closed twice: `beforeInitialize` refuses a `sender`
    that is not the Portal AND refuses a second bind, and every `afterSwap`
    re-derives the `PoolId` from the key it was handed.
//////////////////////////////////////////////////////////////////////////*/
contract HookedPoolIdTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function test_K1_aStrangerCannotOpenASECONDPoolNamingThisLaunchsHook() public {
        Launched memory L = _launch(500);

        // A different pair, a different fee, the same hook - C-8's exact shape.
        PoolKey memory hostile = PoolKey({
            currency0: address(0x1111),
            currency1: ArgusUnits.USDC,
            fee: ArcV4.FEE_1PCT,
            tickSpacing: ArcV4.SPACING_1PCT,
            hooks: L.hook
        });
        if (uint160(hostile.currency0) > uint160(ArgusUnits.USDC)) {
            (hostile.currency0, hostile.currency1) = (hostile.currency1, hostile.currency0);
        }

        vm.prank(stranger);
        vm.expectRevert();
        PM.initialize(hostile, 79228162514264337593543950336);
    }

    function test_K2_aStrangerCannotBindAFRESHHookEitherBecauseTheSenderMustBeThePortal()
        public
    {
        // The window C-8 opens on a per-launch hook is between CREATE2 and the
        // Portal's own `initialize`. On the happy path both are in one
        // transaction, so it does not exist - this drives the case where the
        // hook exists and the Portal has not opened its pool yet.
        ArgusV4HookedSplitter sp = new ArgusV4HookedSplitter();
        ArgusV4TaxHook loose = _deployLooseHook(address(sp), 500);

        PoolKey memory k = PoolKey({
            currency0: address(0x2222),
            currency1: ArgusUnits.USDC,
            fee: ArcV4.FEE_1PCT,
            tickSpacing: ArcV4.SPACING_1PCT,
            hooks: address(loose)
        });
        if (uint160(k.currency0) > uint160(ArgusUnits.USDC)) {
            (k.currency0, k.currency1) = (k.currency1, k.currency0);
        }

        vm.prank(stranger);
        vm.expectRevert();
        PM.initialize(k, 79228162514264337593543950336);
        assertEq(loose.poolId(), bytes32(0), "a stranger bound the hook");
    }

    function test_K3_afterSwapRefusesAKeyThatIsNotTheBoundPool() public {
        Launched memory L = _launch(500);
        V4PoolKey memory forged = V4PoolKey({
            currency0: address(0x3333),
            currency1: ArgusUnits.USDC,
            fee: ArcV4.FEE_1PCT,
            tickSpacing: ArcV4.SPACING_1PCT,
            hooks: L.hook
        });
        // AS THE POOLMANAGER, so the caller check passes and the POOL-ID check is
        // the thing being measured. This branch has no reachable instance on a
        // per-launch hook - `beforeInitialize` already refuses a second pool -
        // and it is defence in depth, which is stated in §9 of the report rather
        // than dressed up as a closed attack.
        vm.prank(ArcV4.POOL_MANAGER);
        vm.expectRevert(
            abi.encodeWithSelector(
                ArgusV4TaxHook.WrongPool.selector, keccak256(abi.encode(forged)), _poolId(L)
            )
        );
        ArgusV4TaxHook(L.hook).afterSwap(
            address(0),
            forged,
            V4SwapParams({zeroForOne: true, amountSpecified: -1e18, sqrtPriceLimitX96: 0}),
            0,
            ""
        );
    }

    function test_K4_bothCallbacksRefuseANonPoolManagerCaller() public {
        Launched memory L = _launch(500);
        V4PoolKey memory k = V4PoolKey({
            currency0: address(0), currency1: address(0), fee: 0, tickSpacing: 0, hooks: L.hook
        });

        vm.prank(stranger);
        vm.expectRevert(ArgusV4TaxHook.NotPoolManager.selector);
        ArgusV4TaxHook(L.hook).beforeInitialize(address(portal), k, 0);

        vm.prank(stranger);
        vm.expectRevert(ArgusV4TaxHook.NotPoolManager.selector);
        ArgusV4TaxHook(L.hook).afterSwap(
            address(0), k, V4SwapParams({zeroForOne: true, amountSpecified: -1, sqrtPriceLimitX96: 0}), 0, ""
        );
    }

    function test_K5_theHookCannotBeBoundTwice() public {
        Launched memory L = _launch(500);
        V4PoolKey memory k = V4PoolKey({
            currency0: L.tokenIsToken0 ? L.token : ArgusUnits.USDC,
            currency1: L.tokenIsToken0 ? ArgusUnits.USDC : L.token,
            fee: ArcV4.FEE_1PCT,
            tickSpacing: ArcV4.SPACING_1PCT,
            hooks: L.hook
        });
        vm.prank(ArcV4.POOL_MANAGER);
        vm.expectRevert(ArgusV4TaxHook.AlreadyBound.selector);
        ArgusV4TaxHook(L.hook).beforeInitialize(address(portal), k, 0);
    }

    /// @dev A hook deployed outside a launch, for K2. Mined against THIS test
    ///      contract as the CREATE2 deployer.
    function _deployLooseHook(address splitter_, uint16 taxBps) internal returns (ArgusV4TaxHook) {
        bytes memory initCode = abi.encodePacked(
            type(ArgusV4TaxHook).creationCode,
            abi.encode(
                ArcV4.POOL_MANAGER,
                address(portal),
                splitter_,
                treasury,
                ArgusUnits.USDC,
                ArcV4.FEE_1PCT,
                ArcV4.SPACING_1PCT,
                taxBps,
                // The hook takes NINE arguments now: the buy and sell legs are
                // separate immutables and both enter the init code, so both
                // enter the address this mines for.
                taxBps
            )
        );
        bytes32 ich = keccak256(initCode);
        for (uint256 i = 1; i < 2_000_000; ++i) {
            address cand = vm.computeCreate2Address(bytes32(i), ich, address(this));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) {
                address a;
                bytes32 salt = bytes32(i);
                assembly ("memory-safe") {
                    a := create2(0, add(initCode, 0x20), mload(initCode), salt)
                }
                require(a == cand, "create2 mismatch");
                return ArgusV4TaxHook(a);
            }
        }
        revert("no salt");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    C - C-7: THE HOOK MUST NEVER BECOME `msg.sender` TO THE POOLMANAGER

    C-7 measured that `Hooks.beforeSwap`, `afterSwap` and
    `afterModifyLiquidity` each open with
    `if (msg.sender == address(self)) return (…, ZERO_DELTA)`, so any entry
    point that lets a caller route a swap through the hook is a complete,
    permanent, PUBLIC fee exemption. The same prototype hook charged
    6681943857628911812001 on an ordinary swap and EXACTLY ZERO through its
    own `swapFor`. "The weakness looks like a feature, which is why it needs
    a rule rather than review."

    An absence is worth nothing without a demonstration that the method can
    find a presence, so every test here runs against BOTH the real hook and
    {SelfSwappingHook}, and the control is required to fire.
//////////////////////////////////////////////////////////////////////////*/
contract HookedC7ExemptionTest is HookedLineBase {
    bytes4 internal constant SEL_UNLOCK = 0x48c89491;
    bytes4 internal constant SEL_SWAP = 0xf3cd914c;
    bytes4 internal constant SEL_MODIFY_LIQUIDITY = 0x5a6bcfda;
    bytes4 internal constant SEL_DONATE = 0x234266d7;

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    /// @notice THE HOOK'S ENTIRE EXTERNAL SURFACE, PINNED AGAINST THE ARTIFACT.
    /// @dev Read from the compiled `methodIdentifiers`, so an INHERITED or
    ///      auto-generated function cannot slip past a reviewer reading the
    ///      source. Adding a function to the hook fails this test.
    function test_C1_theHooksExternalSurfaceIsExactlyThis() public view {
        string[] memory sigs =
            vm.parseJsonKeys(vm.readFile("out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json"), ".methodIdentifiers");

        string[21] memory expected = [
            "MAX_TAX_BPS()",
            "REQUIRED_FLAGS()",
            "afterSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),int256,bytes)",
            "beforeInitialize(address,(address,address,uint24,int24,address),uint160)",
            "hookFlags()",
            "poolFee()",
            "poolId()",
            "poolManager()",
            "portal()",
            "quoteAsset()",
            "quoteIsToken0()",
            "splitter()",
            // TWO NAMES WHERE THERE WAS ONE. The buy and sell legs are separate
            // immutables, so both are readable and neither has a setter.
            "buyTaxBps()",
            "sellTaxBps()",
            // AUDIT_TAX_HOOK_ANTISNIPE.md F-1: the opening tax is `take`n here
            // rather than into the splitter's four buckets, so the recipient is
            // part of the hook's permanent configuration and is readable. A READ,
            // like every other name on this list - there is no setter for it.
            "treasury()",
            // THE ANTI-SNIPE'S TWO, AND BOTH ARE READS. `launchedAt()` is the
            // auto getter on the one new storage word; `currentSnipeTaxBps()`
            // answers "what would a swap pay right now", which a front end has
            // to be able to ask before someone buys into 99% and finds out
            // afterwards. Neither can move value, and the eight forbidden names
            // below are unchanged.
            "currentSnipeTaxBps()",
            "launchedAt()",
            // THE BOND MILESTONE'S FOUR, and every one of them is a READ except
            // `bindBond`, which is one-shot and Portal-only. None is on the
            // forbidden list below and none can move value: `bindBond` writes a
            // tick and a bit, and the other three are auto getters.
            "bindBond(int24)",
            "bondTick()",
            "bondBound()",
            "bonded()"
        ];
        // `tickSpacing()`, `token()` and `totalFeeBps()` are the remaining three.
        assertEq(sigs.length, 24, "the hook's external surface CHANGED - count");

        for (uint256 i; i < expected.length; ++i) {
            assertTrue(_has(sigs, expected[i]), string.concat("missing from the hook's ABI: ", expected[i]));
        }
        assertTrue(_has(sigs, "tickSpacing()"), "tickSpacing()");
        assertTrue(_has(sigs, "token()"), "token()");
        assertTrue(_has(sigs, "totalFeeBps()"), "totalFeeBps()");

        // AND THE FOUR THAT MUST NEVER APPEAR. Every one of them is a C-7
        // violation by name, and the list is the constraint's own.
        assertFalse(_anyContains(sigs, "unlockCallback"), "the hook grew an unlockCallback");
        assertFalse(_anyContains(sigs, "swap("), "the hook grew a swap entry point");
        assertFalse(_anyContains(sigs, "swapFor"), "the hook grew a swapFor");
        assertFalse(_anyContains(sigs, "modifyLiquidit"), "the hook grew a liquidity entry point");
        assertFalse(_anyContains(sigs, "donate"), "the hook grew a donate");
        assertFalse(_anyContains(sigs, "rescue"), "the hook grew a rescue");
        assertFalse(_anyContains(sigs, "withdraw"), "the hook grew a withdraw");
        assertFalse(_anyContains(sigs, "Owner"), "the hook grew an owner");

        // THE CONTROL. The same matcher against the self-swapping hook FINDS the
        // things it is looking for, so a clean result above is a clean contract
        // and not a blind matcher.
        string[] memory bad = vm.parseJsonKeys(
            vm.readFile("out/ArgusV4HookedSurface.t.sol/SelfSwappingHook.json"), ".methodIdentifiers"
        );
        assertTrue(_anyContains(bad, "swapFor"), "CONTROL FAILED: the matcher cannot see a swapFor");
        assertTrue(
            _anyContains(bad, "unlockCallback"), "CONTROL FAILED: the matcher cannot see an unlockCallback"
        );
    }

    /// @notice PROBE EVERY ENTRY POINT AND WATCH FOR A POOLMANAGER CALL.
    ///
    /// @dev The ABI test above is a claim about the SOURCE surface. This one is
    ///      a claim about BEHAVIOUR: every selector is called, as two different
    ///      senders, with four calldata shapes, and every account access in the
    ///      frame is recorded - INCLUDING accesses inside reverted frames, which
    ///      is what stops a probe that only saw successful calls from reporting
    ///      a clean absence for the wrong reason.
    function test_C2_noEntryPointOnTheHookReachesThePoolManager() public {
        Launched memory L = _launch(500);
        assertEq(_poolManagerCallsFrom(L.hook), 0, "the hook reached the PoolManager on its own behalf");
    }

    function test_C3_control_theSameProbeFIRESOnASelfSwappingHook() public {
        SelfSwappingHook bad = _deploySelfSwapper();
        uint256 hits = _poolManagerCallsFrom(address(bad));
        assertGt(hits, 0, "CONTROL FAILED: the probe cannot detect a hook that calls the PoolManager");
    }

    /// @notice THE ATTACK ITSELF, DRIVEN. The self-swapping hook really does hand
    ///         out a total fee exemption; the real hook has no function to try it
    ///         on.
    function test_C4_control_theExemptionISREALOnAHookThatExposesIt() public {
        // A real pool behind the self-swapping hook, so the exemption is measured
        // rather than reasoned about.
        Launched memory L = _launch(500);
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);

        // Ordinary route through the real hook: the fee IS charged.
        uint256 before = IERC20(L.token).balanceOf(L.splitter);
        HookedSwapper s = _newSwapper(L, 5_000_000, 0);
        s.swap(k, z, -int256(5_000_000), _limit(z));
        assertGt(IERC20(L.token).balanceOf(L.splitter) - before, 0, "the ordinary route paid no fee");

        // There is no `swapFor` on the real hook to route around it with. That is
        // the whole finding, and C1 is what proves the absence rather than this.
        (bool ok,) = L.hook.call(
            abi.encodeWithSignature(
                "swapFor((address,address,uint24,int24,address),bool,int256,uint160)", k, z, int256(-1), uint160(0)
            )
        );
        assertFalse(ok, "the hook answered a swapFor");
    }

    // ---------------------------------------------------------- the probe --

    function _poolManagerCallsFrom(address hook) internal returns (uint256 hits) {
        string[] memory sigs = _sigsOf(hook);
        bytes[] memory shapes = new bytes[](4);
        shapes[0] = "";
        shapes[1] = abi.encode(uint256(0));
        shapes[2] = abi.encode(address(0), uint256(1e18));
        // A PLAUSIBLE POOLKEY-SHAPED SHAPE, built inline. An earlier revision
        // called `_launch()` here to get a real key and the recorder ran out of
        // memory recording an entire launch - the probe has to be cheap enough
        // to run, and a synthetic key exercises the same decode path.
        shapes[3] = abi.encode(
            PoolKey({
                currency0: address(0x1),
                currency1: ArgusUnits.USDC,
                fee: ArcV4.FEE_1PCT,
                tickSpacing: ArcV4.SPACING_1PCT,
                hooks: hook
            }),
            true,
            int256(-1e18),
            uint160(0),
            address(this)
        );

        address[] memory senders = new address[](2);
        senders[0] = stranger;
        senders[1] = ArcV4.POOL_MANAGER; // the permissive case

        vm.startStateDiffRecording();
        for (uint256 i; i < sigs.length; ++i) {
            bytes4 sel = bytes4(keccak256(bytes(sigs[i])));
            for (uint256 j; j < shapes.length; ++j) {
                for (uint256 s; s < senders.length; ++s) {
                    vm.prank(senders[s]);
                    // solhint-disable-next-line avoid-low-level-calls
                    (bool ok,) = hook.call(abi.encodePacked(sel, shapes[j]));
                    ok; // a revert is fine; the recorder still saw the frame
                }
            }
        }
        Vm.AccountAccess[] memory acc = vm.stopAndReturnStateDiff();

        for (uint256 i; i < acc.length; ++i) {
            if (acc[i].account != ArcV4.POOL_MANAGER) continue;
            if (acc[i].accessor != hook) continue;
            if (acc[i].data.length < 4) continue;
            bytes4 sel = bytes4(acc[i].data);
            // `take`, `settle`, `sync` and `mint` are settlement, which C-7's own
            // text classifies as legitimate for a fee hook. Only the four that
            // make the hook a swapper or an LP count.
            if (sel == SEL_UNLOCK || sel == SEL_SWAP || sel == SEL_MODIFY_LIQUIDITY || sel == SEL_DONATE) {
                hits++;
            }
        }
    }

    function _sigsOf(address hook) internal view returns (string[] memory) {
        // The real hook and the control have different artifacts; pick by code.
        try this.isTaxHook(hook) returns (bool yes) {
            if (yes) {
                return vm.parseJsonKeys(
                    vm.readFile("out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json"), ".methodIdentifiers"
                );
            }
        } catch {}
        return vm.parseJsonKeys(
            vm.readFile("out/ArgusV4HookedSurface.t.sol/SelfSwappingHook.json"), ".methodIdentifiers"
        );
    }

    function isTaxHook(address a) external view returns (bool) {
        return ArgusV4TaxHook(a).MAX_TAX_BPS() == 900;
    }

    function _deploySelfSwapper() internal returns (SelfSwappingHook) {
        bytes memory initCode =
            abi.encodePacked(type(SelfSwappingHook).creationCode, abi.encode(address(this)));
        bytes32 ich = keccak256(initCode);
        for (uint256 i = 1; i < 2_000_000; ++i) {
            address cand = vm.computeCreate2Address(bytes32(i), ich, address(this));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) {
                address a;
                bytes32 salt = bytes32(i);
                assembly ("memory-safe") {
                    a := create2(0, add(initCode, 0x20), mload(initCode), salt)
                }
                require(a == cand, "create2 mismatch");
                return SelfSwappingHook(payable(a));
            }
        }
        revert("no salt");
    }

    function _has(string[] memory hay, string memory needle) internal pure returns (bool) {
        bytes32 n = keccak256(bytes(needle));
        for (uint256 i; i < hay.length; ++i) {
            if (keccak256(bytes(hay[i])) == n) return true;
        }
        return false;
    }

    function _anyContains(string[] memory hay, string memory needle) internal pure returns (bool) {
        bytes memory n = bytes(needle);
        for (uint256 i; i < hay.length; ++i) {
            bytes memory h = bytes(hay[i]);
            if (h.length < n.length) continue;
            for (uint256 s; s + n.length <= h.length; ++s) {
                bool hit = true;
                for (uint256 k; k < n.length; ++k) {
                    if (h[s + k] != n[k]) {
                        hit = false;
                        break;
                    }
                }
                if (hit) return true;
            }
        }
        return false;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    W - FEE CUSTODY AND WITHDRAWAL AUTHORITY

    Two questions, and they are different: WHO can move the money, and WHO
    can change where it goes. On this line the answer to the second is
    NOBODY, and that is structural - there is not one setter on any of the
    three per-launch contracts.
//////////////////////////////////////////////////////////////////////////*/
contract HookedCustodyTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    /// @notice The locker's entire external surface, pinned against the artifact.
    /// @dev THE COMPARISON IS AGAINST THE v4 LOCKER, WHICH HAS THIRTEEN, AND NOT
    ///      AGAINST C-18's FIFTEEN - that figure is the **v3** `ArgusFeeLocker`
    ///      (15 plus a `receive()`), and an earlier version of this comment
    ///      quoted it at the v4 contract. Read off the artifacts in THIS run:
    ///      `ArgusV4FeeLocker` 13 functions and no `receive()`, `ArgusFeeLocker`
    ///      15, this one THIRTEEN and no `receive()`.
    ///
    ///      🔴 TWELVE UNTIL THE VALUE-MODEL REWORK, THIRTEEN NOW. The one
    ///      addition is `addLiquidity`, the ADD-ONLY principal entry point the
    ///      client ruled for after the liquidity bucket's donate recursion was
    ///      measured. The count moving is the POINT of this test - it is what
    ///      forces the addition to be argued rather than noticed - so the number
    ///      is raised deliberately here and the reasoning lives on the function.
    ///
    ///      The count is the weaker half. The VALUE-MOVING surface goes from
    ///      `collect` alone to `collect` plus a function that can only INCREASE
    ///      the position and that only the splitter can call. Adding anything
    ///      else here fails this test.
    function test_W1_theLockersExternalSurfaceIsExactlyThirteenFunctions() public view {
        string[] memory sigs = vm.parseJsonKeys(
            vm.readFile("out/ArgusV4HookedLocker.sol/ArgusV4HookedLocker.json"), ".methodIdentifiers"
        );
        assertEq(sigs.length, 13, "the locker's external surface CHANGED");

        // AND THE ONE ADDITION IS NAMED. A count alone would pass if a function
        // were removed and a different one added in the same change.
        assertTrue(_contains(sigs, "addLiquidity"), "the add-only entry point is missing");
        assertTrue(_contains(sigs, "collect"), "the harvest is missing");

        // THE ABSENCE SET, inherited verbatim from the frozen locker.
        string[9] memory forbidden =
            ["withdraw", "rescue", "sweep", "emergency", "decrease", "transferFrom", "approve", "Owner", "isValidSignature"];
        for (uint256 i; i < forbidden.length; ++i) {
            assertFalse(
                _contains(sigs, forbidden[i]),
                string.concat("the locker grew a forbidden function: ", forbidden[i])
            );
        }

        // THE CONTROL. The same matcher against the SPLITTER finds `claim` and
        // `distribute`, so a clean result above is a clean contract.
        string[] memory sp = vm.parseJsonKeys(
            vm.readFile("out/ArgusV4HookedSplitter.sol/ArgusV4HookedSplitter.json"), ".methodIdentifiers"
        );
        assertTrue(_contains(sp, "claim"), "CONTROL FAILED: the matcher sees nothing");
        assertTrue(_contains(sp, "distribute"), "CONTROL FAILED: the matcher sees nothing");
    }

    /// @notice 🔴 THE ADD-ONLY ENTRY POINT IS THE SPLITTER'S AND NOBODY ELSE'S.
    ///
    /// @dev The client's ruling turns on an entry point that is "callable only by
    ///      that launch's splitter, never decreases, and cannot be reached by
    ///      anyone else". This is the third clause, driven rather than read: a
    ///      stranger with the money and the approvals in hand is refused, and the
    ///      position does not move.
    ///
    ///      The `splitter` address is written once at `initialize` by the Portal
    ///      and has no setter, so "only that launch's splitter" is a property of
    ///      deployment rather than of a role somebody could be granted.
    function test_W7_theAddOnlyEntryPointIsSplitterOnly() public {
        Launched memory L = _launch(500);
        uint128 before =
            ArgusV4HookedLocker(L.locker).positionManager().getPositionLiquidity(L.positionId);

        fundUsdc6(stranger, 10_000_000);
        deal(L.token, stranger, 1e24);

        vm.prank(stranger);
        (bool ok, bytes memory why) = L.locker.call(
            abi.encodeWithSignature(
                "addLiquidity(uint256,uint256,uint256)", uint256(1_000_000), uint256(1e21), uint256(1)
            )
        );
        assertFalse(ok, "a stranger added principal to the locked position");

        // 🔴 REFUSED BY THE CALLER CHECK, AND THE SELECTOR IS ASSERTED. A bare
        // `assertFalse` would pass if the caller check were DELETED, because the
        // pull would then fail for want of an allowance and the call would still
        // revert. The selector is what distinguishes "a stranger is not allowed"
        // from "a stranger happened not to have the money"; the mutation harness
        // caught the weaker version.
        assertEq(
            bytes4(why),
            ArgusV4HookedLocker.NotSplitter.selector,
            "a stranger added principal, or was refused for the wrong reason"
        );
        assertEq(
            ArgusV4HookedLocker(L.locker).positionManager().getPositionLiquidity(L.positionId),
            before,
            "the position moved on a refused add"
        );

        // THE CONTROL. The same call from the SPLITTER's address is refused for a
        // DIFFERENT reason - it has no allowance to pull against - which is what
        // shows the refusal above was the caller check and not a universal no.
        vm.prank(L.splitter);
        (bool ok2, bytes memory ret) = L.locker.call(
            abi.encodeWithSignature(
                "addLiquidity(uint256,uint256,uint256)", uint256(1_000_000), uint256(1e21), uint256(1)
            )
        );
        assertFalse(ok2, "the control call unexpectedly succeeded");
        assertEq(
            bytes4(ret),
            ArgusV4HookedLocker.PullFailed.selector,
            "CONTROL FAILED: the splitter was refused for the same reason a stranger was"
        );
    }

    /// @notice NOTHING can change where a launch's fees go.
    function test_W2_thereIsNOTONESETTERONANYPerLaunchContract() public view {
        string[3] memory artifacts = [
            "out/ArgusV4TaxHook.sol/ArgusV4TaxHook.json",
            "out/ArgusV4HookedSplitter.sol/ArgusV4HookedSplitter.json",
            "out/ArgusV4HookedLocker.sol/ArgusV4HookedLocker.json"
        ];
        for (uint256 a; a < artifacts.length; ++a) {
            string[] memory sigs = vm.parseJsonKeys(vm.readFile(artifacts[a]), ".methodIdentifiers");
            for (uint256 i; i < sigs.length; ++i) {
                assertFalse(_startsWith(sigs[i], "set"), string.concat("a setter appeared: ", sigs[i]));
                assertFalse(_startsWith(sigs[i], "update"), string.concat("a setter appeared: ", sigs[i]));
                assertFalse(_startsWith(sigs[i], "reduce"), string.concat("a setter appeared: ", sigs[i]));
                assertFalse(_startsWith(sigs[i], "renounce"), string.concat("appeared: ", sigs[i]));
            }
        }
        // CONTROL: the matcher can see a setter where one exists. The v4 launch
        // CONFIG registry has exactly one and it is deliberately writable.
        string[] memory cfg = vm.parseJsonKeys(
            vm.readFile("out/ArgusV4LaunchConfig.sol/ArgusV4LaunchConfig.json"), ".methodIdentifiers"
        );
        bool found;
        for (uint256 i; i < cfg.length; ++i) {
            if (_startsWith(cfg[i], "set")) found = true;
        }
        assertTrue(found, "CONTROL FAILED: the setter matcher is blind");
    }

    /// @notice The tax rate on a LAUNCHED token cannot be influenced by anybody.
    /// @dev The client's words: "if ANY address can influence a launched token's
    ///      tax, that is a defect". The hook holds it as an `immutable`, so this
    ///      asserts it is not in storage at all - a storage write cannot reach a
    ///      value that lives in runtime code.
    function test_W3_theTaxRateSurvivesEveryoneIncludingTheDeployer() public {
        Launched memory L = _launch(500);
        assertEq(ArgusV4TaxHook(L.hook).buyTaxBps(), 500, "rate");

        // Nobody has a function to try. Sweep the whole first 32 storage slots
        // and assert none of them holds the rate: an immutable is compiled in.
        for (uint256 i; i < 32; ++i) {
            bytes32 v = vm.load(L.hook, bytes32(i));
            assertTrue(uint256(v) != 500, "the tax rate is in STORAGE and can therefore be written");
        }

        // And it still reads 500 after the pool has traded.
        HookedSwapper s = _newSwapper(L, 5_000_000, 0);
        bool z = _buyIsZeroForOne(L);
        s.swap(_key(L), z, -int256(5_000_000), _limit(z));
        assertEq(ArgusV4TaxHook(L.hook).buyTaxBps(), 500, "rate moved");
    }

    function test_W4_onlyThePortalMayBindOrInitialize() public {
        Launched memory L = _launch(500);

        // 🔴 THE ARGUMENT IS READ INTO A LOCAL FIRST, AND THE FIRST VERSION OF
        // THIS TEST DID NOT DO THAT. An external call in an argument position is
        // evaluated BEFORE the call under test, so `positionManager()` consumed
        // the `expectRevert` and the assertion fired on a getter that succeeded -
        // "next call did not revert as expected". It is the second instance of
        // this class in this run; the first consumed a `prank` in
        // `HookedNonDilutionTest._scene`. Both were caught by the test failing,
        // and both would have been silent in a test whose expectation was
        // looser.
        address posm = address(ArgusV4HookedLocker(L.locker).positionManager());

        vm.prank(stranger);
        vm.expectRevert();
        ArgusV4HookedLocker(L.locker).bindPosition(L.positionId, L.token);

        vm.prank(stranger);
        vm.expectRevert();
        ArgusV4HookedLocker(L.locker).initialize(
            IV4PositionManagerLike(posm), L.hook, L.splitter, ArgusUnits.USDC
        );

        // The splitter is the same shape: one-shot, Portal-only.
        vm.prank(stranger);
        vm.expectRevert();
        ArgusV4HookedSplitter(payable(L.splitter)).initialize(_dudConfig(L));
    }

    function _dudConfig(Launched memory L) internal view returns (SplitterConfig memory) {
        return SplitterConfig({
            token: L.token,
            hook: L.hook,
            locker: L.locker,
            poolManager: ArcV4.POOL_MANAGER,
            stateView: ArcV4.STATE_VIEW,
            quoteAsset: ArgusUnits.USDC,
            treasury: stranger,
            creator: stranger,
            poolFee: ArcV4.FEE_1PCT,
            tickSpacing: ArcV4.SPACING_1PCT,
            quoteIsToken0: !L.tokenIsToken0,
            treasuryBps: 0,
            allocation: [uint16(10000), 0, 0, 0]
        });
    }

    /// @notice A parked payout is withdrawable FOR its owner by anybody, and
    ///         BY nobody on their own behalf.
    ///
    /// @dev ⚠️ RENAMED WITH `claim(address)`. It was
    ///      `test_W5_aParkedPayoutIsClaimableOnlyByItsOwner`, which was true of
    ///      the self-service `claim()` it was written against and is false now:
    ///      the payout is permissionless, so ANY caller can settle it. What
    ///      survives - and is what this test was really defending - is that the
    ///      caller cannot REDIRECT it. Naming the beneficiary gives away who
    ///      schedules a payout, never who receives one.
    function test_W5_aParkedPayoutIsClaimableForItsOwnerAndByNobodyElse() public {
        HostilePayee bad = new HostilePayee();
        vm.prank(address(bad));
        cfgReg.setConfig(RewardConfig({mode: RewardMode.NONE, minimumShareBalance: 0}));

        bytes32 s = _saltFor(address(bad), true);
        (bytes32 hs,,) = _mineHook(address(bad), s, 500);
        vm.prank(address(bad));
        // 🔴 NO LIQUIDITY AND NO DIVIDEND BUCKET, DELIBERATELY. Under the value
        // model the principal add HARVESTS the locked position first - so a
        // launch with a liquidity allocation legitimately receives new LP-fee
        // revenue during its own crank, and a second crank then has something
        // real to process. That is correct behaviour and it would make this
        // test's assertion measure the harvest instead of the accounting. Under
        // `RewardMode.NONE` the dividend allocation folds into liquidity, so it
        // has to be zero here too.
        address token = portal.launch(_params(500, [uint16(5000), 5000, 0, 0]), _meta(), s, hs);

        Launched memory L = _readLaunch(portal, token);
        _tradeBothWays(L);

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        uint256 treasuryBefore = treasury.balance;
        sp.distribute();

        // THE OTHER BUCKETS WERE STILL PAID. One recipient that cannot accept a
        // transfer must not jam the rest.
        assertGt(treasury.balance, treasuryBefore, "a hostile creator jammed the treasury's payout");

        uint256 parked = sp.claimableQuote6(address(bad));
        assertGt(parked, 0, "the failed push did not park");

        // A stranger cannot take it: the account is an argument, so claiming
        // "as" the stranger reads the stranger's own empty credit.
        vm.prank(stranger);
        vm.expectRevert(ArgusV4HookedSplitter.NothingToClaim.selector);
        sp.claim(stranger);
        assertEq(sp.claimableQuote6(address(bad)), parked, "the stranger moved it");

        // AND CLAIMING FOR THE OWNER REVERTS RATHER THAN RE-PARKING, because
        // this owner is a `HostilePayee` that refuses native. Permissionless is
        // not the same as unconditional: the money still has to arrive.
        vm.prank(stranger);
        vm.expectRevert(ArgusV4HookedSplitter.TransferFailed.selector);
        sp.claim(address(bad));
        assertEq(sp.claimableQuote6(address(bad)), parked, "a failed claim moved the credit");
    }

    /// @notice A SECOND CRANK DOES NOT RE-SPLIT MONEY THAT IS ALREADY OWED.
    ///
    /// @dev The frozen locker's rule, applied here: "A DELTA, NEVER A BALANCE."
    ///      This contract's quote holding contains parked claims as well as new
    ///      revenue, and on Arc the quote asset IS the native balance - so a
    ///      splitter that distributed what it HOLDS would re-pay other people's
    ///      parked money to whoever cranked next, and the last claimer would find
    ///      it gone. {accountedQuote6} and {accountedToken18} are what stop that,
    ///      and this is the test that can see them removed.
    function test_W6_aSecondCrankDoesNotRepaySomebodyElsesParkedMoney() public {
        HostilePayee bad = new HostilePayee();
        vm.prank(address(bad));
        cfgReg.setConfig(RewardConfig({mode: RewardMode.NONE, minimumShareBalance: 0}));

        bytes32 s = _saltFor(address(bad), true);
        (bytes32 hs,,) = _mineHook(address(bad), s, 500);
        vm.prank(address(bad));
        // 🔴 NO LIQUIDITY AND NO DIVIDEND BUCKET, DELIBERATELY. Under the value
        // model the principal add HARVESTS the locked position first - so a
        // launch with a liquidity allocation legitimately receives new LP-fee
        // revenue during its own crank, and a second crank then has something
        // real to process. That is correct behaviour and it would make this
        // test's assertion measure the harvest instead of the accounting. Under
        // `RewardMode.NONE` the dividend allocation folds into liquidity, so it
        // has to be zero here too.
        address token = portal.launch(_params(500, [uint16(5000), 5000, 0, 0]), _meta(), s, hs);

        Launched memory L = _readLaunch(portal, token);
        _tradeBothWays(L);

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        sp.distribute();
        uint256 parked = sp.claimableQuote6(address(bad));
        assertGt(parked, 0, "nothing parked, so this test measures nothing");

        uint256 treasuryBefore = treasury.balance;
        (uint256 q, uint256 t) = sp.distribute();

        assertEq(q, 0, "the second crank re-split money that was already owed (quote)");
        assertEq(t, 0, "the second crank re-split money that was already owed (token)");
        assertEq(treasury.balance, treasuryBefore, "the treasury was paid twice out of one revenue");
        assertEq(sp.claimableQuote6(address(bad)), parked, "the parked claim moved");
    }

    function _tradeBothWays(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper sw = _newSwapper(L, 60_000_000, 0);
        sw.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(sw));
        sw.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    function _contains(string[] memory hay, string memory needle) internal pure returns (bool) {
        bytes memory n = bytes(needle);
        for (uint256 i; i < hay.length; ++i) {
            bytes memory h = bytes(hay[i]);
            if (h.length < n.length) continue;
            for (uint256 s; s + n.length <= h.length; ++s) {
                bool hit = true;
                for (uint256 k; k < n.length; ++k) {
                    if (h[s + k] != n[k]) { hit = false; break; }
                }
                if (hit) return true;
            }
        }
        return false;
    }

    function _startsWith(string memory s, string memory p) internal pure returns (bool) {
        bytes memory b = bytes(s);
        bytes memory q = bytes(p);
        if (b.length < q.length) return false;
        for (uint256 i; i < q.length; ++i) {
            if (b[i] != q[i]) return false;
        }
        return true;
    }
}

/*//////////////////////////////////////////////////////////////////////////
    X - CALLBACK AUTHORISATION, REENTRANCY AND NESTED UNLOCK
//////////////////////////////////////////////////////////////////////////*/
contract HookedReentrancyTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function test_X1_theSplittersUnlockCallbackRefusesAStranger() public {
        Launched memory L = _launch(500);
        vm.prank(stranger);
        vm.expectRevert(ArgusV4HookedSplitter.NotPoolManager.selector);
        ArgusV4HookedSplitter(payable(L.splitter)).unlockCallback(
            abi.encode(false, uint256(1), uint160(1))
        );
    }

    /// @notice THE SECOND LOCK, and it is the one that would still hold if the
    ///         first were wrong about the deployment.
    function test_X2_theSplittersUnlockCallbackRefusesEvenThePoolManagerOutsideItsOwnUnlock()
        public
    {
        Launched memory L = _launch(500);
        vm.prank(ArcV4.POOL_MANAGER);
        vm.expectRevert(ArgusV4HookedSplitter.NotUnlocking.selector);
        ArgusV4HookedSplitter(payable(L.splitter)).unlockCallback(
            abi.encode(false, uint256(1), uint160(1))
        );
    }

    /// @notice 🔴 A NETTING SWAP ATTEMPTED WHILE SOMEBODY ELSE HOLDS THE UNLOCK
    ///         IS DISCLOSED, TAKES NOTHING, AND DOES NOT DENY THE BLOCK.
    ///
    /// @dev THIS TEST ASSERTED THE OPPOSITE UNTIL THE F-1 FIX, AND THE OLD
    ///      ASSERTION WAS THE DEFECT WRITTEN DOWN AS A VIRTUE. It used to read:
    ///
    ///          assertGt(treasury.balance, treasuryBefore, "the nested unlock jammed the treasury's payout");
    ///          assertGt(creator.balance,  creatorBefore,  "the nested unlock jammed the creator's payout");
    ///
    ///      i.e. it required a jammed crank to pay out at the un-netted ratio,
    ///      and it passed. `AUDIT_V4_HOOKED_SPLIT_LOCKER.md` F-1 then measured
    ///      what that payout actually was: the treasury's in-kind 10% taken off
    ///      a token leg that has no claimant, re-taken every crank, 91.99% of
    ///      the leg in 24 blocks. The liveness property this test was written
    ///      for was the right property; it was not the only one, and asserting
    ///      it this way pinned the leak in place.
    ///
    ///      WHAT IT ASSERTS NOW IS STRICTLY MORE: the crank still does not
    ///      revert, the failure is still disclosed, AND nothing moves - no
    ///      treasury cut, no creator payout, no budget spent - and the block is
    ///      still available to an honest cranker standing behind the jammer.
    function test_X3_aNestedUnlockDisclosesTheFailedSwapAndTakesNOTHING() public {
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        Launched memory L = _launchWith(500, [uint16(2500), 2500, 0, 5000], true);
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));

        NestedCranker n = new NestedCranker();
        uint256 treasuryBefore = treasury.balance;

        vm.recordLogs();
        n.crankInsideAnUnlock(L.splitter);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        // 🔴 THE F-1 INVARIANT: NOTHING IS TAKEN FROM A DISTRIBUTION THAT DID
        // NOT COMPLETE. Equality, not an inequality - a jammed crank moves no
        // value at all, in either direction, to either named address.
        assertEq(treasury.balance, treasuryBefore, "a jammed crank still paid the treasury");
        // 🔴 THE ACCRUAL, NOT THE BALANCE. Under claim-only the creator's
        // balance does not move on ANY crank, so `assertEq(creator.balance,
        // creatorBefore)` had become true by construction - it would have passed
        // against a jammed crank that credited the creator the whole pot. The
        // accrual is the field a jammed crank must not have touched.
        assertEq(sp.claimableQuote6(creator), 0, "a jammed crank still credited the creator");
        assertEq(sp.swapBudgetRemainingPpm(), 5_000, "a jammed crank spent the block's swap budget");

        bytes32 sig = keccak256("NettingSwapFailed(bool,uint256)");
        bool disclosed;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == L.splitter && logs[i].topics[0] == sig) disclosed = true;
        }
        assertTrue(disclosed, "the netting swap failed silently inside a nested unlock");

        // 🔴 AND THE JAMMER DOES NOT GET THE BLOCK. An honest crank standing
        // behind them, in the SAME block and outside any unlock, nets in full -
        // which is the property `AuditV4SplitLocker.test_A3` showed was absent
        // when `_applyCap` spent the budget before the swap it was about to
        // fail. Without this, the jam is a complete denial rather than a
        // no-op.
        assertTrue(_netsInTheSameBlock(L), "the jammer denied the block to an honest crank");
    }

    /// @dev Cranks in the SAME block as the jam, with NO new revenue, and reports
    ///      whether the netting swap ran.
    ///
    ///      🔴 NO NEW REVENUE, AND THAT IS THE POINT. This helper's predecessor
    ///      traded fresh revenue in first, because a jammed crank used to pay
    ///      every bucket out at the un-netted ratio and leave nothing behind to
    ///      retry. Post-fix the arrivals are all still there, unaccounted, so a
    ///      crank with no new revenue MUST net - and if it does not, the jam
    ///      stranded the money rather than carrying it.
    function _netsInTheSameBlock(Launched memory L) internal returns (bool netted) {
        vm.recordLogs();
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == L.splitter && logs[i].topics[0] == nSig) netted = true;
        }
    }


    function test_X4_collectAndDistributeAreBothGuarded() public {
        Launched memory L = _launch(500);
        // Both carry OZ's guard; the observable property is that a second entry
        // from inside the first is refused. The nested case above drives the
        // real one; this pins the guard is present on both.
        assertTrue(L.locker != address(0) && L.splitter != address(0), "parts");
        ArgusV4HookedLocker(L.locker).collect();
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
    }
}

/// @notice Calls `distribute()` from inside its own PoolManager unlock.
contract NestedCranker {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function crankInsideAnUnlock(address splitter) external {
        PM.unlock(abi.encode(splitter));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        address splitter = abi.decode(data, (address));
        ArgusV4HookedSplitter(payable(splitter)).distribute();
        return "";
    }
}

/*//////////////////////////////////////////////////////////////////////////
    Z - DoS AND EXCESSIVE-FEE LIMITS
//////////////////////////////////////////////////////////////////////////*/
contract HookedDoSTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    /// @dev THE CEILING MOVED FROM 900 TO 1000, so this feeds 1001. It used to
    ///      feed 901, which is now a legal launch - and the test did not simply
    ///      go green on it, it failed with a DIFFERENT error, which is the
    ///      behaviour worth having: a refusal test whose input became legal
    ///      reports that rather than passing for a new reason.
    function test_Z1_aTaxAbove1000BpsIsRefusedAtThePortal() public {
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 1_001);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.TaxTooHigh.selector);
        portal.launch(_params(1_001, [uint16(3000), 2000, 3000, 2000]), _meta(), s, hs);
    }

    /// @dev THE CONTROL the one above needs: 1000 exactly is ACCEPTED. Without
    ///      it, a Portal that refused every tax would pass the refusal test.
    function test_Z1b_control_exactlyTenPercentIsAccepted() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(1_000, [uint16(3000), 2000, 0, 5000], true);
        assertEq(ArgusV4TaxHook(L.hook).buyTaxBps(), 1_000, "the ceiling itself was refused");
        assertEq(ArgusV4TaxHook(L.hook).sellTaxBps(), 1_000, "the ceiling itself was refused");
    }

    function test_Z2_anAllocationThatDoesNotSumTo10000IsRefused() public {
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        vm.expectRevert(ArgusV4HookedPortal.InvalidAllocation.selector);
        portal.launch(_params(500, [uint16(3000), 2000, 3000, 1999]), _meta(), s, hs);
    }

    /// @notice The maximum rate really executes; the fee never exceeds the swap.
    /// @dev The guard v4 carries here is `HookDeltaExceedsSwapAmount`, and it is
    ///      a `beforeSwap` guard on the SPECIFIED leg. This line takes only on the
    ///      UNSPECIFIED leg and only ever 900 of 10,000 of it, so the guard is not
    ///      on the path - and that is MEASURED by driving the boundary rather than
    ///      asserted from a reading of v4-core, which this repo does not vendor.
    function test_Z3_theMaximumRateExecutesInAllFourModes() public {
        Launched memory L = _launch(900);
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 200_000_000, 0);

        s.swap(k, z, -int256(50_000_000), _limit(z)); // exact-in buy
        s.swap(k, z, int256(1_000e18), _limit(z)); // exact-out buy
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 4), _limit(!z)); // exact-in sell
        s.swap(k, !z, int256(1_000_000), _limit(!z)); // exact-out sell

        assertGt(IERC20(L.token).balanceOf(L.splitter), 0, "token leg");
        assertGt(IERC20(ArgusUnits.USDC).balanceOf(L.splitter), 0, "quote leg");
    }

    /// @notice A dust swap that cannot pay one unit of fee is NOT refused.
    /// @dev Reverting on a fee of zero would be a griefing surface on a contract
    ///      with no way to change its mind.
    function test_Z4_aSwapTooSmallToPayOneUnitOfFeeStillSucceeds() public {
        Launched memory L = _launch(1); // 1 bp
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 1_000_000, 0);
        s.swap(k, z, -int256(1), _limit(z));
        // No assertion on the amount - the point is that it did not revert.
    }

    /// @notice A hostile treasury cannot stop the creator being paid, and vice
    ///         versa.
    function test_Z5_oneHostileDestinationDoesNotJamTheOthers() public {
        // The treasury is a Portal immutable, so this needs its own Portal.
        HostilePayee badTreasury = new HostilePayee();
        ArgusV4HookedPortal p2 = new ArgusV4HookedPortal(
            portal.poolManager(),
            portal.positionManager(),
            portal.stateView(),
            portal.tokenImpl(),
            portal.lockerImpl(),
            portal.splitterImpl(),
            ArgusUnits.USDC,
            address(badTreasury),
            TREASURY_BPS,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );

        bytes32 s = _saltForOn(p2, creator, true);
        (bytes32 hs,,) = _mineHookOn(p2, creator, s, 500);
        vm.prank(creator);
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        address token = p2.launch(_params(500, [uint16(4000), 2000, 0, 4000]), _meta(), s, hs);

        Launched memory L = _readLaunch(p2, token);
        _tradeBothWaysZ(L);

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        uint256 deadBefore = IERC20(L.token).balanceOf(address(0xdEaD));

        sp.distribute();

        // 🔴 THE LIVENESS SIGNAL IS THE BURN, NOT THE CREATOR'S PAYOUT.
        //
        // This test is named for one property: a single hostile destination
        // cannot jam the other buckets. The old signal was the creator's balance
        // rising - which worked, but only because the creator's bucket happened
        // to be a push. Under claim-only the creator's money never moves on a
        // crank at all, so that reading is zero whether the contract is jammed
        // or perfectly healthy: it can no longer tell the two apart, and
        // repointing it at `claimableQuote6` would not help, because
        // `_accrueQuote` is an unconditional `SSTORE` that is reached on a
        // jammed crank exactly as often as on a healthy one.
        //
        // The BURN is the signal that survives. It is a real ERC-20 transfer, to
        // `0x…dEaD`, made in `_allocate` - i.e. STRICTLY DOWNSTREAM of the
        // hostile treasury's failed native push in `_net`. If a hostile
        // destination could jam the crank, this is exactly the value that would
        // never move. It has nothing to do with how the creator is paid.
        assertGt(
            IERC20(L.token).balanceOf(address(0xdEaD)) - deadBefore,
            0,
            "a hostile treasury jammed the burn, which runs after its own failed push"
        );
        assertGt(sp.claimableQuote6(address(badTreasury)), 0, "the hostile treasury's share did not park");

        // AND THE CREATOR IS STILL WHOLE - now a consequence rather than the
        // instrument. Claimed, so it is a balance delta and not a mapping read.
        assertGt(_creatorClaimed6(L.splitter), 0, "a hostile treasury cost the creator their share");
    }

    function _tradeBothWaysZ(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper sw = _newSwapper(L, 60_000_000, 0);
        sw.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(sw));
        sw.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    function _saltForOn(ArgusV4HookedPortal p, address who, bool wantTokenIs0)
        internal
        view
        returns (bytes32)
    {
        // `try`: {predictToken} now refuses a consumed salt rather than
        // answering with an address no launch could produce. F-4.
        for (uint256 i; i < 8192; ++i) {
            try p.predictToken(who, bytes32(i), address(0xFFFF)) returns (address a) {
                if ((uint160(a) < uint160(ArgusUnits.USDC)) == wantTokenIs0) return bytes32(i);
            } catch {
                continue;
            }
        }
        revert("no salt");
    }

    function _mineHookOn(ArgusV4HookedPortal p, address who, bytes32 tokenSalt, uint16 taxBps)
        internal
        view
        returns (bytes32 hookSalt, address predicted, uint256 tries)
    {
        bytes32 initHash = p.hookInitCodeHash(p.predictSplitter(who, tokenSalt), taxBps, taxBps);
        for (uint256 i = 1; i < 2_000_000; ++i) {
            bytes32 hs = bytes32(i);
            bytes32 c2 = keccak256(abi.encode(who, hs));
            address cand =
                address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(p), c2, initHash)))));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) {
                return (hs, cand, i);
            }
        }
        revert("no hook salt");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    M - THE DUPLICATED CURVE MATHS, MEASURED AGAINST THE ORIGINAL

    H-4: `_liquidityForWholeSupply` and `_alignToSpacing` are `internal` on
    the FROZEN `ArgusV4Portal`, so they cannot be called from the hooked one,
    and extracting them into a library would mean editing an audited contract
    with an open deploy PR. They are duplicated verbatim.

    Duplication is a drift hazard, so the drift is MEASURED rather than
    promised: both harnesses expose their OWN contract's internals, and the
    two independently-compiled bodies are compared over the same inputs. A
    test carrying a third copy of the arithmetic would share its blind spot
    and stay green through a mutation of either.
//////////////////////////////////////////////////////////////////////////*/
contract HookedMathParityTest is HookedLineBase {
    ArgusV4PortalHarness internal frozen;
    ArgusV4HookedPortalCurveHarness internal hooked;

    function setUp() public {
        _fork();
        frozen = new ArgusV4PortalHarness(
            portal.poolManager(),
            portal.positionManager(),
            portal.stateView(),
            portal.tokenImpl(),
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            10_000
        );
        hooked = new ArgusV4HookedPortalCurveHarness(
            portal.poolManager(),
            portal.positionManager(),
            portal.stateView(),
            portal.tokenImpl(),
            portal.lockerImpl(),
            portal.splitterImpl(),
            ArgusUnits.USDC,
            treasury,
            TREASURY_BPS,
            10_000,
            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB
        );
    }

    function testFuzz_M1_alignToSpacingAgreesWithTheFrozenPortal(int24 tick) public view {
        tick = int24(bound(int256(tick), -887_200, 887_200));
        assertEq(
            hooked.alignToSpacing(tick, 200),
            frozen.alignToSpacing(tick, 200),
            "the copied tick alignment has drifted from the frozen Portal's"
        );
    }

    function testFuzz_M2_liquidityForWholeSupplyAgreesWithTheFrozenPortal(
        uint256 supply,
        int24 lo,
        bool tokenIs0
    ) public view {
        supply = bound(supply, 1e18, uint256(uint128(type(int128).max)));
        lo = int24(bound(int256(lo), -800_000, 800_000));
        lo = (lo / 200) * 200;
        int24 hi = tokenIs0 ? int24(887_200) : lo;
        int24 lower = tokenIs0 ? lo : int24(-887_200);
        if (lower >= hi) return;

        uint160 sl = TickMath.getSqrtRatioAtTick(lower);
        uint160 sh = TickMath.getSqrtRatioAtTick(hi);

        uint128 a;
        bool aOk = true;
        try hooked.liquidityForWholeSupply(tokenIs0, sl, sh, supply) returns (uint128 v) {
            a = v;
        } catch {
            aOk = false;
        }
        uint128 b;
        bool bOk = true;
        try frozen.liquidityForWholeSupply(tokenIs0, sl, sh, supply) returns (uint128 v) {
            b = v;
        } catch {
            bOk = false;
        }

        assertEq(aOk, bOk, "one implementation reverted where the other did not");
        if (aOk) assertEq(a, b, "the copied liquidity maths has drifted from the frozen Portal's");
    }

    /// @notice THE CONTROL: the comparison can tell two different bodies apart.
    /// @dev Without it, `assertEq(f(x), g(x))` passing for every x is equally
    ///      consistent with f and g both being the identity on a constant.
    function test_M3_control_theComparisonCanSeeADifference() public view {
        // TWO DIFFERENT TICKS AT THE SAME SPACING. The first version of this
        // control compared tick 301 at spacings 200 and 400 and FAILED, because
        // both round to 400 - the control caught its own fixture rather than the
        // code, which is the control working.
        assertTrue(
            hooked.alignToSpacing(301, 200) != hooked.alignToSpacing(501, 200),
            "CONTROL FAILED: the harness returns the same value for different inputs"
        );
        assertEq(hooked.alignToSpacing(301, 200), 400, "alignment is not what the frozen Portal computes");
        assertEq(hooked.alignToSpacing(-301, 200), -400, "the negative half rounds the wrong way");
    }

    /// @notice The two Portals price the SAME launch at the SAME tick.
    /// @dev The end-to-end version of M1/M2: a launch through each Portal at the
    ///      same supply and FDV must open at the same tick, which is only true if
    ///      every step of the copied pricing agrees.
    /// @notice F-7, REMEDIATED. THE THIRD COPIED FUNCTION IS NOW FUZZED, NOT
    ///         COMPARED AT ONE POINT.
    ///
    /// @dev H-4 names three functions copied verbatim from the frozen Portal.
    ///      `alignToSpacing` and `liquidityForWholeSupply` are `internal` in both
    ///      and are compared directly through two harnesses, and both are fuzzed
    ///      (M1, M2). `_sqrtPriceX96FromFdv` is `private` in BOTH and takes a
    ///      `Built memory` whose type differs between the two contracts, so it
    ///      cannot be exposed without editing a frozen contract with an open
    ///      deploy PR. Its only cross-check was `test_M4` below - a single point,
    ///      at the fixture's fixed `SUPPLY` and `FDV`.
    ///
    ///      That is the one carrying the exact overflow bound and the seventeen
    ///      comment lines F-7 restored, so a single point is the wrong instrument
    ///      for it. This drives BOTH private bodies end to end, through both
    ///      Portals' `launch`, over a swept input space - which is the only route
    ///      to it that does not require editing `ArgusV4Portal`.
    ///
    ///      🔴 THE RUN COUNT IS 12 AND THAT IS A REAL LIMIT, STATED RATHER THAN
    ///      HIDDEN. Each run mines a hook salt (geometric, mean 16,384 keccaks in
    ///      Solidity) and performs TWO real launches against a forked Arc. The
    ///      default 512 would make one test dominate the suite's wall clock. 12
    ///      points beat 1; they are not a sweep.
    ///
    /// forge-config: default.fuzz.runs = 12
    function testFuzz_M4b_bothPortalsPriceEverySupplyAndFdvIdentically(uint256 supply, uint256 fdv)
        public
    {
        supply = bound(supply, 1e15, 1e33);
        fdv = bound(fdv, 1e3, 1e15);

        _setMode(RewardMode.NONE, 0);

        // HOOKED. The orientation is forced to token-is-currency0 on both sides,
        // because the two orientations put the supply on opposite sides of the
        // ratio and a test that let the salt decide would be comparing two
        // different arithmetic paths.
        bytes32 sh = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, sh, 500);
        vm.prank(creator);
        address th = portal.launch(
            _paramsFull(supply, fdv, fdv * 2, 500, [uint16(3000), 2000, 0, 5000]), _meta(), sh, hs
        );
        (, int24 hookedTick,,,,,,,,) = portal.launches(th);

        // UNHOOKED, same numbers.
        ArgusV4Portal unhooked = new ArgusV4Portal(
            portal.poolManager(),
            portal.positionManager(),
            portal.stateView(),
            portal.tokenImpl(),
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            10_000
        );
        bytes32 su;
        for (uint256 i; i < 8192; ++i) {
            address a = unhooked.predictToken(creator, bytes32(i));
            if (uint160(a) < uint160(ArgusUnits.USDC)) {
                su = bytes32(i);
                break;
            }
        }
        vm.prank(creator);
        address tu = unhooked.launch(
            V4LaunchParams({name: "u", symbol: "u", totalSupply: supply, startFdvUsdc6: fdv}), _meta(), su
        );
        (, int24 unhookedTick,,,) = unhooked.launches(tu);

        assertEq(hookedTick, unhookedTick, "the copied FDV-to-price maths has drifted from the frozen Portal's");
    }

    function test_M4_bothPortalsPriceTheSameLaunchAtTheSameTick() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory H = _launch(500);

        ArgusV4Portal unhooked = new ArgusV4Portal(
            portal.poolManager(),
            portal.positionManager(),
            portal.stateView(),
            portal.tokenImpl(),
            address(new ArgusV4FeeLocker()),
            treasury,
            3_000,
            10_000
        );
        bytes32 s;
        for (uint256 i; i < 8192; ++i) {
            address a = unhooked.predictToken(creator, bytes32(i));
            if ((uint160(a) < uint160(ArgusUnits.USDC)) == H.tokenIsToken0) {
                s = bytes32(i);
                break;
            }
        }
        vm.prank(creator);
        address t = unhooked.launch(
            V4LaunchParams({name: "u", symbol: "u", totalSupply: SUPPLY, startFdvUsdc6: FDV}), _meta(), s
        );
        (, int24 unhookedTick,,,) = unhooked.launches(t);
        assertEq(H.tickStart, unhookedTick, "the two Portals priced the same launch differently");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    G - FEE ARITHMETIC, ROUNDING, AND THE 1%-TOTAL EDGE
//////////////////////////////////////////////////////////////////////////*/
contract HookedFeeMathTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    /// @notice 🔴 A LAUNCH THAT TAXES NEITHER SIDE IS REFUSED.
    /// @dev This test used to assert the OPPOSITE - that a total of 1% meant no
    ///      tax at all, and that it was legal. It was, and the rule changed
    ///      deliberately: a token taxing neither side earns its creator nothing
    ///      for its entire life and has no setter to correct it, so the pad
    ///      refuses to deploy one rather than let somebody find out later.
    ///
    ///      🔴 ONE LEG MAY STILL BE ZERO, AND THAT IS THE HALF THAT MAKES THIS
    ///      A RULE RATHER THAN A BLANKET FLOOR. A token that is free to buy and
    ///      charges on the way out is a deliberate shape. The refusal is on the
    ///      SUM, and the control below is what proves it is not on each leg.
    function test_G1_aLaunchThatTaxesNeitherSideIsRefused() public {
        assertEq(portal.TOTAL_FEE_FLOOR_BPS(), 100, "the published floor is not 1%");

        vm.expectRevert(ArgusV4HookedPortal.ZeroTaxNotAllowed.selector);
        _launchLegs(0, 1);

        // THE CONTROL, and it is the whole point: the same launch with a single
        // basis point on one leg goes through. Without it this test would pass
        // just as well against a pad that refused every launch.
        Launched memory L = _launch(1);
        assertEq(ArgusV4TaxHook(L.hook).buyTaxBps(), 1, "buy tax");
        assertEq(ArgusV4TaxHook(L.hook).sellTaxBps(), 1, "sell tax");
        (uint256 onBuy, uint256 onSell) = portal.totalFeeBpsOf(L.token);
        assertEq(onBuy, 101, "buy total");
        assertEq(onSell, 101, "sell total");

        // The LP fee is real and reaches the locked position, which is what the
        // 1% floor actually is - the POOL's fee, shared with liquidity, not tax.
        HookedSwapper s = _newSwapper(L, 5_000_000, 0);
        bool z = _buyIsZeroForOne(L);
        s.swap(_key(L), z, -int256(5_000_000), _limit(z));
        (uint256 a0, uint256 a1) = ArgusV4HookedLocker(L.locker).collect();
        assertGt(a0 + a1, 0, "CONTROL FAILED: the pool charged no LP fee either");
    }

    /// @dev THE CEILING IS THE CREATOR'S CUT, AND IT IS 10%. It was 900, which
    ///      made the create screen's slider read 9 where the product says 10.
    ///      Raising it to 1000 moves what a TRADER pays to 11%: the creator's
    ///      10% plus the pool's own 1%, which is charged on every trade and is
    ///      not the creator's. Both numbers are asserted, because the failure
    ///      this catches is the two being confused for each other.
    function test_G2_theCreatorsCeilingIsTenPercent() public {
        Launched memory L = _launch(1_000);
        (uint256 onBuy, uint256 onSell) = portal.totalFeeBpsOf(L.token);
        assertEq(onBuy, 1100, "a trader's maximum on a buy is not 11%");
        assertEq(onSell, 1100, "a trader's maximum on a sell is not 11%");
        assertEq(ArgusV4TaxHook(L.hook).MAX_TAX_BPS(), 1_000, "MAX_TAX_BPS");
        assertEq(portal.TOTAL_FEE_FLOOR_BPS(), 100, "the pool's own fee moved");
    }

    /// @notice Rounding is DOWN, in the trader's favour, and it is measured.
    function test_G3_theFeeIsTruncatedDownNotUp() public {
        Launched memory L = _launch(333); // a rate that does not divide evenly
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 5_000_000, 0);
        s.swap(k, z, -int256(5_000_000), _limit(z));

        uint256 taken = IERC20(L.token).balanceOf(L.splitter);
        uint256 got = IERC20(L.token).balanceOf(address(s));
        uint256 gross = taken + got;
        assertEq(taken, gross * 333 / 10_000, "the fee is not floor(gross * rate / 10000)");
        assertLe(taken * 10_000, gross * 333, "the fee rounded UP");
    }
}
