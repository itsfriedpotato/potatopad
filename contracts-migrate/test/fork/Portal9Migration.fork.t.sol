// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusMigration, Portal9LaunchRecord, V4PoolKey} from "../../src/ArgusMigration.sol";
import {MockERC20} from "../mocks/MockERC20.sol";
import {MockWallet} from "../mocks/MockWallet.sol";
import {MerkleHelper} from "../utils/MerkleHelper.sol";
import {ArcShims} from "./ArcUsdcShim.sol";
import {IPortal9Hook, LaunchParams, Portal9Line} from "./Portal9Line.sol";

interface ISwapRouter02Lite {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256);
}

interface IPool6909 {
    function balanceOf(address owner, uint256 id) external view returns (uint256);
}

/// @notice PRD v1.4 section 8's integration test: the whole migration on an Arc fork at the M1.1 pin. Real KAIRO, its real
///         pool, the real router, Arc's real PoolManager and PositionManager, and the Portal 9 line deployed from the pinned
///         bytecode with a real launch and a real opening buy. USDC moves through the repo's measured shim, because Arc's
///         precompile can't run under forge. Depositors' balances are written with `deal`: the point is the size of the
///         sale, and no set of real holders can be made to deposit on a fork without knowing them all.
contract Portal9MigrationForkTest is Portal9Line {
    address internal constant KAIRO = 0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA;
    address internal constant KAIRO_POOL = 0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db;
    address internal constant SWAP_ROUTER = 0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77;
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;
    /// HH2 (M, 2026-11-20): the migration fee is the plan's feeBps, baseline 0, and KAIRO launches at 0. The contract has no
    /// fee: step 7 is the Safe's own transfer and exists only when feeBps > 0. test_fork_fullMigration_feeBps250 keeps the
    /// configured path proven.
    uint256 internal feeBps;
    uint256 internal constant DAVE_SNAP = 5_000_000e18;
    uint256 internal constant ERIN_SNAP = 4_000_000e18;

    uint256 internal constant ALICE_DEPOSIT = 700_000_000e18;
    uint256 internal constant BOB_DEPOSIT = 100_000_000e18;
    uint256 internal constant CAROL_SNAP = 10_000_000e18;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    /// HH3 (C1): dave sells everything before the sale and buys back after it; erin sells half and keeps half.
    address internal dave = makeAddr("dave");
    address internal erin = makeAddr("erin");
    address internal feeWallet = makeAddr("feeWallet");
    address internal team = makeAddr("kairoTeam");

    bool internal forked;
    MockWallet internal safe;
    ArgusMigration internal mig;
    bytes32[] internal leaves;
    /// HH3: the one checkpoint, at the end of the block holding the Safe's sale (the runbook default).
    address[] internal eAccounts;
    uint256[] internal eAmounts;
    bytes32[] internal eLeaves;
    address internal token;
    address internal hook;

    function setUp() public {
        string memory url = vm.envOr("ARC_RPC_URL", string(""));
        if (bytes(url).length == 0) {
            console2.log("SKIPPED: ARC_RPC_URL is not set, so the real Portal 9 integration did NOT run. This is not a pass.");
            return;
        }
        vm.createSelectFork(url, LIVE_BLOCK);
        forked = true;
        assertEq(block.chainid, 5042);
        assertGt(PM.code.length, 0, "Arc's real PoolManager");
        assertGt(POSM.code.length, 0, "Arc's real PositionManager");
        ArcShims.install();
        _useLiveLine();
        safe = new MockWallet();
        mig = new ArgusMigration(KAIRO, USDC, KAIRO_POOL, address(portal9), address(safe), 14 days, 90 days, 2_500, 30 days);
    }

    function _skipUnlessForked() internal {
        if (!forked) vm.skip(true);
    }

    function _proof(uint256 i) internal view returns (bytes32[] memory) {
        return MerkleHelper.proof(leaves, i);
    }

    /// HH3: `who`'s leaf and proof in the checkpoint.
    function _elig(address who) internal view returns (ArgusMigration.EligibilityProof[] memory e) {
        e = new ArgusMigration.EligibilityProof[](1);
        for (uint256 i; i < eAccounts.length; i++) {
            if (eAccounts[i] == who) {
                e[0] = ArgusMigration.EligibilityProof({amount: eAmounts[i], proof: MerkleHelper.proof(eLeaves, i)});
                return e;
            }
        }
        revert("not in the checkpoint");
    }

    /// HH3 runbook: after the sale's block, the Safe uploads a checkpoint of every snapshot account at the end of that block:
    /// its KAIRO plus what it had deposited by then. Built here from live state, as tools/migrate-snapshot checkpoint does.
    function _checkpointAtTheSale() internal {
        uint64 saleBlock = uint64(block.number);
        address[5] memory all = [alice, bob, carol, dave, erin];
        bytes32 tag = mig.ELIGIBILITY_TAG();
        for (uint256 i; i < all.length; i++) {
            uint256 a = IERC20(KAIRO).balanceOf(all[i]) + mig.deposited(all[i]);
            eAccounts.push(all[i]);
            eAmounts.push(a);
            eLeaves.push(MerkleHelper.eligibilityLeaf(tag, 0, all[i], a));
        }
        vm.roll(block.number + 1);
        safe.exec(address(mig), abi.encodeCall(mig.addEligibilityRoot, (MerkleHelper.root(eLeaves), saleBlock)));
        assertEq(mig.eligibilityRootCount(), 1);
    }

    /// Open, deposit, withdraw. Alice and Bob deposit on time, Carol doesn't.
    function _depositPhase() internal {
        leaves.push(MerkleHelper.leaf(alice, ALICE_DEPOSIT));
        leaves.push(MerkleHelper.leaf(bob, BOB_DEPOSIT));
        leaves.push(MerkleHelper.leaf(carol, CAROL_SNAP));
        leaves.push(MerkleHelper.leaf(dave, DAVE_SNAP));
        leaves.push(MerkleHelper.leaf(erin, ERIN_SNAP));
        deal(KAIRO, alice, ALICE_DEPOSIT);
        deal(KAIRO, bob, BOB_DEPOSIT);
        deal(KAIRO, carol, CAROL_SNAP);
        deal(KAIRO, dave, DAVE_SNAP);
        deal(KAIRO, erin, ERIN_SNAP);
        assertEq(IERC20(KAIRO).balanceOf(alice), ALICE_DEPOSIT, "deal reached KAIRO's balance slot");
        safe.exec(address(mig), abi.encodeCall(mig.openDeposits, (MerkleHelper.root(leaves), uint64(LIVE_BLOCK), "fork")));
        vm.startPrank(alice);
        IERC20(KAIRO).approve(address(mig), ALICE_DEPOSIT);
        mig.deposit(ALICE_DEPOSIT, ALICE_DEPOSIT, _proof(0));
        vm.stopPrank();
        vm.startPrank(bob);
        IERC20(KAIRO).approve(address(mig), BOB_DEPOSIT);
        mig.deposit(BOB_DEPOSIT, BOB_DEPOSIT, _proof(1));
        vm.stopPrank();
        vm.warp(mig.depositEnd());
        safe.exec(address(mig), abi.encodeCall(mig.withdrawDeposits, (address(safe))));
        assertEq(IERC20(KAIRO).balanceOf(address(safe)), ALICE_DEPOSIT + BOB_DEPOSIT);
        assertEq(IERC20(KAIRO).balanceOf(address(mig)), 0);
    }

    /// Runbook step 6, and step 7 only when feeBps > 0 (HH2): the Safe sells everything through the router, then the
    /// checkpoint at the sale's block is uploaded (HH3).
    function _sellAndTakeFee() internal returns (uint256 net) {
        uint256 amount = IERC20(KAIRO).balanceOf(address(safe));
        safe.exec(KAIRO, abi.encodeCall(IERC20.approve, (SWAP_ROUTER, amount)));
        bytes memory out = safe.exec(
            SWAP_ROUTER,
            abi.encodeCall(
                ISwapRouter02Lite.exactInputSingle,
                (ISwapRouter02Lite.ExactInputSingleParams(KAIRO, USDC, 10_000, address(safe), amount, 1, 0))
            )
        );
        uint256 recovered = abi.decode(out, (uint256));
        console2.log("USDC recovered from the real pool", recovered);
        assertEq(IERC20(KAIRO).balanceOf(address(safe)), 0);
        assertEq(IERC20(USDC).balanceOf(address(safe)), recovered);
        _checkpointAtTheSale();
        uint256 fee = recovered * feeBps / 10_000;
        if (fee != 0) safe.exec(USDC, abi.encodeCall(IERC20.transfer, (feeWallet, fee)));
        net = recovered - fee;
        assertEq(IERC20(USDC).balanceOf(address(safe)), net, feeBps == 0 ? "fee 0: all of the sale goes to the launch" : "less the fee");
    }

    /// A holder's own sale of KAIRO for USDC on the real pool, or the reverse.
    function _swap(address who, address tokenIn, address tokenOut, uint256 amount) internal returns (uint256 out) {
        vm.startPrank(who);
        IERC20(tokenIn).approve(SWAP_ROUTER, amount);
        out = ISwapRouter02Lite(SWAP_ROUTER).exactInputSingle(
            ISwapRouter02Lite.ExactInputSingleParams(tokenIn, tokenOut, 10_000, who, amount, 1, 0)
        );
        vm.stopPrank();
    }

    /// Runbook step 8 (Y3, Y4): one launch, with all remaining USDC as the opening buy, delivered to the Safe.
    function _launch(uint256 net, bool tokenBelowUsdc) internal {
        (, uint256 seed,,,) = portal9.previewTerms(USDC, 100, 100, [uint16(10_000), 0, 0, 0]);
        LaunchParams memory p = _launchParams(address(safe), team, net - seed, 900_000_000e18, tokenBelowUsdc);
        safe.exec(USDC, abi.encodeCall(IERC20.approve, (address(portal9), net)));
        uint256 gasBefore = gasleft();
        bytes memory out = safe.exec(address(portal9), abi.encodeCall(portal9.launch, (p)));
        console2.log("launch gas", gasBefore - gasleft());
        token = abi.decode(out, (address));
        assertTrue(portal9.isPortal9Launch(token));
        assertEq(token < USDC, tokenBelowUsdc);
        assertEq(IERC20(USDC).balanceOf(address(safe)), 0, "Y4: no leftover USDC");
        hook = portal9.launches(token).hook;

        uint256 got = IERC20(token).balanceOf(address(safe));
        console2.log("opening buy, new tokens", got);
        console2.log("opening buy, bps of supply", got * 10_000 / 1e27);
        // Uncapped (AF-100): the share follows the USDC the sale recovered, so it moves with the pool. About 95% at M1.1's block
        // 29,194,401; 92.37% on the live line at LIVE_BLOCK 31,489,000 (M1.8). The floor is the launch's own minTokensOut.
        assertGe(got, 900_000_000e18, "the opening buy took over 90% of supply, uncapped (AF-100)");

        // Y3: well past the bond, and the opening buy did not latch it.
        (, int24 tick) = _slot0(portal9.launches(token).poolId);
        (int24 bondTick,) = IPortal9Hook(hook).bondTickLive();
        assertTrue(USDC < token ? tick <= bondTick : tick >= bondTick, "the opening buy crossed the bond level");
        assertFalse(IPortal9Hook(hook).bonded(), "Y3: the opening buy never latches the bond");
    }

    /// Runbook step 9: every new token the Safe holds, and the rate from that.
    function _depositNewToken() internal returns (uint256 amount, uint256 rate) {
        amount = IERC20(token).balanceOf(address(safe));
        rate = amount * 1e18 / mig.totalDeposited();
        safe.exec(token, abi.encodeCall(IERC20.approve, (address(mig), amount)));
        safe.exec(address(mig), abi.encodeCall(mig.depositNewToken, (token, amount, rate)));
        assertEq(mig.outstanding(), mig.totalDeposited() * rate / 1e18);
        assertEq(IERC20(token).balanceOf(address(safe)), 0);
        assertEq(IERC20(token).balanceOf(address(mig)), amount);
        (,,,, address storedHook) = mig.newTokenPoolKey();
        assertEq(storedHook, hook);
    }

    uint256 internal depositedAmount;
    uint256 internal rate_;

    function _fullMigration(bool tokenBelowUsdc) internal {
        _depositPhase();
        _launch(_sellAndTakeFee(), tokenBelowUsdc);
        (depositedAmount, rate_) = _depositNewToken();

        // The 3-second surcharge is long over (Y6), and this is a later block.
        vm.warp(block.timestamp + 1 hours);
        vm.roll(block.number + 7_200);
        assertEq(IPortal9Hook(hook).currentSurchargeBps(carol, true), 0);

        // Claim: Alice claims, Bob never does (AR-6).
        vm.prank(alice);
        mig.claim();
        assertEq(IERC20(token).balanceOf(alice), ALICE_DEPOSIT * rate_ / 1e18);

        uint256 penalty = _lateClaimThroughTheRealPools();
        _burnAtDay90(penalty);
    }

    function _lateClaimThroughTheRealPools() internal returns (uint256 penalty) {
        uint256 escrowBefore = IPool6909(PM).balanceOf(IPortal9Hook(hook).escrow(), uint256(uint160(USDC)));
        uint256 poolKairoBefore = IERC20(KAIRO).balanceOf(KAIRO_POOL);
        uint256 poolUsdcBefore = IERC20(USDC).balanceOf(KAIRO_POOL);
        uint256 migBefore = IERC20(token).balanceOf(address(mig));
        vm.startPrank(carol);
        IERC20(KAIRO).approve(address(mig), CAROL_SNAP);
        uint256 gasBefore = gasleft();
        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, _proof(2), _elig(carol), 1, 1, block.timestamp);
        console2.log("lateDepositAndClaim gas, real pools", gasBefore - gasleft());
        vm.stopPrank();

        uint256 usdcMid = poolUsdcBefore - IERC20(USDC).balanceOf(KAIRO_POOL);
        uint256 payout = IERC20(token).balanceOf(carol);
        penalty = IERC20(token).balanceOf(address(mig)) - migBefore;
        console2.log("late: KAIRO in", CAROL_SNAP);
        console2.log("late: USDC mid", usdcMid);
        console2.log("late: new gross", payout + penalty);
        console2.log("late: payout", payout);
        console2.log("late: penalty", penalty);
        assertGt(usdcMid, 0);
        assertEq(IERC20(KAIRO).balanceOf(KAIRO_POOL), poolKairoBefore + CAROL_SNAP, "R-7 sold all of it into sourcePool");
        assertEq(IERC20(KAIRO).balanceOf(address(mig)), 0, "invariant 8");
        assertEq(IERC20(USDC).balanceOf(address(mig)), 0, "invariant 8");
        assertEq(payout, (payout + penalty) * 7_500 / 10_000, "75% floor");
        assertEq(mig.totalPenaltyHeld(), penalty);
        assertGt(penalty, 0);
        assertEq(mig.lateDeposited(carol), CAROL_SNAP);
        // The buy paid the launch's tax, in the quote, booked to the escrow (R-HOOK-3), on the input.
        uint256 tax = (usdcMid * 100 + 9_999) / 10_000;
        uint256 toEscrow = IPool6909(PM).balanceOf(IPortal9Hook(hook).escrow(), uint256(uint160(USDC))) - escrowBefore;
        assertEq(toEscrow, tax, "ceil(gross * 1%), the hook's own formula, all to the escrow with the dividends lane at 0");
        // A public swap may latch the bond, and this one does: its opening tick is past the level the opening buy left it at.
        assertTrue(IPortal9Hook(hook).bonded(), "the first public-class swap past the bond latches it");
        assertGe(IERC20(token).balanceOf(address(mig)), mig.outstanding() + mig.totalPenaltyHeld(), "invariant 7");
    }

    /// Day 90: the penalty and Bob's unclaimed entitlement are burned, by anyone.
    function _burnAtDay90(uint256 penalty) internal {
        vm.warp(mig.burnAt());
        uint256 deadBefore = IERC20(token).balanceOf(DEAD);
        uint256 left = IERC20(token).balanceOf(address(mig));
        assertEq(left, depositedAmount - ALICE_DEPOSIT * rate_ / 1e18 + penalty);
        console2.log("burned at day 90, new tokens", left);
        console2.log("of which penalty", penalty);
        mig.burnAll();
        assertEq(IERC20(token).balanceOf(DEAD), deadBefore + left, "the penalty and everything else, to dEaD");
        assertEq(IERC20(token).balanceOf(address(mig)), 0, "invariant 9");
        assertEq(IERC20(KAIRO).balanceOf(address(mig)), 0, "invariant 9");
        assertEq(mig.totalPenaltyHeld(), 0);
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Burned));
        assertEq(IERC20(token).balanceOf(address(safe)), 0, "the Safe kept none of it");
    }

    function test_fork_fullMigration_usdcIsCurrency0() public {
        _skipUnlessForked();
        _fullMigration(false);
    }

    function test_fork_fullMigration_usdcIsCurrency1() public {
        _skipUnlessForked();
        _fullMigration(true);
    }

    /// HH2: the configured path still works: a 2.5% fee leaves the Safe at step 7 and the launch takes the rest.
    function test_fork_fullMigration_feeBps250() public {
        _skipUnlessForked();
        feeBps = 250;
        _fullMigration(false);
        assertGt(IERC20(USDC).balanceOf(feeWallet), 0, "step 7 ran");
    }

    /// HH3 (C1), Review 10's attack on the real pools. dave sells all of his KAIRO before the sale and erin half of hers; the
    /// sale runs and crashes the price; both buy back cheap after the launch. Each late claim is held to what it still held at
    /// the end of the sale's block: dave 0, erin half. carol held through the sale and late-claims her whole snapshot balance.
    function test_fork_C1_dumpBeforeTheSale_buyBackAfter_isCappedByTheCheckpoint() public {
        _skipUnlessForked();
        uint256 erinKept = ERIN_SNAP / 2;
        // The dumps happen after the snapshot, before the Safe's sale: they are what the snapshot can't see.
        _depositPhaseWithDumps(erinKept);
        _launch(_sellAndTakeFee(), false);
        _depositNewToken();
        vm.warp(block.timestamp + 1 hours);
        vm.roll(block.number + 7_200);
        assertEq(eAmounts[3], 0, "dave held nothing at the sale");
        assertEq(eAmounts[4], erinKept, "erin held half");
        assertEq(eAmounts[2], CAROL_SNAP, "carol held through it");
        assertEq(eAmounts[0], ALICE_DEPOSIT, "alice's deposit counts in her checkpoint amount");

        // Both buy back after the sale crashed KAIRO, more than they sold.
        uint256 daveBack = _swap(dave, USDC, KAIRO, IERC20(USDC).balanceOf(dave));
        uint256 erinBack = _swap(erin, USDC, KAIRO, IERC20(USDC).balanceOf(erin));
        console2.log("dave bought back, KAIRO", daveBack);
        console2.log("erin bought back, KAIRO", erinBack);
        assertGt(daveBack, DAVE_SNAP, "the sale crashed the price: the old snapshot balance alone would have paid him more");

        ArgusMigration.EligibilityProof[] memory ed = _elig(dave);
        bytes32[] memory pd = _proof(3);
        (uint256 limit,, uint256 available) = mig.lateClaimLimit(dave, DAVE_SNAP, pd, ed);
        assertEq(limit, 0);
        assertEq(available, 0);
        vm.startPrank(dave);
        IERC20(KAIRO).approve(address(mig), DAVE_SNAP);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 0, 0, DAVE_SNAP));
        mig.lateDepositAndClaim(DAVE_SNAP, DAVE_SNAP, pd, ed, 1, 1, block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 0, 0, 1));
        mig.lateDepositAndClaim(1, DAVE_SNAP, pd, ed, 0, 0, block.timestamp);
        vm.stopPrank();

        ArgusMigration.EligibilityProof[] memory ee = _elig(erin);
        bytes32[] memory pe = _proof(4);
        vm.startPrank(erin);
        IERC20(KAIRO).approve(address(mig), ERIN_SNAP);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, erinKept, 0, erinKept + 1));
        mig.lateDepositAndClaim(erinKept + 1, ERIN_SNAP, pe, ee, 1, 1, block.timestamp);
        mig.lateDepositAndClaim(erinKept, ERIN_SNAP, pe, ee, 1, 1, block.timestamp);
        vm.stopPrank();
        assertEq(mig.lateDeposited(erin), erinKept);

        // The honest holder: unaffected.
        ArgusMigration.EligibilityProof[] memory ec = _elig(carol);
        vm.startPrank(carol);
        IERC20(KAIRO).approve(address(mig), CAROL_SNAP);
        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, _proof(2), ec, 1, 1, block.timestamp);
        vm.stopPrank();
        assertEq(mig.lateDeposited(carol), CAROL_SNAP);
        assertGt(IERC20(token).balanceOf(carol), 0);
    }

    function _depositPhaseWithDumps(uint256 erinKept) internal {
        // After the snapshot and withdrawDeposits, before the Safe's sale, in the same block: what the snapshot can't see.
        _depositPhase();
        _swap(dave, KAIRO, USDC, DAVE_SNAP);
        _swap(erin, KAIRO, USDC, ERIN_SNAP - erinKept);
    }

    /// R-7's bounds against the real pools, each one base unit past the truth. The USDC shim's vm.deal isn't journaled, so
    /// each refusal is wrapped in a state snapshot rather than trusted to unwind.
    function test_fork_lateClaim_minOutsBindOnTheRealPools() public {
        _skipUnlessForked();
        _depositPhase();
        _launch(_sellAndTakeFee(), false);
        _depositNewToken();
        vm.warp(block.timestamp + 1 hours);
        vm.roll(block.number + 7_200);
        vm.startPrank(carol);
        IERC20(KAIRO).approve(address(mig), CAROL_SNAP);
        bytes32[] memory p = _proof(2);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);

        uint256 snap = vm.snapshotState();
        uint256 poolUsdc = IERC20(USDC).balanceOf(KAIRO_POOL);
        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, p, e, 1, 1, block.timestamp);
        uint256 usdcMid = poolUsdc - IERC20(USDC).balanceOf(KAIRO_POOL);
        uint256 payout = IERC20(token).balanceOf(carol);
        vm.revertToState(snap);

        snap = vm.snapshotState();
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.UsdcOutTooLow.selector, usdcMid, usdcMid + 1));
        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, p, e, usdcMid + 1, 1, block.timestamp);
        vm.revertToState(snap);

        snap = vm.snapshotState();
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.NewOutTooLow.selector, payout, payout + 1));
        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, p, e, 1, payout + 1, block.timestamp);
        vm.revertToState(snap);

        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, p, e, usdcMid, payout, block.timestamp);
        vm.stopPrank();
        assertEq(IERC20(token).balanceOf(carol), payout, "exactly the bound");
    }

    /// R-5 against the real Portal: a real token that was never launched is refused, and the launch's own record passes.
    function test_fork_R5_realPortalRefusesATokenItNeverLaunched() public {
        _skipUnlessForked();
        _depositPhase();
        MockERC20 stranger = new MockERC20(18, 0);
        stranger.mint(address(safe), 1e27);
        safe.exec(address(stranger), abi.encodeCall(IERC20.approve, (address(mig), 1e27)));
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.NotAPortal9Launch.selector, address(stranger)));
        safe.exec(address(mig), abi.encodeCall(mig.depositNewToken, (address(stranger), 1e27, 1e18)));
    }

    /// The key R-5 derives is the key the pool really has: its id is what the Portal recorded and the manager has a live pool.
    function test_fork_R5_derivedKeyIsTheRealPool() public {
        _skipUnlessForked();
        _depositPhase();
        _launch(_sellAndTakeFee(), false);
        _depositNewToken();
        (address c0, address c1, uint24 fee, int24 spacing, address hooks) = mig.newTokenPoolKey();
        Portal9LaunchRecord memory r = portal9.launches(token);
        assertEq(keccak256(abi.encode(c0, c1, fee, spacing, hooks)), r.poolId);
        (uint160 sqrtPriceX96,) = _slot0(r.poolId);
        assertGt(sqrtPriceX96, 0, "the PoolManager knows this pool");
        assertGt(_liquidity(r.poolId), 0);
        assertEq(mig.poolManager(), PM);
    }

    /// Audit round 1, L-2, accepted and pinned here. Nothing stops a late claim inside the launch's 3-second surcharge window.
    /// There it pays far less than the penalty alone explains, and the claimer's own minNewOut is the only protection. The
    /// runbook's order makes this hard to reach: the Safe would have to deposit within 3 seconds of launching.
    function test_fork_L2_surchargeWindow_onlyMinNewOutProtects() public {
        _skipUnlessForked();
        _depositPhase();
        _launch(_sellAndTakeFee(), false);
        _depositNewToken();
        assertGt(IPortal9Hook(hook).currentSurchargeBps(carol, true), 0, "the window is live");
        vm.startPrank(carol);
        IERC20(KAIRO).approve(address(mig), CAROL_SNAP);
        bytes32[] memory p = _proof(2);
        ArgusMigration.EligibilityProof[] memory e = _elig(carol);

        uint256 snap = vm.snapshotState();
        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, p, e, 1, 1, block.timestamp);
        uint256 inWindow = IERC20(token).balanceOf(carol);
        vm.revertToState(snap);

        snap = vm.snapshotState();
        vm.warp(block.timestamp + 3);
        vm.roll(block.number + 6);
        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, p, e, 1, 1, block.timestamp);
        uint256 afterWindow = IERC20(token).balanceOf(carol);
        vm.revertToState(snap);
        console2.log("payout inside the window", inWindow);
        console2.log("payout after the window", afterWindow);
        assertLt(inWindow, afterWindow / 2, "the surcharge costs far more than the penalty");

        // A minimum quoted for after the window refuses the same claim inside it.
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.NewOutTooLow.selector, inWindow, afterWindow));
        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, p, e, 1, afterWindow, block.timestamp);
        vm.stopPrank();
    }

    /// Audit round 1, L-1, accepted and pinned here. R-5 proves "a Portal 9 launch quoted in USDC", as the PRD asks, and not
    /// "the launch the Safe made". A stranger's look-alike launch at 10% taxes passes if the signers sign its address, and the
    /// move to Claiming can't be undone. Checking the address against the launch is a runbook step.
    function test_fork_L1_strangersLaunchPassesR5() public {
        _skipUnlessForked();
        _depositPhase();
        address stranger = makeAddr("stranger");
        LaunchParams memory q;
        q.name = "Kairo Reborn";
        q.symbol = "KAIRON";
        q.tokenSalt = keccak256("stranger");
        q.partsSalt = keccak256("stranger parts");
        q.buyTaxBps = 1_000;
        q.sellTaxBps = 1_000;
        q.alloc = [uint16(10_000), 0, 0, 0];
        q.quote = USDC;
        q.payout.wallet = stranger;
        q.openingBuyQuote = 1_000e6;
        q.openingBuyRecipient = stranger;
        q.minTokensOut = 1;
        q.deadline = block.timestamp + 1 hours;
        (q.expectedTermsHash, q.maxSeedQuote,, q.maxLaunchFee,) = portal9.previewTerms(USDC, 1_000, 1_000, q.alloc);
        q.hookSalt = _mineHookSalt(portal9.hookInitCodeHash(stranger, q.partsSalt, USDC, 1_000, 1_000));
        vm.deal(stranger, 2_000e18);
        vm.startPrank(stranger, stranger);
        IERC20(USDC).approve(address(portal9), type(uint256).max);
        address fake = portal9.launch(q);
        uint256 got = IERC20(fake).balanceOf(stranger);
        IERC20(fake).transfer(address(safe), got);
        vm.stopPrank();

        safe.exec(fake, abi.encodeCall(IERC20.approve, (address(mig), got)));
        safe.exec(address(mig), abi.encodeCall(mig.depositNewToken, (fake, got, got * 1e18 / mig.totalDeposited())));
        assertEq(mig.newToken(), fake);
        assertEq(IPortal9Hook(portal9.launches(fake).hook).buyTaxBps(), 1_000);
    }
}
