// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Vm} from "forge-std/Vm.sol";

import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";
import {PoolKey} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
    A-1 ACROSS THE ALLOCATION AXIS.

    `test_A1` asserts `parked == residue` on ONE allocation. The audit of
    rework 2 listed the sweep as something it did NOT do: "I did not sweep the
    allocation axis to bound it." This does.

    It also answers the question the two new bounds raise on the HONEST path:
    the solvency clamp is `min(report, balance - accounted)`, so if it ever
    binds on an honest locker the splitter UNDER-parks and liquidity-allocated
    money is re-split as revenue - A-1 in the other direction. Equality on
    every row is what says it never binds.
//////////////////////////////////////////////////////////////////////////*/

contract VerifyA1SweepTest is HookedLineBase {
    struct R {
        uint256 hQ; uint256 rQ; uint256 nQ;
        uint256 hT; uint256 rT; uint256 nT;
        uint256 pQ; uint256 pT; bool parked;
        uint256 dQ; uint256 dT;
    }
    R internal r;


    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    /// @dev Byte-identical to `Rework3AcceptanceTest`'s own helpers, so this
    ///      sweep drives the same fixture `test_A1` does at every row.
    function _prime(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(k, z, -int256(300_000_000), _limit(z));
    }

    function _tradeBothWays(Launched memory L) internal {
        PoolKey memory k = _key(L);
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 60_000_000, 0);
        s.swap(k, z, -int256(50_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(k, !z, -int256(bal / 3), _limit(!z));
    }

    function _forwards(Vm.Log[] memory logs, address locker, address cur)
        private pure returns (uint256 h, uint256 res, uint256 n)
    {
        bytes32 sig = keccak256("Forwarded(address,uint256)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != locker || logs[i].topics[0] != sig) continue;
            if (address(uint160(uint256(logs[i].topics[1]))) != cur) continue;
            uint256 a = abi.decode(logs[i].data, (uint256));
            if (n == 0) h = a; else if (n == 1) res = a;
            n++;
        }
    }

    function _decode(Vm.Log[] memory logs, Launched memory L) private {
        (r.hQ, r.rQ, r.nQ) = _forwards(logs, L.locker, ArgusUnits.USDC);
        (r.hT, r.rT, r.nT) = _forwards(logs, L.locker, L.token);
        bytes32 pSig = keccak256("PrincipalParked(uint256,uint256)");
        bytes32 dSig = keccak256("PrincipalDelivered(uint256,uint256,uint128)");
        r.parked = false; r.pQ = 0; r.pT = 0; r.dQ = 0; r.dT = 0;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != L.splitter) continue;
            if (logs[i].topics[0] == pSig) {
                (r.pQ, r.pT) = abi.decode(logs[i].data, (uint256, uint256));
                r.parked = true;
            }
            if (logs[i].topics[0] == dSig) {
                (r.dQ, r.dT,) = abi.decode(logs[i].data, (uint256, uint256, uint128));
            }
        }
    }

    /// @dev Its own function for the 0.8.24 stack limit; `via_ir` is off repo-wide.
    function _report(uint16[4] memory alloc, uint16 tax) private {
        emit log_named_string(
            "  alloc",
            string.concat(
                "[", vm.toString(uint256(alloc[0])), ",", vm.toString(uint256(alloc[1])),
                ",", vm.toString(uint256(alloc[2])), ",", vm.toString(uint256(alloc[3])),
                "] tax ", vm.toString(uint256(tax))
            )
        );
        emit log_named_string(
            "     token",
            string.concat(
                "fwds ", vm.toString(r.nT), "  harvest ", vm.toString(r.hT),
                "  residue ", vm.toString(r.rT), "  PARKED ", vm.toString(r.pT),
                "  used ", vm.toString(r.dT)
            )
        );
        emit log_named_string(
            "     quote",
            string.concat(
                "fwds ", vm.toString(r.nQ), "  harvest ", vm.toString(r.hQ),
                "  residue ", vm.toString(r.rQ), "  PARKED ", vm.toString(r.pQ),
                "  used ", vm.toString(r.dQ)
            )
        );
    }

    function _row(uint16[4] memory alloc, uint16 tax) private returns (bool twoFwd, bool hadHarvest) {
        uint256 snap = vm.snapshotState();
        // 🔴 A ROW THAT SELLS A `dividendBps` MUST WIRE A TRACKER, because the
        //    Portal now REFUSES the launch that does not. F-10: a launch at
        //    `dividendBps != 0` against `rewardTracker() == address(0)` reverts
        //    `InvalidConfig()`, so that the permanent {FeeConfigured} event
        //    cannot advertise a share to holders that reaches nobody. This
        //    sweep was written against a tree without that guard and its
        //    four-way row `[2500,2500,2500,2500]` was stranded by it.
        //
        //    Setting the mode is the fix rather than dropping the dividend from
        //    the row, because the row exists to put a FOURTH live bucket in the
        //    allocation - a row with the dividend zeroed would duplicate one of
        //    the other seven and measure the axis one point less widely. The
        //    guard is untouched: this row now satisfies it instead of evading
        //    it. `vm.revertToState` below puts the registry back, so every
        //    other row still launches under `RewardMode.NONE` as before.
        _setMode(alloc[2] == 0 ? RewardMode.NONE : RewardMode.QUOTE, 0);
        Launched memory L = _launchWith(tax, alloc, true);
        _prime(L);
        _tradeBothWays(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));
        sp.distribute();
        _tradeBothWays(L);

        vm.recordLogs();
        sp.distribute();
        _decode(vm.getRecordedLogs(), L);

        _report(alloc, tax);

        // THE ASSERTION, on every row where the locker forwarded twice: what is
        // parked is the SECOND forward and nothing else. Under-parking means the
        // solvency clamp bound on an honest locker; over-parking is A-1.
        if (r.nT == 2 && r.parked) {
            assertEq(r.pT, r.rT, "token: parked != the residue the locker returned");
            twoFwd = true;
            hadHarvest = r.hT > 0;
        }
        if (r.nQ == 2 && r.parked) {
            assertEq(r.pQ, r.rQ, "quote: parked != the residue the locker returned");
        }
        // 🔴 THE RETURN IS LOCAL ON PURPOSE. `vm.revertToState` rolls back
        // STORAGE, so a counter incremented here would be wiped by the line
        // below and the control would read zero on every row - which is
        // exactly how the first version of this test failed.
        vm.revertToState(snap);
    }

    function test_A1SWEEP_theResidueIsTheSecondForwardAtEveryAllocation() public {
        uint256 twoFwd;
        uint256 withHarvest;
        bool a;
        bool b;
        (a, b) = _row([uint16(2_000), 0, 0, 8_000], 500); if (a) twoFwd++; if (b) withHarvest++;
        (a, b) = _row([uint16(5_000), 0, 0, 5_000], 500); if (a) twoFwd++; if (b) withHarvest++;
        (a, b) = _row([uint16(0), 0, 0, 10_000], 500);    if (a) twoFwd++; if (b) withHarvest++;
        (a, b) = _row([uint16(2_500), 2_500, 2_500, 2_500], 500); if (a) twoFwd++; if (b) withHarvest++;
        (a, b) = _row([uint16(0), 5_000, 0, 5_000], 500); if (a) twoFwd++; if (b) withHarvest++;
        (a, b) = _row([uint16(7_500), 0, 0, 2_500], 500); if (a) twoFwd++; if (b) withHarvest++;
        (a, b) = _row([uint16(2_000), 0, 0, 8_000], 0);   if (a) twoFwd++; if (b) withHarvest++;
        (a, b) = _row([uint16(2_000), 0, 0, 8_000], 900); if (a) twoFwd++; if (b) withHarvest++;

        // CONTROLS. Without these the sweep could be eight rows of "the locker
        // forwarded once, so there was nothing to confuse".
        assertGe(twoFwd, 5, "CONTROL: too few rows reached a two-forward add");
        assertGe(withHarvest, 5, "CONTROL: too few rows had a non-zero harvest to confuse");
    }
}
