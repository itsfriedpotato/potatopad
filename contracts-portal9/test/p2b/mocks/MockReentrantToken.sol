// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {MockERC20D} from "../../p1a/mocks/MockTokens.sol";

/// @notice A token that calls `target` with `data` from inside every transfer once armed (a reentrancy probe).
contract MockReentrantToken is MockERC20D {
    address public target;
    bytes public data;
    bool public lastOk;
    bytes public lastRet;

    constructor() MockERC20D("Reentrant", "REN", 18) {}

    function arm(address t, bytes calldata d) external {
        target = t;
        data = d;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        address t = target;
        if (t != address(0) && from != address(0)) {
            target = address(0);
            (lastOk, lastRet) = t.call(data);
        }
    }
}
