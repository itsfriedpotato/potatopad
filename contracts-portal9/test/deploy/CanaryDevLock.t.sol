// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm, VmSafe} from "forge-std/Vm.sol";
import {ArgusV6VestingVault} from "../../src/ArgusV6VestingVault.sol";
import {IArgusV6VestingVault} from "../../src/interfaces/IArgusV6VestingVault.sol";
import {Portal9Canary} from "../../script/CanaryPortal9.s.sol";
import {Portal9Line} from "../../script/Portal9DeployBase.sol";
import {ArgusV6Portal} from "../../src/ArgusV6Portal.sol";
import {LaunchRecord} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";

/// @dev Re-audit RA-T-5: the launch's hook as `_devLockOf` reads it (its `checkpoint().launchBlock` and `launchedAt()`).
contract DevLockHookView {
    uint256 public immutable launchBlock;
    uint40 public immutable launchedAt;

    constructor(uint256 b, uint40 at) {
        (launchBlock, launchedAt) = (b, at);
    }

    function checkpoint() external view returns (int24, int24, uint256, uint256) {
        return (0, 0, 0, launchBlock);
    }
}

/// @dev The canary script's dev-lock rule, exposed (audit round 2 R2-T-2).
contract CanaryDevLockHarness is Portal9Canary {
    function devLockIn(
        address vault,
        address portal,
        address beneficiary,
        address token,
        uint256 launchedAt,
        Vm.EthGetLogs[] memory launchLogs
    ) external view returns (uint256 id, IArgusV6VestingVault.Lock memory k) {
        return _devLockIn(vault, portal, beneficiary, token, launchedAt, launchLogs);
    }

    function otherLocksOf(address vault, address beneficiary, address token, uint256 devLockId)
        external
        view
        returns (uint256)
    {
        return _otherLocksOf(vault, beneficiary, token, devLockId);
    }

    // ---- re-audit RA-T-5: `_devLockOf`'s RPC half, with the launch block's logs answered from a recording ----
    Vm.EthGetLogs[] internal _answer;
    uint256 internal _block;
    address internal _emitter;

    function answerLogs(uint256 b, address emitter, Vm.EthGetLogs[] memory logs) external {
        (_block, _emitter) = (b, emitter);
        delete _answer;
        for (uint256 i; i < logs.length; ++i) {
            _answer.push(logs[i]);
        }
    }

    /// @dev What `eth_getLogs(b, b, emitter)` returns: the recording for the launch block and the vault, nothing else.
    function _blockLogs(uint256 b, address emitter) internal view override returns (Vm.EthGetLogs[] memory none) {
        if (b == _block && emitter == _emitter) return _answer;
        return none;
    }

    function devLockOf(Portal9Line memory l, ArgusV6Portal portal, address beneficiary, address token)
        external
        view
        returns (uint256 id, IArgusV6VestingVault.Lock memory k)
    {
        return _devLockOf(l, portal, beneficiary, token);
    }
}

