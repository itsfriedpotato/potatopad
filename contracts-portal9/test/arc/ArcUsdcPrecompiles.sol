// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";

/// ============================================================================================================
///  ARC USDC PRECOMPILE MOCKS - FOR POTATO'S REVIEW (PRD §9.2 "Arc USDC precompile mocks at 0x1800...00/...01")
/// ============================================================================================================
///  WHY. On Arc, the USDC ERC-20 `0x3600...0000` is a proxy whose implementation keeps NO balances in storage: it
///  forwards every move to a node precompile at `0x1800...0000`. On chain that address holds the single byte `0xef`, a
///  marker the Arc client recognises and revm does not, so on a Foundry fork every `0x3600` transfer dies
///  (`OpcodeNotFound`). P1a measured exactly this (PORTAL9_P1A_REPORT.md §2). These mocks are etched over the markers
///  so the REAL USDC proxy and implementation run unmodified on the fork.
///
///  PROVENANCE. The audit's 270-test harness (which ships its own mocks) is NOT on this machine (P0 §7.5; searched
///  again in P1b: no `audit` folder under ~/Desktop/Agent Mac/outputs holds Solidity). These are minimal mocks written
///  for P1b, modelled on this repo's own `contracts-ark/test/utils/Fixtures.sol` (`ArcNativeUsdcShim`,
///  `ArcBlocklistShim`, arc-chain, audited 2026-09-03), whose selectors were read off a live trace. contracts-ark was
///  only read, not changed.
///
///  WHAT IS MODELLED
///  1. `0x1800...0000` native-balance precompile:
///     - `transfer(address from, address to, uint256 amount18)` (selector 0xbeabacc8): moves NATIVE wei with
///       `vm.deal` (Arc's ERC-20 view and native balance are ONE balance; `0x3600.balanceOf(a) == a.balance / 1e12`
///       already holds on a fork with no help). The amount arrives already scaled to 18 decimals.
///     - `totalSupply()` (0x18160ddd): a settable number (the real one is not observable under fork).
///     - ANY other selector reverts `UnmodelledPrecompileCall(selector)`: an unknown call is a fact about Arc we have
///       not learnt yet, so it stops a test instead of skewing one.
///  2. THE DOUBLE TRANSFER LOG (PRD §8.5). Measured live on Arc mainnet (block 23,935,762, tx
///     0xfa63af9670bb3cedfcc101fcbd94912367dc16ba0bda1055ffccc7d6063e53af, PoolManager -> wallet USDC transfer): ONE
///     ERC-20 transfer emits TWO `Transfer` logs, in this order:
///       - first, from `0xffff...fffe`, the amount in 18 decimals (67,435,000,000,000,000);
///       - then, from `0x3600...0000`, the amount in 6 decimals (67,435).
///     The real implementation emits the second one itself. The mock precompile reproduces the first by calling a
///     log emitter etched at `0xffff...fffe`, during the precompile call, so the order matches the chain.
///  3. `0x1800...0001` blocklist precompile: `isBlocklisted(address)` (a STATICCALL from the implementation, on the
///     SPENDER of `transferFrom` only), with a test setter.
///
///  WHAT IS NOT MODELLED (do not over-trust these mocks)
///  - Native-value transfers (`call{value:}`) emit Arc's 18-decimal log at the node level, below the EVM. revm has no
///    hook for it, so on a fork a native send emits NO log at all. Only ERC-20 (`0x3600`) moves get the double log.
///  - Arc's node-level blocklist on native value transfers (the second of Arc's two blocklists). Not emulable.
///  - `vm.deal` is not journaled: a balance moved by the mock SURVIVES a reverting frame. A test that expects a USDC
///    move inside a reverting call must snapshot around it (`vm.snapshotState` / `revertToState`).
///  - `0x1800...0002` and above also hold the `0xef` marker on chain; nothing on the P1b paths reaches them. A test
///    that dies with `OpcodeNotFound` there has found new Arc behaviour, not a bug.
///  - Gas: the mocks' gas is not Arc's precompile gas. Do not read USDC-path gas numbers from a fork run as Arc's.
/// ============================================================================================================

