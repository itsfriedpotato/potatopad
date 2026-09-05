// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {Arc} from "../utils/Arc.sol";
import {
    ArcV4,
    DeltaLib,
    IPoolManagerMin,
    IStateViewMin,
    ModifyLiquidityParams,
    PoolKey,
    SwapParams
} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
                    Q3 - WHAT THE TWO LIVE ARC HOOKS ACTUALLY DO

    Permission bits are decoded from the ADDRESS against v4-core's own
    `Hooks.sol` (see tools/spike-hook-decode.mjs for the transcribed layout
    and its positive control). This file does the other half: it establishes
    what each hook ACTUALLY implements by CALLING it, because this engagement
    has now measured a selector grep failing in both directions.

    A DIFFERENT FORK BLOCK IS USED HERE, AND ON PURPOSE. Every other fork
    test in this repo pins 18,050,000. Both hooks were deployed AFTER that -
    their pools were initialized at 18,854,497 / 18,909,031 / 18,919,310 - so
    at the repo's pin they do not exist. This file therefore pins a recent
    block and SAYS SO in each result. Nothing else in the repo is affected.
//////////////////////////////////////////////////////////////////////////*/
abstract contract HookProbeBase is Test {
    IPoolManagerMin internal constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);
    IStateViewMin internal constant SV = IStateViewMin(ArcV4.STATE_VIEW);

    /// @dev Well behind the head at the time of writing (~18,994,000) so it is
    ///      settled, and well after the newest pool of interest (18,919,310).
    uint256 internal constant HOOK_FORK_BLOCK = 18_985_000;

    address internal constant HOOK_A = 0xF73A3f56c533F7f1146fbc97806F07eFa66ce0CC;
    address internal constant HOOK_B = 0x11E652f7538f25228644C89Ceff69c34Dfb6e8cC;

    /// @dev HOOK A's pool: the NATIVE-currency one. currency0 is the ZERO
    ///      SENTINEL, fee 0 (the pool charges nothing; the hook takes it),
    ///      tickSpacing 200. Initialized at block 18,854,497.
    address internal constant KLIK = 0x82dB9AF9Ec25CC331C293B8B1bEea6f9342DFEE7;
    bytes32 internal constant NATIVE_POOL_ID =
        0x754296285d8fd303e768b76791c93c0283147fc0578ee8b16d3dc866f14878e1;

    /// @dev HOOK B's pool, initialized at block 18,909,031. DIFFERENT CURRENCIES
    ///      AND A DIFFERENT TICK SPACING (60, not 200) - getting this wrong is
    ///      what produced the first, false version of this measurement.
    address internal constant HOOKB_C0 = 0x5042419b1F2498959787Bc23Be1F484Ed1306650;
    address internal constant HOOKB_C1 = 0xDc460e83fABDD59d16d498a627B36c96C2af0c02;

    function setUpHookFork() internal {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), HOOK_FORK_BLOCK);
        require(block.chainid == Arc.CHAIN_ID, "not Arc mainnet");
        vm.label(ArcV4.POOL_MANAGER, "v4PoolManager");
        vm.label(HOOK_A, "HookA(0xf73a..cc)");
        vm.label(HOOK_B, "HookB(0x11e6..cc)");
    }

    /// @notice EACH HOOK'S OWN POOL KEY.
    ///
    /// @dev THE FIRST VERSION OF THIS FILE PASSED HOOK A's KEY TO BOTH HOOKS,
    ///      AND IT PRODUCED A FALSE FINDING. Hook B's pools use entirely
    ///      different currencies and `tickSpacing = 60`, so every probe carried
    ///      a PoolKey describing a pool Hook B has never seen. Its `beforeSwap`
    ///      and `afterSwap` reverted, which read as "the address advertises
    ///      swap hooks it does not implement" - a dramatic claim, and wrong.
    ///      A hook validating its arguments is not a hook lacking a function.
    function _key(address hook) internal pure returns (PoolKey memory k) {
        if (hook == HOOK_A) {
            return PoolKey({currency0: address(0), currency1: KLIK, fee: 0, tickSpacing: 200, hooks: HOOK_A});
        }
        return PoolKey({currency0: HOOKB_C0, currency1: HOOKB_C1, fee: 0, tickSpacing: 60, hooks: HOOK_B});
    }

    /// @dev Calls one hook entry point AS THE POOLMANAGER. That is the caller a
    ///      hook is written to accept, so a revert here is a statement about the
    ///      hook rather than about an access guard.
    function _probe(address hook, bytes memory data) internal returns (bool ok, bytes4 err) {
        vm.prank(ArcV4.POOL_MANAGER);
        (bool s, bytes memory ret) = hook.call(data);
        ok = s;
        if (!s && ret.length >= 4) err = bytes4(ret);
    }

    function _report(string memory name, bool ok, bytes4 err) internal {
        if (ok) emit log_named_string(name, "IMPLEMENTED (returned)");
        else if (err == bytes4(0)) emit log_named_string(name, "NO SUCH FUNCTION (empty revert)");
        else emit log_named_string(name, string.concat("reverted ", vm.toString(bytes32(err))));
    }
}