/// @notice Audit round 2 R2-T-2: `CanaryPortal9Status` (runbook 12.6 / 12.10) selects the EURC canary's dev lock by
///         depositor = the Portal in the launch block's `Locked` logs, plus the canary's schedule; never by counting
///         the locks of the token for the Safe. A stranger holding 1 raw unit of the canary token and locking it for
///         the Safe changes nothing (the finding's proof shape, `test_R2_T_2_strangerLockAfterTheDevLockChangesNothing`).
///         The vault is the real `ArgusV6VestingVault`; the logs are the vault's own, recorded (`vm.getRecordedLogs`)
///         and passed as `vm.eth_getLogs` would return them for the launch block.
contract CanaryDevLockTest is Test {
    address constant SAFE = address(0x5AFE);
    address constant PORTAL = address(0x9047A1);
    address constant STRANGER = address(0xBAD);
    uint256 constant LAUNCH_AT = 1_000_000;
    uint256 constant LOCKED = 5e23;
    string constant NOT_ONE =
        "Portal9 canary: the launch block does not hold exactly one Portal-deposited lock of the dev-lock canary for the Safe";
    string constant NOT_SCHEDULE = "Portal9 canary: the dev-lock canary's lock is not the canary's schedule";

    ArgusV6VestingVault vault;
    MockERC20D canary;
    CanaryDevLockHarness h;
    Vm.EthGetLogs[] launchLogs;

    function setUp() public {
        vm.warp(LAUNCH_AT);
        vault = new ArgusV6VestingVault(SAFE);
        canary = new MockERC20D("EURC canary", "CAN", 18); // stands in for the EURC canary launch token
        canary.mint(PORTAL, 1e24);
        canary.mint(STRANGER, 1e24); // bought from the public pool (trading is open; only `launch` is paused)
        vm.prank(PORTAL);
        canary.approve(address(vault), type(uint256).max);
        vm.prank(STRANGER);
        canary.approve(address(vault), type(uint256).max);
        h = new CanaryDevLockHarness();
        vm.recordLogs();
    }

    /// @dev One `lock` from `who`, its logs appended as the launch block's `eth_getLogs` answer would carry them.
    function _lock(address who, uint256 amount, uint32 firstAfter, uint32 interval, uint16 count)
        internal
        returns (uint256 id)
    {
        vm.prank(who);
        id = vault.lock(address(canary), amount, SAFE, firstAfter, interval, count);
        _keep(vm.getRecordedLogs());
    }

    function _keep(Vm.Log[] memory got) internal {
        for (uint256 i; i < got.length; ++i) {
            launchLogs.push(
                VmSafe.EthGetLogs({
                    emitter: got[i].emitter,
                    topics: got[i].topics,
                    data: got[i].data,
                    blockHash: bytes32(uint256(1)),
                    blockNumber: uint64(block.number),
                    transactionHash: bytes32(uint256(2)),
                    transactionIndex: 0,
                    logIndex: launchLogs.length,
                    removed: false
                })
            );
        }
    }

    function _devLock() internal returns (uint256) {
        return _lock(PORTAL, LOCKED, 1 days, 1 days, 7); // the canary's DevLock(5,000, 1 day, 1 day, 7)
    }

    function _select() internal view returns (uint256 id) {
        (id,) = h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT, launchLogs);
    }

    /// @dev The finding's proof: the Portal's dev lock, then a stranger's 1 raw unit of the canary token for the Safe.
    ///      Before R2-T-2 the second `lock` made `_devLockOf` revert forever (it counted every lock of the token).
    function test_R2_T_2_strangerLockAfterTheDevLockChangesNothing() public {
        uint256 dev = _devLock();
        assertEq(_select(), dev, "before: the dev lock");
        _lock(STRANGER, 1, 7 days, 0, 1);
        (uint256 id, IArgusV6VestingVault.Lock memory k) =
            h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT, launchLogs);
        assertEq(id, dev, "after: still the dev lock");
        assertEq(uint256(k.amount), LOCKED);
        assertEq(h.otherLocksOf(address(vault), SAFE, address(canary), id), 1, "the planted lock is counted, ignored");
        (,, uint256 total) = vault.locksOf(SAFE, 0, 10);
        assertEq(total, 2, "the vault lists both for the Safe");
    }

    /// @dev A stranger's lock in the launch block itself, with the canary's exact schedule and amount, before and
    ///      after the dev lock: only the depositor tells them apart, and it is what the rule reads.
    function test_R2_T_2_aPerfectForgeryInTheSameBlockChangesNothing() public {
        _lock(STRANGER, LOCKED, 1 days, 1 days, 7);
        uint256 dev = _devLock();
        _lock(STRANGER, LOCKED, 1 days, 1 days, 7);
        assertEq(dev, 2, "the dev lock is not the first lock of the token for the Safe");
        assertEq(_select(), dev);
        assertEq(h.otherLocksOf(address(vault), SAFE, address(canary), dev), 2);
    }

    /// @dev Many planted locks of the token for the Safe (pages of 200 in `_otherLocksOf`).
    function test_R2_T_2_manyPlantedLocksChangeNothing() public {
        uint256 dev = _devLock();
        for (uint256 i; i < 205; ++i) {
            vm.prank(STRANGER);
            vault.lock(address(canary), 1, SAFE, 7 days, 0, 1);
        }
        _keep(vm.getRecordedLogs());
        assertEq(_select(), dev);
        assertEq(h.otherLocksOf(address(vault), SAFE, address(canary), dev), 205);
    }

    /// @dev Two Portal-deposited locks of the canary token for the Safe: a refusal (the Portal makes one per launch).
    function test_R2_T_2_twoPortalDepositedLocksAreRefused() public {
        _devLock();
        _devLock();
        vm.expectRevert(bytes(NOT_ONE));
        h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT, launchLogs);
    }

    /// @dev No Portal-deposited lock (only a stranger's, with the canary's schedule): a refusal.
    function test_R2_T_2_noPortalDepositedLockIsRefused() public {
        _lock(STRANGER, LOCKED, 1 days, 1 days, 7);
        vm.expectRevert(bytes(NOT_ONE));
        h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT, launchLogs);
    }

    /// @dev A Portal-deposited lock with another schedule, or made at another time than the launch: a refusal.
    function test_R2_T_2_thePortalLockMustCarryTheCanarySchedule() public {
        uint256 snap = vm.snapshotState();
        uint32[3][4] memory bad = [
            [uint32(2 days), uint32(1 days), uint32(7)], // first tranche
            [uint32(1 days), uint32(2 days), uint32(7)], // interval
            [uint32(1 days), uint32(1 days), uint32(8)], // count
            [uint32(7 days), uint32(0), uint32(1)] // type (a)
        ];
        for (uint256 i; i < bad.length; ++i) {
            _lock(PORTAL, LOCKED, bad[i][0], bad[i][1], uint16(bad[i][2]));
            vm.expectRevert(bytes(NOT_SCHEDULE));
            h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT, launchLogs);
            vm.revertToState(snap);
            delete launchLogs;
        }
        _devLock();
        vm.expectRevert(bytes(NOT_SCHEDULE)); // locked at LAUNCH_AT, not at the launch the hook recorded
        h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT + 1, launchLogs);
    }

    /// @dev Only the vault's own, live `Locked` logs count: another emitter's copy, a removed log, another event of the
    ///      vault whose first data word is the Portal, or a log with too few topics, is skipped.
    function test_R2_T_2_onlyTheVaultsLiveLogsCount() public {
        _devLock();
        Vm.EthGetLogs memory copy = launchLogs[launchLogs.length - 1];
        delete launchLogs;
        copy.emitter = address(0xF00D);
        launchLogs.push(copy);
        vm.expectRevert(bytes(NOT_ONE));
        h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT, launchLogs);
        launchLogs[0].emitter = address(vault);
        launchLogs[0].removed = true;
        vm.expectRevert(bytes(NOT_ONE));
        h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT, launchLogs);
        launchLogs[0].removed = false;
        assertEq(_select(), 1);
        // the vault's other events: another topic0 (Released has the same indexed shape), or too few topics
        launchLogs[0].topics[0] = IArgusV6VestingVault.Released.selector;
        vm.expectRevert(bytes(NOT_ONE));
        h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT, launchLogs);
        launchLogs[0].topics = new bytes32[](1);
        launchLogs[0].topics[0] = IArgusV6VestingVault.Locked.selector;
        vm.expectRevert(bytes(NOT_ONE));
        h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT, launchLogs);
    }

    /// @notice Re-audit RA-T-5: `_devLockOf`'s RPC half. The Portal names the launch's hook; the hook's `launchBlock` is
    ///         the block whose vault logs are read (`_blockLogs` answers only for that block and the vault, as the RPC
    ///         would), and its `launchedAt` is the time the lock's schedule is checked against: a later call (here a day
    ///         on) still finds the dev lock.
    function test_RA_T_5_devLockOfReadsTheHooksLaunchBlockAndTime() public {
        uint256 launchBlock = block.number;
        uint256 dev = _devLock();
        _lock(STRANGER, 1, 7 days, 0, 1); // a stranger's lock in the same block: ignored by depositor
        // forge-lint: disable-next-line(unsafe-typecast)
        DevLockHookView hookView = new DevLockHookView(launchBlock, uint40(LAUNCH_AT));
        LaunchRecord memory r;
        r.hook = address(hookView);
        vm.mockCall(PORTAL, abi.encodeCall(ArgusV6Portal.launches, (address(canary))), abi.encode(r));
        Portal9Line memory l;
        l.vestingVault = address(vault);
        h.answerLogs(launchBlock, address(vault), launchLogs);
        vm.roll(launchBlock + 7_200);
        vm.warp(LAUNCH_AT + 1 days);
        (uint256 id, IArgusV6VestingVault.Lock memory k) = h.devLockOf(l, ArgusV6Portal(PORTAL), SAFE, address(canary));
        assertEq(id, dev, "the dev lock, from the launch block's vault logs");
        assertEq(uint256(k.lockedAt), LAUNCH_AT, "its schedule checked against the hook's launchedAt");
        h.answerLogs(launchBlock + 1, address(vault), launchLogs); // the logs are not the launch block's
        vm.expectRevert(bytes(NOT_ONE));
        h.devLockOf(l, ArgusV6Portal(PORTAL), SAFE, address(canary));
    }

    /// @notice Re-audit RA-T-5: `_otherLocksOf` counts only the canary token's locks for the Safe: the Safe's locks of
    ///         another token (and the dev lock itself) are not "other locks of the token".
    function test_RA_T_5_otherLocksOfCountsOnlyTheCanaryToken() public {
        uint256 dev = _devLock();
        MockERC20D other = new MockERC20D("other", "OTH", 18);
        other.mint(STRANGER, 1e24);
        vm.startPrank(STRANGER);
        other.approve(address(vault), type(uint256).max);
        vault.lock(address(other), 1, SAFE, 7 days, 0, 1);
        vault.lock(address(other), 2, SAFE, 7 days, 0, 1);
        vault.lock(address(canary), 1, SAFE, 7 days, 0, 1);
        vm.stopPrank();
        (,, uint256 total) = vault.locksOf(SAFE, 0, 10);
        assertEq(total, 4, "the Safe holds four locks");
        assertEq(h.otherLocksOf(address(vault), SAFE, address(canary), dev), 1, "one other lock of the canary token");
        assertEq(h.otherLocksOf(address(vault), SAFE, address(other), 0), 2, "and two of the other token");
    }

    /// @dev A Portal-deposited lock of another token, or for another beneficiary, is not the canary's dev lock.
    function test_R2_T_2_tokenAndBeneficiaryAreMatched() public {
        MockERC20D other = new MockERC20D("other", "OTH", 18);
        other.mint(PORTAL, 1e24);
        vm.startPrank(PORTAL);
        other.approve(address(vault), type(uint256).max);
        vault.lock(address(other), LOCKED, SAFE, 1 days, 1 days, 7);
        vault.lock(address(canary), LOCKED, address(0xCAFE), 1 days, 1 days, 7);
        vm.stopPrank();
        _keep(vm.getRecordedLogs());
        vm.expectRevert(bytes(NOT_ONE));
        h.devLockIn(address(vault), PORTAL, SAFE, address(canary), LAUNCH_AT, launchLogs);
    }
}
