// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {ArgusV4Portal6, V4HookedLaunchParams} from "../../src/ArgusV4Portal6.sol";
import {
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView,
    V4SwapParams,
    V4TokenMeta
} from "../../src/ArgusV4Portal.sol";
import {V4PoolKey} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4DevBuyERC20} from "../../src/libraries/ArgusV4DevBuyERC20.sol";

/*//////////////////////////////////////////////////////////////////////////

    SPEC_PORTAL6_ADMISSION.md, driven - the quote-token allowlist ruling.

      PART A - a REAL {ArgusV4Portal6}, built with the same code-bearing
               stubs `HookedPortalUnlockSurface.t.sol` uses for Portal #5.
               The allowlist (queue / execute / cancel / revoke, the default
               quote, G1 at queue, execute and launch), the two-step timelock
               raise, and the hook-blob screen and bound. No launch here
               reaches a pool: each reverts at or before `_deployHook`, the
               deepest point the stubs support and the deepest these tests
               need.

      PART B - {ArgusV4DevBuyERC20-devBuy}'s fee-on-transfer probe, called
               directly (it is an external library function; the pull and
               the probe both run before anything touches a PoolManager).

    The two-class build's GuardsLib suite (G2-G6) is gone with the guards.
//////////////////////////////////////////////////////////////////////////*/

// ------------------------------------------------------------- the doubles --

