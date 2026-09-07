// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Vm} from "forge-std/Vm.sol";

import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";

/// @notice F-6 SWEPT ACROSS HOW FAR BELOW THE RANGE THE PRICE IS PARKED - the
///         one parameter neither prior round swept, and the one that decides
///         whether the uncapped swap moves value. Runs on both trees.
contract VerifyF6SweepTest is HookedLineBase {
    struct Snap {uint256 c; uint256 tq; uint256 tt; address tok;}
    Snap internal sn;

    function _snap(address tok) private {
        sn = Snap({c: creator.balance, tq: treasury.balance, tt: IERC20(tok).balanceOf(treasury), tok: tok});
    }

    function _alloc(uint256 pq, uint256 pt) private {
        emit log_named_string("     alloc", string.concat(
            "processedQ ", vm.toString(pq), "  processedT ", vm.toString(pt),
            "  creator+ ", vm.toString(creator.balance - sn.c),
            "  treasuryQ+ ", vm.toString(treasury.balance - sn.tq),
            "  treasuryT+ ", vm.toString(IERC20(sn.tok).balanceOf(treasury) - sn.tt)));
    }

    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _row(int24 below) private {
        uint256 snap = vm.snapshotState();
        Launched memory L = _launchWith(500, [uint16(0), 10_000, 0, 0], true);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));

        uint256 bal = IERC20(L.token).balanceOf(address(s));
        deal(L.token, address(s), bal * 20);
        try s.swap(_key(L), !z, -int256(bal * 20), TickMath.getSqrtRatioAtTick(L.tickStart - below))
        {} catch {}

        uint128 liq = SV.getLiquidity(_poolId(L));
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        fundUsdc6(L.splitter, 500_000_000);
        vm.roll(block.number + 8);
        _snap(L.token);
        vm.recordLogs();
        uint256 pq;
        uint256 pt;
        try sp.distribute() returns (uint256 a_, uint256 b_) {pq = a_; pt = b_;} catch {}
        _emitRow(below, liq, L.splitter, vm.getRecordedLogs());
        _alloc(pq, pt);
        vm.revertToState(snap);
    }

    function _emitRow(int24 below, uint128 liq, address splitter, Vm.Log[] memory logs) private {
        bytes32 nSig = keccak256("Netted(bool,uint256,uint256,uint160,bool)");
        string memory row = string.concat(
            "ticks below range ", vm.toString(int256(below)),
            "  inRangeLiq ", vm.toString(uint256(liq))
        );
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != splitter || logs[i].topics[0] != nSig) continue;
            (, uint256 a, uint256 b,, bool cap) =
                abi.decode(logs[i].data, (bool, uint256, uint256, uint160, bool));
            row = string.concat(
                row, "  NETTED spent ", vm.toString(a), " got ", vm.toString(b),
                " capped ", cap ? "Y" : "N"
            );
        }
        emit log_named_string("  ", row);
    }

    function test_F6S_sweepHowFarBelowTheRangeThePriceIsParked() public {
        int24[6] memory offs = [int24(50), 100, 200, 300, 390, 400];
        for (uint256 i; i < offs.length; ++i) _row(offs[i]);
    }
}
