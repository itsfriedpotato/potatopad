// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IArgusV6Token} from "../../src/interfaces/IArgusV6Token.sol";
import {IArgusV6Portal} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6VestingVault} from "../../src/interfaces/IArgusV6VestingVault.sol";
import {DevLock, LaunchParams} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "./FullLineUnitBase.sol";

/// @notice The handler: bounds nothing itself, forwards to the fixture's `act*` functions.
contract DevLockLineHandler {
    ArgusV6FullLineDevLockInvariantTest immutable t;

    constructor(ArgusV6FullLineDevLockInvariantTest t_) {
        t = t_;
    }

    function buy(uint256 i, uint256 amt, uint256 actor) external {
        t.actBuy(i, amt, actor);
    }

    function sell(uint256 i, uint256 amt, uint256 actor) external {
        t.actSell(i, amt, actor);
    }

    function warp(uint256 secs) external {
        t.actWarp(secs);
    }

    function release(uint256 i, uint256 actor, bool batch) external {
        t.actRelease(i, actor, batch);
    }

    function releaseAgain(uint256 i, uint256 actor, bool batch) external {
        t.actRelease(i, actor, batch);
    }
}

/// @notice Vesting vault V3: the dev lock on the FULL LINE (every contract real, `ArgusV6VestingVault` in wiring slot
///         7), as a Foundry invariant suite. Two launches lock part or all of their opening buy for RECIPIENT (the
///         opening-buy recipient, who never trades): L0 on USDC, 50%, 30 daily tranches after 1 day; L1 on Q18, 100%,
///         one unlock after 7 days. The handler drives public buys and sells by three holders (so the launches accrue
///         dividends to SOMEONE), time, and permissionless releases (`release`, or `releaseMany` with an unknown id).
///         Design §C.12, rulings E2 and E7:
///         - excluded from dividends: the vault is excluded on its token, is owed nothing, and its balance is outside
///           `eligibleSupply`;
///         - untaxed in and out: the launch split is exact (asserted in `setUp`), the vault holds exactly
///           `amount - released`, the beneficiary holds exactly its liquid share plus every release, and no release
///           books anything in the launch's fee accounting (`totalAccruedRaw`, the escrow's `receipts`);
///         - released only to its beneficiary: fixed forever; every release pays it exactly and pays the caller
///           nothing.
/// @dev A separate suite rather than more launches in `ArgusV6FullLineInvariant.t.sol`: that test contract is ~370 KB
///      of runtime and growing it trips a via-IR internal compiler error ("Assembly exception for bytecode", measured
///      in this window). Runs and depth are the profile defaults (no inline reduction, v2.19 §0.11 Q8).
/// forge-config: default.invariant.fail-on-revert = true
/// forge-config: ci.invariant.fail-on-revert = true
contract ArgusV6FullLineDevLockInvariantTest is FullLineUnitBase {
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA201);

    address[3] actors;
    address[2] public tokens;
    address[2] quotes;
    uint256[2] public ids;
    uint256[2] liquid; // RECIPIENT's liquid share at launch
    uint256[2] public paid; // ghost: everything a release paid, per lock
    uint256 public releases;
    uint256 public buys;
    uint256 public sells;
    uint256 public maxPending; // the largest dividend pending of any trader seen (dividends did accrue)
    uint256 public bad;
    string public badWhy;
    DevLockLineHandler handler;

    function setUp() public override {
        super.setUp();
        actors = [ALICE, BOB, CAROL];
        _lockLaunch(0, USDC, DevLock(5_000, 1 days, 1 days, 30));
        _lockLaunch(1, Q18, DevLock(10_000, 7 days, 0, 1));
        _next(10); // past every snipe window
        handler = new DevLockLineHandler(this);
        targetContract(address(handler));
    }

    /// @dev A WALLET launch with a 100-unit opening buy to RECIPIENT and `dl`. The opening buy's FULL output is split
    ///      with no tax in either direction: exactly floor(out * lockBps / 10,000) credited to and held by the vault
    ///      for RECIPIENT, exactly the rest to RECIPIENT; the vault is excluded; the Portal keeps nothing.
    function _lockLaunch(uint256 k, address quote, DevLock memory dl) internal {
        LaunchParams memory p = _params(CREATOR, quote, _wallet(W));
        p.devLock = dl;
        _finalize(p, CREATOR);
        vm.recordLogs();
        (address token,) = _launch(p, CREATOR);
        uint256 out = _openingBuyOut(vm.getRecordedLogs());
        uint256 id = vault.lockCount();
        IArgusV6VestingVault.Lock memory l = vault.getLock(id);
        uint256 locked = out * dl.lockBps / 10_000;
        assertEq(l.token, token);
        assertEq(l.beneficiary, RECIPIENT, "beneficiary = openingBuyRecipient");
        assertEq(uint256(l.amount), locked, "untaxed in: the vault credits exactly the locked share");
        assertEq(IERC20(token).balanceOf(address(vault)), locked, "untaxed in: the vault holds exactly that");
        assertEq(IERC20(token).balanceOf(RECIPIENT), out - locked, "untaxed: the rest, exactly, to the recipient");
        assertEq(IERC20(token).balanceOf(address(portal)), 0);
        assertTrue(IArgusV6Token(token).isExcluded(address(vault)), "the vault is excluded");
        (tokens[k], quotes[k], ids[k], liquid[k]) = (token, quote, id, out - locked);
    }

    function _openingBuyOut(Vm.Log[] memory logs) internal view returns (uint256 out) {
        for (uint256 j; j < logs.length; ++j) {
            if (logs[j].emitter == address(portal) && logs[j].topics[0] == IArgusV6Portal.OpeningBuy.selector) {
                (, out) = abi.decode(logs[j].data, (uint256, uint256));
            }
        }
    }

    function _unit(uint256 k) internal view returns (uint256) {
        return quotes[k] == USDC ? 1e6 : 1e18;
    }

    function _bad(string memory why) internal {
        ++bad;
        badWhy = why;
    }

    // ================================================================ actions
    /// @notice A public buy of 1-50 quote units (dividends accrue to the eligible holders, never to the vault).
    function actBuy(uint256 i, uint256 amt, uint256 actor) external {
        uint256 k = i % 2;
        _swap(actors[actor % 3], tokens[k], true, bound(amt, _unit(k), 50 * _unit(k)));
        ++buys;
        _notePending(k);
    }

    /// @notice A public sell of 10%-50% of a holder's tokens (skipped below a size that pays its own tax).
    function actSell(uint256 i, uint256 amt, uint256 actor) external {
        uint256 k = i % 2;
        address who = actors[actor % 3];
        uint256 bal = IERC20(tokens[k]).balanceOf(who);
        if (bal < 1e24) return;
        _swap(who, tokens[k], false, bound(amt, bal / 10, bal / 2));
        ++sells;
        _notePending(k);
    }

    function _notePending(uint256 k) internal {
        for (uint256 a; a < 3; ++a) {
            uint256 pend = IArgusV6Token(tokens[k]).pendingOf(actors[a]);
            if (pend > maxPending) maxPending = pend;
        }
    }

    function actWarp(uint256 secs) external {
        secs = bound(secs, 1 hours, 3 days);
        vm.warp(vm.getBlockTimestamp() + secs);
        vm.roll(vm.getBlockNumber() + secs * 2);
    }

    /// @notice Anyone releases: the payout reaches RECIPIENT exactly, the caller gets nothing, and the launch's fee
    ///         accounting does not move (a release is a plain transfer: no hook, no tax, no accrual).
    function actRelease(uint256 i, uint256 actor, bool batch) external {
        uint256 k = i % 2;
        uint256 want = vault.releasable(ids[k]);
        if (!batch && want == 0) return;
        address who = actors[actor % 3];
        IERC20 token = IERC20(tokens[k]);
        uint256 r0 = token.balanceOf(RECIPIENT);
        uint256 w0 = token.balanceOf(who);
        bytes32 acc = _accounting(k);
        uint256 got = _callRelease(ids[k], who, batch);
        paid[k] += got;
        if (got != 0) ++releases;
        if (got != want) _bad("release paid other than releasable");
        if (token.balanceOf(RECIPIENT) - r0 != got) _bad("release did not pay the beneficiary exactly");
        if (token.balanceOf(who) != w0) _bad("the caller was paid");
        if (_accounting(k) != acc) _bad("a release booked fee accounting");
    }

    function _callRelease(uint256 id, address who, bool batch) internal returns (uint256) {
        vm.prank(who);
        if (!batch) return vault.release(id);
        uint256[] memory list = new uint256[](2);
        (list[0], list[1]) = (id, 1_000_000); // an unknown id: skipped
        return vault.releaseMany(list);
    }

    function _accounting(uint256 k) internal view returns (bytes32) {
        return keccak256(abi.encode(IArgusV6Token(tokens[k]).totalAccruedRaw(), _escrow(tokens[k]).receipts()));
    }

    // ================================================================ the invariants
    /// @notice Excluded from dividends (ruling E2): the vault is excluded on each locked token, is owed nothing, and
    ///         its balance sits outside `eligibleSupply` (locked supply raises every other holder's share).
    function invariant_VV_lockedDevSupplyExcludedFromDividends() public view {
        for (uint256 k; k < 2; ++k) {
            IArgusV6Token token = IArgusV6Token(tokens[k]);
            assertTrue(token.isExcluded(address(vault)), "VV: the vault is excluded");
            assertEq(token.pendingOf(address(vault)), 0, "VV: the vault is owed no dividends");
            uint256 vaultBal = IERC20(tokens[k]).balanceOf(address(vault));
            assertLe(token.eligibleSupply() + vaultBal, IERC20(tokens[k]).totalSupply(), "VV: outside eligibleSupply");
        }
    }

    /// @notice Untaxed in and out: the vault holds exactly the unreleased part (its `lockedTotal`), the beneficiary
    ///         exactly its liquid share plus every release, and no release touched the fee accounting.
    function invariant_VV_lockedDevSupplyUntaxedInAndOut() public view {
        for (uint256 k; k < 2; ++k) {
            IArgusV6VestingVault.Lock memory l = vault.getLock(ids[k]);
            uint256 still = uint256(l.amount) - l.released;
            assertEq(IERC20(tokens[k]).balanceOf(address(vault)), still, "VV: the vault holds the unreleased part");
            assertEq(vault.lockedTotal(tokens[k]), still, "VV: lockedTotal");
            assertEq(IERC20(tokens[k]).balanceOf(RECIPIENT), liquid[k] + paid[k], "VV: the beneficiary holds exactly");
        }
        assertEq(bad, 0, badWhy);
    }

    /// @notice Released only to its beneficiary (decision 3, ruling E7): RECIPIENT forever; `released` is exactly what
    ///         RECIPIENT was paid; never more than vested.
    function invariant_VV_lockedDevSupplyReleasedOnlyToBeneficiary() public view {
        for (uint256 k; k < 2; ++k) {
            IArgusV6VestingVault.Lock memory l = vault.getLock(ids[k]);
            assertEq(l.beneficiary, RECIPIENT, "VV: the beneficiary never changes");
            assertEq(uint256(l.released), paid[k], "VV: released == what the beneficiary was paid");
            assertLe(uint256(l.released), vault.vestedAt(ids[k], vm.getBlockTimestamp()), "VV: never ahead of vesting");
        }
        assertEq(bad, 0, badWhy);
    }

    /// @notice Coverage of the run (shown with -vv).
    function afterInvariant() public {
        emit log_named_uint("buys", buys);
        emit log_named_uint("sells", sells);
        emit log_named_uint("releases that paid", releases);
        emit log_named_uint("L0 (50%) released", paid[0]);
        emit log_named_uint("L1 (100%) released", paid[1]);
        emit log_named_uint("max dividend pending of a trader", maxPending);
    }
}
