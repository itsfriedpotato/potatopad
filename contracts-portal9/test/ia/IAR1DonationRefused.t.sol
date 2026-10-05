// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Hooks} from "v4-core/libraries/Hooks.sol";
import {CustomRevert} from "v4-core/libraries/CustomRevert.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {LaunchParams} from "../../src/types/ArgusV6Types.sol";
import {HookSaltMiner} from "../../script/HookSaltMiner.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";
import {IA1Donor} from "./IA1Findings.t.sol";

/// @title IAR1DonationRefused - IA-R1 fix 1(a) for IA1-001 = IA3-001 (v2.24 §0.16): the launch hook carries
///        BEFORE_DONATE (0x28CC -> 0x28EC) and `beforeDonate` refuses every donation with `DonationRefused`.
/// @notice Full line, unit environment (`FullLineUnitBase`, every contract real except the lock vault).
contract IAR1DonationRefusedTest is FullLineUnitBase {
    address tokenQ0; // quote = currency0
    address tokenQ1; // quote = currency1

    function setUp() public override {
        super.setUp();
        tokenQ0 = _launchOrdered(true);
        tokenQ1 = _launchOrdered(false);
    }

    function _donationRefused(address hook) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(
            CustomRevert.WrappedError.selector,
            hook,
            IHooks.beforeDonate.selector,
            abi.encodeWithSelector(IArgusV6TaxHook.DonationRefused.selector),
            abi.encodeWithSelector(Hooks.HookCallFailed.selector)
        );
    }

    /// @notice R-HOOK-1 (v2.24): the bits are 0x28EC = 0x28CC | BEFORE_DONATE; the salt miner (front end and tests)
    ///         searches exactly the hook's bits under v4's 14-bit mask; a launched hook carries them.
    function test_IAR1_hookFlagsCarryBeforeDonate() public view {
        uint160 flags = 0x28EC;
        assertEq(uint256(flags), uint256(0x28CC) | uint256(Hooks.BEFORE_DONATE_FLAG));
        assertEq(HookSaltMiner.FLAGS, uint256(flags), "miner FLAGS == the hook's bits");
        assertEq(HookSaltMiner.MASK, uint256(Hooks.ALL_HOOK_MASK), "miner MASK == v4's permission mask");
        for (uint256 i; i < 2; ++i) {
            address hook = portal.launches(i == 0 ? tokenQ0 : tokenQ1).hook;
            assertEq(ArgusV6TaxHook(hook).HOOK_FLAGS(), flags);
            assertEq(uint160(hook) & Hooks.ALL_HOOK_MASK, flags);
            assertTrue(Hooks.hasPermission(IHooks(hook), Hooks.BEFORE_DONATE_FLAG));
            assertFalse(Hooks.hasPermission(IHooks(hook), Hooks.AFTER_DONATE_FLAG));
        }
    }

    /// @notice `beforeDonate` reverts `DonationRefused` whoever calls it, with any arguments.
    function testFuzz_IAR1_beforeDonateAlwaysReverts(address caller, address sender, uint256 a0, uint256 a1) public {
        (PoolKey memory key,) = _key(tokenQ0);
        IHooks hook = IHooks(portal.launches(tokenQ0).hook);
        vm.prank(caller);
        vm.expectRevert(IArgusV6TaxHook.DonationRefused.selector);
        hook.beforeDonate(sender, key, a0, a1, "");
    }

    /// @notice Every donation to a launch pool, from any account, in either currency or both (or neither), reverts in
    ///         the PoolManager with the hook's `DonationRefused`. Nothing is paid before the hook runs. Both token
    ///         orderings (a USDC launch whose quote is currency0 and one whose quote is currency1).
    function testFuzz_IAR1_everyDonationRefused(uint256 a0, uint256 a1, address who, bool quoteLow) public {
        a0 = bound(a0, 0, 1e30);
        a1 = bound(a1, 0, 1e30);
        address token = quoteLow ? tokenQ0 : tokenQ1;
        (PoolKey memory key, bool q0) = _key(token);
        assertEq(q0, quoteLow, "the requested ordering");
        IA1Donor donor = new IA1Donor(pm);
        bytes memory refused = _donationRefused(portal.launches(token).hook);
        vm.prank(who, who);
        vm.expectRevert(refused);
        donor.donate(key, a0, a1);
    }

    /// @dev A USDC launch whose quote is currency0 (`quoteLow`) or currency1.
    function _launchOrdered(bool quoteLow) internal returns (address token) {
        LaunchParams memory p = _params(CREATOR, USDC, _wallet(W));
        for (uint256 k;; ++k) {
            p.tokenSalt = keccak256(abi.encode("iar1.order", k));
            if ((USDC < portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol)) == quoteLow) break;
        }
        _finalize(p, CREATOR);
        (token,) = _launch(p, CREATOR);
    }
}
