// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {IV4PositionManager, V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookFlags} from "../../src/ArgusV4TaxHook.sol";
import {ArgusErrors} from "../../src/types/ArgusTypes.sol";

/// @notice A PositionManager whose three reads are set by the test.
///
/// @dev 🔴 THE REASON THIS EXISTS. {ArgusV4HookedLocker-bindPosition} has seven
///      refusals and six of them are UNREACHABLE THROUGH THE PORTAL, because the
///      Portal only ever passes a position it minted three statements earlier
///      into a pool it built itself. A guard nothing can reach is a guard no
///      mutant can kill, and this engagement has shipped eight instruments that
///      could not fail.
///
///      The locker takes its `IV4PositionManager` as an `initialize` argument,
///      so a mock is a legal configuration rather than a cheat - every branch is
///      driven against the locker's OWN code with the reads under the test's
///      control. Custody is not being faked: `ownerOf` is one of the three reads
///      and the test sets it deliberately, including to the wrong answer.
contract MockPosm {
    address public ownerAnswer;
    V4PoolKey public key;
    uint128 public liq;

    function set(address owner_, V4PoolKey memory k, uint128 l) external {
        ownerAnswer = owner_;
        key = k;
        liq = l;
    }

    function ownerOf(uint256) external view returns (address) {
        return ownerAnswer;
    }

    function getPoolAndPositionInfo(uint256) external view returns (V4PoolKey memory, uint256) {
        return (key, 0);
    }

    function getPositionLiquidity(uint256) external view returns (uint128) {
        return liq;
    }

    function modifyLiquidities(bytes calldata, uint256) external payable {}
}

