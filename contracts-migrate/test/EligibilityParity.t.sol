// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {ArgusMigration} from "../src/ArgusMigration.sol";
import {MerkleHelper} from "./utils/MerkleHelper.sol";
import {MigrationTestBase} from "./utils/MigrationTestBase.sol";

/// @notice HH3: the checkpoint leaf must match the contract byte for byte. The fixture is generated, not written by hand:
///         tools/migrate-snapshot/scripts/eligibility-fixture.ts built it with the checkpoint command's own code and the real
///         OpenZeppelin merkle-tree library (`npx tsx scripts/eligibility-fixture.ts --check` holds it current). Every proof in it must
///         verify through the contract's own lateClaimLimit, at exactly the fixture's amount.
contract EligibilityParityTest is MigrationTestBase {
    string internal constant FIXTURE = "test/fixtures/eligibility-parity.json";
    uint256 internal constant BIG = 1e30;

    string internal json;
    uint256 internal count;
    bytes32 internal fixtureRoot;

    function setUp() public {
        json = vm.readFile(FIXTURE);
        count = vm.parseJsonUint(json, ".holderCount");
        fixtureRoot = vm.parseJsonBytes32(json, ".root");
        _deployBase(18, 0, 18, PENALTY);
        autoNeutralRoot = false;
    }

    function _holder(uint256 i) internal view returns (address holder, uint256 amount, bytes32[] memory proof) {
        string memory base = string.concat(".holders[", vm.toString(i), "]");
        holder = vm.parseJsonAddress(json, string.concat(base, ".address"));
        amount = vm.parseUint(vm.parseJsonString(json, string.concat(base, ".amount")));
        proof = vm.parseJsonBytes32Array(json, string.concat(base, ".proof"));
    }

    function test_fixture_isNotEmpty_andUsesTheContractsTag() public view {
        assertGe(count, 20, "fixture must hold at least 20 holders");
        assertEq(vm.parseJsonBytes32(json, ".eligibilityTag"), mig.ELIGIBILITY_TAG());
        assertEq(vm.parseJsonUint(json, ".rootIndex"), 0);
        console2.log("eligibility fixture holders", count);
    }

    function test_everyProofInFixture_givesItsAmountThroughLateClaimLimit() public {
        // A snapshot in which every fixture holder has a balance above any checkpoint amount, so the limit is the checkpoint's.
        address[] memory hs = new address[](count);
        uint256[] memory bs = new uint256[](count);
        uint256 zeros;
        for (uint256 i; i < count; i++) {
            (hs[i],,) = _holder(i);
            bs[i] = BIG;
        }
        _setTree(hs, bs);
        _open();
        _warpToDepositEnd();
        _withdraw();
        vm.roll(SNAPSHOT_BLOCK + 10);
        // HH5: the root's lateTotal is the sum of the fixture's leaves (nobody deposited), and C = L makes the rate exactly 1.
        uint256 late;
        for (uint256 i; i < count; i++) {
            (, uint256 a,) = _holder(i);
            late += a;
        }
        vm.prank(owner);
        mig.addEligibilityRoot(fixtureRoot, SNAPSHOT_BLOCK + 5, late);
        autoNeutralRoot = false;
        assertEq(_depositNew(late), 1e18);
        for (uint256 i; i < count; i++) {
            (address holder, uint256 amount, bytes32[] memory proof) = _holder(i);
            ArgusMigration.EligibilityProof[] memory e = new ArgusMigration.EligibilityProof[](1);
            e[0] = ArgusMigration.EligibilityProof({amount: amount, proof: proof});
            (uint256 limit,, uint256 available) = mig.lateClaimLimit(holder, BIG, _proofOf(holder), e);
            assertEq(limit, amount);
            assertEq(available, amount);
            if (amount == 0) zeros++;
            // One more than the leaf is not in the tree.
            e[0].amount = amount + 1;
            vm.expectRevert(abi.encodeWithSelector(ArgusMigration.InvalidEligibilityProof.selector, 0));
            mig.lateClaimLimit(holder, BIG, _proofOf(holder), e);
        }
        assertGt(zeros, 0, "the fixture has zero leaves");
        // And the leaf the tool wrote is the test helper's, byte for byte.
        (address h0, uint256 a0,) = _holder(0);
        assertEq(MerkleHelper.eligibilityLeaf(mig.ELIGIBILITY_TAG(), 0, h0, a0), keccak256(bytes.concat(keccak256(abi.encode(mig.ELIGIBILITY_TAG(), uint256(0), h0, a0)))));
    }
}
