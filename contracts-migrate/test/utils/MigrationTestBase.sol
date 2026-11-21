// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Test} from "forge-std/Test.sol";
import {ArgusMigration} from "../../src/ArgusMigration.sol";
import {MockERC20} from "../mocks/MockERC20.sol";
import {MockSourcePool, MockPoolManager, MockPortal} from "../mocks/MockSwapVenues.sol";
import {MerkleHelper} from "./MerkleHelper.sol";

abstract contract MigrationTestBase is Test {
    uint64 internal constant DEPOSIT_DURATION = 14 days;
    uint64 internal constant CLAIM_DURATION = 90 days;
    uint64 internal constant CANCEL_GRACE = 30 days;
    uint16 internal constant PENALTY = 2_500;
    uint64 internal constant SNAPSHOT_BLOCK = 123;
    string internal constant URI = "ipfs://snapshot";
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;
    /// HH3: the contract's ELIGIBILITY_TAG, restated so that building a proof makes no external call (a call would use up a
    /// vm.prank). test_HH3_tagIsTheContracts pins the two together.
    bytes32 internal constant ELIGIBILITY_TAG = keccak256("ArgusMigration.eligibility.v1");

    address internal owner = makeAddr("safe");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal mallory = makeAddr("mallory");
    address internal treasury = makeAddr("treasury");

    uint256 internal constant ALICE_SNAP = 1_000e18;
    uint256 internal constant BOB_SNAP = 500e18;
    uint256 internal constant CAROL_SNAP = 250e18;

    uint256 internal constant BUY_TAX_BPS = 100;
    address internal constant HOOK = address(0x28EC);

    MockERC20 internal oldT;
    MockERC20 internal newT;
    MockERC20 internal usdc;
    MockSourcePool internal pool;
    MockPoolManager internal pm;
    MockPortal internal portal;
    ArgusMigration internal mig;

    address[] internal holders;
    uint256[] internal snaps;
    bytes32[] internal leaves;
    bytes32 internal root;

    /// HH3: the eligibility trees the tests have uploaded, by root index, for whichever migration is under test.
    address[][] internal eHolders;
    uint256[][] internal eAmounts;
    /// HH3: _depositNew uploads a neutral checkpoint (every snapshot balance unchanged) first, so the pre-HH3 late-claim tests
    /// keep their meaning. The C1 tests turn this off and upload their own.
    bool internal autoNeutralRoot = true;

    function _deployBase(uint8 oldDecimals, uint256 oldFeeBps, uint8 newDecimals, uint16 penalty) internal {
        oldT = new MockERC20(oldDecimals, oldFeeBps);
        newT = new MockERC20(newDecimals, 0);
        usdc = new MockERC20(6, 0);
        // 1 whole old token sells for 1 USDC, and 1 net USDC buys 2 whole new tokens, at every decimals pair.
        pool = new MockSourcePool(address(oldT), address(usdc), 1e18 * 1e6 / 10 ** uint256(oldDecimals));
        pm = new MockPoolManager(BUY_TAX_BPS, 2e18 * 10 ** uint256(newDecimals) / 1e6);
        portal = new MockPortal(address(pm));
        portal.setLaunch(address(newT), address(usdc), HOOK);
        mig = _newMigration(penalty);
    }

    function _newMigration(uint16 penalty) internal returns (ArgusMigration) {
        return new ArgusMigration(address(oldT), address(usdc), address(pool), address(portal), owner, DEPOSIT_DURATION, CLAIM_DURATION, penalty, CANCEL_GRACE);
    }

    /// HH5: what a late claim of `oldIn` pays at the migration's fixed rate, computed here and not read from the contract.
    function _expectLate(uint256 oldIn, uint256 penaltyBps) internal view returns (uint256 gross, uint256 payout, uint256 penalty) {
        gross = oldIn * mig.rateWad() / 1e18;
        payout = gross * (10_000 - penaltyBps) / 10_000;
        penalty = gross - payout;
    }

    /// A late claim of `amount` with the holder's own proofs.
    function _late(address holder, uint256 amount) internal {
        uint256 snap = _snapOf(holder);
        bytes32[] memory p = _proofOf(holder);
        ArgusMigration.EligibilityProof[] memory e = _elig(holder);
        vm.prank(holder);
        mig.lateDepositAndClaim(amount, snap, p, e);
    }

    /// HH5: the lateTotal a root over (hs, amounts) states for `m` right now: the sum of max(0, amount - deposited - lateDeposited).
    function _lateTotalOf(ArgusMigration m, address[] memory hs, uint256[] memory amounts) internal view returns (uint256 late) {
        for (uint256 i; i < hs.length; i++) {
            uint256 used = m.deposited(hs[i]) + m.lateDeposited(hs[i]);
            if (amounts[i] > used) late += amounts[i] - used;
        }
    }

    /// HH3: uploads a checkpoint to `m` as the owner, at the newest mined block, and records its tree for _elig.
    function _addRoot(ArgusMigration m, address[] memory hs, uint256[] memory amounts) internal returns (uint256 index) {
        return _addRootWithLate(m, hs, amounts, _lateTotalOf(m, hs, amounts));
    }

    /// HH5: as _addRoot, stating lateTotal by hand.
    function _addRootWithLate(ArgusMigration m, address[] memory hs, uint256[] memory amounts, uint256 late) internal returns (uint256 index) {
        index = m.eligibilityRootCount();
        if (index == 0) {
            delete eHolders;
            delete eAmounts;
        }
        require(eHolders.length == index, "eligibility trees out of step");
        eHolders.push(hs);
        eAmounts.push(amounts);
        if (block.number < SNAPSHOT_BLOCK + 2) vm.roll(SNAPSHOT_BLOCK + 2);
        bytes32 r = MerkleHelper.root(_eLeaves(index));
        vm.prank(owner);
        m.addEligibilityRoot(r, uint64(block.number - 1), late);
    }

    /// HH3: a checkpoint that changes nothing: every snapshot holder at its snapshot balance.
    function _addNeutralRoot(ArgusMigration m) internal returns (uint256) {
        return _addRoot(m, holders, snaps);
    }

    function _eLeaves(uint256 index) internal view returns (bytes32[] memory ls) {
        ls = new bytes32[](eHolders[index].length);
        bytes32 tag = ELIGIBILITY_TAG;
        for (uint256 i; i < ls.length; i++) {
            ls[i] = MerkleHelper.eligibilityLeaf(tag, index, eHolders[index][i], eAmounts[index][i]);
        }
    }

    /// HH3: `holder`'s leaf and proof in every uploaded tree, in root order. A holder missing from a tree gets amount 0 and an
    /// empty proof, which the contract refuses.
    function _elig(address holder) internal view returns (ArgusMigration.EligibilityProof[] memory e) {
        e = new ArgusMigration.EligibilityProof[](eHolders.length);
        for (uint256 k; k < eHolders.length; k++) {
            for (uint256 i; i < eHolders[k].length; i++) {
                if (eHolders[k][i] == holder) {
                    e[k] = ArgusMigration.EligibilityProof({amount: eAmounts[k][i], proof: MerkleHelper.proof(_eLeaves(k), i)});
                    break;
                }
            }
        }
    }

    function _setTree(address[] memory hs, uint256[] memory bs) internal {
        delete holders;
        delete snaps;
        delete leaves;
        for (uint256 i; i < hs.length; i++) {
            holders.push(hs[i]);
            snaps.push(bs[i]);
            leaves.push(MerkleHelper.leaf(hs[i], bs[i]));
        }
        root = MerkleHelper.root(leaves);
    }

    function _defaultTree() internal {
        address[] memory hs = new address[](3);
        uint256[] memory bs = new uint256[](3);
        (hs[0], hs[1], hs[2]) = (alice, bob, carol);
        (bs[0], bs[1], bs[2]) = (ALICE_SNAP, BOB_SNAP, CAROL_SNAP);
        _setTree(hs, bs);
    }

    function _proofOf(address holder) internal view returns (bytes32[] memory) {
        for (uint256 i; i < holders.length; i++) {
            if (holders[i] == holder) return MerkleHelper.proof(leaves, i);
        }
        revert("holder not in tree");
    }

    function _snapOf(address holder) internal view returns (uint256) {
        for (uint256 i; i < holders.length; i++) {
            if (holders[i] == holder) return snaps[i];
        }
        revert("holder not in tree");
    }

    function _fund(address holder, uint256 amount) internal {
        oldT.mint(holder, amount);
        vm.prank(holder);
        oldT.approve(address(mig), type(uint256).max);
    }

    function _open() internal {
        vm.prank(owner);
        mig.openDeposits(root, SNAPSHOT_BLOCK, URI);
    }

    function _deposit(address holder, uint256 amount) internal {
        uint256 snap = _snapOf(holder);
        bytes32[] memory p = _proofOf(holder);
        vm.prank(holder);
        mig.deposit(amount, snap, p);
    }

    function _warpToDepositEnd() internal {
        vm.warp(mig.depositEnd());
    }

    function _withdraw() internal {
        vm.prank(owner);
        mig.withdrawDeposits(owner);
    }

    /// HH5: deposits exactly `amount` new tokens, stating the rate the contract will compute from it.
    function _depositNew(uint256 amount) internal returns (uint256 rate) {
        if (autoNeutralRoot) _addNeutralRoot(mig);
        rate = amount * 1e18 / (mig.totalDeposited() + mig.latestLateTotal());
        newT.mint(owner, amount);
        vm.startPrank(owner);
        newT.approve(address(mig), amount);
        mig.depositNewToken(address(newT), amount, rate);
        vm.stopPrank();
    }

    /// HH5: deposits the fewest new tokens that make the contract's rate exactly `rate`, ceil(rate * (D + L) / 1e18), and returns
    ///      that amount. Keeps a test's fixed rate while the reserve is sized from L.
    function _depositNewAtRate(uint256 rate) internal returns (uint256 amount) {
        if (autoNeutralRoot) _addNeutralRoot(mig);
        amount = Math.mulDiv(rate, mig.totalDeposited() + mig.latestLateTotal(), 1e18, Math.Rounding.Ceil);
        newT.mint(owner, amount);
        vm.startPrank(owner);
        newT.approve(address(mig), amount);
        mig.depositNewToken(address(newT), amount, rate);
        vm.stopPrank();
        require(mig.rateWad() == rate, "the rate isn't the one asked for");
    }
}
