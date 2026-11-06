// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6CreatorRegistry} from "../../../src/ArgusV6CreatorRegistry.sol";
import {IArgusV6Token} from "../../../src/interfaces/IArgusV6Token.sol";
import {PayoutConfig} from "../../../src/types/ArgusV6Types.sol";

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
