// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title IArgusV6Token - per-launch 1B fixed ERC-20 with the per-swap dividend ledger (PRD §4.1, §6.3)
/// @notice Changed from Portal 8's `ArgusV5RewardedToken`. 18 decimals, total supply 1,000,000,000e18 minted once to
///         the Portal; constructor takes (name, symbol) only (R-TOK-1). Plain ERC-20, no transfer tax (R-TOK-2).
///         Phase P1 (§12).
/// @dev P1b builder names (PORTAL9_P1B_REPORT.md): `exclude` (the launch-tx exclusion write, R-TOK-4, §5 step 6),
///      `accrueQuoteReward` (the hook's accrual entry, R-HOOK-6; Portal 8's name kept), `bindHook`'s fifth parameter
///      `lineControl` (R-TOK-5 reads `LineControl.dexFactories`), `locker`, `vault`, `lineControl`, `isExcluded`,
///      `eligibleSupply`. `consumeClaim` keeps the Portal 8 parameter (holder).
///      `vault`: the line's `ArgusV6VestingVault` (`PortalWiring.vestingVault`, wiring slot 7; deployed in stage A by
///      CREATE2 with the Safe as its only privileged address, the surplus sweeper). It holds the optional partial dev
///      lock of the opening buy (§5 step 12) and any later lock of this token. Excluded at launch (§5 step 6, ruling
///      E2), so locked tokens earn no dividends and leave `eligibleSupply`; transfers in and out are untaxed.
interface IArgusV6Token is IERC20 {
    // ---------------------------------------------------------------- bindings (R-TOK-6, §5 step 7)
    function hook() external view returns (address); // read by the lane executor (R-EX-1)
    function escrow() external view returns (address); // read by the lane executor (R-EX-1)
    function locker() external view returns (address);
    function vault() external view returns (address);
    function lineControl() external view returns (address);
    function isExcluded(address account) external view returns (bool);
    /// @notice Total minus every excluded balance: the accrual denominator.
    function eligibleSupply() external view returns (uint256);

    /// @notice §5 step 6, R-TOK-4: Portal-only, before `bindHook` freezes the list.
    function exclude(address account) external;

    /// @notice One-shot, Portal-only (R-TOK-6, §5 step 7). Freezes the exclusion list; every bound part must already
    ///         be excluded.
    function bindHook(address hook_, address escrow_, address locker_, address vault_, address lineControl_) external;

    /// @notice Hook-only per-swap accrual (R-HOOK-6). Returns the reclassified amount (no eligible holder, retired
    ///         carry, or past the lifetime bound); saturates, never reverts.
    function accrueQuoteReward(uint256 quoteAmount) external returns (uint256 reclassifiedRaw);

    // ---------------------------------------------------------------- dividend ledger (R-TOK-3, ESCROW-01)
    /// @notice Reclassified dividend amount; the escrow counts it as an already-drawn dividend term (R-ESC-1).
    function totalReclassifiedRaw() external view returns (uint256);
    /// @notice Lifetime quote handed to `accrueQuoteReward` (accepted + overflow): every dividend slice the hook ever
    ///         accrued. The escrow's dividend surplus is measured against it (R-ESC-9, v2.11).
    function totalAccruedRaw() external view returns (uint256);
    function pendingOf(address holder) external view returns (uint256);
    function rawLiability() external view returns (uint256);
    /// @notice v2.24 §0.16 (IA2-003): launch tokens transferred out of the PoolManager (IA-R2b: or out of a pool flagged
    ///         by `markPool`; IA-F2, deny-by-default: or out of ANY excluded address, the PositionManager included) are
    ///         ineligible for any accrual in the same transaction. `inflowOf(a)` is that part of
    ///         `a`'s balance (transient, 0 once the transaction ends); `pendingOf` and claims settle
    ///         `balance - inflowOf`. A transfer moves the sender's inflow first.
    function inflowOf(address account) external view returns (uint256);
    /// @notice Σ `inflowOf` over eligible accounts; every accrual divides by `eligibleSupply - inflowTotal`.
    function inflowTotal() external view returns (uint256);
    /// @notice Escrow-only.
    function consumeClaim(address holder) external returns (uint256 amount);

    // ---------------------------------------------------------------- DEX-pool exclusion (R-TOK-5, D6c)
    /// @notice Permissionless, idempotent. `a` must have code; `a.factory()` (staticcall, gas-bounded, exactly 32
    ///         bytes, non-zero) must be on `LineControl.dexFactories`; `a.token0()` or `a.token1()` must be this
    ///         token; the factory confirms the pool by the call its stored venue kind fixes. Moves `a`'s pending
    ///         rewards into `poolForfeitRaw` and excludes `a`. IA-R2b: from then on, tokens out of `a` are inflow.
    function markPool(address a) external;

    /// @notice Counted by the escrow in the R-ESC-1 identity and paid to the router through `pushTreasury`.
    function poolForfeitRaw() external view returns (uint256);
}
