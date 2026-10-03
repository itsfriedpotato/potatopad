// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {MockERC20D} from "../../p1a/mocks/MockTokens.sol";

/// @notice A token that takes `feeBps` of every transfer once switched on (fee-on-transfer, R-BSK-2 / R-QR-6).
contract MockFotToken is MockERC20D {
    uint256 public feeBps;

    constructor(uint8 d) MockERC20D("Fee On Transfer", "FOT", d) {}

    function setFeeBps(uint256 b) external {
        feeBps = b;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && feeBps != 0) {
            uint256 fee = value * feeBps / 10_000;
            super._update(from, address(0xFEE), fee);
            value -= fee;
        }
        super._update(from, to, value);
    }
}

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
