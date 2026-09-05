// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPoolFixture} from "../utils/ArcPoolFixture.sol";
import {MockToken} from "../utils/Fixtures.sol";
import {
    ArcV4,
    DeltaLib,
    IPermit2Min,
    IPoolManagerMin,
    IPositionManagerMin,
    IStateViewMin,
    ModifyLiquidityParams,
    PoolKey,
    SwapParams,
    V4Actions
} from "../utils/ArcV4.sol";
import {DirectCustody, PosmCustody, V4Swapper} from "./SpikeV4Custody.t.sol";
import {FeeTakingHook} from "./SpikeV4HookTake.t.sol";

/*//////////////////////////////////////////////////////////////////////////
                       THE HOOK FLAG TABLE, USED HERE

    Transcribed from `tools/spike-hook-decode.mjs`, which the constraints
    document validated against two live Arc hooks. Only the first two rows
    have ever been EXERCISED in this tree (every prior spike was
    afterSwap-only); Q3 is the first thing here to drive the beforeSwap pair,
    and it proves the bit positions by execution rather than by transcription
    - a wrong bit means the PoolManager silently never calls the hook, which
    every Q3 assertion is shaped to catch.
//////////////////////////////////////////////////////////////////////////*/
library HookFlags {
    uint160 internal constant ALL = uint160((1 << 14) - 1);
    uint160 internal constant BEFORE_SWAP = 1 << 7;
    uint160 internal constant AFTER_SWAP = 1 << 6;
    uint160 internal constant BEFORE_SWAP_RETURNS_DELTA = 1 << 3;
    uint160 internal constant AFTER_SWAP_RETURNS_DELTA = 1 << 2;
}

/*//////////////////////////////////////////////////////////////////////////
                        Q1 - THE TWO CUSTODY SHAPES

    Both are THROWAWAY. Neither is a proposal. The only property that
    matters is the ABSENCE set, and it is asserted against the compiled
    artifact rather than against this source, so an inherited or
    auto-generated function cannot slip past.
//////////////////////////////////////////////////////////////////////////*/

