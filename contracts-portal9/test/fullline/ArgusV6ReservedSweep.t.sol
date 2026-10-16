// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IArgusV6Portal} from "../../src/interfaces/IArgusV6Portal.sol";
import {IArgusV6TakeoverDesk} from "../../src/interfaces/IArgusV6TakeoverDesk.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {LaunchParams, LaunchRecord, PayoutConfig, DevLock} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "./FullLineUnitBase.sol";

/// @notice B1008-9's reserved-address sweep (the 10-08 review §5 "Missing tests"; M 2026-10-12: build it, tests only).
///         Every reserved address class `isReserved` names (R-POR-8: the line's own contracts, the v4 / Permit2 /
///         router singletons, dEaD, every registered price reader, every basket, this launch's token, hook, escrow and
///         locker, another launch's four parts) against every entry point that takes an address a user supplies: the
///         WALLET payee, every SPLIT leg, the opening-buy recipient (with and without a dev lock: it is the lock's
///         beneficiary), the snipe list, the CreatorRegistry's request / recovery / reassign targets and the
///         TakeoverDesk applicant. Each is refused with its exact error. On the full line: every contract real.
/// forge-config: default.isolate = true
contract ArgusV6ReservedSweepTest is FullLineUnitBase {
    address constant W2 = address(0xC0FFEE2);
    uint256 constant N_LINE = 21; // the line-wide classes below; then 4 of another launch, then 4 of this launch

    /// @dev Launch A: the "other launch" whose parts are reserved line-wide (v2.13 Q-D10).
    address tokenA;

    function setUp() public override {
        super.setUp();
        tokenA = _launchOne(USDC, _wallet(W));
    }

    /// @dev Every class, named. `own` = this launch's token, hook, escrow, locker (predicted when in flight).
    function _classes(address[4] memory own) internal view returns (address[] memory a, string[] memory n) {
        LaunchRecord memory ra = portal.launches(tokenA);
        a = new address[](N_LINE + 8);
        n = new string[](N_LINE + 8);
        (a[0], n[0]) = (DEAD, "dEaD");
        (a[1], n[1]) = (address(portal), "Portal");
        (a[2], n[2]) = (PERMIT2, "Permit2");
        (a[3], n[3]) = (UNIVERSAL_ROUTER, "UniversalRouter");
        (a[4], n[4]) = (address(pm), "PoolManager");
        (a[5], n[5]) = (address(posm), "PositionManager");
        (a[6], n[6]) = (address(lineControl), "LineControl");
        (a[7], n[7]) = (address(reg), "QuoteRegistry");
        (a[8], n[8]) = (address(router), "FeeRouter");
        (a[9], n[9]) = (address(tokenFactory), "TokenFactory");
        (a[10], n[10]) = (address(partsFactory), "PartsFactory");
        (a[11], n[11]) = (address(hookFactory), "HookFactory");
        (a[12], n[12]) = (executor, "LaneExecutor");
        (a[13], n[13]) = (address(registry), "CreatorRegistry");
        (a[14], n[14]) = (address(desk), "TakeoverDesk");
        (a[15], n[15]) = (address(ic), "IdentityClaims");
        (a[16], n[16]) = (address(vault), "VestingVault");
        (a[17], n[17]) = (basketFactory, "BasketFactory");
        (a[18], n[18]) = (zap, "Zap");
        (a[19], n[19]) = (address(v3Reader), "price reader");
        (a[20], n[20]) = (address(basket), "basket");
        (a[21], n[21]) = (tokenA, "launch A token");
        (a[22], n[22]) = (ra.hook, "launch A hook");
        (a[23], n[23]) = (ra.escrow, "launch A escrow");
        (a[24], n[24]) = (ra.locker, "launch A locker");
        (a[25], n[25]) = (own[0], "own token");
        (a[26], n[26]) = (own[1], "own hook");
        (a[27], n[27]) = (own[2], "own escrow");
        (a[28], n[28]) = (own[3], "own locker");
    }

    function _err(address a) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(IArgusV6Portal.ReservedAddress.selector, a);
    }

    function _regErr(address a) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(ArgusV6CreatorRegistry.ReservedAddress.selector, a);
    }

    /// @dev One launch call that must revert with exactly `err` (validation runs before any funds move).
    function _refused(LaunchParams memory p, bytes memory err, string memory what) internal {
        vm.prank(CREATOR, CREATOR);
        try portal.launch(p) returns (address) {
            revert(string.concat("not refused: ", what));
        } catch (bytes memory got) {
            assertEq(got, err, what);
        }
    }

    /// @notice R-POR-8, R-POR-3, R-CR-1 (B1008-9 sweep, launch side): every class as the WALLET payee, as each leg of
    ///         a 3-leg SPLIT, as the opening-buy recipient (alone, and as the dev lock's beneficiary), and in the snipe
    ///         list, each refused `ReservedAddress(addr)`; this launch's own four parts are the in-flight predictions.
    ///         Cites R-POR-8 as amended in spec v2.30 (the vesting vault, not the lock vault, is a reserved address).
    function test_B1008_9_reservedSweep_R_POR_8_everyLaunchEntryPoint() public {
        LaunchParams memory p = _params(CREATOR, USDC, _wallet(W2));
        address hook = vm.computeCreate2Address(
            p.hookSalt,
            portal.hookInitCodeHash(CREATOR, p.partsSalt, p.quote, p.buyTaxBps, p.sellTaxBps),
            address(hookFactory)
        );
        address[4] memory own = [
            portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol),
            hook,
            portal.predictEscrow(CREATOR, p.partsSalt),
            partsFactory.predictLocker(CREATOR, p.partsSalt)
        ];
        (address[] memory a, string[] memory n) = _classes(own);
        PayoutConfig memory split = _split(3, 0x51);
        PayoutConfig memory wallet = p.payout;
        for (uint256 i; i < a.length; ++i) {
            // This launch's own four are reserved only in flight (recorded at step 1): the refusals below show it.
            if (i < N_LINE + 4) assertTrue(portal.isReserved(own[0], a[i]), n[i]);
            bytes memory err = _err(a[i]);
            p.payout = _wallet(a[i]);
            _refused(p, err, string.concat("WALLET payee: ", n[i]));
            for (uint256 leg; leg < 3; ++leg) {
                p.payout = _split(3, 0x51);
                p.payout.split[leg].wallet = a[i];
                _refused(p, err, string.concat("SPLIT leg ", vm.toString(leg), ": ", n[i]));
            }
            p.payout = wallet;
            p.openingBuyRecipient = a[i];
            _refused(p, err, string.concat("opening-buy recipient: ", n[i]));
            p.devLock = DevLock(5_000, 1 days, 1 days, 7);
            _refused(p, err, string.concat("dev-lock beneficiary: ", n[i]));
            p.devLock = DevLock(0, 0, 0, 0);
            p.openingBuyRecipient = RECIPIENT;
            p.snipeList = new address[](2);
            p.snipeList[0] = address(0x5101);
            p.snipeList[1] = a[i];
            _refused(p, err, string.concat("snipe list: ", n[i]));
            p.snipeList = new address[](0);
        }
        // Controls: the same params launch with non-reserved addresses everywhere (the split and snipe list included).
        assertFalse(portal.isReserved(own[0], W2));
        p.payout = split;
        p.snipeList = new address[](1);
        p.snipeList[0] = address(0x5101);
        p.devLock = DevLock(5_000, 1 days, 1 days, 7);
        (address t,) = _launch(p, CREATOR);
        assertEq(t, own[0], "the control launch is the predicted token");
    }

    /// @notice R-POR-8, R-CR-3, R-CR-3b, R-ID-7 (B1008-9 sweep, registry side): every class as a creator-requested
    ///         target (`requestPayoutChange`, the WALLET leg and each SPLIT leg), as the Safe's `recoverLeg` target,
    ///         and as the Safe's `reassign` target (WALLET, each SPLIT leg) of an IDENTITY launch, each refused
    ///         `ReservedAddress(addr)` by the CreatorRegistry; "own" = the launch being changed.
    function test_B1008_9_reservedSweep_R_CR_3b_everyRegistryTarget() public {
        address tw = _launchOne(USDC, _wallet(W2));
        address ts = _launchOne(USDC, _split(3, 0x61));
        address ti = _launchOne(USDC, _identity(X, SUBJECT));
        address[3] memory legs = [registry.configOf(ts).split[0].wallet, registry.configOf(ts).split[1].wallet,
            registry.configOf(ts).split[2].wallet];
        address[] memory a;
        string[] memory n;
        for (uint256 k; k < 3; ++k) {
            address t = k == 0 ? tw : k == 1 ? ts : ti;
            LaunchRecord memory r = portal.launches(t);
            (a, n) = _classes([t, r.hook, r.escrow, r.locker]);
            for (uint256 i; i < a.length; ++i) {
                assertTrue(portal.isReserved(t, a[i]), n[i]);
                bytes memory err = _regErr(a[i]);
                if (k == 0) {
                    vm.prank(W2);
                    vm.expectRevert(err);
                    registry.requestPayoutChange(t, 0, a[i]);
                    vm.prank(SAFE);
                    vm.expectRevert(err);
                    registry.recoverLeg(t, 0, a[i]);
                } else if (k == 1) {
                    for (uint8 leg; leg < 3; ++leg) {
                        vm.prank(legs[leg]);
                        vm.expectRevert(err);
                        registry.requestPayoutChange(t, leg, a[i]);
                        vm.prank(SAFE);
                        vm.expectRevert(err);
                        registry.recoverLeg(t, leg, a[i]);
                    }
                } else {
                    vm.prank(SAFE);
                    vm.expectRevert(err);
                    ic.reassign(t, _wallet(a[i]));
                    for (uint256 leg; leg < 3; ++leg) {
                        PayoutConfig memory c = _split(3, 0x71);
                        c.split[leg].wallet = a[i];
                        vm.prank(SAFE);
                        vm.expectRevert(err);
                        ic.reassign(t, c);
                    }
                }
            }
        }
        // Controls: a non-reserved target passes each guard.
        vm.prank(W2);
        registry.requestPayoutChange(tw, 0, address(0xF1));
        vm.prank(legs[1]);
        registry.requestPayoutChange(ts, 1, address(0xF2));
        vm.prank(SAFE);
        registry.recoverLeg(ts, 2, address(0xF3));
        vm.prank(SAFE);
        ic.reassign(ti, _split(3, 0x71));
        assertEq(registry.configOf(ti).split[0].wallet, address(0xA071));
    }

    /// @notice R-POR-8, R-CTO-3 (B1008-9 sweep, desk side): every class as the TakeoverDesk applicant
    ///         (`msg.sender` of `applyForTakeover`) on a WALLET launch, each refused `ReservedApplicant(addr)`;
    ///         "own" = the launch applied for.
    function test_B1008_9_reservedSweep_R_CTO_3_takeoverApplicant() public {
        address t = _launchOne(USDC, _wallet(W2));
        LaunchRecord memory r = portal.launches(t);
        (address[] memory a, string[] memory n) = _classes([t, r.hook, r.escrow, r.locker]);
        for (uint256 i; i < a.length; ++i) {
            assertTrue(portal.isReserved(t, a[i]), n[i]);
            vm.prank(a[i]);
            vm.expectRevert(abi.encodeWithSelector(IArgusV6TakeoverDesk.ReservedApplicant.selector, a[i]));
            desk.applyForTakeover(t, 1, "tg:@x");
        }
        // Control: a non-reserved applicant passes the guard and reaches the next check (it holds no tokens).
        vm.prank(APPLICANT);
        try desk.applyForTakeover(t, 1, "tg:@x") returns (uint256) {}
        catch (bytes memory got) {
            assertTrue(
                keccak256(got) != keccak256(abi.encodeWithSelector(IArgusV6TakeoverDesk.ReservedApplicant.selector, APPLICANT)),
                "a non-reserved applicant is not refused as reserved"
            );
        }
    }
}
