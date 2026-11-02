// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {CommonBase} from "forge-std/Base.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ArgusMigration} from "../../src/ArgusMigration.sol";
import {MockERC20} from "../mocks/MockERC20.sol";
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

    constructor(
        ArgusMigration mig_,
        MockERC20 oldT_,
        MockERC20 newT_,
        MockERC20 foreignT_,
        address owner_,
        address safe_,
        address[] memory actors_,
        uint256[] memory snaps_,
        uint256 rateMin_,
        uint256 rateMax_
    ) {
        (mig, oldT, newT, foreignT, owner, safe) = (mig_, oldT_, newT_, foreignT_, owner_, safe_);
        (rateMin, rateMax) = (rateMin_, rateMax_);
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

    function depositNewToken(uint256 rateSeed, uint256 surplusSeed) external {
        uint256 rate = bound(rateSeed, rateMin, rateMax);
        uint256 required = Math.mulDiv(mig.totalDeposited(), rate, 1e18, Math.Rounding.Ceil);
        // At most 20% of the deposit above coverage while there are on-time deposits (MAX_INITIAL_SURPLUS_BPS), which
        // is at most a quarter of coverage. topUp in this handler builds anything larger.
        uint256 amount = required + bound(surplusSeed, 1, required == 0 ? 1e24 : required / 4 + 1);
        newT.mint(owner, amount);
        // Never startPrank here: a revert leaves it active and every later vm.prank then fails, which makes
        // the rest of the sequence a silent no-op. Measured, not hypothetical: it cost 80% of a campaign.
        vm.prank(owner);
        newT.approve(address(mig), amount);
        vm.prank(owner);
        mig.depositNewToken(address(newT), amount, rate);
    }

    function topUp(uint256 actorSeed, uint256 amountSeed) external {
        address actor = _actor(actorSeed);
        uint256 amount = bound(amountSeed, 1, 1e24);
        newT.mint(actor, amount);
        vm.prank(actor);
        newT.approve(address(mig), amount);
        vm.prank(actor);
        mig.topUp(amount);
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

    function lateDepositAndClaim(uint256 actorSeed, uint256 amountSeed) external {
        address actor = _actor(actorSeed);
        uint256 snap = snapshotBalance[actor];
        uint256 amount = _amount(amountSeed, snap - mig.deposited(actor) - mig.lateDeposited(actor), snap);
        uint256 balanceBefore = newT.balanceOf(actor);
        uint256 held = oldT.balanceOf(address(mig));
        vm.prank(actor);
        mig.lateDepositAndClaim(amount, snap, _proofs[actor]);
        ghostLateCredited[actor] += oldT.balanceOf(address(mig)) - held;
        ghostLatePaid[actor] += newT.balanceOf(actor) - balanceBefore;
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
    function rescueProtected(bool old) external {
        // Before depositNewToken no token is `newToken` yet, so the future token is an ordinary foreign token.
        if (!old && mig.newToken() == address(0)) revert Skip();
        vm.prank(owner);
        mig.rescue(old ? address(oldT) : address(newT), owner);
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
        if (mig.phase() == ArgusMigration.Phase.Burned) ghostAfterBurnNewDonations += amount;
    }
}
