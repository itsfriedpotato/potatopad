// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {IArgusV6PartsFactory} from "../interfaces/IArgusV6Factories.sol";
import {ArgusV6Escrow} from "../ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../ArgusV6Locker.sol";
import {ArgusV6FactoryBase} from "../base/ArgusV6FactoryBase.sol";

/// @title ArgusV6PartsFactory - CREATE2 escrow + locker, Portal-only (PRD §6.6)
/// @notice R-FAC-2 (v2.5: `partsSalt`, separate from `hookSalt`, so the hook's init code - which embeds the predicted
///         escrow and locker - is fixed before the hook salt is mined):
///         - escrow at salt `keccak256(abi.encode(portal, launcher, partsSalt))`;
///         - locker at salt `keccak256(abi.encode(portal, launcher, partsSalt, "locker"))`.
///         The escrow's constructor takes (portal, PoolManager); the locker's (portal, PositionManager, lane executor).
///         R-FAC-3: `escrowInitCodeHash()`, `lockerInitCodeHash()`. R-POR-11 reads `laneExecutor()`.
contract ArgusV6PartsFactory is IArgusV6PartsFactory, ArgusV6FactoryBase {
    // forge-lint: disable-start(screaming-snake-case-immutable)
    address public immutable poolManager;
    address public immutable positionManager;
    address public immutable laneExecutor;
    // forge-lint: disable-end(screaming-snake-case-immutable)

    constructor(address deployer_, address poolManager_, address positionManager_, address laneExecutor_)
        ArgusV6FactoryBase(deployer_)
    {
        if (poolManager_ == address(0) || positionManager_ == address(0) || laneExecutor_ == address(0)) {
            revert ZeroAddress();
        }
        poolManager = poolManager_;
        positionManager = positionManager_;
        laneExecutor = laneExecutor_;
    }

    /// @inheritdoc IArgusV6PartsFactory
    function deployEscrow(address launcher, bytes32 partsSalt) external onlyPortal returns (address) {
        return _deploy(_escrowSalt(launcher, partsSalt), _escrowInitCode());
    }

    /// @inheritdoc IArgusV6PartsFactory
    function deployLocker(address launcher, bytes32 partsSalt) external onlyPortal returns (address) {
        return _deploy(_lockerSalt(launcher, partsSalt), _lockerInitCode());
    }

    /// @inheritdoc IArgusV6PartsFactory
    function escrowInitCodeHash() public view returns (bytes32) {
        return keccak256(_escrowInitCode());
    }

    /// @inheritdoc IArgusV6PartsFactory
    function lockerInitCodeHash() public view returns (bytes32) {
        return keccak256(_lockerInitCode());
    }

    /// @inheritdoc IArgusV6PartsFactory
    function predictEscrow(address launcher, bytes32 partsSalt) external view returns (address) {
        return _predict(_escrowSalt(launcher, partsSalt), escrowInitCodeHash());
    }

    /// @inheritdoc IArgusV6PartsFactory
    function predictLocker(address launcher, bytes32 partsSalt) external view returns (address) {
        return _predict(_lockerSalt(launcher, partsSalt), lockerInitCodeHash());
    }

    function _escrowSalt(address launcher, bytes32 partsSalt) internal view returns (bytes32) {
        return keccak256(abi.encode(portal, launcher, partsSalt));
    }

    function _lockerSalt(address launcher, bytes32 partsSalt) internal view returns (bytes32) {
        return keccak256(abi.encode(portal, launcher, partsSalt, "locker"));
    }

    function _escrowInitCode() internal view returns (bytes memory) {
        if (portal == address(0)) revert NotPortal();
        return abi.encodePacked(type(ArgusV6Escrow).creationCode, abi.encode(portal, poolManager));
    }

    function _lockerInitCode() internal view returns (bytes memory) {
        if (portal == address(0)) revert NotPortal();
        return abi.encodePacked(type(ArgusV6Locker).creationCode, abi.encode(portal, positionManager, laneExecutor));
    }
}
