// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Calls back into the migration on every transfer once armed, and records what the callback
///         returned. The re-entered call must fail on the ReentrancyGuard.
contract MockReentrantERC20 is ERC20 {
    address public target;
    bytes public payload;
    bool public attempted;
    bool public callbackSucceeded;
    bytes public callbackResult;

    constructor() ERC20("Reentrant", "RE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        address t = target;
        if (t != address(0)) {
            target = address(0);
            attempted = true;
            (callbackSucceeded, callbackResult) = t.call(payload);
        }
    }
}
