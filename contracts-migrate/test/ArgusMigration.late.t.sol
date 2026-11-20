// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ArgusMigration} from "../src/ArgusMigration.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockReentrantERC20} from "./mocks/MockReentrantERC20.sol";
import {MockSourcePool, MockPoolManager, MockPortal} from "./mocks/MockSwapVenues.sol";
import {MigrationTestBase} from "./utils/MigrationTestBase.sol";

/// @notice R-7 (PRD v1.4, Y6) against mock venues that keep the real calling conventions: the V3 pool pays first, calls back
///         its caller and checks it was paid; the PoolManager refuses to end an unlock with an open delta. These tests prove
///         the contract's handling of those venues. test/fork/Portal9Migration.fork.t.sol proves the real ones.
contract ArgusMigrationLateTest is MigrationTestBase {
    uint256 internal constant RATE = 2e18;

    event LateClaimed(address indexed holder, uint256 oldIn, uint256 usdcMid, uint256 newGross, uint256 payout, uint256 penalty);

    function setUp() public {
        _deployBase(18, 0, 18, PENALTY);
        _defaultTree();
        _fund(alice, ALICE_SNAP * 2);
        _fund(bob, BOB_SNAP * 2);
        _fund(carol, CAROL_SNAP * 2);
    }

    /// alice deposits 400 and bob 100 on time, then Claiming at rate 2 with 1,000 new tokens in the contract.
    function _toClaiming() internal {
        _open();
        _deposit(alice, 400e18);
        _deposit(bob, 100e18);
        _warpToDepositEnd();
        _withdraw();
        _depositNew(1_000e18, RATE);
    }

    function _lateWith(address holder, uint256 amount, uint256 minUsdc, uint256 minNew, uint256 deadline) internal {
        uint256 snap = _snapOf(holder);
        bytes32[] memory p = _proofOf(holder);
        ArgusMigration.EligibilityProof[] memory e = _elig(holder);
        vm.prank(holder);
        mig.lateDepositAndClaim(amount, snap, p, e, minUsdc, minNew, deadline);
    }

    // ---- the happy path, measured --------------------------------------------------------------

    function test_R7_paysSeventyFivePercentOfBothSwaps_andKeepsTheRest() public {
        _toClaiming();
        // 100 KAIRO sells for 100 USDC. 1% buy tax leaves 99, which buys 198 new. 148.5 paid, 49.5 kept.
        vm.expectEmit(address(mig));
        emit LateClaimed(carol, 100e18, 100e6, 198e18, 148.5e18, 49.5e18);
        _lateWith(carol, 100e18, 100e6, 148.5e18, block.timestamp);
        assertEq(newT.balanceOf(carol), 148.5e18);
        assertEq(mig.lateDeposited(carol), 100e18);
        assertEq(mig.totalLateDeposited(), 100e18);
        assertEq(mig.totalLatePaid(), 148.5e18);
        assertEq(mig.totalPenaltyHeld(), 49.5e18);
        assertEq(newT.balanceOf(address(mig)), 1_049.5e18);
        assertEq(mig.outstanding(), 1_000e18, "on-time reserve untouched");
        assertEq(oldT.balanceOf(address(pool)), 100e18, "the old tokens went to the source pool");
        assertEq(usdc.balanceOf(address(pm)), 100e6, "all the USDC went to the PoolManager");
    }

    /// Y6's seventh step: no USDC and no old tokens left behind, and the on-time balance is what it was.
    function test_R7_endsHoldingNoOldAndNoUsdc() public {
        _toClaiming();
        _late(carol, 100e18);
        assertEq(oldT.balanceOf(address(mig)), 0);
        assertEq(usdc.balanceOf(address(mig)), 0);
    }

    /// The exact swaps the contract asks for: a public-class exact-input buy, as R-HOOK-1 and the Portal's own _swap do it.
    function test_R7_buyIsExactInputOnTheStoredKey_withEmptyHookData() public {
        _toClaiming();
        _late(carol, 100e18);
        (address c0, address c1, uint24 fee, int24 spacing, address hooks) = mig.newTokenPoolKey();
        assertEq(pm.lastKeyHash(), keccak256(abi.encode(c0, c1, fee, spacing, hooks)));
        assertEq(pm.lastKeyHash(), portal.launches(address(newT)).poolId);
        assertEq(pm.lastHookDataLength(), 0, "hookData is honoured only for the Portal, so a public buy sends none");
        assertEq(pm.lastAmountSpecified(), -100e6, "negative is exact input in v4");
        assertEq(pm.lastZeroForOne(), c0 == address(usdc), "a buy pays the quote in");
        assertEq(pool.lastAmountSpecified(), int256(100e18), "positive is exact input in V3");
    }

    /// A late claim doesn't touch on-time money: every on-time holder is still paid in full afterwards.
    function test_R7_onTimeClaimsAreWholeAfterLateClaims() public {
        _toClaiming();
        _late(carol, CAROL_SNAP);
        vm.prank(alice);
        mig.claim();
        vm.prank(bob);
        mig.claim();
        assertEq(newT.balanceOf(alice), 800e18);
        assertEq(newT.balanceOf(bob), 200e18);
        assertEq(mig.outstanding(), 0);
        (,,, uint256 penalty) = _expectLate(CAROL_SNAP, PENALTY);
        assertEq(newT.balanceOf(address(mig)), penalty, "only the penalty is left");
    }

    function test_R7_penaltyIsBurnedAtTheEnd_andOnlyThen() public {
        _toClaiming();
        _late(carol, 100e18);
        vm.prank(owner);
        vm.expectRevert(ArgusMigration.ProtectedToken.selector);
        mig.rescue(address(newT), owner);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ClaimWindowStillOpen.selector, mig.burnAt()));
        mig.burnAll();
        vm.warp(mig.burnAt());
        mig.burnAll();
        assertEq(newT.balanceOf(DEAD), 1_049.5e18, "unclaimed entitlements and the penalty");
        assertEq(newT.balanceOf(address(mig)), 0);
        assertEq(mig.totalPenaltyHeld(), 0);
        assertEq(newT.balanceOf(owner), 0, "the owner never had any of it");
    }

    // ---- slippage and the deadline, each on both sides of its boundary -------------------------

    function test_R7_minUsdcOut_boundary() public {
        _toClaiming();
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.UsdcOutTooLow.selector, 100e6, 100e6 + 1));
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p, _elig(carol), 100e6 + 1, 0, block.timestamp);
        _lateWith(carol, 100e18, 100e6, 0, block.timestamp);
        assertEq(mig.lateDeposited(carol), 100e18);
    }

    function test_R7_minNewOut_boundary() public {
        _toClaiming();
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.NewOutTooLow.selector, 148.5e18, 148.5e18 + 1));
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p, _elig(carol), 0, 148.5e18 + 1, block.timestamp);
        _lateWith(carol, 100e18, 0, 148.5e18, block.timestamp);
        assertEq(newT.balanceOf(carol), 148.5e18);
    }

    /// The refusal unwinds everything: nothing pulled, nothing credited, nothing counted.
    function test_R7_slippageRefusalLeavesNoTrace() public {
        _toClaiming();
        uint256 held = oldT.balanceOf(carol);
        pool.setPrice(0.5e6); // someone moved the pool
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.UsdcOutTooLow.selector, 50e6, 100e6));
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p, _elig(carol), 100e6, 0, block.timestamp);
        assertEq(oldT.balanceOf(carol), held);
        assertEq(mig.lateDeposited(carol), 0);
        assertEq(mig.totalLateDeposited(), 0);
        assertEq(mig.totalPenaltyHeld(), 0);
    }

    function test_R7_deadline_boundary() public {
        _toClaiming();
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.DeadlineExpired.selector, block.timestamp - 1));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp - 1);
        _lateWith(carol, 1e18, 0, 0, block.timestamp);
        assertEq(mig.lateDeposited(carol), 1e18);
    }

    // ---- windows, proofs and zero amounts ------------------------------------------------------

    function test_R7_lastSecond_andAtBurnAt() public {
        _toClaiming();
        vm.warp(mig.burnAt() - 1);
        _lateWith(carol, 1e18, 0, 0, type(uint256).max);
        assertEq(mig.lateDeposited(carol), 1e18);
        vm.warp(mig.burnAt());
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ClaimWindowClosed.selector, mig.burnAt()));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, _elig(carol), 0, 0, type(uint256).max);
    }

    function test_R7_revert_wrongPhases() public {
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.WrongPhase.selector, ArgusMigration.Phase.Created));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
        _open();
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.WrongPhase.selector, ArgusMigration.Phase.Open));
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    function test_R7_revert_invalidProof() public {
        _toClaiming();
        bytes32[] memory p = _proofOf(carol);
        vm.prank(mallory);
        vm.expectRevert(ArgusMigration.InvalidProof.selector);
        mig.lateDepositAndClaim(1e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    function test_R7_revert_zeroAmount() public {
        _toClaiming();
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(ArgusMigration.ZeroAmount.selector);
        mig.lateDepositAndClaim(0, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    /// An amount that sells for nothing is refused, not swallowed: the holder keeps it.
    function test_R7_revert_zeroUsdcOut() public {
        _toClaiming();
        pool.setPrice(1); // 1 wei of old token sells for less than a base unit of USDC
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(ArgusMigration.ZeroPayout.selector);
        mig.lateDepositAndClaim(1, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
        assertEq(mig.lateDeposited(carol), 0);
    }

    function test_R7_revert_zeroPayout() public {
        _toClaiming();
        pool.setPrice(1e18);
        pm.setRate(1e18); // 2 raw USDC, less a 1-unit tax, buys 1 raw new, and 75% of that floors to 0
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(ArgusMigration.ZeroPayout.selector);
        mig.lateDepositAndClaim(2, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    /// A buy that produced nothing at all stops inside the callback.
    function test_R7_revert_buyProducedNothing() public {
        _toClaiming();
        pool.setPrice(1e18);
        pm.setRate(0.5e18); // 1 net raw USDC floors to 0 new
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.PartialBuy.selector, int256(-2), int256(0)));
        mig.lateDepositAndClaim(2, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    // ---- the snapshot cap across on-time plus late ---------------------------------------------

    function test_R7_cap_onTimeDepositorMayLateDepositTheRest() public {
        _toClaiming();
        _late(alice, ALICE_SNAP - 400e18);
        assertEq(mig.lateDeposited(alice), 600e18);
        assertEq(mig.entitlementOf(alice), 800e18, "the on-time entitlement counts only the on-time deposit");
    }

    function test_R7_cap_onePastIt_countingOnTimeAndEarlierLate() public {
        _toClaiming();
        _late(alice, 500e18);
        _late(alice, 100e18);
        assertEq(mig.deposited(alice) + mig.lateDeposited(alice), ALICE_SNAP);
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, ALICE_SNAP, ALICE_SNAP, 1));
        mig.lateDepositAndClaim(1, ALICE_SNAP, p, _elig(alice), 0, 0, block.timestamp);
    }

    function test_R7_cap_firstLateDepositAlreadyPastIt() public {
        _toClaiming();
        bytes32[] memory p = _proofOf(bob);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, BOB_SNAP, 100e18, BOB_SNAP - 100e18 + 1));
        mig.lateDepositAndClaim(BOB_SNAP - 100e18 + 1, BOB_SNAP, p, _elig(bob), 0, 0, block.timestamp);
    }

    // ---- malicious callers of the callbacks ----------------------------------------------------

    function test_R7_v3Callback_refusesAnyoneButThePool() public {
        _toClaiming();
        oldT.mint(address(mig), 5e18);
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.NotSourcePool.selector, mallory));
        mig.uniswapV3SwapCallback(0, 5e18, abi.encode(uint256(5e18)));
        vm.prank(address(pm));
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.NotSourcePool.selector, address(pm)));
        mig.uniswapV3SwapCallback(0, 5e18, abi.encode(uint256(5e18)));
        assertEq(oldT.balanceOf(address(mig)), 5e18);
    }

    function test_R7_unlockCallback_refusesAnyoneButTheManager() public {
        _toClaiming();
        usdc.mint(address(mig), 5e6);
        vm.prank(mallory);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.NotPoolManager.selector, mallory));
        mig.unlockCallback(abi.encode(uint256(5e6)));
        vm.prank(address(pool));
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.NotPoolManager.selector, address(pool)));
        mig.unlockCallback(abi.encode(uint256(5e6)));
        assertEq(usdc.balanceOf(address(mig)), 5e6);
    }

    /// Even with the right sender, a callback outside this contract's own swap moves nothing. A real venue can't do this.
    function test_R7_callbacks_refuseOutsideASwap() public {
        _toClaiming();
        oldT.mint(address(mig), 5e18);
        usdc.mint(address(mig), 5e6);
        vm.prank(address(pool));
        vm.expectRevert(ArgusMigration.NoSwapInFlight.selector);
        mig.uniswapV3SwapCallback(0, 5e18, abi.encode(uint256(5e18)));
        vm.prank(address(pm));
        vm.expectRevert(ArgusMigration.NoSwapInFlight.selector);
        mig.unlockCallback(abi.encode(uint256(5e6)));
        assertEq(oldT.balanceOf(address(mig)), 5e18);
        assertEq(usdc.balanceOf(address(mig)), 5e6);
    }

    /// A third party can swap on the pool and name this contract as recipient, but the pool calls the third party back.
    function test_R7_thirdPartySwapOnThePoolCannotReachTheCallback() public {
        _toClaiming();
        oldT.mint(address(mig), 5e18);
        vm.prank(mallory);
        vm.expectRevert(); // mallory has no callback
        pool.swap(address(mig), true, 5e18, 0, abi.encode(uint256(5e18)));
        assertEq(oldT.balanceOf(address(mig)), 5e18);
    }

    // ---- reentrancy, from each place an outsider could hold control ----------------------------

    function _assertReentryFailedOnTheGuard(bool succeeded, bytes memory result) internal pure {
        assertFalse(succeeded, "re-entry must fail");
        assertEq(bytes4(result), ReentrancyGuard.ReentrancyGuardReentrantCall.selector, "failed on the guard");
    }

    /// A reentrant old token, on the pull. Its callback tries a second late claim while the first is mid-flight.
    function test_R7_reentrantOldToken_blockedByGuard() public {
        MockReentrantERC20 evil = new MockReentrantERC20();
        MockSourcePool evilPool = new MockSourcePool(address(evil), address(usdc), 1e6);
        ArgusMigration m = new ArgusMigration(address(evil), address(usdc), address(evilPool), address(portal), owner, 1 days, 90 days, 2_500, 1 days);
        vm.prank(owner);
        m.openDeposits(root, SNAPSHOT_BLOCK, URI);
        vm.warp(block.timestamp + 1 days);
        vm.prank(owner);
        m.withdrawDeposits(owner);
        newT.mint(owner, 1e18);
        vm.startPrank(owner);
        newT.approve(address(m), 1e18);
        m.depositNewToken(address(newT), 1e18, RATE);
        vm.stopPrank();
        _addNeutralRoot(m);

        evil.mint(carol, CAROL_SNAP);
        vm.prank(carol);
        evil.approve(address(m), type(uint256).max);
        bytes32[] memory p = _proofOf(carol);
        evil.arm(address(m), abi.encodeCall(m.lateDepositAndClaim, (1e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp)));
        vm.prank(carol);
        m.lateDepositAndClaim(10e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
        assertTrue(evil.attempted());
        _assertReentryFailedOnTheGuard(evil.callbackSucceeded(), evil.callbackResult());
        assertEq(m.lateDeposited(carol), 10e18, "only the outer call counted");
        assertEq(evil.balanceOf(address(m)), 0);
    }

    function test_R7_reentrantOldToken_onTheCallbackTransfer_blockedByGuard() public {
        MockReentrantERC20 evil = new MockReentrantERC20();
        MockSourcePool evilPool = new MockSourcePool(address(evil), address(usdc), 1e6);
        ArgusMigration m = new ArgusMigration(address(evil), address(usdc), address(evilPool), address(portal), owner, 1 days, 90 days, 2_500, 1 days);
        vm.prank(owner);
        m.openDeposits(root, SNAPSHOT_BLOCK, URI);
        vm.warp(block.timestamp + 1 days);
        vm.prank(owner);
        m.withdrawDeposits(owner);
        newT.mint(owner, 1e18);
        vm.startPrank(owner);
        newT.approve(address(m), 1e18);
        m.depositNewToken(address(newT), 1e18, RATE);
        vm.stopPrank();
        _addNeutralRoot(m);
        evil.mint(carol, CAROL_SNAP);
        vm.prank(carol);
        evil.approve(address(m), type(uint256).max);
        // The pool arms the token from inside the swap, so it fires on the payment in the callback, not on the pull.
        evilPool.armReenter(address(evil), abi.encodeCall(evil.arm, (address(m), abi.encodeCall(m.burnAll, ()))));
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        m.lateDepositAndClaim(10e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
        assertTrue(evil.attempted());
        _assertReentryFailedOnTheGuard(evil.callbackSucceeded(), evil.callbackResult());
    }

    /// From inside each swap, every state-changing entry point is shut.
    function test_R7_reentryFromInsideEachSwap_blockedByGuard() public {
        _toClaiming();
        bytes32[] memory p = _proofOf(carol);
        bytes[4] memory calls = [
            abi.encodeCall(mig.claim, ()),
            abi.encodeCall(mig.burnAll, ()),
            abi.encodeCall(mig.lateDepositAndClaim, (1e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp)),
            abi.encodeCall(mig.rescue, (address(newT), owner))
        ];
        for (uint256 i; i < calls.length; i++) {
            uint256 snap = vm.snapshotState();
            pool.armReenter(address(mig), calls[i]);
            pm.armReenter(address(mig), calls[i]);
            _late(carol, 1e18);
            assertFalse(pool.reenterSucceeded(), "inside the sell");
            assertFalse(pm.reenterSucceeded(), "inside the buy");
            if (i < 3) {
                assertEq(bytes4(pool.reenterResult()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
                assertEq(bytes4(pm.reenterResult()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
            }
            vm.revertToState(snap);
        }
    }

    /// The venue calling its own callback again mid-swap, in flight and with the right sender, still can't double-pay: the
    /// amount has to match what's owed and the balance has to cover it.
    function test_R7_secondCallbackMidSwap_cannotTakeMoreThanWasPulled() public {
        _toClaiming();
        pool.armReenter(address(mig), abi.encodeCall(mig.uniswapV3SwapCallback, (1e18, 0, abi.encode(uint256(1e18)))));
        // The arm fires from the pool, so the sender check passes, and there are no spare old tokens to take: it pays with
        // the claimer's own, and the pool's accounting then refuses the short outer payment.
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert();
        mig.lateDepositAndClaim(10e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
        assertEq(mig.lateDeposited(carol), 0);
    }

    // ---- partial fills and dust ----------------------------------------------------------------

    /// The pool ran out of liquidity and took 60% of the sell. The rest must not sit in the contract until the burn.
    function test_R7_partialSell_isRefused() public {
        _toClaiming();
        pool.setFillBps(6_000);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.PartialSell.selector, int256(60e18), 100e18));
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
        assertEq(mig.lateDeposited(carol), 0);
    }

    function test_R7_callbackOwingNothing_isRefused() public {
        _toClaiming();
        pool.setFillBps(0);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.PartialSell.selector, int256(0), 100e18));
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    /// A callback naming a different amount than was credited, from the pool, in flight: it takes neither more nor less.
    function test_R7_callbackOwingMoreThanWasCredited_isRefused() public {
        _toClaiming();
        pool.setFillBps(10_001);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectPartialRevert(ArgusMigration.PartialSell.selector);
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    function test_R7_partialBuy_isRefused() public {
        _toClaiming();
        pm.setShortInputBy(1);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectPartialRevert(ArgusMigration.PartialBuy.selector);
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    function test_R7_oldTokensComingBack_isRefused() public {
        _toClaiming();
        pool.setRefundOld(1);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.TokensLeftBehind.selector, address(oldT), 1, 0));
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    function test_R7_usdcComingBack_isRefused() public {
        _toClaiming();
        pm.setQuoteForDonation(address(usdc));
        pm.setDonateQuoteOnTake(1);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.TokensLeftBehind.selector, address(usdc), 1, 0));
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    /// Other balances never mix in: stray old, USDC and new tokens are neither swept into the swaps nor paid to the claimer.
    function test_R7_strayBalancesStayOutOfTheAccounting() public {
        _toClaiming();
        oldT.mint(address(mig), 11e18);
        usdc.mint(address(mig), 13e6);
        newT.mint(address(mig), 17e18);
        _late(carol, 100e18);
        assertEq(oldT.balanceOf(address(mig)), 11e18);
        assertEq(usdc.balanceOf(address(mig)), 13e6);
        assertEq(usdc.balanceOf(address(pm)), 100e6, "exactly the sale's USDC was spent");
        assertEq(newT.balanceOf(carol), 148.5e18);
        assertEq(mig.totalPenaltyHeld(), 49.5e18);
        assertEq(newT.balanceOf(address(mig)), 1_000e18 + 17e18 + 49.5e18);
    }

    /// A V3 pool checks it was paid in full. A fee-on-transfer old token pays short, so this path refuses it.
    function test_R7_feeOnTransferOldToken_isRefusedByThePool() public {
        _deployBase(18, 100, 18, PENALTY);
        _fund(alice, ALICE_SNAP * 2);
        _fund(bob, BOB_SNAP * 2);
        _fund(carol, CAROL_SNAP * 2);
        _toClaiming();
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        vm.expectRevert(bytes("IIA"));
        mig.lateDepositAndClaim(100e18, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
    }

    // ---- fuzz ----------------------------------------------------------------------------------

    /// The exact split, with rounding, at every penalty, amount and price: payout is the floor, the penalty is everything
    /// else, and the two add up to what the swap really produced.
    function testFuzz_R7_exactSplit(uint256 amountSeed, uint256 priceSeed, uint256 rateSeed, uint16 penaltySeed) public {
        uint16 penaltyBps = uint16(bound(penaltySeed, 0, 5_000));
        _deployBase(18, 0, 18, penaltyBps);
        _fund(alice, ALICE_SNAP * 2);
        _fund(bob, BOB_SNAP * 2);
        _fund(carol, CAROL_SNAP * 2);
        _toClaiming();
        pool.setPrice(bound(priceSeed, 1e3, 1e9));
        pm.setRate(bound(rateSeed, 1e20, 1e33));
        uint256 amount = bound(amountSeed, 1e18, CAROL_SNAP);
        (uint256 usdcMid, uint256 newGross, uint256 payout, uint256 penalty) = _expectLate(amount, penaltyBps);
        vm.assume(payout != 0);
        vm.expectEmit(address(mig));
        emit LateClaimed(carol, amount, usdcMid, newGross, payout, penalty);
        _lateWith(carol, amount, usdcMid, payout, block.timestamp);
        assertEq(newT.balanceOf(carol), payout);
        assertEq(payout + penalty, newGross);
        assertEq(payout, newGross * (10_000 - penaltyBps) / 10_000);
        assertEq(mig.totalPenaltyHeld(), penalty);
        assertEq(newT.balanceOf(address(mig)), 1_000e18 + penalty);
        assertEq(oldT.balanceOf(address(mig)), 0);
        assertEq(usdc.balanceOf(address(mig)), 0);
        assertGe(newT.balanceOf(address(mig)), mig.outstanding() + mig.totalPenaltyHeld());
    }

    /// Whatever the split of on-time and late, the sum can reach the snapshot balance exactly and one base unit past it fails.
    function testFuzz_R7_capAcrossOnTimeAndLate(uint256 onTimeSeed, uint256 firstSeed) public {
        _open();
        uint256 onTime = bound(onTimeSeed, 1e6, ALICE_SNAP - 1);
        _deposit(alice, onTime);
        _warpToDepositEnd();
        _withdraw();
        uint256 required = onTime * RATE / 1e18;
        _depositNew(required, RATE);
        uint256 room = ALICE_SNAP - onTime;
        // Below 1e15 the sale is a few raw USDC, which the 1% tax and rounding leave nothing of: that is a refusal, not a cap.
        uint256 first = bound(firstSeed, 0, room);
        if (first > 1e15) _late(alice, first);
        else first = 0;
        uint256 rest = room - first;
        bytes32[] memory p = _proofOf(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, ALICE_SNAP, onTime + first, rest + 1));
        mig.lateDepositAndClaim(rest + 1, ALICE_SNAP, p, _elig(alice), 0, 0, block.timestamp);
        if (rest > 1e15) {
            _late(alice, rest);
            assertEq(mig.deposited(alice) + mig.lateDeposited(alice), ALICE_SNAP);
        }
    }

    /// Both pools in both orders. USDC's address decides the v4 direction, and the old token's position decides the V3 one.
    function testFuzz_R7_everyPoolOrientation(bool oldIsToken0, bool newBelowQuote, uint256 amountSeed) public {
        address newAddress = newBelowQuote ? address(uint160(address(usdc)) - 1) : address(uint160(address(usdc)) + 1);
        deployCodeTo("MockERC20.sol:MockERC20", abi.encode(uint8(18), uint256(0)), newAddress);
        MockERC20 orientedNew = MockERC20(newAddress);
        portal.setLaunch(newAddress, address(usdc), HOOK);
        MockSourcePool orientedPool = oldIsToken0
            ? new MockSourcePool(address(oldT), address(usdc), 1e6)
            : new MockSourcePool(address(usdc), address(oldT), 1e6);
        ArgusMigration m = new ArgusMigration(address(oldT), address(usdc), address(orientedPool), address(portal), owner, 1 days, 90 days, PENALTY, 1 days);
        vm.prank(owner);
        m.openDeposits(root, SNAPSHOT_BLOCK, URI);
        vm.warp(block.timestamp + 1 days);
        vm.prank(owner);
        m.withdrawDeposits(owner);
        orientedNew.mint(owner, 1e18);
        vm.startPrank(owner);
        orientedNew.approve(address(m), 1e18);
        m.depositNewToken(newAddress, 1e18, RATE);
        vm.stopPrank();
        _addNeutralRoot(m);
        (address c0,,,,) = m.newTokenPoolKey();
        assertEq(c0, newBelowQuote ? newAddress : address(usdc));

        uint256 amount = bound(amountSeed, 1e18, CAROL_SNAP);
        vm.prank(carol);
        oldT.approve(address(m), amount);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        m.lateDepositAndClaim(amount, CAROL_SNAP, p, _elig(carol), 0, 0, block.timestamp);
        (, uint256 newGross, uint256 payout, uint256 penalty) = _expectLate(amount, PENALTY);
        assertEq(orientedNew.balanceOf(carol), payout);
        assertEq(m.totalPenaltyHeld(), penalty);
        assertEq(payout + penalty, newGross);
        assertEq(pm.lastZeroForOne(), !newBelowQuote, "a buy pays the quote in, whichever currency that is");
        assertEq(oldT.balanceOf(address(m)), 0);
        assertEq(usdc.balanceOf(address(m)), 0);
    }

    /// A bound can only refuse: with any min-outs at or below the real output the claim pays the same, above it nothing moves.
    function testFuzz_R7_minOutsOnlyEverRefuse(uint256 amountSeed, uint256 minUsdc, uint256 minNew) public {
        _toClaiming();
        uint256 amount = bound(amountSeed, 1e18, CAROL_SNAP);
        (uint256 usdcMid,, uint256 payout,) = _expectLate(amount, PENALTY);
        minUsdc = bound(minUsdc, 0, usdcMid * 2);
        minNew = bound(minNew, 0, payout * 2);
        bytes32[] memory p = _proofOf(carol);
        vm.prank(carol);
        if (minUsdc > usdcMid) vm.expectRevert(abi.encodeWithSelector(ArgusMigration.UsdcOutTooLow.selector, usdcMid, minUsdc));
        else if (minNew > payout) vm.expectRevert(abi.encodeWithSelector(ArgusMigration.NewOutTooLow.selector, payout, minNew));
        mig.lateDepositAndClaim(amount, CAROL_SNAP, p, _elig(carol), minUsdc, minNew, block.timestamp);
        assertEq(newT.balanceOf(carol), minUsdc > usdcMid || minNew > payout ? 0 : payout);
    }
}
