// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ArgusV6VestingVault} from "../../src/ArgusV6VestingVault.sol";
import {IArgusV6VestingVault} from "../../src/interfaces/IArgusV6VestingVault.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockFeeOnTransferToken, MockFreezableToken} from "./mocks/VaultMocks.sol";

/// @notice The invariant handler: locks with fuzzed valid schedules over two well-behaved tokens and three
///         beneficiaries, releases (singly and in batches, from arbitrary callers), donates surplus, sweeps as the
///         Safe, and warps time. Ghosts snapshot every lock at creation (V-4) and account every payment (V-3).
contract VaultHandler is Test {
    ArgusV6VestingVault public vault;
    MockERC20D[2] public tokens;
    address[3] public beneficiaries;
    address constant SAFE = address(0x5AFE);
    address constant DEPOSITOR = address(0xDE90517);
    address constant SINK = address(0x51489); // where sweeps go; never a beneficiary

    struct Snap {
        address token;
        address beneficiary;
        uint128 amount;
        uint64 firstUnlock;
        uint64 lockedAt;
        uint32 interval;
        uint16 count;
    }

    mapping(uint256 id => Snap) public snaps; // V-4: what `lock` wrote, frozen
    mapping(uint256 id => uint256) public paid; // V-3/V-4 ghost: what releases paid for this lock
    mapping(uint256 id => uint256) public lastReleased; // V-3 ghost: `released` only increases

    constructor() {
        vault = new ArgusV6VestingVault(SAFE);
        tokens[0] = new MockERC20D("TokenA", "TKA", 18);
        tokens[1] = new MockERC20D("TokenB", "TKB", 6);
        beneficiaries = [address(0xB001), address(0xB002), address(0xB003)];
        for (uint256 i; i < 2; ++i) {
            tokens[i].mint(DEPOSITOR, 1e30);
            vm.prank(DEPOSITOR);
            tokens[i].approve(address(vault), type(uint256).max);
        }
        vm.warp(1_000_000);
    }

    function lock(uint256 tokenSeed, uint256 benSeed, uint256 amountSeed, uint256 firstSeed, uint256 intervalSeed, uint256 countSeed)
        external
    {
        MockERC20D t = tokens[tokenSeed % 2];
        address b = beneficiaries[benSeed % 3];
        uint16 count = uint16(bound(countSeed, 1, 260));
        // Type (b): [1 day, 365 days], and short enough that a 1-day first tranche keeps the end within 5 years.
        uint256 maxInterval = count == 1 ? 0 : 1824 days / (count - 1);
        if (maxInterval > 365 days) maxInterval = 365 days;
        uint32 interval = count == 1 ? 0 : uint32(bound(intervalSeed, 1 days, maxInterval));
        uint256 span = uint256(count - 1) * interval;
        uint32 firstAfter = uint32(bound(firstSeed, span + 1 days >= 7 days ? 1 days : 7 days - span, 1825 days - span));
        uint256 amount = bound(amountSeed, count, 1e24);

        vm.prank(DEPOSITOR);
        uint256 id = vault.lock(address(t), amount, b, firstAfter, interval, count);
        IArgusV6VestingVault.Lock memory l = vault.getLock(id);
        snaps[id] = Snap({
            token: l.token,
            beneficiary: l.beneficiary,
            amount: l.amount,
            firstUnlock: l.firstUnlock,
            lockedAt: l.lockedAt,
            interval: l.interval,
            count: l.count
        });
    }

    function release(uint256 idSeed) external {
        uint256 n = vault.lockCount();
        if (n == 0) return;
        uint256 id = 1 + (idSeed % n);
        uint256 before = tokens[0].balanceOf(vault.getLock(id).beneficiary)
            + tokens[1].balanceOf(vault.getLock(id).beneficiary);
        uint256 want = vault.releasable(id);
        if (want == 0) {
            vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.NothingToRelease.selector, id));
            vault.release(id);
            return;
        }
        uint256 got = vault.release(id);
        assertEq(got, want, "release pays exactly releasable");
        paid[id] += got;
        lastReleased[id] = vault.getLock(id).released;
        uint256 afterBal = tokens[0].balanceOf(vault.getLock(id).beneficiary)
            + tokens[1].balanceOf(vault.getLock(id).beneficiary);
        assertEq(afterBal - before, got, "V-4: the payment reached the fixed beneficiary");
    }

    function releaseMany(uint256 idSeed, uint256 lenSeed) external {
        uint256 n = vault.lockCount();
        if (n == 0) return;
        uint256 len = bound(lenSeed, 1, 5);
        uint256[] memory ids = new uint256[](len);
        uint256[] memory wants = new uint256[](len);
        uint256 total;
        for (uint256 i; i < len; ++i) {
            ids[i] = 1 + ((idSeed % (n + 2) + i) % (n + 2)); // may include unknown ids: they are skipped
            wants[i] = ids[i] <= n ? vault.releasable(ids[i]) : 0;
            // The same id twice in one batch pays once; zero the later duplicate.
            for (uint256 j; j < i; ++j) {
                if (ids[j] == ids[i]) wants[i] = 0;
            }
            total += wants[i];
        }
        uint256 got = vault.releaseMany(ids);
        assertEq(got, total, "releaseMany pays the sum and skips the rest");
        for (uint256 i; i < len; ++i) {
            if (wants[i] != 0) {
                paid[ids[i]] += wants[i];
                lastReleased[ids[i]] = vault.getLock(ids[i]).released;
            }
        }
    }

    function donate(uint256 tokenSeed, uint256 amountSeed) external {
        tokens[tokenSeed % 2].mint(address(vault), bound(amountSeed, 1, 1e24));
    }

    function sweepSome(uint256 tokenSeed, uint256 amountSeed) external {
        MockERC20D t = tokens[tokenSeed % 2];
        uint256 free = vault.sweepable(address(t));
        if (free == 0) return;
        vm.prank(SAFE);
        vault.sweep(address(t), SINK, bound(amountSeed, 1, free));
    }

    function warp(uint256 secondsSeed) external {
        vm.warp(block.timestamp + bound(secondsSeed, 1 hours, 200 days));
    }

    // ---------------------------------------------------------------- read-back for the invariants
    function tokenAt(uint256 i) external view returns (address) {
        return address(tokens[i]);
    }
}