/// @notice Etched at `0x1800...0000`.
contract ArcNativeUsdcPrecompileMock {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    error UnmodelledPrecompileCall(bytes4 selector);
    error InsufficientNativeBalance(address from, uint256 have, uint256 want);

    uint256 public totalSupplyNative18;

    function setTotalSupply(uint256 value) external {
        totalSupplyNative18 = value;
    }

    fallback(bytes calldata data) external returns (bytes memory) {
        // casting is safe: the first four bytes of calldata are the selector by definition.
        // forge-lint: disable-next-line(unsafe-typecast)
        bytes4 selector = bytes4(data);
        if (selector == 0xbeabacc8) {
            (address from, address to, uint256 amount18) = abi.decode(data[4:], (address, address, uint256));
            uint256 have = from.balance;
            if (have < amount18) revert InsufficientNativeBalance(from, have, amount18);
            // Debit first, then re-read: a self-transfer must not mint.
            VM.deal(from, have - amount18);
            VM.deal(to, to.balance + amount18);
            // §8.5: the 18-decimal log from 0xffff...fffe comes FIRST (measured order).
            ArcNativeTransferLog(ArcUsdc.NATIVE_LOG).emitTransfer(from, to, amount18);
            return abi.encode(true);
        }
        if (selector == 0x18160ddd) return abi.encode(totalSupplyNative18);
        revert UnmodelledPrecompileCall(selector);
    }
}

/// @notice Etched at `0xffff...fffe`: emits the 18-decimal `Transfer` log Arc's native layer emits.
contract ArcNativeTransferLog {
    event Transfer(address indexed from, address indexed to, uint256 value);

    function emitTransfer(address from, address to, uint256 value) external {
        emit Transfer(from, to, value);
    }
}

/// @notice Etched at `0x1800...0001`. A pure reader (the implementation STATICCALLs it).
contract ArcBlocklistPrecompileMock {
    mapping(address => bool) private _blocked;

    function setBlocked(address account, bool value) external {
        _blocked[account] = value;
    }

    function isBlocklisted(address account) external view returns (bool) {
        return _blocked[account];
    }
}

library ArcUsdc {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address internal constant USDC = 0x3600000000000000000000000000000000000000;
    address internal constant NATIVE = 0x1800000000000000000000000000000000000000;
    address internal constant BLOCKLIST = 0x1800000000000000000000000000000000000001;
    address internal constant NATIVE_LOG = 0xffffFFFfFFffffffffffffffFfFFFfffFFFfFFfE;

    /// @notice Etch all three. Run after `createSelectFork`, before anything touches `0x3600` as an ERC-20.
    function install() internal returns (ArcNativeUsdcPrecompileMock native, ArcBlocklistPrecompileMock blocklist) {
        VM.etch(NATIVE, address(new ArcNativeUsdcPrecompileMock()).code);
        // `vm.deal` from etched code needs explicit permission.
        VM.allowCheatcodes(NATIVE);
        VM.etch(BLOCKLIST, address(new ArcBlocklistPrecompileMock()).code);
        VM.etch(NATIVE_LOG, address(new ArcNativeTransferLog()).code);
        VM.label(NATIVE, "ArcNativeUsdcPrecompileMock");
        VM.label(BLOCKLIST, "ArcBlocklistPrecompileMock");
        VM.label(NATIVE_LOG, "ArcNativeTransferLog");
        // etch copies code, not storage: configure through the etched addresses.
        return (ArcNativeUsdcPrecompileMock(payable(NATIVE)), ArcBlocklistPrecompileMock(BLOCKLIST));
    }

    /// @notice Give `who` `amount6` of USDC (6 decimals) by setting its native balance (one balance on Arc).
    function deal6(address who, uint256 amount6) internal {
        VM.deal(who, who.balance + amount6 * 1e12);
    }
}
