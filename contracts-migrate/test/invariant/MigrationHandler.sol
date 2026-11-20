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
    // R-7, measured from the token balances around each real call.
    uint256 public ghostSoldToPool;
    uint256 public ghostNewDonations;
    uint256 public ghostLateGross;
    uint256 public ghostPenalty;
    uint256 public ghostLateCalls;
    /// Invariant 8. Set if any successful R-7 call ended holding more old or quote than it began with.
    uint256 public ghostInvariant8Violations;
    uint256 public ghostQuoteDonations;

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
        bytes32[] memory eLeaves = new bytes32[](actors_.length);
        bytes32 tag = keccak256("ArgusMigration.eligibility.v1");
        for (uint256 i; i < actors_.length; i++) {
            leaves[i] = MerkleHelper.leaf(actors_[i], snaps_[i]);
            eLeaves[i] = MerkleHelper.eligibilityLeaf(tag, 0, actors_[i], snaps_[i]);
        }
        for (uint256 i; i < actors_.length; i++) {
            actors.push(actors_[i]);
            snapshotBalance[actors_[i]] = snaps_[i];
            _proofs[actors_[i]] = MerkleHelper.proof(leaves, i);
            _eProofs[actors_[i]] = MerkleHelper.proof(eLeaves, i);
        }
        _eRoot = MerkleHelper.root(eLeaves);
    }

    /// HH3: one neutral checkpoint (every snapshot balance), uploaded before the first depositNewToken, so a late claim is held
    /// to the same limit as before HH3. ArgusMigration.late.t.sol proves checkpoints that lower it.
    mapping(address => bytes32[]) internal _eProofs;
    bytes32 internal _eRoot;

    function _eligibility(address actor) internal view returns (ArgusMigration.EligibilityProof[] memory e) {
        e = new ArgusMigration.EligibilityProof[](1);
        e[0] = ArgusMigration.EligibilityProof({amount: snapshotBalance[actor], proof: _eProofs[actor]});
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
        // is at most a quarter of coverage.
        uint256 amount = required + bound(surplusSeed, 1, required == 0 ? 1e24 : required / 4 + 1);
        if (mig.eligibilityRootCount() == 0 && mig.phase() == ArgusMigration.Phase.Withdrawn) {
            if (block.number < mig.snapshotBlock() + 2) vm.roll(mig.snapshotBlock() + 2);
            vm.prank(owner);
            mig.addEligibilityRoot(_eRoot, uint64(block.number - 1));
        }
        newT.mint(owner, amount);
        // Never startPrank here: a revert leaves it active and every later vm.prank then fails, which makes
        // the rest of the sequence a silent no-op. Measured, not hypothetical: it cost 80% of a campaign.
        vm.prank(owner);
        newT.approve(address(mig), amount);
        vm.prank(owner);
        mig.depositNewToken(address(newT), amount, rate);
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

    /// R-7 through the mock venues. The pool's price moves between calls, and every amount is measured from token balances
    /// around the real call, never read back from the contract being checked.
    function lateDepositAndClaim(uint256 actorSeed, uint256 amountSeed, uint256 priceSeed) external {
        address actor = _actor(actorSeed);
        uint256 snap = snapshotBalance[actor];
        uint256 amount = _amount(amountSeed, snap - mig.deposited(actor) - mig.lateDeposited(actor), snap);
        uint256 price = pool.priceWad();
        pool.setPrice(bound(priceSeed, price - price / 4, price + price / 4 + 1));

        Measure memory m = _measure(actor);
        ArgusMigration.EligibilityProof[] memory e = _eligibility(actor);
        vm.prank(actor);
        mig.lateDepositAndClaim(amount, snap, _proofs[actor], e, 0, 0, block.timestamp);
        _settleLate(actor, m);
    }

    struct Measure {
        uint256 actorNew;
        uint256 oldHeld;
        uint256 quoteHeld;
        uint256 newHeld;
        uint256 poolOld;
        uint256 penalty;
    }

    function _measure(address actor) private view returns (Measure memory m) {
        m.actorNew = newT.balanceOf(actor);
        m.oldHeld = oldT.balanceOf(address(mig));
        m.quoteHeld = quoteT.balanceOf(address(mig));
        m.newHeld = newT.balanceOf(address(mig));
        m.poolOld = oldT.balanceOf(address(pool));
        m.penalty = mig.totalPenaltyHeld();
    }

    function _settleLate(address actor, Measure memory m) private {
        uint256 sold = oldT.balanceOf(address(pool)) - m.poolOld;
        uint256 paid = newT.balanceOf(actor) - m.actorNew;
        uint256 kept = newT.balanceOf(address(mig)) - m.newHeld;
        ghostLateCredited[actor] += sold;
        ghostLatePaid[actor] += paid;
        ghostLateGross += paid + kept;
        ghostPenalty += kept;
        ghostLateCalls++;
        ghostSoldToPool += sold;
        if (oldT.balanceOf(address(mig)) > m.oldHeld || quoteT.balanceOf(address(mig)) > m.quoteHeld) ghostInvariant8Violations++;
        if (mig.totalPenaltyHeld() != m.penalty + kept) ghostInvariant8Violations++;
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

    /// Always reverts while the guards hold. A success is a violation that invariants 6 and 8 catch.
    function rescueProtected(uint8 which) external {
        uint256 pick = which % 3;
        // Before depositNewToken no token is `newToken` yet, so the future token is an ordinary foreign token.
        if (pick == 1 && mig.newToken() == address(0)) revert Skip();
        vm.prank(owner);
        mig.rescue(pick == 0 ? address(oldT) : pick == 1 ? address(newT) : address(quoteT), owner);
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

    /// Stray USDC. No function moves it: rescue refuses it and R-7 only spends its own delta.
    function donateQuote(uint256 amountSeed) external {
        uint256 amount = bound(amountSeed, 1, 1e12);
        quoteT.mint(address(mig), amount);
        ghostQuoteDonations += amount;
    }
}