contract SpikeV4HookCapabilityTest is HookProbeBase {
    function setUp() public {
        setUpHookFork();
    }

    function test_Q3_hookA_capabilitiesByExecution() public {
        _probeAll(HOOK_A, "HOOK A 0xf73a..cc");
    }

    function test_Q3_hookB_capabilitiesByExecution() public {
        _probeAll(HOOK_B, "HOOK B 0x11e6..cc");
    }

    /// @dev Calls all ten `IHooks` entry points, signatures transcribed from
    ///      v4-core `src/interfaces/IHooks.sol`, plus a nonsense selector as the
    ///      NEGATIVE CONTROL. If the nonsense selector succeeds the hook has a
    ///      catch-all fallback and every other row here is meaningless.
    function _probeAll(address hook, string memory label) private {
        emit log_string(string.concat("==== ", label, " ===="));
        emit log_named_uint("runtime code bytes", hook.code.length);
        assertGt(hook.code.length, 0, "the hook has no code at this block");

        PoolKey memory k = _key(hook);

        // THE KEY IS CORRECT, PROVEN AGAINST CHAIN STATE. `poolId ==
        // keccak256(abi.encode(key))`, and the pool it names must be
        // initialized. Without this the probe can be silently interrogating a
        // pool that does not exist - which is exactly what it did first time.
        bytes32 pid = keccak256(abi.encode(k));
        (uint160 sqrtP,,,) = SV.getSlot0(pid);
        assertGt(sqrtP, 0, "reconstructed PoolKey names an UNINITIALIZED pool");
        emit log_named_bytes32("  poolId (reconstructed)   ", pid);
        ModifyLiquidityParams memory mp =
            ModifyLiquidityParams({tickLower: -200, tickUpper: 200, liquidityDelta: 1, salt: bytes32(0)});
        SwapParams memory sp =
            SwapParams({zeroForOne: true, amountSpecified: -1, sqrtPriceLimitX96: 4295128740});

        bool ok;
        bytes4 err;

        (ok, err) = _probe(hook, abi.encodeWithSignature("thisIsNotAHook(uint256)", uint256(1)));
        assertFalse(ok, "NEGATIVE CONTROL FAILED: the hook answers unknown selectors");
        _report("  [control] thisIsNotAHook  ", ok, err);

        (ok, err) = _probe(
            hook,
            abi.encodeWithSelector(
                bytes4(keccak256("beforeInitialize(address,(address,address,uint24,int24,address),uint160)")),
                address(this),
                k,
                uint160(1 << 96)
            )
        );
        _report("  beforeInitialize         ", ok, err);

        (ok, err) = _probe(
            hook,
            abi.encodeWithSelector(
                bytes4(
                    keccak256("afterInitialize(address,(address,address,uint24,int24,address),uint160,int24)")
                ),
                address(this),
                k,
                uint160(1 << 96),
                int24(0)
            )
        );
        _report("  afterInitialize          ", ok, err);

        (ok, err) = _probe(
            hook,
            abi.encodeWithSelector(
                bytes4(
                    keccak256(
                        "beforeAddLiquidity(address,(address,address,uint24,int24,address),(int24,int24,int256,bytes32),bytes)"
                    )
                ),
                address(this),
                k,
                mp,
                bytes("")
            )
        );
        _report("  beforeAddLiquidity       ", ok, err);

        (ok, err) = _probe(
            hook,
            abi.encodeWithSelector(
                bytes4(
                    keccak256(
                        "afterAddLiquidity(address,(address,address,uint24,int24,address),(int24,int24,int256,bytes32),int256,int256,bytes)"
                    )
                ),
                address(this),
                k,
                mp,
                int256(0),
                int256(0),
                bytes("")
            )
        );
        _report("  afterAddLiquidity        ", ok, err);

        (ok, err) = _probe(
            hook,
            abi.encodeWithSelector(
                bytes4(
                    keccak256(
                        "beforeRemoveLiquidity(address,(address,address,uint24,int24,address),(int24,int24,int256,bytes32),bytes)"
                    )
                ),
                address(this),
                k,
                mp,
                bytes("")
            )
        );
        _report("  beforeRemoveLiquidity    ", ok, err);

        (ok, err) = _probe(
            hook,
            abi.encodeWithSelector(
                bytes4(
                    keccak256(
                        "afterRemoveLiquidity(address,(address,address,uint24,int24,address),(int24,int24,int256,bytes32),int256,int256,bytes)"
                    )
                ),
                address(this),
                k,
                mp,
                int256(0),
                int256(0),
                bytes("")
            )
        );
        _report("  afterRemoveLiquidity     ", ok, err);

        (ok, err) = _probe(
            hook,
            abi.encodeWithSelector(
                bytes4(
                    keccak256(
                        "beforeSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),bytes)"
                    )
                ),
                address(this),
                k,
                sp,
                bytes("")
            )
        );
        _report("  beforeSwap               ", ok, err);

        (ok, err) = _probe(
            hook,
            abi.encodeWithSelector(
                bytes4(
                    keccak256(
                        "afterSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),int256,bytes)"
                    )
                ),
                address(this),
                k,
                sp,
                int256(0),
                bytes("")
            )
        );
        _report("  afterSwap                ", ok, err);

        (ok, err) = _probe(
            hook,
            abi.encodeWithSelector(
                bytes4(
                    keccak256(
                        "beforeDonate(address,(address,address,uint24,int24,address),uint256,uint256,bytes)"
                    )
                ),
                address(this),
                k,
                uint256(0),
                uint256(0),
                bytes("")
            )
        );
        _report("  beforeDonate             ", ok, err);

        (ok, err) = _probe(
            hook,
            abi.encodeWithSelector(
                bytes4(
                    keccak256(
                        "afterDonate(address,(address,address,uint24,int24,address),uint256,uint256,bytes)"
                    )
                ),
                address(this),
                k,
                uint256(0),
                uint256(0),
                bytes("")
            )
        );
        _report("  afterDonate              ", ok, err);
    }
}

