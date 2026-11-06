// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IArgusV6HookFactory} from "../interfaces/IArgusV6Factories.sol";
import {ArgusV6TaxHook} from "../ArgusV6TaxHook.sol";
import {ArgusV6FactoryBase} from "../base/ArgusV6FactoryBase.sol";
import {TaxHookConfig} from "../types/ArgusV6Types.sol";

/// @title ArgusV6HookFactory - CREATE2 hook, Portal-only (PRD §6.6)
/// @notice R-FAC-2: the hook lands at CREATE2(this, `hookSalt`, `keccak256(creationCode ++ abi.encode(c))`). The init
///         code embeds the Portal, the predicted escrow and locker (both folding in the creator and `partsSalt`) and
///         the PositionManager (R-HOOK-12), so it is fixed before mining and each mining attempt hashes only the
///         85-byte CREATE2 preimage. The hook's own constructor refuses an address whose low 14 bits are not 0x28EC
///         (R-HOOK-1, v2.24: BEFORE_DONATE added, IA1-001); the Portal checks the predicted address first
///         (`HookMismatch`, §5 step 5).
///         R-FAC-3: `hookInitCodeHash(c)`.
contract ArgusV6HookFactory is IArgusV6HookFactory, ArgusV6FactoryBase {
    constructor(address deployer_) ArgusV6FactoryBase(deployer_) {}

    /// @inheritdoc IArgusV6HookFactory
    function deployHook(bytes32 hookSalt, TaxHookConfig calldata c) external onlyPortal returns (address) {
        return _deploy(hookSalt, _initCode(c));
    }

    /// @inheritdoc IArgusV6HookFactory
    function hookInitCodeHash(TaxHookConfig calldata c) public pure returns (bytes32) {
        return keccak256(_initCode(c));
    }

    /// @inheritdoc IArgusV6HookFactory
    function predictHook(bytes32 hookSalt, TaxHookConfig calldata c) external view returns (address) {
        return _predict(hookSalt, hookInitCodeHash(c));
    }

    function _initCode(TaxHookConfig calldata c) internal pure returns (bytes memory) {
        return abi.encodePacked(type(ArgusV6TaxHook).creationCode, abi.encode(c));
    }
}
