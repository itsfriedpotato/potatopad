// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {ArgusDividendTracker} from "../../src/ArgusDividendTracker.sol";
import {ArgusFeeLocker} from "../../src/ArgusFeeLocker.sol";
import {ArgusTaxProcessor} from "../../src/ArgusTaxProcessor.sol";
import {ArgusTaxToken, InitParams} from "../../src/ArgusTaxToken.sol";
import {INonfungiblePositionManager} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArgusErrors, TaxConfig} from "../../src/types/ArgusTypes.sol";

interface IVmDeal {
    function deal(address who, uint256 newBalance) external;
}

/// @notice Arc's `0x3600` view, modelled the same way {ArgusTaxProcessor.t.sol}
///         models it: `balanceOf` is a 6dp view of the native balance and
///         `transfer` MOVES that native balance.
contract MockArcUsdc {
    IVmDeal internal constant VM = IVmDeal(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 internal constant SCALE = 1e12;

    function balanceOf(address account) external view returns (uint256) {
        return account.balance / SCALE;
    }

    function transfer(address to, uint256 amountUsdc6) external returns (bool) {
        uint256 amountNative18 = amountUsdc6 * SCALE;
        require(msg.sender.balance >= amountNative18, "USDC: insufficient");
        VM.deal(msg.sender, msg.sender.balance - amountNative18);
        VM.deal(to, to.balance + amountNative18);
        return true;
    }
}

/// @dev The only thing {ArgusTaxProcessor-uniswapV3SwapCallback} asks of `token`.
contract AttackerToken {
    address public mainPool;

    function setMainPool(address p) external {
        mainPool = p;
    }
}

/// @dev The only thing that callback asks of the pool, plus the ability to BE
///      `msg.sender` when it fires.
contract AttackerPool {
    address public token0 = ArgusUnits.USDC;
    address public token1 = address(0xdead);

    function drain(address victim, int256 owedUsdc6, address payable to) external {
        ArgusTaxProcessor(payable(victim)).uniswapV3SwapCallback(owedUsdc6, int256(0), "");
        (bool ok,) = to.call{value: address(this).balance}("");
        require(ok, "forward failed");
    }

    receive() external payable {}
}

/// @notice All four clone targets lock their implementation in a constructor.
///
/// @dev {ArgusTaxToken} and {ArgusFeeLocker} always did; {ArgusTaxProcessor} and
///      {ArgusDividendTracker} were given theirs for audit finding L-4,
///      2026-09-03. Each sets `_initialized = true` and each carries a comment
///      saying why.
///
///      Clones never read implementation storage, so a launch is unaffected
///      either way, and that is the reason the gap survived as long as it did.
///      What IS affected is native that ever lands on an implementation address.
///      On the processor that was provably takeable in full once a stranger
///      owned the `token` pointer, which is what the constructor closed. On the
///      tracker nobody ever demonstrated a path from a claimed implementation to
///      a stray balance - payouts there are bounded by the claimer's own
///      deposits - and it was locked anyway, because "no demonstrated path" is a
///      property of the current shape of `_deposit` rather than a structural
///      guarantee, and because three locked siblings beside one open address is
///      a thing a reader of the deployment gets wrong.
///
///      Every lock here is asserted in three parts, and the third is the one
///      that is easy to leave out: the implementation refuses, nothing was
///      half-written by the refusal, and a CLONE of it still initializes. A
///      constructor that also locked clones would make the Portal undeployable,
///      and neither of the first two assertions can see that.
contract ImplementationLockTest is Test {
    address internal constant ATTACKER = address(0xA11CE);
    address internal constant TREASURY = address(0x7);
    address internal constant CREATOR = address(0x8);

    ArgusTaxToken internal tokenImpl;
    ArgusFeeLocker internal lockerImpl;
    ArgusTaxProcessor internal processorImpl;
    ArgusDividendTracker internal trackerImpl;

    function setUp() public {
        vm.etch(ArgusUnits.USDC, address(new MockArcUsdc()).code);

        tokenImpl = new ArgusTaxToken();
        lockerImpl = new ArgusFeeLocker();
        processorImpl = new ArgusTaxProcessor();
        trackerImpl = new ArgusDividendTracker();
    }

    function _cfg() internal pure returns (TaxConfig memory cfg) {
        cfg = TaxConfig({
            buyTaxBps: 500,
            sellTaxBps: 500,
            creatorBps: 5_000,
            burnBps: 3_000,
            dividendBps: 2_000,
            creatorWallet: CREATOR,
            taxDuration: 0,
            minimumShareBalance: 0
        });
    }

    // ------------------------------------------------------------- the gap --

    /// @notice The token and the locker refuse a stranger's `initialize`.
    function test_tokenAndLockerImplementationsAreLocked() public {
        InitParams memory p = InitParams({
            name: "Stolen",
            symbol: "STLN",
            logoURI: "",
            totalSupply: 1e27,
            supplyRecipient: ATTACKER,
            owner: ATTACKER,
            portal: ATTACKER,
            taxProcessor: address(processorImpl),
            dividendTracker: address(trackerImpl),
            extraExempt: new address[](0),
            config: _cfg()
        });

        vm.prank(ATTACKER);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        tokenImpl.initialize(p);

        vm.prank(ATTACKER);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        lockerImpl.initialize(INonfungiblePositionManager(address(0x1234)), TREASURY, CREATOR, 5_000);
    }

    /// @notice The processor refuses it too, since L-4.
    ///
    /// @dev Split out of a test that asserted the processor and the tracker were
    ///      BOTH claimable, because they are no longer the same case and one
    ///      assertion cannot describe two contracts that now behave differently.
    function test_processorImplementationIsLocked() public {
        AttackerToken fakeToken = new AttackerToken();

        vm.prank(ATTACKER);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        processorImpl.initialize(address(fakeToken), address(0xBEEF), ATTACKER, 0, _cfg());

        // Not just "the call reverted": nothing was written either, so there is
        // no half-claimed state for a second attempt to build on.
        assertEq(processorImpl.token(), address(0), "the implementation has a token pointer");
        assertEq(processorImpl.treasury(), address(0), "the implementation has a treasury");
        assertEq(processorImpl.dividendTracker(), address(0), "the implementation has a tracker");
    }

    /// @notice A CLONE of the same implementation still initializes normally.
    ///
    /// @dev The negative control on the lock. `_initialized = true` in a
    ///      constructor is one line away from being written into a clone's
    ///      storage as well, and a lock that also locked every clone would make
    ///      the Portal undeployable in a way the test above cannot see.
    function test_processorClonesStillInitialize() public {
        AttackerToken fakeToken = new AttackerToken();
        ArgusTaxProcessor clone = ArgusTaxProcessor(payable(Clones.clone(address(processorImpl))));

        clone.initialize(address(fakeToken), address(0xBEEF), TREASURY, 100, _cfg());

        assertEq(clone.token(), address(fakeToken), "the clone did not initialize");
        assertEq(clone.treasury(), TREASURY, "the clone did not take its treasury");
        assertEq(uint256(clone.argusFeeBps()), 100, "the clone did not take its fee");

        // And it is still one-shot afterwards.
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        clone.initialize(address(fakeToken), address(0xBEEF), ATTACKER, 0, _cfg());
    }

    /// @notice The tracker refuses it too, since L-4.
    ///
    /// @dev Inverted from a test that asserted the opposite. It used to claim
    ///      the implementation successfully and pin that as today's behaviour,
    ///      with a note saying whoever added the constructor should turn it
    ///      round. This is that turn.
    function test_trackerImplementationIsLocked() public {
        AttackerToken fakeToken = new AttackerToken();

        vm.prank(ATTACKER);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        trackerImpl.initialize(address(fakeToken), ATTACKER, 0);

        // Not just "the call reverted": nothing was written either, so there is
        // no half-claimed state for a second attempt to build on, and no
        // attacker-chosen `token` for {setShare} to authorise against.
        assertEq(trackerImpl.token(), address(0), "the implementation has a token pointer");
        assertEq(trackerImpl.taxProcessor(), address(0), "the implementation has a processor");
        assertEq(trackerImpl.minimumShareBalance(), 0, "the implementation has a dust filter");
    }

    /// @notice A CLONE of the same implementation still initializes normally.
    ///
    /// @dev The negative control on the tracker's lock, and the reason it is not
    ///      optional: `_initialized = true` in a constructor is one line away
    ///      from being written into a clone's storage as well, and a lock that
    ///      also locked every clone would make the Portal undeployable in a way
    ///      neither the refusal above nor the stray-balance test below can see.
    function test_trackerClonesStillInitialize() public {
        AttackerToken fakeToken = new AttackerToken();
        ArgusDividendTracker clone = ArgusDividendTracker(payable(Clones.clone(address(trackerImpl))));

        clone.initialize(address(fakeToken), address(0xBEEF), 1_000e18);

        assertEq(clone.token(), address(fakeToken), "the clone did not initialize");
        assertEq(clone.taxProcessor(), address(0xBEEF), "the clone did not take its processor");
        assertEq(uint256(clone.minimumShareBalance()), 1_000e18, "the clone did not take its dust filter");

        // The clone's exclusion set was written too, so this is a real
        // initialize rather than three lucky slots.
        assertTrue(clone.isExcluded(address(fakeToken)), "the clone did not exclude its token");
        assertTrue(clone.isExcluded(address(0xBEEF)), "the clone did not exclude its processor");

        // And it is still one-shot afterwards.
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        clone.initialize(address(fakeToken), TREASURY, 0);

        // The clone is also USABLE, not merely configured: the constructor now
        // runs on the implementation and a guard slot it left in the wrong state
        // would brick every `nonReentrant` path on every clone silently.
        vm.prank(address(fakeToken));
        clone.setShare(ATTACKER, 1_000e18);
        vm.deal(address(this), 1e18);
        clone.deposit{value: 1e18}();
        // Approximate because the X128 step truncates by a wei that deliberately
        // stays in the contract, not because the amount is in doubt: the
        // property under test is that the call went through at all.
        vm.prank(ATTACKER);
        assertApproxEqAbs(clone.withdrawDividends(), 1e18, 2, "the clone's guarded paths are stuck");
    }

    // ------------------------------------------------------------ the drain --

    /// @notice The drain that the constructor closed, run in full against the
    ///         locked implementation and getting nothing.
    ///
    /// @dev THE ATTACK IS UNCHANGED FROM THE VERSION THAT WORKED, and that is
    ///      the point of keeping it rather than deleting it. The chain was:
    ///      `uniswapV3SwapCallback` authorises on
    ///      `IArgusTaxToken(token).mainPool()` (`src/ArgusTaxProcessor.sol:489`),
    ///      `token` on an unclaimed implementation is whatever the attacker
    ///      wrote, and the callback then pays `msg.sender` an amount the attacker
    ///      also chose out of a native balance that on Arc IS the USDC balance.
    ///      Measured before the fix: $5,000 of stray native left the
    ///      implementation in one call.
    ///
    ///      Both halves are asserted. Step 1 now reverts, and step 2 is run
    ///      ANYWAY - because "initialize reverted" would still leave the money
    ///      exposed if some other write could reach `token`. It cannot: `token`
    ///      is the zero address, so the callback's own authorisation read has
    ///      nothing to call and the attempt dies there.
    function test_lockedProcessorImplementationKeepsStrayNative() public {
        uint256 stray = 5_000e18; // $5,000 of Arc native, i.e. 5_000e6 in the 6dp view
        vm.deal(address(processorImpl), stray);

        AttackerToken fakeToken = new AttackerToken();
        AttackerPool fakePool = new AttackerPool();
        fakeToken.setMainPool(address(fakePool));

        // 1. claim the implementation, pointing `token` at a contract we own
        vm.prank(ATTACKER);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        processorImpl.initialize(address(fakeToken), address(0xBEEF), ATTACKER, 0, _cfg());

        assertEq(ATTACKER.balance, 0, "attacker starts empty");

        // 2. call the swap callback from the address the attacker WANTED `token`
        //    to name as the pool, asking for the whole balance in 6dp units
        vm.prank(ATTACKER);
        vm.expectRevert();
        fakePool.drain(address(processorImpl), int256(stray / 1e12), payable(ATTACKER));

        assertEq(address(processorImpl).balance, stray, "implementation lost native");
        assertEq(ATTACKER.balance, 0, "attacker took something");
    }

    /// @notice The tracker attack, run in full against the locked implementation
    ///         and getting nothing - including the step that used to work.
    ///
    /// @dev THE ATTACK IS UNCHANGED FROM THE VERSION THAT RAN, and kept for the
    ///      same reason the processor's is. It used to be a POSITIVE test: the
    ///      claim succeeded, the attacker set themselves a share, deposited, and
    ///      recovered exactly their own deposit and not one wei of the stray
    ///      balance. That result was the argument for leaving the tracker
    ///      unlocked, and it is precisely why the test has to be re-run rather
    ///      than deleted - the lock must not be justified by an outcome nobody
    ///      re-measured.
    ///
    ///      Every step is now run anyway, because "initialize reverted" would
    ///      still leave the balance exposed if any other write could reach
    ///      `token`. It cannot: `token` is the zero address, so {setShare}
    ///      authorises against nobody and the attacker cannot give themselves a
    ///      share. `deposit` stays permissionless and still accepts their money -
    ///      it is a donation to a tracker with no eligible holder and no way to
    ///      ever acquire one, so the attacker loses it, which is a strictly worse
    ///      outcome for them than before the lock.
    function test_lockedTrackerImplementationKeepsStrayNative() public {
        uint256 stray = 1_000e18;
        vm.deal(address(trackerImpl), stray);

        AttackerToken fakeToken = new AttackerToken();

        // 1. claim the implementation, pointing `token` at a contract we own
        //    (not ATTACKER as the processor: `initialize` permanently excludes
        //    that address from earning, which would make this pass for the wrong
        //    reason if the claim ever succeeded again)
        vm.prank(ATTACKER);
        vm.expectRevert(ArgusErrors.AlreadyInitialized.selector);
        trackerImpl.initialize(address(fakeToken), address(0xBEEF), 0);

        // 2. mint ourselves a share off the `token` pointer we wanted to own
        vm.prank(address(fakeToken));
        vm.expectRevert(ArgusErrors.OnlyToken.selector);
        trackerImpl.setShare(ATTACKER, 1e18);

        // 3. fund the accumulator and claim against that share
        vm.deal(ATTACKER, 1e18);
        vm.prank(ATTACKER);
        trackerImpl.deposit{value: 1e18}();

        vm.prank(ATTACKER);
        vm.expectRevert(ArgusDividendTracker.NothingToClaim.selector);
        trackerImpl.claim(ATTACKER);

        assertEq(address(trackerImpl).balance, stray + 1e18, "implementation lost native");
        assertEq(ATTACKER.balance, 0, "attacker took something");
        assertEq(trackerImpl.totalShares(), 0, "the attacker got a share anyway");
    }
}
