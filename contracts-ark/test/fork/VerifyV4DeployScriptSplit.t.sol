// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {DeployArgusV4} from "../../script/DeployArgusV4.s.sol";
import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4LaunchConfig, RewardConfig, RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusV4Portal, V4LaunchParams, V4TokenMeta} from "../../src/ArgusV4Portal.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {ArgusConstants} from "../../src/types/ArgusTypes.sol";
import {Arc} from "../utils/Arc.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {ArcV4, PoolKey} from "../utils/ArcV4.sol";
import {V4Swapper} from "./SpikeV4Custody.t.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../../src/ArgusV4Portal.sol";
import {ArgusErrors} from "../../src/types/ArgusTypes.sol";
import {DeployArgusV4Harness} from "./DeployArgusV4Script.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    INDEPENDENT VERIFICATION - THE REALISED TREASURY SPLIT AT 1000 bps

    The client's intended value is 1000, a 10/90 split matching the v3 line.
    Everything else in this engagement establishes that 1000 ARRIVES at the
    Portal and is copied into each launch's locker. Nothing measured what it
    PAYS. This file does: the real deploy script builds the set at 1000, a
    token is launched through the Portal it built, a real swap on the real
    Arc v4 PoolManager accrues real quote fees, `collect()` is called by a
    stranger, and the two recipients' balances are read.

    THE CONTROL IS IN THE SAME FILE. `test_V2` repeats the whole thing at
    2500 bps and asserts a DIFFERENT realised share, so a pass at 10.00% is
    not a pass that any bps value would have produced.
