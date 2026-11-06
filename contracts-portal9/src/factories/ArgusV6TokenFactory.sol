// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IArgusV6TokenFactory} from "../interfaces/IArgusV6Factories.sol";
import {ArgusV6Token} from "../ArgusV6Token.sol";
import {ArgusV6FactoryBase} from "../base/ArgusV6FactoryBase.sol";

/// @title ArgusV6TokenFactory - CREATE2 token deploy, Portal-only (PRD §6.6, PORTAL-12)
/// @notice R-FAC-2: the token lands at CREATE2(this, `keccak256(abi.encode(portal, launcher, tokenSalt))`,
///         `keccak256(creationCode ++ abi.encode(name, symbol))`). The token's constructor takes (name, symbol) only and
///         reads its Portal from this factory's `portal()` (R-TOK-1, v2.11), so its init code - and therefore the vanity
///         address the launcher mined - depends on nothing else. R-FAC-3: `tokenInitCodeHash(name, symbol)` for miners.
contract ArgusV6TokenFactory is IArgusV6TokenFactory, ArgusV6FactoryBase {
    constructor(address deployer_) ArgusV6FactoryBase(deployer_) {}

    /// @inheritdoc IArgusV6TokenFactory
    function deployToken(address launcher, bytes32 tokenSalt, string calldata name, string calldata symbol)
        external
        onlyPortal
        returns (address)
    {
        return _deploy(_salt(launcher, tokenSalt), _initCode(name, symbol));
    }

    /// @inheritdoc IArgusV6TokenFactory
    function tokenInitCodeHash(string calldata name, string calldata symbol) public pure returns (bytes32) {
        return keccak256(_initCode(name, symbol));
    }

    /// @inheritdoc IArgusV6TokenFactory
    function predictToken(address launcher, bytes32 tokenSalt, string calldata name, string calldata symbol)
        external
        view
        returns (address)
    {
        return _predict(_salt(launcher, tokenSalt), tokenInitCodeHash(name, symbol));
    }

    function _salt(address launcher, bytes32 tokenSalt) internal view returns (bytes32) {
        return keccak256(abi.encode(portal, launcher, tokenSalt));
    }

    function _initCode(string calldata name, string calldata symbol) internal pure returns (bytes memory) {
        return abi.encodePacked(type(ArgusV6Token).creationCode, abi.encode(name, symbol));
    }
}