/// @notice A v4-NFT locker with `ArgusFeeLocker`'s absence set: no withdraw, no
///         rescue, no sweep, no emergency, no owner, no decreaseLiquidity, no
///         transfer, no approve.
///
/// @dev SHAPED AFTER THE REAL CONTRACT, NOT INVENTED. `src/ArgusFeeLocker.sol`
///      is a v3 locker; its state-changing surface is exactly
///      `initialize` / `bindPosition` / `collect` / `claim` plus
///      `onERC721Received` and a `receive()`, and
///      `test/unit/ArgusFeeLocker.t.sol` freezes that list against the
///      artifact. This is the same five entries retargeted at v4's
///      PositionManager. `test_Q1_lockerShapeMatchesTheRealLockersAbsenceSet`
///      asserts the real contract and this one carry the SAME absence set, so
///      "locker-shaped" is a measurement rather than my assertion.
///
///      THE ONE LINE Q1 TURNS ON is in {collect}: the DECREASE_LIQUIDITY
///      action's liquidity argument is the literal `0`, not a parameter. v4 has
///      no separate `collect` entry point - a fee harvest IS a decrease of zero
///      - so the difference between "harvest fees" and "withdraw the principal"
///      is one number in one `abi.encode`, and on this contract that number is
///      not reachable from outside.
contract LockerShapedV4 {
    IPositionManagerMin private constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);

    address public portal;
    address public treasury;
    uint256 public positionId;

    PoolKey private _key;
    bool private _bound;
    bool private _initialized;

    error AlreadyInitialized();
    error NotPortal();
    error PositionAlreadyBound();
    error PositionNotBound();
    error NotPositionOwner();

    function initialize(address treasury_) external {
        if (_initialized) revert AlreadyInitialized();
        _initialized = true;
        portal = msg.sender;
        treasury = treasury_;
    }

    function bindPosition(uint256 tokenId, PoolKey calldata key_) external {
        if (msg.sender != portal) revert NotPortal();
        if (_bound) revert PositionAlreadyBound();
        if (POSM.ownerOf(tokenId) != address(this)) revert NotPositionOwner();
        _bound = true;
        positionId = tokenId;
        _key = key_;
    }

    /// @notice v4's fee harvest: DECREASE_LIQUIDITY with a liquidity of ZERO,
    ///         then TAKE_PAIR to this contract.
    function collect() external returns (uint256 amount0, uint256 amount1) {
        if (!_bound) revert PositionNotBound();

        uint256 before0 = IERC20(_key.currency0).balanceOf(address(this));
        uint256 before1 = IERC20(_key.currency1).balanceOf(address(this));

        bytes memory actions = abi.encodePacked(V4Actions.DECREASE_LIQUIDITY, V4Actions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        // THE LITERAL ZERO. Not a parameter, not a storage read, not a branch.
        params[0] = abi.encode(positionId, uint256(0), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(_key.currency0, _key.currency1, address(this));

        POSM.modifyLiquidities(abi.encode(actions, params), block.timestamp);

        amount0 = IERC20(_key.currency0).balanceOf(address(this)) - before0;
        amount1 = IERC20(_key.currency1).balanceOf(address(this)) - before1;
    }

    function boundKey() external view returns (PoolKey memory) {
        return _key;
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    receive() external payable {}
}

/// @notice THE POSITIVE CONTROL FOR Q1. Byte-for-byte the same custody model -
///         a contract holding a v4 POSM NFT - with the escape hatches PRESENT.
///
/// @dev Ground rule 5 in contract form. Without this, "the locker could not
///      move its liquidity" is indistinguishable from "this spike could not
///      encode a DECREASE_LIQUIDITY action", from "the fork is broken", or from
///      "v4 positions cannot be moved at all". This contract moves one, in the
///      same run, through the same PositionManager, using the SAME calldata
///      shape the attacker tried against the locker.
contract UnlockedPosmHolder {
    IPositionManagerMin private constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);

    function armApprovals(address token, uint256 amount) external {
        IERC20(token).approve(ArcV4.PERMIT2, amount);
        IPermit2Min(ArcV4.PERMIT2).approve(token, ArcV4.POSITION_MANAGER, uint160(amount), type(uint48).max);
    }

    /// @notice THE FUNCTION THE LOCKER DOES NOT HAVE.
    function decreaseAndTake(uint256 tokenId, uint128 liquidity, address c0, address c1) external {
        bytes memory actions = abi.encodePacked(V4Actions.DECREASE_LIQUIDITY, V4Actions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, uint256(liquidity), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(c0, c1, address(this));
        POSM.modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    /// @notice The other half: put the principal into a DIFFERENT pool.
    function mintInto(PoolKey calldata key, int24 tickLower, int24 tickUpper, uint256 liquidity) external {
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key,
            tickLower,
            tickUpper,
            liquidity,
            type(uint128).max,
            type(uint128).max,
            address(this),
            bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);
        POSM.modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    receive() external payable {}
}

/// @notice A raw PoolManager unlocker, so the "can a stranger reach the
///         principal through the PoolManager instead of POSM?" branch is driven
///         rather than argued.
contract RawUnlocker {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function modify(PoolKey calldata key, int24 lo, int24 hi, int256 delta, bytes32 salt)
        external
        returns (int256 callerDelta)
    {
        return abi.decode(PM.unlock(abi.encode(key, lo, hi, delta, salt)), (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, int24 lo, int24 hi, int256 delta, bytes32 salt) =
            abi.decode(data, (PoolKey, int24, int24, int256, bytes32));
        (int256 callerDelta,) = PM.modifyLiquidity(
            key, ModifyLiquidityParams({tickLower: lo, tickUpper: hi, liquidityDelta: delta, salt: salt}), ""
        );
        _resolve(key.currency0, DeltaLib.amount0(callerDelta));
        _resolve(key.currency1, DeltaLib.amount1(callerDelta));
        return abi.encode(callerDelta);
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

/*//////////////////////////////////////////////////////////////////////////
                    A HOOK THAT BREAKS AFTER LAUNCH

    Q1's second half needs a pool whose hook is broken and whose liquidity
    is still in place. A hook is immutable at a mined address, so "the hook
    develops a defect" has to be modelled by a hook whose BEHAVIOUR changes
    without its code changing.

    THIS IS A STAND-IN FOR A MECHANISM ALREADY MEASURED LIVE, not an
    invented failure: C-20 measured that a NATIVE-denominated fee puts the
    recipient's `receive()` inside `PoolManager.swap`, and that a recipient
    which reverts makes the whole swap revert. That is precisely this state,
    reached with no switch at all - the hook's code never changes, the
    recipient's behaviour does. The switch is used here only because it
    reaches the same state on the `0x3600` pool shape the rest of this file
    uses, with one variable instead of a second pool topology.
//////////////////////////////////////////////////////////////////////////*/
contract BreakableFeeHook {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    uint16 public immutable feeBps;
    address public immutable feeRecipient;

    bool public broken;
    uint256 public afterSwapCalls;
    uint256 public feesTakenCurrency0;
    uint256 public feesTakenCurrency1;

    error NotPoolManager();
    error HookAddressNotValid(address self);
    error HookIsBroken();

    constructor(uint16 feeBps_, address feeRecipient_) {
        if (
            (uint160(address(this)) & HookFlags.ALL)
                != (HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA)
        ) {
            revert HookAddressNotValid(address(this));
        }
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
    }

    /// @dev Deliberately NOT access-controlled and NOT part of the finding. The
    ///      question Q1 asks is what a broken hook does to a launched pool, not
    ///      how it got broken.
    function breakIt() external {
        broken = true;
    }

    function afterSwap(
        address,
        PoolKey calldata key,
        SwapParams calldata params,
        int256 delta,
        bytes calldata
    ) external returns (bytes4, int128) {
        if (msg.sender != ArcV4.POOL_MANAGER) revert NotPoolManager();
        if (broken) revert HookIsBroken();
        afterSwapCalls++;

        bool specifiedIsCurrency0 = (params.amountSpecified < 0) == params.zeroForOne;
        address unspecCurrency = specifiedIsCurrency0 ? key.currency1 : key.currency0;
        int128 unspecAmount = specifiedIsCurrency0 ? DeltaLib.amount1(delta) : DeltaLib.amount0(delta);

        uint256 magnitude =
            unspecAmount >= 0 ? uint256(uint128(unspecAmount)) : uint256(uint128(-unspecAmount));
        uint256 fee = (magnitude * feeBps) / 10_000;
        if (fee == 0) return (this.afterSwap.selector, 0);

        PM.take(unspecCurrency, feeRecipient, fee);
        if (unspecCurrency == key.currency0) feesTakenCurrency0 += fee;
        else feesTakenCurrency1 += fee;

        return (this.afterSwap.selector, int128(uint128(fee)));
    }

    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
                    THE COMMON BASE - A REAL ARC v4 POOL
//////////////////////////////////////////////////////////////////////////*/
abstract contract CardinalityBase is ArcPoolFixture {
    IPoolManagerMin internal constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);
    IStateViewMin internal constant SV = IStateViewMin(ArcV4.STATE_VIEW);
    IPositionManagerMin internal constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);

    uint24 internal constant FEE = ArcV4.FEE_1PCT;
    int24 internal constant SPACING = ArcV4.SPACING_1PCT;
    int256 internal constant LIQUIDITY = 5e15;
    uint256 internal constant PRICE_TOKENS18 = 1e18;
    uint256 internal constant PRICE_USDC6 = 100;
    uint256 internal constant SWAP_USDC6 = 5_000_000;
    uint16 internal constant FEE_BPS = 500; // 5%

    MockToken internal token;

    function _setUpBase() internal {
        setUpArcFork();
        token = deployMockTokenBelowUsdc("CardTok", "CRD", 1e27);
        require(!usdcIsToken0(address(token)), "token must be currency0");
        vm.label(ArcV4.POOL_MANAGER, "v4PoolManager");
        vm.label(ArcV4.POSITION_MANAGER, "v4PositionManager");
        vm.label(address(token), "CardTok");
    }

    function _key(address hooks) internal view returns (PoolKey memory) {
        return PoolKey({
            currency0: address(token), currency1: Arc.USDC, fee: FEE, tickSpacing: SPACING, hooks: hooks
        });
    }

    function _id(PoolKey memory k) internal pure returns (bytes32) {
        return keccak256(abi.encode(k));
    }

    function _tickOf(bytes32 id) internal view returns (int24 t) {
        (, t,,) = SV.getSlot0(id);
    }

    /// @notice Generic CREATE2 mine + deploy for any hook, to an EXACT 14-bit
    ///         target.
    /// @dev The exactness is C-5: `validateHookPermissions` compares all
    ///      fourteen flags with `!=`, so an unpermitted bit that happens to be
    ///      set is a different hook, not a harmless extra.
    function _mineSalt(bytes memory initCode, uint160 flags)
        internal
        view
        returns (bytes32 salt, address predicted, uint256 tries)
    {
        bytes32 ich = keccak256(initCode);
        for (uint256 i = 1; i < 2_000_000; ++i) {
            address cand = vm.computeCreate2Address(bytes32(i), ich, address(this));
            if ((uint160(cand) & HookFlags.ALL) == flags) {
                return (bytes32(i), cand, i);
            }
        }
        revert("no hook salt found");
    }

    function _deploy2(bytes memory initCode, bytes32 salt) internal returns (address a) {
        assembly ("memory-safe") {
            a := create2(0, add(initCode, 0x20), mload(initCode), salt)
        }
        require(a != address(0), "create2 failed");
    }

    function _mineAndDeploy(bytes memory initCode, uint160 flags)
        internal
        returns (address a, uint256 tries)
    {
        bytes32 salt;
        address predicted;
        (salt, predicted, tries) = _mineSalt(initCode, flags);
        a = _deploy2(initCode, salt);
        require(a == predicted, "create2 address prediction missed");
    }

    /// @notice Read a compiled artifact's external surface.
    function _abiOf(string memory artifactPath) internal view returns (string[] memory) {
        return vm.parseJsonKeys(vm.readFile(artifactPath), ".methodIdentifiers");
    }

    function _anySigContains(string[] memory sigs, string memory needle) internal pure returns (bool) {
        bytes memory n = bytes(needle);
        for (uint256 i; i < sigs.length; ++i) {
            bytes memory h = bytes(sigs[i]);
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

    /// @dev Decode a revert's 4-byte selector for the transcript. Zero length is
    ///      itself information - it is what an empty revert (a missing function,
    ///      or a `require` with no string) looks like.
    function _sel(bytes memory ret) internal pure returns (bytes4 s) {
        if (ret.length < 4) return bytes4(0);
        s = bytes4(ret[0]) | (bytes4(ret[1]) >> 8) | (bytes4(ret[2]) >> 16) | (bytes4(ret[3]) >> 24);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        Q1 - IS A LAUNCHED POOL PERMANENTLY MARRIED TO ITS HOOK?

    Open question 7.2 #7 of V4_DESIGN_CONSTRAINTS.md, which records that no
    spike investigated it.

    The shape: one single-sided position in a pool naming hook A, held by a
    contract with `ArgusFeeLocker`'s absence set. Then every route by which
    that principal could reach an otherwise-identical pool naming hook B is
    driven, not argued, and each one's revert is recorded.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeQ1PermanenceTest is CardinalityBase {
    FeeTakingHook internal hookA;
    FeeTakingHook internal hookB;
    PoolKey internal keyA;
    PoolKey internal keyB;
    bytes32 internal idA;
    bytes32 internal idB;
    int24 internal tickLower;
    int24 internal tickUpper;
    int24 internal startTick;

    LockerShapedV4 internal locker;
    PosmCustody internal minter;
    V4Swapper internal swapper;
    uint256 internal lockedTokenId;

    address internal attacker = address(0xA77ACC);
    address internal sinkA = address(0xFEE5A);
    address internal sinkB = address(0xFEE5B);

    function setUp() public {
        _setUpBase();

        (address a,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(FEE_BPS, sinkA, uint8(0))),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        (address b,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(FEE_BPS, sinkB, uint8(0))),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        hookA = FeeTakingHook(payable(a));
        hookB = FeeTakingHook(payable(b));
        require(a != b, "the two hooks must be different addresses");

        keyA = _key(a);
        keyB = _key(b);
        idA = _id(keyA);
        idB = _id(keyB);

        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);
        startTick = PM.initialize(keyA, sqrtP);
        PM.initialize(keyB, sqrtP);

        tickLower = ((startTick / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;
        require(tickLower > startTick, "range must start above spot");

        // The locker holds the NFT; a SEPARATE armed party pays for the mint.
        // That split is C-16 - the two Permit2 approvals are a MINTER
        // requirement, not the holder's - and it is why the locker below has no
        // approval surface at all.
        locker = new LockerShapedV4();
        locker.initialize(address(0x7EA5));

        minter = new PosmCustody();
        token.transfer(address(minter), 1e26);
        minter.armApprovals(address(token), type(uint128).max);

        lockedTokenId = POSM.nextTokenId();
        _mintTo(keyA, address(locker), uint256(LIQUIDITY));
        locker.bindPosition(lockedTokenId, keyA);

        swapper = new V4Swapper();
        vm.label(address(locker), "LockerShapedV4");
        vm.label(a, "hookA");
        vm.label(b, "hookB");
    }

    function _mintTo(PoolKey memory k, address owner, uint256 liq) internal {
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] =
            abi.encode(k, tickLower, tickUpper, liq, type(uint128).max, type(uint128).max, owner, bytes(""));
        params[1] = abi.encode(k.currency0, k.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
    }

    /*//////////////////////////////////////////////////////////////
                    Q1.0 - THE MARRIAGE ITSELF
    //////////////////////////////////////////////////////////////*/

    /// @notice The `PoolKey` really does marry the pool to the hook: two keys
    ///         differing ONLY in `hooks` are two different pools, and liquidity
    ///         in one is not liquidity in the other.
    function test_Q1_aDifferentHookIsADifferentPool() public {
        assertEq(keyA.currency0, keyB.currency0, "control: currency0 differs");
        assertEq(keyA.currency1, keyB.currency1, "control: currency1 differs");
        assertEq(keyA.fee, keyB.fee, "control: fee differs");
        assertEq(keyA.tickSpacing, keyB.tickSpacing, "control: spacing differs");
        assertTrue(keyA.hooks != keyB.hooks, "the two keys must differ in `hooks`");
        assertTrue(idA != idB, "MARRIAGE REFUTED: the two PoolIds are equal");

        // And the difference is not cosmetic. Read the SAME position slot -
        // same owner (POSM), same ticks, same salt (the token id) - in both
        // pools: it is full in A and empty in B.
        uint128 liqA = _posmLiq(idA, lockedTokenId);
        uint128 liqB = _posmLiq(idB, lockedTokenId);
        assertEq(liqA, uint128(uint256(LIQUIDITY)), "pool A slot is not full - the fixture failed");
        assertEq(liqB, 0, "the identical slot in pool B is NOT empty");

        emit log_named_bytes32("Q1 poolId with hook A", idA);
        emit log_named_bytes32("Q1 poolId with hook B", idB);
        emit log_named_uint("Q1 position-slot liquidity, pool A", liqA);
        emit log_named_uint("Q1 position-slot liquidity, pool B", liqB);
        emit log_named_uint("Q1 ACTIVE liquidity at spot, pool A", SV.getLiquidity(idA));
    }

    /*//////////////////////////////////////////////////////////////
                Q1.1 - THE LOCKER'S ABSENCE SET, MEASURED
    //////////////////////////////////////////////////////////////*/

    /// @notice "Locker-shaped" is a measurement here, not a claim: the REAL
    ///         `ArgusFeeLocker` and this stand-in carry the same absence set,
    ///         read off both compiled artifacts.
    /// @dev POSITIVE CONTROL IN THE SAME RUN: the identical matcher run against
    ///      {UnlockedPosmHolder} FINDS its escape hatches. Without that, "no
    ///      forbidden name found" could just mean the matcher is broken.
    function test_Q1_lockerShapeMatchesTheRealLockersAbsenceSet() public {
        string[9] memory forbidden = [
            "withdraw",
            "rescue",
            "sweep",
            "emergency",
            "decrease",
            "transferFrom",
            "safeTransferFrom",
            "approve",
            "Owner"
        ];

        string[] memory real = _abiOf("out/ArgusFeeLocker.sol/ArgusFeeLocker.json");
        string[] memory mine = _abiOf("out/SpikeV4HookCardinality.t.sol/LockerShapedV4.json");
        string[] memory ctrl = _abiOf("out/SpikeV4HookCardinality.t.sol/UnlockedPosmHolder.json");

        assertGt(real.length, 0, "control: could not read the real locker's ABI");
        assertGt(mine.length, 0, "control: could not read the stand-in's ABI");

        for (uint256 i; i < forbidden.length; ++i) {
            assertFalse(
                _anySigContains(real, forbidden[i]),
                string.concat("REAL ArgusFeeLocker exposes: ", forbidden[i])
            );
            assertFalse(
                _anySigContains(mine, forbidden[i]), string.concat("the stand-in exposes: ", forbidden[i])
            );
        }

        // THE CONTROL. The matcher is discriminating: run against a contract
        // that DOES carry an escape hatch, the SAME forbidden needle fires.
        assertTrue(_anySigContains(ctrl, "decrease"), "MATCHER IS BLIND: it missed decreaseAndTake");
        // And it can see into the stand-in's own ABI, so a clean result there is
        // not an unreadable file.
        assertTrue(_anySigContains(mine, "onERC721Received"), "MATCHER IS BLIND on the stand-in's ABI");

        emit log_named_uint("Q1 real ArgusFeeLocker external fns", real.length);
        emit log_named_uint("Q1 stand-in external fns           ", mine.length);
        emit log_named_uint("Q1 positive-control external fns   ", ctrl.length);
    }

    /*//////////////////////////////////////////////////////////////
        Q1.2 - EVERY ROUTE TO THE PRINCIPAL, DRIVEN NOT ARGUED
    //////////////////////////////////////////////////////////////*/

    /// @notice ROUTE 1 - a stranger asks the PositionManager to decrease the
    ///         locked position.
    function test_Q1_route1_strangerDecreaseOnPosmIsRefused() public {
        bytes memory actions = abi.encodePacked(V4Actions.DECREASE_LIQUIDITY, V4Actions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(lockedTokenId, uint256(uint256(LIQUIDITY)), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(keyA.currency0, keyA.currency1, attacker);
        bytes memory call = abi.encodeWithSelector(
            IPositionManagerMin.modifyLiquidities.selector, abi.encode(actions, params), block.timestamp
        );

        vm.prank(attacker);
        (bool ok, bytes memory ret) = callAndRollBack(ArcV4.POSITION_MANAGER, call);

        assertFalse(ok, "ROUTE 1 SUCCEEDED: a stranger decreased the locked position");
        emit log_named_bytes32("Q1 route1 revert selector", bytes32(_sel(ret)));
        emit log_named_bytes("Q1 route1 revert data", ret);

        assertEq(_posmLiq(idA, lockedTokenId), uint128(uint256(LIQUIDITY)), "pool A slot moved");
        assertEq(POSM.getPositionLiquidity(lockedTokenId), uint128(uint256(LIQUIDITY)), "position moved");
    }

    /// @notice ROUTE 2 - a stranger transfers the NFT out.
    function test_Q1_route2_strangerNftTransferIsRefused() public {
        bytes memory call = abi.encodeWithSignature(
            "transferFrom(address,address,uint256)", address(locker), attacker, lockedTokenId
        );
        vm.prank(attacker);
        (bool ok, bytes memory ret) = callAndRollBack(ArcV4.POSITION_MANAGER, call);
        assertFalse(ok, "ROUTE 2 SUCCEEDED: the locked NFT was transferred by a stranger");
        emit log_named_bytes32("Q1 route2 revert selector", bytes32(_sel(ret)));
        emit log_named_bytes("Q1 route2 revert data", ret);

        assertEq(POSM.ownerOf(lockedTokenId), address(locker), "the NFT moved");
    }

    /// @notice ROUTE 3 - the ERC-1271 `permit` route (C-14), re-fired against
    ///         this locker shape.
    function test_Q1_route3_erc1271PermitIsRefused() public {
        assertEq(POSM.getApproved(lockedTokenId), address(0), "control: an approval already exists");

        bytes memory sig = new bytes(65);
        bytes memory call = abi.encodeWithSelector(
            IPositionManagerMin.permit.selector,
            attacker,
            lockedTokenId,
            block.timestamp + 1 days,
            uint256(0),
            sig
        );
        vm.prank(attacker);
        (bool ok, bytes memory ret) = callAndRollBack(ArcV4.POSITION_MANAGER, call);

        assertFalse(ok, "ROUTE 3 SUCCEEDED: permit planted an approval on a surfaceless owner");
        emit log_named_bytes32("Q1 route3 revert selector", bytes32(_sel(ret)));
        emit log_named_uint("Q1 route3 revert data LENGTH (bytes)", ret.length);
        assertEq(POSM.getApproved(lockedTokenId), address(0), "an approval was planted anyway");
    }

    /// @notice ROUTE 4 - skip POSM entirely and ask the PoolManager.
    /// @dev `modifyLiquidity` credits/debits `msg.sender`, so a stranger acting
    ///      through their own unlock is acting on THEIR OWN position slot, which
    ///      is empty. Measured rather than assumed: the call's outcome and pool
    ///      A's liquidity afterwards are both recorded.
    function test_Q1_route4_strangerCannotReachThePrincipalThroughThePoolManager() public {
        RawUnlocker raw = new RawUnlocker();
        uint128 liqBefore = _posmLiq(idA, lockedTokenId);

        bytes memory call = abi.encodeWithSelector(
            RawUnlocker.modify.selector, keyA, tickLower, tickUpper, -int256(LIQUIDITY), bytes32(0)
        );
        (bool ok, bytes memory ret) = callAndRollBack(address(raw), call);

        emit log_named_string("Q1 route4 call succeeded", ok ? "YES" : "NO");
        emit log_named_bytes32("Q1 route4 revert selector", bytes32(_sel(ret)));
        emit log_named_bytes("Q1 route4 revert data", ret);
        assertFalse(ok, "ROUTE 4 SUCCEEDED: a stranger removed liquidity through the PoolManager");
        assertEq(_posmLiq(idA, lockedTokenId), liqBefore, "pool A slot moved");

        // POSITIVE CONTROL, same contract, same call shape: the unlocker CAN act
        // on a position it owns. So route 4's refusal is about WHOSE position it
        // is, not about a broken unlocker.
        token.transfer(address(raw), 1e24);
        int256 opened = raw.modify(keyA, tickLower, tickUpper, int256(1e13), bytes32(0));
        assertLt(DeltaLib.amount0(opened), 0, "control: the unlocker's own open moved no token");
        int256 closed = raw.modify(keyA, tickLower, tickUpper, -int256(1e13), bytes32(0));
        assertGt(DeltaLib.amount0(closed), 0, "control: the unlocker could not close its OWN position");
        emit log_string("Q1 route4 control: the same unlocker opens and closes its OWN position");
    }

    /// @notice ROUTE 5 - the locker's own surface, exhaustively.
    /// @dev Every state-changing function it has is called, and pool A's
    ///      liquidity is asserted unchanged after each. This is the one route
    ///      that cannot be covered by an ABI read alone: `collect()` DOES call
    ///      `DECREASE_LIQUIDITY`, and the only thing stopping it removing the
    ///      principal is the literal `0` in its params.
    function test_Q1_route5_theLockersOwnSurfaceCannotMoveThePrincipal() public {
        // Accrue something to collect, so `collect()` is exercised for real
        // rather than on an empty position.
        _buyIntoRange();
        uint128 liqBefore = _posmLiq(idA, lockedTokenId);
        assertGt(liqBefore, 0, "control: no liquidity to protect");

        (uint256 a0, uint256 a1) = locker.collect();
        assertTrue(a0 > 0 || a1 > 0, "control: collect harvested nothing, so it proves nothing");
        assertEq(_posmLiq(idA, lockedTokenId), liqBefore, "collect() moved the principal");
        assertEq(POSM.getPositionLiquidity(lockedTokenId), uint128(uint256(LIQUIDITY)), "position shrank");
        assertEq(POSM.ownerOf(lockedTokenId), address(locker), "the NFT moved");

        // initialize / bindPosition are one-shot and already spent.
        (bool ok1,) = address(locker).call(abi.encodeWithSignature("initialize(address)", attacker));
        assertFalse(ok1, "initialize is re-callable");
        (bool ok2,) = address(locker)
            .call(
                abi.encodeWithSignature(
                    "bindPosition(uint256,(address,address,uint24,int24,address))", lockedTokenId, keyB
                )
            );
        assertFalse(ok2, "bindPosition is re-callable");

        emit log_named_uint("Q1 route5 collect() harvested currency0", a0);
        emit log_named_uint("Q1 route5 collect() harvested currency1", a1);
        emit log_string("Q1 route5: no function on the locker moves liquidity");
    }

    /*//////////////////////////////////////////////////////////////
        Q1.3 - THE POSITIVE CONTROL: RELOCATION IS POSSIBLE
    //////////////////////////////////////////////////////////////*/

    /// @notice THE CONTROL THAT MAKES Q1's ANSWER MEAN ANYTHING.
    ///
    /// @dev Identical custody model, identical PositionManager, identical
    ///      calldata shape, one difference: the holder HAS a decrease path. It
    ///      relocates a position from pool A to pool B end to end. So the
    ///      locker's refusal is its surface, not the protocol.
    function test_Q1_positiveControl_aHolderWithADecreasePathRelocatesTheSameLiquidity() public {
        UnlockedPosmHolder holder = new UnlockedPosmHolder();
        uint256 id2 = POSM.nextTokenId();
        _mintTo(keyA, address(holder), uint256(LIQUIDITY));

        uint128 aBefore = _posmLiq(idA, id2);
        assertEq(aBefore, uint128(uint256(LIQUIDITY)), "control: the pool A mint did not land");
        assertEq(POSM.getPositionLiquidity(id2), uint128(uint256(LIQUIDITY)), "control: the mint failed");

        // 1. take the principal OUT of pool A
        uint256 tokBefore = token.balanceOf(address(holder));
        holder.decreaseAndTake(id2, uint128(uint256(LIQUIDITY)), keyA.currency0, keyA.currency1);
        uint256 recovered = token.balanceOf(address(holder)) - tokBefore;

        assertGt(recovered, 0, "NO-OP: the decrease returned no token");
        assertEq(POSM.getPositionLiquidity(id2), 0, "the decrease left liquidity behind");
        assertEq(_posmLiq(idA, id2), 0, "pool A's slot for that position did not empty");

        // 2. put it INTO pool B, which names a different hook.
        //
        //    A ROUNDING BUFFER, AND WHY IT IS NOT A CHEAT. v4 rounds the
        //    deposit for a given liquidity UP and the withdrawal of that same
        //    liquidity DOWN, so `recovered` is a wei or two short of what the
        //    identical liquidity costs to re-mint. Without a buffer the control
        //    fails with Permit2's `TRANSFER_FROM_FAILED` - measured, that is
        //    exactly how it first failed - which would look like "relocation is
        //    impossible" for a reason that has nothing to do with hooks. The
        //    buffer is asserted to be negligible against the principal, and the
        //    amount actually consumed is reported.
        uint256 buffer = 1e18;
        token.transfer(address(holder), buffer);
        assertLt(buffer * 1000, recovered, "the rounding buffer is not negligible vs the principal");
        uint256 heldBeforeMint = token.balanceOf(address(holder));

        holder.armApprovals(address(token), type(uint128).max);
        uint256 id3 = POSM.nextTokenId();
        holder.mintInto(keyB, tickLower, tickUpper, uint256(LIQUIDITY));

        assertEq(POSM.ownerOf(id3), address(holder), "the pool B mint did not land");
        assertEq(POSM.getPositionLiquidity(id3), uint128(uint256(LIQUIDITY)), "pool B position is empty");
        assertEq(_posmLiq(idB, id3), uint128(uint256(LIQUIDITY)), "RELOCATION FAILED: pool B slot empty");

        uint256 spentOnMint = heldBeforeMint - token.balanceOf(address(holder));
        emit log_named_uint("Q1 control: token recovered from pool A", recovered);
        emit log_named_uint("Q1 control: token spent minting pool B ", spentOnMint);
        emit log_named_uint("Q1 control: rounding shortfall (wei)   ", spentOnMint - recovered);
        emit log_named_uint("Q1 control: pool B slot liquidity after ", _posmLiq(idB, id3));
        emit log_string("Q1 control: RELOCATION IS POSSIBLE for a holder that has the path");
    }

    /// @notice Liquidity in ONE position slot, not the pool's ACTIVE liquidity.
    ///
    /// @dev THIS SPIKE'S FIRST INSTRUMENT DEFECT, caught by its own assertion.
    ///      The first revision asserted on `StateView.getLiquidity(poolId)` and
    ///      it read **0** with a full position in place - correctly, because
    ///      that returns the liquidity ACTIVE AT THE CURRENT TICK and every
    ///      position in this file is single-sided ABOVE spot. Read that way,
    ///      "the locker's principal never moved" and "there was never any
    ///      principal" are the same number. `getPositionInfo` keyed on
    ///      (POSM, ticks, salt = tokenId) is the slot the principal actually
    ///      lives in.
    function _posmLiq(bytes32 id, uint256 tokenId) internal view returns (uint128 l) {
        (l,,) = SV.getPositionInfo(id, ArcV4.POSITION_MANAGER, tickLower, tickUpper, bytes32(tokenId));
    }

    /*//////////////////////////////////////////////////////////////
        Q1.6 - THE SAME QUESTION UNDER DIRECT CUSTODY
    //////////////////////////////////////////////////////////////*/

    /// @notice A NOTE FOR WHOEVER WRITES THE DIRECT-CUSTODY VERSION, measured
    ///         rather than warned about.
    ///
    /// @dev Everything above is the NFT model, which is the client's choice
    ///      (constraints §3.2). Under DIRECT custody the "harvest vs withdraw"
    ///      distinction is not a literal `0` in an action's params - it is the
    ///      SIGN of an `int256` argument. `DirectCustody` (the prior spike's
    ///      throwaway fixture, not a proposal) takes that argument from an
    ///      unauthenticated external function, so a stranger empties it.
    ///
    ///      This is NOT a finding about anything anyone proposed. It is the
    ///      cheapest possible demonstration that the two custody models put the
    ///      same one-number distinction in structurally different places, and
    ///      that a direct-custody locker has to defend it with a `require`
    ///      rather than with an absence.
    function test_Q1_note_underDirectCustodyTheDistinctionIsASignedArgument() public {
        DirectCustody direct = new DirectCustody();
        direct.configure(keyA, tickLower, tickUpper);
        token.transfer(address(direct), 1e26);
        direct.open(LIQUIDITY);

        (uint128 liqBefore,,) = SV.getPositionInfo(idA, address(direct), tickLower, tickUpper, bytes32(0));
        assertEq(liqBefore, uint128(uint256(LIQUIDITY)), "control: the direct open did not land");

        // A stranger, with no approval of any kind, calls the same entry point
        // the harvest uses - with a negative number.
        uint256 tokBefore = token.balanceOf(address(direct));
        vm.prank(attacker);
        direct.open(-int256(LIQUIDITY));

        (uint128 liqAfter,,) = SV.getPositionInfo(idA, address(direct), tickLower, tickUpper, bytes32(0));
        assertEq(liqAfter, 0, "the direct position did not empty");
        assertGt(token.balanceOf(address(direct)), tokBefore, "no principal came back");

        // The principal lands in the CUSTODY CONTRACT, not in the attacker's
        // hands - `_resolve` takes to `address(this)`. So this is a griefing /
        // forced-unwind primitive here, not a theft primitive. Stated precisely
        // because the difference matters and an "attacker drained it" summary
        // would be wrong.
        assertEq(token.balanceOf(attacker), 0, "the attacker received the principal");

        emit log_named_uint(
            "Q1.6 principal returned to the custody contract", token.balanceOf(address(direct)) - tokBefore
        );
        emit log_string("Q1.6: under DIRECT custody the harvest/withdraw distinction is an argument SIGN");

        // AND the relocation that the NFT locker could not perform is now one
        // more call away: the freed principal is sitting in a contract that can
        // open a position in ANY pool it is configured for.
        direct.configure(keyB, tickLower, tickUpper);
        direct.open(LIQUIDITY);
        (uint128 liqB,,) = SV.getPositionInfo(idB, address(direct), tickLower, tickUpper, bytes32(0));
        assertEq(liqB, uint128(uint256(LIQUIDITY)), "the relocation into pool B failed");
        emit log_string("Q1.6: and the same contract then re-opens the position in the hook-B pool");
    }

    function _buyIntoRange() internal returns (uint256 out18) {
        fundUsdc6(address(swapper), SWAP_USDC6 * 2);
        uint256 before = token.balanceOf(address(swapper));
        swapper.swap(keyA, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);
        out18 = token.balanceOf(address(swapper)) - before;
        require(out18 > 0, "NO-OP: the buy moved no token");
        require(_tickOf(idA) >= tickLower, "the buy never entered the range");
    }
}

/*//////////////////////////////////////////////////////////////////////////
    Q1, SECOND HALF - A BROKEN HOOK WITH THE LIQUIDITY STILL IN PLACE

    Given Q1's first half, a hook defect on a launched token cannot be fixed
    by moving the pool. So the question that follows is what the pool
    BECOMES: can anyone still trade it, can fees still be collected, is the
    position inert or unsafe.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeQ1FallbackTest is CardinalityBase {
    BreakableFeeHook internal hook;
    FeeTakingHook internal controlHook;
    PoolKey internal key;
    PoolKey internal controlKey;
    bytes32 internal id;
    bytes32 internal controlId;
    int24 internal tickLower;
    int24 internal tickUpper;
    int24 internal startTick;

    LockerShapedV4 internal locker;
    PosmCustody internal minter;
    uint256 internal lockedTokenId;
    address internal sink = address(0xFEE50);

    function setUp() public {
        _setUpBase();

        (address h,) = _mineAndDeploy(
            abi.encodePacked(type(BreakableFeeHook).creationCode, abi.encode(FEE_BPS, sink)),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        (address c,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(FEE_BPS, sink, uint8(0))),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        hook = BreakableFeeHook(payable(h));
        controlHook = FeeTakingHook(payable(c));

        key = _key(h);
        controlKey = _key(c);
        id = _id(key);
        controlId = _id(controlKey);

        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);
        startTick = PM.initialize(key, sqrtP);
        PM.initialize(controlKey, sqrtP);
        tickLower = ((startTick / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;

        locker = new LockerShapedV4();
        locker.initialize(address(0x7EA5));

        minter = new PosmCustody();
        token.transfer(address(minter), 5e26);
        minter.armApprovals(address(token), type(uint128).max);

        lockedTokenId = POSM.nextTokenId();
        _mintTo(key, address(locker), uint256(LIQUIDITY));
        locker.bindPosition(lockedTokenId, key);

        // The control pool gets an identical position so "the swap failed" can
        // be distinguished from "this pool never worked".
        _mintTo(controlKey, address(minter), uint256(LIQUIDITY));
    }

    function _mintTo(PoolKey memory k, address owner, uint256 liq) internal {
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] =
            abi.encode(k, tickLower, tickUpper, liq, type(uint128).max, type(uint128).max, owner, bytes(""));
        params[1] = abi.encode(k.currency0, k.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
    }

    function _posmLiq(bytes32 pid, uint256 tokenId) internal view returns (uint128 l) {
        (l,,) = SV.getPositionInfo(pid, ArcV4.POSITION_MANAGER, tickLower, tickUpper, bytes32(tokenId));
    }

    function _buy(PoolKey memory k, V4Swapper s) internal returns (int256) {
        fundUsdc6(address(s), SWAP_USDC6 * 4);
        return s.swap(k, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);
    }

    /// @notice THE ANSWER TO "what happens to a pool whose hook is broken but
    ///         whose liquidity stays".
    function test_Q1_brokenHook_poolBecomesUntradeableButFeesStillCollect() public {
        V4Swapper s = new V4Swapper();

        // ---- 1. healthy: the pool trades and the hook charges -------------
        int256 d = _buy(key, s);
        assertGt(DeltaLib.amount0(d), 0, "NO-OP: the healthy buy received no token");
        assertLt(DeltaLib.amount1(d), 0, "NO-OP: the healthy buy paid no quote");
        assertEq(hook.afterSwapCalls(), 1, "the hook did not run on the healthy swap");
        assertGt(hook.feesTakenCurrency0(), 0, "the hook charged nothing while healthy");
        assertGe(_tickOf(id), tickLower, "the buy never entered the range");
        uint256 feesWhileHealthy = hook.feesTakenCurrency0();

        // ---- 2. break it --------------------------------------------------
        hook.breakIt();
        assertTrue(hook.broken(), "the hook did not break");

        // ---- 3. NOBODY CAN TRADE, EITHER DIRECTION ------------------------
        V4Swapper s2 = new V4Swapper();
        fundUsdc6(address(s2), SWAP_USDC6 * 4);
        (bool buyOk, bytes memory buyRet) = callAndRollBack(
            address(s2),
            abi.encodeWithSelector(
                V4Swapper.swap.selector, key, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1
            )
        );
        assertFalse(buyOk, "a buy still succeeded on the broken pool");

        V4Swapper s3 = new V4Swapper();
        token.transfer(address(s3), 1e24);
        (bool sellOk, bytes memory sellRet) = callAndRollBack(
            address(s3),
            abi.encodeWithSelector(
                V4Swapper.swap.selector, key, true, -int256(1e22), TickMath.MIN_SQRT_RATIO + 1
            )
        );
        assertFalse(sellOk, "a sell still succeeded on the broken pool");

        emit log_named_bytes32("Q1 broken-hook BUY revert selector ", bytes32(_sel(buyRet)));
        emit log_named_bytes32("Q1 broken-hook SELL revert selector", bytes32(_sel(sellRet)));

        // POSITIVE CONTROL, same run, same shape: the unbroken pool still
        // trades. So "the swap reverted" is the hook, not the fixture.
        V4Swapper cs = new V4Swapper();
        int256 cd = _buy(controlKey, cs);
        assertGt(DeltaLib.amount0(cd), 0, "control pool moved no token - the fixture is broken");
        assertGt(controlHook.feesTakenCurrency0(), 0, "control hook charged nothing");

        // ---- 4. FEES ALREADY ACCRUED ARE STILL COLLECTABLE ----------------
        // C-13: a swap-only hook is not called on `modifyLiquidity`, and v4's
        // fee harvest IS a `modifyLiquidity` of zero. So the broken hook is not
        // on the collect path at all.
        uint128 liqBefore = _posmLiq(id, lockedTokenId);
        (uint256 a0, uint256 a1) = locker.collect();
        assertTrue(a0 > 0 || a1 > 0, "COLLECT IS DEAD TOO: the broken hook blocked the harvest");
        assertEq(_posmLiq(id, lockedTokenId), liqBefore, "collect moved the principal");

        // ---- 5. LIQUIDITY CAN STILL BE ADDED ------------------------------
        // The healthy buy moved the tick INTO the range, so this add is now
        // TWO-sided and needs a quote-side Permit2 allowance as well. Measured
        // the hard way: without it the mint reverts Permit2's
        // `AllowanceExpired(uint256)` = `0xd81b2f2e`, which is a fixture
        // shortfall and would have been easy to misread as "a broken pool
        // refuses liquidity".
        fundUsdc6(address(minter), 50_000_000);
        minter.armApprovals(Arc.USDC, type(uint128).max);
        uint256 secondId = POSM.nextTokenId();
        _mintTo(key, address(minter), uint256(LIQUIDITY));
        assertEq(
            _posmLiq(id, secondId), uint128(uint256(LIQUIDITY)), "could not add liquidity to a broken pool"
        );

        // ---- 6. AND NOTHING NEW CAN EVER ACCRUE ---------------------------
        (uint256 b0, uint256 b1) = locker.collect();
        assertEq(b0, 0, "new currency0 fees accrued with no swap possible");
        assertEq(b1, 0, "new currency1 fees accrued with no swap possible");

        emit log_named_uint("Q1 fees taken by the hook while healthy ", feesWhileHealthy);
        emit log_named_uint("Q1 fees harvested AFTER the break, cur0 ", a0);
        emit log_named_uint("Q1 fees harvested AFTER the break, cur1 ", a1);
        emit log_string("Q1 broken hook: pool UNTRADEABLE, harvest LIVE, principal STUCK, no new fees");
    }

    /// @notice And the principal is no more reachable on a broken pool than on
    ///         a healthy one - so "break the hook" is not an exit either.
    function test_Q1_brokenHook_principalIsStillUnreachable() public {
        hook.breakIt();

        bytes memory actions = abi.encodePacked(V4Actions.DECREASE_LIQUIDITY, V4Actions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(lockedTokenId, uint256(uint256(LIQUIDITY)), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1, address(0xA77ACC));

        vm.prank(address(0xA77ACC));
        (bool ok, bytes memory ret) = callAndRollBack(
            ArcV4.POSITION_MANAGER,
            abi.encodeWithSelector(
                IPositionManagerMin.modifyLiquidities.selector, abi.encode(actions, params), block.timestamp
            )
        );
        assertFalse(ok, "the principal became reachable once the hook broke");
        assertEq(_posmLiq(id, lockedTokenId), uint128(uint256(LIQUIDITY)), "the principal moved");
        emit log_named_bytes32("Q1 broken-pool decrease revert selector", bytes32(_sel(ret)));
    }
}

/*//////////////////////////////////////////////////////////////////////////
                Q2 - THE SHARED-HOOK ALTERNATIVE

    `FeeTakingHook` has an `immutable` fee recipient, so it is one hook per
    recipient. This is the OTHER model: one deployed hook serving many
    launches, resolving its recipient from the `PoolKey` on every swap.

    IDENTICAL TO {FeeTakingHook} EXCEPT FOR THE RECIPIENT LOOKUP. That is
    deliberate and load-bearing: the whole point of Q2 is the DIFFERENCE,
    and a difference measured between two contracts that also differ in
    anything else is not a measurement of the recipient lookup.
//////////////////////////////////////////////////////////////////////////*/
contract SharedRecipientHook {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    uint16 public immutable feeBps;

    /// @dev THE SURFACE THE IMMUTABLE MODEL DOES NOT HAVE, part 1: state that
    ///      decides where money goes.
    mapping(bytes32 => address) public recipientOf;

    /// @dev THE SURFACE THE IMMUTABLE MODEL DOES NOT HAVE, part 2: somebody has
    ///      to be allowed to write it. Modelled as an immutable registrar (the
    ///      Portal) with a one-shot write per pool, which is the tightest
    ///      possible version - anything looser is a bigger surface, not a
    ///      smaller one.
    address public immutable registrar;

    uint256 public afterSwapCalls;
    uint256 public feesTakenCurrency0;
    uint256 public feesTakenCurrency1;

    error NotPoolManager();
    error NotRegistrar();
    error AlreadyRegistered();
    error HookAddressNotValid(address self);

    constructor(uint16 feeBps_, address registrar_) {
        if (
            (uint160(address(this)) & HookFlags.ALL)
                != (HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA)
        ) {
            revert HookAddressNotValid(address(this));
        }
        feeBps = feeBps_;
        registrar = registrar_;
    }

    function register(PoolKey calldata key, address recipient) external {
        if (msg.sender != registrar) revert NotRegistrar();
        bytes32 id = keccak256(abi.encode(key));
        if (recipientOf[id] != address(0)) revert AlreadyRegistered();
        recipientOf[id] = recipient;
    }

    function afterSwap(
        address,
        PoolKey calldata key,
        SwapParams calldata params,
        int256 delta,
        bytes calldata
    ) external returns (bytes4, int128) {
        if (msg.sender != ArcV4.POOL_MANAGER) revert NotPoolManager();
        afterSwapCalls++;

        bool specifiedIsCurrency0 = (params.amountSpecified < 0) == params.zeroForOne;
        address unspecCurrency = specifiedIsCurrency0 ? key.currency1 : key.currency0;
        int128 unspecAmount = specifiedIsCurrency0 ? DeltaLib.amount1(delta) : DeltaLib.amount0(delta);

        uint256 magnitude =
            unspecAmount >= 0 ? uint256(uint128(unspecAmount)) : uint256(uint128(-unspecAmount));
        uint256 fee = (magnitude * feeBps) / 10_000;
        if (fee == 0) return (this.afterSwap.selector, 0);

        // THE ONLY DIFFERENCE. A keccak over the five-field PoolKey plus one
        // SLOAD, paid by every trader on every swap, forever.
        address recipient = recipientOf[keccak256(abi.encode(key))];

        PM.take(unspecCurrency, recipient, fee);
        if (unspecCurrency == key.currency0) feesTakenCurrency0 += fee;
        else feesTakenCurrency1 += fee;

        return (this.afterSwap.selector, int128(uint128(fee)));
    }

    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
    Q2 - ONE HOOK PER LAUNCH, OR ONE SHARED? (open question 7.1 #4)

    NO RECOMMENDATION IS MADE OR IMPLIED. This reports what each costs and
    what each requires to exist.

    COMPARABILITY. Foundry runs `setUp()` before EVERY test function, so
    each test below gets a byte-identical pair of freshly-initialized pools
    at the same fork block. The per-model swap measurements are therefore in
    SEPARATE test functions on purpose: measuring both inside one function
    would price the second swap on storage the first one warmed.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeQ2CardinalityTest is CardinalityBase {
    FeeTakingHook internal immutableHook;
    SharedRecipientHook internal sharedHook;

    PoolKey internal keyI; // immutable-recipient hook
    PoolKey internal keyS; // shared hook, registered
    PoolKey internal keyU; // shared hook, NOT registered - a different token pair shape
    bytes32 internal idI;
    bytes32 internal idS;
    int24 internal tickLower;
    int24 internal tickUpper;
    int24 internal startTick;

    address internal sink = address(0xFEE50);
    uint160 internal constant TAKE_FLAGS = HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA;

    function setUp() public {
        _setUpBase();

        (address hi,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(FEE_BPS, sink, uint8(0))),
            TAKE_FLAGS
        );
        (address hs,) = _mineAndDeploy(
            abi.encodePacked(type(SharedRecipientHook).creationCode, abi.encode(FEE_BPS, address(this))),
            TAKE_FLAGS
        );
        immutableHook = FeeTakingHook(payable(hi));
        sharedHook = SharedRecipientHook(payable(hs));

        // THE HOOK ADDRESS IS ALREADY IN THE KEY (Q1.0), so these two are
        // different pools with EVERY OTHER FIELD IDENTICAL. An earlier revision
        // separated them by `tickSpacing` instead, and the comparability control
        // below caught it immediately: different spacings snap to different
        // ranges, so the same swap produced a different output and a different
        // fee (2202684653571409320656 vs 2188001839556661917789). The gas
        // comparison would have been between two different swaps.
        keyI = _key(hi);
        keyS = _key(hs);
        // keyU only has to be a DIFFERENT pool on the same shared hook; it is
        // never compared with anything, so a spacing change is harmless here.
        keyU = PoolKey({
            currency0: address(token), currency1: Arc.USDC, fee: FEE, tickSpacing: SPACING + 20, hooks: hs
        });
        idI = _id(keyI);
        idS = _id(keyS);

        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);
        startTick = PM.initialize(keyI, sqrtP);
        PM.initialize(keyS, sqrtP);
        PM.initialize(keyU, sqrtP);

        tickLower = ((startTick / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;

        sharedHook.register(keyS, sink);
        // keyU deliberately left UNREGISTERED.

        _openDirect(keyI);
        _openDirect(keyS);
        _openDirect(keyU);
    }

    /// @dev Direct custody here rather than POSM: this suite measures the SWAP
    ///      path, and the custody model is irrelevant to it. Identical for all
    ///      three pools, so it cannot bias the comparison.
    function _openDirect(PoolKey memory k) internal returns (DirectCustody lp) {
        // Tick spacings differ between the three keys, so the range is snapped
        // per-key rather than reused.
        int24 sp = k.tickSpacing;
        int24 lo = ((startTick / sp) + 1) * sp;
        int24 hi = lo + sp * 20;
        lp = new DirectCustody();
        lp.configure(k, lo, hi);
        token.transfer(address(lp), 1e26);
        lp.open(LIQUIDITY);
    }

    function _buyGas(PoolKey memory k) internal returns (uint256 gasUsed, int256 delta) {
        V4Swapper s = new V4Swapper();
        fundUsdc6(address(s), SWAP_USDC6 * 4);
        uint256 g = gasleft();
        delta = s.swap(k, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);
        gasUsed = g - gasleft();
    }

    /*//////////////////////////////////////////////////////////////
            Q2a - PER-LAUNCH HOOK: MINING AND DEPLOYMENT
    //////////////////////////////////////////////////////////////*/

    /// @notice What a per-launch mined hook costs to bring into existence.
    /// @dev Mining is OFF-CHAIN work and is reported in tries, not gas.
    ///      Deployment is on-chain and is reported in gas. The two are not
    ///      added together and must not be.
    function test_Q2a_perLaunchHook_miningTriesAndDeploymentGas() public {
        uint256 totalTries;
        uint256 minTries = type(uint256).max;
        uint256 maxTries;
        uint256 totalGas;
        uint256 minGas = type(uint256).max;
        uint256 maxGas;

        for (uint256 i; i < 8; ++i) {
            bytes memory initCode = abi.encodePacked(
                type(FeeTakingHook).creationCode,
                abi.encode(FEE_BPS, address(uint160(0xF00000 + i)), uint8(0))
            );
            (bytes32 salt, address predicted, uint256 tries) = _mineSalt(initCode, TAKE_FLAGS);

            uint256 g = gasleft();
            address deployed = _deploy2(initCode, salt);
            uint256 used = g - gasleft();

            assertEq(deployed, predicted, "create2 prediction missed");
            assertEq(uint160(deployed) & HookFlags.ALL, TAKE_FLAGS, "deployed address lost its flags");
            assertGt(deployed.code.length, 0, "the hook deployed no code");

            totalTries += tries;
            totalGas += used;
            if (tries < minTries) minTries = tries;
            if (tries > maxTries) maxTries = tries;
            if (used < minGas) minGas = used;
            if (used > maxGas) maxGas = used;
        }

        emit log_named_uint("Q2a hook creation code bytes ", type(FeeTakingHook).creationCode.length);
        emit log_named_uint("Q2a hook runtime code bytes  ", address(immutableHook).code.length);
        emit log_named_uint("Q2a mining tries  min        ", minTries);
        emit log_named_uint("Q2a mining tries  mean (n=8) ", totalTries / 8);
        emit log_named_uint("Q2a mining tries  max        ", maxTries);
        emit log_named_uint("Q2a CREATE2 deploy gas min   ", minGas);
        emit log_named_uint("Q2a CREATE2 deploy gas mean  ", totalGas / 8);
        emit log_named_uint("Q2a CREATE2 deploy gas max   ", maxGas);
    }

    /// @notice Does a per-launch hook FIT inside a launch-sized transaction?
    /// @dev Prices the three on-chain steps a v4 launch would add, so the answer
    ///      is arithmetic against Arc's measured 30,000,000 block limit rather
    ///      than an opinion.
    function test_Q2a_perLaunchHook_v4LaunchCoreGasBudget() public {
        bytes memory initCode = abi.encodePacked(
            type(FeeTakingHook).creationCode, abi.encode(FEE_BPS, address(0xDEAD01), uint8(0))
        );
        (bytes32 salt,,) = _mineSalt(initCode, TAKE_FLAGS);

        uint256 g = gasleft();
        address h = _deploy2(initCode, salt);
        uint256 gasDeploy = g - gasleft();

        PoolKey memory k = _key(h);
        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);
        g = gasleft();
        int24 st = PM.initialize(k, sqrtP);
        uint256 gasInit = g - gasleft();

        PosmCustody m = new PosmCustody();
        token.transfer(address(m), 1e26);
        m.armApprovals(address(token), type(uint128).max);

        int24 lo = ((st / SPACING) + 1) * SPACING;
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            k,
            lo,
            lo + SPACING * 20,
            uint256(LIQUIDITY),
            type(uint128).max,
            type(uint128).max,
            address(0xB0B),
            bytes("")
        );
        params[1] = abi.encode(k.currency0, k.currency1);
        g = gasleft();
        m.mint(abi.encode(actions, params), block.timestamp);
        uint256 gasMint = g - gasleft();

        uint256 total = gasDeploy + gasInit + gasMint;

        emit log_named_uint("Q2a gas: mine-and-deploy the hook (CREATE2)", gasDeploy);
        emit log_named_uint("Q2a gas: PoolManager.initialize            ", gasInit);
        emit log_named_uint("Q2a gas: POSM mint of the LP position      ", gasMint);
        emit log_named_uint("Q2a gas: v4 launch CORE total              ", total);
        emit log_named_uint("Q2a Arc block gasLimit (measured live)     ", 30_000_000);
        emit log_named_uint("Q2a v4 launch core, in basis points of a block", (total * 10_000) / 30_000_000);
    }

    /*//////////////////////////////////////////////////////////////
            Q2b - THE SWAP-PATH OVERHEAD OF A SHARED HOOK
    //////////////////////////////////////////////////////////////*/

    /// @notice COLD: the first swap on a fresh pool, immutable-recipient hook.
    function test_Q2b_swapGas_immutableRecipient_cold() public {
        (uint256 gasUsed, int256 d) = _buyGas(keyI);
        assertGt(DeltaLib.amount0(d), 0, "NO-OP: the buy received no token");
        assertLt(DeltaLib.amount1(d), 0, "NO-OP: the buy paid no quote");
        assertGt(immutableHook.feesTakenCurrency0(), 0, "the hook charged nothing");
        emit log_named_uint("Q2b COLD swap gas, IMMUTABLE recipient", gasUsed);
        emit log_named_uint("Q2b COLD fee taken, IMMUTABLE         ", immutableHook.feesTakenCurrency0());
    }

    /// @notice COLD: the first swap on a fresh pool, shared hook.
    function test_Q2b_swapGas_sharedRecipient_cold() public {
        (uint256 gasUsed, int256 d) = _buyGas(keyS);
        assertGt(DeltaLib.amount0(d), 0, "NO-OP: the buy received no token");
        assertLt(DeltaLib.amount1(d), 0, "NO-OP: the buy paid no quote");
        assertGt(sharedHook.feesTakenCurrency0(), 0, "the hook charged nothing");
        emit log_named_uint("Q2b COLD swap gas, SHARED recipient   ", gasUsed);
        emit log_named_uint("Q2b COLD fee taken, SHARED            ", sharedHook.feesTakenCurrency0());
    }

    /// @notice WARM: the second swap, immutable-recipient hook.
    function test_Q2b_swapGas_immutableRecipient_warm() public {
        _buyGas(keyI);
        (uint256 gasUsed, int256 d) = _buyGas(keyI);
        assertGt(DeltaLib.amount0(d), 0, "NO-OP: the second buy received no token");
        emit log_named_uint("Q2b WARM swap gas, IMMUTABLE recipient", gasUsed);
    }

    /// @notice WARM: the second swap, shared hook.
    function test_Q2b_swapGas_sharedRecipient_warm() public {
        _buyGas(keyS);
        (uint256 gasUsed, int256 d) = _buyGas(keyS);
        assertGt(DeltaLib.amount0(d), 0, "NO-OP: the second buy received no token");
        emit log_named_uint("Q2b WARM swap gas, SHARED recipient   ", gasUsed);
    }

    /// @notice THE COMPARABILITY CONTROL. If the two hooks do not charge the
    ///         SAME FEE on the SAME SWAP, the gas comparison above is measuring
    ///         two different swaps and means nothing.
    function test_Q2b_control_bothHooksChargeTheIdenticalFee() public {
        (, int256 dI) = _buyGas(keyI);
        (, int256 dS) = _buyGas(keyS);

        uint256 feeI = immutableHook.feesTakenCurrency0();
        uint256 feeS = sharedHook.feesTakenCurrency0();

        assertGt(feeI, 0, "the immutable hook charged nothing");
        assertEq(feeI, feeS, "THE TWO POOLS ARE NOT COMPARABLE: the fees differ");
        assertEq(DeltaLib.amount0(dI), DeltaLib.amount0(dS), "the two swaps did not move the same token");
        assertEq(DeltaLib.amount1(dI), DeltaLib.amount1(dS), "the two swaps did not move the same quote");

        emit log_named_uint("Q2b control: fee taken by BOTH hooks", feeI);
    }

    /// @notice What the write costs, and who has to make it.
    function test_Q2b_sharedHook_registrationCostAndAuthority() public {
        PoolKey memory k = PoolKey({
            currency0: address(token),
            currency1: Arc.USDC,
            fee: FEE,
            tickSpacing: SPACING + 30,
            hooks: address(sharedHook)
        });

        uint256 g = gasleft();
        sharedHook.register(k, address(0xCAFE));
        uint256 gasRegister = g - gasleft();
        assertEq(sharedHook.recipientOf(_id(k)), address(0xCAFE), "the registration did not stick");

        // A stranger cannot register, and a second registration is refused.
        vm.prank(address(0xBAD));
        (bool ok1,) = address(sharedHook)
            .call(abi.encodeWithSelector(SharedRecipientHook.register.selector, k, address(0xBAD)));
        assertFalse(ok1, "a stranger registered a recipient");
        (bool ok2,) = address(sharedHook)
            .call(abi.encodeWithSelector(SharedRecipientHook.register.selector, k, address(0xBAD)));
        assertFalse(ok2, "a pool was re-registered to a new recipient");
        assertEq(sharedHook.recipientOf(_id(k)), address(0xCAFE), "the recipient was overwritten");

        emit log_named_uint("Q2b gas: register one pool's recipient", gasRegister);
    }

    /// @notice THE FAILURE MODE THE IMMUTABLE MODEL CANNOT HAVE: a pool that
    ///         names the shared hook but was never registered.
    /// @dev C-8 measured that ANYONE may create a pool naming a hook, so this is
    ///      reachable by a stranger, not only by a mistake. Driven as a BUY so
    ///      the fee lands on the token leg - a real OpenZeppelin ERC-20, not the
    ///      `0x3600` shim - which makes the result shim-free.
    function test_Q2b_sharedHook_unregisteredPoolIsUntradeable() public {
        V4Swapper s = new V4Swapper();
        fundUsdc6(address(s), SWAP_USDC6 * 4);
        (bool ok, bytes memory ret) = callAndRollBack(
            address(s),
            abi.encodeWithSelector(
                V4Swapper.swap.selector, keyU, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1
            )
        );

        assertFalse(ok, "the unregistered pool traded - the fee went to address(0)");
        emit log_named_bytes32("Q2b unregistered-pool revert selector", bytes32(_sel(ret)));
        emit log_named_bytes("Q2b unregistered-pool revert data", ret);

        // POSITIVE CONTROL, same hook, same run: the REGISTERED pool trades.
        (, int256 d) = _buyGas(keyS);
        assertGt(DeltaLib.amount0(d), 0, "control: the registered pool moved no token");
        assertGt(sharedHook.feesTakenCurrency0(), 0, "control: the registered pool paid no fee");
    }

    /*//////////////////////////////////////////////////////////////
                    Q2c - THE SURFACE EACH MODEL FORCES
    //////////////////////////////////////////////////////////////*/

    function test_Q2c_theSurfaceEachModelForces() public {
        string[] memory imm = _abiOf("out/SpikeV4HookTake.t.sol/FeeTakingHook.json");
        string[] memory shr = _abiOf("out/SpikeV4HookCardinality.t.sol/SharedRecipientHook.json");

        assertGt(imm.length, 0, "control: could not read the immutable hook ABI");
        assertFalse(_anySigContains(imm, "register"), "the immutable hook has a registration fn");
        assertTrue(_anySigContains(shr, "register"), "the shared hook has no registration fn");
        assertTrue(_anySigContains(shr, "recipientOf"), "the shared hook exposes no recipient map");

        emit log_named_uint("Q2c immutable-recipient hook, external fns", imm.length);
        emit log_named_uint("Q2c shared-recipient hook,    external fns", shr.length);
        for (uint256 i; i < shr.length; ++i) {
            emit log_named_string("Q2c shared hook fn", shr[i]);
        }
        for (uint256 i; i < imm.length; ++i) {
            emit log_named_string("Q2c immutable hook fn", imm[i]);
        }
    }
}

/*//////////////////////////////////////////////////////////////////////////
        Q3 - THE TWO HOOKS NOBODY IN THIS TREE HAS EVER DRIVEN

    Every prior spike was `afterSwap`-only. `BEFORE_SWAP_FLAG` (1 << 7) and
    `BEFORE_SWAP_RETURNS_DELTA_FLAG` (1 << 3) have never been exercised
    here, so these two prototypes double as the proof that those bit
    positions are right: a wrong bit means the PoolManager silently never
    calls the hook, and every assertion below is shaped to catch that.

    BOTH ARE THROWAWAY, like the first prototype. No distribution, no split,
    no owner, no setters.
//////////////////////////////////////////////////////////////////////////*/

/// @notice Takes `feeBps` of the SPECIFIED leg, in `beforeSwap`.
///
/// @dev It has NO `afterSwap` function at all - not an empty one, not a
///      reverting one. That is deliberate: its address permits no `afterSwap`,
///      so if the PoolManager tried to call one the swap would revert, and the
///      test would say so. C-5 in prototype form.
///
///      SETTLEMENT. The hook `take`s inside `beforeSwap`, which debits it by
///      `fee`; the returned `BeforeSwapDelta`'s SPECIFIED component credits it
///      by `fee` when `PoolManager.swap` accounts the hook delta at the end. The
///      two net to zero and the unlock can close - the same trick the
///      `afterSwap` prototype uses, one callback earlier.
contract BeforeSwapFeeHook {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    uint160 internal constant REQUIRED = HookFlags.BEFORE_SWAP | HookFlags.BEFORE_SWAP_RETURNS_DELTA;

    uint16 public immutable feeBps;
    address public immutable feeRecipient;

    uint256 public beforeSwapCalls;
    uint256 public feesTakenCurrency0;
    uint256 public feesTakenCurrency1;

    error NotPoolManager();
    error HookAddressNotValid(address self);
    error ExactOutputNotModelled();

    constructor(uint16 feeBps_, address feeRecipient_) {
        if ((uint160(address(this)) & HookFlags.ALL) != REQUIRED) revert HookAddressNotValid(address(this));
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata params, bytes calldata)
        external
        returns (bytes4, int256, uint24)
    {
        if (msg.sender != ArcV4.POOL_MANAGER) revert NotPoolManager();
        // Q3 drives exact-input only; refusing rather than mis-signing is the
        // honest response to the case this spike does not measure.
        if (params.amountSpecified >= 0) revert ExactOutputNotModelled();
        beforeSwapCalls++;

        bool specifiedIsCurrency0 = (params.amountSpecified < 0) == params.zeroForOne;
        address specCurrency = specifiedIsCurrency0 ? key.currency0 : key.currency1;

        uint256 fee = (uint256(-params.amountSpecified) * feeBps) / 10_000;
        if (fee == 0) return (this.beforeSwap.selector, 0, 0);

        PM.take(specCurrency, feeRecipient, fee);
        if (specCurrency == key.currency0) feesTakenCurrency0 += fee;
        else feesTakenCurrency1 += fee;

        // BeforeSwapDelta: SPECIFIED in the high 128 bits, UNSPECIFIED in the
        // low 128. Positive = the hook is owed, i.e. the fee is skimmed off the
        // amount that reaches the pool.
        int256 bsd = int256(uint256(uint128(int128(uint128(fee)))) << 128);
        return (this.beforeSwap.selector, bsd, 0);
    }

    receive() external payable {}
}

/// @notice Takes `feeBps` in ONE named currency regardless of trade direction,
///         by holding BOTH permissions and using whichever leg is the target.
/// @dev The direct test of "does adding `beforeSwapReturnDelta` give a single
///      fee currency, or relocate the problem?".
contract SingleCurrencyFeeHook {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    uint160 internal constant REQUIRED = HookFlags.BEFORE_SWAP | HookFlags.AFTER_SWAP
        | HookFlags.BEFORE_SWAP_RETURNS_DELTA | HookFlags.AFTER_SWAP_RETURNS_DELTA;

    uint16 public immutable feeBps;
    address public immutable feeRecipient;
    address public immutable feeCurrency;

    uint256 public beforeSwapCalls;
    uint256 public afterSwapCalls;
    uint256 public beforeSwapTakes;
    uint256 public afterSwapTakes;
    uint256 public feesTakenCurrency0;
    uint256 public feesTakenCurrency1;

    error NotPoolManager();
    error HookAddressNotValid(address self);
    error ExactOutputNotModelled();

    constructor(uint16 feeBps_, address feeRecipient_, address feeCurrency_) {
        if ((uint160(address(this)) & HookFlags.ALL) != REQUIRED) revert HookAddressNotValid(address(this));
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
        feeCurrency = feeCurrency_;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata params, bytes calldata)
        external
        returns (bytes4, int256, uint24)
    {
        if (msg.sender != ArcV4.POOL_MANAGER) revert NotPoolManager();
        if (params.amountSpecified >= 0) revert ExactOutputNotModelled();
        beforeSwapCalls++;

        bool specifiedIsCurrency0 = (params.amountSpecified < 0) == params.zeroForOne;
        address specCurrency = specifiedIsCurrency0 ? key.currency0 : key.currency1;

        // Only act when the SPECIFIED leg is the currency we want the fee in.
        if (specCurrency != feeCurrency) return (this.beforeSwap.selector, 0, 0);

        uint256 fee = (uint256(-params.amountSpecified) * feeBps) / 10_000;
        if (fee == 0) return (this.beforeSwap.selector, 0, 0);

        PM.take(specCurrency, feeRecipient, fee);
        beforeSwapTakes++;
        if (specCurrency == key.currency0) feesTakenCurrency0 += fee;
        else feesTakenCurrency1 += fee;

        return (this.beforeSwap.selector, int256(uint256(uint128(int128(uint128(fee)))) << 128), 0);
    }

    function afterSwap(
        address,
        PoolKey calldata key,
        SwapParams calldata params,
        int256 delta,
        bytes calldata
    ) external returns (bytes4, int128) {
        if (msg.sender != ArcV4.POOL_MANAGER) revert NotPoolManager();
        afterSwapCalls++;

        bool specifiedIsCurrency0 = (params.amountSpecified < 0) == params.zeroForOne;
        address unspecCurrency = specifiedIsCurrency0 ? key.currency1 : key.currency0;

        // Only act when the UNSPECIFIED leg is the currency we want.
        if (unspecCurrency != feeCurrency) return (this.afterSwap.selector, 0);

        int128 unspecAmount = specifiedIsCurrency0 ? DeltaLib.amount1(delta) : DeltaLib.amount0(delta);
        uint256 magnitude =
            unspecAmount >= 0 ? uint256(uint128(unspecAmount)) : uint256(uint128(-unspecAmount));
        uint256 fee = (magnitude * feeBps) / 10_000;
        if (fee == 0) return (this.afterSwap.selector, 0);

        PM.take(unspecCurrency, feeRecipient, fee);
        afterSwapTakes++;
        if (unspecCurrency == key.currency0) feesTakenCurrency0 += fee;
        else feesTakenCurrency1 += fee;

        return (this.afterSwap.selector, int128(uint128(fee)));
    }

    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
    Q3 - DOES AN afterSwap-ONLY FEE SPLIT THE CURRENCY? (7.1 #1)

    C-10 records the mapping from `Hooks.afterSwap`. It was never driven in
    BOTH directions with the fee measured on one pool. This does that, then
    measures what `beforeSwapReturnDelta` changes.

    POOL SHAPE throughout: `currency0` = the launched token (a real
    OpenZeppelin ERC-20 in this fork), `currency1` = Arc `0x3600` USDC.
    So "fee in currency0" = fee in the TOKEN, "fee in currency1" = fee in
    the QUOTE.
//////////////////////////////////////////////////////////////////////////*/
contract SpikeQ3CurrencyTest is CardinalityBase {
    uint160 internal constant AFTER_FLAGS = HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA;
    uint160 internal constant BEFORE_FLAGS = HookFlags.BEFORE_SWAP | HookFlags.BEFORE_SWAP_RETURNS_DELTA;
    uint160 internal constant BOTH_FLAGS = HookFlags.BEFORE_SWAP | HookFlags.AFTER_SWAP
        | HookFlags.BEFORE_SWAP_RETURNS_DELTA | HookFlags.AFTER_SWAP_RETURNS_DELTA;

    int24 internal startTick;
    int24 internal tickLower;
    int24 internal tickUpper;
    address internal sink = address(0xFEE50);

    /// @dev Q3 IS THE ONLY SUITE HERE THAT NEEDS TO TRADE BOTH DIRECTIONS ON
    ///      ONE POOL, and that is what makes its sizing different from every
    ///      other suite in this tree.
    ///
    ///      MEASURED, AFTER THE TRAP FIRED: with the rest of this file's
    ///      parameters (`LIQUIDITY = 5e15`, a 20-spacing range) a 20-USDC
    ///      priming buy does not merely enter the range - it EXHAUSTS the
    ///      position and pins the pool at `MAX_SQRT_RATIO - 1`. The next buy
    ///      then reverts `PriceLimitAlreadyExceeded(0xfffd..8d25, 0xfffd..8d25)`
    ///      = `0x7c9c6e8f`, both operands decoding to that pin. That is C-4's
    ///      second edge and [TAKE] §7.2's item 4, hit again by a spike that had
    ///      read about it - so the parameters below are 10x the liquidity over
    ///      twice the range, and the tick is asserted to be STRICTLY INSIDE the
    ///      range after every price-raising swap rather than merely above its
    ///      lower bound.
    int256 internal constant Q3_LIQUIDITY = 5e16;
    int24 internal constant Q3_RANGE_SPACINGS = 40;
    uint256 internal constant PRIME_USDC6 = 10_000_000; // 10 USDC
    uint256 internal constant SELL_TOKENS18 = 50_000e18;

    /// @notice The in-range assertion both traps need.
    /// @dev A price BELOW `tickLower` makes a buy a silent no-op that reports
    ///      success; a price pinned at the limit makes the next buy revert. Only
    ///      an interval check catches both.
    function _assertInRange(bytes32 pid, string memory whenn) internal view {
        int24 t = _tickOf(pid);
        require(t >= tickLower, string.concat("BELOW RANGE (no-op territory) after ", whenn));
        require(t < tickUpper, string.concat("ABOVE RANGE (pin territory) after ", whenn));
    }

    function setUp() public {
        _setUpBase();
    }

    /// @notice Stand up a hooked pool, open the single-sided token position and
    ///         prime the price INTO the range so BOTH directions can trade.
    function _standUp(address hookAddr) internal returns (PoolKey memory k, bytes32 pid) {
        k = _key(hookAddr);
        pid = _id(k);
        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);
        int24 st = PM.initialize(k, sqrtP);
        tickLower = ((st / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * Q3_RANGE_SPACINGS;
        require(tickLower > st, "range must start above spot");

        DirectCustody lp = new DirectCustody();
        lp.configure(k, tickLower, tickUpper);
        token.transfer(address(lp), 5e26);
        lp.open(Q3_LIQUIDITY);

        // Prime with a buy so the pool holds BOTH legs.
        V4Swapper primer = new V4Swapper();
        fundUsdc6(address(primer), PRIME_USDC6 * 4);
        int256 d = primer.swap(k, false, -int256(PRIME_USDC6), TickMath.MAX_SQRT_RATIO - 1);
        require(DeltaLib.amount0(d) > 0, "NO-OP: priming received no token");
        require(DeltaLib.amount1(d) < 0, "NO-OP: priming paid no quote");
        _assertInRange(pid, "priming");
    }

    function _buy(PoolKey memory k) internal returns (int256 d) {
        V4Swapper s = new V4Swapper();
        fundUsdc6(address(s), SWAP_USDC6 * 4);
        d = s.swap(k, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);
        require(DeltaLib.amount0(d) > 0, "NO-OP: the buy received no token");
        require(DeltaLib.amount1(d) < 0, "NO-OP: the buy paid no quote");
        _assertInRange(_id(k), "the buy");
    }

    function _sell(PoolKey memory k) internal returns (int256 d) {
        V4Swapper s = new V4Swapper();
        token.transfer(address(s), SELL_TOKENS18 * 4);
        d = s.swap(k, true, -int256(SELL_TOKENS18), TickMath.MIN_SQRT_RATIO + 1);
        require(DeltaLib.amount0(d) < 0, "NO-OP: the sell moved no token");
        require(DeltaLib.amount1(d) > 0, "NO-OP: the sell received no quote");
    }

    /*//////////////////////////////////////////////////////////////
        Q3a - afterSwap ALONE, BOTH DIRECTIONS, ONE POOL
    //////////////////////////////////////////////////////////////*/

    function test_Q3a_afterSwapOnly_theDirectionChoosesTheFeeCurrency() public {
        (address h,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(FEE_BPS, sink, uint8(0))),
            AFTER_FLAGS
        );
        FeeTakingHook hook = FeeTakingHook(payable(h));
        (PoolKey memory k,) = _standUp(h);

        Leg memory buy = _driveAfterLeg(hook, k, true);
        Leg memory sell = _driveAfterLeg(hook, k, false);

        assertGt(buy.feeToken, 0, "the BUY paid no fee in the token");
        assertEq(buy.feeQuote, 0, "the BUY also paid a fee in the quote");
        assertEq(buy.sinkToken, buy.feeToken, "sink balance disagrees with the hook's accounting");
        assertEq(buy.sinkQuote, 0, "the sink received quote on a buy");

        assertGt(sell.feeQuote, 0, "the SELL paid no fee in the quote");
        assertEq(sell.feeToken, 0, "the SELL also paid a fee in the token");
        assertEq(sell.sinkQuote, sell.feeQuote, "sink balance disagrees with the hook's accounting");
        assertEq(sell.sinkToken, 0, "the sink received token on a sell");

        assertEq(hook.afterSwapCalls(), 3, "afterSwap did not fire on all three swaps");

        emit log_named_uint("Q3a BUY  fee, currency0 = TOKEN (18dp)", buy.feeToken);
        emit log_named_uint("Q3a BUY  fee, currency1 = USDC  (6dp)", buy.feeQuote);
        emit log_named_uint("Q3a SELL fee, currency0 = TOKEN (18dp)", sell.feeToken);
        emit log_named_uint("Q3a SELL fee, currency1 = USDC  (6dp)", sell.feeQuote);
        emit log_string("Q3a: afterSwap ALONE -> a buy pays in the TOKEN, a sell pays in the QUOTE");
    }

    /*//////////////////////////////////////////////////////////////
        Q3b - beforeSwapReturnDelta ALONE, BOTH DIRECTIONS
    //////////////////////////////////////////////////////////////*/

    function test_Q3b_beforeSwapReturnDeltaOnly_theSplitIsINVERTED_notRemoved() public {
        (address h,) = _mineAndDeploy(
            abi.encodePacked(type(BeforeSwapFeeHook).creationCode, abi.encode(FEE_BPS, sink)), BEFORE_FLAGS
        );
        BeforeSwapFeeHook hook = BeforeSwapFeeHook(payable(h));

        // THE FLAG PROOF. If `BEFORE_SWAP_FLAG` were not `1 << 7`, the
        // PoolManager would never call this hook and `beforeSwapCalls` would
        // stay 0 while the swap succeeded - a silent no-fee pool.
        assertEq(uint160(h) & HookFlags.ALL, BEFORE_FLAGS, "mined address does not carry 0x0088");
        assertEq(hook.beforeSwapCalls(), 0, "control: the counter did not start at zero");

        (PoolKey memory k,) = _standUp(h);
        assertGt(hook.beforeSwapCalls(), 0, "THE POOLMANAGER NEVER CALLED beforeSwap - the flag is wrong");

        Leg memory buy = _driveBeforeLeg(hook, k, true);
        Leg memory sell = _driveBeforeLeg(hook, k, false);

        assertGt(buy.feeQuote, 0, "the BUY paid no fee in the quote");
        assertEq(buy.feeToken, 0, "the BUY also paid a fee in the token");
        assertGt(sell.feeToken, 0, "the SELL paid no fee in the token");
        assertEq(sell.feeQuote, 0, "the SELL also paid a fee in the quote");

        emit log_named_uint("Q3b BUY  fee, currency0 = TOKEN (18dp)", buy.feeToken);
        emit log_named_uint("Q3b BUY  fee, currency1 = USDC  (6dp)", buy.feeQuote);
        emit log_named_uint("Q3b SELL fee, currency0 = TOKEN (18dp)", sell.feeToken);
        emit log_named_uint("Q3b SELL fee, currency1 = USDC  (6dp)", sell.feeQuote);
        emit log_named_uint("Q3b beforeSwap calls", hook.beforeSwapCalls());
        emit log_string("Q3b: beforeSwapReturnDelta ALONE -> buy pays QUOTE, sell pays TOKEN. INVERTED.");
    }

    /*//////////////////////////////////////////////////////////////
        Q3c - BOTH PERMISSIONS: ONE FEE CURRENCY, BOTH DIRECTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev Split across a struct because the one-function version hit solc's
    ///      "stack too deep" - `via_ir` is OFF in this repo's `foundry.toml` and
    ///      this spike does not get to change it. Mechanical; the sequence and
    ///      the assertions are unchanged.
    struct Leg {
        uint256 feeToken;
        uint256 feeQuote;
        uint256 beforeTakes;
        uint256 afterTakes;
        uint256 sinkToken;
        uint256 sinkQuote;
    }

    /// @dev Records BOTH the hook's own counters and the recipient's REAL
    ///      balance movement. If those two ever disagree, one of them is not
    ///      measuring the fee, and a test that watched only one could not tell.
    function _driveAfterLeg(FeeTakingHook hook, PoolKey memory k, bool isBuy)
        internal
        returns (Leg memory L)
    {
        uint256 t0 = hook.feesTakenCurrency0();
        uint256 q0 = hook.feesTakenCurrency1();
        uint256 st0 = token.balanceOf(sink);
        uint256 sq0 = IERC20(Arc.USDC).balanceOf(sink);
        if (isBuy) _buy(k);
        else _sell(k);
        L.feeToken = hook.feesTakenCurrency0() - t0;
        L.feeQuote = hook.feesTakenCurrency1() - q0;
        L.sinkToken = token.balanceOf(sink) - st0;
        L.sinkQuote = IERC20(Arc.USDC).balanceOf(sink) - sq0;
    }

    function _driveBeforeLeg(BeforeSwapFeeHook hook, PoolKey memory k, bool isBuy)
        internal
        returns (Leg memory L)
    {
        uint256 t0 = hook.feesTakenCurrency0();
        uint256 q0 = hook.feesTakenCurrency1();
        if (isBuy) _buy(k);
        else _sell(k);
        L.feeToken = hook.feesTakenCurrency0() - t0;
        L.feeQuote = hook.feesTakenCurrency1() - q0;
    }

    function _driveLeg(SingleCurrencyFeeHook hook, PoolKey memory k, bool isBuy)
        internal
        returns (Leg memory L)
    {
        uint256 t0 = hook.feesTakenCurrency0();
        uint256 q0 = hook.feesTakenCurrency1();
        uint256 b0 = hook.beforeSwapTakes();
        uint256 a0 = hook.afterSwapTakes();

        if (isBuy) _buy(k);
        else _sell(k);

        L.feeToken = hook.feesTakenCurrency0() - t0;
        L.feeQuote = hook.feesTakenCurrency1() - q0;
        L.beforeTakes = hook.beforeSwapTakes() - b0;
        L.afterTakes = hook.afterSwapTakes() - a0;
    }

    function test_Q3c_bothPermissions_pinASingleFeeCurrency() public {
        (address h,) = _mineAndDeploy(
            abi.encodePacked(type(SingleCurrencyFeeHook).creationCode, abi.encode(FEE_BPS, sink, Arc.USDC)),
            BOTH_FLAGS
        );
        SingleCurrencyFeeHook hook = SingleCurrencyFeeHook(payable(h));
        assertEq(uint160(h) & HookFlags.ALL, BOTH_FLAGS, "mined address does not carry 0x00cc");

        (PoolKey memory k,) = _standUp(h);

        Leg memory buy = _driveLeg(hook, k, true);
        Leg memory sell = _driveLeg(hook, k, false);

        // THE CLAIM: one currency, both directions.
        assertGt(buy.feeQuote, 0, "the BUY paid no quote fee");
        assertEq(buy.feeToken, 0, "the BUY leaked a fee in the TOKEN");
        assertGt(sell.feeQuote, 0, "the SELL paid no quote fee");
        assertEq(sell.feeToken, 0, "the SELL leaked a fee in the TOKEN");

        // AND WHICH CALLBACK DID IT, so the mechanism is visible rather than
        // inferred from the totals.
        assertEq(buy.beforeTakes, 1, "the buy's fee did not come from beforeSwap");
        assertEq(buy.afterTakes, 0, "afterSwap also took on the buy");
        assertEq(sell.beforeTakes, 0, "beforeSwap also took on the sell");
        assertEq(sell.afterTakes, 1, "the sell's fee did not come from afterSwap");

        // Both callbacks really ran on both swaps - the branch is inside the
        // hook, not in the PoolManager skipping a callback.
        assertGt(hook.beforeSwapCalls(), 2, "beforeSwap did not run on every swap");
        assertGt(hook.afterSwapCalls(), 2, "afterSwap did not run on every swap");

        emit log_named_uint("Q3c BUY  fee in USDC (6dp), taken in beforeSwap", buy.feeQuote);
        emit log_named_uint("Q3c SELL fee in USDC (6dp), taken in afterSwap ", sell.feeQuote);
        emit log_named_uint("Q3c BUY  fee in TOKEN                          ", buy.feeToken);
        emit log_named_uint("Q3c SELL fee in TOKEN                          ", sell.feeToken);
        emit log_named_uint("Q3c beforeSwap calls / afterSwap calls (total) ", hook.beforeSwapCalls());
        emit log_string("Q3c: a SINGLE fee currency requires BOTH permissions and a per-direction branch");
    }

    /// @notice The base against which Q3c's numbers should be read: the same
    ///         swaps, the same fee rate, the same pool shape, `afterSwap` only.
    /// @dev Without this, "the buy paid 250000 USDC units" carries no
    ///      information about what the single-currency choice actually costs a
    ///      trader relative to the split-currency one.
    function test_Q3c_control_theSameSwapsUnderTheAfterSwapOnlyHook() public {
        (address h,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(FEE_BPS, sink, uint8(0))),
            AFTER_FLAGS
        );
        FeeTakingHook hook = FeeTakingHook(payable(h));
        (PoolKey memory k,) = _standUp(h);

        uint256 tok0 = hook.feesTakenCurrency0();
        int256 dBuy = _buy(k);
        uint256 buyFeeToken = hook.feesTakenCurrency0() - tok0;

        uint256 usd1 = hook.feesTakenCurrency1();
        int256 dSell = _sell(k);
        uint256 sellFeeQuote = hook.feesTakenCurrency1() - usd1;

        emit log_named_int("Q3c control BUY  delta0 (token)", DeltaLib.amount0(dBuy));
        emit log_named_int("Q3c control BUY  delta1 (quote)", DeltaLib.amount1(dBuy));
        emit log_named_int("Q3c control SELL delta0 (token)", DeltaLib.amount0(dSell));
        emit log_named_int("Q3c control SELL delta1 (quote)", DeltaLib.amount1(dSell));
        emit log_named_uint("Q3c control BUY  fee in TOKEN ", buyFeeToken);
        emit log_named_uint("Q3c control SELL fee in QUOTE ", sellFeeQuote);
    }
}
