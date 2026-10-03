// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IArgusV6FactoryWiring} from "../interfaces/IArgusV6Factories.sol";

/// @title ArgusV6FactoryBase - the wiring and CREATE2 rules every Portal 9 factory shares (PRD §6.6)
/// @notice R-FAC-1: every `deploy*` is Portal-only, and the Portal is set ONCE by the deployer, then locked (§10 step 2:
///         the Portal and its factories need each other's address, so the factories take it through a one-shot setter).
///         PORTAL-11: a CREATE2 target that already has code is refused with `TargetHasCode`.
abstract contract ArgusV6FactoryBase is IArgusV6FactoryWiring {
    // forge-lint: disable-next-line(screaming-snake-case-immutable)
    address public immutable deployer;
    address public portal;

    constructor(address deployer_) {
        if (deployer_ == address(0)) revert ZeroAddress();
        deployer = deployer_;
    }

    /// @inheritdoc IArgusV6FactoryWiring
    function setPortal(address portal_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (portal != address(0)) revert PortalAlreadySet();
        if (portal_ == address(0)) revert ZeroAddress();
        portal = portal_;
        emit PortalSet(portal_);
    }

    modifier onlyPortal() {
        if (msg.sender != portal || msg.sender == address(0)) revert NotPortal();
        _;
    }

    /// @dev The CREATE2 address this factory gives `salt` and `initCodeHash`.
    function _predict(bytes32 salt, bytes32 initCodeHash) internal view returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, initCodeHash)))));
    }

    /// @dev CREATE2 of `initCode` at `salt`; refuses a target that already has code (PORTAL-11).
    function _deploy(bytes32 salt, bytes memory initCode) internal returns (address a) {
        address target = _predict(salt, keccak256(initCode));
        if (target.code.length != 0) revert TargetHasCode(target);
        assembly ("memory-safe") {
            a := create2(0, add(initCode, 0x20), mload(initCode), salt)
        }
        if (a == address(0)) {
            assembly ("memory-safe") {
                let p := mload(0x40)
                returndatacopy(p, 0, returndatasize())
                revert(p, returndatasize())
            }
        }
    }
}
