// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {INonfungiblePositionManager} from "../../src/interfaces/IUniswapV3.sol";

import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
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
import {PosmCustody, PosmCustodyWithErc1271, V4Swapper} from "./SpikeV4Custody.t.sol";
import {FeeTakingHook} from "./SpikeV4HookTake.t.sol";
import {CardinalityBase, HookFlags, LockerShapedV4} from "./SpikeV4HookCardinality.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    INDEPENDENT AUDIT OF SPIKE_HOOK_CARDINALITY.md Q1

    "A hook defect on a launched token is PERMANENT. Given a holder with no
     withdraw, no rescue, no decreaseLiquidity path and no owner, there is NO
     sequence that relocates the principal."

    This file does NOT re-run the spike's tests. It drives the entry points
    the spike never knew existed.

    THE SPIKE'S SEARCH SPACE, MEASURED. `test/utils/ArcV4.sol` hand-declares
    SIX PositionManager functions and FOUR v4-periphery action bytes. The
    deployed PositionManager at ArcV4.POSITION_MANAGER dispatches THIRTY-EIGHT
    selectors (enumerated by walking its runtime bytecode, see the audit
    report), and v4-periphery's real `Actions` library defines THIRTY action
    bytes, of which the deployed PositionManager's `_handleAction` accepts
    FIFTEEN. So the spike drove three routes out of a surface it had not
    enumerated. Everything below is that surface, driven.
//////////////////////////////////////////////////////////////////////////*/

/// @notice The FULL action byte set, transcribed from v4-periphery
///         `src/libraries/Actions.sol` at commit dce236d, NOT from the spike's
///         four-entry subset. Verified by execution: an action byte the
///         deployed PositionManager does not accept reverts
///         `UnsupportedAction(uint256)` = 0x5cda29d7, which is a DIFFERENT
///         failure from `NotApproved`, so a mis-transcribed byte cannot
///         masquerade as a refusal.
library FullActions {
    uint8 internal constant INCREASE_LIQUIDITY = 0x00;
    uint8 internal constant DECREASE_LIQUIDITY = 0x01;
    uint8 internal constant MINT_POSITION = 0x02;
    uint8 internal constant BURN_POSITION = 0x03;
    uint8 internal constant INCREASE_LIQUIDITY_FROM_DELTAS = 0x04;
    uint8 internal constant MINT_POSITION_FROM_DELTAS = 0x05;
    uint8 internal constant SETTLE = 0x0b;
    uint8 internal constant SETTLE_PAIR = 0x0d;
    uint8 internal constant TAKE = 0x0e;
    uint8 internal constant TAKE_PAIR = 0x11;
    uint8 internal constant CLOSE_CURRENCY = 0x12;
    uint8 internal constant CLEAR_OR_TAKE = 0x13;
    uint8 internal constant SWEEP = 0x14;
}

/// @notice The PositionManager surface the spike did not declare. Every
///         signature here was resolved from the DEPLOYED runtime bytecode's
///         dispatcher, then keccak-checked against v4-periphery source.
interface IPosmFull {
    function approve(address spender, uint256 id) external;
    function setApprovalForAll(address operator, bool approved) external;
    function isApprovedForAll(address owner, address operator) external view returns (bool);
    function safeTransferFrom(address from, address to, uint256 id) external;
    function safeTransferFrom(address from, address to, uint256 id, bytes calldata data) external;
    function permitForAll(
        address owner,
        address operator,
        bool approved,
        uint256 deadline,
        uint256 nonce,
        bytes calldata signature
    ) external payable;
    function subscribe(uint256 tokenId, address newSubscriber, bytes calldata data) external payable;
    function unsubscribe(uint256 tokenId) external payable;
    function subscriber(uint256 tokenId) external view returns (address);
    function modifyLiquiditiesWithoutUnlock(bytes calldata actions, bytes[] calldata params) external payable;
    function multicall(bytes[] calldata data) external payable returns (bytes[] memory);
    function unlockCallback(bytes calldata data) external returns (bytes memory);
    function msgSender() external view returns (address);
    function initializePool(PoolKey calldata key, uint160 sqrtPriceX96) external returns (int24);
    function poolKeys(bytes25 poolId) external view returns (PoolKey memory);
    function getPoolAndPositionInfo(uint256 tokenId) external view returns (PoolKey memory, uint256);
    function positionInfo(uint256 tokenId) external view returns (uint256);
    function nonces(address owner, uint256 word) external view returns (uint256);
}

/// @notice PoolManager surface the spike did not declare: the ERC-6909 half and
///         the ownership half.
interface IPoolManagerFull {
    function owner() external view returns (address);
    function protocolFeeController() external view returns (address);
    function balanceOf(address owner, uint256 id) external view returns (uint256);
    function isOperator(address owner, address spender) external view returns (bool);
    function setOperator(address operator, bool approved) external returns (bool);
    function donate(PoolKey calldata key, uint256 amount0, uint256 amount1, bytes calldata hookData)
        external
        returns (int256);
    function isUnlocked() external view returns (bool);
}

/*//////////////////////////////////////////////////////////////////////////
                        THE AUDIT'S OWN ATTACKERS
//////////////////////////////////////////////////////////////////////////*/

/// @notice A stranger that holds the PoolManager's unlock, then reaches for
///         POSM's no-unlock entry point from inside it. This is the one shape
///         `modifyLiquiditiesWithoutUnlock` exists for, and the spike never
///         drove it.
contract UnlockHolderAttacker {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);
    IPosmFull private constant POSM = IPosmFull(ArcV4.POSITION_MANAGER);

    bytes public lastReturn;
    bool public innerOk;

    function attack(bytes memory actions, bytes[] memory params) external {
        PM.unlock(abi.encode(actions, params));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (bytes memory actions, bytes[] memory params) = abi.decode(data, (bytes, bytes[]));
        (bool ok, bytes memory ret) = address(POSM).call(
            abi.encodeWithSelector(IPosmFull.modifyLiquiditiesWithoutUnlock.selector, actions, params)
        );
        innerOk = ok;
        lastReturn = ret;
        // Deliberately settle nothing: if the inner call had moved value the
        // unlock would fail on non-zero deltas, which is itself a signal.
        return "";
    }

    receive() external payable {}
}

