// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusV4FeeLocker} from "../../src/ArgusV4FeeLocker.sol";
import {ArgusV4Portal, V4LaunchParams} from "../../src/ArgusV4Portal.sol";
import {ArgusV4HookedLocker} from "../../src/ArgusV4HookedLocker.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "../../src/ArgusV4TaxHook.sol";
import {ArgusV4LaunchToken} from "../../src/ArgusV4LaunchToken.sol";
import {ArgusV4RewardTracker} from "../../src/ArgusV4RewardTracker.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArcV4, PoolKey} from "../utils/ArcV4.sol";
import {HookedLineBase, HookedSwapper, ThirdPartyLp} from "./ArgusV4HookedLine.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    EVERY NUMBER IN `ARGUS_V4_HOOKED_LINE_REPORT.md` IS PRODUCED HERE.

    This suite asserts almost nothing. It MEASURES, and prints, so that no
    figure in the report is a recollection, a carried-over spike number, or
    an estimate. Where a figure IS carried over from a prior spike the report
    says so and says which.

    C-24 applies: every quote-leg figure moves through the `0x3600` shim and
    is labelled shim-conditioned in §10 of the report. Token-leg figures are
    a real OpenZeppelin ERC-20's own storage.
//////////////////////////////////////////////////////////////////////////*/
contract HookedMeasureTest is HookedLineBase {
    function setUp() public {
        _fork();
    }

    function test_MEASURE_1a_codeSizes() public {
        _setMode(RewardMode.NONE, 0);
        console2.log("--- pin / chain ---");
        console2.log("fork block", block.number);
        console2.log("chain id", block.chainid);

        bytes memory init = abi.encodePacked(
            type(ArgusV4TaxHook).creationCode,
            abi.encode(
                ArcV4.POOL_MANAGER, address(portal), address(0x1), treasury, ArgusUnits.USDC,
                // NINE arguments: the buy and sell legs are separate
                // immutables and both enter the init code.
                ArcV4.FEE_1PCT, ArcV4.SPACING_1PCT, uint16(500), uint16(500)
            )
        );
        Launched memory M = _launch(500);
        console2.log("--- sizes (bytes) ---");
        console2.log("hook creation code", init.length);
        console2.log("hook runtime code (deployed)", M.hook.code.length);
        console2.log("splitter runtime (deployed impl)", portal.splitterImpl().code.length);
        console2.log("locker runtime (deployed impl)", portal.lockerImpl().code.length);
        console2.log("frozen v4 locker runtime", address(new ArgusV4FeeLocker()).code.length);
        console2.log("splitter clone runtime", M.splitter.code.length);
        console2.log("portal runtime", address(portal).code.length);
    }

    /// @dev SEPARATE FROM THE SIZES, because a launch and eight salt searches in
    ///      one trace ran the test out of memory. Mining is off-chain work in
    ///      production and it is reported in TRIES, never added to a gas figure.
    function test_MEASURE_1b_hookSaltMining() public view {
        console2.log("--- hook salt mining, n = 8, p = 2^-14 ---");
        uint256 total;
        uint256 mn = type(uint256).max;
        uint256 mx;
        for (uint256 i; i < 8; ++i) {
            (,, uint256 tries) =
                _mineHook(address(uint160(0xC0FFEE00 + i)), bytes32(i + 1), uint16(100 + i * 100));
            total += tries;
            if (tries < mn) mn = tries;
            if (tries > mx) mx = tries;
            console2.log("  tries", tries);
        }
        console2.log("mining tries min", mn);
        console2.log("mining tries mean", total / 8);
        console2.log("mining tries max", mx);
    }

    function test_MEASURE_2_launchGasAgainstTheUnhookedPortal() public {
        _setMode(RewardMode.NONE, 0);

        // HOOKED
        bytes32 s = _saltFor(creator, true);
        (bytes32 hs,,) = _mineHook(creator, s, 500);
        vm.prank(creator);
        uint256 g0 = gasleft();
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        portal.launch(_params(500, [uint16(3000), 2000, 0, 5000]), _meta(), s, hs);
        uint256 hookedGas = g0 - gasleft();

        // UNHOOKED, the frozen Portal, same supply and FDV.
        ArgusV4Portal unhooked = new ArgusV4Portal(
            portal.poolManager(), portal.positionManager(), portal.stateView(),
            portal.tokenImpl(), address(new ArgusV4FeeLocker()), treasury, 3_000, 10_000
        );
        bytes32 s2;
        for (uint256 i; i < 8192; ++i) {
            if (unhooked.predictToken(creator, bytes32(i)).code.length == 0) { s2 = bytes32(i); break; }
        }
        vm.prank(creator);
        uint256 g1 = gasleft();
        unhooked.launch(
            V4LaunchParams({name: "u", symbol: "u", totalSupply: SUPPLY, startFdvUsdc6: FDV}), _meta(), s2
        );
        uint256 unhookedGas = g1 - gasleft();

        console2.log("--- launch gas ---");
        console2.log("hooked launch()", hookedGas);
        console2.log("unhooked launch() (frozen Portal, same run)", unhookedGas);
        console2.log("delta", hookedGas > unhookedGas ? hookedGas - unhookedGas : 0);
        console2.log("Arc block gasLimit", block.gaslimit);

        // THE HOOK'S OWN DEPLOY, ISOLATED. The launch delta above also contains
        // a splitter clone, its initialize and two extra exempt entries, so it is
        // NOT the cost of the cardinality decision on its own. This is.
        bytes memory init = abi.encodePacked(
            type(ArgusV4TaxHook).creationCode,
            abi.encode(
                ArcV4.POOL_MANAGER, address(portal), address(0xBEEF), treasury, ArgusUnits.USDC,
                // NINE arguments: the buy and sell legs are separate
                // immutables and both enter the init code.
                ArcV4.FEE_1PCT, ArcV4.SPACING_1PCT, uint16(500), uint16(500)
            )
        );
        bytes32 ich = keccak256(init);
        bytes32 found;
        for (uint256 i = 1; i < 200_000; ++i) {
            address cand = vm.computeCreate2Address(bytes32(i), ich, address(this));
            if ((uint160(cand) & ArgusV4HookFlags.ALL_MASK) == ArgusV4HookFlags.REQUIRED) {
                found = bytes32(i);
                break;
            }
        }
        address deployed;
        uint256 g2 = gasleft();
        assembly ("memory-safe") {
            deployed := create2(0, add(init, 0x20), mload(init), found)
        }
        uint256 hookDeployGas = g2 - gasleft();
        require(deployed != address(0), "hook deploy failed");
        console2.log("CREATE2 of the mined hook, alone", hookDeployGas);
    }

    function test_MEASURE_3a_swapGasTaxed() public {
        _setMode(RewardMode.NONE, 0);
        (uint256 cold, uint256 warm) = _swapGas(_launch(500));
        console2.log("--- swap gas, 500 bps (SHIM-CONDITIONED, not Arc's real swap gas) ---");
        console2.log("taxed cold", cold);
        console2.log("taxed warm", warm);
    }

    function test_MEASURE_3b_swapGasZeroTax() public {
        _setMode(RewardMode.NONE, 0);
        (uint256 cold, uint256 warm) = _swapGas(_launchLegs(0, 1));
        console2.log("--- swap gas, 0 bps, same pool shape ---");
        console2.log("0-tax cold", cold);
        console2.log("0-tax warm", warm);
    }

    function _swapGas(Launched memory L) internal returns (uint256 cold, uint256 warm) {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper a = _newSwapper(L, 20_000_000, 0);
        uint256 g0 = gasleft();
        a.swap(k, z, -int256(5_000_000), _limit(z));
        cold = g0 - gasleft();
        uint256 g1 = gasleft();
        a.swap(k, z, -int256(5_000_000), _limit(z));
        warm = g1 - gasleft();
    }

    function test_MEASURE_4_feeByDirectionAndExactness() public {
        _setMode(RewardMode.NONE, 0);
        console2.log("--- the four cells, 500 bps ---");

        Launched memory A = _launch(500);
        HookedSwapper s1 = _newSwapper(A, 5_000_000, 0);
        bool z = _buyIsZeroForOne(A);
        s1.swap(_key(A), z, -int256(5_000_000), _limit(z));
        console2.log("exact-in  BUY  fee TOKEN(18dp)", IERC20(A.token).balanceOf(A.splitter));
        console2.log("exact-in  BUY  fee QUOTE(6dp) ", IERC20(ArgusUnits.USDC).balanceOf(A.splitter));

        Launched memory B = _launch(500);
        HookedSwapper s2 = _newSwapper(B, 50_000_000, 0);
        bool zb = _buyIsZeroForOne(B);
        s2.swap(_key(B), zb, -int256(50_000_000), _limit(zb));
        uint256 tMid = IERC20(B.token).balanceOf(B.splitter);
        uint256 qMid = IERC20(ArgusUnits.USDC).balanceOf(B.splitter);
        uint256 bal = IERC20(B.token).balanceOf(address(s2));
        s2.swap(_key(B), !zb, -int256(bal / 2), _limit(!zb));
        console2.log("exact-in  SELL fee TOKEN delta ", IERC20(B.token).balanceOf(B.splitter) - tMid);
        console2.log("exact-in  SELL fee QUOTE delta ", IERC20(ArgusUnits.USDC).balanceOf(B.splitter) - qMid);

        Launched memory C = _launch(500);
        HookedSwapper s3 = _newSwapper(C, 50_000_000, 0);
        bool zc = _buyIsZeroForOne(C);
        s3.swap(_key(C), zc, int256(1_000e18), _limit(zc));
        console2.log("exact-out BUY  fee TOKEN(18dp)", IERC20(C.token).balanceOf(C.splitter));
        console2.log("exact-out BUY  fee QUOTE(6dp) ", IERC20(ArgusUnits.USDC).balanceOf(C.splitter));

        Launched memory D = _launch(500);
        HookedSwapper s4 = _newSwapper(D, 50_000_000, 0);
        bool zd = _buyIsZeroForOne(D);
        s4.swap(_key(D), zd, -int256(50_000_000), _limit(zd));
        uint256 tMid2 = IERC20(D.token).balanceOf(D.splitter);
        uint256 qMid2 = IERC20(ArgusUnits.USDC).balanceOf(D.splitter);
        s4.swap(_key(D), !zd, int256(1_000_000), _limit(!zd));
        console2.log("exact-out SELL fee TOKEN delta ", IERC20(D.token).balanceOf(D.splitter) - tMid2);
        console2.log("exact-out SELL fee QUOTE delta ", IERC20(ArgusUnits.USDC).balanceOf(D.splitter) - qMid2);
    }

    function test_MEASURE_5_nonDilution() public {
        _setMode(RewardMode.NONE, 0);
        console2.log("--- non-dilution, identical scenes at 0 and 900 bps ---");
        (uint256 e0, uint256 tax0, uint128 lpLiq0, uint128 tot0) = _scene(0);
        (uint256 e9, uint256 tax9, uint128 lpLiq9, uint128 tot9) = _scene(900);
        console2.log("stranger LP liquidity (both scenes)", uint256(lpLiq0), uint256(lpLiq9));
        console2.log("pool liquidity        (both scenes)", uint256(tot0), uint256(tot9));
        console2.log("stranger earned at   0 bps tax", e0);
        console2.log("stranger earned at 900 bps tax", e9);
        console2.log("tax collected at   0 bps", tax0);
        console2.log("tax collected at 900 bps", tax9);
    }

    struct SceneVars {
        Launched L;
        int24 lo;
        int24 hi;
        ThirdPartyLp lp;
    }

    function _scene(uint16 taxBps)
        internal
        returns (uint256 earned, uint256 taxTaken, uint128 lpLiq, uint128 total)
    {
        SceneVars memory V = _stage(taxBps);
        total = SV.getLiquidity(_poolId(V.L));
        (lpLiq,,) = SV.getPositionInfo(_poolId(V.L), address(V.lp), V.lo, V.hi, 0);
        (earned, taxTaken) = _run(V);
    }

    /// @dev Split from {_scene} purely for the 0.8.24 stack limit.
    function _stage(uint16 taxBps) internal returns (SceneVars memory V) {
        // Dividend folded into liquidity EXPLICITLY: this fixture runs under
        // `RewardMode.NONE`, where the splitter folded it anyway, so the effective
        // weights are unchanged and the Portal's F-1 refusal is not tripped.
        V.L = _launchWith(taxBps, [uint16(3000), 2000, 0, 5000], true);
        bool z = _buyIsZeroForOne(V.L);

        HookedSwapper primer = _newSwapper(V.L, 50_000_000, 0);
        primer.swap(_key(V.L), z, -int256(50_000_000), _limit(z));

        (, int24 tick,,) = SV.getSlot0(_poolId(V.L));
        int24 mid = (tick / ArcV4.SPACING_1PCT) * ArcV4.SPACING_1PCT;
        V.lo = mid - ArcV4.SPACING_1PCT * 10;
        V.hi = mid + ArcV4.SPACING_1PCT * 10;

        V.lp = new ThirdPartyLp();
        fundUsdc6(address(V.lp), 200_000_000);
        HookedSwapper buyer = _newSwapper(V.L, 100_000_000, 0);
        buyer.swap(_key(V.L), z, -int256(100_000_000), _limit(z));
        uint256 bought = IERC20(V.L.token).balanceOf(address(buyer));
        vm.prank(address(buyer));
        IERC20(V.L.token).transfer(address(V.lp), bought);
        V.lp.open(_key(V.L), V.lo, V.hi, 5e15);
    }

    function _run(SceneVars memory V) internal returns (uint256 earned, uint256 taxTaken) {
        bool z = _buyIsZeroForOne(V.L);
        uint256 before = IERC20(V.L.token).balanceOf(V.L.splitter);
        HookedSwapper s = _newSwapper(V.L, 20_000_000, 0);
        s.swap(_key(V.L), z, -int256(20_000_000), _limit(z));
        taxTaken = IERC20(V.L.token).balanceOf(V.L.splitter) - before;

        V.lp.harvest(_key(V.L), V.lo, V.hi);
        int256 f0 = V.lp.lastFees0();
        int256 f1 = V.lp.lastFees1();
        earned = uint256(f0 > 0 ? f0 : int256(0)) + uint256(f1 > 0 ? f1 : int256(0));
    }

    function test_MEASURE_6_liquidityBucketRecursion() public {
        _setMode(RewardMode.NONE, 0);
        // 100% of the post-treasury allocation to liquidity: the worst case for
        // the recursion the splitter's `_payLiquidity` note describes.
        Launched memory L = _launchWith(500, [uint16(0), 0, 0, 10000], true);
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));

        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        // 🔴 DRAIN THE POSITION FIRST. The first revision of this measurement
        // read the splitter's balance before any harvest and then compared later
        // passes against it - so "pass 2" contained the donation AND every LP fee
        // the trading above had accrued and nobody had collected. It reported
        // pass 2 as LARGER than pass 1, which is impossible for a decaying
        // series and is what gave the instrument away. Harvesting first makes the
        // donation the ONLY thing entering the pool from then on.
        ArgusV4HookedLocker(L.locker).collect();
        uint256 pass1 = IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - sp.accountedQuote6();
        console2.log("--- liquidity-bucket recursion, allocation 100% liquidity ---");
        console2.log("pass 1 revenue (quote 6dp), everything harvested", pass1);

        uint256 cumulative;
        for (uint256 i; i < 8; ++i) {
            sp.distribute();
            ArgusV4HookedLocker(L.locker).collect();
            uint256 arrived = IERC20(ArgusUnits.USDC).balanceOf(L.splitter) - sp.accountedQuote6();
            cumulative += arrived;
            console2.log("  pass", i + 2, arrived);
        }
        console2.log("cumulative re-arrivals after pass 1", cumulative);
        console2.log("ratio to pass 1 (x1000)", pass1 == 0 ? 0 : cumulative * 1000 / pass1);
        console2.log("treasury take so far (native 18dp)", treasury.balance);
    }

    function test_MEASURE_7_trackerFunding() public {
        _setMode(RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(500, [uint16(2000), 1000, 6000, 1000], true);
        address tracker = ArgusV4LaunchToken(L.token).rewardTracker();
        ArgusV4RewardTracker T = ArgusV4RewardTracker(payable(tracker));

        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper h = _newSwapper(L, 60_000_000, 0);
        h.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(h));
        h.swap(k, !z, -int256(bal / 3), _limit(!z));

        console2.log("--- tracker funding out of tax revenue ---");
        console2.log("totalDeposited BEFORE", T.totalDeposited());
        console2.log("holder withdrawable BEFORE", T.withdrawableOf(address(h)));
        ArgusV4HookedSplitter(payable(L.splitter)).distribute();
        console2.log("totalDeposited AFTER", T.totalDeposited());
        console2.log("holder withdrawable AFTER", T.withdrawableOf(address(h)));
        console2.log("holder share", T.shareOf(address(h)));
        console2.log("MAX_MINIMUM_SHARE_BPS", T.MAX_MINIMUM_SHARE_BPS());
    }
}