contract HookedLockerBindTest is Test {
    address internal constant QUOTE = 0x3600000000000000000000000000000000000000;
    address internal constant TOKEN = address(0x707E11);

    /// @dev An address whose low 14 bits are EXACTLY `0x2044`.
    address internal constant GOOD_HOOK = address(0xABCDEf0000000000000000000000000000002044);
    /// @dev The same address with one bit of the mask flipped - a NEAR MISS, so
    ///      a pass distinguishes "the mask is checked" from "this address is odd".
    address internal constant BAD_HOOK = address(0xABCdef0000000000000000000000000000002045);

    ArgusV4HookedLocker internal impl;
    ArgusV4HookedLocker internal locker;
    MockPosm internal posm;

    function setUp() public {
        impl = new ArgusV4HookedLocker();
        posm = new MockPosm();
        locker = ArgusV4HookedLocker(Clones.clone(address(impl)));
        locker.initialize(IV4PositionManager(address(posm)), GOOD_HOOK, address(0x5911), QUOTE);
    }

    function test_B0_theFixtureAddressesReallyCarryTheMasksTheTestAssumes() public pure {
        // THE CONTROL FOR EVERY OTHER TEST IN THIS FILE. If GOOD_HOOK did not
        // carry 0x2044 every case below would fail for the wrong reason, and if
        // BAD_HOOK did carry it the mask test would pass vacuously.
        assertEq(uint256(uint160(GOOD_HOOK) & ArgusV4HookFlags.ALL_MASK), 0x2044, "GOOD_HOOK");
        assertTrue(
            (uint160(BAD_HOOK) & ArgusV4HookFlags.ALL_MASK) != ArgusV4HookFlags.REQUIRED, "BAD_HOOK"
        );
    }

    function _key(address hooks, address c0, address c1) internal pure returns (V4PoolKey memory) {
        return V4PoolKey({currency0: c0, currency1: c1, fee: 10_000, tickSpacing: 200, hooks: hooks});
    }

    function _arm(address hooks, address c0, address c1, uint128 l) internal {
        posm.set(address(locker), _key(hooks, c0, c1), l);
    }

    function test_B1_theHappyPathBinds() public {
        _arm(GOOD_HOOK, TOKEN, QUOTE, 5e15);
        locker.bindPosition(1, TOKEN);
        assertEq(locker.positionId(), 1, "positionId");
        assertEq(locker.token(), TOKEN, "token");
        assertFalse(locker.quoteIsToken0(), "ordering");
    }

    function test_B2_theREVERSEDOrderingBindsToo() public {
        // `0x3600...0000` is an ordinary address and roughly two launches in five
        // sort below it. Nothing may assume an ordering.
        _arm(GOOD_HOOK, QUOTE, TOKEN, 5e15);
        locker.bindPosition(1, TOKEN);
        assertTrue(locker.quoteIsToken0(), "the reversed ordering was not detected");
    }

    function test_B3_aHookWithTheWRONGMASKIsRefusedBeforeAnythingElseIsRead() public {
        ArgusV4HookedLocker bad = ArgusV4HookedLocker(Clones.clone(address(impl)));
        bad.initialize(IV4PositionManager(address(posm)), BAD_HOOK, address(0x5911), QUOTE);
        _arm(BAD_HOOK, TOKEN, QUOTE, 5e15);
        posm.set(address(bad), _key(BAD_HOOK, TOKEN, QUOTE), 5e15);
        vm.expectRevert(
            abi.encodeWithSelector(
                ArgusV4HookedLocker.HookPermissionsRejected.selector,
                uint160(BAD_HOOK) & ArgusV4HookFlags.ALL_MASK
            )
        );
        bad.bindPosition(1, TOKEN);
    }

    function test_B4_aPositionInAPoolNamingADIFFERENTHookIsRefused() public {
        _arm(address(0x1111000000000000000000000000000000002044), TOKEN, QUOTE, 5e15);
        vm.expectRevert(
            abi.encodeWithSelector(
                ArgusV4HookedLocker.WrongHook.selector,
                address(0x1111000000000000000000000000000000002044),
                GOOD_HOOK
            )
        );
        locker.bindPosition(1, TOKEN);
    }

    /// @notice AN UNHOOKED POOL IS REFUSED TOO, which is the inverse of the frozen
    ///         locker's rule and is worth its own case.
    function test_B5_anUNHOOKEDPositionIsRefused() public {
        _arm(address(0), TOKEN, QUOTE, 5e15);
        vm.expectRevert(
            abi.encodeWithSelector(ArgusV4HookedLocker.WrongHook.selector, address(0), GOOD_HOOK)
        );
        locker.bindPosition(1, TOKEN);
    }

    function test_B6_aPositionThisLockerDoesNotOwnIsRefused() public {
        posm.set(address(0xDEAD), _key(GOOD_HOOK, TOKEN, QUOTE), 5e15);
        vm.expectRevert(ArgusV4HookedLocker.NotPositionOwner.selector);
        locker.bindPosition(1, TOKEN);
    }

    function test_B7_aPairThatIsNotTokenAndQuoteIsRefused_bothOrders() public {
        _arm(GOOD_HOOK, TOKEN, address(0xBEEF), 5e15);
        vm.expectRevert(ArgusV4HookedLocker.PairMismatch.selector);
        locker.bindPosition(1, TOKEN);

        _arm(GOOD_HOOK, QUOTE, address(0xBEEF), 5e15);
        vm.expectRevert(ArgusV4HookedLocker.PairMismatch.selector);
        locker.bindPosition(1, TOKEN);
    }

    function test_B8_anEMPTYPositionIsRefused() public {
        // A lock over nothing is publishable - the `PositionBound` event is what
        // an indexer reads as "the LP is locked".
        _arm(GOOD_HOOK, TOKEN, QUOTE, 0);
        vm.expectRevert(ArgusV4HookedLocker.PositionHasNoLiquidity.selector);
        locker.bindPosition(1, TOKEN);
    }

    function test_B9_bindingTwiceIsRefused() public {
        _arm(GOOD_HOOK, TOKEN, QUOTE, 5e15);
        locker.bindPosition(1, TOKEN);
        vm.expectRevert(ArgusV4HookedLocker.PositionAlreadyBound.selector);
        locker.bindPosition(2, TOKEN);
    }

    function test_B10_onlyThePortalMayBind() public {
        _arm(GOOD_HOOK, TOKEN, QUOTE, 5e15);
        vm.prank(address(0xBAD));
        vm.expectRevert(ArgusErrors.OnlyPortal.selector);
        locker.bindPosition(1, TOKEN);
    }

    function test_B11_zeroArgumentsAreRefused() public {
        _arm(GOOD_HOOK, TOKEN, QUOTE, 5e15);
        vm.expectRevert(ArgusV4HookedLocker.WrongPosition.selector);
        locker.bindPosition(0, TOKEN);
        vm.expectRevert(ArgusV4HookedLocker.WrongPosition.selector);
        locker.bindPosition(1, address(0));
    }

    function test_B12_collectBeforeBindIsRefused() public {
        vm.expectRevert(ArgusV4HookedLocker.PositionNotBound.selector);
        locker.collect();
        vm.expectRevert(ArgusV4HookedLocker.PositionNotBound.selector);
        locker.poolId();
    }

    /// @notice The implementation can never be initialized.
    function test_B13_theImplementationIsPermanentlyUninitializable() public {
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        impl.initialize(IV4PositionManager(address(posm)), GOOD_HOOK, address(0x5911), QUOTE);
    }
}
