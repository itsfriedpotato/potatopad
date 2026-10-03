// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console} from "forge-std/console.sol";
import {Claim} from "../../src/types/ArgusV6Types.sol";
import {P3Base} from "./P3Base.sol";

/// @notice Gas of `claim` (R-ID-4, E3e): 1, 10 and 50 tokens, each escrow holding only 6909 claims (the redeem path),
///         relayed. Printed for the P3 report; the bound asserted is a regression guard, not a spec number.
contract ArgusV6IdentityClaimsGasTest is P3Base {
    function _measure(uint256 n) internal returns (uint256 used) {
        address[] memory t = new address[](n);
        for (uint256 i; i < n; ++i) {
            L memory l = _idLaunch(X, 4242);
            _book(l, 1_000e6);
            t[i] = address(l.token);
        }
        vm.warp(vm.getBlockTimestamp() + 1 days);
        Claim memory c = _claimStruct(X, 4242, ALICE, t);
        bytes[] memory sigs = _sigs2(c);
        vm.prank(RELAYER);
        uint256 g = gasleft();
        ic.claim(c, sigs);
        used = g - gasleft();
        assertEq(quote.balanceOf(ALICE), n * 140e6);
    }

    function test_R_ID_4_gasSingle() public {
        uint256 g = _measure(1);
        console.log("claim gas, 1 token:", g);
        assertLt(g, 400_000);
    }

    function test_R_ID_4_gasBatch10() public {
        uint256 g = _measure(10);
        console.log("claim gas, 10 tokens:", g);
        assertLt(g, 3_000_000);
    }

    function test_R_ID_4_gasBatch50() public {
        uint256 g = _measure(50);
        console.log("claim gas, 50 tokens:", g);
        assertLt(g, 15_000_000);
    }
}
