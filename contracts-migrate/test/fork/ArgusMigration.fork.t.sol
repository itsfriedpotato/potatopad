// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusMigration} from "../../src/ArgusMigration.sol";
import {MockERC20} from "../mocks/MockERC20.sol";
import {MockWallet} from "../mocks/MockWallet.sol";
import {MockPoolManager, MockPortal} from "../mocks/MockSwapVenues.sol";
import {MerkleHelper} from "../utils/MerkleHelper.sol";

/// @notice PRD section 8 fork lifecycle against the real KAIRO on Arc, when ARC_RPC_URL is set. Read-only: a
///         fork is local, nothing here reaches the chain. Holders are found on the fork from real Transfer logs,
///         never hard-coded, so the test cannot go stale.
contract ArgusMigrationForkTest is Test {
    address internal constant KAIRO = 0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA;
    address internal constant LOOKALIKE = 0xB09fBCe91FcC0F493207F4EC7BF5317c75902C43;
    address internal constant KAIRO_POOL = 0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db;
    address internal constant V4_POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address internal constant USDC = 0x3600000000000000000000000000000000000000;
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;
    bytes32 internal constant TRANSFER = keccak256("Transfer(address,address,uint256)");

    uint256 internal constant SCAN_WINDOW = 2_000;
    uint256 internal constant SCAN_ROUNDS = 200;
    uint256 internal constant HOLDERS_NEEDED = 3;

    bool internal forked;
    IERC20 internal kairo;
    address[3] internal holders;
    uint256[3] internal balances;

    function setUp() public {
        string memory url = vm.envOr("ARC_RPC_URL", string(""));
        if (bytes(url).length == 0) {
            console2.log("SKIPPED: ARC_RPC_URL is not set, so the fork lifecycle did NOT run. This is not a pass.");
            return;
        }
        vm.createSelectFork(url);
        forked = true;
        kairo = IERC20(KAIRO);
        console2.log("fork chain id", block.chainid);
        console2.log("fork block", block.number);
        require(KAIRO.code.length != 0, "KAIRO has no code on this chain: wrong ARC_RPC_URL");
        _findHolders();
    }

    /// Walks back through real Transfer logs until three distinct addresses that still hold KAIRO turn up.
    function _findHolders() internal {
        bytes32[] memory topics = new bytes32[](1);
        topics[0] = TRANSFER;
        uint256 found;
        uint256 scanned;
        uint256 to = block.number;
        for (uint256 round; round < SCAN_ROUNDS && found < HOLDERS_NEEDED; round++) {
            uint256 from = to > SCAN_WINDOW ? to - SCAN_WINDOW : 0;
            VmSafe.EthGetLogs[] memory logs = vm.eth_getLogs(from, to, KAIRO, topics);
            for (uint256 i = logs.length; i > 0 && found < HOLDERS_NEEDED; i--) {
                scanned++;
                address candidate = address(uint160(uint256(logs[i - 1].topics[2])));
                if (!_eligible(candidate, found)) continue;
                holders[found] = candidate;
                balances[found] = kairo.balanceOf(candidate);
                found++;
            }
            if (from == 0) break;
            to = from - 1;
        }
        console2.log("Transfer logs scanned", scanned);
        require(found == HOLDERS_NEEDED, "fewer than three live KAIRO holders found: n is too small to prove anything");
    }

    function _eligible(address candidate, uint256 found) internal view returns (bool) {
        if (candidate == address(0) || candidate == DEAD || candidate == KAIRO_POOL) return false;
        if (candidate == V4_POOL_MANAGER || candidate == KAIRO) return false;
        // A contract holder could be a pool or a locker, which the snapshot excludes.
        if (candidate.code.length != 0) return false;
        for (uint256 i; i < found; i++) {
            if (holders[i] == candidate) return false;
        }
        return kairo.balanceOf(candidate) >= 1000;
    }

    function _skipUnlessForked() internal {
        vm.skip(!forked);
    }

    function _tree() internal view returns (bytes32[] memory leaves) {
        leaves = new bytes32[](HOLDERS_NEEDED);
        for (uint256 i; i < HOLDERS_NEEDED; i++) {
            leaves[i] = MerkleHelper.leaf(holders[i], balances[i]);
        }
    }

    function _deposit(ArgusMigration mig, uint256 i, uint256 amount, bytes32[] memory leaves) internal {
        bytes32[] memory proof = MerkleHelper.proof(leaves, i);
        vm.startPrank(holders[i]);
        kairo.approve(address(mig), amount);
        mig.deposit(amount, balances[i], proof);
        vm.stopPrank();
    }

    ArgusMigration internal lifecycleMig;
    MockWallet internal safe;
    MockERC20 internal newToken;
    MockPoolManager internal pm;
    bytes32[] internal lifecycleLeaves;
    uint256 internal credited0;
    uint256 internal credited1;

    function _openAndDeposit() internal {
        safe = new MockWallet();
        // The real KAIRO and its real pool for the V3 leg. The Portal 9 side is a mock here: the integration test
        // (Portal9Migration.fork.t.sol) runs the real one.
        newToken = new MockERC20(18, 0);
        pm = new MockPoolManager(100, 1e30);
        MockPortal portal = new MockPortal(address(pm));
        portal.setLaunch(address(newToken), USDC, address(0x28EC));
        lifecycleMig = new ArgusMigration(KAIRO, USDC, KAIRO_POOL, address(portal), address(safe), 14 days, 90 days, 2_500, 30 days);
        lifecycleLeaves = _tree();
        safe.exec(
            address(lifecycleMig),
            abi.encodeCall(lifecycleMig.openDeposits, (MerkleHelper.root(lifecycleLeaves), uint64(block.number), "fork"))
        );

        // Holder 0 deposits half, holder 1 everything. Credits are measured, so a KAIRO fee cannot skew them.
        uint256 half = balances[0] / 2;
        _deposit(lifecycleMig, 0, half, lifecycleLeaves);
        _deposit(lifecycleMig, 1, balances[1], lifecycleLeaves);
        credited0 = lifecycleMig.deposited(holders[0]);
        credited1 = lifecycleMig.deposited(holders[1]);
        console2.log("credited 0 of sent", credited0, half);
        console2.log("credited 1 of sent", credited1, balances[1]);
        assertGt(credited0, 0);
        assertGt(credited1, 0);
        assertEq(lifecycleMig.totalDeposited(), credited0 + credited1);
        assertEq(kairo.balanceOf(address(lifecycleMig)), lifecycleMig.totalDeposited());
    }

    function _withdrawToSafe() internal {
        vm.warp(lifecycleMig.depositEnd());
        uint256 safeBefore = kairo.balanceOf(address(safe));
        safe.exec(address(lifecycleMig), abi.encodeCall(lifecycleMig.withdrawDeposits, (address(safe))));
        assertGt(kairo.balanceOf(address(safe)), safeBefore);
        assertEq(lifecycleMig.withdrawnAmount(), lifecycleMig.totalDeposited());
        assertEq(kairo.balanceOf(address(lifecycleMig)), 0);
    }

    /// HH3: the checkpoint from live state: each holder's KAIRO plus its deposit, capped at its snapshot balance (HH6). HH5: its
    /// lateTotal is the sum of max(0, amount - deposited).
    ArgusMigration.EligibilityProof[3] internal lifecycleElig;
    uint256 internal lateTotal;

    function _checkpoint() internal {
        bytes32[] memory el = new bytes32[](3);
        uint256[3] memory amounts;
        for (uint256 i; i < 3; i++) {
            amounts[i] = kairo.balanceOf(holders[i]) + lifecycleMig.deposited(holders[i]);
            if (amounts[i] > balances[i]) amounts[i] = balances[i];
            lateTotal += amounts[i] - lifecycleMig.deposited(holders[i]);
            el[i] = MerkleHelper.eligibilityLeaf(lifecycleMig.ELIGIBILITY_TAG(), 0, holders[i], amounts[i]);
        }
        uint64 at = uint64(block.number);
        vm.roll(block.number + 1);
        safe.exec(address(lifecycleMig), abi.encodeCall(lifecycleMig.addEligibilityRoot, (MerkleHelper.root(el), at, lateTotal)));
        for (uint256 i; i < 3; i++) {
            lifecycleElig[i].amount = amounts[i];
            lifecycleElig[i].proof = MerkleHelper.proof(el, i);
        }
    }

    /// HH5: C = 2 * (D + L), so the rate is exactly 2: D * 2 on time, L * 2 reserved for late claims.
    function _depositNewToken() internal {
        _checkpoint();
        uint256 c = (lifecycleMig.totalDeposited() + lateTotal) * 2;
        newToken.mint(address(safe), c);
        safe.exec(address(newToken), abi.encodeCall(newToken.approve, (address(lifecycleMig), c)));
        safe.exec(address(lifecycleMig), abi.encodeCall(lifecycleMig.depositNewToken, (address(newToken), c, 2e18)));
        assertEq(lifecycleMig.outstanding(), lifecycleMig.totalDeposited() * 2);
        assertEq(lifecycleMig.lateReserve(), lateTotal * 2);
    }

    /// HH5: real KAIRO goes from the late claimer to 0x...dEaD, and the real KAIRO pool isn't touched.
    function _claimAndLate() internal {
        vm.prank(holders[0]);
        lifecycleMig.claim();
        assertEq(newToken.balanceOf(holders[0]), credited0 * 2);
        vm.prank(holders[0]);
        vm.expectRevert(ArgusMigration.AlreadyClaimed.selector);
        lifecycleMig.claim();

        bytes32[] memory proof2 = MerkleHelper.proof(lifecycleLeaves, 2);
        uint256 poolKairoBefore = kairo.balanceOf(KAIRO_POOL);
        uint256 deadBefore = kairo.balanceOf(DEAD);
        uint256 quota = lifecycleElig[2].amount;
        vm.startPrank(holders[2]);
        kairo.approve(address(lifecycleMig), quota);
        ArgusMigration.EligibilityProof[] memory e2 = new ArgusMigration.EligibilityProof[](1);
        e2[0] = lifecycleElig[2];
        lifecycleMig.lateDepositAndClaim(quota, balances[2], proof2, e2);
        vm.stopPrank();
        uint256 lateCredited = lifecycleMig.lateDeposited(holders[2]);
        assertEq(lateCredited, quota);
        console2.log("real KAIRO a late claimer sent to dEaD", lateCredited);
        assertEq(kairo.balanceOf(DEAD), deadBefore + lateCredited, "dEaD took all of it");
        assertEq(kairo.balanceOf(KAIRO_POOL), poolKairoBefore, "no sale: the pool is untouched");
        assertEq(kairo.balanceOf(address(lifecycleMig)), 0, "no old tokens stay");
        assertEq(newToken.balanceOf(holders[2]), lateCredited * 2 * 3 / 4, "75% of the on-time rate");
        assertEq(newToken.balanceOf(address(lifecycleMig)), lifecycleMig.outstanding() + lifecycleMig.lateReserve() + lifecycleMig.totalPenaltyHeld(), "both ring-fences intact");
    }

    /// Holder 1 never claims: AR-6, its entitlement burns.
    function _burn() internal {
        vm.warp(lifecycleMig.burnAt());
        uint256 deadOldBefore = kairo.balanceOf(DEAD);
        // A late claim keeps no KAIRO (HH5 sends it to dEaD at once), so a holder's direct send is what proves burnAll moves real KAIRO.
        vm.prank(holders[0]);
        kairo.transfer(address(lifecycleMig), balances[0] - balances[0] / 2);
        uint256 oldLeft = kairo.balanceOf(address(lifecycleMig));
        uint256 newLeft = newToken.balanceOf(address(lifecycleMig));
        assertGt(oldLeft, 0, "a direct send is here, so burnAll has real KAIRO to move");
        assertGt(lifecycleMig.totalPenaltyHeld(), 0);
        lifecycleMig.burnAll();
        console2.log("real KAIRO burnAll moved to dEaD", oldLeft);
        assertEq(kairo.balanceOf(DEAD), deadOldBefore + oldLeft, "dEaD gained exactly the contract's KAIRO");
        assertEq(newToken.balanceOf(DEAD), newLeft);
        assertEq(kairo.balanceOf(address(lifecycleMig)), 0);
        assertEq(newToken.balanceOf(address(lifecycleMig)), 0);
        assertEq(uint8(lifecycleMig.phase()), uint8(ArgusMigration.Phase.Burned));
    }

    function test_fork_fullLifecycle() public {
        _skipUnlessForked();
        console2.log("holder 0", holders[0], balances[0]);
        console2.log("holder 1", holders[1], balances[1]);
        console2.log("holder 2", holders[2], balances[2]);
        _openAndDeposit();
        _withdrawToSafe();
        _depositNewToken();
        _claimAndLate();
        _burn();
    }

    /// Ruling V5: KAIRO accepts a transfer to dEaD from an ordinary holder. M1's L-3 asked this of the real token.
    function test_fork_v5_kairoTransferToDeadSucceeds() public {
        _skipUnlessForked();
        uint256 amount = balances[0] / 2;
        uint256 deadBefore = kairo.balanceOf(DEAD);
        uint256 holderBefore = kairo.balanceOf(holders[0]);
        vm.prank(holders[0]);
        assertTrue(kairo.transfer(DEAD, amount), "transfer returned false");
        console2.log("KAIRO sent to dEaD by a real holder", amount);
        assertEq(kairo.balanceOf(DEAD), deadBefore + amount, "dEaD gained the full amount");
        assertEq(kairo.balanceOf(holders[0]), holderBefore - amount, "holder lost exactly that");
    }

    function giveLookalike(address holder, address mig) external {
        deal(LOOKALIKE, holder, 1e18);
        deal(LOOKALIKE, mig, 1e18);
        vm.prank(holder);
        IERC20(LOOKALIKE).approve(mig, 1e18);
    }

    /// PRD 4: a different token also called Kairo exists. This contract takes KAIRO and only KAIRO: a holder of
    /// the lookalike with no KAIRO gets nothing credited, even with a valid proof and an approval, and lookalike
    /// tokens sent straight to the contract credit nobody. The refusal to configure it as oldToken is in the
    /// deploy script (DeployScript.t.sol), because the constructor stays chain-agnostic (PRD 2.1).
    function test_fork_refusesTheLookalikeToken() public {
        _skipUnlessForked();
        address noKairo = makeAddr("holds-only-the-lookalike");
        assertEq(kairo.balanceOf(noKairo), 0);
        console2.log("lookalike code size on this fork", LOOKALIKE.code.length);

        MockWallet wallet = new MockWallet();
        ArgusMigration mig = new ArgusMigration(KAIRO, USDC, KAIRO_POOL, address(new MockPortal(V4_POOL_MANAGER)), address(wallet), 14 days, 90 days, 2_500, 30 days);
        assertEq(address(mig.oldToken()), KAIRO);
        bytes32 root = MerkleHelper.leaf(noKairo, 1e18);
        wallet.exec(address(mig), abi.encodeCall(mig.openDeposits, (root, uint64(block.number), "fork")));

        // deal() finds the balance slot by probing, which a non-standard token can defeat. If it does, the test
        // still proves the deposit path and says that the donation half did not run.
        if (LOOKALIKE.code.length == 0) {
            console2.log("lookalike has no code here: donation half did not run");
        } else {
            try this.giveLookalike(noKairo, address(mig)) {
                assertEq(IERC20(LOOKALIKE).balanceOf(address(mig)), 1e18);
                console2.log("lookalike donation and approval in place");
            } catch {
                console2.log("could not write lookalike balances: donation half did not run");
            }
        }
        vm.startPrank(noKairo);
        kairo.approve(address(mig), 1e18);
        vm.expectRevert();
        mig.deposit(1e18, 1e18, new bytes32[](0));
        vm.stopPrank();
        assertEq(mig.totalDeposited(), 0, "nothing credited");
        assertEq(mig.deposited(noKairo), 0, "nothing credited");
    }
}
