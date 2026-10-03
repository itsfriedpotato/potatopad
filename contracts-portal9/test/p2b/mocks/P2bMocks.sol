// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6CreatorRegistry} from "../../../src/ArgusV6CreatorRegistry.sol";
import {IArgusV6Token} from "../../../src/interfaces/IArgusV6Token.sol";
import {PayoutConfig} from "../../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../../p1a/mocks/MockTokens.sol";

/// Contracts from later phases are MOCKS in P2b (the Portal is P1d, IdentityClaims P3). Each keeps to the spec's
/// interface for the calls the TakeoverDesk and the CreatorRegistry make or receive. None models its real contract's
/// rules.

/// @notice Stand-in for ArgusV6Portal (P1d): the launch records the desk reads (`isPortal9Launch`, R-POR-10), the
///         reserved-address view (`isReserved`, R-POR-8: a fixed set plus the launch's own token, escrow and hook),
///         and §5 step 9's `CreatorRegistry.bind`.
contract MockPortalP2b {
    ArgusV6CreatorRegistry public registry;
    mapping(address token => bool) public isPortal9Launch;
    mapping(address addr => bool) public reservedSet;

    function setRegistry(ArgusV6CreatorRegistry r) external {
        registry = r;
    }

    function setReserved(address a, bool b) external {
        reservedSet[a] = b;
    }

    /// @notice §5 steps 9 and 13: bind the payout config, then record the launch.
    function recordLaunch(address token, PayoutConfig calldata config, address launcher) external {
        registry.bind(token, config, launcher);
        isPortal9Launch[token] = true;
    }

    function isReserved(address token, address addr) external view returns (bool) {
        if (reservedSet[addr] || addr == token) return true;
        if (token.code.length != 0) {
            IArgusV6Token t = IArgusV6Token(token);
            if (addr == t.escrow() || addr == t.hook()) return true;
        }
        return false;
    }
}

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
