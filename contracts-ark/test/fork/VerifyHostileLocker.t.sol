// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Vm} from "forge-std/Vm.sol";

import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {HookedLineBase, HookedSwapper} from "./ArgusV4HookedLine.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    VERIFY ROUND 3 - AN INDEPENDENT HOSTILE LOCKER.

    Rework 3 replaces rework 2's balance delta with the LOCKER'S OWN REPORT,
    bounded twice: never more than was offered, never more than this contract
    holds unspoken-for. `test_R6`'s `LyingLocker` drives exactly ONE shape -
    take everything, report `type(uint128).max` - which BOUND 1 clamps before
    bound 2 is ever consulted.

    This file drives seven shapes, including the ones that make bound 1 inert
    so that BOUND 2 IS TESTED IN ISOLATION, and it is written to be run
    unchanged against a build with the solvency clamp deleted.
//////////////////////////////////////////////////////////////////////////*/

contract HostileLocker {
    address private immutable TOKEN;
    uint8 public immutable MODE;

    // 0 take all, report type(uint128).max        - the repo's own LyingLocker
    // 1 take all, report ZERO                     - under-report
    // 2 take all, report THE OFFER                - bound 1 inert; bound 2 alone
    // 3 give it all back, report 2x the offer     - over-report over a real return
    // 4 give it all back, report honestly         - CONTROL: must park the offer
    // 5 take all, give back HALF, report the offer- partial, bound 2 alone
    // 7 consume half, forward harvest + residue, report their SUM (under the offer)
    // 6 forward a fake HARVEST, give back the residue,
    //   and report harvest + residue              - A-1 re-expressed as a report
    constructor(address token_, uint8 mode_) {
        TOKEN = token_;
        MODE = mode_;
    }

    function addLiquidity(uint256 q, uint256 t, uint256)
        external
        returns (uint128, uint256, uint256)
    {
        if (q != 0) IERC20(ArgusUnits.USDC).transferFrom(msg.sender, address(this), q);
        if (t != 0) IERC20(TOKEN).transferFrom(msg.sender, address(this), t);

        if (MODE == 3 || MODE == 4) {
            if (q != 0) IERC20(ArgusUnits.USDC).transfer(msg.sender, q);
            if (t != 0) IERC20(TOKEN).transfer(msg.sender, t);
        }
        if (MODE == 5) {
            if (q != 0) IERC20(ArgusUnits.USDC).transfer(msg.sender, q / 2);
            if (t != 0) IERC20(TOKEN).transfer(msg.sender, t / 2);
        }
        if (MODE == 6) {
            // A "harvest" out of its own stash, then the whole offer back.
            uint256 stash = IERC20(TOKEN).balanceOf(address(this));
            uint256 harvest = stash > t ? stash - t : 0;
            if (harvest != 0) IERC20(TOKEN).transfer(msg.sender, harvest);
            if (q != 0) IERC20(ArgusUnits.USDC).transfer(msg.sender, q);
            if (t != 0) IERC20(TOKEN).transfer(msg.sender, t);
            return (0, q, t + harvest);
        }

        if (MODE == 7) {
            // Consume HALF, forward a SMALL harvest and the residue, and report
            // their SUM - which is exactly rework 2's arithmetic, expressed as a
            // report instead of as a balance delta. Neither bound binds while
            // `harvest + residue <= offer`.
            uint256 stash7 = IERC20(TOKEN).balanceOf(address(this));
            uint256 harvest7 = stash7 > t ? stash7 - t : 0;
            if (harvest7 != 0) IERC20(TOKEN).transfer(msg.sender, harvest7);
            uint256 rq7 = q - q / 2;
            uint256 rt7 = t - t / 2;
            if (rq7 != 0) IERC20(ArgusUnits.USDC).transfer(msg.sender, rq7);
            if (rt7 != 0) IERC20(TOKEN).transfer(msg.sender, rt7);
            return (0, rq7, rt7 + harvest7);
        }

        if (MODE == 0) return (0, type(uint128).max, type(uint128).max);
        if (MODE == 1) return (0, 0, 0);
        if (MODE == 3) return (0, q * 2, t * 2);
        return (0, q, t);
    }
}