/// @notice §C.8 V-1..V-4 as a Foundry invariant suite over the handler above.
/// @dev Fail on revert: the handler only makes valid calls, so any revert is an assertion inside it (exact payouts,
///      the beneficiary's balance delta) or an unexpected refusal - never noise to be counted and ignored.
/// forge-config: default.invariant.fail-on-revert = true
/// forge-config: ci.invariant.fail-on-revert = true
contract ArgusV6VestingVaultInvariantTest is Test {
    VaultHandler handler;
    ArgusV6VestingVault vault;

    function setUp() public {
        handler = new VaultHandler();
        vault = handler.vault();
        targetContract(address(handler));
    }

    /// @notice V-1: `lockedTotal[token]` == Sigma (amount - released) over that token's locks.
    ///         V-3 (the bounds): released <= vested(now) <= amount, and `released` only increases.
    ///         V-4 (immutability): beneficiary, token, amount and the schedule never change after `lock`, and what
    ///         the releases paid is exactly `released` (every outbound lock transfer went to the beneficiary,
    ///         asserted per call in the handler).
    ///         Cites R-VV-11 (spec v2.30 §6.13).
    function invariant_V1_V3_V4_locksAndTotalsAgree() public view {
        uint256 n = vault.lockCount();
        uint256[2] memory sums;
        for (uint256 id = 1; id <= n; ++id) {
            IArgusV6VestingVault.Lock memory l = vault.getLock(id);
            (address sToken, address sBen, uint128 sAmount, uint64 sFirst,, uint32 sInterval, uint16 sCount) =
                handler.snaps(id);
            // V-4: frozen fields.
            assertEq(l.token, sToken, "V-4 token");
            assertEq(l.beneficiary, sBen, "V-4 beneficiary");
            assertEq(l.amount, sAmount, "V-4 amount");
            assertEq(l.firstUnlock, sFirst, "V-4 firstUnlock");
            assertEq(l.interval, sInterval, "V-4 interval");
            assertEq(l.count, sCount, "V-4 count");
            // V-3: released <= vested(now) <= amount; released only increases; payments == released.
            uint256 vested = vault.vestedAt(id, block.timestamp);
            assertLe(l.released, vested, "V-3 released <= vested");
            assertLe(vested, l.amount, "V-3 vested <= amount");
            // V-3: at or after the last tranche, vested == amount (the exact remainder).
            // forge-lint: disable-next-line(block-timestamp)
            if (block.timestamp >= uint256(l.firstUnlock) + uint256(l.count - 1) * l.interval) {
                assertEq(vested, l.amount, "V-3 the end vests everything");
            }
            assertGe(l.released, handler.lastReleased(id), "V-3 released only increases");
            assertEq(handler.paid(id), l.released, "V-4 every released unit was paid to the beneficiary");
            sums[l.token == handler.tokenAt(0) ? 0 : 1] += uint256(l.amount) - l.released;
        }
        for (uint256 i; i < 2; ++i) {
            assertEq(vault.lockedTotal(handler.tokenAt(i)), sums[i], "V-1");
        }
    }

    /// @notice V-2: `lockedTotal[token] <= token.balanceOf(vault)` for a well-behaved token, whatever mix of locks,
    ///         releases, donations and sweeps ran.
    ///         Cites R-VV-11 (spec v2.30 §6.13).
    function invariant_V2_lockedNeverExceedsBalance() public view {
        for (uint256 i; i < 2; ++i) {
            address t = handler.tokenAt(i);
            assertLe(vault.lockedTotal(t), MockERC20D(t).balanceOf(address(vault)), "V-2");
        }
    }
}

