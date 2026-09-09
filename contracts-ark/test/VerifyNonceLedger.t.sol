// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";

/*
    INDEPENDENT VERIFICATION OF F-3, PART A: the EVM fact, from first
    principles, with no reference to anything this repository asserts.

    The question the remediation's F-3 turns on is whether CREATE2 consumes the
    creating account's nonce. It is answered here by DEPLOYING and SOLVING, not
    by citing a spec: a probe contract performs one creation of each kind and
    the nonce is read before and after, and the plain-CREATE child is located by
    searching every nonce rather than by predicting one.
*/

contract Blank {
    uint256 public x;
}

contract Probe {
    event Made(address a);

    function makeCreate() external returns (address a) {
        a = address(new Blank());
    }

    function makeCreate2(bytes32 salt) external returns (address a) {
        a = address(new Blank{salt: salt}());
    }

    function makeRawCreate2(bytes32 salt) external returns (address a) {
        bytes memory init = type(Blank).creationCode;
        assembly {
            a := create2(0, add(init, 0x20), mload(init), salt)
        }
        require(a != address(0), "create2 failed");
    }
}

contract VerifyNonceLedgerTest is Test {
    /// @dev Solve for the nonce a plain-CREATE child actually sits at, by search.
    function _solve(address creator, address child) internal view returns (int256) {
        for (uint64 n = 0; n < 16; ++n) {
            if (vm.computeCreateAddress(creator, n) == child) return int256(uint256(n));
        }
        return -1;
    }

    function test_P1_create2ConsumesTheCreatorsNonce() public {
        Probe p = new Probe();

        uint64 n0 = uint64(vm.getNonce(address(p)));
        console2.log("nonce of a fresh contract account      ", n0);

        p.makeCreate2(bytes32(uint256(1)));
        uint64 n1 = uint64(vm.getNonce(address(p)));
        console2.log("after ONE `new X{salt:}()` (CREATE2)   ", n1);

        p.makeRawCreate2(bytes32(uint256(2)));
        uint64 n2 = uint64(vm.getNonce(address(p)));
        console2.log("after ONE raw create2                  ", n2);

        address child = p.makeCreate();
        uint64 n3 = uint64(vm.getNonce(address(p)));
        console2.log("after ONE plain CREATE                 ", n3);

        int256 solved = _solve(address(p), child);
        console2.log("plain-CREATE child SOLVED at nonce     ", uint256(solved));

        assertEq(n0, 1, "a fresh contract account does not start at nonce 1 (EIP-161)");
        assertEq(n1 - n0, 1, "a high-level CREATE2 did not consume a nonce");
        assertEq(n2 - n1, 1, "a raw create2 did not consume a nonce");
        assertEq(n3 - n2, 1, "a plain CREATE did not consume a nonce");
        assertEq(solved, int256(uint256(n2)), "the plain-CREATE child is not at the nonce held before it");
        assertGt(child.code.length, 0, "CONTROL: nothing is deployed at the solved address");
    }

    /// @notice CONTROL: the solver is not a function that returns whatever it is
    ///         handed. It must FAIL to find an address no CREATE of this creator
    ///         produced.
    function test_P1_control_theSolverCanReturnNotFound() public {
        Probe p = new Probe();
        address other = address(new Blank());
        assertEq(_solve(address(p), other), -1, "CONTROL: the solver found an address this creator never created");
        address c = p.makeCreate();
        assertGt(_solve(address(p), c), -1, "CONTROL: the solver cannot find one it did create");
    }
}
