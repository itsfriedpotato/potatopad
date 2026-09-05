// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {MockToken} from "../utils/Fixtures.sol";
import {
    ArcV4,
    DeltaLib,
    IPoolManagerMin,
    IStateViewMin,
    ModifyLiquidityParams,
    PoolKey,
    SwapParams
} from "../utils/ArcV4.sol";
import {DirectCustody, V4Swapper} from "./SpikeV4Custody.t.sol";
import {MinimalTaxToken, V4ClaimSwapper} from "./SpikeV4Tax.t.sol";
import {NativeV4Swapper} from "./SpikeV4Hooks.t.sol";

/*//////////////////////////////////////////////////////////////////////////
                        THE THROWAWAY PROTOTYPE

    NOT THE DESIGN. This exists to be attacked. It is the smallest thing
    that takes a fee on a swap as a currency delta, and it deliberately has
    NO distribution, NO split, NO owner, NO setters and NO token coupling -
    the split is where the client's open `eligibleSupply` decision bites and
    this spike must not need it.
//////////////////////////////////////////////////////////////////////////*/

/// @notice Takes `feeBps` of the UNSPECIFIED leg of every swap on its own pools.
///
/// @dev MECHANISM, quoted from v4-core rather than remembered:
///
///      `Hooks.afterSwap` folds this hook's returned `int128` into a
///      `BalanceDelta`, does `swapDelta = swapDelta - hookDelta` ("the caller
///      has to pay for (or receive) the hook's delta"), and `PoolManager.swap`
///      then credits the hook with
///      `_accountPoolBalanceDelta(key, hookDelta, address(key.hooks))`.
///
///      So the fee lands on the DELTA, inside `swap()`. Whether the swapper
///      later redeems as ERC-20 or as an ERC-6909 claim is a decision made
///      afterwards, on a number that has already been reduced. That is the
///      property the whole spike tests.
///
///      WHICH CURRENCY. `afterSwap`'s delta applies to the UNSPECIFIED leg.
///      For an exact-INPUT swap the specified leg is the input, so the fee is
///      taken from the OUTPUT - which is the same economic shape as
///      `ArgusTaxToken`'s buy skim. For an exact-OUTPUT swap the unspecified
///      leg is the INPUT, so the fee is added to what the payer owes. Both are
///      measured; neither is assumed.
///
///      THE HOOK MUST SETTLE ITS OWN CREDIT INSIDE `afterSwap`. `unlock`
///      requires every account's delta to be zero at close, and the hook is its
///      own account. So it `take`s the fee in the same frame. `take` debits the
///      hook by `fee` and the returned `hookDelta` credits it by `fee`; the two
///      net to zero and the unlock can close.
contract FeeTakingHook {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    /// @dev Flags, transcribed from v4-core `src/libraries/Hooks.sol`.
    uint160 internal constant AFTER_SWAP_FLAG = 1 << 6;
    uint160 internal constant AFTER_SWAP_RETURNS_DELTA_FLAG = 1 << 2;
    uint160 internal constant ALL_HOOK_MASK = uint160((1 << 14) - 1);

    /// @dev The exact 14-bit target this hook's address must carry: `0x0044`.
    uint160 internal constant REQUIRED_FLAGS = AFTER_SWAP_FLAG | AFTER_SWAP_RETURNS_DELTA_FLAG;

    uint16 public immutable feeBps;
    address public immutable feeRecipient;

    /// @dev `0` = take the fee out as ERC-20 / native via `take`.
    ///      `1` = take it as an ERC-6909 claim via `mint`, so the hook never
    ///            touches the token contract at all.
    uint8 public immutable takeMode;

    /// @notice Observability for the tests. A fee of zero and a hook that never
    ///         ran are different things, and several attacks turn on the
    ///         difference, so the call count is recorded separately.
    uint256 public afterSwapCalls;
    uint256 public feesTakenCurrency0;
    uint256 public feesTakenCurrency1;

    error NotPoolManager();
    error HookAddressNotValid(address self);

    constructor(uint16 feeBps_, address feeRecipient_, uint8 takeMode_) {
        // GROUND RULE 3, ASSERTED IN THE HOOK ITSELF: the address is the
        // authority, not the ABI. A hook whose address does not carry exactly
        // the flags it intends is a hook the PoolManager will silently never
        // call. Refusing to exist is the only safe response.
        if ((uint160(address(this)) & ALL_HOOK_MASK) != REQUIRED_FLAGS) {
            revert HookAddressNotValid(address(this));
        }
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
        takeMode = takeMode_;
    }

    /// @notice The one entry point the address permits.
    /// @dev Signature transcribed from v4-core `src/interfaces/IHooks.sol`.
    function afterSwap(
        address, /* sender */
        PoolKey calldata key,
        SwapParams calldata params,
        int256 delta,
        bytes calldata /* hookData */
    ) external returns (bytes4, int128) {
        if (msg.sender != ArcV4.POOL_MANAGER) revert NotPoolManager();
        afterSwapCalls++;

        // WHICH LEG IS "UNSPECIFIED", from `Hooks.afterSwap`'s own mapping:
        //   hookDelta = (params.amountSpecified < 0 == params.zeroForOne)
        //       ? toBalanceDelta(specified, unspecified)
        //       : toBalanceDelta(unspecified, specified);
        bool specifiedIsCurrency0 = (params.amountSpecified < 0) == params.zeroForOne;
        address unspecCurrency = specifiedIsCurrency0 ? key.currency1 : key.currency0;
        int128 unspecAmount = specifiedIsCurrency0 ? DeltaLib.amount1(delta) : DeltaLib.amount0(delta);

        uint256 magnitude =
            unspecAmount >= 0 ? uint256(uint128(unspecAmount)) : uint256(uint128(-unspecAmount));
        uint256 fee = (magnitude * feeBps) / 10_000;
        if (fee == 0) return (this.afterSwap.selector, 0);

        if (takeMode == 0) {
            PM.take(unspecCurrency, feeRecipient, fee);
        } else {
            (bool ok,) = ArcV4.POOL_MANAGER
                .call(
                    abi.encodeWithSignature(
                        "mint(address,uint256,uint256)", feeRecipient, uint256(uint160(unspecCurrency)), fee
                    )
                );
            require(ok, "hook 6909 mint failed");
        }

        if (unspecCurrency == key.currency0) feesTakenCurrency0 += fee;
        else feesTakenCurrency1 += fee;

        return (this.afterSwap.selector, int128(uint128(fee)));
    }

    receive() external payable {}
}

/// @notice IDENTICAL to {FeeTakingHook} except it takes NOTHING.
///
/// @dev THE NEGATIVE CONTROL FOR EVERY "the hook collected X" ASSERTION. If a
///      test cannot tell this apart from the real hook, that test is not
///      measuring a fee. Its address carries the SAME `0x0044` flags, so the
///      PoolManager calls it identically and the only difference is the return.
contract InertHook {
    uint160 internal constant ALL_HOOK_MASK = uint160((1 << 14) - 1);
    uint160 internal constant REQUIRED_FLAGS = (1 << 6) | (1 << 2);

    uint256 public afterSwapCalls;

    error HookAddressNotValid(address self);

    constructor() {
        if ((uint160(address(this)) & ALL_HOOK_MASK) != REQUIRED_FLAGS) {
            revert HookAddressNotValid(address(this));
        }
    }

    function afterSwap(address, PoolKey calldata, SwapParams calldata, int256, bytes calldata)
        external
        returns (bytes4, int128)
    {
        afterSwapCalls++;
        return (this.afterSwap.selector, 0);
    }

    receive() external payable {}
}

/// @notice A fee recipient whose `receive()` reverts.
/// @dev For Q3. Reused rather than reinvented in spirit from `NativeRejector`
///      in `test/utils/Fixtures.sol`, but kept local so the counter is visible.
contract RejectingRecipient {
    uint256 public attempts;

    error NoThanks();

    receive() external payable {
        revert NoThanks();
    }
}

/// @notice A fee recipient that accepts native and counts it.
contract AcceptingRecipient {
    uint256 public received;

    receive() external payable {
        received += msg.value;
    }
}