/// @notice Audit round 2 R2-C-3: the adversarial-token handler. The same operations as `VaultHandler`, over three tokens
///         the vault's design admits (§C.6): a plain one; a fee-on-transfer one (1%: the receiver gets amount - fee,
///         so `lock` credits the measured delta and a release debits the vault exactly `amount` while the beneficiary
///         receives amount - fee); and a freezable one that can be switched to revert every transfer (a paused or
///         blocklisting token): while frozen its lock, release and sweep revert, and so does any `releaseMany` that
///         holds one of its payable locks (R2-C-1, accepted), and nothing changes. Ghosts as in `VaultHandler`.
contract AdversarialVaultHandler is Test {
    ArgusV6VestingVault public vault;
    MockERC20D[3] public tokens; // plain, fee-on-transfer, freezable
    address[3] public beneficiaries;
    address constant SAFE = address(0x5AFE);
    address constant DEPOSITOR = address(0xDE90518);
    address constant SINK = address(0x5148A);
    uint256 constant FEE_BPS = 100;

    struct Snap {
        address token;
        address beneficiary;
        uint128 amount;
        uint64 firstUnlock;
        uint32 interval;
        uint16 count;
    }

    mapping(uint256 id => Snap) public snaps;
    mapping(uint256 id => uint256) public paid; // what the vault paid out for the lock (its own debit)
    mapping(uint256 id => uint256) public lastReleased;
    uint256 public frozenRefusals; // releases / batches / sweeps the freezable token refused (the class is exercised)

    constructor() {
        vault = new ArgusV6VestingVault(SAFE);
        tokens[0] = new MockERC20D("Plain", "PLN", 18);
        tokens[1] = new MockFeeOnTransferToken(FEE_BPS);
        tokens[2] = new MockFreezableToken();
        beneficiaries = [address(0xB101), address(0xB102), address(0xB103)];
        for (uint256 i; i < 3; ++i) {
            tokens[i].mint(DEPOSITOR, 1e30);
            vm.prank(DEPOSITOR);
            tokens[i].approve(address(vault), type(uint256).max);
        }
        vm.warp(1_000_000);
    }

    function _frozen(address t) internal view returns (bool) {
        return t == address(tokens[2]) && MockFreezableToken(t).frozen();
    }

    function _received(address t, uint256 sent) internal view returns (uint256) {
        return t == address(tokens[1]) ? sent - sent * FEE_BPS / 10_000 : sent;
    }

    function lock(uint256 tokenSeed, uint256 benSeed, uint256 amountSeed, uint256 firstSeed, uint256 intervalSeed, uint256 countSeed)
        external
    {
        MockERC20D t = tokens[tokenSeed % 3];
        address b = beneficiaries[benSeed % 3];
        uint16 count = uint16(bound(countSeed, 1, 260));
        uint256 maxInterval = count == 1 ? 0 : 1824 days / (count - 1);
        if (maxInterval > 365 days) maxInterval = 365 days;
        uint32 interval = count == 1 ? 0 : uint32(bound(intervalSeed, 1 days, maxInterval));
        uint256 span = uint256(count - 1) * interval;
        uint32 firstAfter = uint32(bound(firstSeed, span + 1 days >= 7 days ? 1 days : 7 days - span, 1825 days - span));
        uint256 amount = bound(amountSeed, 2 * uint256(count) + 200, 1e24); // the fee-on-transfer delta stays >= count
        uint256 n = vault.lockCount();
        vm.prank(DEPOSITOR);
        try vault.lock(address(t), amount, b, firstAfter, interval, count) returns (uint256 id) {
            assertFalse(_frozen(address(t)), "a frozen token cannot be pulled");
            IArgusV6VestingVault.Lock memory l = vault.getLock(id);
            assertEq(l.amount, _received(address(t), amount), "the measured delta is credited");
            snaps[id] = Snap(l.token, l.beneficiary, l.amount, l.firstUnlock, l.interval, l.count);
        } catch {
            assertTrue(_frozen(address(t)), "only a frozen token's lock reverts");
            assertEq(vault.lockCount(), n, "nothing locked");
        }
    }

    function release(uint256 idSeed) external {
        uint256 n = vault.lockCount();
        if (n == 0) return;
        uint256 id = 1 + (idSeed % n);
        IArgusV6VestingVault.Lock memory l = vault.getLock(id);
        uint256 want = vault.releasable(id);
        if (want == 0) {
            vm.expectRevert(abi.encodeWithSelector(IArgusV6VestingVault.NothingToRelease.selector, id));
            vault.release(id);
            return;
        }
        uint256 vaultBefore = IERC20Like(l.token).balanceOf(address(vault));
        uint256 benBefore = IERC20Like(l.token).balanceOf(l.beneficiary);
        if (_frozen(l.token)) {
            vm.expectRevert(bytes("frozen"));
            vault.release(id);
            assertEq(vault.getLock(id).released, l.released, "a refused release changes nothing");
            ++frozenRefusals;
            return;
        }
        uint256 got = vault.release(id);
        assertEq(got, want, "release pays exactly releasable");
        assertEq(vaultBefore - IERC20Like(l.token).balanceOf(address(vault)), got, "the vault is debited exactly got");
        assertEq(IERC20Like(l.token).balanceOf(l.beneficiary) - benBefore, _received(l.token, got),
            "V-4: the fixed beneficiary received got (less a fee-on-transfer token's fee)");
        paid[id] += got;
        lastReleased[id] = vault.getLock(id).released;
    }

    function releaseMany(uint256 idSeed, uint256 lenSeed) external {
        uint256 n = vault.lockCount();
        if (n == 0) return;
        uint256 len = bound(lenSeed, 1, 5);
        uint256[] memory ids = new uint256[](len);
        uint256[] memory wants = new uint256[](len);
        uint256 total;
        bool poisoned;
        for (uint256 i; i < len; ++i) {
            ids[i] = 1 + ((idSeed % (n + 2) + i) % (n + 2));
            wants[i] = ids[i] <= n ? vault.releasable(ids[i]) : 0;
            for (uint256 j; j < i; ++j) {
                if (ids[j] == ids[i]) wants[i] = 0;
            }
            if (wants[i] != 0 && _frozen(vault.getLock(ids[i]).token)) poisoned = true;
            total += wants[i];
        }
        if (poisoned) {
            // R2-C-1 (accepted): one payable lock of a refusing token reverts the whole batch; nothing changes.
            uint256 r0 = vault.getLock(ids[0]).released;
            vm.expectRevert(bytes("frozen"));
            vault.releaseMany(ids);
            assertEq(vault.getLock(ids[0]).released, r0);
            ++frozenRefusals;
            return;
        }
        uint256[12] memory before = _balances();
        uint256 got = vault.releaseMany(ids);
        assertEq(got, total, "releaseMany pays the sum and skips the rest");
        // Re-audit RA-T-5: V-4 for a batch from MEASURED balances (not `releasable`, which is the vault's own account):
        // per token, the vault is debited exactly what the batch's locks release, and each beneficiary receives its
        // locks' payments (less a fee-on-transfer token's fee, per transfer).
        uint256[12] memory want;
        for (uint256 i; i < len; ++i) {
            if (wants[i] == 0) continue;
            IArgusV6VestingVault.Lock memory l = vault.getLock(ids[i]);
            uint256 t = _tokenIndex(l.token);
            want[t] += wants[i];
            want[3 + 3 * t + _benIndex(l.beneficiary)] += _received(l.token, wants[i]);
        }
        uint256[12] memory afterB = _balances();
        for (uint256 t; t < 3; ++t) {
            assertEq(before[t] - afterB[t], want[t], "V-4 (batch): the vault is debited exactly what its locks release");
            for (uint256 b; b < 3; ++b) {
                uint256 k = 3 + 3 * t + b;
                assertEq(afterB[k] - before[k], want[k], "V-4 (batch): each beneficiary receives its locks' payments");
            }
        }
        for (uint256 i; i < len; ++i) {
            if (wants[i] != 0) {
                paid[ids[i]] += wants[i];
                lastReleased[ids[i]] = vault.getLock(ids[i]).released;
            }
        }
    }

    /// @dev The vault's balance of each token, then each beneficiary's (index 3 + 3 * token + beneficiary).
    function _balances() internal view returns (uint256[12] memory b) {
        for (uint256 t; t < 3; ++t) {
            b[t] = tokens[t].balanceOf(address(vault));
            for (uint256 j; j < 3; ++j) {
                b[3 + 3 * t + j] = tokens[t].balanceOf(beneficiaries[j]);
            }
        }
    }

    function _tokenIndex(address t) internal view returns (uint256 i) {
        while (address(tokens[i]) != t) ++i;
    }

    function _benIndex(address b) internal view returns (uint256 i) {
        while (beneficiaries[i] != b) ++i;
    }

    function donate(uint256 tokenSeed, uint256 amountSeed) external {
        tokens[tokenSeed % 3].mint(address(vault), bound(amountSeed, 1, 1e24));
    }

    function sweepSome(uint256 tokenSeed, uint256 amountSeed) external {
        MockERC20D t = tokens[tokenSeed % 3];
        uint256 free = vault.sweepable(address(t));
        if (free == 0) return;
        uint256 amt = bound(amountSeed, 1, free);
        bool frozen = _frozen(address(t)); // read before the prank (a call would consume it)
        if (frozen) vm.expectRevert(bytes("frozen"));
        vm.prank(SAFE);
        vault.sweep(address(t), SINK, amt);
        if (frozen) ++frozenRefusals;
    }

    function toggleFreeze() external {
        MockFreezableToken f = MockFreezableToken(address(tokens[2]));
        f.setFrozen(!f.frozen());
    }

    function warp(uint256 secondsSeed) external {
        vm.warp(block.timestamp + bound(secondsSeed, 1 hours, 200 days));
    }

    function tokenAt(uint256 i) external view returns (address) {
        return address(tokens[i]);
    }
}

