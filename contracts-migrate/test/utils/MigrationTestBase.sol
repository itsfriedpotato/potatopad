// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Test} from "forge-std/Test.sol";
import {ArgusMigration} from "../../src/ArgusMigration.sol";
import {MockERC20} from "../mocks/MockERC20.sol";
import {MerkleHelper} from "./MerkleHelper.sol";

abstract contract MigrationTestBase is Test {
    uint64 internal constant DEPOSIT_DURATION = 14 days;
    uint64 internal constant CLAIM_DURATION = 90 days;
    uint64 internal constant CANCEL_GRACE = 30 days;
    uint16 internal constant PENALTY = 2_500;
    uint64 internal constant SNAPSHOT_BLOCK = 123;
    string internal constant URI = "ipfs://snapshot";
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    address internal owner = makeAddr("safe");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal mallory = makeAddr("mallory");
    address internal treasury = makeAddr("treasury");

    uint256 internal constant ALICE_SNAP = 1_000e18;
    uint256 internal constant BOB_SNAP = 500e18;
    uint256 internal constant CAROL_SNAP = 250e18;

    MockERC20 internal oldT;
    MockERC20 internal newT;
    ArgusMigration internal mig;

    address[] internal holders;
    uint256[] internal snaps;
    bytes32[] internal leaves;
    bytes32 internal root;

    function _deployBase(uint8 oldDecimals, uint256 oldFeeBps, uint8 newDecimals, uint16 penalty) internal {
        oldT = new MockERC20(oldDecimals, oldFeeBps);
        newT = new MockERC20(newDecimals, 0);
        mig = new ArgusMigration(address(oldT), owner, DEPOSIT_DURATION, CLAIM_DURATION, penalty, CANCEL_GRACE);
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

    /// Deposits as much as the surplus bound allows and tops up the rest, which is the runbook's route to a late
    /// reserve above MAX_INITIAL_SURPLUS_BPS.
    function _depositNew(uint256 amount, uint256 rate) internal {
        newT.mint(owner, amount);
        uint256 required = Math.mulDiv(mig.totalDeposited(), rate, 1e18, Math.Rounding.Ceil);
        uint256 first = amount;
        if (mig.totalDeposited() != 0 && amount > required + required / 4) first = required + required / 4;
        vm.startPrank(owner);
        newT.approve(address(mig), amount);
        mig.depositNewToken(address(newT), first, rate);
        if (amount > first) mig.topUp(amount - first);
        vm.stopPrank();
    }
}