/// @notice A mintable ERC-20 whose `decimals()` can change after deployment,
///         so G1 can be shown to re-run against a token that passed it once.
contract MockQuote is ERC20 {
    uint8 private dec;

    constructor(string memory name_, uint8 dec_) ERC20(name_, "MQ") {
        dec = dec_;
    }

    function decimals() public view override returns (uint8) {
        return dec;
    }

    function setDecimals(uint8 dec_) external {
        dec = dec_;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice Charges a flat 10% on every transfer/transferFrom - the shape
///         {ArgusV4DevBuyERC20-FeeOnTransferQuote} exists to catch.
contract FeeOnTransferQuote is ERC20 {
    constructor() ERC20("Fee", "FEE") {}

    function decimals() public pure override returns (uint8) {
        return 18;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 10;
            super._update(from, address(0xdEaD), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

/// @notice A code-bearing stand-in for `tokenImpl`/`lockerImpl`/
///         `splitterImpl` at construction - the shape `ImplStub` in
///         `HookedPortalUnlockSurface.t.sol` uses for Portal #5. It has no
///         `decimals()`, which makes it G1's "code but not a token" case too.
contract ImplStub {
    address public defaultQuote;

    constructor(address defaultQuote_) {
        defaultQuote = defaultQuote_;
    }

    function quoteAsset() external view returns (address) {
        return defaultQuote;
    }
}

/// @notice A StateView pointed at one PoolManager - the one cross-check
///         Portal #6's constructor makes of it.
contract PointedStateView is IV4StateView {
    address public immutable pm;

    constructor(address pm_) {
        pm = pm_;
    }

    function poolManager() external view returns (address) {
        return pm;
    }

    function getSlot0(bytes32) external pure returns (uint160, int24, uint24, uint24) {
        return (0, 0, 0, 0);
    }

    function getLiquidity(bytes32) external pure returns (uint128) {
        return 0;
    }
}

interface IUnlockCallback {
    function unlockCallback(bytes calldata data) external returns (bytes memory);
}

/// @notice Answers `unlock` by calling back into whichever caller invoked
///         it, and reports whatever delta the test set - enough to drive
///         {ArgusV4DevBuyERC20-devBuy} past its fee-on-transfer probe and into
///         a real `unlockCallback` round trip without a full v4 pool.
contract AnsweringPoolManager6 is IV4PoolManager {
    int256 public delta;

    function setDelta(int128 amount0, int128 amount1) external {
        delta = (int256(amount0) << 128) | int256(uint256(uint128(amount1)));
    }

    function initialize(V4PoolKey memory, uint160) external pure returns (int24) {
        return 0;
    }

    function unlock(bytes calldata data) external returns (bytes memory) {
        return IUnlockCallback(msg.sender).unlockCallback(data);
    }

    function swap(V4PoolKey memory, V4SwapParams memory, bytes calldata) external view returns (int256) {
        return delta;
    }

    function sync(address) external {}

    function settle() external payable returns (uint256) {
        return 0;
    }

    function take(address, address, uint256) external {}
}

// ------------------------------------------------------------------ Part A --

contract Portal6QuoteAllowlistTest is Test {
    ArgusV4Portal6 internal portal;
    AnsweringPoolManager6 internal pm;
    ImplStub internal tokenImpl;
    ImplStub internal stub;
    MockQuote internal usdc; // the default quote
    MockQuote internal other; // a second quote, passes G1, not approved

    address internal admin = address(0xADAA1);
    address internal creator = address(0xC2EA704);
    address internal stranger = address(0xBEEF);

    uint32 internal constant DELAY = 4 hours;
    bytes32 internal constant SALT = bytes32(uint256(1));
    bytes32 internal constant HOOK_SALT = bytes32(uint256(2));

    /// @dev PUSH1 0, PUSH1 0, RETURN: init code that deploys an EMPTY runtime
    ///      without beginning with STOP, so it clears the queue-time screen and
    ///      only the post-deploy code check can refuse it.
    bytes internal constant EMPTY_RUNTIME = hex"60006000f3";

    function setUp() public {
        usdc = new MockQuote("USDC", 6);
        other = new MockQuote("OTHER", 18);
        tokenImpl = new ImplStub(address(usdc));
        stub = new ImplStub(address(0));
        pm = new AnsweringPoolManager6();
        portal = _deploy();
    }

    function _deploy() internal returns (ArgusV4Portal6) {
        return new ArgusV4Portal6(
            IV4PoolManager(address(pm)),
            IV4PositionManagerPad(address(0xB0DE)),
            IV4StateView(address(new PointedStateView(address(pm)))),
            address(tokenImpl),
            address(stub),
            address(stub),
            address(usdc),
            address(0x7EA5),
            1_000,
            10_000,
            admin
        );
    }

    function _approve(address q) internal {
        vm.prank(admin);
        uint64 eta = portal.queueQuoteApproval(q);
        vm.warp(eta);
        vm.prank(admin);
        portal.executeQuoteApproval(q);
    }

    /// @dev Valid in every field `launch` checks before admission, so the
    ///      first refusal a test sees is the one it is about.
    function _params(address q) internal pure returns (V4HookedLaunchParams memory) {
        return V4HookedLaunchParams({
            name: "T",
            symbol: "T",
            totalSupply: 1e27,
            startFdvUsdc6: 2_500e6,
            bondFdvUsdc6: 50_000e6,
            buyTaxBps: 100,
            sellTaxBps: 100,
            creatorBps: 10_000,
            burnBps: 0,
            dividendBps: 0,
            liquidityBps: 0,
            devBuyQuote: 0,
            quoteAsset: q
        });
    }

    function _launch(address from, address q) internal {
        V4TokenMeta memory meta;
        vm.prank(from);
        portal.launch(_params(q), meta, SALT, HOOK_SALT);
    }

    // ---- the default quote ------------------------------------------------

    function test_defaultQuote_approvedAtDeploy_andLogged() public {
        assertTrue(portal.quoteApproved(address(usdc)));
        assertEq(portal.quoteApprovalEta(address(usdc)), 0);

        vm.recordLogs();
        ArgusV4Portal6 fresh = _deploy();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool seen;
        for (uint256 i; i < logs.length; ++i) {
            if (
                logs[i].emitter == address(fresh)
                    && logs[i].topics[0] == ArgusV4Portal6.QuoteApproved.selector
                    && logs[i].topics[1] == bytes32(uint256(uint160(address(usdc))))
            ) seen = true;
        }
        assertTrue(seen, "the constructor did not log the default approval");
    }

    function test_defaultQuote_cannotBeRevoked() public {
        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal6.DefaultQuoteNotRevocable.selector);
        portal.revokeQuote(address(usdc));
        assertTrue(portal.quoteApproved(address(usdc)));
    }

    // ---- launch refuses an unapproved quote, whoever calls ---------------------

    function test_unapprovedQuote_launchReverts_forCreatorAndAdmin() public {
        vm.expectRevert(ArgusV4Portal6.QuoteNotApproved.selector);
        _launch(creator, address(other));

        vm.expectRevert(ArgusV4Portal6.QuoteNotApproved.selector);
        _launch(admin, address(other));
    }

    /// @notice The control that gives the refusal above its meaning: the SAME
    ///         launch, once `other` is approved, gets past admission and runs
    ///         into the stubs at the hook CREATE2 (the audited hook refuses an
    ///         unmined address, so {HookDeployFailed}). Approval, and nothing
    ///         else, moved it.
    function test_approvedQuote_launchPassesAdmission() public {
        _approve(address(other));
        vm.expectRevert(ArgusV4Portal6.HookDeployFailed.selector);
        _launch(creator, address(other));
    }

    // ---- queue / execute / cancel ------------------------------------------

    function test_queue_thenExecuteBeforeEtaReverts_afterEtaSucceeds() public {
        uint64 want = uint64(block.timestamp + DELAY);

        vm.expectEmit(true, false, false, true, address(portal));
        emit ArgusV4Portal6.QuoteApprovalQueued(address(other), want);
        vm.prank(admin);
        uint64 eta = portal.queueQuoteApproval(address(other));

        assertEq(eta, want);
        assertEq(portal.quoteApprovalEta(address(other)), eta);
        assertFalse(portal.quoteApproved(address(other)));

        vm.warp(eta - 1);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ArgusV4Portal6.TimelockNotElapsed.selector, eta));
        portal.executeQuoteApproval(address(other));

        vm.warp(eta);
        vm.expectEmit(true, false, false, false, address(portal));
        emit ArgusV4Portal6.QuoteApproved(address(other));
        vm.prank(admin);
        portal.executeQuoteApproval(address(other));

        assertTrue(portal.quoteApproved(address(other)));
        assertEq(portal.quoteApprovalEta(address(other)), 0);

        // One-shot: executing consumed the entry.
        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal6.NotQueued.selector);
        portal.executeQuoteApproval(address(other));
    }

    function test_queue_alreadyApprovedIsRefused() public {
        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal6.QuoteAlreadyApproved.selector);
        portal.queueQuoteApproval(address(usdc));
    }

    function test_cancel_withdrawsTheQueuedApproval() public {
        vm.prank(admin);
        uint64 eta = portal.queueQuoteApproval(address(other));

        vm.expectEmit(true, false, false, false, address(portal));
        emit ArgusV4Portal6.QuoteApprovalCancelled(address(other));
        vm.prank(admin);
        portal.cancelQuoteApproval(address(other));
        assertEq(portal.quoteApprovalEta(address(other)), 0);

        vm.warp(eta);
        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal6.NotQueued.selector);
        portal.executeQuoteApproval(address(other));
        assertFalse(portal.quoteApproved(address(other)));

        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal6.NotQueued.selector);
        portal.cancelQuoteApproval(address(other));
    }

    /// @notice "If it is raised, approvals slow with it": the eta reads the
    ///         live {timelockDelay}, the same one the pointers use.
    function test_approvalEta_followsARaisedTimelock() public {
        vm.prank(admin);
        uint64 raiseEta = portal.queueTimelockDelay(8 hours);
        vm.warp(raiseEta);
        vm.prank(admin);
        portal.executeTimelockDelay(8 hours);

        vm.prank(admin);
        uint64 eta = portal.queueQuoteApproval(address(other));
        assertEq(eta, block.timestamp + 8 hours);
    }

    // ---- revoke --------------------------------------------------------------

    function test_revoke_isInstant() public {
        _approve(address(other));

        vm.expectEmit(true, false, false, false, address(portal));
        emit ArgusV4Portal6.QuoteRevoked(address(other));
        vm.prank(admin);
        portal.revokeQuote(address(other));

        // Same block: no warp, no queue.
        assertFalse(portal.quoteApproved(address(other)));
        vm.expectRevert(ArgusV4Portal6.QuoteNotApproved.selector);
        _launch(creator, address(other));

        // Not idempotent: a no-op revoke would log a change that did not happen.
        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal6.QuoteNotApproved.selector);
        portal.revokeQuote(address(other));
    }

    function test_reapprovalAfterRevoke_waitsTheTimelockAgain() public {
        _approve(address(other));
        vm.prank(admin);
        portal.revokeQuote(address(other));

        vm.prank(admin);
        uint64 eta = portal.queueQuoteApproval(address(other));
        assertEq(eta, block.timestamp + DELAY);
        assertFalse(portal.quoteApproved(address(other)));
    }

    // ---- G1, at queue, at execute, at launch -----------------------------------

    function test_G1_refusedAtQueue() public {
        MockQuote wide = new MockQuote("WIDE", 19);

        vm.startPrank(admin);
        vm.expectRevert(ArgusV4Portal6.QuoteShape.selector);
        portal.queueQuoteApproval(address(0xC0DE1E55)); // no code

        vm.expectRevert(ArgusV4Portal6.QuoteShape.selector);
        portal.queueQuoteApproval(address(stub)); // code, no `decimals()`

        vm.expectRevert(ArgusV4Portal6.QuoteShape.selector);
        portal.queueQuoteApproval(address(wide)); // 19 decimals

        // Control: 18 is the bound, inclusive.
        portal.queueQuoteApproval(address(other));
        vm.stopPrank();
    }

    function test_G1_reRunAtExecute() public {
        vm.prank(admin);
        uint64 eta = portal.queueQuoteApproval(address(other));
        other.setDecimals(19);
        vm.warp(eta);

        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal6.QuoteShape.selector);
        portal.executeQuoteApproval(address(other));
        assertFalse(portal.quoteApproved(address(other)));
    }

    function test_G1_reRunAtLaunch() public {
        _approve(address(other));
        other.setDecimals(19);

        vm.expectRevert(ArgusV4Portal6.QuoteShape.selector);
        _launch(creator, address(other));
    }

    // ---- every admin function is admin-only -------------------------------------

    /// @dev All eleven state-changing admin entry points: the seven this
    ///      round added and the four pointer functions it kept.
    function test_everyAdminFunction_isOnlyAdmin() public {
        vm.startPrank(stranger);

        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.queueQuoteApproval(address(other));
        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.executeQuoteApproval(address(other));
        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.cancelQuoteApproval(address(other));
        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.revokeQuote(address(other));

        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.queueTimelockDelay(8 hours);
        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.executeTimelockDelay(8 hours);
        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.cancelTimelockDelay();

        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.queuePointer(ArgusV4Portal6.Pointer.LOCKER_IMPL, address(tokenImpl));
        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.executePointer(ArgusV4Portal6.Pointer.LOCKER_IMPL, address(tokenImpl));
        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.cancelPointer(ArgusV4Portal6.Pointer.LOCKER_IMPL, address(tokenImpl));
        vm.expectRevert(ArgusV4Portal6.NotAdmin.selector);
        portal.queueHookCode(EMPTY_RUNTIME);

        vm.stopPrank();
    }

    // ---- carryover 1: the timelock raise is queued, cancellable, never instant --

    function test_raise_isQueuedNotInstant() public {
        uint64 want = uint64(block.timestamp + DELAY);

        vm.expectEmit(false, false, false, true, address(portal));
        emit ArgusV4Portal6.TimelockDelayQueued(DELAY, 8 hours, want);
        vm.prank(admin);
        uint64 eta = portal.queueTimelockDelay(8 hours);

        // Behind the CURRENT delay, and nothing has moved yet.
        assertEq(eta, want);
        assertEq(portal.timelockDelay(), DELAY);
        (uint32 pending, uint64 pendingEta) = portal.pendingTimelockDelay();
        assertEq(pending, 8 hours);
        assertEq(pendingEta, eta);

        vm.warp(eta - 1);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ArgusV4Portal6.TimelockNotElapsed.selector, eta));
        portal.executeTimelockDelay(8 hours);

        vm.warp(eta);
        vm.expectEmit(false, false, false, true, address(portal));
        emit ArgusV4Portal6.TimelockDelayRaised(DELAY, 8 hours);
        vm.prank(admin);
        portal.executeTimelockDelay(8 hours);

        assertEq(portal.timelockDelay(), 8 hours);
        (pending, pendingEta) = portal.pendingTimelockDelay();
        assertEq(pending, 0);
        assertEq(pendingEta, 0);
    }

    /// @notice The carryover's primitive: one hostile call to thirty days. It
    ///         is now a queued value the honest admin can withdraw.
    function test_raise_hostileRaiseIsCancellable() public {
        vm.prank(admin);
        uint64 eta = portal.queueTimelockDelay(30 days);

        vm.expectEmit(false, false, false, true, address(portal));
        emit ArgusV4Portal6.TimelockDelayCancelled(30 days);
        vm.prank(admin);
        portal.cancelTimelockDelay();

        vm.warp(eta);
        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal6.NotQueued.selector);
        portal.executeTimelockDelay(30 days);
        assertEq(portal.timelockDelay(), DELAY);

        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal6.NotQueued.selector);
        portal.cancelTimelockDelay();
    }

    function test_raise_overwriteRestartsTheClock() public {
        vm.prank(admin);
        uint64 first = portal.queueTimelockDelay(30 days);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(admin);
        uint64 second = portal.queueTimelockDelay(5 hours);

        assertEq(second, block.timestamp + DELAY);
        assertGt(second, first);

        vm.warp(first);
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(ArgusV4Portal6.TimelockNotElapsed.selector, second));
        portal.executeTimelockDelay(5 hours);

        (uint32 pending,) = portal.pendingTimelockDelay();
        assertEq(pending, 5 hours);
    }

    function test_raise_executeMustNameThePendingValue() public {
        vm.prank(admin);
        uint64 eta = portal.queueTimelockDelay(8 hours);
        vm.warp(eta);
        vm.prank(admin);
        vm.expectRevert(ArgusV4Portal6.DelayNotRaised.selector);
        portal.executeTimelockDelay(12 hours);
    }

    function test_raise_bounds() public {
        vm.startPrank(admin);
        vm.expectRevert(ArgusV4Portal6.DelayNotRaised.selector);
        portal.queueTimelockDelay(DELAY);
        vm.expectRevert(ArgusV4Portal6.DelayNotRaised.selector);
        portal.queueTimelockDelay(DELAY - 1);
        vm.expectRevert(ArgusV4Portal6.DelayAboveCeiling.selector);
        portal.queueTimelockDelay(30 days + 1);
        vm.stopPrank();
    }

    /// @notice DELETED, not deprecated: the one-call ratchet has no selector.
    function test_raise_oneCallFormIsGone() public {
        vm.prank(admin);
        (bool ok,) =
            address(portal).call(abi.encodeWithSignature("raiseTimelockDelay(uint32)", uint32(8 hours)));
        assertFalse(ok);
        assertEq(portal.timelockDelay(), DELAY);
    }

    // ---- carryover 2: the hook blob, screened at the queue, bounded after CREATE2 --

    function test_queueHookCode_refusesEmptyAndStopFirstBlobs() public {
        vm.startPrank(admin);
        vm.expectRevert(ArgusV4Portal6.InvalidConfig.selector);
        portal.queueHookCode(hex"");

        // The one-byte blob the carryover measured installing: a lone STOP.
        vm.expectRevert(ArgusV4Portal6.InvalidConfig.selector);
        portal.queueHookCode(hex"00");

        // Anything that STARTS with STOP halts before it can return code.
        vm.expectRevert(ArgusV4Portal6.InvalidConfig.selector);
        portal.queueHookCode(bytes.concat(hex"00", EMPTY_RUNTIME));
        vm.stopPrank();
    }

    /// @notice THE BOUND. A blob that deploys an empty runtime WITHOUT starting
    ///         with STOP clears the queue screen and installs; the first launch
    ///         built from it is refused by the post-deploy code check, naming
    ///         the codeless hook, before any locker, token or pool exists.
    function test_hookThatDeploysEmpty_isRefusedAfterTheCreate2() public {
        // Control, on the constructor's audited blob: the real hook refuses an
        // unmined address, so the launch dies INSIDE the CREATE2 instead.
        vm.expectRevert(ArgusV4Portal6.HookDeployFailed.selector);
        _launch(creator, address(usdc));

        vm.prank(admin);
        (address store, uint64 eta) = portal.queueHookCode(EMPTY_RUNTIME);
        vm.warp(eta);
        vm.prank(admin);
        portal.executePointer(ArgusV4Portal6.Pointer.HOOK_STORE, store);

        (address hook,,) = portal.predictHook(creator, SALT, HOOK_SALT, 100, 100, address(usdc));
        vm.expectRevert(abi.encodeWithSelector(ArgusV4Portal6.HookHasNoCode.selector, hook));
        _launch(creator, address(usdc));
    }
}

