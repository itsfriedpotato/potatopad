// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {ArgusMigration} from "../src/ArgusMigration.sol";
import {MigrationTestBase} from "./utils/MigrationTestBase.sol";

/// @notice PRD section 3: the leaf encoding must match R-2 byte for byte. The fixture is generated, not written
///         by hand: tools/migrate-snapshot/scripts/prove-local.ts ran the real tool, with the real OpenZeppelin
///         merkle-tree library, over a real anvil chain to produce it.
contract MerkleParityTest is MigrationTestBase {
    string internal constant FIXTURE = "test/fixtures/merkle-parity.json";

    string internal json;
    uint256 internal count;
    bytes32 internal fixtureRoot;

    function setUp() public {
        json = vm.readFile(FIXTURE);
        count = vm.parseJsonUint(json, ".holderCount");
        fixtureRoot = vm.parseJsonBytes32(json, ".root");
        _deployBase(18, 0, 18, PENALTY);
        root = fixtureRoot;
    }

    function _holder(uint256 i) internal view returns (address holder, uint256 balance, bytes32[] memory proof) {
        string memory base = string.concat(".holders[", vm.toString(i), "]");
        holder = vm.parseJsonAddress(json, string.concat(base, ".address"));
        balance = vm.parseUint(vm.parseJsonString(json, string.concat(base, ".balance")));
        proof = vm.parseJsonBytes32Array(json, string.concat(base, ".proof"));
    }

    function test_fixture_isNotEmpty() public view {
        // n=0 would turn every loop below into a vacuous pass.
        assertGe(count, 20, "fixture must hold at least 20 holders");
        console2.log("fixture holders", count);
    }

    function test_everyProofInFixture_verifiesThroughDeposit() public {
        _open();
        uint256 total;
        for (uint256 i; i < count; i++) {
            (address holder, uint256 balance, bytes32[] memory proof) = _holder(i);
            assertGt(balance, 0);
            _fund(holder, balance);
            vm.prank(holder);
            mig.deposit(balance, balance, proof);
            assertEq(mig.deposited(holder), balance);
            total += balance;
        }
        assertEq(mig.totalDeposited(), total);
        assertEq(total, vm.parseUint(vm.parseJsonString(json, ".includedTotal")), "tool's total agrees");
    }

    function test_everyProofInFixture_verifiesThroughLateDeposit() public {
        _open();
        _warpToDepositEnd();
        _withdraw();
        // HH3: a neutral checkpoint over the fixture's holders, so the late claim's limit is the snapshot balance.
        autoNeutralRoot = false;
        address[] memory hs = new address[](count);
        uint256[] memory bs = new uint256[](count);
        for (uint256 i; i < count; i++) {
            (hs[i], bs[i],) = _holder(i);
        }
        _addRoot(mig, hs, bs);
        // HH5: C = L makes the rate exactly 1, so every holder's full late claim fits the reserve exactly.
        assertEq(_depositNew(mig.latestLateTotal()), 1e18);
        for (uint256 i; i < count; i++) {
            (address holder, uint256 balance, bytes32[] memory proof) = _holder(i);
            _fund(holder, balance);
            ArgusMigration.EligibilityProof[] memory e = _elig(holder);
            vm.prank(holder);
            mig.lateDepositAndClaim(balance, balance, proof, e);
            assertEq(mig.lateDeposited(holder), balance);
        }
    }

    function test_everyProofInFixture_refusesATamperedBalance() public {
        _open();
        for (uint256 i; i < count; i++) {
            (address holder, uint256 balance, bytes32[] memory proof) = _holder(i);
            vm.prank(holder);
            vm.expectRevert(ArgusMigration.InvalidProof.selector);
            mig.deposit(1, balance + 1, proof);
        }
    }

    function test_everyProofInFixture_refusesTheWrongHolder() public {
        _open();
        for (uint256 i; i < count; i++) {
            (, uint256 balance, bytes32[] memory proof) = _holder(i);
            (address other,,) = _holder((i + 1) % count);
            vm.prank(other);
            vm.expectRevert(ArgusMigration.InvalidProof.selector);
            mig.deposit(1, balance, proof);
        }
    }

    function test_noExcludedAddressInFixture() public view {
        for (uint256 i; i < count; i++) {
            (address holder,,) = _holder(i);
            assertTrue(holder != address(0) && holder != DEAD);
            assertTrue(holder != 0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db);
            assertTrue(holder != 0x8366a39CC670B4001A1121B8F6A443A643e40951);
        }
    }

    function test_fixtureSelfCheckFiguresAddUp() public view {
        uint256 included = vm.parseUint(vm.parseJsonString(json, ".includedTotal"));
        uint256 excluded = vm.parseUint(vm.parseJsonString(json, ".excludedTotal"));
        uint256 supply = vm.parseUint(vm.parseJsonString(json, ".totalSupply"));
        assertEq(included + excluded, supply);
        assertGt(excluded, 0, "the fixture exercised exclusions");
    }
}
