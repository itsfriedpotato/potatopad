// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MockERC20D} from "../../p1a/mocks/MockTokens.sol";

/// @notice Fee-on-transfer: the RECEIVER gets `amount - fee` (the fee is burned). The §C.6 measured-delta case: the
///         vault must credit what arrived, never the `amount` argument.
contract MockFeeOnTransferToken is MockERC20D {
    uint256 public feeBps;

    constructor(uint256 feeBps_) MockERC20D("FeeOnTransfer", "FOT", 18) {
        feeBps = feeBps_;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && feeBps != 0) {
            uint256 fee = value * feeBps / 10_000;
            super._update(from, address(0), fee); // burned
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

/// @notice A token that debits the SENDER an extra tax on every transfer out (burned on top of `amount`). §C.6's
///         "outside the guarantee" class: the vault's post-transfer re-read (`BalanceBelowLocked`) is what stops a
///         release or sweep of such a token from pulling OTHER locks under water.
contract MockSenderTaxToken is MockERC20D {
    uint256 public taxBps; // extra, charged to the sender, on top of `amount`

    constructor(uint256 taxBps_) MockERC20D("SenderTax", "STX", 18) {
        taxBps = taxBps_;
    }

    function setTaxBps(uint256 bps) external {
        taxBps = bps;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (from != address(0) && to != address(0) && taxBps != 0) {
            uint256 extra = value * taxBps / 10_000;
            uint256 bal = balanceOf(from);
            super._update(from, address(0), extra > bal ? bal : extra);
        }
    }
}

/// @notice A token with a transfer hook that re-enters an arbitrary target during the transfer (§C.7: the
///         load-bearing `nonReentrant` case). The result of the inner call is RECORDED and the revert swallowed, so
///         a test can assert the guard refused it while the outer call completes.
contract MockReentrantToken is MockERC20D {
    address public target;
    bytes public data;
    bool public attempted;
    bool public innerOk;
    bytes public innerRevert;

    constructor() MockERC20D("Reentrant", "RNT", 18) {}

    function setReenter(address target_, bytes calldata data_) external {
        target = target_;
        data = data_;
        attempted = false;
        innerOk = false;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        // Re-enter once, mid-transfer, and record the outcome.
        if (target != address(0) && !attempted && from != address(0) && to != address(0)) {
            attempted = true;
            (bool ok, bytes memory ret) = target.call(data);
            innerOk = ok;
            innerRevert = ret;
        }
    }
}

/// @notice An `isExcluded` surface for `exclusionStatus` (the `ArgusV6Token` shape, §C.10).
contract MockExcludingToken is MockERC20D {
    mapping(address => bool) public isExcluded;

    constructor() MockERC20D("Excluding", "EXC", 18) {}

    function setExcluded(address a, bool e) external {
        isExcluded[a] = e;
    }
}

/// @notice Audit round 2 R2-C-3: a token whose every transfer reverts while `frozen` (a paused or blocklisting token:
///         a class the vault admits, §C.6, but cannot pay out of while it refuses). Minting still works.
contract MockFreezableToken is MockERC20D {
    bool public frozen;

    constructor() MockERC20D("Freezable", "FRZ", 18) {}

    function setFrozen(bool f) external {
        frozen = f;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!frozen || from == address(0), "frozen");
        super._update(from, to, value);
    }
}