//////////////////////////////////////////////////////////////////////////*/
contract VerifyV4DeployScriptSplitTest is Test {
    uint256 internal constant PIN = 19_370_000;
    uint256 internal constant SUPPLY = 1e27;
    uint256 internal constant FDV = 2_500e6;
    uint256 internal constant SWAP_USDC6 = 50_000e6;

    DeployArgusV4Harness internal harness;
    V4Swapper internal swapper;
    address internal treasuryAddr = makeAddr("verifyTreasury");
    address internal creatorAddr = makeAddr("verifyCreator");
    address internal cranker = makeAddr("verifyCranker");

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        require(block.chainid == Arc.CHAIN_ID, "not Arc mainnet");
        ArcPrecompiles.install();
        harness = new DeployArgusV4Harness();
        swapper = new V4Swapper();
    }

    struct Realised {
        uint256 quoteUsdc6;
        uint256 treasuryPaid18;
        uint256 creatorPaid18;
        uint16 bps;
    }

    function _build(uint16 bps) internal returns (DeployArgusV4.Deployed memory d, address token) {
        DeployArgusV4.Config memory c;
        c.treasury = treasuryAddr;
        c.lockerTreasuryBps = bps;
        // Uncapped here: these suites are about wiring, not the dev-buy ceiling.
        c.devBuyMaxBps = 10_000;

        d = harness.deploy(c);
        assertEq(d.portal.lockerTreasuryBps(), bps, "the Portal did not take the configured split");

        vm.prank(creatorAddr);
        d.launchConfig.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 0}));

        vm.prank(creatorAddr);
        token = d.portal.launch(
            V4LaunchParams({name: "REHEARSAL", symbol: "RHRSL", totalSupply: SUPPLY, startFdvUsdc6: FDV}),
            V4TokenMeta({imageURI: "", website: "", twitter: "", telegram: "", description: ""}),
            bytes32(0)
        );
    }

    function _buy(ArgusV4Portal p, address token, bool tokenIsToken0) internal {
        PoolKey memory key = PoolKey({
            currency0: tokenIsToken0 ? token : ArgusUnits.USDC,
            currency1: tokenIsToken0 ? ArgusUnits.USDC : token,
            fee: p.POOL_FEE(),
            tickSpacing: p.TICK_SPACING(),
            hooks: p.HOOKS()
        });
        // token is currency0 => USDC is currency1 => zeroForOne = false.
        bool zeroForOne = !tokenIsToken0;
        vm.deal(address(swapper), ArgusUnits.toNative18(SWAP_USDC6 * 2));
        uint256 usdcBefore = IERC20(ArgusUnits.USDC).balanceOf(address(swapper));
        uint256 tokBefore = IERC20(token).balanceOf(address(swapper));
        swapper.swap(
            key,
            zeroForOne,
            -int256(SWAP_USDC6),
            zeroForOne ? TickMath.MIN_SQRT_RATIO + 1 : TickMath.MAX_SQRT_RATIO - 1
        );
        assertGt(usdcBefore - IERC20(ArgusUnits.USDC).balanceOf(address(swapper)), 0, "the swap spent no quote");
        assertGt(
            IERC20(token).balanceOf(address(swapper)) - tokBefore,
            0,
            "THE SWAP BOUGHT NOTHING - a v4 swap out of range is a silent no-op"
        );
    }

    function _run(uint16 bps) internal returns (Realised memory r) {
        (DeployArgusV4.Deployed memory d, address token) = _build(bps);

        bool tokenIsToken0;
        ArgusV4FeeLocker locker;
        {
            (, , bool t0, address lockerAddr, ) = d.portal.launches(token);
            tokenIsToken0 = t0;
            locker = ArgusV4FeeLocker(payable(lockerAddr));
        }
        assertEq(locker.treasuryBps(), bps, "the CLONE did not inherit the Portal's split");
        assertEq(locker.treasury(), treasuryAddr, "clone treasury");
        assertEq(locker.creator(), creatorAddr, "clone creator");

        _buy(d.portal, token, tokenIsToken0);

        uint256 tBefore = treasuryAddr.balance;
        uint256 crBefore = creatorAddr.balance;
        vm.prank(cranker);
        (uint256 a0, uint256 a1) = locker.collect();

        r.quoteUsdc6 = locker.quoteIsToken0() ? a0 : a1;
        r.treasuryPaid18 = treasuryAddr.balance - tBefore;
        r.creatorPaid18 = creatorAddr.balance - crBefore;
        r.bps = bps;

        assertGt(r.quoteUsdc6, 0, "NO QUOTE FEES COLLECTED - the measurement would be vacuous");
        assertEq(address(locker).balance, 0, "quote residue left on the locker");
        assertEq(cranker.balance, 0, "the cranker took a cut");
    }

    /// @notice THE MEASUREMENT: 1000 bps pays the treasury exactly 10.00%.
    function test_V1_realisedSplitAt1000BpsIsExactlyTenPercent() public {
        Realised memory r = _run(1_000);

        uint256 total = r.treasuryPaid18 + r.creatorPaid18;
        assertEq(total, ArgusUnits.toNative18(r.quoteUsdc6), "the two halves do not sum to the whole");

        // exact, not approximate: the split is integer arithmetic on 6dp.
        uint256 expectedTreasury = ArgusUnits.toNative18((r.quoteUsdc6 * 1_000) / ArgusConstants.BPS);
        assertEq(r.treasuryPaid18, expectedTreasury, "treasury share is not 10.00%");
        assertEq(r.creatorPaid18, ArgusUnits.toNative18(r.quoteUsdc6) - expectedTreasury, "creator share");

        // and stated as a percentage the client can read, to 2dp
        uint256 pctX100 = (r.treasuryPaid18 * 10_000) / total;
        assertEq(pctX100, 1_000, "realised treasury percentage is not 10.00%");

        console2.log("");
        console2.log("=== REALISED SPLIT, MEASURED ON A REHEARSAL LAUNCH ===");
        console2.log("lockerTreasuryBps           ", uint256(r.bps));
        console2.log("quote fees collected (6dp)  ", r.quoteUsdc6);
        console2.log("treasury paid       (18dp)  ", r.treasuryPaid18);
        console2.log("creator  paid       (18dp)  ", r.creatorPaid18);
        console2.log("realised treasury share x100", pctX100);
    }

    /// @notice THE CONTROL. Same code path at 2500 bps pays 25.00%, so the
    ///         10.00% above is a reading of the configured value and not a
    ///         constant the path would have produced anyway.
    function test_V2_control_2500BpsPaysADifferentShare() public {
        Realised memory r = _run(2_500);
        uint256 total = r.treasuryPaid18 + r.creatorPaid18;
        uint256 pctX100 = (r.treasuryPaid18 * 10_000) / total;
        assertEq(pctX100, 2_500, "realised treasury percentage is not 25.00%");
        console2.log("CONTROL: 2500 bps realised share x100", pctX100);
    }

    /// @notice THE ZERO CASE, realised. F-4's whole subject: 0 is legal and
    ///         permanent, and it pays the treasury nothing forever.
    function test_V3_zeroBpsPaysTheTreasuryNothing() public {
        Realised memory r = _run(0);
        assertEq(r.treasuryPaid18, 0, "treasury was paid at 0 bps");
        assertEq(r.creatorPaid18, ArgusUnits.toNative18(r.quoteUsdc6), "creator did not take the whole");
        console2.log("ZERO CASE: treasury paid (18dp)", r.treasuryPaid18);
    }

    /*//////////////////////////////////////////////////////////////
        THE UNREACHABILITY CLAIM, MEASURED RATHER THAN ASSUMED
    //////////////////////////////////////////////////////////////*/

    /// @notice `test_C21` arms a BARE `vm.expectRevert()`, which accepts any
    ///         revert including the collision message it says is unreachable.
    ///         This reads the returndata instead, so "refused ~100 lines
    ///         earlier, on an empty revert" is a measurement.
    function test_V4_theTrackerTokenCollisionRefusalCarriesNoData() public {
        DeployArgusV4.Config memory c;
        c.treasury = treasuryAddr;
        c.lockerTreasuryBps = 1_000;
        // Uncapped here: these suites are about wiring, not the dev-buy ceiling.
        c.devBuyMaxBps = 10_000;
        DeployArgusV4.Deployed memory d = harness.deploy(c);
        d.tokenImpl = d.trackerImpl;

        (bool ok, bytes memory ret) =
            address(harness).staticcall(abi.encodeWithSelector(harness.postflight.selector, d, c));

        assertFalse(ok, "the collision was ADMITTED");
        assertEq(ret.length, 0, "the refusal carried data - it may be the collision assertion after all");
        // and positively: the collision `require` would have carried THIS.
        assertTrue(
            keccak256(ret) != keccak256(abi.encodeWithSignature("Error(string)", "tracker and token implementations collide")),
            "the refusal IS the collision assertion, so it is not unreachable"
        );
        console2.log("C21 refusal returndata length", ret.length);
    }

    /*//////////////////////////////////////////////////////////////
        F-4's SURVEY, MEASURED: ten refused at zero, one legal
    //////////////////////////////////////////////////////////////*/

    function test_V5_tenOfElevenPermanentValuesAreRefusedAtZero() public {
        DeployArgusV4.Config memory c;
        c.treasury = treasuryAddr;
        c.lockerTreasuryBps = 1_000;
        // Uncapped here: these suites are about wiring, not the dev-buy ceiling.
        c.devBuyMaxBps = 10_000;
        DeployArgusV4.Deployed memory d = harness.deploy(c);
        ArgusV4LaunchConfig cfg = d.launchConfig;

        // ---- ArgusV4LaunchToken: four of four refused ----------------------
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4LaunchToken(address(0), ArcV4.POOL_MANAGER, ArgusUnits.USDC, cfg);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4LaunchToken(d.trackerImpl, address(0), ArgusUnits.USDC, cfg);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4LaunchToken(d.trackerImpl, ArcV4.POOL_MANAGER, address(0), cfg);
        vm.expectRevert(ArgusErrors.ZeroAddress.selector);
        new ArgusV4LaunchToken(d.trackerImpl, ArcV4.POOL_MANAGER, ArgusUnits.USDC, ArgusV4LaunchConfig(address(0)));

        // ---- ArgusV4Portal: six addresses refused ---------------------------
        for (uint256 i = 0; i < 6; i++) {
            address pm = i == 0 ? address(0) : ArcV4.POOL_MANAGER;
            address posm = i == 1 ? address(0) : ArcV4.POSITION_MANAGER;
            address sv = i == 2 ? address(0) : ArcV4.STATE_VIEW;
            address ti = i == 3 ? address(0) : d.tokenImpl;
            address li = i == 4 ? address(0) : d.lockerImpl;
            address tr = i == 5 ? address(0) : treasuryAddr;
            vm.expectRevert(ArgusErrors.ZeroAddress.selector);
            new ArgusV4Portal(
                IV4PoolManager(pm), IV4PositionManagerPad(posm), IV4StateView(sv), ti, li, tr, 1_000,
                10_000
            );
        }

        // ---- and the eleventh: ZERO IS ACCEPTED -----------------------------
        ArgusV4Portal zeroSplit = new ArgusV4Portal(
            IV4PoolManager(ArcV4.POOL_MANAGER),
            IV4PositionManagerPad(ArcV4.POSITION_MANAGER),
            IV4StateView(ArcV4.STATE_VIEW),
            d.tokenImpl,
            d.lockerImpl,
            treasuryAddr,
            0,
            10_000
        );
        assertEq(zeroSplit.lockerTreasuryBps(), 0, "0 bps was refused after all");
        console2.log("SURVEY: 10 of 11 permanent values refused at zero; lockerTreasuryBps accepted 0");
    }

    /*//////////////////////////////////////////////////////////////
        THE SECOND ZERO-LEGAL VALUE: PER-LAUNCH, NOT PER-DEPLOY
    //////////////////////////////////////////////////////////////*/

    /// @notice Two creators, two different `minimumShareBalance` values, ONE
    ///         deployed set. That is what "per-launch and creator-chosen"
    ///         means, and it is why it cannot be a deploy-day finding.
    function test_V6_minimumShareBalanceIsPerCreatorAndCannotBeSetAtDeployTime() public {
        (DeployArgusV4.Deployed memory d, address tokenA) = _build(1_000);

        address creatorB = makeAddr("verifyCreatorB");
        vm.prank(creatorB);
        d.launchConfig.setConfig(RewardConfig({mode: RewardMode.QUOTE, minimumShareBalance: 12_345}));
        vm.prank(creatorB);
        address tokenB = d.portal.launch(
            V4LaunchParams({name: "REHEARSAL2", symbol: "RHRS2", totalSupply: SUPPLY, startFdvUsdc6: FDV}),
            V4TokenMeta({imageURI: "", website: "", twitter: "", telegram: "", description: ""}),
            bytes32(uint256(1))
        );

        ArgusV4RewardTracker trA =
            ArgusV4RewardTracker(payable(ArgusV4LaunchToken(payable(tokenA)).rewardTracker()));
        ArgusV4RewardTracker trB =
            ArgusV4RewardTracker(payable(ArgusV4LaunchToken(payable(tokenB)).rewardTracker()));

        // Same deployed set, DIFFERENT permanent floors.
        assertEq(trA.minimumShareBalance(), 0, "creator A did not get 0");
        assertEq(trB.minimumShareBalance(), 12_345, "creator B did not get their own value");
        assertEq(
            ArgusV4LaunchToken(payable(tokenA)).trackerImpl(),
            ArgusV4LaunchToken(payable(tokenB)).trackerImpl(),
            "the two launches are not from one deployed set"
        );
        console2.log("A minimumShareBalance", trA.minimumShareBalance());
        console2.log("B minimumShareBalance", trB.minimumShareBalance());
    }
}
