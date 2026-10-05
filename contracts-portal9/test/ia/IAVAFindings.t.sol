// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6CreatorRegistry} from "../../src/ArgusV6CreatorRegistry.sol";
import {ArgusV6FeeRouter} from "../../src/ArgusV6FeeRouter.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";

/// @notice IA-V-A A7: a "factory" that passes the IA2-002 setter probe (`isBasket(address(0)) == false`, one word) and
///         reverts for every other input.
contract IAVAProbePassingFactory {
    function isBasket(address a) external pure returns (bool) {
        require(a == address(0), "only the probe is answered");
        return false;
    }
}

/// @notice IA-F2: IA-V-A's test gaps A7 (IA2-002's residual) and A9 (IA2-001's remaining races), on the real line.
/// forge-config: default.isolate = true
contract IAVAFindingsTest is FullLineUnitBase {
    address constant NEW_WALLET = address(0x0E3A11E7);
    address constant OTHER = address(0x07E7);

    /// @notice A7 (IA2-002 residual, documented bound): the setter's probe checks only `isBasket(address(0))`, so a
    ///         contract that answers the probe and reverts for any real token passes it, and then every
    ///         `distribute(token)` reverts. The bound that closes it is off-chain: the checker asserts
    ///         `FeeRouter.basketFactory()` equals the re-predicted BasketFactory, whose `isBasket` is a public mapping
    ///         that cannot revert. Setting it is the Safe's own one-shot §7 power.
    function test_IAVA_probePassingFactoryStillFreezesDistribute() public {
        ArgusV6FeeRouter r2 = new ArgusV6FeeRouter(SAFE, pm, BUYBACK, TEAM);
        IAVAProbePassingFactory f = new IAVAProbePassingFactory();
        vm.prank(SAFE);
        r2.setBasketFactory(address(f));
        assertEq(r2.basketFactory(), address(f), "the probe passes: the setter accepts it");
        _give(USDC, address(r2), 1_000e6);
        vm.expectRevert(bytes("only the probe is answered"));
        r2.distribute(USDC);
        vm.prank(SAFE);
        vm.expectRevert(); // one-shot: the Safe cannot replace it
        r2.setBasketFactory(basketFactory);
    }

    /// @notice A9 (IA2-001): a cancel and a re-request of the SAME wallet is what the Safe reviewed, so the approval
    ///         naming it applies.
    function test_IAVA_approveAfterSameWalletReRequestApplies() public {
        address token = _launchOne(USDC, _wallet(W));
        vm.prank(W);
        registry.requestPayoutChange(token, 0, NEW_WALLET);
        vm.startPrank(W);
        registry.cancelPayoutRequest(token, 0);
        registry.requestPayoutChange(token, 0, NEW_WALLET);
        vm.stopPrank();
        vm.prank(SAFE);
        registry.approvePayoutRequest(token, 0, NEW_WALLET);
        assertEq(registry.configOf(token).wallet, NEW_WALLET, "the reviewed wallet applies");
        (address pending,) = registry.pendingRequest(token, 0);
        assertEq(pending, address(0), "and the request is consumed");
    }

    /// @notice A9 (IA2-001): `recoverLeg` and `ctoApply` clear every pending request, so a Safe approval signed before
    ///         either lands reverts `NoPendingRequest` and moves nothing.
    function test_IAVA_approveAfterRecoverOrCtoReverts() public {
        address token = _launchOne(USDC, _wallet(W));
        uint256 snap = vm.snapshotState();

        // recoverLeg
        vm.prank(W);
        registry.requestPayoutChange(token, 0, NEW_WALLET);
        vm.prank(SAFE);
        registry.recoverLeg(token, 0, OTHER);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.NoPendingRequest.selector, uint8(0)));
        registry.approvePayoutRequest(token, 0, NEW_WALLET);
        assertEq(registry.configOf(token).wallet, OTHER, "the recovery stands");

        // ctoApply (the desk's call on an approved takeover)
        vm.revertToState(snap);
        vm.prank(W);
        registry.requestPayoutChange(token, 0, NEW_WALLET);
        vm.prank(address(desk));
        registry.ctoApply(token, OTHER);
        vm.prank(SAFE);
        vm.expectRevert(abi.encodeWithSelector(ArgusV6CreatorRegistry.NoPendingRequest.selector, uint8(0)));
        registry.approvePayoutRequest(token, 0, NEW_WALLET);
        assertEq(registry.configOf(token).wallet, OTHER, "the takeover stands");
    }
}