/*//////////////////////////////////////////////////////////////////////////
                    BASE: A REAL ARC POOL WITH A MINED HOOK

    Pool shape is the dominant live one measured by the custody spike:
    (token, 0x3600 USDC, fee 10000, tickSpacing 200) - six of eleven live
    v4 pools - plus the hook.

    The hook's address is MINED, not etched. `vm.etch` would install runtime
    code without running the constructor, which would skip the very
    permission assertion this spike is supposed to demonstrate. CREATE2 from
    the test contract runs it for real.
//////////////////////////////////////////////////////////////////////////*/
abstract contract HookTakeBase is ArcPoolFixture {
    IPoolManagerMin internal constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);
    IStateViewMin internal constant SV = IStateViewMin(ArcV4.STATE_VIEW);

    uint160 internal constant ALL_HOOK_MASK = uint160((1 << 14) - 1);
    uint160 internal constant HOOK_FLAGS = (1 << 6) | (1 << 2); // afterSwap | afterSwapReturnDelta

    uint24 internal constant FEE = ArcV4.FEE_1PCT;
    int24 internal constant SPACING = ArcV4.SPACING_1PCT;
    int256 internal constant LIQUIDITY = 5e15;
    uint256 internal constant PRICE_TOKENS18 = 1e18;
    uint256 internal constant PRICE_USDC6 = 100;
    uint256 internal constant SWAP_USDC6 = 5_000_000; // 5 USDC
    uint16 internal constant FEE_BPS = 500; // 5%

    MockToken internal token;
    FeeTakingHook internal hook;
    address internal feeSink = address(0xFEE5);

    PoolKey internal key; // the HOOKED pool
    bytes32 internal poolId;
    int24 internal tickLower;
    int24 internal tickUpper;
    int24 internal startTick;

    DirectCustody internal lp;
    V4Swapper internal swapper;

    function setUp() public virtual {
        setUpArcFork();

        token = deployMockTokenBelowUsdc("HookTok", "HTK", 1e27);
        require(!usdcIsToken0(address(token)), "token must be currency0");

        hook = FeeTakingHook(payable(_mineAndDeployHook(FEE_BPS, feeSink, 0)));

        key = _hookedKey(address(hook));
        poolId = keccak256(abi.encode(key));
        startTick = PM.initialize(key, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        tickLower = ((startTick / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;
        require(tickLower > startTick, "range must start above spot");

        lp = new DirectCustody();
        lp.configure(key, tickLower, tickUpper);
        token.transfer(address(lp), 1e26);
        lp.open(LIQUIDITY);

        swapper = new V4Swapper();

        vm.label(ArcV4.POOL_MANAGER, "v4PoolManager");
        vm.label(address(hook), "FeeTakingHook");
        vm.label(address(token), "HookTok");
    }

    function _hookedKey(address h) internal view returns (PoolKey memory) {
        return
            PoolKey({
                currency0: address(token), currency1: Arc.USDC, fee: FEE, tickSpacing: SPACING, hooks: h
            });
    }

    /// @notice Mine a CREATE2 salt whose address carries EXACTLY `0x0044`, then
    ///         deploy there for real.
    ///
    /// @dev `Hooks.validateHookPermissions` compares all fourteen flags with
    ///      `!=` on every one, so this is an EXACT 14-bit target - permitted
    ///      bits set AND unpermitted bits clear. The prior spike measured the
    ///      cost at ~13,206 tries / ~8 ms and that it does not depend on which
    ///      permissions are wanted; that is reused, not re-derived.
    function _mineAndDeployHook(uint16 feeBps_, address recipient_, uint8 takeMode_)
        internal
        returns (address deployed)
    {
        bytes memory initCode = abi.encodePacked(
            type(FeeTakingHook).creationCode, abi.encode(feeBps_, recipient_, takeMode_)
        );
        bytes32 initCodeHash = keccak256(initCode);

        for (uint256 i = 1; i < 500_000; ++i) {
            bytes32 salt = bytes32(i);
            address candidate = vm.computeCreate2Address(salt, initCodeHash, address(this));
            if ((uint160(candidate) & ALL_HOOK_MASK) == HOOK_FLAGS) {
                FeeTakingHook h = new FeeTakingHook{salt: salt}(feeBps_, recipient_, takeMode_);
                require(address(h) == candidate, "create2 address prediction missed");
                return address(h);
            }
        }
        revert("no hook salt found");
    }

    function _mineAndDeployInert() internal returns (address deployed) {
        bytes32 initCodeHash = keccak256(type(InertHook).creationCode);
        for (uint256 i = 1; i < 500_000; ++i) {
            bytes32 salt = bytes32(i);
            address candidate = vm.computeCreate2Address(salt, initCodeHash, address(this));
            if ((uint160(candidate) & ALL_HOOK_MASK) == HOOK_FLAGS) {
                InertHook h = new InertHook{salt: salt}();
                require(address(h) == candidate, "create2 address prediction missed");
                return address(h);
            }
        }
        revert("no inert salt found");
    }

    function _currentTick() internal view returns (int24 tick) {
        (, tick,,) = SV.getSlot0(poolId);
    }

    function _tickOf(bytes32 id) internal view returns (int24 tick) {
        (, tick,,) = SV.getSlot0(id);
    }

    /// @notice Buy into the range with USDC. Returns the swap delta.
    /// @dev GROUND RULE 6 IS ENFORCED BY THE CALLER, not here: every test that
    ///      uses this asserts a non-zero delta in both legs. A v4 swap with no
    ///      liquidity in its direction succeeds and moves nothing.
    function _buy(V4Swapper s, PoolKey memory k, uint256 usdc6) internal returns (int256) {
        fundUsdc6(address(s), usdc6 * 2);
        return s.swap(k, false, -int256(usdc6), TickMath.MAX_SQRT_RATIO - 1);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        THE PROTOTYPE, AND PROOF ITS ADDRESS CARRIES ITS PERMISSIONS
//////////////////////////////////////////////////////////////////////////*/
contract SpikeHookPrototypeTest is HookTakeBase {
    /// @notice GROUND RULE 3, ASSERTED BOTH WAYS.
    ///
    /// @dev The prior spike measured a live Arc hook implementing all ten entry
    ///      points while its ADDRESS permits six, and concluded the address is
    ///      the authority. So this asserts (a) the mined address really carries
    ///      exactly `0x0044`, (b) the PoolManager really calls the permitted
    ///      entry point, and (c) it really does NOT call an unpermitted one -
    ///      even though the ABI has no way to express that difference.
    function test_prototype_addressCarriesExactlyThePermissionsItClaims() public {
        uint160 low = uint160(address(hook)) & ALL_HOOK_MASK;

        assertEq(low, HOOK_FLAGS, "mined address does not carry 0x0044");
        assertEq(low & uint160(1 << 6), uint160(1 << 6), "afterSwap flag missing");
        assertEq(low & uint160(1 << 2), uint160(1 << 2), "afterSwapReturnDelta flag missing");

        // AND EVERY OTHER FLAG IS CLEAR. `validateHookPermissions` compares all
        // fourteen with `!=`, so an unpermitted bit that happens to be set is
        // not a harmless extra - it is a different hook.
        assertEq(low & ~HOOK_FLAGS & ALL_HOOK_MASK, 0, "an unpermitted flag is set");

        emit log_named_address("hook address", address(hook));
        emit log_named_uint("low 14 bits ", low);
    }

    /// @notice The constructor refuses an address that does not carry the flags.
    /// @dev POSITIVE CONTROL for the assertion above: without this, "the mined
    ///      address is correct" could just mean the check is vacuous.
    function test_prototype_constructorRefusesAWrongAddress() public {
        // salt 1 is overwhelmingly unlikely to land on 0x0044 (1 in 16,384).
        bytes memory initCode =
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(FEE_BPS, feeSink, uint8(0)));
        address bad = vm.computeCreate2Address(bytes32(uint256(1)), keccak256(initCode), address(this));
        vm.assume((uint160(bad) & ALL_HOOK_MASK) != HOOK_FLAGS);

        vm.expectRevert(abi.encodeWithSelector(FeeTakingHook.HookAddressNotValid.selector, bad));
        new FeeTakingHook{salt: bytes32(uint256(1))}(FEE_BPS, feeSink, 0);
    }

    /// @notice The PoolManager calls the permitted entry point on a real swap,
    ///         and the hook really collects.
    function test_prototype_hookIsInvokedAndCollectsOnARealSwap() public {
        assertEq(hook.afterSwapCalls(), 0, "control: hook has not run yet");
        assertEq(IERC20(address(token)).balanceOf(feeSink), 0, "control: sink starts empty");
        assertLt(_currentTick(), tickLower, "price should start below the range");

        int256 delta = _buy(swapper, key, SWAP_USDC6);
        int128 got0 = DeltaLib.amount0(delta);
        int128 paid1 = DeltaLib.amount1(delta);

        // GROUND RULE 6: a swap that moves nothing reports success.
        assertGt(got0, 0, "NO-OP: the swap bought no token");
        assertLt(paid1, 0, "NO-OP: the swap spent no quote");
        assertGe(_currentTick(), tickLower, "the swap never entered the range");

        assertEq(hook.afterSwapCalls(), 1, "the PoolManager did not call afterSwap");

        uint256 collected = IERC20(address(token)).balanceOf(feeSink);
        uint256 received = IERC20(address(token)).balanceOf(address(swapper));

        assertGt(collected, 0, "THE HOOK COLLECTED NOTHING");
        assertEq(collected, hook.feesTakenCurrency0(), "hook accounting disagrees with the sink");
        assertEq(uint256(uint128(got0)), received, "the delta is what the swapper actually got");

        // The fee is 5% of the pre-fee output, and the swapper's delta is
        // already net of it - `swapDelta = swapDelta - hookDelta`.
        assertEq(collected, (received + collected) * FEE_BPS / 10_000, "fee is not 5% of gross output");

        emit log_named_uint("gross output (net + fee)", received + collected);
        emit log_named_uint("swapper received (delta)", received);
        emit log_named_uint("hook collected          ", collected);
    }

    /// @notice NEGATIVE CONTROL for every "the hook collected X" assertion in
    ///         this file: an identically-permissioned hook that returns zero
    ///         collects nothing, on the same pool shape and the same swap.
    function test_prototype_negativeControl_inertHookCollectsNothing() public {
        address inert = _mineAndDeployInert();
        assertEq(uint160(inert) & ALL_HOOK_MASK, HOOK_FLAGS, "inert hook is not identically permissioned");

        PoolKey memory k = _hookedKey(inert);
        bytes32 pid = keccak256(abi.encode(k));
        int24 st = PM.initialize(k, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        int24 lo = ((st / SPACING) + 1) * SPACING;

        DirectCustody lp2 = new DirectCustody();
        lp2.configure(k, lo, lo + SPACING * 20);
        token.transfer(address(lp2), 1e26);
        lp2.open(LIQUIDITY);

        V4Swapper s2 = new V4Swapper();
        uint256 before = IERC20(address(token)).balanceOf(address(s2));
        int256 delta = _buy(s2, k, SWAP_USDC6);

        assertGt(DeltaLib.amount0(delta), 0, "NO-OP: control swap bought nothing");
        assertGe(_tickOf(pid), lo, "control swap never entered the range");
        assertEq(InertHook(payable(inert)).afterSwapCalls(), 1, "the inert hook was not called");
        assertEq(
            IERC20(address(token)).balanceOf(address(s2)) - before,
            uint256(uint128(DeltaLib.amount0(delta))),
            "the swapper got less than the delta - something took a fee"
        );
        emit log_string("control: identically-permissioned inert hook took ZERO");
    }
}

/// @dev `donate` is not in the inherited `ArcV4.sol` and that file is left
///      unmodified, so it is declared locally. Selector `0x234266d7`, verified
///      present in the deployed PoolManager runtime code, with
///      `thisCannotExist(uint256)` = `0x0338ebd6` ABSENT as the negative control
///      in the same run - and then proven by execution in `test_A4_*`.
interface IPoolManagerDonate {
    function donate(PoolKey memory key, uint256 amount0, uint256 amount1, bytes calldata hookData)
        external
        returns (int256 delta);
}

/// @notice Donates to a pool. Attack A4.
contract V4Donor {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function donate(PoolKey calldata key, uint256 amount0, uint256 amount1) external returns (int256) {
        return abi.decode(PM.unlock(abi.encode(key, amount0, amount1)), (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, uint256 a0, uint256 a1) = abi.decode(data, (PoolKey, uint256, uint256));
        int256 delta = IPoolManagerDonate(ArcV4.POOL_MANAGER).donate(key, a0, a1, "");
        _pay(key.currency0, DeltaLib.amount0(delta));
        _pay(key.currency1, DeltaLib.amount1(delta));
        return abi.encode(delta);
    }

    function _pay(address currency, int128 delta) private {
        if (delta < 0) {
            PM.sync(currency);
            IERC20(currency).transfer(address(PM), uint256(uint128(-delta)));
            PM.settle();
        }
    }

    receive() external payable {}
}

/// @notice Swaps two legs inside ONE unlock. Attack A5.
contract V4MultiHopSwapper {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function twoHop(
        PoolKey calldata legA,
        bool aZeroForOne,
        int256 amountIn,
        PoolKey calldata legB,
        bool bZeroForOne
    ) external returns (int256 dA, int256 dB) {
        bytes memory ret = PM.unlock(abi.encode(legA, aZeroForOne, amountIn, legB, bZeroForOne));
        return abi.decode(ret, (int256, int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory legA, bool aZ, int256 amountIn, PoolKey memory legB, bool bZ) =
            abi.decode(data, (PoolKey, bool, int256, PoolKey, bool));

        int256 dA = PM.swap(
            legA,
            SwapParams({
                zeroForOne: aZ,
                amountSpecified: amountIn,
                sqrtPriceLimitX96: aZ ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1
            }),
            ""
        );

        // Feed leg A's output straight into leg B as exact input.
        int128 outA = aZ ? DeltaLib.amount1(dA) : DeltaLib.amount0(dA);
        int256 dB = PM.swap(
            legB,
            SwapParams({
                zeroForOne: bZ,
                amountSpecified: -int256(int128(outA)),
                sqrtPriceLimitX96: bZ ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1
            }),
            ""
        );

        _resolve(legA.currency0, DeltaLib.amount0(dA));
        _resolve(legA.currency1, DeltaLib.amount1(dA));
        _resolve(legB.currency0, DeltaLib.amount0(dB));
        _resolve(legB.currency1, DeltaLib.amount1(dB));
        return abi.encode(dA, dB);
    }

    function _resolve(address currency, int128 delta) private {
        if (delta < 0) {
            PM.sync(currency);
            IERC20(currency).transfer(address(PM), uint256(uint128(-delta)));
            PM.settle();
        } else if (delta > 0) {
            PM.take(currency, address(this), uint256(uint128(delta)));
        }
    }

    receive() external payable {}
}

/// @notice Swaps, then tries to clear the debt by settling a DIFFERENT currency.
///         Attack A6.
contract WrongCurrencySettler {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function swapAndMisSettle(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, uint160 limit)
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

        // Owe currency1 (quote). Deliberately pay it with currency0 (the token).
        int128 owed1 = DeltaLib.amount1(delta);
        require(owed1 < 0, "test expects a currency1 debt");
        PM.sync(key.currency0);
        IERC20(key.currency0).transfer(address(PM), uint256(uint128(-owed1)));
        PM.settle();

        // Take the credited currency0 anyway.
        int128 got0 = DeltaLib.amount0(delta);
        if (got0 > 0) PM.take(key.currency0, address(this), uint256(uint128(got0)));
        return abi.encode(delta);
    }

    receive() external payable {}
}

/// @notice A DELIBERATELY WEAKENED hook: identical fee logic, but it exposes a
///         function that performs a swap ON BEHALF OF AN ARBITRARY CALLER.
///
/// @dev THE POSITIVE CONTROL FOR ATTACK A7, and a finding in its own right.
///      `Hooks.beforeSwap` and `Hooks.afterSwap` both open with
///      `if (msg.sender == address(self)) return (..., ZERO_DELTA, ...)`, so when
///      the hook itself is the swapper the PoolManager skips it entirely. A hook
///      that lets anyone route a swap through it therefore hands out a free,
///      permanent, complete fee exemption. This contract exists to prove that
///      mechanism is live rather than theoretical.
contract SelfSwappingHook {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);
    uint160 internal constant ALL_HOOK_MASK = uint160((1 << 14) - 1);
    uint160 internal constant REQUIRED_FLAGS = (1 << 6) | (1 << 2);

    uint16 public immutable feeBps;
    address public immutable feeRecipient;
    uint256 public afterSwapCalls;
    uint256 public feesTakenCurrency0;

    error HookAddressNotValid(address self);

    constructor(uint16 feeBps_, address feeRecipient_) {
        if ((uint160(address(this)) & ALL_HOOK_MASK) != REQUIRED_FLAGS) {
            revert HookAddressNotValid(address(this));
        }
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
    }

    function afterSwap(
        address,
        PoolKey calldata key,
        SwapParams calldata params,
        int256 delta,
        bytes calldata
    ) external returns (bytes4, int128) {
        require(msg.sender == ArcV4.POOL_MANAGER, "not pm");
        afterSwapCalls++;
        bool specifiedIsCurrency0 = (params.amountSpecified < 0) == params.zeroForOne;
        address unspec = specifiedIsCurrency0 ? key.currency1 : key.currency0;
        int128 amt = specifiedIsCurrency0 ? DeltaLib.amount1(delta) : DeltaLib.amount0(delta);
        uint256 mag = amt >= 0 ? uint256(uint128(amt)) : uint256(uint128(-amt));
        uint256 fee = (mag * feeBps) / 10_000;
        if (fee == 0) return (this.afterSwap.selector, 0);
        PM.take(unspec, feeRecipient, fee);
        if (unspec == key.currency0) feesTakenCurrency0 += fee;
        return (this.afterSwap.selector, int128(uint128(fee)));
    }

    /// @dev THE WEAKNESS. Anyone may call this; the hook becomes `msg.sender` of
    ///      `PoolManager.swap`, so `Hooks.afterSwap` short-circuits and no fee
    ///      is charged. The proceeds are handed straight to the caller.
    function swapFor(PoolKey calldata key, bool zeroForOne, int256 amountSpecified, address beneficiary)
        external
        returns (int256)
    {
        return abi.decode(PM.unlock(abi.encode(key, zeroForOne, amountSpecified, beneficiary)), (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, bool zeroForOne, int256 amountSpecified, address beneficiary) =
            abi.decode(data, (PoolKey, bool, int256, address));

        int256 delta = PM.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: amountSpecified,
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1
            }),
            ""
        );
        _resolve(key.currency0, DeltaLib.amount0(delta), beneficiary);
        _resolve(key.currency1, DeltaLib.amount1(delta), beneficiary);
        return abi.encode(delta);
    }

    function _resolve(address currency, int128 delta, address beneficiary) private {
        if (delta < 0) {
            PM.sync(currency);
            IERC20(currency).transfer(address(PM), uint256(uint128(-delta)));
            PM.settle();
        } else if (delta > 0) {
            PM.take(currency, beneficiary, uint256(uint128(delta)));
        }
    }

    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
                            Q1 - THE ATTACK TABLE

    Ground rule 5 governs this whole contract: an attack that fails to
    bypass is only a finding if the SAME attack is shown succeeding against
    a deliberately weakened target in the SAME run. An attack that cannot
    succeed anywhere proves nothing.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeHookAttackTest is HookTakeBase {
    /*========================= A1 - ERC-6909 CLAIM =========================*/

    /// @notice A1. Take the output as an ERC-6909 claim instead of an ERC-20
    ///         transfer - the vector that killed the token-level tax.
    ///
    /// @dev RESULT: NO BYPASS. The fee is applied to the delta inside `swap()`
    ///      (`swapDelta = swapDelta - hookDelta`), and the claim is minted from
    ///      the already-reduced delta.
    function test_A1_erc6909ClaimDoesNotBypassTheHook() public {
        V4ClaimSwapper claimer = new V4ClaimSwapper();
        fundUsdc6(address(claimer), SWAP_USDC6 * 2);

        assertEq(IERC20(address(token)).balanceOf(feeSink), 0, "control: sink starts empty");
        int256 delta = claimer.swapTakingClaims(key, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);
        int128 got0 = DeltaLib.amount0(delta);

        assertGt(got0, 0, "NO-OP: the claim swap credited nothing");
        assertGe(_currentTick(), tickLower, "the swap never entered the range");
        assertEq(hook.afterSwapCalls(), 1, "the hook was not invoked");

        uint256 collected = IERC20(address(token)).balanceOf(feeSink);
        assertGt(collected, 0, "BYPASSED: the hook collected nothing from a claim take");

        // The claim the attacker holds is NET of the fee.
        uint256 claimBal = _claim(address(claimer), address(token));
        assertEq(claimBal, uint256(uint128(got0)), "claim does not equal the (reduced) delta");
        assertEq(collected, (claimBal + collected) * FEE_BPS / 10_000, "fee is not 5% of gross");

        // And no ERC-20 moved at all - so this really was the claim path.
        assertEq(IERC20(address(token)).balanceOf(address(claimer)), 0, "the claimer took ERC-20 after all");

        emit log_named_uint("A1 claim held by attacker (net)", claimBal);
        emit log_named_uint("A1 hook collected              ", collected);
    }

    /// @notice A1 POSITIVE CONTROL. The identical attack against the
    ///         TRANSFER-BASED tax, in the same run, DOES bypass completely.
    ///
    /// @dev Without this, "the hook still collected" would not distinguish a
    ///      robust hook from an attack that never worked. `MinimalTaxToken` is
    ///      the previous spike's fixture and its bypass is that spike's
    ///      load-bearing result; it is re-run here as the control rather than
    ///      cited.
    function test_A1_positiveControl_sameAttackBypassesTheTransferTax() public {
        MinimalTaxToken taxTok = _deployTaxTokenBelowUsdc();
        taxTok.configure(ArcV4.POOL_MANAGER, FEE_BPS, FEE_BPS, 0);

        PoolKey memory k = PoolKey({
            currency0: address(taxTok),
            currency1: Arc.USDC,
            fee: FEE,
            tickSpacing: SPACING,
            hooks: address(0) // no hook - the token taxes itself
        });
        bytes32 pid = keccak256(abi.encode(k));
        int24 st = PM.initialize(k, sqrtPriceX96For(address(taxTok), PRICE_TOKENS18, PRICE_USDC6));
        int24 lo = ((st / SPACING) + 1) * SPACING;

        DirectCustody lp2 = new DirectCustody();
        lp2.configure(k, lo, lo + SPACING * 20);
        taxTok.setExempt(address(lp2), true);
        taxTok.transfer(address(lp2), 1e26);
        lp2.open(LIQUIDITY);

        V4ClaimSwapper claimer = new V4ClaimSwapper();
        fundUsdc6(address(claimer), SWAP_USDC6 * 2);
        int256 delta = claimer.swapTakingClaims(k, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);

        assertGt(DeltaLib.amount0(delta), 0, "NO-OP: control swap credited nothing");
        assertGe(_tickOf(pid), lo, "control swap never entered the range");
        assertEq(taxTok.taxAccrued(), 0, "THE CONTROL DID NOT FIRE: the transfer tax collected something");

        emit log_string("A1 control: the SAME attack takes 100% of the fee off a transfer-based tax");
    }

    /*================ A2 - A SECOND POOL WITH NO HOOK ======================*/

    /// @notice A2. Route through a second pool of the SAME token with no hook.
    /// @dev RESULT: **BYPASS SUCCEEDS.** This is the real limit of a hook-taken
    ///      fee and it is not a defect in the hook - a hook can only tax the
    ///      pools whose `PoolKey` names it.
    function test_A2_secondPoolWithoutTheHookIsUntaxed() public {
        PoolKey memory bare = PoolKey({
            currency0: address(token), currency1: Arc.USDC, fee: FEE, tickSpacing: SPACING, hooks: address(0)
        });
        bytes32 pid = keccak256(abi.encode(bare));
        assertTrue(pid != poolId, "the two keys must be different pools");

        int24 st = PM.initialize(bare, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        int24 lo = ((st / SPACING) + 1) * SPACING;

        DirectCustody lp2 = new DirectCustody();
        lp2.configure(bare, lo, lo + SPACING * 20);
        token.transfer(address(lp2), 1e26);
        lp2.open(LIQUIDITY);

        V4Swapper s2 = new V4Swapper();
        uint256 before = IERC20(address(token)).balanceOf(address(s2));
        int256 delta = _buy(s2, bare, SWAP_USDC6);
        int128 got0 = DeltaLib.amount0(delta);

        assertGt(got0, 0, "NO-OP: the unhooked swap bought nothing");
        assertGe(_tickOf(pid), lo, "the unhooked swap never entered the range");

        assertEq(hook.afterSwapCalls(), 0, "the hook ran on a pool that does not name it");
        assertEq(IERC20(address(token)).balanceOf(feeSink), 0, "the hook collected from another pool");
        assertEq(
            IERC20(address(token)).balanceOf(address(s2)) - before,
            uint256(uint128(got0)),
            "the swapper received less than the full delta"
        );
        emit log_string("A2 BYPASS SUCCEEDS: a same-token pool without the hook is untaxed");
        emit log_named_uint("A2 attacker received untaxed", uint256(uint128(got0)));
    }

    /*============= A3 - DIRECT UNLOCK, NO ROUTER ANYWHERE =================*/

    /// @notice A3. Unlock the PoolManager directly and swap with no router.
    /// @dev RESULT: NO BYPASS. Worth stating explicitly because it is what
    ///      every swapper in these spikes already does - `V4Swapper` calls
    ///      `PM.unlock` itself and settles by hand. There is no router in any of
    ///      these tests, so every other result here is ALREADY a direct-unlock
    ///      result. This test only makes that visible.
    function test_A3_directUnlockNoRouterStillPaysTheFee() public {
        int256 delta = _buy(swapper, key, SWAP_USDC6);
        assertGt(DeltaLib.amount0(delta), 0, "NO-OP");
        assertEq(hook.afterSwapCalls(), 1, "the hook was not invoked on a raw unlock");
        assertGt(IERC20(address(token)).balanceOf(feeSink), 0, "BYPASSED via raw unlock");
        emit log_string("A3 no bypass: the hook is called by PoolManager.swap, not by a router");
    }

    /// @notice A3b. `modifyLiquidity` is NOT taxed by this hook, and that is a
    ///         permission fact rather than an oversight.
    /// @dev The address carries no `beforeAddLiquidity` / `afterAddLiquidity`
    ///      bit, so the PoolManager never calls those entry points. The LP open
    ///      in `setUp` is therefore free - which is exactly why this design needs
    ///      no exemption list (see Q2).
    function test_A3b_modifyLiquidityIsNotTaxed() public {
        assertEq(hook.afterSwapCalls(), 0, "control: nothing has swapped yet");
        DirectCustody lp2 = new DirectCustody();
        lp2.configure(key, tickLower, tickUpper);
        token.transfer(address(lp2), 1e26);
        uint256 before = IERC20(address(token)).balanceOf(address(lp2));
        lp2.open(LIQUIDITY);

        assertLt(IERC20(address(token)).balanceOf(address(lp2)), before, "NO-OP: the open cost nothing");
        assertEq(hook.afterSwapCalls(), 0, "afterSwap ran on a liquidity change");
        assertEq(IERC20(address(token)).balanceOf(feeSink), 0, "the hook taxed an LP add");
        emit log_string("A3b: adding liquidity is untaxed - no exemption list required");
    }

    /*======================== A4 - DONATE =================================*/

    /// @notice A4. `donate()`.
    /// @dev RESULT: NOT TAXED, AND NOT A BYPASS EITHER. `PoolManager.donate`
    ///      has no hook-delta accounting at all - its only
    ///      `_accountPoolBalanceDelta` is for `msg.sender`, and `Hooks.sol` has
    ///      no DONATE_RETURNS_DELTA flag - so a return-delta hook structurally
    ///      cannot charge on it. But donate PAYS value INTO the pool for the
    ///      LPs; it takes nothing out, so it is not a route by which a trader
    ///      acquires the token.
    function test_A4_donateIsNotTaxedButIsNotAnExitEither() public {
        // Price must be in range for a donate to be accepted (it needs liquidity).
        _buy(swapper, key, SWAP_USDC6);
        uint256 sinkAfterSwap = IERC20(address(token)).balanceOf(feeSink);
        assertGt(sinkAfterSwap, 0, "setup: the swap should have paid a fee");

        V4Donor donor = new V4Donor();
        token.transfer(address(donor), 1_000e18);
        uint256 donorBefore = IERC20(address(token)).balanceOf(address(donor));

        donor.donate(key, 1_000e18, 0);

        assertEq(
            IERC20(address(token)).balanceOf(address(donor)),
            donorBefore - 1_000e18,
            "NO-OP: the donate moved nothing"
        );
        assertEq(hook.afterSwapCalls(), 1, "afterSwap ran on a donate");
        assertEq(IERC20(address(token)).balanceOf(feeSink), sinkAfterSwap, "the hook charged on a donate");
        emit log_string("A4: donate is untaxed by construction, and moves value INTO the pool");
    }

    /*=================== A6 - SETTLE A DIFFERENT CURRENCY ==================*/

    /// @notice A6. Pay the quote debt with the token instead.
    /// @dev RESULT: NO BYPASS - it does not even settle. Deltas are per-currency
    ///      and `unlock` requires every one of them to be zero at close.
    function test_A6_settlingTheWrongCurrencyDoesNotClearTheDebt() public {
        WrongCurrencySettler bad = new WrongCurrencySettler();
        fundUsdc6(address(bad), SWAP_USDC6 * 2);
        token.transfer(address(bad), 1e24);

        // Expected to fail, so it goes through the fixture's snapshot path: the
        // shim moves USDC with `vm.deal`, which Foundry does not journal.
        (bool ok, bytes memory ret) = callAndRollBack(
            address(bad),
            abi.encodeWithSignature(
                "swapAndMisSettle((address,address,uint24,int24,address),bool,int256,uint160)",
                key,
                false,
                -int256(SWAP_USDC6),
                TickMath.MAX_SQRT_RATIO - 1
            )
        );
        assertFalse(ok, "settling the wrong currency SUCCEEDED");
        emit log_named_bytes("A6 revert data", ret);

        // POSITIVE CONTROL: the correct settlement through the same shape works.
        int256 delta = _buy(swapper, key, SWAP_USDC6);
        assertGt(DeltaLib.amount0(delta), 0, "control failed: a correct swap should settle");
        assertGt(IERC20(address(token)).balanceOf(feeSink), 0, "control failed: no fee on a correct swap");
    }

    /*========================= HELPERS ====================================*/

    function _claim(address who, address currency) internal returns (uint256) {
        (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER
            .call(abi.encodeWithSignature("balanceOf(address,uint256)", who, uint256(uint160(currency))));
        assertTrue(ok && ret.length == 32, "6909 balanceOf did not answer");
        return abi.decode(ret, (uint256));
    }

    /// @dev Same nonce-walk as `ArcPoolFixture.deployMockTokenBelowUsdc`, for
    ///      the previous spike's taxed-token type.
    function _deployTaxTokenBelowUsdc() internal returns (MinimalTaxToken t) {
        for (uint256 i = 0; i < 64; i++) {
            uint64 nonce = uint64(vm.getNonce(address(this)));
            if (uint160(vm.computeCreateAddress(address(this), nonce)) < uint160(Arc.USDC)) {
                t = new MinimalTaxToken(1e27);
                require(!usdcIsToken0(address(t)), "prediction missed");
                return t;
            }
            vm.setNonce(address(this), nonce + 1);
        }
        revert("no address below USDC within 64 nonces");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        A5 / A7 - MULTI-HOP, AND THE HOOK-IS-THE-SWAPPER SKIP
//////////////////////////////////////////////////////////////////////////*/
contract SpikeHookAttackTwoTest is HookTakeBase {
    MockToken internal tokenB;
    PoolKey internal bareKeyB; // (tokenB, USDC), no hook - the FIRST leg
    bytes32 internal poolIdB;

    function setUp() public override {
        super.setUp();

        tokenB = deployMockTokenBelowUsdc("HopTok", "HOP", 1e27);
        require(!usdcIsToken0(address(tokenB)), "tokenB must be currency0");

        bareKeyB = PoolKey({
            currency0: address(tokenB), currency1: Arc.USDC, fee: FEE, tickSpacing: SPACING, hooks: address(0)
        });
        poolIdB = keccak256(abi.encode(bareKeyB));

        // Leg A must be able to SELL tokenB for USDC, so it needs quote-side
        // liquidity. A single-sided-above-spot position has none below spot, so
        // this pool is seeded and then primed into range - the exact defect that
        // produced two false results in the previous spike.
        int24 stB = PM.initialize(bareKeyB, sqrtPriceX96For(address(tokenB), PRICE_TOKENS18, PRICE_USDC6));
        int24 loB = ((stB / SPACING) + 1) * SPACING;

        DirectCustody lpB = new DirectCustody();
        lpB.configure(bareKeyB, loB, loB + SPACING * 20);
        tokenB.transfer(address(lpB), 1e26);
        lpB.open(LIQUIDITY);

        V4Swapper primerB = new V4Swapper();
        fundUsdc6(address(primerB), 40_000_000);
        primerB.swap(bareKeyB, false, -int256(20_000_000), TickMath.MAX_SQRT_RATIO - 1);
        require(_tickOf(poolIdB) >= loB, "leg-A pool was not primed into range");

        // THE HOOKED POOL IS DELIBERATELY *NOT* PRIMED, and the first version
        // of this file primed it and broke.
        //
        // Leg B is a BUY, and the hooked pool's position sits entirely ABOVE
        // spot, so a buy jumps the empty region for free and fills - no priming
        // needed. Priming it with 20 USDC instead EXHAUSTED the whole
        // single-sided range and pinned the price at the upper bound, so leg B
        // then reverted `PriceLimitAlreadyExceeded(0xfffd..8d25, 0xfffd..8d25)`
        // = `MAX_SQRT_RATIO - 1` on both operands.
        //
        // That is the mirror image of the previous spike's defect: it
        // UNDER-primed and got silent no-ops; this OVER-primed and got a loud
        // revert. Only leg A needs priming, because only a SELL needs liquidity
        // below spot.
    }

    /// @notice A5. A two-leg route in ONE unlock where the taxed pool is the
    ///         SECOND leg: tokenB -> USDC (unhooked) -> token (hooked).
    /// @dev RESULT: NO BYPASS. `PoolManager.swap` invokes the hook per POOL, not
    ///      per unlock or per transaction, so an intermediate or terminal leg on
    ///      a hooked pool is charged exactly as a standalone swap would be.
    function test_A5_multiHopRouteStillPaysOnTheHookedLeg() public {
        uint256 sinkBefore = IERC20(address(token)).balanceOf(feeSink);
        uint256 callsBefore = hook.afterSwapCalls();

        V4MultiHopSwapper hopper = new V4MultiHopSwapper();
        tokenB.transfer(address(hopper), 200_000e18);

        (int256 dA, int256 dB) = hopper.twoHop(bareKeyB, true, -int256(50_000e18), key, false);

        // NO-OP GUARDS on BOTH legs.
        assertLt(DeltaLib.amount0(dA), 0, "NO-OP: leg A spent no tokenB");
        assertGt(DeltaLib.amount1(dA), 0, "NO-OP: leg A received no quote");
        assertLt(DeltaLib.amount1(dB), 0, "NO-OP: leg B spent no quote");
        assertGt(DeltaLib.amount0(dB), 0, "NO-OP: leg B bought no token");

        assertEq(hook.afterSwapCalls(), callsBefore + 1, "the hook did not fire on the hooked leg");

        uint256 collected = IERC20(address(token)).balanceOf(feeSink) - sinkBefore;
        uint256 received = IERC20(address(token)).balanceOf(address(hopper));
        assertGt(collected, 0, "BYPASSED: a multi-hop route paid nothing");
        assertEq(collected, (received + collected) * FEE_BPS / 10_000, "fee is not 5% of the leg's gross");

        emit log_named_uint("A5 hopper received (net)", received);
        emit log_named_uint("A5 hook collected       ", collected);
        emit log_string("A5 no bypass: the hook fires per POOL, not per unlock");
    }

    /// @notice A7. THE BUILT-IN SKIP. `Hooks.beforeSwap` and `Hooks.afterSwap`
    ///         both short-circuit when `msg.sender == address(self)`.
    ///
    /// @dev RESULT: **BYPASS SUCCEEDS, COMPLETELY**, against any hook that lets
    ///      a caller route a swap through it. This is not in the brief's list
    ///      and it is the most dangerous thing in this spike, because the
    ///      weakness is a plausible convenience feature rather than a bug.
    ///
    ///      Both halves are measured in one run: the same hook charges the full
    ///      fee on an ordinary swap, and ZERO through its own `swapFor`.
    function test_A7_hookIsSkippedWhenTheHookItselfIsTheSwapper() public {
        SelfSwappingHook weak = SelfSwappingHook(payable(_mineAndDeploySelfSwapping()));
        PoolKey memory k = _hookedKey(address(weak));
        bytes32 pid = keccak256(abi.encode(k));

        int24 st = PM.initialize(k, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        int24 lo = ((st / SPACING) + 1) * SPACING;
        DirectCustody lpW = new DirectCustody();
        lpW.configure(k, lo, lo + SPACING * 20);
        token.transfer(address(lpW), 1e26);
        lpW.open(LIQUIDITY);

        // --- HALF ONE: an ordinary swap pays the full fee (positive control) ---
        V4Swapper honest = new V4Swapper();
        int256 d1 = _buy(honest, k, SWAP_USDC6);
        assertGt(DeltaLib.amount0(d1), 0, "NO-OP: the honest swap bought nothing");
        assertGe(_tickOf(pid), lo, "the honest swap never entered the range");
        uint256 paidHonestly = IERC20(address(token)).balanceOf(feeSink);
        assertGt(paidHonestly, 0, "CONTROL FAILED: the weakened hook charges nothing even normally");
        assertEq(weak.afterSwapCalls(), 1, "the hook was not invoked on the honest swap");

        // --- HALF TWO: the identical swap routed THROUGH the hook pays zero ---
        address attacker = address(0xA77ACC);
        fundUsdc6(address(weak), SWAP_USDC6 * 2);
        uint256 sinkBefore = IERC20(address(token)).balanceOf(feeSink);
        uint256 callsBefore = weak.afterSwapCalls();

        int256 d2 = weak.swapFor(k, false, -int256(SWAP_USDC6), attacker);

        assertGt(DeltaLib.amount0(d2), 0, "NO-OP: the attacker's swap bought nothing");
        assertGt(IERC20(address(token)).balanceOf(attacker), 0, "the attacker received nothing");
        assertEq(
            IERC20(address(token)).balanceOf(attacker),
            uint256(uint128(DeltaLib.amount0(d2))),
            "the attacker received less than the full delta"
        );
        assertEq(weak.afterSwapCalls(), callsBefore, "afterSwap ran - the skip did not happen");
        assertEq(IERC20(address(token)).balanceOf(feeSink), sinkBefore, "a fee was charged after all");

        emit log_named_uint("A7 fee on an ordinary swap  ", paidHonestly);
        emit log_named_uint("A7 attacker took, fee-free  ", IERC20(address(token)).balanceOf(attacker));
        emit log_string("A7 BYPASS SUCCEEDS: msg.sender == address(self) skips the hook entirely");
    }

    function _mineAndDeploySelfSwapping() internal returns (address) {
        bytes memory initCode =
            abi.encodePacked(type(SelfSwappingHook).creationCode, abi.encode(FEE_BPS, feeSink));
        bytes32 ich = keccak256(initCode);
        for (uint256 i = 1; i < 500_000; ++i) {
            bytes32 salt = bytes32(i);
            address cand = vm.computeCreate2Address(salt, ich, address(this));
            if ((uint160(cand) & ALL_HOOK_MASK) == HOOK_FLAGS) {
                SelfSwappingHook h = new SelfSwappingHook{salt: salt}(FEE_BPS, feeSink);
                require(address(h) == cand, "create2 prediction missed");
                return address(h);
            }
        }
        revert("no salt found");
    }
}

/// @notice `ArgusTaxToken._update`'s branch structure with NO instrumentation.
///
/// @dev EXISTS BECAUSE THE FIRST GAS MEASUREMENT WAS MEASURING MY OWN PROBE.
///      `MinimalTaxToken` (the previous spike's fixture) writes a `lastBranch`
///      STRING on every transfer so tests can assert which branch ran. That is
///      an SSTORE of ~20k gas that `ArgusTaxToken` does not have, and it made
///      the wallet-to-wallet comparison look like a 27,215-gas saving when most
///      of it was the instrument. This carries the branches and nothing else.
contract BranchOnlyTaxToken is ERC20 {
    address public mainPool;
    uint16 public buyTaxBps;
    uint16 public sellTaxBps;
    mapping(address => bool) public isExempt;

    constructor(uint256 supply) ERC20("BranchTok", "BRT") {
        isExempt[address(0)] = true;
        isExempt[msg.sender] = true;
        _mint(msg.sender, supply);
    }

    function configure(address pool_, uint16 buyBps, uint16 sellBps) external {
        mainPool = pool_;
        buyTaxBps = buyBps;
        sellTaxBps = sellBps;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (isExempt[from] || isExempt[to]) {
            super._update(from, to, value);
            return;
        }
        if (from == mainPool) {
            uint256 t = (value * buyTaxBps) / 10_000;
            if (t != 0) {
                super._update(from, address(this), t);
                super._update(from, to, value - t);
            } else {
                super._update(from, to, value);
            }
        } else if (to == mainPool) {
            super._update(from, to, value);
            uint256 sur = (value * sellTaxBps) / 10_000;
            uint256 rem = balanceOf(from);
            if (sur > rem) sur = rem;
            if (sur != 0) super._update(from, address(this), sur);
        } else {
            super._update(from, to, value);
        }
    }
}

/*//////////////////////////////////////////////////////////////////////////
        Q2 - WHAT A HOOK-TAKEN FEE DOES TO THE TOKEN

    Measured, not reasoned. The prototype's pool already uses a PLAIN
    `MockToken` with no `_update` override at all, so §1.2's collection is
    itself the first half of the answer: a hook taxes an ordinary ERC-20
    correctly. This adds the parts that need their own measurement.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeHookQ2TokenTest is HookTakeBase {
    /// @notice The single most consequential difference, measured head to head.
    ///
    /// @dev `ArgusTaxToken.sol:364-372` concedes that **a max-sell pays ZERO
    ///      sell tax**, with the algebra: the pool must receive exactly `A`, so
    ///      the debit is `A + A*t`, and if `A == B` that exceeds the balance, so
    ///      the surcharge clamps to zero or the transfer reverts. Reverting was
    ///      explicitly rejected as honeypot-shaped, so the clamp stands.
    ///
    ///      Under a hook the fee comes out of the OUTPUT delta, which has no
    ///      such constraint. This runs both in one test.
    function test_Q2_maxSellPaysZeroUnderTheTokenTaxAndFullFeeUnderTheHook() public {
        // ---------- half one: the transfer-based tax, max-sell ----------
        MinimalTaxToken taxTok = _deployTaxTokenBelowUsdc();
        taxTok.configure(ArcV4.POOL_MANAGER, FEE_BPS, FEE_BPS, 0);

        PoolKey memory kt = PoolKey({
            currency0: address(taxTok), currency1: Arc.USDC, fee: FEE, tickSpacing: SPACING, hooks: address(0)
        });
        bytes32 pidT = keccak256(abi.encode(kt));
        int24 stT = PM.initialize(kt, sqrtPriceX96For(address(taxTok), PRICE_TOKENS18, PRICE_USDC6));
        int24 loT = ((stT / SPACING) + 1) * SPACING;

        DirectCustody lpT = new DirectCustody();
        lpT.configure(kt, loT, loT + SPACING * 20);
        taxTok.setExempt(address(lpT), true);
        taxTok.transfer(address(lpT), 1e26);
        lpT.open(LIQUIDITY);

        // Prime into range so a SELL has somewhere to go (ground rule 6).
        V4Swapper primerT = new V4Swapper();
        taxTok.setExempt(address(primerT), true);
        fundUsdc6(address(primerT), 40_000_000);
        primerT.swap(kt, false, -int256(20_000_000), TickMath.MAX_SQRT_RATIO - 1);
        require(_tickOf(pidT) >= loT, "tax pool not primed");
        assertEq(taxTok.taxAccrued(), 0, "priming banked tax");

        // A seller whose balance is EXACTLY what they sell - the max-sell case.
        V4Swapper maxSeller = new V4Swapper();
        uint256 sellAmount = 50_000e18;
        taxTok.transfer(address(maxSeller), sellAmount);
        assertEq(taxTok.balanceOf(address(maxSeller)), sellAmount, "setup: balance must equal the sale");

        int256 dT = maxSeller.swap(kt, true, -int256(sellAmount), TickMath.MIN_SQRT_RATIO + 1);
        assertLt(DeltaLib.amount0(dT), 0, "NO-OP: the max-sell moved no token");
        assertGt(DeltaLib.amount1(dT), 0, "NO-OP: the max-sell received no quote");

        uint256 taxOnMaxSell = taxTok.taxAccrued();
        assertEq(taxOnMaxSell, 0, "the documented max-sell clamp did not fire");

        // ---------- half two: the hook, identical max-sell ----------
        V4Swapper primerH = new V4Swapper();
        fundUsdc6(address(primerH), 40_000_000);
        primerH.swap(key, false, -int256(20_000_000), TickMath.MAX_SQRT_RATIO - 1);
        require(_currentTick() >= tickLower, "hooked pool not primed");
        uint256 sinkBefore = IERC20(Arc.USDC).balanceOf(feeSink);

        V4Swapper maxSellerH = new V4Swapper();
        token.transfer(address(maxSellerH), sellAmount);
        assertEq(IERC20(address(token)).balanceOf(address(maxSellerH)), sellAmount, "setup");

        int256 dH = maxSellerH.swap(key, true, -int256(sellAmount), TickMath.MIN_SQRT_RATIO + 1);
        assertLt(DeltaLib.amount0(dH), 0, "NO-OP: the hooked max-sell moved no token");
        assertGt(DeltaLib.amount1(dH), 0, "NO-OP: the hooked max-sell received no quote");

        // On a SELL the unspecified leg is the QUOTE, so the fee is in USDC.
        uint256 feeOnMaxSell = IERC20(Arc.USDC).balanceOf(feeSink) - sinkBefore;
        assertGt(feeOnMaxSell, 0, "THE HOOK ALSO CHARGED NOTHING ON A MAX-SELL");
        assertEq(feeOnMaxSell, hook.feesTakenCurrency1(), "hook accounting disagrees with the sink");

        emit log_named_uint("Q2 max-sell, transfer tax collected", taxOnMaxSell);
        emit log_named_uint("Q2 max-sell, hook collected (USDC) ", feeOnMaxSell);
        emit log_string("Q2: the documented zero-tax max-sell disappears under a hook");
    }

    /// @notice Wallet-to-wallet moves the FULL amount and costs less gas.
    ///
    /// @dev MEASURED AGAINST {BranchOnlyTaxToken}, NOT against the previous
    ///      spike's `MinimalTaxToken`. The first version of this test used the
    ///      latter and reported a 27,215-gas saving - but that fixture writes a
    ///      `lastBranch` string on every transfer, so most of the "saving" was
    ///      my own probe. Both numbers below are OZ `ERC20` with and without the
    ///      branch, and nothing else.
    function test_Q2_walletToWalletIsWholeAndCheaperWithoutTheOverride() public {
        BranchOnlyTaxToken taxTok = new BranchOnlyTaxToken(1e27);
        taxTok.configure(ArcV4.POOL_MANAGER, FEE_BPS, FEE_BPS);

        address alice = address(0xA11CE);
        address bob = address(0xB0B);
        taxTok.transfer(alice, 1_000e18);
        token.transfer(alice, 1_000e18);

        // Warm both recipients so the comparison is not one cold SSTORE apart.
        vm.prank(alice);
        taxTok.transfer(bob, 1e18);
        vm.prank(alice);
        IERC20(address(token)).transfer(bob, 1e18);

        vm.prank(alice);
        uint256 g0 = gasleft();
        taxTok.transfer(bob, 100e18);
        uint256 gasTaxed = g0 - gasleft();

        vm.prank(alice);
        g0 = gasleft();
        IERC20(address(token)).transfer(bob, 100e18);
        uint256 gasPlain = g0 - gasleft();

        // Both deliver the full amount - the taxed token does not tax
        // wallet-to-wallet either (ArgusTaxToken.sol:383-386). So the token is
        // NOT fee-on-transfer for wallet moves in either design; what differs is
        // that one of them still pays to ask.
        assertEq(taxTok.balanceOf(bob), 101e18, "taxed token skimmed a wallet transfer");
        assertEq(IERC20(address(token)).balanceOf(bob), 101e18, "plain token skimmed a wallet transfer");
        assertEq(taxTok.balanceOf(address(taxTok)), 0, "a wallet transfer banked tax");

        assertLt(gasPlain, gasTaxed, "the plain token is not cheaper");
        emit log_named_uint("Q2 wallet-to-wallet gas, branch token", gasTaxed);
        emit log_named_uint("Q2 wallet-to-wallet gas, plain  token", gasPlain);
        emit log_named_uint("Q2 gas saved per transfer            ", gasTaxed - gasPlain);
    }

    /// @notice The hook needs no exemption list, measured.
    /// @dev Under the transfer tax the LP had to be exempted or its own position
    ///      open took the SELL branch (the previous spike had to do exactly
    ///      that). Here `DirectCustody` is never exempted from anything - there
    ///      is nothing to be exempted from - and its open is untaxed because the
    ///      hook's ADDRESS carries no liquidity permission.
    function test_Q2_noExemptionListIsNeeded() public {
        DirectCustody lp2 = new DirectCustody();
        lp2.configure(key, tickLower, tickUpper);
        token.transfer(address(lp2), 1e26);
        uint256 before = IERC20(address(token)).balanceOf(address(lp2));
        lp2.open(LIQUIDITY);
        uint256 spent = before - IERC20(address(token)).balanceOf(address(lp2));

        assertGt(spent, 0, "NO-OP: the open cost nothing");
        assertEq(IERC20(address(token)).balanceOf(feeSink), 0, "the LP was charged");
        assertEq(hook.afterSwapCalls(), 0, "afterSwap fired on a liquidity add");
        emit log_named_uint("Q2 LP opened, untaxed, tokens in", spent);
    }

    function _deployTaxTokenBelowUsdc() internal returns (MinimalTaxToken t) {
        for (uint256 i = 0; i < 64; i++) {
            uint64 nonce = uint64(vm.getNonce(address(this)));
            if (uint160(vm.computeCreateAddress(address(this), nonce)) < uint160(Arc.USDC)) {
                t = new MinimalTaxToken(1e27);
                require(!usdcIsToken0(address(t)), "prediction missed");
                return t;
            }
            vm.setNonce(address(this), nonce + 1);
        }
        revert("no address below USDC within 64 nonces");
    }
}

/*//////////////////////////////////////////////////////////////////////////
        Q3 - WHICH CURRENCY SHOULD THE FEE BE TAKEN IN?

    The previous spike measured, on mainnet state, that a `0x3600` USDC
    credit does NOT invoke the recipient's `receive()`, while a native `take`
    is a raw `.call{value:}` and does. That was inferred from chain history
    (39 real Transfer logs into a PoolManager that has no `receive()`).

    This drives the native half directly, in a fork, through a real hook.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeHookQ3CurrencyTest is HookTakeBase {
    /// @dev sqrtPriceX96 for an arbitrary (amount0, amount1) pair.
    ///      `ArcPoolFixture.sqrtPriceX96For` hardcodes the USDC ordering and is
    ///      wrong for a pool whose currency0 is the native sentinel, so the
    ///      math is done here instead of misusing it.
    function _sqrtPriceX96(uint256 amount0, uint256 amount1) internal pure returns (uint160) {
        uint256 ratioX192 = Math.mulDiv(amount1, 1 << 192, amount0);
        uint256 sp = Math.sqrt(ratioX192);
        require(sp >= TickMath.MIN_SQRT_RATIO && sp < TickMath.MAX_SQRT_RATIO, "price out of range");
        return uint160(sp);
    }

    /// @notice Build a NATIVE-quoted pool `(0x0, token, …, hook)` with a
    ///         token-only position, then prime it so both directions can trade.
    function _standUpNativePool(address hookAddr)
        internal
        returns (PoolKey memory k, bytes32 pid, NativeV4Swapper swp)
    {
        k = PoolKey({
            currency0: address(0), currency1: address(token), fee: FEE, tickSpacing: SPACING, hooks: hookAddr
        });
        pid = keccak256(abi.encode(k));

        // 1e18 native wei (== 1 USDC at Arc's 1e12 scale) buys 1e21 token wei.
        int24 st = PM.initialize(k, _sqrtPriceX96(1e18, 1e21));

        // Token is currency1, so a single-sided TOKEN position sits entirely
        // BELOW spot - the mirror of the USDC-quoted pools in these spikes.
        int24 up = ((st / SPACING) - 1) * SPACING;
        require(up < st, "range must sit below spot");
        int24 lo = up - SPACING * 20;

        DirectCustody nlp = new DirectCustody();
        nlp.configure(k, lo, up);
        token.transfer(address(nlp), 1e26);
        nlp.open(LIQUIDITY);

        swp = new NativeV4Swapper();

        // Prime: buy token with native (price falls into the range). This also
        // puts NATIVE into the position, which the sell direction needs.
        vm.deal(address(swp), 20e18);
        int256 d = swp.swap(k, true, -int256(5e18), TickMath.MIN_SQRT_RATIO + 1);
        require(DeltaLib.amount0(d) < 0 && DeltaLib.amount1(d) > 0, "NO-OP: priming moved nothing");
        require(_tickOf(pid) <= up, "priming did not reach the range");
    }

    function _mineHookTo(address recipient) internal returns (address) {
        bytes memory initCode =
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(FEE_BPS, recipient, uint8(0)));
        bytes32 ich = keccak256(initCode);
        for (uint256 i = 1; i < 500_000; ++i) {
            bytes32 salt = bytes32(i);
            address cand = vm.computeCreate2Address(salt, ich, address(this));
            if ((uint160(cand) & ALL_HOOK_MASK) == HOOK_FLAGS) {
                FeeTakingHook h = new FeeTakingHook{salt: salt}(FEE_BPS, recipient, 0);
                require(address(h) == cand, "create2 prediction missed");
                return address(h);
            }
        }
        revert("no salt");
    }

    /// @notice A NATIVE fee DOES execute the recipient's code.
    /// @dev `PoolManager.take(address(0), to, amount)` is a raw `.call{value:}`.
    ///      Proven here by a recipient that counts what it receives - a plain
    ///      balance check could not distinguish a callback from a bare credit.
    function test_Q3_nativeFeeInvokesTheRecipientsReceive() public {
        AcceptingRecipient rcpt = new AcceptingRecipient();
        address h = _mineHookTo(address(rcpt));
        (PoolKey memory k,, NativeV4Swapper swp) = _standUpNativePool(h);

        assertEq(rcpt.received(), 0, "control: recipient starts empty");

        // SELL token for native: unspecified leg is currency0 == NATIVE, so the
        // fee is taken in native.
        token.transfer(address(swp), 200_000e18);
        int256 d = swp.swap(k, false, -int256(50_000e18), TickMath.MAX_SQRT_RATIO - 1);

        assertLt(DeltaLib.amount1(d), 0, "NO-OP: the sell moved no token");
        assertGt(DeltaLib.amount0(d), 0, "NO-OP: the sell received no native");

        assertGt(rcpt.received(), 0, "the native fee did NOT enter the recipient's receive()");
        assertEq(address(rcpt).balance, rcpt.received(), "balance and callback disagree");
        assertEq(FeeTakingHook(payable(h)).feesTakenCurrency0(), rcpt.received(), "hook accounting disagrees");

        emit log_named_uint("Q3 native fee delivered, via receive()", rcpt.received());
    }

    /// @notice AND THEREFORE A HOSTILE OR BROKEN RECIPIENT BRICKS EVERY SWAP.
    /// @dev The decisive Q3 result. A recipient whose `receive()` reverts makes
    ///      the whole swap revert, because the hook's `take` is inside
    ///      `afterSwap` which is inside `PoolManager.swap`. Nothing downstream
    ///      can trade.
    function test_Q3_nativeFeeToARejectingRecipientBricksTheSwap() public {
        RejectingRecipient bad = new RejectingRecipient();
        address h = _mineHookTo(address(bad));
        (PoolKey memory k,, NativeV4Swapper swp) = _standUpNativePool(h);

        token.transfer(address(swp), 200_000e18);

        // Expected to fail, so it goes through the fixture's snapshot path.
        (bool ok,) = callAndRollBack(
            address(swp),
            abi.encodeWithSignature(
                "swap((address,address,uint24,int24,address),bool,int256,uint160)",
                k,
                false,
                -int256(50_000e18),
                TickMath.MAX_SQRT_RATIO - 1
            )
        );
        assertFalse(ok, "a rejecting NATIVE fee recipient did NOT brick the swap");

        // POSITIVE CONTROL, same run, same pool shape: an accepting recipient
        // makes the identical swap succeed. Without it, "it reverted" could be
        // the pool, the priming or the encoding.
        AcceptingRecipient good = new AcceptingRecipient();
        address h2 = _mineHookTo(address(good));
        (PoolKey memory k2,, NativeV4Swapper swp2) = _standUpNativePool(h2);
        token.transfer(address(swp2), 200_000e18);
        int256 d = swp2.swap(k2, false, -int256(50_000e18), TickMath.MAX_SQRT_RATIO - 1);
        assertGt(DeltaLib.amount0(d), 0, "control failed: the accepting swap moved nothing");
        assertGt(good.received(), 0, "control failed: the accepting recipient got nothing");

        emit log_string("Q3: a NATIVE fee puts arbitrary recipient code on the swap path");
    }

    /// @notice The 0x3600 ERC-20 fee does NOT execute the recipient's code.
    /// @dev SHIM-CONDITIONED IN THIS FORK, and it must be labelled as such:
    ///      under `ArcNativeUsdcShim` a USDC transfer is `vm.deal`, which cannot
    ///      invoke anything. What makes this a real result is the PREVIOUS
    ///      spike's mainnet measurement - 39 real `0x3600` Transfer logs, in
    ///      successful transactions, into a PoolManager that has NO `receive()`
    ///      and no `fallback()`. This fork test shows the same hook, the same
    ///      rejecting recipient and the same fee size behaving the opposite way
    ///      from the native case.
    function test_Q3_erc20QuoteFeeToARejectingRecipientDoesNotBrickTheSwap() public {
        RejectingRecipient bad = new RejectingRecipient();
        address h = _mineHookTo(address(bad));

        PoolKey memory k = _hookedKey(h);
        bytes32 pid = keccak256(abi.encode(k));
        int24 st = PM.initialize(k, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        int24 lo = ((st / SPACING) + 1) * SPACING;

        DirectCustody lp2 = new DirectCustody();
        lp2.configure(k, lo, lo + SPACING * 20);
        token.transfer(address(lp2), 1e26);
        lp2.open(LIQUIDITY);

        // Prime into range, then SELL so the fee lands on the QUOTE leg (USDC).
        V4Swapper primer = new V4Swapper();
        fundUsdc6(address(primer), 40_000_000);
        primer.swap(k, false, -int256(20_000_000), TickMath.MAX_SQRT_RATIO - 1);
        require(_tickOf(pid) >= lo, "not primed");

        V4Swapper seller = new V4Swapper();
        token.transfer(address(seller), 200_000e18);
        int256 d = seller.swap(k, true, -int256(50_000e18), TickMath.MIN_SQRT_RATIO + 1);

        assertLt(DeltaLib.amount0(d), 0, "NO-OP: the sell moved no token");
        assertGt(DeltaLib.amount1(d), 0, "NO-OP: the sell received no quote");

        uint256 fee = FeeTakingHook(payable(h)).feesTakenCurrency1();
        assertGt(fee, 0, "no fee was taken at all");
        assertEq(IERC20(Arc.USDC).balanceOf(address(bad)), fee, "the rejecting recipient did not receive it");
        assertEq(bad.attempts(), 0, "the rejecting recipient's receive() ran");

        emit log_named_uint("Q3 ERC-20 fee delivered to a REVERTING receive()", fee);
        emit log_string("Q3: the 0x3600 leg never enters the recipient - swap unaffected");
    }

    /// @notice Gas, both ways, on the same hook code and the same fee size.
    function test_Q3_gasOfTakingTheFeeInEachCurrency() public {
        // --- native ---
        AcceptingRecipient rn = new AcceptingRecipient();
        address hn = _mineHookTo(address(rn));
        (PoolKey memory kn,, NativeV4Swapper swpN) = _standUpNativePool(hn);
        token.transfer(address(swpN), 200_000e18);
        uint256 g0 = gasleft();
        swpN.swap(kn, false, -int256(50_000e18), TickMath.MAX_SQRT_RATIO - 1);
        uint256 gasNative = g0 - gasleft();
        assertGt(rn.received(), 0, "native leg took no fee");

        // --- 0x3600 ERC-20 ---
        address re = address(0xFEE6); // EOA-shaped, so no recipient code either way
        address he = _mineHookTo(re);
        PoolKey memory ke = _hookedKey(he);
        bytes32 pide = keccak256(abi.encode(ke));
        int24 st = PM.initialize(ke, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        int24 lo = ((st / SPACING) + 1) * SPACING;
        DirectCustody lpe = new DirectCustody();
        lpe.configure(ke, lo, lo + SPACING * 20);
        token.transfer(address(lpe), 1e26);
        lpe.open(LIQUIDITY);
        V4Swapper primer = new V4Swapper();
        fundUsdc6(address(primer), 40_000_000);
        primer.swap(ke, false, -int256(20_000_000), TickMath.MAX_SQRT_RATIO - 1);
        require(_tickOf(pide) >= lo, "not primed");
        V4Swapper sellerE = new V4Swapper();
        token.transfer(address(sellerE), 200_000e18);
        g0 = gasleft();
        sellerE.swap(ke, true, -int256(50_000e18), TickMath.MIN_SQRT_RATIO + 1);
        uint256 gasErc20 = g0 - gasleft();
        assertGt(FeeTakingHook(payable(he)).feesTakenCurrency1(), 0, "erc20 leg took no fee");

        emit log_named_uint("Q3 whole-swap gas, fee taken in NATIVE ", gasNative);
        emit log_named_uint("Q3 whole-swap gas, fee taken in 0x3600 ", gasErc20);
    }
}

/// @notice A contract with NO functions, NO `receive()` and NO `fallback()`.
/// @dev For Q4. If a fee recipient can be *this*, the hook forces nothing at all
///      onto whatever contract ends up receiving the fee.
contract NoSurfaceRecipient {
    // deliberately empty
}

/*//////////////////////////////////////////////////////////////////////////
        Q4 - WHAT THE HOOK FORCES ONTO THE LOCKER'S FROZEN SURFACE

    `test/unit/ArgusFeeLocker.t.sol` freezes `ArgusFeeLocker`'s ABI against a
    hardcoded `string[15]` plus "exactly 15 functions, exactly one receive,
    zero fallback". The custody spike established that direct v4 custody adds
    exactly ONE entry - `unlockCallback(bytes)`, 15 -> 16.

    This asks what a FEE-TAKING HOOK adds ON TOP of that.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeHookQ4SurfaceTest is HookTakeBase {
    /// @notice The hook and the fee recipient are SEPARATE CONTRACTS, and the
    ///         recipient needs no surface whatsoever for an ERC-20-quoted fee.
    ///
    /// @dev This is the whole Q4 answer in one measurement. The hook's
    ///      `feeRecipient` is a plain `address`; the hook calls
    ///      `PoolManager.take(currency, feeRecipient, fee)` and never calls back
    ///      into it. With the `0x3600` quote leg that is not even a value send
    ///      (see Q3), so the recipient can be a contract with literally nothing
    ///      on it.
    function test_Q4_feeRecipientNeedsNoSurfaceAtAllForAnErc20Fee() public {
        NoSurfaceRecipient bare = new NoSurfaceRecipient();

        // It really has no callable surface: any call, with or without value,
        // must fail. NEGATIVE CONTROL for the claim being made.
        (bool anyFn,) = address(bare).call(abi.encodeWithSignature("anything()"));
        assertFalse(anyFn, "the 'no surface' recipient answered a call");
        (bool bareValue,) = address(bare).call{value: 0}("");
        assertFalse(bareValue, "the 'no surface' recipient has a receive() after all");

        address h = _mineHookTo(address(bare));
        PoolKey memory k = _hookedKey(h);
        bytes32 pid = keccak256(abi.encode(k));
        int24 st = PM.initialize(k, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        int24 lo = ((st / SPACING) + 1) * SPACING;

        DirectCustody lp2 = new DirectCustody();
        lp2.configure(k, lo, lo + SPACING * 20);
        token.transfer(address(lp2), 1e26);
        lp2.open(LIQUIDITY);

        V4Swapper s2 = new V4Swapper();
        int256 d = _buy(s2, k, SWAP_USDC6);
        assertGt(DeltaLib.amount0(d), 0, "NO-OP: the swap bought nothing");
        assertGe(_tickOf(pid), lo, "the swap never entered the range");

        uint256 fee = IERC20(address(token)).balanceOf(address(bare));
        assertGt(fee, 0, "the surfaceless recipient received nothing");
        assertEq(fee, FeeTakingHook(payable(h)).feesTakenCurrency0(), "hook accounting disagrees");

        emit log_named_uint("Q4 fee delivered to a contract with ZERO functions", fee);
    }

    /// @notice The locker's frozen list is UNCHANGED by the hook.
    /// @dev Read from the compiled artifact, the same way the locker's own test
    ///      does, rather than from my reading of the source.
    function test_Q4_lockerAbiIsUntouchedByTheHookDesign() public {
        string memory json = vm.readFile("out/ArgusFeeLocker.sol/ArgusFeeLocker.json");
        string[] memory sigs = vm.parseJsonKeys(json, ".methodIdentifiers");

        uint256 functions;
        uint256 receives;
        uint256 fallbacks;
        for (uint256 i; i < 256; ++i) {
            string memory key_ = string.concat(".abi[", vm.toString(i), "]");
            if (!vm.keyExistsJson(json, key_)) break;
            bytes32 kind = keccak256(bytes(vm.parseJsonString(json, string.concat(key_, ".type"))));
            if (kind == keccak256(bytes("function"))) ++functions;
            else if (kind == keccak256(bytes("receive"))) ++receives;
            else if (kind == keccak256(bytes("fallback"))) ++fallbacks;
        }

        assertEq(sigs.length, 15, "the locker's surface changed");
        assertEq(functions, 15, "function count changed");
        assertEq(receives, 1, "the locker should still have exactly one receive()");
        assertEq(fallbacks, 0, "a fallback appeared");

        emit log_named_uint("Q4 locker functions (unchanged)", functions);
        emit log_named_uint("Q4 locker receives  (unchanged)", receives);
        emit log_named_uint("Q4 locker fallbacks (unchanged)", fallbacks);
    }

    /// @notice The hook's OWN surface, enumerated from its artifact.
    /// @dev What a fee-taking hook must expose is one entry point plus whatever
    ///      the prototype added for observability. Only `afterSwap` is forced.
    function test_Q4_printTheHooksOwnSurface() public {
        string memory json = vm.readFile("out/SpikeV4HookTake.t.sol/FeeTakingHook.json");
        string[] memory sigs = vm.parseJsonKeys(json, ".methodIdentifiers");
        emit log_string("---- FeeTakingHook external surface ----");
        for (uint256 i; i < sigs.length; ++i) {
            emit log_string(string.concat("  ", sigs[i]));
        }
        emit log_named_uint("FeeTakingHook entries", sigs.length);
    }

    function _mineHookTo(address recipient) internal returns (address) {
        bytes memory initCode =
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(FEE_BPS, recipient, uint8(0)));
        bytes32 ich = keccak256(initCode);
        for (uint256 i = 1; i < 500_000; ++i) {
            bytes32 salt = bytes32(i);
            address cand = vm.computeCreate2Address(salt, ich, address(this));
            if ((uint160(cand) & ALL_HOOK_MASK) == HOOK_FLAGS) {
                FeeTakingHook h = new FeeTakingHook{salt: salt}(FEE_BPS, recipient, 0);
                require(address(h) == cand, "create2 prediction missed");
                return address(h);
            }
        }
        revert("no salt");
    }
}
