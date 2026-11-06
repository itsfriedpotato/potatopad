// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ArgusV6Escrow} from "../../src/ArgusV6Escrow.sol";
import {IArgusV6IdentityClaims} from "../../src/interfaces/IArgusV6IdentityClaims.sol";
import {IArgusV6Escrow} from "../../src/interfaces/IArgusV6Escrow.sol";
import {IArgusV6CreatorRegistry} from "../../src/interfaces/IArgusV6CreatorRegistry.sol";
import {IArgusV6FeeRouter} from "../../src/interfaces/IArgusV6FeeRouter.sol";
import {RouterLeg} from "../../src/types/ArgusV6Types.sol";
import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";
import {IA2R2Surface} from "./IA2Findings.t.sol";

/// @notice IA-R2, the IA-2 Info items fixed in code (v2.24 §0.16): IA2-007 (`CreatorClaimed.selfActive`, renamed from
///         `selfCalled` in IA-R2b, means a self-claim that counts), IA2-008 (no-op router calls and `markActive` emit),
///         IA2-009 (`migrateIdentity` checks the old identity). IA2-005 and IA2-006 are NatSpec only. Full line, unit
///         environment, isolated (one transaction per top-level call, as on chain).
/// forge-config: default.isolate = true
contract IA2R2InfoTest is FullLineUnitBase {
    /// @notice The flipped PoCs name the IA-R2 surface locally (so they also compile on `portal9/ia-base`); this pins
    ///         those local names to the real declarations.
    function test_IA2R2_findingsSurfaceMatchesTheSources() public pure {
        assertEq(IA2R2Surface.RequestMismatch.selector, ArgusV6CreatorRegistry.RequestMismatch.selector);
        assertEq(IA2R2Surface.BasketFactoryNoCode.selector, IArgusV6FeeRouter.BasketFactoryNoCode.selector);
        assertEq(IA2R2Surface.BasketFactoryProbeFailed.selector, IArgusV6FeeRouter.BasketFactoryProbeFailed.selector);
        assertEq(
            IA2R2Surface.approvePayoutRequest.selector, IArgusV6CreatorRegistry.approvePayoutRequest.selector
        );
    }

    /// @notice IA2-008: `distribute(NATIVE)`, a `distribute` with nothing unallocated (a plain token and a basket) and a
    ///         `withdraw` with nothing owed each emit their event with zero amounts (R-FR-4, as `pushTreasury`, §8.4).
    function test_IA2R2_008_noOpRouterCallsEmit() public {
        uint16 bps = router.buybackBps();
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Distributed(address(0), 0, 0, 0, bps);
        router.distribute(address(0));

        _give(USDC, address(router), 10e6);
        router.distribute(USDC); // allocates the 10 USDC
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Distributed(USDC, 0, 0, 0, bps);
        router.distribute(USDC); // nothing unallocated

        assertEq(IERC20(address(basket)).balanceOf(address(router)), 0);
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Distributed(address(basket), 0, 0, 0, bps);
        router.distribute(address(basket)); // a basket with nothing unallocated: nothing to unwrap

        router.withdraw(RouterLeg.BUYBACK, USDC); // pays the allocated share
        address wallet = router.buybackWallet();
        vm.expectEmit(address(router));
        emit IArgusV6FeeRouter.Withdrawn(RouterLeg.BUYBACK, USDC, wallet, 0);
        router.withdraw(RouterLeg.BUYBACK, USDC); // nothing owed
    }

    /// @notice IA2-008: `markActive` emits `CreatorActivity(token, escrow)` (the payee's self-claim records activity).
    ///         IA2-007: that claim's `CreatorClaimed.selfActive` is true (current epoch); after a CTO closes epoch 0,
    ///         the old payee's claim of its closed leg pays it, is NOT activity, and reports `selfActive == false`.
    function test_IA2R2_007_008_selfActiveMeansCountedAndMarkActiveEmits() public {
        address token = _launchOne(USDC, _wallet(W));
        ArgusV6Escrow esc = _escrow(token);
        _next(10);
        _tradeRounds(token, 1, 1_000e6);
        (,, uint256 owed) = esc.legOwed(0, 0);
        vm.expectEmit(address(registry));
        emit IArgusV6CreatorRegistry.CreatorActivity(token, address(esc));
        vm.expectEmit(address(esc));
        emit IArgusV6Escrow.CreatorClaimed(token, 0, W, W, owed, true, false);
        vm.prank(W);
        esc.claimCreator();

        _tradeRounds(token, 1, 1_000e6); // more for W's (soon closed) epoch
        _cto(token, 1e6); // epoch 0 closed; APPLICANT is the payee and creator of record
        (,, uint256 closedOwed) = esc.legOwed(0, 0); // `_cto`'s keeper claim already drew it: 0 here is fine
        uint64 last = registry.lastActive(token);
        _next(10);
        vm.prank(W);
        uint256 paid = esc.claimCreator(0);
        assertEq(paid, closedOwed);
        assertEq(registry.lastActive(token), last, "a closed epoch's payee is not activity (R-ESC-5 v2.11)");
        vm.expectEmit(address(esc));
        emit IArgusV6Escrow.CreatorClaimed(token, 0, W, W, 0, false, false);
        vm.prank(W);
        esc.claimCreator(0); // again, nothing owed: the flag is the same, `false`
    }

    /// @notice IA2-009: `migrateIdentity` refuses an OLD identity whose provider is not allowlisted or whose subject is
    ///         zero, exactly as it refuses such a NEW one; a valid pair still migrates.
    function test_IA2R2_009_migrateIdentityChecksTheOldIdentity() public {
        bytes32 bad = keccak256("not-a-provider");
        vm.startPrank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.ProviderNotAllowed.selector, bad));
        ic.migrateIdentity(bad, 1, X, 2);
        vm.expectRevert(IArgusV6IdentityClaims.ZeroSubject.selector);
        ic.migrateIdentity(X, 0, X, 2);
        ic.migrateIdentity(X, 1, X, 2);
        vm.stopPrank();
        assertEq(ic.migratedTo(ic.identityKey(X, 1)), ic.identityKey(X, 2), "a valid pair migrates");
    }
}
