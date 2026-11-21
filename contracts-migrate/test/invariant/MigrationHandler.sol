// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ArgusMigration} from "../../src/ArgusMigration.sol";
import {MockERC20} from "../mocks/MockERC20.sol";
import {MockSourcePool} from "../mocks/MockSwapVenues.sol";
import {MerkleHelper} from "../utils/MerkleHelper.sol";

/// @notice Drives the contract through every transition.
/// @dev   Reverts are NOT caught and every skip is a revert (`Skip`), on purpose. With fail_on_revert off, the
///        metrics table's (calls - reverts) is then exactly how many times each transition really happened
///        across a whole campaign. A handler that swallows reverts reports calls that did nothing, and an
///        invariant over a state nobody reached passes vacuously.
contract MigrationHandler is CommonBase, StdCheats, StdUtils {
    error Skip();

    ArgusMigration public immutable mig;
    MockERC20 public immutable oldT;
    MockERC20 public immutable newT;
    MockERC20 public immutable foreignT;
    MockERC20 public immutable quoteT;
    MockSourcePool public immutable pool;
    address public immutable owner;
    address public immutable safe;
    uint256 public immutable rateMin;
    uint256 public immutable rateMax;

    address[] public actors;
    mapping(address actor => uint256 snap) public snapshotBalance;
    mapping(address actor => bytes32[] proof) internal _proofs;

    // Ghost ledger, written only after the real call succeeded.
    mapping(address actor => uint256 count) public ghostClaimCount;
    mapping(address actor => uint256 amount) public ghostClaimPaid;
    mapping(address actor => uint256 count) public ghostRefundCount;
    mapping(address actor => uint256 amount) public ghostRefundPaid;
    mapping(address actor => uint256 amount) public ghostLatePaid;
    // What really arrived, from the token's balance. Invariant 4 must not trust the counters it is checking.
    mapping(address actor => uint256 amount) public ghostDepositCredited;
    mapping(address actor => uint256 amount) public ghostLateCredited;
    uint256 public ghostSumClaims;
    uint256 public ghostSumRefunds;
    uint256 public ghostWithdrawn;
    uint256 public ghostBurnedOld;
    uint256 public ghostBurnedNew;
    uint256 public ghostAfterBurnOldDonations;
    uint256 public ghostAfterBurnNewDonations;
    // HH5 late claims, measured from the token balances and ledgers around each real call.
    uint256 public ghostLateToDead;
    uint256 public ghostNewDonations;
    uint256 public ghostLateGross;
    uint256 public ghostPenalty;
    uint256 public ghostLateCalls;
    /// Invariant 8. Set if any successful late claim ended holding more old or quote than it began with, or its reserve draw isn't
    /// exactly its payout plus its penalty.
    uint256 public ghostInvariant8Violations;
    /// HH5: an honest late claim (inside its limit, paying something) refused for want of reserve. Must stay 0.
    uint256 public ghostReserveShortfalls;
    uint256 public ghostQuoteDonations;
    uint256 public ghostQuoteRescued;
    uint256 public ghostLoweringRoots;

    struct Setup {
        ArgusMigration mig;
        MockERC20 oldT;
        MockERC20 newT;
        MockERC20 foreignT;
        MockERC20 quoteT;
        MockSourcePool pool;
        address owner;
        address safe;
        uint256 rateMin;
        uint256 rateMax;
    }

    constructor(Setup memory c, address[] memory actors_, uint256[] memory snaps_) {
        (mig, oldT, newT, foreignT, owner, safe) = (c.mig, c.oldT, c.newT, c.foreignT, c.owner, c.safe);
        (quoteT, pool, rateMin, rateMax) = (c.quoteT, c.pool, c.rateMin, c.rateMax);
        bytes32[] memory leaves = new bytes32[](actors_.length);
        for (uint256 i; i < actors_.length; i++) {
            leaves[i] = MerkleHelper.leaf(actors_[i], snaps_[i]);
        }
        for (uint256 i; i < actors_.length; i++) {
            actors.push(actors_[i]);
            snapshotBalance[actors_[i]] = snaps_[i];
            _proofs[actors_[i]] = MerkleHelper.proof(leaves, i);
        }
    }

    /// HH3/HH5: the eligibility roots this handler uploaded, by index: index 0 is neutral (every snapshot balance) and is uploaded
    /// before the first depositNewToken with the lateTotal the tools would state; addLoweringRoot adds roots that only lower.
    uint256[][] internal _rootAmounts;
    bytes32 internal constant TAG = keccak256("ArgusMigration.eligibility.v1");

    function _rootLeaves(uint256 k) internal view returns (bytes32[] memory ls) {
        ls = new bytes32[](actors.length);
        for (uint256 i; i < actors.length; i++) {
            ls[i] = MerkleHelper.eligibilityLeaf(TAG, k, actors[i], _rootAmounts[k][i]);
        }
    }

    function _upload(uint256[] memory amounts, uint256 late) internal {
        _rootAmounts.push(amounts);
        bytes32 r = MerkleHelper.root(_rootLeaves(_rootAmounts.length - 1));
        if (block.number < mig.snapshotBlock() + 2) vm.roll(mig.snapshotBlock() + 2);
        vm.prank(owner);
        mig.addEligibilityRoot(r, uint64(block.number - 1), late);
    }

    function _index(address actor) internal view returns (uint256) {
        for (uint256 i; i < actors.length; i++) {
            if (actors[i] == actor) return i;
        }
        revert Skip();
    }

    function _eligibility(address actor) internal view returns (ArgusMigration.EligibilityProof[] memory e) {
        uint256 idx = _index(actor);
        e = new ArgusMigration.EligibilityProof[](_rootAmounts.length);
        for (uint256 k; k < _rootAmounts.length; k++) {
            e[k] = ArgusMigration.EligibilityProof({amount: _rootAmounts[k][idx], proof: MerkleHelper.proof(_rootLeaves(k), idx)});
        }
    }

    /// The limit lateDepositAndClaim holds `actor` to: min(snapshot, every root).
    function _limitOf(address actor) internal view returns (uint256 limit) {
        uint256 idx = _index(actor);
        limit = snapshotBalance[actor];
        for (uint256 k; k < _rootAmounts.length; k++) {
            if (_rootAmounts[k][idx] < limit) limit = _rootAmounts[k][idx];
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    /// Terminal or one-way transitions fire rarely, otherwise a sequence dies in its first dozen calls and
    /// the late states are never explored.
    /// The seed is hashed because forge's dictionary favours round values, which turned `seed % 256` into a
    /// coin flip and cancelled nearly half of all runs.
    function _rarely(uint256 seed, uint256 oneIn) internal pure {
        if (uint256(keccak256(abi.encode(seed))) % oneIn != 0) revert Skip();
    }

    // ---- the PRD's actions ----------------------------------------------------------------------

    /// A quarter of attempts overshoot the room left by a meaningful amount. Measured: uniform amounts up to 110%
    /// of the room almost never overshot after a first late deposit, so a mutant that forgot earlier late deposits
    /// in the snapshot cap passed invariant 4.
    function _amount(uint256 seed, uint256 room, uint256 snap) internal pure returns (uint256) {
        if (uint256(keccak256(abi.encode(seed, "overshoot"))) % 4 == 0) return room + 1 + seed % (snap / 4 + 1);
        return bound(seed, 0, room);
    }

    function deposit(uint256 actorSeed, uint256 amountSeed) external {
        address actor = _actor(actorSeed);
        uint256 snap = snapshotBalance[actor];
        // Real holders hold more than their snapshot and try to deposit it.
        uint256 amount = _amount(amountSeed, snap - mig.deposited(actor), snap);
        uint256 held = oldT.balanceOf(address(mig));
        vm.prank(actor);
        mig.deposit(amount, snap, _proofs[actor]);
        ghostDepositCredited[actor] += oldT.balanceOf(address(mig)) - held;
    }

    function withdraw(uint256 seed) external {
        _rarely(seed, 2);
        uint256 balance = oldT.balanceOf(address(mig));
        vm.prank(owner);
        mig.withdrawDeposits(safe);
        ghostWithdrawn += balance;
    }

    function cancel(uint256 seed) external {
        _rarely(seed, 256);
        vm.prank(owner);
        mig.cancel();
    }

    function cancelStale(uint256 seed) external {
        _rarely(seed, 8);
        vm.prank(_actor(seed));
        mig.cancelStale();
    }

    function refund(uint256 actorSeed) external {
        address actor = _actor(actorSeed);
        uint256 owed = mig.deposited(actor);
        vm.prank(actor);
        mig.refund();
        ghostRefundCount[actor]++;
        ghostRefundPaid[actor] += owed;
        ghostSumRefunds += owed;
    }

    /// HH5: the neutral root (if none yet) with L = the sum of what wasn't deposited, then C chosen for a target rate plus up to one
    /// rate's worth of extra base units; the contract's own floor decides the rate, which is stated exactly.
    function depositNewToken(uint256 rateSeed, uint256 surplusSeed) external {
        if (mig.phase() != ArgusMigration.Phase.Withdrawn) revert Skip();
        if (_rootAmounts.length == 0) {
            uint256[] memory amounts = new uint256[](actors.length);
            uint256 late;
            for (uint256 i; i < actors.length; i++) {
                amounts[i] = snapshotBalance[actors[i]];
                late += amounts[i] - mig.deposited(actors[i]);
            }
            _upload(amounts, late);
        }
        uint256 d = mig.totalDeposited();
        uint256 l = mig.latestLateTotal();
        uint256 target = bound(rateSeed, rateMin, rateMax);
        uint256 amount = Math.mulDiv(target, d + l, 1e18, Math.Rounding.Ceil) + bound(surplusSeed, 0, (d + l) / 1e18);
        uint256 rate = Math.mulDiv(amount, 1e18, d + l);
        newT.mint(owner, amount);
        // Never startPrank here: a revert leaves it active and every later vm.prank then fails, which makes
        // the rest of the sequence a silent no-op. Measured, not hypothetical: it cost 80% of a campaign.
        vm.prank(owner);
        newT.approve(address(mig), amount);
        vm.prank(owner);
        mig.depositNewToken(address(newT), amount, rate);
    }

    /// HH3/HH5: after launch the Safe may add a root that only lowers amounts (and states a lateTotal no larger). The reserve is
    /// already fixed, so no honest late claim may ever find it short.
    function addLoweringRoot(uint256 seed) external {
        _rarely(seed, 4);
        if (_rootAmounts.length == 0 || _rootAmounts.length >= 8) revert Skip();
        uint256 last = _rootAmounts.length - 1;
        uint256[] memory amounts = new uint256[](actors.length);
        uint256 late;
        for (uint256 i; i < actors.length; i++) {
            uint256 prev = _rootAmounts[last][i];
            amounts[i] = bound(uint256(keccak256(abi.encode(seed, i))), prev / 2, prev);
            uint256 used = mig.deposited(actors[i]) + mig.lateDeposited(actors[i]);
            if (amounts[i] > used) late += amounts[i] - used;
        }
        uint256 latest = mig.latestLateTotal();
        _upload(amounts, late < latest ? late : latest);
        ghostLoweringRoots++;
    }

    function claim(uint256 actorSeed) external {
        address actor = _actor(actorSeed);
        uint256 balanceBefore = newT.balanceOf(actor);
        vm.prank(actor);
        mig.claim();
        uint256 paid = newT.balanceOf(actor) - balanceBefore;
        ghostClaimCount[actor]++;
        ghostClaimPaid[actor] += paid;
        ghostSumClaims += paid;
    }

    /// HH5's late claim. Every amount is measured from token balances and the old token's own ledger around the real call, never
    /// read back from the contract being checked.
    function lateDepositAndClaim(uint256 actorSeed, uint256 amountSeed) external {
        address actor = _actor(actorSeed);
        uint256 snap = snapshotBalance[actor];
        if (_rootAmounts.length == 0) revert Skip();
        uint256 limit = _limitOf(actor);
        uint256 used = mig.deposited(actor) + mig.lateDeposited(actor);
        uint256 room = limit > used ? limit - used : 0;
        uint256 amount = _amount(amountSeed, room, snap);

        Measure memory m = _measure(actor);
        ArgusMigration.EligibilityProof[] memory e = _eligibility(actor);
        vm.prank(actor);
        try mig.lateDepositAndClaim(amount, snap, _proofs[actor], e) {
            _settleLate(actor, m);
        } catch (bytes memory reason) {
            if (bytes4(reason) == ArgusMigration.LateReserveExhausted.selector) ghostReserveShortfalls++;
            assembly {
                revert(add(reason, 32), mload(reason))
            }
        }
    }

    struct Measure {
        uint256 actorNew;
        uint256 oldHeld;
        uint256 quoteHeld;
        uint256 newHeld;
        uint256 deadGross;
        uint256 penalty;
        uint256 reserve;
    }

    function _measure(address actor) private view returns (Measure memory m) {
        m.actorNew = newT.balanceOf(actor);
        m.oldHeld = oldT.balanceOf(address(mig));
        m.quoteHeld = quoteT.balanceOf(address(mig));
        m.newHeld = newT.balanceOf(address(mig));
        m.deadGross = oldT.grossFromWatched(address(0xdEaD));
        m.penalty = mig.totalPenaltyHeld();
        m.reserve = mig.lateReserve();
    }

    function _settleLate(address actor, Measure memory m) private {
        // What the contract forwarded to dEaD is what it credited: the old token's own ledger of transfers out of it.
        uint256 credited = oldT.grossFromWatched(address(0xdEaD)) - m.deadGross;
        uint256 paid = newT.balanceOf(actor) - m.actorNew;
        uint256 kept = mig.totalPenaltyHeld() - m.penalty;
        ghostLateCredited[actor] += credited;
        ghostLatePaid[actor] += paid;
        ghostLateGross += paid + kept;
        ghostPenalty += kept;
        ghostLateCalls++;
        ghostLateToDead += credited;
        if (oldT.balanceOf(address(mig)) > m.oldHeld || quoteT.balanceOf(address(mig)) > m.quoteHeld) ghostInvariant8Violations++;
        if (m.newHeld - newT.balanceOf(address(mig)) != paid) ghostInvariant8Violations++;
        if (m.reserve - mig.lateReserve() != paid + kept) ghostInvariant8Violations++;
        if (paid + kept != Math.mulDiv(credited, mig.rateWad(), 1e18)) ghostInvariant8Violations++;
    }

    function burnAll(uint256 seed) external {
        _rarely(seed, 2);
        uint256 oldBalance = oldT.balanceOf(address(mig));
        uint256 newBalance = newT.balanceOf(address(mig));
        vm.prank(_actor(seed));
        mig.burnAll();
        ghostBurnedOld += oldBalance;
        ghostBurnedNew += newBalance;
    }

    function warp(uint256 secondsSeed, uint256 bigSeed) external {
        uint256 step = bigSeed % 3 == 0 ? bound(secondsSeed, 1 days, 45 days) : bound(secondsSeed, 1, 3 days);
        vm.warp(block.timestamp + step);
    }

    // ---- hostile and stray actions, so invariant 6 faces real attempts ------------------------------

    /// A foreign token legitimately rescued to the owner. Must never touch old or new.
    function rescueForeign(uint256 amountSeed) external {
        foreignT.mint(address(mig), bound(amountSeed, 1, 1e24));
        vm.prank(owner);
        mig.rescue(address(foreignT), safe);
    }

    /// Always reverts while the guards hold. A success is a violation that invariant 6 catches.
    function rescueProtected(uint8 which) external {
        uint256 pick = which % 2;
        // Before depositNewToken no token is `newToken` yet, so the future token is an ordinary foreign token.
        if (pick == 1 && mig.newToken() == address(0)) revert Skip();
        vm.prank(owner);
        mig.rescue(pick == 0 ? address(oldT) : address(newT), owner);
    }

    /// HH5: USDC is no longer protected (no late claim holds it), so a stray send is rescuable.
    function rescueQuote(uint256) external {
        uint256 amount = quoteT.balanceOf(address(mig));
        vm.prank(owner);
        mig.rescue(address(quoteT), safe);
        ghostQuoteRescued += amount;
    }

    /// Direct sends the contract does not credit.
    function donateOld(uint256 amountSeed) external {
        uint256 amount = bound(amountSeed, 1, 1e24);
        // The mock's fee only applies to transfers, so a mint arrives whole.
        oldT.mint(address(mig), amount);
        if (mig.phase() == ArgusMigration.Phase.Burned) ghostAfterBurnOldDonations += amount;
    }

    function donateNew(uint256 amountSeed) external {
        uint256 amount = bound(amountSeed, 1, 1e24);
        newT.mint(address(mig), amount);
        ghostNewDonations += amount;
        if (mig.phase() == ArgusMigration.Phase.Burned) ghostAfterBurnNewDonations += amount;
    }

    /// Stray USDC. Only rescue moves it (HH5).
    function donateQuote(uint256 amountSeed) external {
        uint256 amount = bound(amountSeed, 1, 1e12);
        quoteT.mint(address(mig), amount);
        ghostQuoteDonations += amount;
    }
}
