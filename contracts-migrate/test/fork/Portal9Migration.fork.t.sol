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

/// @notice PRD v2.2's integration test: the whole migration on an Arc fork at the M1.8 pin, under HH5 and HH6. Real KAIRO, its
///         real pool, the real router, Arc's real PoolManager and PositionManager, and the Portal 9 line deployed from the pinned
///         bytecode with a real launch and a real opening buy. USDC moves through the repo's measured shim, because Arc's
///         precompile can't run under forge. Depositors' balances are written with `deal`: the point is the size of the
///         sale, and no set of real holders can be made to deposit on a fork without knowing them all.
///
///         Every test here runs one forge block from withdrawDeposits to the checkpoint, so "the sale's block" is the block the
///         Safe sells in, and a trade before or after the sale in it is exactly HH6's in-block case.
contract Portal9MigrationForkTest is Portal9Line {
    address internal constant KAIRO = 0x3EAd4E80e9e5bC0e01682D7Ee74C4881b040D3EA;
    address internal constant KAIRO_POOL = 0xe59c7FaDA87C866cfFC9261c4E7Cb19848f0F3Db;
    address internal constant SWAP_ROUTER = 0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77;
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;
    /// HH2 (M, 2026-11-20): the migration fee is the plan's feeBps, baseline 0, and KAIRO launches at 0. The contract has no
    /// fee: step 7 is the Safe's own transfer and exists only when feeBps > 0. test_fork_fullMigration_feeBps250 keeps the
    /// configured path proven.
    uint256 internal feeBps;
    uint256 internal constant ALICE_SNAP = 700_000_000e18;
    uint256 internal constant BOB_SNAP = 100_000_000e18;
    uint256 internal constant CAROL_SNAP = 10_000_000e18;
    uint256 internal constant DAVE_SNAP = 5_000_000e18;
    uint256 internal constant ERIN_SNAP = 4_000_000e18;
    uint256 internal constant SNAP_TOTAL = ALICE_SNAP + BOB_SNAP + CAROL_SNAP + DAVE_SNAP + ERIN_SNAP;

    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    /// HH5: carol holds through the sale and late-claims.
    address internal carol = makeAddr("carol");
    /// HH6: dave sells everything in the sale's block before the Safe's sale and buys back after it; erin sells half before the sale
    /// and buys back after it too.
    address internal dave = makeAddr("dave");
    address internal erin = makeAddr("erin");
    address internal feeWallet = makeAddr("feeWallet");
    address internal team = makeAddr("kairoTeam");

    bool internal forked;
    MockWallet internal safe;
    ArgusMigration internal mig;
    bytes32[] internal leaves;
    address[5] internal all;
    uint256[5] internal snapOf;
    /// HH6: balances at the window start (withdrawDeposits, this block) and immediately before the Safe's sale.
    uint256[5] internal atWindowStart;
    uint256[5] internal beforeSale;
    uint256[5] internal endOfSaleBlock;
    /// The one checkpoint (runbook default), and its lateTotal.
    uint256[] internal eAmounts;
    bytes32[] internal eLeaves;
    uint256 internal lateTotal;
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
        all = [alice, bob, carol, dave, erin];
        snapOf = [ALICE_SNAP, BOB_SNAP, CAROL_SNAP, DAVE_SNAP, ERIN_SNAP];
    }

    function _skipUnlessForked() internal {
        if (!forked) vm.skip(true);
    }

    function _proof(uint256 i) internal view returns (bytes32[] memory) {
        return MerkleHelper.proof(leaves, i);
    }

    /// `who`'s leaf and proof in the checkpoint.
    function _elig(uint256 i) internal view returns (ArgusMigration.EligibilityProof[] memory e) {
        e = new ArgusMigration.EligibilityProof[](1);
        e[0] = ArgusMigration.EligibilityProof({amount: eAmounts[i], proof: MerkleHelper.proof(eLeaves, i)});
    }

    function _balances() internal view returns (uint256[5] memory b) {
        for (uint256 i; i < 5; i++) {
            b[i] = IERC20(KAIRO).balanceOf(all[i]);
        }
    }

    /// Open, deposit `onTime[i]` of each snapshot balance, withdraw. The window starts here (withdrawDeposits' block).
    function _depositPhase(uint256[5] memory onTime) internal {
        for (uint256 i; i < 5; i++) {
            leaves.push(MerkleHelper.leaf(all[i], snapOf[i]));
            deal(KAIRO, all[i], snapOf[i]);
        }
        assertEq(IERC20(KAIRO).balanceOf(alice), ALICE_SNAP, "deal reached KAIRO's balance slot");
        safe.exec(address(mig), abi.encodeCall(mig.openDeposits, (MerkleHelper.root(leaves), uint64(LIVE_BLOCK), "fork")));
        for (uint256 i; i < 5; i++) {
            if (onTime[i] == 0) continue;
            vm.startPrank(all[i]);
            IERC20(KAIRO).approve(address(mig), onTime[i]);
            mig.deposit(onTime[i], snapOf[i], _proof(i));
            vm.stopPrank();
        }
        vm.warp(mig.depositEnd());
        safe.exec(address(mig), abi.encodeCall(mig.withdrawDeposits, (address(safe))));
        assertEq(IERC20(KAIRO).balanceOf(address(mig)), 0);
        atWindowStart = _balances();
    }

    /// Runbook step 6 inside one block: dave dumps all and erin half before the Safe's sale (their trades precede it in the block),
    /// the Safe sells everything, dave buys back after the sale. Then step 6a, the checkpoint by HH6's rule, and step 7 if feeBps > 0.
    function _saleBlock() internal returns (uint256 net) {
        _swap(dave, KAIRO, USDC, DAVE_SNAP);
        _swap(erin, KAIRO, USDC, ERIN_SNAP / 2);
        beforeSale = _balances();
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
        // After the sale, same block: dave buys back with everything his dump got him, at the crashed price.
        uint256 daveBack = _swap(dave, USDC, KAIRO, IERC20(USDC).balanceOf(dave));
        console2.log("dave bought back after the sale, KAIRO", daveBack);
        assertGt(daveBack, DAVE_SNAP, "the sale crashed the price: dave holds more KAIRO than he dumped");
        _swap(erin, USDC, KAIRO, IERC20(USDC).balanceOf(erin));
        endOfSaleBlock = _balances();
        _checkpointAtTheSale();
        uint256 fee = recovered * feeBps / 10_000;
        if (fee != 0) safe.exec(USDC, abi.encodeCall(IERC20.transfer, (feeWallet, fee)));
        net = recovered - fee;
        assertEq(IERC20(USDC).balanceOf(address(safe)), net, feeBps == 0 ? "fee 0: all of the sale goes to the launch" : "less the fee");
    }

    /// HH6, as tools/migrate-snapshot checkpoint computes it: the lowest wallet balance from the window start to the sale (here the
    /// two points, since this test knows every transfer in its window), plus the on-time deposit, capped at the snapshot amount.
    /// HH5: lateTotal = the sum of max(0, amount - deposited).
    function _checkpointAtTheSale() internal {
        uint64 saleBlock = uint64(block.number);
        bytes32 tag = mig.ELIGIBILITY_TAG();
        for (uint256 i; i < 5; i++) {
            uint256 low = atWindowStart[i] < beforeSale[i] ? atWindowStart[i] : beforeSale[i];
            uint256 a = low + mig.deposited(all[i]);
            if (a > snapOf[i]) a = snapOf[i];
            eAmounts.push(a);
            eLeaves.push(MerkleHelper.eligibilityLeaf(tag, 0, all[i], a));
            lateTotal += a - mig.deposited(all[i]);
        }
        // The M1.11 rule (end of the sale's block) would have given dave his whole snapshot back.
        assertGe(endOfSaleBlock[3], DAVE_SNAP, "the end-of-block rule would credit dave in full");
        assertEq(eAmounts[3], 0, "HH6: dave held nothing between the window start and the sale");
        assertEq(eAmounts[4], ERIN_SNAP / 2, "HH6: erin held half");
        assertEq(eAmounts[2], CAROL_SNAP, "carol held through it");
        vm.roll(block.number + 1);
        safe.exec(address(mig), abi.encodeCall(mig.addEligibilityRoot, (MerkleHelper.root(eLeaves), saleBlock, lateTotal)));
        assertEq(mig.latestLateTotal(), lateTotal);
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
    function _launch(uint256 net, bool tokenBelowUsdc, uint256 minOut) internal {
        (, uint256 seed,,,) = portal9.previewTerms(USDC, 100, 100, [uint16(10_000), 0, 0, 0]);
        LaunchParams memory p = _launchParams(address(safe), team, net - seed, minOut, tokenBelowUsdc);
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
        assertGe(got, minOut);
        (, int24 tick) = _slot0(portal9.launches(token).poolId);
        (int24 bondTick,) = IPortal9Hook(hook).bondTickLive();
        assertTrue(USDC < token ? tick <= bondTick : tick >= bondTick, "the opening buy crossed the bond level");
        assertFalse(IPortal9Hook(hook).bonded(), "Y3: the opening buy never latches the bond");
    }

    /// Runbook step 9 under HH5: every new token the Safe holds, at rate floor(C * 1e18 / (D + L)).
    function _depositNewToken() internal returns (uint256 c, uint256 rate) {
        c = IERC20(token).balanceOf(address(safe));
        rate = c * 1e18 / (mig.totalDeposited() + lateTotal);
        safe.exec(token, abi.encodeCall(IERC20.approve, (address(mig), c)));
        safe.exec(address(mig), abi.encodeCall(mig.depositNewToken, (token, c, rate)));
        assertEq(mig.rateWad(), rate);
        assertEq(mig.outstanding(), mig.totalDeposited() * rate / 1e18);
        assertEq(mig.lateReserve(), lateTotal * rate / 1e18);
        assertEq(IERC20(token).balanceOf(address(safe)), 0);
        assertEq(IERC20(token).balanceOf(address(mig)), c);
    }

    uint256 internal c_;
    uint256 internal rate_;

    /// The whole migration at one turnout: alice and bob deposit `aliceIn` and `bobIn`; carol, dave and erin don't.
    function _fullMigration(bool tokenBelowUsdc, uint256 aliceIn, uint256 bobIn, uint256 minOut) internal {
        _depositPhase([aliceIn, bobIn, 0, 0, 0]);
        uint256 turnoutBps = (aliceIn + bobIn) * 10_000 / SNAP_TOTAL;
        console2.log("turnout, bps of the snapshot", turnoutBps);
        _launch(_saleBlock(), tokenBelowUsdc, minOut);
        (c_, rate_) = _depositNewToken();
        console2.log("rate, new per old (1e18)", rate_);
        console2.log("D", mig.totalDeposited());
        console2.log("L", lateTotal);

        vm.warp(block.timestamp + 1 hours);
        vm.roll(block.number + 7_200);

        // On time: alice claims, bob never does (AR-6).
        vm.prank(alice);
        mig.claim();
        assertEq(IERC20(token).balanceOf(alice), aliceIn * rate_ / 1e18);

        _honestLateClaim();
        _cappedAttackers();
        _burnAtDay90(aliceIn, bobIn);
    }

    /// carol held through the sale: paid exactly 75% of the on-time rate, from the reserve, touching no pool.
    function _honestLateClaim() internal {
        uint256 poolKairo = IERC20(KAIRO).balanceOf(KAIRO_POOL);
        uint256 poolUsdc = IERC20(USDC).balanceOf(KAIRO_POOL);
        uint256 deadKairo = IERC20(KAIRO).balanceOf(DEAD);
        uint256 reserve = mig.lateReserve();
        uint256 outstanding = mig.outstanding();
        vm.startPrank(carol);
        IERC20(KAIRO).approve(address(mig), CAROL_SNAP);
        uint256 gasBefore = gasleft();
        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, _proof(2), _elig(2));
        console2.log("lateDepositAndClaim gas", gasBefore - gasleft());
        vm.stopPrank();
        uint256 gross = CAROL_SNAP * rate_ / 1e18;
        uint256 payout = gross * 7_500 / 10_000;
        console2.log("late: KAIRO in", CAROL_SNAP);
        console2.log("late: payout", payout);
        console2.log("late: penalty", gross - payout);
        assertEq(IERC20(token).balanceOf(carol), payout, "exactly 75% of the on-time rate");
        assertEq(mig.totalPenaltyHeld(), gross - payout);
        assertEq(mig.lateReserve(), reserve - gross);
        assertEq(mig.outstanding(), outstanding, "on-time untouched");
        assertEq(IERC20(KAIRO).balanceOf(DEAD), deadKairo + CAROL_SNAP, "carol's KAIRO went to dEaD");
        assertEq(IERC20(KAIRO).balanceOf(KAIRO_POOL), poolKairo, "no swap: the KAIRO pool is untouched");
        assertEq(IERC20(USDC).balanceOf(KAIRO_POOL), poolUsdc);
        assertEq(IERC20(KAIRO).balanceOf(address(mig)), 0);
        assertEq(IERC20(USDC).balanceOf(address(mig)), 0);
        assertFalse(IPortal9Hook(hook).bonded(), "no late claim trades on the new pool any more");
    }

    /// dave (dumped in the sale's block before the sale, bought back after) is held to 0; erin to the half she kept.
    function _cappedAttackers() internal {
        (uint256 limit,, uint256 available) = mig.lateClaimLimit(dave, DAVE_SNAP, _proof(3), _elig(3));
        assertEq(limit, 0);
        assertEq(available, 0);
        ArgusMigration.EligibilityProof[] memory ed = _elig(3);
        bytes32[] memory pd = _proof(3);
        vm.startPrank(dave);
        IERC20(KAIRO).approve(address(mig), DAVE_SNAP);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 0, 0, DAVE_SNAP));
        mig.lateDepositAndClaim(DAVE_SNAP, DAVE_SNAP, pd, ed);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, 0, 0, 1));
        mig.lateDepositAndClaim(1, DAVE_SNAP, pd, ed);
        vm.stopPrank();

        uint256 erinKept = ERIN_SNAP / 2;
        ArgusMigration.EligibilityProof[] memory ee = _elig(4);
        bytes32[] memory pe = _proof(4);
        vm.startPrank(erin);
        IERC20(KAIRO).approve(address(mig), ERIN_SNAP);
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.ExceedsEligibleBalance.selector, erinKept, 0, erinKept + 1));
        mig.lateDepositAndClaim(erinKept + 1, ERIN_SNAP, pe, ee);
        mig.lateDepositAndClaim(erinKept, ERIN_SNAP, pe, ee);
        vm.stopPrank();
        assertEq(IERC20(token).balanceOf(erin), (erinKept * rate_ / 1e18) * 7_500 / 10_000);
    }

    /// Day 90: bob's unclaimed entitlement, the unclaimed reserve (alice's and dave's unused quota), the penalties and the dust are
    /// burned, by anyone. Every new token reconciles to the raw unit: C = claimed + paid late + burned.
    function _burnAtDay90(uint256 aliceIn, uint256 bobIn) internal {
        vm.warp(mig.burnAt());
        uint256 left = IERC20(token).balanceOf(address(mig));
        uint256 dust = c_ - mig.totalDeposited() * rate_ / 1e18 - lateTotal * rate_ / 1e18;
        uint256 onTimeLeft = mig.totalDeposited() * rate_ / 1e18 - aliceIn * rate_ / 1e18;
        assertGe(onTimeLeft, bobIn * rate_ / 1e18, "bob's entitlement is still there");
        assertEq(left, onTimeLeft + mig.lateReserve() + mig.totalPenaltyHeld() + dust);
        uint256 deadBefore = IERC20(token).balanceOf(DEAD);
        console2.log("burned at day 90, new tokens", left);
        console2.log("of which unclaimed reserve", mig.lateReserve());
        console2.log("of which penalties", mig.totalPenaltyHeld());
        console2.log("of which dust", dust);
        mig.burnAll();
        assertEq(IERC20(token).balanceOf(DEAD), deadBefore + left);
        assertEq(mig.totalClaimed() + mig.totalLatePaid() + left, c_, "every new token: claimed, paid late or burned");
        assertEq(IERC20(token).balanceOf(address(mig)), 0);
        assertEq(IERC20(KAIRO).balanceOf(address(mig)), 0);
        assertEq(mig.lateReserve(), 0);
        assertEq(mig.totalPenaltyHeld(), 0);
        assertEq(uint8(mig.phase()), uint8(ArgusMigration.Phase.Burned));
        assertEq(IERC20(token).balanceOf(address(safe)), 0, "the Safe kept none of it");
    }

    function test_fork_fullMigration_usdcIsCurrency0() public {
        _skipUnlessForked();
        _fullMigration(false, ALICE_SNAP, BOB_SNAP, 1);
    }

    function test_fork_fullMigration_usdcIsCurrency1() public {
        _skipUnlessForked();
        _fullMigration(true, ALICE_SNAP, BOB_SNAP, 1);
    }

    /// HH5 at about 50% and 10% turnout: the same rate for every KAIRO held through the sale, 75% of it for late claims.
    function test_fork_HH5_turnout50() public {
        _skipUnlessForked();
        _fullMigration(false, ALICE_SNAP / 2 + 10_000_000e18, BOB_SNAP / 2, 1);
    }

    function test_fork_HH5_turnout10() public {
        _skipUnlessForked();
        _fullMigration(false, ALICE_SNAP / 10, BOB_SNAP / 10, 1);
    }

    /// HH2: the configured path still works: a 2.5% fee leaves the Safe at step 7 and the launch takes the rest.
    function test_fork_fullMigration_feeBps250() public {
        _skipUnlessForked();
        feeBps = 250;
        _fullMigration(false, ALICE_SNAP, BOB_SNAP, 1);
        assertGt(IERC20(USDC).balanceOf(feeWallet), 0, "step 7 ran");
    }

    /// R-5 against the real Portal: a real token that was never launched is refused.
    function test_fork_R5_realPortalRefusesATokenItNeverLaunched() public {
        _skipUnlessForked();
        _depositPhase([ALICE_SNAP, BOB_SNAP, 0, 0, 0]);
        _saleBlock();
        MockERC20 stranger = new MockERC20(18, 0);
        stranger.mint(address(safe), 1e27);
        safe.exec(address(stranger), abi.encodeCall(IERC20.approve, (address(mig), 1e27)));
        vm.expectRevert(abi.encodeWithSelector(ArgusMigration.NotAPortal9Launch.selector, address(stranger)));
        safe.exec(address(mig), abi.encodeCall(mig.depositNewToken, (address(stranger), 1e27, 1e18)));
    }

    /// The key R-5 derives is the key the pool really has: its id is what the Portal recorded and the manager has a live pool.
    function test_fork_R5_derivedKeyIsTheRealPool() public {
        _skipUnlessForked();
        _depositPhase([ALICE_SNAP, BOB_SNAP, 0, 0, 0]);
        _launch(_saleBlock(), false, 1);
        _depositNewToken();
        Portal9LaunchRecord memory r = portal9.launches(token);
        (address c0, address c1) = USDC < token ? (USDC, token) : (token, USDC);
        assertEq(keccak256(abi.encode(V4PoolKey(c0, c1, 0x800000, 200, r.hook))), r.poolId);
        (uint160 sqrtPriceX96,) = _slot0(r.poolId);
        assertGt(sqrtPriceX96, 0, "the PoolManager knows this pool");
        assertGt(_liquidity(r.poolId), 0);
    }

    /// Audit round 1, L-2, closed by HH5: a late claim inside the launch's 3-second surcharge window pays exactly what it pays after
    /// it. M1.11's late claim bought on the new pool and paid the surcharge; HH5's pays the fixed rate.
    function test_fork_HH5_surchargeWindow_changesNothing() public {
        _skipUnlessForked();
        _depositPhase([ALICE_SNAP, BOB_SNAP, 0, 0, 0]);
        _launch(_saleBlock(), false, 1);
        (, rate_) = _depositNewToken();
        assertGt(IPortal9Hook(hook).currentSurchargeBps(carol, true), 0, "the window is live");
        vm.startPrank(carol);
        IERC20(KAIRO).approve(address(mig), CAROL_SNAP);
        mig.lateDepositAndClaim(CAROL_SNAP, CAROL_SNAP, _proof(2), _elig(2));
        vm.stopPrank();
        assertEq(IERC20(token).balanceOf(carol), (CAROL_SNAP * rate_ / 1e18) * 7_500 / 10_000);
    }

    /// Audit round 1, L-1, accepted and pinned here. R-5 proves "a Portal 9 launch quoted in USDC", as the PRD asks, and not
    /// "the launch the Safe made". A stranger's look-alike launch at 10% taxes passes if the signers sign its address, and the
    /// move to Claiming can't be undone. Checking the address against the launch is a runbook step.
    function test_fork_L1_strangersLaunchPassesR5() public {
        _skipUnlessForked();
        _depositPhase([ALICE_SNAP, BOB_SNAP, 0, 0, 0]);
        _saleBlock();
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
        safe.exec(address(mig), abi.encodeCall(mig.depositNewToken, (fake, got, got * 1e18 / (mig.totalDeposited() + lateTotal))));
        assertEq(mig.newToken(), fake);
        assertEq(IPortal9Hook(portal9.launches(fake).hook).buyTaxBps(), 1_000);
    }
}
