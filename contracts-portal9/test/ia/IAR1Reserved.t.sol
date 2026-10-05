// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {LaunchRecord} from "../../src/types/ArgusV6Types.sol";
import {FullLineUnitBase} from "../fullline/FullLineUnitBase.sol";

/// @title IAR1Reserved - IA-R1 fix 3 for IA1-003 (v2.24 §0.16): `isReserved(token, address(0))` is false for a
///        non-launch (it was true: the empty record's hook, escrow and locker are all zero). Everything else answers as
///        before. Full line, unit environment.
contract IAR1ReservedTest is FullLineUnitBase {
    /// @notice A non-launch `token` (any address, including an EOA and a plain contract): zero is not reserved.
    ///         Fails on ia-base (`4f507edc`).
    function testFuzz_IAR1_zeroNotReservedForANonLaunch(address token) public view {
        vm.assume(portal.launches(token).poolId == bytes32(0));
        assertFalse(portal.isReserved(token, address(0)), "zero is not reserved for a non-launch");
    }

    /// @notice A real launch: zero is not reserved (as on ia-base), and its token, hook, escrow and locker still are,
    ///         asked about the launch itself and about a non-launch (line-wide, v2.13 Q-D10).
    function test_IAR1_reservedUnchangedOtherwise() public {
        address token = _launchOne(USDC, _wallet(W));
        LaunchRecord memory r = portal.launches(token);
        address other = address(0xBEEF);
        assertFalse(portal.isReserved(token, address(0)));
        address[4] memory parts = [token, r.hook, r.escrow, r.locker];
        for (uint256 i; i < 4; ++i) {
            assertTrue(portal.isReserved(token, parts[i]), "a part of this launch");
            assertTrue(portal.isReserved(other, parts[i]), "a part of a Portal 9 launch, line-wide");
        }
        assertTrue(portal.isReserved(other, other), "the token itself");
        assertTrue(portal.isReserved(other, address(portal)), "the Portal");
        assertFalse(portal.isReserved(other, address(0xCAFE)), "an ordinary address");
    }
}