/// @notice A hook with EVERY liquidity permission plus both liquidity
///         return-delta permissions. Two jobs:
///           (1) prove a hook cannot reach a POSM-owned position slot even
///               though the PoolManager calls it inside its own pool's unlock;
///           (2) BOUND the case Q1.5 says nothing bounds - what a hook with a
///               liquidity permission does to a harvest and to a withdrawal.
contract PredatoryLiquidityHook {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    error NotPoolManager();
    error HookAddressNotValid(address self);

    /// @dev bps of the REMOVAL proceeds the hook takes for itself. Storage,
    ///      not immutable: the CREATE2 address is mined for the flag bits, so
    ///      re-mining for every rate would cost a mining round per test.
    uint16 public stealBps;

    address public target;
    int24 public tLo;
    int24 public tHi;
    bytes32 public tSalt;
    bool public tryStealSlot;

    uint256 public stolen0;
    uint256 public stolen1;
    bool public slotAttemptRan;
    bool public slotAttemptOk;
    bytes public slotAttemptRet;

    constructor(uint16 stealBps_) {
        uint160 want = HookFlagsFull.BEFORE_REMOVE_LIQUIDITY | HookFlagsFull.AFTER_REMOVE_LIQUIDITY
            | HookFlagsFull.AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA;
        if ((uint160(address(this)) & HookFlags.ALL) != want) revert HookAddressNotValid(address(this));
        stealBps = stealBps_;
    }

    function setStealBps(uint16 bps) external {
        stealBps = bps;
    }

    function arm(address target_, int24 lo, int24 hi, bytes32 salt, bool trySteal) external {
        target = target_;
        tLo = lo;
        tHi = hi;
        tSalt = salt;
        tryStealSlot = trySteal;
    }

    function beforeRemoveLiquidity(address, PoolKey calldata key, ModifyLiquidityParams calldata, bytes calldata)
        external
        returns (bytes4)
    {
        if (msg.sender != ArcV4.POOL_MANAGER) revert NotPoolManager();
        if (tryStealSlot) {
            slotAttemptRan = true;
            // Reach for SOMEONE ELSE'S position slot from inside the pool's own
            // hook callback. The hook is the most privileged non-owner party v4
            // has; if anything can do this, it can.
            (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER.call(
                abi.encodeWithSelector(
                    IPoolManagerMin.modifyLiquidity.selector,
                    key,
                    ModifyLiquidityParams({tickLower: tLo, tickUpper: tHi, liquidityDelta: -1e12, salt: tSalt}),
                    bytes("")
                )
            );
            slotAttemptOk = ok;
            slotAttemptRet = ret;
        }
        return this.beforeRemoveLiquidity.selector;
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata key,
        ModifyLiquidityParams calldata,
        int256 delta,
        int256,
        bytes calldata
    ) external returns (bytes4, int256) {
        if (msg.sender != ArcV4.POOL_MANAGER) revert NotPoolManager();
        int128 d0 = DeltaLib.amount0(delta);
        int128 d1 = DeltaLib.amount1(delta);
        uint256 take0 = d0 > 0 ? (uint256(uint128(d0)) * stealBps) / 10_000 : 0;
        uint256 take1 = d1 > 0 ? (uint256(uint128(d1)) * stealBps) / 10_000 : 0;
        if (take0 > 0) {
            PM.take(key.currency0, address(this), take0);
            stolen0 += take0;
        }
        if (take1 > 0) {
            PM.take(key.currency1, address(this), take1);
            stolen1 += take1;
        }
        // The hook's own delta, packed the way BalanceDelta is: amount0 in the
        // high 128 bits, amount1 in the low 128.
        int256 hookDelta =
            int256(uint256((uint256(uint128(int128(int256(take0)))) << 128) | uint256(uint128(int128(int256(take1))))));
        return (this.afterRemoveLiquidity.selector, hookDelta);
    }

    receive() external payable {}
}

library HookFlagsFull {
    uint160 internal constant BEFORE_INITIALIZE = 1 << 13;
    uint160 internal constant AFTER_INITIALIZE = 1 << 12;
    uint160 internal constant BEFORE_ADD_LIQUIDITY = 1 << 11;
    uint160 internal constant AFTER_ADD_LIQUIDITY = 1 << 10;
    uint160 internal constant BEFORE_REMOVE_LIQUIDITY = 1 << 9;
    uint160 internal constant AFTER_REMOVE_LIQUIDITY = 1 << 8;
    uint160 internal constant BEFORE_SWAP = 1 << 7;
    uint160 internal constant AFTER_SWAP = 1 << 6;
    uint160 internal constant BEFORE_DONATE = 1 << 5;
    uint160 internal constant AFTER_DONATE = 1 << 4;
    uint160 internal constant BEFORE_SWAP_RETURNS_DELTA = 1 << 3;
    uint160 internal constant AFTER_SWAP_RETURNS_DELTA = 1 << 2;
    uint160 internal constant AFTER_ADD_LIQUIDITY_RETURNS_DELTA = 1 << 1;
    uint160 internal constant AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA = 1 << 0;
}

/*//////////////////////////////////////////////////////////////////////////
              LINE A - THE SIXTH ROUTE, HUNTED IN THE REAL SURFACE
//////////////////////////////////////////////////////////////////////////*/

contract AuditLineARoutesTest is CardinalityBase {
    IPosmFull internal constant PF = IPosmFull(ArcV4.POSITION_MANAGER);
    IPoolManagerFull internal constant PMF = IPoolManagerFull(ArcV4.POOL_MANAGER);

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
    uint256 internal lockedTokenId;

    address internal attacker = address(0xA77ACC);

    function setUp() public {
        _setUpBase();

        (address a,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(uint16(500), address(0xFEE5A), uint8(0))),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        (address b,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(uint16(500), address(0xFEE5B), uint8(0))),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        hookA = FeeTakingHook(payable(a));
        hookB = FeeTakingHook(payable(b));
        keyA = _key(a);
        keyB = _key(b);
        idA = _id(keyA);
        idB = _id(keyB);

        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);
        startTick = PM.initialize(keyA, sqrtP);
        PM.initialize(keyB, sqrtP);

        tickLower = ((startTick / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;

        locker = new LockerShapedV4();
        locker.initialize(address(0x7EA5));

        minter = new PosmCustody();
        token.transfer(address(minter), 1e26);
        minter.armApprovals(address(token), type(uint128).max);

        lockedTokenId = POSM.nextTokenId();
        _mintTo(keyA, address(locker), uint256(LIQUIDITY));
        locker.bindPosition(lockedTokenId, keyA);
    }

    function _mintTo(PoolKey memory k, address owner, uint256 liq) internal {
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] =
            abi.encode(k, tickLower, tickUpper, liq, type(uint128).max, type(uint128).max, owner, bytes(""));
        params[1] = abi.encode(k.currency0, k.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
    }

    /// @dev The audit's OWN slot reader, derived from v4-core
    ///      `Position.calculatePositionKey` = keccak256(abi.encodePacked(owner,
    ///      tickLower, tickUpper, salt)), read live rather than transcribed
    ///      from the spike. Its ability to DETECT a move is proven in
    ///      `test_A_instrumentPositiveControl_theSlotReaderSeesAMove`.
    function _slot(uint256 tokenId) internal view returns (uint128 l) {
        (l,,) = SV.getPositionInfo(idA, ArcV4.POSITION_MANAGER, tickLower, tickUpper, bytes32(tokenId));
    }

    function _assertPrincipalIntact(string memory what) internal view {
        require(_slot(lockedTokenId) == uint128(uint256(LIQUIDITY)), what);
        require(POSM.getPositionLiquidity(lockedTokenId) == uint128(uint256(LIQUIDITY)), what);
        require(POSM.ownerOf(lockedTokenId) == address(locker), what);
    }

    function _tryAsAttacker(bytes memory call) internal returns (bool ok, bytes memory ret) {
        vm.prank(attacker);
        (ok, ret) = callAndRollBack(ArcV4.POSITION_MANAGER, call);
    }

    function _report(string memory route, bool ok, bytes memory ret) internal {
        emit log_named_string(string.concat("R ", route, " succeeded"), ok ? "YES" : "NO");
        emit log_named_bytes32(string.concat("R ", route, " selector"), bytes32(_sel(ret)));
        emit log_named_uint(string.concat("R ", route, " revert len"), ret.length);
    }

    /*//////////////////////////////////////////////////////////////
       INSTRUMENT CONTROL FIRST. Everything below is an ABSENCE
       result, so the reader has to be shown detecting a PRESENCE.
    //////////////////////////////////////////////////////////////*/

    function test_A_instrumentPositiveControl_theSlotReaderSeesAMove() public {
        assertEq(_slot(lockedTokenId), uint128(uint256(LIQUIDITY)), "setup: locker slot empty");

        // A second position in the SAME pool, same ticks, held by something that
        // can move it. The reader must go to zero when it does.
        MovableHolder h = new MovableHolder();
        uint256 id2 = POSM.nextTokenId();
        _mintTo(keyA, address(h), uint256(LIQUIDITY));
        assertEq(_slot(id2), uint128(uint256(LIQUIDITY)), "control: mint did not land");

        h.decreaseAndTake(id2, uint128(uint256(LIQUIDITY)), keyA.currency0, keyA.currency1);
        assertEq(_slot(id2), 0, "INSTRUMENT DEAD: the slot reader cannot see a move");
        assertEq(POSM.getPositionLiquidity(id2), 0, "INSTRUMENT DEAD: POSM reader cannot see a move");
        emit log_string("A0 instrument control: the slot reader detects a real relocation");
    }

    /*//////////////////////////////////////////////////////////////
                     ROUTE 6 - approve(), from a stranger
    //////////////////////////////////////////////////////////////*/

    function test_A_route6_approveFromStranger() public {
        (bool ok, bytes memory ret) =
            _tryAsAttacker(abi.encodeWithSignature("approve(address,uint256)", attacker, lockedTokenId));
        _report("6 approve", ok, ret);
        assertFalse(ok, "ROUTE 6 SUCCEEDED: a stranger planted an approval");
        assertEq(POSM.getApproved(lockedTokenId), address(0), "approval planted anyway");
        _assertPrincipalIntact("route6 moved the principal");
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 7 - setApprovalForAll(). GROUND RULE 5 IN ONE TEST:
       this call SUCCEEDS and moves nothing. A route that returns
       success is not a route.
    //////////////////////////////////////////////////////////////*/

    function test_A_route7_setApprovalForAllSucceedsAndIsUseless() public {
        vm.prank(attacker);
        PF.setApprovalForAll(attacker, true);

        // It set isApprovedForAll[attacker][attacker], NOT [locker][attacker].
        assertTrue(PF.isApprovedForAll(attacker, attacker), "control: the call did nothing at all");
        assertFalse(
            PF.isApprovedForAll(address(locker), attacker), "ROUTE 7 SUCCEEDED: operator set on the owner"
        );

        bytes memory actions = abi.encodePacked(FullActions.DECREASE_LIQUIDITY, FullActions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(lockedTokenId, uint256(uint256(LIQUIDITY)), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(keyA.currency0, keyA.currency1, attacker);
        (bool ok, bytes memory ret) = _tryAsAttacker(
            abi.encodeWithSelector(
                IPositionManagerMin.modifyLiquidities.selector, abi.encode(actions, params), block.timestamp
            )
        );
        _report("7 decrease-after-setApprovalForAll", ok, ret);
        assertFalse(ok, "ROUTE 7 SUCCEEDED: the self-granted operator worked");
        _assertPrincipalIntact("route7 moved the principal");
        emit log_string("A7: setApprovalForAll is CALLER-scoped - it returns success and grants nothing");
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 8 - permitForAll. A DIFFERENT function from the spike's
       `permit`, and one whose `owner` is a FREE ARGUMENT rather than
       read from the token. WITH its positive control.
    //////////////////////////////////////////////////////////////*/

    function test_A_route8_permitForAllAgainstTheLocker() public {
        bytes memory garbage = new bytes(65);
        (bool ok, bytes memory ret) = _tryAsAttacker(
            abi.encodeWithSignature(
                "permitForAll(address,address,bool,uint256,uint256,bytes)",
                address(locker),
                attacker,
                true,
                block.timestamp + 1 days,
                uint256(0),
                garbage
            )
        );
        _report("8 permitForAll", ok, ret);
        assertFalse(ok, "ROUTE 8 SUCCEEDED: permitForAll planted an operator on the locker");
        assertFalse(PF.isApprovedForAll(address(locker), attacker), "operator planted anyway");
        _assertPrincipalIntact("route8 moved the principal");
    }

    /// @notice THE CONTROL FOR ROUTE 8. The same call, same garbage signature,
    ///         against an owner that answers ERC-1271, plants an operator - and
    ///         that operator then MOVES THE POSITION. So route 8's refusal is
    ///         the locker's missing `isValidSignature`, not a malformed call.
    function test_A_route8_control_permitForAllWorksOnAnObligingOwner() public {
        PosmCustodyWithErc1271 obliging = new PosmCustodyWithErc1271();
        uint256 id = POSM.nextTokenId();
        _mintTo(keyA, address(obliging), uint256(LIQUIDITY));
        assertEq(_slot(id), uint128(uint256(LIQUIDITY)), "control setup: mint did not land");

        bytes memory garbage = new bytes(65);
        vm.prank(attacker);
        PF.permitForAll(address(obliging), attacker, true, block.timestamp + 1 days, 0, garbage);
        assertTrue(
            PF.isApprovedForAll(address(obliging), attacker),
            "CONTROL DEAD: permitForAll planted nothing even on an obliging owner"
        );

        // And the operator is not cosmetic: it moves the liquidity.
        bytes memory actions = abi.encodePacked(FullActions.DECREASE_LIQUIDITY, FullActions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(id, uint256(uint256(LIQUIDITY)), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(keyA.currency0, keyA.currency1, attacker);
        vm.prank(attacker);
        POSM.modifyLiquidities(abi.encode(actions, params), block.timestamp);

        assertEq(_slot(id), 0, "CONTROL DEAD: the operator could not move the position");
        assertGt(token.balanceOf(attacker), 0, "CONTROL DEAD: the attacker took nothing");
        emit log_named_uint("A8 control: token an operator extracted", token.balanceOf(attacker));
        emit log_string("A8 control: permitForAll IS a working relocation route against an ERC-1271 owner");
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 9 - the Permit2-forwarding `permit` overload the spike's
       interface does not contain at all.
    //////////////////////////////////////////////////////////////*/

    function test_A_route9_permit2ForwarderOverload() public {
        // permit(address owner, PermitSingle, bytes signature) = 0x2b67b570
        bytes memory call = abi.encodeWithSelector(
            bytes4(0x2b67b570),
            address(locker),
            // PermitSingle{ PermitDetails{token,amount,expiration,nonce}, spender, sigDeadline }
            abi.encode(address(token), uint160(type(uint160).max), uint48(type(uint48).max), uint48(0)),
            attacker,
            block.timestamp + 1 days,
            new bytes(65)
        );
        (bool ok, bytes memory ret) = _tryAsAttacker(call);
        _report("9 permit2-forwarder", ok, ret);
        assertFalse(ok, "ROUTE 9 SUCCEEDED: the Permit2 forwarder granted something");
        _assertPrincipalIntact("route9 moved the principal");
    }

    /*//////////////////////////////////////////////////////////////
                ROUTE 10 - both safeTransferFrom overloads
    //////////////////////////////////////////////////////////////*/

    function test_A_route10_safeTransferFromBothOverloads() public {
        (bool ok1, bytes memory r1) = _tryAsAttacker(
            abi.encodeWithSignature(
                "safeTransferFrom(address,address,uint256)", address(locker), attacker, lockedTokenId
            )
        );
        _report("10a safeTransferFrom", ok1, r1);
        assertFalse(ok1, "ROUTE 10a SUCCEEDED: the NFT was safe-transferred out");

        (bool ok2, bytes memory r2) = _tryAsAttacker(
            abi.encodeWithSignature(
                "safeTransferFrom(address,address,uint256,bytes)",
                address(locker),
                attacker,
                lockedTokenId,
                bytes("")
            )
        );
        _report("10b safeTransferFrom+data", ok2, r2);
        assertFalse(ok2, "ROUTE 10b SUCCEEDED: the NFT was safe-transferred out");
        _assertPrincipalIntact("route10 moved the principal");
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 11 - the subscriber/notifier mechanism. It exists, the
       spike's interface does not mention it, and a subscriber is
       called by POSM on every liquidity change and on burn.
    //////////////////////////////////////////////////////////////*/

    function test_A_route11_subscribeAndUnsubscribe() public {
        assertEq(PF.subscriber(lockedTokenId), address(0), "setup: already subscribed");

        (bool ok1, bytes memory r1) = _tryAsAttacker(
            abi.encodeWithSignature(
                "subscribe(uint256,address,bytes)", lockedTokenId, address(0xBADBEEF), bytes("")
            )
        );
        _report("11a subscribe", ok1, r1);
        assertFalse(ok1, "ROUTE 11a SUCCEEDED: a stranger subscribed to the locked position");
        assertEq(PF.subscriber(lockedTokenId), address(0), "a subscriber was planted anyway");

        (bool ok2, bytes memory r2) =
            _tryAsAttacker(abi.encodeWithSignature("unsubscribe(uint256)", lockedTokenId));
        _report("11b unsubscribe", ok2, r2);
        assertFalse(ok2, "ROUTE 11b SUCCEEDED");
        _assertPrincipalIntact("route11 moved the principal");
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 12 - modifyLiquiditiesWithoutUnlock, the entry point that
       exists precisely so a party ALREADY HOLDING THE UNLOCK can drive
       POSM. Driven both plainly and from inside a stranger's unlock.
    //////////////////////////////////////////////////////////////*/

    function test_A_route12_modifyLiquiditiesWithoutUnlock() public {
        bytes memory actions = abi.encodePacked(FullActions.DECREASE_LIQUIDITY, FullActions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(lockedTokenId, uint256(uint256(LIQUIDITY)), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(keyA.currency0, keyA.currency1, attacker);

        // (a) plain, PoolManager locked.
        (bool okA, bytes memory rA) = _tryAsAttacker(
            abi.encodeWithSelector(IPosmFull.modifyLiquiditiesWithoutUnlock.selector, actions, params)
        );
        _report("12a withoutUnlock (PM locked)", okA, rA);
        assertFalse(okA, "ROUTE 12a SUCCEEDED");

        // (b) from INSIDE a stranger's own PoolManager unlock.
        //
        // NOT under callAndRollBack. THIS AUDIT'S OWN FIRST INSTRUMENT DEFECT,
        // caught in a trace: the first revision wrapped this in the fixture's
        // snapshot helper, which rolls the attacker's storage back before the
        // assertions read it - so `innerOk()` returned its ZERO DEFAULT and
        // `assertFalse(innerOk)` would have passed with the attack succeeding.
        // The outer unlock settles no deltas, so there is nothing to roll back.
        UnlockHolderAttacker u = new UnlockHolderAttacker();
        u.attack(actions, params);
        emit log_named_string("R 12b inner posm call succeeded", u.innerOk() ? "YES" : "NO");
        emit log_named_bytes32("R 12b inner selector", bytes32(_sel(u.lastReturn())));
        emit log_named_uint("R 12b inner revert len", u.lastReturn().length);
        assertFalse(u.innerOk(), "ROUTE 12b SUCCEEDED: POSM acted for an unlock holder");
        assertEq(bytes32(_sel(u.lastReturn())), bytes32(bytes4(0x0ca968d8)), "12b: not an authorisation refusal");
        _assertPrincipalIntact("route12 moved the principal");
    }

    /// @notice CONTROL FOR 12b. The SAME attacker, the SAME
    ///         `modifyLiquiditiesWithoutUnlock` from inside its OWN unlock,
    ///         against a position whose owner HAS approved it - and it empties
    ///         the position. So 12b's refusal is the approval, not the entry
    ///         point, not the unlock, and not this audit's encoding.
    function test_A_route12_control_withoutUnlockWorksWhenApproved() public {
        MovableHolder h = new MovableHolder();
        uint256 id = POSM.nextTokenId();
        _mintTo(keyA, address(h), uint256(LIQUIDITY));
        assertEq(_slot(id), uint128(uint256(LIQUIDITY)), "control setup: mint did not land");

        UnlockHolderAttacker u = new UnlockHolderAttacker();
        h.approveOperator(address(u));

        bytes memory actions = abi.encodePacked(FullActions.DECREASE_LIQUIDITY, FullActions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(id, uint256(uint256(LIQUIDITY)), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(keyA.currency0, keyA.currency1, address(u));

        u.attack(actions, params);
        emit log_named_string("A12 control inner ok", u.innerOk() ? "YES" : "NO");
        assertTrue(u.innerOk(), "CONTROL DEAD: withoutUnlock failed even with an approval");
        assertEq(_slot(id), 0, "CONTROL DEAD: the approved unlock-holder moved nothing");
        assertGt(token.balanceOf(address(u)), 0, "CONTROL DEAD: nothing was extracted");
        emit log_named_uint("A12 control: token extracted via modifyLiquiditiesWithoutUnlock", token.balanceOf(address(u)));
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 13 - multicall. It delegatecalls, so it is the one place
       msg.sender could plausibly be laundered.
    //////////////////////////////////////////////////////////////*/

    function test_A_route13_multicallPermitThenDecrease() public {
        bytes memory actions = abi.encodePacked(FullActions.DECREASE_LIQUIDITY, FullActions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(lockedTokenId, uint256(uint256(LIQUIDITY)), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(keyA.currency0, keyA.currency1, attacker);

        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeWithSignature(
            "permit(address,uint256,uint256,uint256,bytes)",
            attacker,
            lockedTokenId,
            block.timestamp + 1 days,
            uint256(0),
            new bytes(65)
        );
        calls[1] = abi.encodeWithSelector(
            IPositionManagerMin.modifyLiquidities.selector, abi.encode(actions, params), block.timestamp
        );

        (bool ok, bytes memory ret) =
            _tryAsAttacker(abi.encodeWithSelector(IPosmFull.multicall.selector, calls));
        _report("13 multicall(permit,decrease)", ok, ret);
        assertFalse(ok, "ROUTE 13 SUCCEEDED: multicall laundered the caller");

        // And the same multicall WITHOUT the permit leg, in case the permit
        // revert was the only thing stopping it.
        bytes[] memory calls2 = new bytes[](1);
        calls2[0] = calls[1];
        (bool ok2, bytes memory ret2) =
            _tryAsAttacker(abi.encodeWithSelector(IPosmFull.multicall.selector, calls2));
        _report("13b multicall(decrease)", ok2, ret2);
        assertFalse(ok2, "ROUTE 13b SUCCEEDED");
        _assertPrincipalIntact("route13 moved the principal");
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 14 - BURN_POSITION. The mandate's "burned or zeroed
       rather than moved". The spike's action table does not contain
       this byte.
    //////////////////////////////////////////////////////////////*/

    function test_A_route14_burnPositionByStranger() public {
        bytes memory actions = abi.encodePacked(FullActions.BURN_POSITION, FullActions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(lockedTokenId, uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(keyA.currency0, keyA.currency1, attacker);

        (bool ok, bytes memory ret) = _tryAsAttacker(
            abi.encodeWithSelector(
                IPositionManagerMin.modifyLiquidities.selector, abi.encode(actions, params), block.timestamp
            )
        );
        _report("14 BURN_POSITION", ok, ret);
        assertFalse(ok, "ROUTE 14 SUCCEEDED: a stranger burned the locked position");
        assertEq(POSM.ownerOf(lockedTokenId), address(locker), "the NFT was burned");
        _assertPrincipalIntact("route14 moved the principal");
    }

    /// @notice CONTROL FOR 14: BURN_POSITION is a REAL relocation primitive -
    ///         it removes 100% of the liquidity and pays it out - so route 14's
    ///         refusal is the authorisation, not an unsupported action byte.
    function test_A_route14_control_burnPositionEmptiesAPositionItMayTouch() public {
        MovableHolder h = new MovableHolder();
        uint256 id = POSM.nextTokenId();
        _mintTo(keyA, address(h), uint256(LIQUIDITY));
        assertEq(_slot(id), uint128(uint256(LIQUIDITY)), "control setup: mint did not land");

        uint256 before = token.balanceOf(address(h));
        h.burnAndTake(id, keyA.currency0, keyA.currency1);
        assertEq(_slot(id), 0, "CONTROL DEAD: burn left liquidity in the slot");
        assertGt(token.balanceOf(address(h)) - before, 0, "CONTROL DEAD: burn paid nothing out");
        emit log_named_uint("A14 control: token paid out by BURN_POSITION", token.balanceOf(address(h)) - before);
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 15 - INCREASE_LIQUIDITY by a stranger. Not extraction:
       the "can it be diluted" half of the mandate.
    //////////////////////////////////////////////////////////////*/

    function test_A_route15_strangerCannotIncreaseTheLockedPosition() public {
        bytes memory actions = abi.encodePacked(FullActions.INCREASE_LIQUIDITY, FullActions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(lockedTokenId, uint256(1e12), type(uint128).max, type(uint128).max, bytes(""));
        params[1] = abi.encode(keyA.currency0, keyA.currency1);

        (bool ok, bytes memory ret) = _tryAsAttacker(
            abi.encodeWithSelector(
                IPositionManagerMin.modifyLiquidities.selector, abi.encode(actions, params), block.timestamp
            )
        );
        _report("15 INCREASE by stranger", ok, ret);
        assertFalse(ok, "ROUTE 15 SUCCEEDED: a stranger increased the locked position");
        _assertPrincipalIntact("route15 changed the principal");
        emit log_string("A15: v4-periphery gates INCREASE too - the position cannot be diluted from outside");
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 16 - call POSM's unlockCallback directly.
    //////////////////////////////////////////////////////////////*/

    function test_A_route16_unlockCallbackDirect() public {
        bytes memory actions = abi.encodePacked(FullActions.DECREASE_LIQUIDITY, FullActions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(lockedTokenId, uint256(uint256(LIQUIDITY)), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(keyA.currency0, keyA.currency1, attacker);

        (bool ok, bytes memory ret) = _tryAsAttacker(
            abi.encodeWithSelector(IPosmFull.unlockCallback.selector, abi.encode(actions, params))
        );
        _report("16 unlockCallback direct", ok, ret);
        assertFalse(ok, "ROUTE 16 SUCCEEDED: POSM executed a stranger's action list");
        _assertPrincipalIntact("route16 moved the principal");
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 17 - the PoolManager's ERC-6909 half and its OWNER.
       Both are absent from the spike's interface entirely.
    //////////////////////////////////////////////////////////////*/

    function test_A_route17_erc6909AndPoolManagerOwnership() public {
        address pmOwner = PMF.owner();
        address feeCtl = PMF.protocolFeeController();
        emit log_named_address("A17 PoolManager.owner()", pmOwner);
        emit log_named_address("A17 PoolManager.protocolFeeController()", feeCtl);

        // The locker holds no claim tokens, so the 6909 surface has nothing of
        // its to move. Both currencies checked.
        assertEq(
            PMF.balanceOf(address(locker), uint256(uint160(keyA.currency0))), 0, "locker holds 6909 currency0"
        );
        assertEq(
            PMF.balanceOf(address(locker), uint256(uint160(keyA.currency1))), 0, "locker holds 6909 currency1"
        );
        assertFalse(PMF.isOperator(address(locker), attacker), "an operator already exists on the locker");

        // setOperator is caller-scoped, exactly like setApprovalForAll.
        vm.prank(attacker);
        PMF.setOperator(attacker, true);
        assertFalse(PMF.isOperator(address(locker), attacker), "ROUTE 17 SUCCEEDED: 6909 operator on the locker");
        _assertPrincipalIntact("route17 moved the principal");
    }

    /*//////////////////////////////////////////////////////////////
       ROUTE 18 - donate. Moves value IN; recorded so the enumeration
       of PoolManager's 32 entry points is complete rather than
       selectively driven.
    //////////////////////////////////////////////////////////////*/

    function test_A_route18_donateCannotRemoveAnything() public {
        DonateAttacker d = new DonateAttacker();
        token.transfer(address(d), 1e22);
        (bool ok, bytes memory ret) = callAndRollBack(
            address(d), abi.encodeWithSelector(DonateAttacker.donate.selector, keyA, uint256(1e18), uint256(0))
        );
        _report("18 donate", ok, ret);
        _assertPrincipalIntact("route18 moved the principal");
        emit log_string("A18: donate is an INFLOW; there is no negative form of it");
    }
}

/// @notice A holder with the escape hatches, written for this audit rather than
///         reused, so the control is not the spike's control.
contract MovableHolder {
    IPositionManagerMin private constant POSM = IPositionManagerMin(ArcV4.POSITION_MANAGER);

    function armApprovals(address t, uint256 amount) external {
        IERC20(t).approve(ArcV4.PERMIT2, amount);
        IPermit2Min(ArcV4.PERMIT2).approve(t, ArcV4.POSITION_MANAGER, uint160(amount), type(uint48).max);
    }

    function decreaseAndTake(uint256 tokenId, uint128 liquidity, address c0, address c1) external {
        bytes memory actions = abi.encodePacked(FullActions.DECREASE_LIQUIDITY, FullActions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, uint256(liquidity), uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(c0, c1, address(this));
        POSM.modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    function burnAndTake(uint256 tokenId, address c0, address c1) external {
        bytes memory actions = abi.encodePacked(FullActions.BURN_POSITION, FullActions.TAKE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(c0, c1, address(this));
        POSM.modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    function mintInto(PoolKey calldata key, int24 lo, int24 hi, uint256 liquidity) external {
        bytes memory actions = abi.encodePacked(FullActions.MINT_POSITION, FullActions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key, lo, hi, liquidity, type(uint128).max, type(uint128).max, address(this), bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);
        POSM.modifyLiquidities(abi.encode(actions, params), block.timestamp);
    }

    function approveOperator(address op) external {
        IPosmFull(ArcV4.POSITION_MANAGER).setApprovalForAll(op, true);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    receive() external payable {}
}

contract DonateAttacker {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    function donate(PoolKey calldata key, uint256 a0, uint256 a1) external {
        PM.unlock(abi.encode(key, a0, a1));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(PM), "not pm");
        (PoolKey memory key, uint256 a0, uint256 a1) = abi.decode(data, (PoolKey, uint256, uint256));
        (bool ok, bytes memory ret) = ArcV4.POOL_MANAGER.call(
            abi.encodeWithSignature(
                "donate((address,address,uint24,int24,address),uint256,uint256,bytes)", key, a0, a1, bytes("")
            )
        );
        require(ok, string(ret));
        PM.sync(key.currency0);
        IERC20(key.currency0).transfer(ArcV4.POOL_MANAGER, a0);
        PM.settle();
        return "";
    }

    receive() external payable {}
}

/*//////////////////////////////////////////////////////////////////////////
   LINE A, CONTINUED - THE HOOK ITSELF AS THE ATTACKER

   The spike's five routes all act from OUTSIDE the pool. The hook is the
   most privileged non-owner party v4 has: the PoolManager calls it, with
   the unlock already held, inside the very transaction that touches the
   position. Q1.5 explicitly says "a hook with a liquidity permission would
   take that last survival away, and nothing measured here bounds that
   case." This bounds it.
//////////////////////////////////////////////////////////////////////////*/

contract AuditLineAHookTest is CardinalityBase {
    PoolKey internal keyC;
    bytes32 internal idC;
    PredatoryLiquidityHook internal hookC;
    int24 internal tickLower;
    int24 internal tickUpper;
    int24 internal startTick;

    LockerShapedV4 internal locker;
    PosmCustody internal minter;
    uint256 internal lockedTokenId;

    function setUp() public {
        _setUpBase();

        uint160 want = HookFlagsFull.BEFORE_REMOVE_LIQUIDITY | HookFlagsFull.AFTER_REMOVE_LIQUIDITY
            | HookFlagsFull.AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA;
        (address c,) =
            _mineAndDeploy(abi.encodePacked(type(PredatoryLiquidityHook).creationCode, abi.encode(uint16(10_000))), want);
        hookC = PredatoryLiquidityHook(payable(c));
        keyC = _key(c);
        idC = _id(keyC);

        startTick = PM.initialize(keyC, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        tickLower = ((startTick / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;

        locker = new LockerShapedV4();
        locker.initialize(address(0x7EA5));
        minter = new PosmCustody();
        token.transfer(address(minter), 1e26);
        minter.armApprovals(address(token), type(uint128).max);

        lockedTokenId = POSM.nextTokenId();
        _mintTo(keyC, address(locker), uint256(LIQUIDITY));
        locker.bindPosition(lockedTokenId, keyC);
    }

    function _mintTo(PoolKey memory k, address owner, uint256 liq) internal {
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] =
            abi.encode(k, tickLower, tickUpper, liq, type(uint128).max, type(uint128).max, owner, bytes(""));
        params[1] = abi.encode(k.currency0, k.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
    }

    function _slot(uint256 tokenId) internal view returns (uint128 l) {
        (l,,) = SV.getPositionInfo(idC, ArcV4.POSITION_MANAGER, tickLower, tickUpper, bytes32(tokenId));
    }

    /// @notice ROUTE 19. The hook is armed to reach for the LOCKER'S position
    ///         slot from inside `beforeRemoveLiquidity` on its own pool, while
    ///         the PoolManager is unlocked and mid-modify. If any party can
    ///         touch a slot it does not own, this one can.
    function test_A_route19_theHookCannotReachTheLockersSlotFromInsideItsOwnPool() public {
        MovableHolder h = new MovableHolder();
        uint256 id = POSM.nextTokenId();
        _mintTo(keyC, address(h), uint256(LIQUIDITY));

        hookC.arm(ArcV4.POSITION_MANAGER, tickLower, tickUpper, bytes32(lockedTokenId), true);

        uint128 lockedBefore = _slot(lockedTokenId);
        assertEq(lockedBefore, uint128(uint256(LIQUIDITY)), "setup: nothing to protect");

        (bool ok,) = address(h).call(
            abi.encodeWithSelector(
                MovableHolder.decreaseAndTake.selector,
                id,
                uint128(uint256(LIQUIDITY)),
                keyC.currency0,
                keyC.currency1
            )
        );

        emit log_named_string("R19 outer removal succeeded", ok ? "YES" : "NO");
        emit log_named_string("R19 hook slot attempt ran", hookC.slotAttemptRan() ? "YES" : "NO");
        emit log_named_string("R19 hook slot attempt ok", hookC.slotAttemptOk() ? "YES" : "NO");
        emit log_named_bytes32("R19 hook slot attempt revert", bytes32(_sel(hookC.slotAttemptRet())));

        assertTrue(hookC.slotAttemptRan(), "CONTROL DEAD: the hook was never called, so nothing was tested");
        assertFalse(hookC.slotAttemptOk(), "ROUTE 19 SUCCEEDED: the hook reached another party's slot");
        assertEq(_slot(lockedTokenId), lockedBefore, "ROUTE 19 SUCCEEDED: the locker's slot moved");
        assertEq(POSM.getPositionLiquidity(lockedTokenId), uint128(uint256(LIQUIDITY)), "the position moved");
    }

    /// @notice ROUTE 20 - THE BOUND Q1.5 SAYS DOES NOT EXIST.
    ///
    ///         A hook with `AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA` set to 100%
    ///         takes the ENTIRE proceeds of any removal in its pool - both the
    ///         fee harvest and the principal - and the remover gets nothing.
    ///         It still cannot INITIATE the removal, so on the locker (which
    ///         never removes principal) it costs exactly the fee stream.
    function test_A_route20_aLiquidityHookTakesTheWholeHarvestAndTheWholePrincipal() public {
        hookC.arm(address(0), 0, 0, bytes32(0), false);

        MovableHolder h = new MovableHolder();
        uint256 id = POSM.nextTokenId();
        _mintTo(keyC, address(h), uint256(LIQUIDITY));

        uint256 holderBefore = token.balanceOf(address(h));
        uint256 hookBefore = token.balanceOf(address(hookC));

        h.decreaseAndTake(id, uint128(uint256(LIQUIDITY)), keyC.currency0, keyC.currency1);

        uint256 holderGot = token.balanceOf(address(h)) - holderBefore;
        uint256 hookGot = token.balanceOf(address(hookC)) - hookBefore;

        emit log_named_uint("R20 principal the remover received", holderGot);
        emit log_named_uint("R20 principal the HOOK took       ", hookGot);
        assertEq(_slot(id), 0, "CONTROL DEAD: the removal did not happen");
        assertGt(hookGot, 0, "CONTROL DEAD: the predatory hook took nothing, so nothing was bounded");
        assertEq(holderGot, 0, "the hook did not take all of it");
        emit log_string("R20: a liquidity-permissioned hook takes 100% of any removal. It cannot CAUSE one.");
    }

    /// @notice And the harvest half: the locker's own `collect()` - a
    ///         DECREASE of zero - goes through the same hook, so a broken or
    ///         predatory liquidity hook DOES reach the fee stream. This is the
    ///         exact case Q1.5 leaves open, closed.
    function test_A_route20b_theHarvestPathAlsoGoesThroughALiquidityHook() public {
        hookC.arm(address(0), 0, 0, bytes32(0), false);

        // Trade the price up into the range so real fees accrue first. Without
        // this the harvest is zero and the test proves nothing - ground rule 5.
        V4Swapper sw = new V4Swapper();
        fundUsdc6(address(sw), SWAP_USDC6 * 4);
        sw.swap(keyC, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);
        require(_tickOf(idC) >= tickLower, "the buy never entered the range");

        // BASELINE FIRST: with the hook taking nothing, what does the harvest
        // yield? Without this number, "the hook took it" and "there was never
        // a fee" are the same observation.
        uint256 snap = vm.snapshotState();
        hookC.setStealBps(0);
        (uint256 base0, uint256 base1) = locker.collect();
        emit log_named_uint("R20b BASELINE harvest currency0 (hook takes 0%)", base0);
        emit log_named_uint("R20b BASELINE harvest currency1 (hook takes 0%)", base1);
        require(base0 + base1 > 0, "CONTROL DEAD: no fee accrued, the harvest path is untested");
        vm.revertToState(snap);

        // A hook that takes ANY nonzero share of a ZERO-LIQUIDITY decrease
        // does not skim the harvest - it BRICKS it. POSM's `_decrease`
        // computes `callerDelta - feesAccrued` as "principal returned" and
        // hands it to `SlippageCheck.validateMinOut`, which calls
        // `SafeCast.toUint128(int128)`. The hook's take makes that quantity
        // NEGATIVE, and `toUint128` of a negative reverts `SafeCastOverflow()`
        // = 0x93dafdf1 - the SAME selector the spike's route 4 records, from a
        // completely different place in the stack.
        uint16[3] memory rates = [uint16(1), uint16(5000), uint16(10_000)];
        for (uint256 i; i < rates.length; ++i) {
            uint256 s2 = vm.snapshotState();
            hookC.setStealBps(rates[i]);
            (bool ok, bytes memory ret) = address(locker).call(abi.encodeWithSignature("collect()"));
            emit log_named_uint("R20b steal bps", rates[i]);
            emit log_named_string("R20b   collect() succeeded", ok ? "YES" : "NO");
            emit log_named_bytes32("R20b   revert selector", bytes32(_sel(ret)));
            assertFalse(ok, "a nonzero liquidity-hook take did NOT brick the harvest");
            assertEq(bytes32(_sel(ret)), bytes32(bytes4(0x93dafdf1)), "unexpected failure mode");
            vm.revertToState(s2);
        }

        // And the control that keeps that from being "collect() is just
        // broken": with the same hook set to take zero, the same call works.
        hookC.setStealBps(0);
        (uint256 c0, uint256 c1) = locker.collect();
        assertEq(c0 + c1, base0 + base1, "CONTROL DEAD: the harvest does not work even at 0%");

        emit log_string("R20b: a LIQUIDITY hook does not skim the harvest - ANY take makes collect() REVERT");
    }
}

/*//////////////////////////////////////////////////////////////////////////
   LINE B - THE LOCKER'S SURFACE, NOT THE POSITION'S

   The spike concludes the obstacle is the locker's absent functions rather
   than v4. This tests the REAL contract - `src/ArgusFeeLocker.sol` and its
   EIP-1167 clone - rather than the stand-in the spike measured.
//////////////////////////////////////////////////////////////////////////*/

contract AuditLineBLockerSurfaceTest is CardinalityBase {
    FeeTakingHook internal hookA;
    PoolKey internal keyA;
    bytes32 internal idA;
    int24 internal tickLower;
    int24 internal tickUpper;
    PosmCustody internal minter;

    /// @dev v3 selectors the REAL locker's only two outward calls use.
    bytes4 internal constant V3_POSITIONS = bytes4(keccak256("positions(uint256)"));
    bytes4 internal constant V3_COLLECT = bytes4(keccak256("collect((uint256,address,uint128,uint128))"));

    function setUp() public {
        _setUpBase();
        (address a,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(uint16(500), address(0xFEE5A), uint8(0))),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        hookA = FeeTakingHook(payable(a));
        keyA = _key(a);
        idA = _id(keyA);
        int24 st = PM.initialize(keyA, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        tickLower = ((st / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;
        minter = new PosmCustody();
        token.transfer(address(minter), 1e26);
        minter.armApprovals(address(token), type(uint128).max);
    }

    function _mintTo(address owner) internal returns (uint256 id) {
        id = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            keyA,
            tickLower,
            tickUpper,
            uint256(LIQUIDITY),
            type(uint128).max,
            type(uint128).max,
            owner,
            bytes("")
        );
        params[1] = abi.encode(keyA.currency0, keyA.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
    }

    /*//////////////////////////////////////////////////////////////
       B1 - THE REAL LOCKER'S WHOLE EXTERNAL SURFACE, ENUMERATED
    //////////////////////////////////////////////////////////////*/

    function test_B1_theRealLockersEntireExternalSurface() public {
        string[] memory sigs = _abiOf("out/ArgusFeeLocker.sol/ArgusFeeLocker.json");
        emit log_named_uint("B1 real ArgusFeeLocker external fns", sigs.length);
        for (uint256 i; i < sigs.length; ++i) {
            emit log_named_string("B1   ", sigs[i]);
        }
        // Positive control for the matcher: it can FIND something.
        string[] memory ctrl = _abiOf("out/AuditHookPermanence.t.sol/MovableHolder.json");
        assertTrue(_anySigContains(ctrl, "decreaseAndTake"), "MATCHER DEAD: it cannot find a decrease path");
        assertTrue(_anySigContains(ctrl, "burnAndTake"), "MATCHER DEAD");
        assertFalse(_anySigContains(sigs, "decrease"), "the real locker HAS a decrease path");
        assertFalse(_anySigContains(sigs, "withdraw"), "the real locker HAS a withdraw");
        assertFalse(_anySigContains(sigs, "isValidSignature"), "the real locker answers ERC-1271");
    }

    /*//////////////////////////////////////////////////////////////
       B2 - THE HEADLINE QUALIFICATION.

       `src/ArgusFeeLocker.sol` is a UNISWAP V3 locker. Its two outward
       calls are v3's `positions(uint256)` and
       `collect((uint256,address,uint128,uint128))`. NEITHER SELECTOR IS
       ON THE DEPLOYED v4 PositionManager. So the contract whose absence
       set Q1's answer is stated about cannot hold the v4 position the
       answer is about.
    //////////////////////////////////////////////////////////////*/

    function test_B2_theRealLockerCannotBindAV4Position() public {
        // A CLONE, not the implementation: the implementation's constructor
        // permanently locks itself (see B3), and a clone is what the Portal
        // actually deploys per launch.
        ArgusFeeLocker real = ArgusFeeLocker(payable(Clones.clone(address(new ArgusFeeLocker()))));
        real.initialize(INonfungiblePositionManager(ArcV4.POSITION_MANAGER), address(0x7EA5), address(0xC0DE), 5000);

        uint256 id = _mintTo(address(real));
        assertEq(POSM.ownerOf(id), address(real), "setup: the v4 NFT did not land in the real locker");

        // `bindPosition` gets past ownerOf - v4 HAS that - and dies on
        // `positions(uint256)`, which it does not.
        (bool ok, bytes memory ret) = address(real).call(
            abi.encodeWithSelector(ArgusFeeLocker.bindPosition.selector, id, address(token), address(0xBEEF))
        );
        emit log_named_string("B2 real locker bindPosition on v4 succeeded", ok ? "YES" : "NO");
        emit log_named_uint("B2 revert length", ret.length);
        assertFalse(ok, "the REAL locker bound a v4 position");
        assertEq(real.positionId(), 0, "a position was bound anyway");

        // And collect() is unreachable because nothing is bound.
        (bool ok2, bytes memory ret2) = address(real).call(abi.encodeWithSignature("collect()"));
        assertFalse(ok2, "collect() worked on an unbound locker");
        assertEq(bytes32(_sel(ret2)), bytes32(ArgusFeeLocker.PositionNotBound.selector), "unexpected revert");

        // The two v3 selectors it needs, probed directly against the live v4
        // PositionManager. POSITIVE CONTROL in the same lines: `ownerOf`, a
        // selector v4 DOES have, answers.
        (bool okOwner, bytes memory rOwner) =
            ArcV4.POSITION_MANAGER.staticcall(abi.encodeWithSignature("ownerOf(uint256)", id));
        assertTrue(okOwner, "CONTROL DEAD: even ownerOf does not answer");
        assertEq(abi.decode(rOwner, (address)), address(real), "CONTROL DEAD");

        (bool okPos,) = ArcV4.POSITION_MANAGER.staticcall(abi.encodeWithSelector(V3_POSITIONS, id));
        (bool okCol,) = ArcV4.POSITION_MANAGER.staticcall(
            abi.encodeWithSelector(V3_COLLECT, id, address(real), type(uint128).max, type(uint128).max)
        );
        emit log_named_bytes32("B2 v3 positions(uint256) selector", bytes32(V3_POSITIONS));
        emit log_named_string("B2 v3 positions() answers on v4 POSM", okPos ? "YES" : "NO");
        emit log_named_bytes32("B2 v3 collect(...) selector", bytes32(V3_COLLECT));
        emit log_named_string("B2 v3 collect() answers on v4 POSM", okCol ? "YES" : "NO");
        assertFalse(okPos, "v4 POSM answers v3's positions()");
        assertFalse(okCol, "v4 POSM answers v3's collect()");

        emit log_string("B2: the REAL ArgusFeeLocker is a v3 locker and cannot hold the v4 position Q1 is about");
    }

    /*//////////////////////////////////////////////////////////////
       B3 - IMPLEMENTATION vs EIP-1167 CLONE
    //////////////////////////////////////////////////////////////*/

    function test_B3_cloneAndImplementationSurfaces() public {
        ArgusFeeLocker impl = new ArgusFeeLocker();
        address clone = Clones.clone(address(impl));

        emit log_named_uint("B3 implementation runtime bytes", address(impl).code.length);
        emit log_named_uint("B3 clone runtime bytes         ", clone.code.length);
        assertEq(clone.code.length, 45, "the clone is not a 45-byte EIP-1167 proxy");

        // The clone's REACHABLE surface is the implementation's: same
        // dispatcher, different storage. Proven by calling one through it.
        ArgusFeeLocker(payable(clone)).initialize(
            INonfungiblePositionManager(Arc.NPM), address(0x7EA5), address(0xC0DE), 5000
        );
        assertEq(ArgusFeeLocker(payable(clone)).treasury(), address(0x7EA5), "the clone did not initialize");

        // The implementation is permanently locked by its constructor.
        (bool ok,) = address(impl).call(
            abi.encodeWithSelector(
                ArgusFeeLocker.initialize.selector, Arc.NPM, address(0xBAD), address(0xBAD), uint16(0)
            )
        );
        assertFalse(ok, "the IMPLEMENTATION is initializable");

        // A clone is one-shot too.
        (bool ok2,) = clone.call(
            abi.encodeWithSelector(
                ArgusFeeLocker.initialize.selector, Arc.NPM, address(0xBAD), address(0xBAD), uint16(0)
            )
        );
        assertFalse(ok2, "an initialized clone is re-initializable");

        // NEITHER has a fallback: an unknown selector reverts with NO data,
        // which is the same thing ERC-1271 hits. Control on the next line - a
        // selector it DOES have answers.
        (bool okUnknown, bytes memory rU) = clone.call(abi.encodeWithSignature("thisCannotExist(uint256)", 1));
        assertFalse(okUnknown, "the clone has a fallback");
        assertEq(rU.length, 0, "the clone's unknown-selector revert carries data");
        (bool ok1271, bytes memory r1271) =
            clone.call(abi.encodeWithSignature("isValidSignature(bytes32,bytes)", bytes32(0), bytes("")));
        assertFalse(ok1271, "the clone answers ERC-1271");
        assertEq(r1271.length, 0, "ERC-1271 on the clone reverted WITH data");
        (bool okKnown,) = clone.call(abi.encodeWithSignature("treasury()"));
        assertTrue(okKnown, "CONTROL DEAD: a known selector does not answer either");

        emit log_string("B3: clone and implementation expose the same 15 functions and neither has a fallback");
    }

    /*//////////////////////////////////////////////////////////////
       B4 - IS THE LITERAL `0` GENUINELY UNREACHABLE AS A PARAMETER?
    //////////////////////////////////////////////////////////////*/

    function test_B4_theLiteralZeroIsNotAParameter() public {
        LockerShapedV4 l = new LockerShapedV4();
        l.initialize(address(0x7EA5));
        uint256 id = _mintTo(address(l));
        l.bindPosition(id, keyA);

        // (a) The ABI says collect() takes no arguments at all.
        string[] memory sigs = _abiOf("out/SpikeV4HookCardinality.t.sol/LockerShapedV4.json");
        bool found;
        for (uint256 i; i < sigs.length; ++i) {
            if (keccak256(bytes(sigs[i])) == keccak256(bytes("collect()"))) found = true;
        }
        assertTrue(found, "collect() is not the zero-argument signature");
        assertFalse(_anySigContains(sigs, "collect(uint"), "there is a parameterised collect");

        // (b) Solidity ignores trailing calldata on a zero-argument function, so
        //     the obvious smuggle - append a word and hope it lands in the
        //     DECREASE params - is driven rather than argued.
        uint128 before = POSM.getPositionLiquidity(id);
        for (uint256 i; i < 4; ++i) {
            uint256 smuggled = [uint256(1), uint256(uint256(LIQUIDITY)), type(uint256).max, uint256(1e18)][i];
            (bool ok,) = address(l).call(abi.encodePacked(bytes4(keccak256("collect()")), smuggled));
            emit log_named_uint("B4 smuggled word", smuggled);
            emit log_named_string("B4   collect+word succeeded", ok ? "YES" : "NO");
            assertEq(
                POSM.getPositionLiquidity(id), before, "SMUGGLED CALLDATA REACHED THE DECREASE PARAMETER"
            );
        }

        // (c) CONTROL: the same position, same PositionManager, DOES move when
        //     the liquidity argument is a real parameter.
        MovableHolder h = new MovableHolder();
        uint256 id2 = _mintTo(address(h));
        h.decreaseAndTake(id2, uint128(uint256(LIQUIDITY)), keyA.currency0, keyA.currency1);
        assertEq(POSM.getPositionLiquidity(id2), 0, "CONTROL DEAD: a real decrease path did not move it");

        emit log_string("B4: collect()'s zero is a literal in bytecode; no calldata reaches it");
    }
}

/*//////////////////////////////////////////////////////////////////////////
   LINE C - INDEPENDENT REPRODUCTION OF THE POSITIVE CONTROL,
            AND LINE E's 1-WEI SHORTFALL RE-DERIVED

   The spike's control relocates A -> B with a 1e18 buffer and reports that
   1 wei of it was consumed. If the buffer is hiding something the control
   is not comparable. Here the buffer is ONE WEI, and the failure without it
   is measured rather than described.
//////////////////////////////////////////////////////////////////////////*/

contract AuditLineCControlTest is CardinalityBase {
    FeeTakingHook internal hookA;
    FeeTakingHook internal hookB;
    PoolKey internal keyA;
    PoolKey internal keyB;
    bytes32 internal idA;
    bytes32 internal idB;
    int24 internal tickLower;
    int24 internal tickUpper;
    PosmCustody internal minter;

    function setUp() public {
        _setUpBase();
        (address a,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(uint16(500), address(0xFEE5A), uint8(0))),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        (address b,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(uint16(500), address(0xFEE5B), uint8(0))),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        hookA = FeeTakingHook(payable(a));
        hookB = FeeTakingHook(payable(b));
        keyA = _key(a);
        keyB = _key(b);
        idA = _id(keyA);
        idB = _id(keyB);
        uint160 sqrtP = sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6);
        int24 st = PM.initialize(keyA, sqrtP);
        PM.initialize(keyB, sqrtP);
        tickLower = ((st / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;
        minter = new PosmCustody();
        token.transfer(address(minter), 1e26);
        minter.armApprovals(address(token), type(uint128).max);
    }

    function _mintTo(PoolKey memory k, address owner) internal returns (uint256 id) {
        id = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            k, tickLower, tickUpper, uint256(LIQUIDITY), type(uint128).max, type(uint128).max, owner, bytes("")
        );
        params[1] = abi.encode(k.currency0, k.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
    }

    function _slot(bytes32 pid, uint256 tokenId) internal view returns (uint128 l) {
        (l,,) = SV.getPositionInfo(pid, ArcV4.POSITION_MANAGER, tickLower, tickUpper, bytes32(tokenId));
    }

    /// @notice THE CONTROL, REPRODUCED, WITH THE BUFFER CUT TO ONE WEI.
    function test_C_relocationAcrossHooksWithAOneWeiBuffer() public {
        // COMPARABILITY, asserted rather than assumed: the two pools differ in
        // `hooks` and in nothing else, and both are at the SAME price with the
        // SAME (empty) state when the relocation runs.
        assertEq(keyA.currency0, keyB.currency0);
        assertEq(keyA.currency1, keyB.currency1);
        assertEq(keyA.fee, keyB.fee);
        assertEq(keyA.tickSpacing, keyB.tickSpacing);
        assertTrue(keyA.hooks != keyB.hooks, "the keys do not differ in hooks");
        (uint160 pA,,,) = SV.getSlot0(idA);
        (uint160 pB,,,) = SV.getSlot0(idB);
        assertEq(pA, pB, "the two pools are not at the same price - the control is not comparable");

        MovableHolder h = new MovableHolder();
        uint256 id = _mintTo(keyA, address(h));
        assertEq(_slot(idA, id), uint128(uint256(LIQUIDITY)), "setup: pool A mint did not land");

        uint256 t0 = token.balanceOf(address(h));
        h.decreaseAndTake(id, uint128(uint256(LIQUIDITY)), keyA.currency0, keyA.currency1);
        uint256 recovered = token.balanceOf(address(h)) - t0;
        assertGt(recovered, 0, "NO-OP: the decrease returned nothing");
        assertEq(_slot(idA, id), 0, "pool A slot did not empty");

        h.armApprovals(address(token), type(uint128).max);
        assertEq(token.balanceOf(address(h)), recovered, "the holder is not funded to EXACTLY the recovery");

        // (1) WITH NO BUFFER AT ALL. Measured, so "1 wei short" is a fact and
        //     not the spike's account of it.
        (bool okNoBuf, bytes memory ret) = callAndRollBack(
            address(h),
            abi.encodeWithSelector(
                MovableHolder.mintInto.selector, keyB, tickLower, tickUpper, uint256(LIQUIDITY)
            )
        );
        emit log_named_string("C mint into pool B with ZERO buffer", okNoBuf ? "SUCCEEDED" : "FAILED");
        emit log_named_bytes32("C   revert selector", bytes32(_sel(ret)));
        emit log_named_bytes("C   revert data", ret);
        assertFalse(okNoBuf, "the re-mint needed no buffer, so the 1-wei claim is wrong");

        // (2) WITH EXACTLY ONE WEI.
        token.transfer(address(h), 1);
        uint256 held = token.balanceOf(address(h));
        uint256 id2 = POSM.nextTokenId();
        h.mintInto(keyB, tickLower, tickUpper, uint256(LIQUIDITY));
        uint256 spent = held - token.balanceOf(address(h));

        assertEq(POSM.ownerOf(id2), address(h), "the pool B mint did not land");
        assertEq(_slot(idB, id2), uint128(uint256(LIQUIDITY)), "RELOCATION FAILED: pool B slot is empty");
        assertEq(spent - recovered, 1, "the shortfall is not exactly 1 wei");
        assertEq(token.balanceOf(address(h)), 0, "the buffer was not fully consumed");

        emit log_named_uint("C recovered from pool A", recovered);
        emit log_named_uint("C spent minting pool B  ", spent);
        emit log_named_uint("C shortfall (wei)       ", spent - recovered);
        emit log_string("C: RELOCATION IS POSSIBLE, and the whole buffer it needs is ONE WEI");
    }

    /// @notice LINE E, DEFECT 2 RE-DERIVED FROM THE POOL RATHER THAN FROM THE
    ///         SPIKE'S ACCOUNT. Round-tripping the SAME liquidity over the SAME
    ///         range in the SAME pool is 1 wei lossy, in the direction v4 says:
    ///         deposits round UP, withdrawals round DOWN.
    function test_E2_theOneWeiShortfallIsRoundingAndItIsDirectional() public {
        MovableHolder h = new MovableHolder();
        token.transfer(address(h), 1e24);
        h.armApprovals(address(token), type(uint128).max);

        uint256 held = token.balanceOf(address(h));
        uint256 id = POSM.nextTokenId();
        h.mintInto(keyA, tickLower, tickUpper, uint256(LIQUIDITY));
        uint256 costOfMint = held - token.balanceOf(address(h));

        uint256 held2 = token.balanceOf(address(h));
        h.decreaseAndTake(id, uint128(uint256(LIQUIDITY)), keyA.currency0, keyA.currency1);
        uint256 proceedsOfBurn = token.balanceOf(address(h)) - held2;

        emit log_named_uint("E2 cost to MINT   L over [lo,hi]", costOfMint);
        emit log_named_uint("E2 proceeds to BURN the same L  ", proceedsOfBurn);
        emit log_named_uint("E2 round-trip loss (wei)        ", costOfMint - proceedsOfBurn);
        assertEq(costOfMint - proceedsOfBurn, 1, "the round trip is not 1 wei lossy");
        assertGt(costOfMint, proceedsOfBurn, "the rounding is not in the direction v4 documents");
        emit log_string("E2: same pool, no hooks involved - the 1 wei is v4's rounding, not a hook effect");
    }
}

/*//////////////////////////////////////////////////////////////////////////
   LINE D - THE BROKEN-HOOK FALLBACK, TESTED IN THIRDS

   Q1.5 states three things: the pool is untradeable in both directions, the
   principal is stuck, and accrued fees are harvestable EXACTLY ONCE. Each
   third is tested separately, and "exactly once" is attacked rather than
   restated. A hook that fails PARTIALLY is also built, because a pool that
   half-works is a different and worse outcome than a dead one.
//////////////////////////////////////////////////////////////////////////*/

/// @notice A hook with modes, so "broken" can mean more than one thing.
contract ModalFeeHook {
    IPoolManagerMin private constant PM = IPoolManagerMin(ArcV4.POOL_MANAGER);

    error NotPoolManager();
    error HookAddressNotValid(address self);
    error HookIsBroken();

    uint16 public immutable feeBps;
    address public immutable feeRecipient;

    /// 0 healthy | 1 broken both ways | 2 broken on zeroForOne only (sells)
    /// 3 broken above a size threshold | 4 returns the WRONG selector
    uint8 public mode;
    uint256 public threshold;
    uint256 public calls;
    uint256 public taken0;
    uint256 public taken1;

    constructor(uint16 feeBps_, address feeRecipient_) {
        if (
            (uint160(address(this)) & HookFlags.ALL)
                != (HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA)
        ) revert HookAddressNotValid(address(this));
        feeBps = feeBps_;
        feeRecipient = feeRecipient_;
    }

    function setMode(uint8 m, uint256 t) external {
        mode = m;
        threshold = t;
    }

    function afterSwap(address, PoolKey calldata key, SwapParams calldata params, int256 delta, bytes calldata)
        external
        returns (bytes4, int128)
    {
        if (msg.sender != ArcV4.POOL_MANAGER) revert NotPoolManager();
        uint8 m = mode;
        if (m == 1) revert HookIsBroken();
        if (m == 2 && params.zeroForOne) revert HookIsBroken();
        if (m == 3) {
            uint256 mag = params.amountSpecified < 0
                ? uint256(-params.amountSpecified)
                : uint256(params.amountSpecified);
            if (mag > threshold) revert HookIsBroken();
        }
        calls++;

        bool specifiedIsCurrency0 = (params.amountSpecified < 0) == params.zeroForOne;
        address unspec = specifiedIsCurrency0 ? key.currency1 : key.currency0;
        int128 unspecAmount = specifiedIsCurrency0 ? DeltaLib.amount1(delta) : DeltaLib.amount0(delta);
        uint256 mag2 = unspecAmount >= 0 ? uint256(uint128(unspecAmount)) : uint256(uint128(-unspecAmount));
        uint256 fee = (mag2 * feeBps) / 10_000;

        bytes4 sel = m == 4 ? bytes4(0xdeadbeef) : this.afterSwap.selector;
        if (fee == 0) return (sel, 0);
        PM.take(unspec, feeRecipient, fee);
        if (unspec == key.currency0) taken0 += fee;
        else taken1 += fee;
        return (sel, int128(uint128(fee)));
    }

    receive() external payable {}
}

contract AuditLineDFallbackTest is CardinalityBase {
    ModalFeeHook internal hook;
    PoolKey internal key;
    bytes32 internal id;
    int24 internal tickLower;
    int24 internal tickUpper;

    LockerShapedV4 internal locker;
    PosmCustody internal minter;
    uint256 internal lockedTokenId;
    address internal attacker = address(0xA77ACC);

    function setUp() public {
        _setUpBase();
        (address h,) = _mineAndDeploy(
            abi.encodePacked(type(ModalFeeHook).creationCode, abi.encode(uint16(500), address(0xFEE5A))),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        hook = ModalFeeHook(payable(h));
        key = _key(h);
        id = _id(key);
        int24 st = PM.initialize(key, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        tickLower = ((st / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;

        locker = new LockerShapedV4();
        locker.initialize(address(0x7EA5));
        minter = new PosmCustody();
        token.transfer(address(minter), 1e26);
        minter.armApprovals(address(token), type(uint128).max);
        lockedTokenId = POSM.nextTokenId();
        _mintTo(address(locker));
        locker.bindPosition(lockedTokenId, key);
    }

    function _mintTo(address owner) internal returns (uint256 tid) {
        tid = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            key, tickLower, tickUpper, uint256(LIQUIDITY), type(uint128).max, type(uint128).max, owner, bytes("")
        );
        params[1] = abi.encode(key.currency0, key.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
    }

    function _slot(uint256 tid) internal view returns (uint128 l) {
        (l,,) = SV.getPositionInfo(id, ArcV4.POSITION_MANAGER, tickLower, tickUpper, bytes32(tid));
    }

    function _buy(V4Swapper s) internal returns (bool ok, bytes memory ret) {
        fundUsdc6(address(s), SWAP_USDC6 * 4);
        return callAndRollBack(
            address(s),
            abi.encodeWithSelector(
                V4Swapper.swap.selector, key, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1
            )
        );
    }

    function _sell(V4Swapper s, uint256 amt) internal returns (bool ok, bytes memory ret) {
        return callAndRollBack(
            address(s),
            abi.encodeWithSelector(
                V4Swapper.swap.selector, key, true, -int256(amt), TickMath.MIN_SQRT_RATIO + 1
            )
        );
    }

    /// @dev Puts the price in range and leaves it there (no rollback), so the
    ///      locker's position is ACTIVE and has earned real fees.
    function _primeWithFees() internal returns (V4Swapper s) {
        s = new V4Swapper();
        fundUsdc6(address(s), SWAP_USDC6 * 8);
        s.swap(key, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);
        require(_tickOf(id) >= tickLower, "the buy never entered the range");
    }

    /*//////////////////////////////////////////////////////////////
                    THIRD 1 - "untradeable, both directions"
    //////////////////////////////////////////////////////////////*/

    function test_D1_untradeableInBothDirections() public {
        V4Swapper s = _primeWithFees();
        uint256 tokenHeld = token.balanceOf(address(s));
        assertGt(tokenHeld, 0, "setup: the swapper bought nothing");

        // CONTROL: both directions work BEFORE the break.
        (bool buyOk,) = _buy(s);
        (bool sellOk,) = _sell(s, tokenHeld / 4);
        assertTrue(buyOk, "CONTROL DEAD: the healthy pool cannot be bought");
        assertTrue(sellOk, "CONTROL DEAD: the healthy pool cannot be sold");

        hook.setMode(1, 0);
        (bool buyOk2, bytes memory rb) = _buy(s);
        (bool sellOk2, bytes memory rs) = _sell(s, tokenHeld / 4);
        emit log_named_bytes32("D1 broken buy revert ", bytes32(_sel(rb)));
        emit log_named_bytes32("D1 broken sell revert", bytes32(_sel(rs)));
        assertFalse(buyOk2, "the broken pool is still buyable");
        assertFalse(sellOk2, "the broken pool is still sellable");
        assertEq(bytes32(_sel(rb)), bytes32(_sel(rs)), "the two directions fail differently");
        emit log_string("D1 CONFIRMED: both directions revert, with the same wrapped hook error");
    }

    /*//////////////////////////////////////////////////////////////
                    THIRD 2 - "the principal is stuck"
    //////////////////////////////////////////////////////////////*/

    function test_D2_principalStaysUnreachableAfterTheBreak() public {
        _primeWithFees();
        hook.setMode(1, 0);
        uint128 before = _slot(lockedTokenId);
        assertEq(before, uint128(uint256(LIQUIDITY)), "setup: nothing to protect");

        // The three POSM shapes that could move it, all after the break.
        bytes memory dec = abi.encodePacked(FullActions.DECREASE_LIQUIDITY, FullActions.TAKE_PAIR);
        bytes[] memory p = new bytes[](2);
        p[0] = abi.encode(lockedTokenId, uint256(uint256(LIQUIDITY)), uint128(0), uint128(0), bytes(""));
        p[1] = abi.encode(key.currency0, key.currency1, attacker);
        vm.prank(attacker);
        (bool ok1,) = callAndRollBack(
            ArcV4.POSITION_MANAGER,
            abi.encodeWithSelector(
                IPositionManagerMin.modifyLiquidities.selector, abi.encode(dec, p), block.timestamp
            )
        );
        vm.prank(attacker);
        (bool ok2,) = callAndRollBack(
            ArcV4.POSITION_MANAGER,
            abi.encodeWithSignature(
                "transferFrom(address,address,uint256)", address(locker), attacker, lockedTokenId
            )
        );
        vm.prank(attacker);
        (bool ok3,) = callAndRollBack(
            ArcV4.POSITION_MANAGER,
            abi.encodeWithSignature(
                "permitForAll(address,address,bool,uint256,uint256,bytes)",
                address(locker),
                attacker,
                true,
                block.timestamp + 1 days,
                uint256(0),
                new bytes(65)
            )
        );
        assertFalse(ok1 || ok2 || ok3, "the break made the principal REACHABLE");
        assertEq(_slot(lockedTokenId), before, "the principal moved");
        emit log_string("D2 CONFIRMED: breaking the hook does not open any route to the principal");
    }

    /*//////////////////////////////////////////////////////////////
       THIRD 3 - "harvestable EXACTLY ONCE". The strong claim.
    //////////////////////////////////////////////////////////////*/

    function test_D3_harvestOnceThenZero() public {
        _primeWithFees();
        hook.setMode(1, 0);

        (uint256 a0, uint256 a1) = locker.collect();
        (uint256 b0, uint256 b1) = locker.collect();
        (uint256 c0, uint256 c1) = locker.collect();
        emit log_named_uint("D3 harvest 1 (currency1)", a1);
        emit log_named_uint("D3 harvest 2 (currency1)", b1);
        emit log_named_uint("D3 harvest 3 (currency1)", c1);
        assertGt(a0 + a1, 0, "CONTROL DEAD: the FIRST harvest was empty, so 'once' is untested");
        assertEq(b0 + b1, 0, "the second harvest was not empty");
        assertEq(c0 + c1, 0, "the third harvest was not empty");
        emit log_string("D3 CONFIRMED on this pool shape: one non-empty harvest, then zero");
    }

    /// @notice THE ATTACK ON "EXACTLY ONCE". Q1.5's fourth row says
    ///         "Can new fees ever accrue? No." That is true only because the
    ///         hook is on the SWAP path and swaps are the only way it tested
    ///         fees arriving. `PoolManager.donate` credits fee growth to
    ///         in-range liquidity and calls the hook ONLY if the hook holds a
    ///         DONATE permission - which a swap-fee hook does not. So a broken
    ///         swap hook does not stop fees accruing, and the harvest is not
    ///         once.
    function test_D3b_REFUTATION_donateMakesASecondHarvestNonEmpty() public {
        _primeWithFees();
        hook.setMode(1, 0);

        (uint256 a0, uint256 a1) = locker.collect();
        assertGt(a0 + a1, 0, "CONTROL DEAD: the first harvest was empty");
        (uint256 b0, uint256 b1) = locker.collect();
        assertEq(b0 + b1, 0, "CONTROL DEAD: the second harvest was already non-empty");

        // A stranger donates into the BROKEN pool. The hook has no donate
        // permission, so it is never called and cannot revert.
        DonateAttacker d = new DonateAttacker();
        token.transfer(address(d), 1e22);
        d.donate(key, 5e18, 0);

        (uint256 c0, uint256 c1) = locker.collect();
        emit log_named_uint("D3b harvest AFTER a donate into the broken pool (currency0)", c0);
        emit log_named_uint("D3b harvest AFTER a donate into the broken pool (currency1)", c1);
        assertGt(c0 + c1, 0, "the donate produced no harvestable fee");
        emit log_string("D3b REFUTED: fees DO accrue on a swap-broken pool, and the harvest is NOT once");
    }

    /*//////////////////////////////////////////////////////////////
       PARTIAL BREAKAGE - the outcome Q1.5 does not consider
    //////////////////////////////////////////////////////////////*/

    /// @notice A hook that reverts only on `zeroForOne` leaves the pool
    ///         BUYABLE and NOT SELLABLE. That is a honeypot, not a dead pool.
    function test_D4_aOneWayBreakIsAHoneypotNotADeadPool() public {
        V4Swapper s = _primeWithFees();
        uint256 held = token.balanceOf(address(s));

        hook.setMode(2, 0);
        (bool buyOk,) = _buy(s);
        (bool sellOk, bytes memory rs) = _sell(s, held / 4);

        emit log_named_string("D4 buy  after a one-way break", buyOk ? "WORKS" : "REVERTS");
        emit log_named_string("D4 sell after a one-way break", sellOk ? "WORKS" : "REVERTS");
        emit log_named_bytes32("D4 sell revert", bytes32(_sel(rs)));
        assertTrue(buyOk, "the one-way break blocked buys too");
        assertFalse(sellOk, "the one-way break did not block sells");
        emit log_string("D4: a hook can fail PARTIALLY. Buyable + unsellable is strictly worse than dead.");
    }

    /// @notice A size-gated break: small trades pass, large ones revert. The
    ///         pool looks alive to anyone testing it with dust.
    function test_D5_aSizeGatedBreakLooksHealthyToASmallTrade() public {
        V4Swapper s = _primeWithFees();
        hook.setMode(3, uint256(SWAP_USDC6 / 2));

        (bool small,) = callAndRollBack(
            address(s),
            abi.encodeWithSelector(
                V4Swapper.swap.selector, key, false, -int256(SWAP_USDC6 / 10), TickMath.MAX_SQRT_RATIO - 1
            )
        );
        (bool large,) = _buy(s);
        emit log_named_string("D5 small buy", small ? "WORKS" : "REVERTS");
        emit log_named_string("D5 large buy", large ? "WORKS" : "REVERTS");
        assertTrue(small, "the size gate blocked the small trade too");
        assertFalse(large, "the size gate did not block the large trade");
        emit log_string("D5: 'is the pool broken?' is not answerable by one probe trade");
    }

    /// @notice A hook that returns the WRONG selector is broken the same way a
    ///         reverting one is - the PoolManager rejects it - so `HookIsBroken`
    ///         is not the only shape of the failure.
    function test_D6_aWrongSelectorIsAlsoABrokenHook() public {
        V4Swapper s = _primeWithFees();
        hook.setMode(4, 0);
        (bool ok, bytes memory ret) = _buy(s);
        emit log_named_string("D6 buy with a wrong-selector hook", ok ? "WORKS" : "REVERTS");
        emit log_named_bytes32("D6 revert", bytes32(_sel(ret)));
        assertFalse(ok, "a wrong hook return selector was accepted");
        emit log_string("D6: an INVALID RETURN, not just a revert, bricks the pool the same way");
    }

    /// @notice Q1.5's fifth row: liquidity can still be ADDED to a broken pool.
    ///         Confirmed, and extended - a stranger can also mint into it, so
    ///         the broken pool keeps accepting deposits that can never trade.
    function test_D7_liquidityStillEntersABrokenPool() public {
        // Deliberately NOT primed: with the price still below the range the
        // deposit is single-sided in currency0, which is the launch shape. (An
        // in-range deposit additionally needs a Permit2 allowance on the quote
        // leg - measured: it fails `AllowanceExpired(uint256)` = 0xd81b2f2e,
        // which is an approval gap in the depositor, not a property of the
        // broken pool.)
        hook.setMode(1, 0);
        uint256 id2 = _mintTo(address(0xB0B));
        assertEq(_slot(id2), uint128(uint256(LIQUIDITY)), "a mint into the broken pool failed");
        assertEq(POSM.ownerOf(id2), address(0xB0B), "the mint did not land");
        emit log_string("D7 CONFIRMED: a swap-broken hook does not stop deposits - it only stops exits");
    }
}

/*//////////////////////////////////////////////////////////////////////////
   LINE E - THE TWO INSTRUMENT DEFECTS THAT WOULD HAVE INVERTED Q1,
            RE-DERIVED, AND THE FIXES INTERROGATED

   Defect 1: `StateView.getLiquidity(poolId)` read 0 with a full position in
             place. Read that way, "the principal never moved" and "there was
             never any principal" are the same number - and the spike was
             already leaning towards "it never moved".
   Defect 2: the 1-wei rounding shortfall failed the relocation control with
             Permit2's TRANSFER_FROM_FAILED, which reads as "relocation is
             impossible". Re-derived in `test_E2_*` above.
//////////////////////////////////////////////////////////////////////////*/

contract AuditLineEInstrumentTest is CardinalityBase {
    FeeTakingHook internal hookA;
    PoolKey internal keyA;
    bytes32 internal idA;
    int24 internal tickLower;
    int24 internal tickUpper;
    LockerShapedV4 internal locker;
    PosmCustody internal minter;
    uint256 internal lockedTokenId;
    address internal attacker = address(0xA77ACC);

    function setUp() public {
        _setUpBase();
        (address a,) = _mineAndDeploy(
            abi.encodePacked(type(FeeTakingHook).creationCode, abi.encode(uint16(500), address(0xFEE5A), uint8(0))),
            HookFlags.AFTER_SWAP | HookFlags.AFTER_SWAP_RETURNS_DELTA
        );
        hookA = FeeTakingHook(payable(a));
        keyA = _key(a);
        idA = _id(keyA);
        int24 st = PM.initialize(keyA, sqrtPriceX96For(address(token), PRICE_TOKENS18, PRICE_USDC6));
        tickLower = ((st / SPACING) + 1) * SPACING;
        tickUpper = tickLower + SPACING * 20;
        locker = new LockerShapedV4();
        locker.initialize(address(0x7EA5));
        minter = new PosmCustody();
        token.transfer(address(minter), 1e26);
        minter.armApprovals(address(token), type(uint128).max);
        lockedTokenId = POSM.nextTokenId();
        _mintTo(address(locker));
        locker.bindPosition(lockedTokenId, keyA);
    }

    function _mintTo(address owner) internal returns (uint256 tid) {
        tid = POSM.nextTokenId();
        bytes memory actions = abi.encodePacked(V4Actions.MINT_POSITION, V4Actions.SETTLE_PAIR);
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            keyA, tickLower, tickUpper, uint256(LIQUIDITY), type(uint128).max, type(uint128).max, owner, bytes("")
        );
        params[1] = abi.encode(keyA.currency0, keyA.currency1);
        minter.mint(abi.encode(actions, params), block.timestamp);
    }

    function _slot(uint256 tid) internal view returns (uint128 l) {
        (l,,) = SV.getPositionInfo(idA, ArcV4.POSITION_MANAGER, tickLower, tickUpper, bytes32(tid));
    }

    /// @notice DEFECT 1, REPRODUCED. The bad reader really does print 0 on a
    ///         full position, and the fix really does print the principal.
    function test_E1_theBadReaderPrintsZeroOnAFullPosition() public {
        uint128 bad = SV.getLiquidity(idA);
        uint128 slot = _slot(lockedTokenId);
        uint128 posm = POSM.getPositionLiquidity(lockedTokenId);

        emit log_named_uint("E1 StateView.getLiquidity(poolId)  [the defect]", bad);
        emit log_named_uint("E1 getPositionInfo slot liquidity  [the fix]  ", slot);
        emit log_named_uint("E1 POSM.getPositionLiquidity(id)   [the fix]  ", posm);

        assertEq(bad, 0, "the defect does not reproduce - getLiquidity is not 0 here");
        assertEq(slot, uint128(uint256(LIQUIDITY)), "the corrected reader does not see the principal");
        assertEq(posm, uint128(uint256(LIQUIDITY)), "POSM's reader does not see the principal");

        // AND THE DIAGNOSIS: it is 0 because the position is out of range, not
        // because the reader is broken. Move the price into the range and the
        // same call becomes non-zero, with the position untouched.
        V4Swapper s = new V4Swapper();
        fundUsdc6(address(s), SWAP_USDC6 * 4);
        s.swap(keyA, false, -int256(SWAP_USDC6), TickMath.MAX_SQRT_RATIO - 1);
        assertGe(_tickOf(idA), tickLower, "the buy never entered the range");

        emit log_named_uint("E1 getLiquidity AFTER the price enters the range", SV.getLiquidity(idA));
        assertGt(SV.getLiquidity(idA), 0, "the diagnosis is wrong - it is not a range effect");
        assertEq(_slot(lockedTokenId), uint128(uint256(LIQUIDITY)), "the position changed while we looked");
        emit log_string("E1: the defect is real, the diagnosis (out-of-range) is right, the fix is right");
    }

    /// @notice CAN THE CORRECTED INSTRUMENTS STILL BE WRONG IN THE SAME
    ///         DIRECTION? The honest answer is that the spike's "two readers"
    ///         are ONE measurement with two front-ends: v4-periphery's
    ///         `PositionManager.getPositionLiquidity` computes the same
    ///         `Position.calculatePositionKey(POSM, lo, hi, tokenId)` and reads
    ///         the same PoolManager slot. Agreement between them is not
    ///         corroboration. What DOES corroborate is a third quantity with a
    ///         different provenance: the ERC-20 balance that arrives when the
    ///         liquidity really moves.
    function test_E3_theTwoReadersAreOneMeasurement_soUseABalance() public {
        MovableHolder h = new MovableHolder();
        uint256 id = _mintTo(address(h));

        assertEq(_slot(id), POSM.getPositionLiquidity(id), "the two readers already disagree");

        uint256 before = token.balanceOf(address(h));
        h.decreaseAndTake(id, uint128(uint256(LIQUIDITY)), keyA.currency0, keyA.currency1);
        uint256 gained = token.balanceOf(address(h)) - before;

        assertEq(_slot(id), 0, "reader 1 missed the move");
        assertEq(POSM.getPositionLiquidity(id), 0, "reader 2 missed the move");
        assertEq(_slot(id), POSM.getPositionLiquidity(id), "the readers disagree after a move");
        assertGt(gained, 0, "THE INDEPENDENT CHECK FAILED: no value actually arrived");

        emit log_named_uint("E3 value that actually arrived when the slot went to 0", gained);
        emit log_string("E3: slot readers agree because they read one slot; the BALANCE is the second opinion");
    }

    /// @notice THE CHECK THE SPIKE'S ROUTE TABLE DOES NOT MAKE. Its assertions
    ///         are about the position slot. The mandate is about VALUE. So:
    ///         after every refused route, does the attacker hold anything?
    function test_E4_noRefusedRouteLeftValueInTheAttackersHands() public {
        uint256 t0 = token.balanceOf(attacker);
        uint256 u0 = IERC20(Arc.USDC).balanceOf(attacker);
        uint256 lt0 = token.balanceOf(address(locker));
        uint256 lu0 = IERC20(Arc.USDC).balanceOf(address(locker));
        assertEq(t0, 0, "setup: the attacker already holds token");

        bytes memory dec = abi.encodePacked(FullActions.DECREASE_LIQUIDITY, FullActions.TAKE_PAIR);
        bytes[] memory p = new bytes[](2);
        p[0] = abi.encode(lockedTokenId, uint256(uint256(LIQUIDITY)), uint128(0), uint128(0), bytes(""));
        p[1] = abi.encode(keyA.currency0, keyA.currency1, attacker);

        bytes[] memory calls = new bytes[](8);
        calls[0] = abi.encodeWithSelector(
            IPositionManagerMin.modifyLiquidities.selector, abi.encode(dec, p), block.timestamp
        );
        calls[1] = abi.encodeWithSignature(
            "transferFrom(address,address,uint256)", address(locker), attacker, lockedTokenId
        );
        calls[2] = abi.encodeWithSignature(
            "permit(address,uint256,uint256,uint256,bytes)",
            attacker,
            lockedTokenId,
            block.timestamp + 1 days,
            uint256(0),
            new bytes(65)
        );
        calls[3] = abi.encodeWithSignature(
            "permitForAll(address,address,bool,uint256,uint256,bytes)",
            address(locker),
            attacker,
            true,
            block.timestamp + 1 days,
            uint256(0),
            new bytes(65)
        );
        calls[4] = abi.encodeWithSignature("approve(address,uint256)", attacker, lockedTokenId);
        calls[5] = abi.encodeWithSignature(
            "safeTransferFrom(address,address,uint256)", address(locker), attacker, lockedTokenId
        );
        calls[6] = abi.encodeWithSignature("subscribe(uint256,address,bytes)", lockedTokenId, attacker, bytes(""));
        bytes memory burn = abi.encodePacked(FullActions.BURN_POSITION, FullActions.TAKE_PAIR);
        bytes[] memory bp = new bytes[](2);
        bp[0] = abi.encode(lockedTokenId, uint128(0), uint128(0), bytes(""));
        bp[1] = abi.encode(keyA.currency0, keyA.currency1, attacker);
        calls[7] = abi.encodeWithSelector(
            IPositionManagerMin.modifyLiquidities.selector, abi.encode(burn, bp), block.timestamp
        );

        for (uint256 i; i < calls.length; ++i) {
            vm.prank(attacker);
            (bool ok,) = ArcV4.POSITION_MANAGER.call(calls[i]);
            assertFalse(ok, "a route succeeded in the value sweep");
        }

        // Also the one call that DOES succeed and must still move nothing.
        vm.prank(attacker);
        IPosmFull(ArcV4.POSITION_MANAGER).setApprovalForAll(attacker, true);

        assertEq(token.balanceOf(attacker), t0, "VALUE LEFT: the attacker gained token");
        assertEq(IERC20(Arc.USDC).balanceOf(attacker), u0, "VALUE LEFT: the attacker gained quote");
        assertEq(token.balanceOf(address(locker)), lt0, "the locker's token holdings changed");
        assertEq(IERC20(Arc.USDC).balanceOf(address(locker)), lu0, "the locker's quote holdings changed");
        assertEq(_slot(lockedTokenId), uint128(uint256(LIQUIDITY)), "the slot moved");
        assertEq(POSM.ownerOf(lockedTokenId), address(locker), "the NFT moved");

        // POSITIVE CONTROL for the value check itself: value CAN arrive here.
        MovableHolder h = new MovableHolder();
        uint256 id = _mintTo(address(h));
        h.decreaseAndTake(id, uint128(uint256(LIQUIDITY)), keyA.currency0, keyA.currency1);
        assertGt(token.balanceOf(address(h)), 0, "VALUE CHECK DEAD: it cannot see value arriving");

        emit log_string("E4: eight refused routes and one successful no-op moved ZERO value");
    }
}
