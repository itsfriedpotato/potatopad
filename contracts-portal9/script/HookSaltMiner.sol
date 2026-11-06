// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6TaxHook} from "../src/ArgusV6TaxHook.sol";
import {ArgusV6Escrow} from "../src/ArgusV6Escrow.sol";
import {ArgusV6Locker} from "../src/ArgusV6Locker.sol";
import {TaxHookConfig} from "../src/types/ArgusV6Types.sol";

/// @notice The line's singleton addresses a hook's init code depends on (all fixed once Portal 9 is deployed).
struct HookLine {
    address portal;
    address hookFactory;
    address partsFactory;
    address poolManager;
    address positionManager;
    address feeRouter;
    address laneExecutor;
    address quoteRegistry;
}

/// @title HookSaltMiner - the ONE hook-salt mining algorithm (R-HOOK-1, R-FAC-2, B2), offline and deterministic
/// @notice Used by `script/MineHookSalt.s.sol` (behind `tools/mine-hook-salt`, for the front end) and by the tests'
///         `_mineHookSalt`, so both search exactly the same way.
///         - The hook's init code is `creationCode ++ abi.encode(TaxHookConfig)`. It embeds the Portal, the launch's
///           predicted escrow and locker (from `partsSalt`, never from `hookSalt`), the quote and the taxes, so it is
///           fixed BEFORE mining and each try hashes only the 85-byte CREATE2 preimage.
///         - The search runs `salt = start, start + 1, ...` and returns the first salt whose CREATE2 address under the
///           HookFactory has low 14 bits (`MASK` = v4's `Hooks.ALL_HOOK_MASK`) exactly `FLAGS` = `0x28EC` (the hook's
///           permission bits, `ArgusV6TaxHook.HOOK_FLAGS`; v2.24 added BEFORE_DONATE). ~16,384 tries expected.
/// @dev `hookInitCodeHash` is only right when this file is built from the SAME sources and compiler settings as the
///      deployed HookFactory and PartsFactory (`type(...).creationCode` carries the CBOR metadata hash). The Portal's
///      `hookInitCodeHash(...)` view is the on-chain reference; the tests assert the two are equal.
library HookSaltMiner {
    /// @dev Literals (inline assembly reads them); a test asserts FLAGS == ArgusV6TaxHook.HOOK_FLAGS and
    ///      MASK == Hooks.ALL_HOOK_MASK.
    uint256 internal constant FLAGS = 0x28EC;
    uint256 internal constant MASK = 0x3FFF;

    /// @notice R-FAC-2: the escrow's CREATE2 address (PartsFactory, salt keccak(portal, launcher, partsSalt)).
    function escrowOf(HookLine memory a, address launcher, bytes32 partsSalt) internal pure returns (address) {
        return _create2(
            a.partsFactory,
            keccak256(abi.encode(a.portal, launcher, partsSalt)),
            keccak256(abi.encodePacked(type(ArgusV6Escrow).creationCode, abi.encode(a.portal, a.poolManager)))
        );
    }

    /// @notice R-FAC-2: the locker's CREATE2 address (PartsFactory, salt keccak(portal, launcher, partsSalt, "locker")).
    function lockerOf(HookLine memory a, address launcher, bytes32 partsSalt) internal pure returns (address) {
        return _create2(
            a.partsFactory,
            keccak256(abi.encode(a.portal, launcher, partsSalt, "locker")),
            keccak256(
                abi.encodePacked(
                    type(ArgusV6Locker).creationCode, abi.encode(a.portal, a.positionManager, a.laneExecutor)
                )
            )
        );
    }

    /// @notice R-FAC-3: the hook's init-code hash for one launch; equals the Portal's `hookInitCodeHash(...)`.
    function hookInitCodeHash(
        HookLine memory a,
        address launcher,
        bytes32 partsSalt,
        address quote,
        uint16 buyTaxBps,
        uint16 sellTaxBps
    ) internal pure returns (bytes32) {
        TaxHookConfig memory c = TaxHookConfig({
            poolManager: a.poolManager,
            portal: a.portal,
            escrow: escrowOf(a, launcher, partsSalt),
            locker: lockerOf(a, launcher, partsSalt),
            positionManager: a.positionManager,
            router: a.feeRouter,
            laneExecutor: a.laneExecutor,
            quoteRegistry: a.quoteRegistry,
            quote: quote,
            buyTaxBps: buyTaxBps,
            sellTaxBps: sellTaxBps
        });
        return keccak256(abi.encodePacked(type(ArgusV6TaxHook).creationCode, abi.encode(c)));
    }

    /// @notice The first `salt >= start` whose CREATE2(hookFactory, salt, initCodeHash) address carries exactly the
    ///         permission bits 0x28EC in its low 14 bits, and that address.
    function mine(address hookFactory, bytes32 initCodeHash, uint256 start)
        internal
        pure
        returns (bytes32 salt, address hook)
    {
        // The 85-byte CREATE2 preimage in scratch memory past the free pointer: no allocation per try.
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore8(m, 0xff)
            mstore(add(m, 0x01), shl(96, hookFactory))
            mstore(add(m, 0x35), initCodeHash)
            for { let i := start } 1 { i := add(i, 1) } {
                mstore(add(m, 0x15), i)
                let h := keccak256(m, 0x55)
                if eq(and(h, MASK), FLAGS) {
                    salt := i
                    hook := and(h, 0xffffffffffffffffffffffffffffffffffffffff)
                    break
                }
            }
        }
    }

    /// @notice True when `hook` carries exactly the permission bits (what the Portal's `HookMismatch` check requires,
    ///         together with an empty address).
    function hasFlags(address hook) internal pure returns (bool) {
        return uint160(hook) & MASK == FLAGS;
    }

    function _create2(address factory, bytes32 salt, bytes32 initCodeHash) private pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), factory, salt, initCodeHash)))));
    }
}