interface IERC20Like {
    function balanceOf(address) external view returns (uint256);
}

/// @notice Audit round 2 R2-C-3: V-1..V-4 over `AdversarialVaultHandler` (a fee-on-transfer and a freezable token beside
///         a plain one), per token: what the design admits never breaks an invariant, and a token that refuses to
///         transfer refuses only its own locks.
/// forge-config: default.invariant.fail-on-revert = true
/// forge-config: ci.invariant.fail-on-revert = true
contract ArgusV6VestingVaultAdversarialInvariantTest is Test {
    AdversarialVaultHandler handler;
    ArgusV6VestingVault vault;

    function setUp() public {
        handler = new AdversarialVaultHandler();
        vault = handler.vault();
        targetContract(address(handler));
    }

    /// @notice Re-audit RA-T-5: the campaign's adversarial classes are not left to chance. A fixed run through the same
    ///         handler: locks of all three tokens, the freezable one frozen while payable (a release, a batch and a sweep
    ///         each refused: `frozenRefusals` == 3), then thawed and every lock paid (single and batched, with the batch's
    ///         measured deltas); the fee-on-transfer lock credited its measured delta; V-1..V-4 hold at the end.
    function test_RA_T_5_theAdversarialPathsRun() public {
        for (uint256 t; t < 3; ++t) {
            handler.lock(t, t, 1e21, 0, 1 days, 4); // four daily tranches from the earliest first unlock
        }
        assertEq(vault.lockCount(), 3);
        (, , uint128 feeAmount,,,) = handler.snaps(2);
        assertEq(uint256(feeAmount), 1e21 - 1e21 * 100 / 10_000, "the fee-on-transfer lock is its measured delta");
        handler.donate(2, 5e20); // a surplus of the freezable token, so a sweep is possible
        handler.warp(type(uint256).max); // the maximum step: 200 days, every tranche vested
        handler.toggleFreeze();
        handler.release(2); // id 3: the freezable token's lock (1 + 2 % 3)
        handler.releaseMany(0, 3); // ids 1, 2, 3: poisoned by id 3
        handler.sweepSome(2, 1);
        assertEq(handler.frozenRefusals(), 3, "a frozen release, batch and sweep were each refused");
        handler.toggleFreeze();
        handler.releaseMany(0, 2); // ids 1 and 2 (plain, fee-on-transfer): measured per token and beneficiary
        handler.release(2);
        for (uint256 id = 1; id <= 3; ++id) {
            IArgusV6VestingVault.Lock memory l = vault.getLock(id);
            assertEq(l.released, l.amount, "every lock paid in full");
        }
        invariant_R2_C_3_adversarialTokensKeepV1toV4();
    }

    /// @notice V-1..V-4 with adversarial tokens (fee-on-transfer, freezable): frozen fields, released <= vested <=
    ///         amount, released only increases, the vault's payments equal `released`, `lockedTotal` per token is the
    ///         sum of what is still locked and never above the vault's balance.
    ///         Cites R-VV-11 (spec v2.30 §6.13).
    function invariant_R2_C_3_adversarialTokensKeepV1toV4() public view {
        uint256 n = vault.lockCount();
        uint256[3] memory sums;
        for (uint256 id = 1; id <= n; ++id) {
            IArgusV6VestingVault.Lock memory l = vault.getLock(id);
            (address sToken, address sBen, uint128 sAmount, uint64 sFirst, uint32 sInterval, uint16 sCount) =
                handler.snaps(id);
            assertEq(l.token, sToken, "V-4 token");
            assertEq(l.beneficiary, sBen, "V-4 beneficiary");
            assertEq(l.amount, sAmount, "V-4 amount");
            assertEq(l.firstUnlock, sFirst, "V-4 firstUnlock");
            assertEq(l.interval, sInterval, "V-4 interval");
            assertEq(l.count, sCount, "V-4 count");
            uint256 vested = vault.vestedAt(id, block.timestamp);
            assertLe(l.released, vested, "V-3 released <= vested");
            assertLe(vested, l.amount, "V-3 vested <= amount");
            assertGe(l.released, handler.lastReleased(id), "V-3 released only increases");
            assertEq(handler.paid(id), l.released, "V-4 the vault paid exactly released");
            for (uint256 i; i < 3; ++i) {
                if (l.token == handler.tokenAt(i)) sums[i] += uint256(l.amount) - l.released;
            }
        }
        for (uint256 i; i < 3; ++i) {
            address t = handler.tokenAt(i);
            assertEq(vault.lockedTotal(t), sums[i], "V-1");
            assertLe(vault.lockedTotal(t), IERC20Like(t).balanceOf(address(vault)), "V-2");
        }
    }
}