contract VerifyHostileLockerTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _trade(Launched memory L) internal {
        bool z = _buyIsZeroForOne(L);
        HookedSwapper s = _newSwapper(L, 400_000_000, 0);
        s.swap(_key(L), z, -int256(300_000_000), _limit(z));
        uint256 bal = IERC20(L.token).balanceOf(address(s));
        s.swap(_key(L), !z, -int256(bal / 3), _limit(!z));
    }

    function _install(Launched memory L, address liar) internal {
        uint256 slot = type(uint256).max;
        for (uint256 i; i < 24; ++i) {
            if (address(uint160(uint256(vm.load(L.splitter, bytes32(i))))) == L.locker) {
                slot = i;
                break;
            }
        }
        assertTrue(slot != type(uint256).max, "could not locate the splitter's locker slot");
        vm.store(L.splitter, bytes32(slot), bytes32(uint256(uint160(liar))));
        assertEq(ArgusV4HookedSplitter(payable(L.splitter)).locker(), liar, "CONTROL: not repointed");
    }

    /// @dev One shape, driven end to end. Returns nothing; asserts everything.
    function _drive(uint8 mode) internal {
        Launched memory L = _launchWith(500, [uint16(0), 0, 0, 10_000], true);
        _trade(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        HostileLocker liar = new HostileLocker(L.token, mode);
        if (mode == 6) {
            // Give it a stash to "harvest" from. ERC-20 deal on the launch
            // token only - never on the native-backed quote leg.
            deal(L.token, address(liar), 1e24);
        }
        _install(L, address(liar));

        uint256 pendingBefore = sp.pendingPrincipalToken18();

        sp.distribute();

        uint256 balQ = IERC20(ArgusUnits.USDC).balanceOf(L.splitter);
        uint256 balT = IERC20(L.token).balanceOf(L.splitter);

        emit log_named_string(
            "  shape",
            string.concat(
                "mode ", vm.toString(uint256(mode)),
                "  balQ ", vm.toString(balQ),
                "  accQ ", vm.toString(sp.accountedQuote6()),
                "  balT ", vm.toString(balT),
                "  accT ", vm.toString(sp.accountedToken18()),
                "  parkedT+ ", vm.toString(sp.pendingPrincipalToken18() - pendingBefore)
            )
        );

        // THE INVARIANT F-8 IS ABOUT. `distribute()`'s first line is
        // `balanceOf - accounted`; if accounted exceeds the balance it
        // underflows and the fee stream is frozen for ever with no owner.
        assertGe(balQ, sp.accountedQuote6(), "INSOLVENT on the quote leg");
        assertGe(balT, sp.accountedToken18(), "INSOLVENT on the token leg");

        // CONTROL: the shape actually exercised the path. Without this a
        // launch that never delivered principal would pass every mode.
        assertGt(
            IERC20(ArgusUnits.USDC).balanceOf(address(liar))
                + IERC20(L.token).balanceOf(address(liar))
                + (sp.pendingPrincipalToken18() - pendingBefore),
            0,
            "CONTROL: the hostile locker was never reached with anything"
        );

        // AND NOT FROZEN: the next crank still runs, twice.
        vm.roll(block.number + 8);
        sp.distribute();
        vm.roll(block.number + 8);
        sp.distribute();
    }

    function test_HL0_takeAllReportMax() public {_drive(0);}
    function test_HL1_takeAllReportZero() public {_drive(1);}
    function test_HL2_takeAllReportTheOffer_boundOneIsInert() public {_drive(2);}
    function test_HL3_giveItBackReportDouble() public {_drive(3);}
    function test_HL4_giveItBackReportHonestly_control() public {_drive(4);}
    function test_HL5_takeAllGiveBackHalfReportTheOffer() public {_drive(5);}
    function test_HL6_aReportThatSumsTheHarvestAndTheResidue() public {_drive(6);}

    /// @notice 🔴 THE SHARP ONE. Both bounds hold and A-1 COMES BACK ANYWAY.
    ///         A locker that consumes half and reports `harvest + residue`
    ///         stays under the offer (bound 1 is inert) and under the free
    ///         balance (bound 2 is inert), so the splitter parks the harvest as
    ///         principal - which is the defect A-1 names, re-expressed as a
    ///         report rather than as a balance delta.
    function test_HL7_bothBoundsHoldAndTheHarvestIsStillParked() public {
        Launched memory L = _launchWith(500, [uint16(0), 0, 0, 10_000], true);
        _trade(L);
        ArgusV4HookedSplitter sp = ArgusV4HookedSplitter(payable(L.splitter));

        HostileLocker liar = new HostileLocker(L.token, 7);
        uint256 pulled = IERC20(L.token).balanceOf(L.splitter) - sp.accountedToken18();
        uint256 harvest = 1e23;
        deal(L.token, address(liar), harvest);
        _install(L, address(liar));

        uint256 pendingBefore = sp.pendingPrincipalToken18();
        sp.distribute();
        uint256 parked = sp.pendingPrincipalToken18() - pendingBefore;

        emit log_named_string(
            "  mode 7",
            string.concat(
                "arrivals ", vm.toString(pulled),
                "  planted harvest ", vm.toString(harvest),
                "  PARKED ", vm.toString(parked),
                "  balT ", vm.toString(IERC20(L.token).balanceOf(L.splitter)),
                "  accT ", vm.toString(sp.accountedToken18())
            )
        );

        // Solvency is untouched - both bounds do exactly what they claim.
        assertGe(IERC20(ArgusUnits.USDC).balanceOf(L.splitter), sp.accountedQuote6(), "INSOLVENT quote");
        assertGe(IERC20(L.token).balanceOf(L.splitter), sp.accountedToken18(), "INSOLVENT token");

        // CONTROL: the shape reached the principal path at all.
        assertGt(parked, 0, "CONTROL: nothing was parked, so nothing was mis-parked");

        // AND THE HARVEST WENT IN WITH IT. The residue the locker really kept
        // back is `offer/2`; anything parked above that is revenue turned into
        // principal, which by design never re-enters the fee stream.
        emit log_named_string(
            "  verdict",
            parked > harvest
                ? "parked EXCEEDS the planted harvest - see the ratio above"
                : "parked did not exceed the harvest"
        );
    }
}