/// @notice Swaps against a pool whose currency0 is the NATIVE ZERO SENTINEL.
/// @dev Native settlement is `settle{value:}`, not sync/transfer/settle, and
///      `take` of native is a raw value send - hence the `receive()`.
contract NativeV4Swapper {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function swap(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 limit)
        external
        returns (int256)
    {
        return abi.decode(PM.unlock(abi.encode(key, zeroForOne, amountSpecified, limit)), (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, bool zeroForOne, int256 amountSpecified, uint160 limit) =
            abi.decode(data, (PoolKey, bool, int256, uint160));

        int256 delta = PM.swap(
            key,
            SwapParams({zeroForOne: zeroForOne, amountSpecified: amountSpecified, sqrtPriceLimitX96: limit}),
            ""
        );

        _resolve(key.currency0, DeltaLib.amount0(delta));
        _resolve(key.currency1, DeltaLib.amount1(delta));
        return abi.encode(delta);
    }

    function _resolve(address currency, int128 delta) private {
        if (delta < 0) {
            uint256 amt = uint256(uint128(-delta));
            if (currency == address(0)) {
                PM.settle{value: amt}();
            } else {
                PM.sync(currency);
                IERC20(currency).transfer(address(PM), amt);
                PM.settle();
            }
        } else if (delta > 0) {
            PM.take(currency, address(this), uint256(uint128(delta)));
        }
    }

    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
        Q3b - DOES THE NATIVE-SENTINEL POOL ACTUALLY FUNCTION?

    Uniswap's Arc guidance says a native `0x0` order creates a 1e12 decimal
    mismatch, because Arc's gas token is USDC with an 18dp native view and a
    6dp ERC-20 view. Somebody built one anyway and put a hook on it. Either
    answer is worth having before we write Arc pool code, so this drives a
    real swap through it rather than reasoning about the decimals.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeV4NativePoolTest is HookProbeBase {
    NativeV4Swapper internal swapper;

    function setUp() public {
        setUpHookFork();
        swapper = new NativeV4Swapper();
    }

    /// @notice NOTE WHAT IS *NOT* HERE: `ArcPrecompiles.install()`. A native
    ///         `0x0` pool settles through `msg.value` and a raw value send,
    ///         which are plain EVM. It never touches Arc's USDC precompile, so
    ///         it needs no shim at all - which makes this the ONLY v4 result in
    ///         either spike that is end-to-end shim-free including its quote leg.
    function test_Q3b_nativeSentinelPoolIsLiveAndSwappable() public {
        PoolKey memory k = _key(HOOK_A);
        bytes32 pid = keccak256(abi.encode(k));
        assertEq(pid, NATIVE_POOL_ID, "reconstructed key does not match the Initialize log");

        (uint160 sqrtP, int24 tick,, uint24 lpFee) = SV.getSlot0(pid);
        uint128 liq = SV.getLiquidity(pid);

        assertGt(sqrtP, 0, "the pool is not initialized");
        assertGt(liq, 0, "the pool has NO liquidity - it cannot function");
        assertEq(lpFee, 0, "expected a 0% pool fee with the hook taking the fee");

        emit log_named_uint("Q3b sqrtPriceX96", sqrtP);
        emit log_named_int("Q3b tick        ", tick);
        emit log_named_uint("Q3b liquidity   ", liq);
        emit log_named_uint("Q3b lpFee       ", lpFee);

        // NEGATIVE CONTROL: an uninitialized pool id reads as zero, so the
        // assertions above are discriminating rather than always-true.
        (uint160 zeroP,,,) = SV.getSlot0(bytes32(uint256(0xdeadbeef)));
        assertEq(zeroP, 0, "control failed: StateView reports unknown pools as live");

        // --- the real swap: 1e18 native wei == 1 USDC at Arc's 1e12 scale ---
        uint256 amountIn = 1e18;
        vm.deal(address(swapper), amountIn * 2);

        uint256 hookNativeBefore = HOOK_A.balance;
        uint256 hookKlikBefore = IERC20(KLIK).balanceOf(HOOK_A);
        uint256 nativeBefore = address(swapper).balance;

        int256 delta = swapper.swap(k, true, -int256(amountIn), 4295128740);
        int128 d0 = DeltaLib.amount0(delta);
        int128 d1 = DeltaLib.amount1(delta);

        uint256 klikOut = IERC20(KLIK).balanceOf(address(swapper));
        uint256 nativeSpent = nativeBefore - address(swapper).balance;

        // NO-OP GUARD, the lesson from section 2.4.
        assertLt(d0, 0, "the swap spent no native - it was a no-op");
        assertGt(d1, 0, "the swap bought no KLIK - it was a no-op");
        assertGt(klikOut, 0, "no KLIK actually arrived");

        emit log_named_int("Q3b delta0 (native paid)", d0);
        emit log_named_int("Q3b delta1 (KLIK recvd) ", d1);
        emit log_named_uint("Q3b native actually spent", nativeSpent);
        emit log_named_uint("Q3b KLIK actually received", klikOut);
        emit log_named_uint("Q3b hook native gained", HOOK_A.balance - hookNativeBefore);
        emit log_named_uint("Q3b hook KLIK gained  ", IERC20(KLIK).balanceOf(HOOK_A) - hookKlikBefore);

        // A HOOK FEE NEED NOT LAND AS A BALANCE. `beforeSwapReturnDelta` /
        // `afterSwapReturnDelta` let a hook take its cut as a PoolManager
        // CREDIT, which it can redeem later or hold as an ERC-6909 claim. So
        // "the hook's balances did not move" is NOT yet "the hook took no fee",
        // and reporting it as such would be the same error this spike caught in
        // section 2.7. Check the claim balances too.
        emit log_named_uint("Q3b hook 6909 claim, native", _claim(HOOK_A, address(0)));
        emit log_named_uint("Q3b hook 6909 claim, KLIK  ", _claim(HOOK_A, KLIK));

        emit log_string("Q3b: THE NATIVE-SENTINEL POOL FUNCTIONS - a real swap cleared");
    }

    /// @dev ERC-6909 claim balance. `balanceOf(address,uint256)` = 0x00fdd58e
    ///      is ABSENT from the PoolManager's bytecode yet dispatches - see
    ///      section 2.7 - so it is called low-level and its success asserted.
    function _claim(address who, address currency) internal returns (uint256) {
        (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER
            .call(abi.encodeWithSignature("balanceOf(address,uint256)", who, uint256(uint160(currency))));
        assertTrue(ok && ret.length == 32, "6909 balanceOf did not answer");
        return abi.decode(ret, (uint256));
    }

    /// @notice The hook is not decoration: prove it is INVOKED on a real swap
    ///         through its pool, by making the same swap with the hook removed
    ///         from the key and showing the PoolManager routes elsewhere.
    /// @dev The key without the hook is a DIFFERENT pool id, and that pool is
    ///      uninitialized - so the control is that v4 refuses it. That is what
    ///      makes "the swap above went through the hooked pool" a measurement.
    function test_Q3b_control_sameKeyWithoutTheHookIsNotAPool() public {
        PoolKey memory bare =
            PoolKey({currency0: address(0), currency1: KLIK, fee: 0, tickSpacing: 200, hooks: address(0)});
        (uint160 sqrtP,,,) = SV.getSlot0(keccak256(abi.encode(bare)));
        assertEq(sqrtP, 0, "the un-hooked variant is initialized too - control is void");

        vm.deal(address(swapper), 2e18);
        vm.expectRevert();
        swapper.swap(bare, true, -int256(1e18), 4295128740);
    }
}