// ------------------------------------------------------------------ Part B --

/// @notice {ArgusV4DevBuyERC20-devBuy}'s fee-on-transfer probe. Called
///         directly - it is `external`, so this test contract's own call
///         delegatecalls into the library exactly as `ArgusV4Portal6-launch`
///         does, and `address(this)` inside `devBuy` is THIS test contract.
///
/// @dev 🔴 `vm.prank` DOES NOT REACH `msg.sender` INSIDE A DELEGATECALLED
///      LIBRARY, AND THAT IS WHY THE FIRST DRAFT OF THIS FILE FAILED BOTH
///      TESTS HERE WITH `ERC20InsufficientAllowance` FOR FOUNDRY'S OWN
///      DEFAULT SENDER. DELEGATECALL does not open a new call frame with a
///      settable caller - the delegatecalled code inherits whatever
///      `msg.sender` the CURRENT execution already has, which is fixed for
///      the whole test function (whoever forge invoked it as) and is NOT
///      the target of a `vm.prank` aimed at the delegatecall instruction
///      itself. So `payer` below is captured as `msg.sender` AT THE TOP OF
///      THE TEST FUNCTION - the one identity `devBuy`'s pull will actually
///      see - and every mint/approve is done AS that address via `vm.prank`
///      on the plain (non-delegatecall) calls that reach `quote` directly,
///      never on the call to `devBuy` itself.
contract DevBuyERC20FeeOnTransferTest is Test, IUnlockCallback {
    address internal token; // the LAUNCHED token side - not exercised by the probe itself
    AnsweringPoolManager6 internal pm;
    PointedStateView internal stateView;

    function setUp() public {
        pm = new AnsweringPoolManager6();
        stateView = new PointedStateView(address(pm));
        token = address(new MockQuote("TOK", 18));
        MockQuote(token).mint(address(this), 100); // so the credit leg has something to hand out
    }

    /// @dev Stands in for {ArgusV4Portal6-unlockCallback} - this test IS the
    ///      "Portal" {AnsweringPoolManager6} calls back, so it forwards to
    ///      the same library function the real one does.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        return
            ArgusV4DevBuyERC20.unlockBody(data, IV4PoolManager(address(pm)), IV4StateView(address(stateView)));
    }

    /// @notice THE POSITIVE CONTROL. An ordinary, lossless ERC-20 pull
    ///         reaches the real `unlock` round trip and returns cleanly -
    ///         proving the probe does not fire on the common case before it
    ///         is asked to fire on the fee-charging one below.
    ///
    /// @dev `unlockBody` orders the pool key by raw address value
    ///      (`tokenIsToken0 = uint160(token) < uint160(quote)`), which is NOT
    ///      knowable before `quote` is deployed - so the delta this mock
    ///      hands back is assembled AFTER both addresses exist, with the
    ///      credit/debit legs placed on whichever side `token`/`quote`
    ///      actually sort to, rather than assumed.
    function test_control_ordinaryQuote_devBuyCompletes() public {
        address payer = msg.sender;
        MockQuote quote = new MockQuote("Q", 18);
        bool tokenIsToken0 = uint160(token) < uint160(address(quote));
        // tokenDelta (the credit `take()` pays out) is POSITIVE; quoteDelta
        // (what `owed = -quoteDelta` settles) is NEGATIVE. Which slot each
        // lands in depends on which currency sorts first.
        pm.setDelta(tokenIsToken0 ? int128(100) : int128(-1000), tokenIsToken0 ? int128(-1000) : int128(100));

        quote.mint(payer, 1_000e18);
        vm.prank(payer);
        quote.approve(address(this), 1_000e18);

        ArgusV4DevBuyERC20.devBuy(
            token, address(0xB00C), 1_000_000e18, IV4PoolManager(address(pm)), 10_000, address(quote), 1_000
        );

        assertEq(quote.balanceOf(payer), 1_000e18 - 1_000);
    }

    function test_feeOnTransferQuote_reverts() public {
        address payer = msg.sender;
        FeeOnTransferQuote quote = new FeeOnTransferQuote();
        quote.mint(payer, 1_000e18);
        vm.prank(payer);
        quote.approve(address(this), 1_000e18);

        vm.expectRevert(ArgusV4DevBuyERC20.FeeOnTransferQuote.selector);
        ArgusV4DevBuyERC20.devBuy(
            token, address(0xB00C), 1_000_000e18, IV4PoolManager(address(pm)), 10_000, address(quote), 1_000
        );
    }
}
