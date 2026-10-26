// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";

/// ============================================================================================================
///  ARC USDC PRECOMPILE MOCKS - FOR POTATO'S REVIEW (PRD §9.2 "Arc USDC precompile mocks at 0x1800...00/...01")
/// ============================================================================================================
///  WHY. On Arc, the USDC ERC-20 `0x3600...0000` is a proxy whose implementation keeps NO balances in storage: it
///  forwards every move to a node precompile at `0x1800...0000`. On chain that address holds the single byte `0xef`, a
///  marker the Arc client recognises and revm does not, so on a PLAIN Foundry fork (forge / anvil 1.7.1, the project's
///  pinned toolchain) every `0x3600` transfer dies (`OpcodeNotFound`). P1a measured exactly this (PORTAL9_P1A_REPORT.md
///  §2). These mocks are etched over the markers so the REAL USDC proxy and implementation run unmodified on the fork.
///  **Plain Foundry only (run A15, 2026-10-26; Andrew's round-6 R6):** Circle's Arc Foundry (`circlefin/arc-foundry`,
///  v0.8.0-2 = foundry 1.7.1-dev `d497bee`, installed beside the pinned toolchain as `arc-forge` / `arc-cast` /
///  `arc-anvil`) runs Arc's precompiles: on an `arc-anvil` fork of Arc at 23,926,200 a holder's `transfer` of 1 USDC
///  executed (status 1, 73,746 gas) with Arc's double `Transfer` log, and the deploy rehearsal ran its USDC path on it
///  with no stand-in (`tools/portal9-rehearsal`, `REHEARSAL_USDC=native`; runbook §9 (A15)). These mocks are for the
///  plain toolchain the build and the deploy tools pin.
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
///  3. `0x1800...0001`, Arc's **Native Coin Control** precompile ("Address blocklist for the native coin": docs.arc.io,
///     Concepts > Execution layer): `isBlocklisted(address)` (selector `0x8e204c43`), a STATICCALL from the
///     implementation, with a test setter. **What the implementation asks it, measured on an Arc Foundry fork at
///     23,926,200 (run A15, 2026-10-26, `debug_traceCall` with the call tracer):** `transferFrom` asks ONCE, about the
///     SPENDER (`msg.sender`) only, before the move; `transfer` does not ask at all; the proxy's `isBlacklisted(address)`
///     view forwards the asked address to it. **What Arc's USDC blocklist actually does** (docs.arc.io, Integrate >
///     Wallet integration and Infrastructure > "Monitor Blocklist Compliance"): it is enforced at runtime on EVERY
///     move: a `transfer` or `transferFrom` whose SENDER or RECIPIENT is blocklisted reverts (state rolls back, the gas
///     is consumed); a transaction from a blocklisted sender is rejected by the RPC node before the mempool; the
///     `Blocklisted` / `UnBlocklisted` events on `0x3600...0000` publish the list. That from / to enforcement is done
///     inside the Native Coin Authority precompile (`0x1800...0000`, the move itself; item 1), not through a call the
///     implementation makes, so it is NOT modelled here: the mock's `transfer(from, to, amount18)` moves native balance
///     for any `from` and `to`, and `setBlocked` only answers the spender question above. A test about a blocklisted
///     holder (AR-5; round 6's O4: a blocklisted wallet cannot withdraw its takeover deposit or its dividends until
///     unblocked, and nothing can move them for it) must model that revert itself (a precompile mock that refuses, as
///     contracts-ark's `NativeRejector` does for native payouts). Before run A15 this item read "on the SPENDER of
///     `transferFrom` only" as if that were the whole blocklist.
///
///  WHAT IS NOT MODELLED (do not over-trust these mocks)
///  - Native-value transfers (`call{value:}`) emit Arc's 18-decimal log at the node level, below the EVM. revm has no
///    hook for it, so on a fork a native send emits NO log at all. Only ERC-20 (`0x3600`) moves get the double log.
///  - The from / to blocklist on every USDC move, ERC-20 or native value, enforced by the Native Coin Authority
///    (item 3), and the RPC node's pre-mempool rejection of a blocklisted sender. Not emulated: `setBlocked` affects the
///    `transferFrom` spender check only.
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

    /// @notice Give `who` EXACTLY `amount6` of USDC (6 decimals) by SETTING its native balance (one balance on Arc).
    ///         Run A15 (2026-10-26; Andrew's round-6 R8): it sets, as this comment always said. Before run A15 it ADDED
    ///         (`who.balance + amount6 * 1e12`) while every fork fixture's `_give` passed `balanceOf(who) + amount` into
    ///         it, so funding an address twice doubled what it already held (no assertion depended on it: the fork suites
    ///         pass unchanged). To add, pass `balanceOf(who) + amount` (the fixtures) or use `give6`.
    ///         `test/arc/fork/ArcUsdcDeal6Fork.t.sol` pins both.
    function deal6(address who, uint256 amount6) internal {
        VM.deal(who, amount6 * 1e12);
    }

    /// @notice Add `amount6` of USDC (6 decimals) to `who` (the additive form; `balanceOf == balance / 1e12` on Arc).
    function give6(address who, uint256 amount6) internal {
        VM.deal(who, who.balance + amount6 * 1e12);
    }
}
