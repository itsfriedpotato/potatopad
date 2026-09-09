// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {console2} from "forge-std/console2.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {HookedLineBase} from "./ArgusV4HookedLine.t.sol";

/*
    INDEPENDENT VERIFICATION OF F-3, PART B.

    The claim under test is a NUMBER: the first locker of a fresh Portal sits at
    the Portal's nonce 4 on this branch and 3 on the frozen line. So this file
    does NOT assert 4. It SOLVES for the nonce by walking every value and
    comparing the derived address against the locker the launch actually
    produced, then prints what it found. The same file therefore runs unchanged
    on both trees and reports a different number on each - which is the only
    shape that can show the +1 rather than assume it.

    An address is not a contract. Every solved slot is additionally required to
    hold code, and the code at the locker's slot is required to be THIS launch's
    locker rather than something that merely happens to be there.
*/

interface ILockerPoolId {
    function poolId() external view returns (bytes32);
}

contract VerifyLockerNonceTest is HookedLineBase {
    function setUp() public {
        _fork();
        _setMode(RewardMode.NONE, 0);
    }

    function _solve(address creator, address child) internal view returns (int256) {
        for (uint64 n = 0; n < 24; ++n) {
            if (vm.computeCreateAddress(creator, n) == child) return int256(uint256(n));
        }
        return -1;
    }

    function test_VN1_solveTheLockersNonceAndProveSomethingIsThere() public {
        uint256 afterCtor = vm.getNonce(address(portal));
        console2.log("portal nonce after construction ", afterCtor);

        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);

        uint256 afterLaunch = vm.getNonce(address(portal));
        console2.log("portal nonce after one launch   ", afterLaunch);

        int256 lockerNonce = _solve(address(portal), L.locker);
        console2.log("SOLVED: the first locker sits at nonce", uint256(lockerNonce));

        // A SOLVED SLOT IS NOT A CONTRACT UNTIL SOMETHING IS IN IT.
        assertGt(lockerNonce, -1, "the locker is at NO nonce of the Portal - it was not plain-CREATEd");
        assertGt(L.locker.code.length, 0, "nothing is deployed at the address the nonce derives");
        assertEq(
            ILockerPoolId(L.locker).poolId(),
            _poolId(L),
            "CONTROL: the contract at the solved nonce is not this launch's locker"
        );
        console2.log("locker code bytes               ", L.locker.code.length);

        // The two CREATE2 children must be at NO nonce at all. This is the half
        // `test_J`'s old assertion could not have failed: it asserted a derived
        // address was empty, which is true of every CREATE2 slot forever.
        assertEq(_solve(address(portal), L.splitter), -1, "the splitter is nonce-derived after all");
        assertEq(_solve(address(portal), L.hook), -1, "the hook is nonce-derived after all");
        assertEq(_solve(address(portal), L.token), -1, "the token is nonce-derived after all");

        // And the store, if this tree has one: solve for whatever is at nonce 1.
        address n1 = vm.computeCreateAddress(address(portal), 1);
        console2.log("code at nonce 1 (the store slot)", n1.code.length);
    }

    /// @notice CONTROL: the solver depends on its argument and can say NOT FOUND.
    function test_VN1_control_theSolverIsNotVacuous() public {
        Launched memory L = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);
        assertEq(_solve(address(portal), address(0xdead)), -1, "CONTROL: solver found an unrelated address");
        assertGt(_solve(address(portal), L.locker), -1, "CONTROL: solver cannot find one it should");

        // A SECOND launch must land its locker at a DIFFERENT nonce, or the
        // solve above proves nothing about ordering.
        Launched memory M = _launchWith(500, [uint16(3000), 2000, 0, 5000], true);
        int256 a = _solve(address(portal), L.locker);
        int256 b = _solve(address(portal), M.locker);
        console2.log("second launch's locker nonce", uint256(b));
        assertTrue(a != b, "CONTROL: two launches solved to one nonce");
        console2.log("nonces consumed per launch  ", uint256(b - a));
    }
}
