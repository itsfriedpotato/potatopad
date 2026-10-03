// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title IArgusV6Token - per-launch 1B fixed ERC-20 with the per-swap dividend ledger (PRD §4.1, §6.3)
/// @notice Changed from Portal 8's `ArgusV5RewardedToken`. 18 decimals, total supply 1,000,000,000e18 minted once to
///         the Portal; constructor takes (name, symbol) only (R-TOK-1). Plain ERC-20, no transfer tax (R-TOK-2).
///         Phase P1 (§12).
/// @dev Required by the PRD but not yet NAMED there, so not declared in P0 (P1 names them):
///      - "the other binds" (R-TOK-6) and the launch-tx exclusion writes (R-TOK-4, §5 step 6);
///      - the accrual entry the hook calls per swap (R-HOOK-6; Portal 8 named it `accrueQuoteReward`).
///      `consumeClaim` takes the Portal 8 baseline parameter (holder); P1 may change it.
///      Lock-vault coupling (R-LV-1 q4, OPEN): the vault is excluded from dividends at launch, frozen; if locked or
///      vested tokens should earn dividends that rule changes before freeze.
interface IArgusV6Token is IERC20 {
    // ---------------------------------------------------------------- bindings (R-TOK-6, §5 step 7)
    function hook() external view returns (address); // read by the lane executor (R-EX-1)
    function escrow() external view returns (address); // read by the lane executor (R-EX-1)

    /// @notice One-shot, Portal-only (R-TOK-6). Parameters are P1's (Portal 8 bound six addresses here).
    function bindHook(address hook_, address escrow_, address locker_, address vault_) external;

    // ---------------------------------------------------------------- dividend ledger (R-TOK-3, ESCROW-01)
    /// @notice Reclassified dividend amount; the escrow counts it as an already-drawn dividend term (R-ESC-1).
    function totalReclassifiedRaw() external view returns (uint256);
    function pendingOf(address holder) external view returns (uint256);
    function rawLiability() external view returns (uint256);
    /// @notice Escrow-only.
    function consumeClaim(address holder) external returns (uint256 amount);

    // ---------------------------------------------------------------- DEX-pool exclusion (R-TOK-5, D6c)
    /// @notice Permissionless, idempotent. `a` must have code; `a.factory()` (staticcall, gas-bounded, exactly 32
    ///         bytes, non-zero) must be on `LineControl.dexFactories`; `a.token0()` or `a.token1()` must be this
    ///         token; the factory confirms the pool by the call its stored venue kind fixes. Moves `a`'s pending
    ///         rewards into `poolForfeitRaw` and excludes `a`.
    function markPool(address a) external;

    /// @notice Counted by the escrow in the R-ESC-1 identity and paid to the router through `pushTreasury`.
    function poolForfeitRaw() external view returns (uint256);
}
