// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {CrankGroup, SkipReason} from "../types/ArgusV6Types.sol";

/// @title IArgusV6LaneExecutor - permissionless lane cranks (PRD §4.1, §6.14)
/// @notice One singleton replacing Portal 8's Burn / Liquidity / Lock executors (R-EX-0, E1g). Two groups per
///         launch: BUY (burn + lock in one swap; tokens split pro rata - burn share to 0x...dEaD, lock share to the
///         lock vault through `IArgusLockVault`) and LIQUIDITY (swap share + add through the locker). Phase P4 (§12).
///         EVERY PARAMETER AND SAFETY CLAIM IS PROVISIONAL until P4 reproduces the fork results (§6.14, §13
///         E1a-E1j, DEC-1 option C decided): MAX_STEP 10, MAX_MOVE 100, K 10, MIN_FILL_BPS 5,000,
///         BUCKET_WINDOW 1,200 blocks (DEC-3), CAP = theta/2.
///         - No amount argument: the executor sizes every crank (Andrew #7).
///         - Authenticate token/escrow/hook/pool/position (R-EX-1). Draw before opening its own unlock; BUY only,
///           never sell (R-EX-3). A no-op never reverts and changes no state (R-EX-2).
/// @dev Size gate: must fit < 24,000 bytes or fall back to separate BUY / LIQUIDITY contracts (F5, §0 item 5) - P1/P4.
///      LOCK VAULT (R-LV-1, DEC-4): coded against the PLACEHOLDER `IArgusLockVault` until Redbullish's interface
///      lands. Its deposit call must never revert a crank for reasons outside the executor's control, or the BUY
///      group needs a fallback where the burn share still executes (R-LV-1 q1).
///      P4a builder names (PORTAL9_P4A_REPORT.md): `setPortal` / `PortalSet` (§10 step 2 one-shot wiring),
///      `LockDeferred`, the errors below, and the views `portal`, `launchState`, `bucketState`, `bucketLevelNow`,
///      `theta`, `bucketQuote`, `bucketCharge`. v2.13 (PORTAL9_P4B_REPORT.md): `retryLock`, `deployer`, `lockVault`.
///      v2.14 (PORTAL9_P4C_REPORT.md): `bucketState` returns both group levels; `bucketLevelNow` → `bucketLevelsNow`.
interface IArgusV6LaneExecutor {
    // ---------------------------------------------------------------- events (R-EX-5, indexer-complete)
    /// @notice `refTick` is the hook's `effectiveRefTick()` in POOL orientation (v2.13, P4a Q-6), read at crank start;
    ///         `anchorTickUp` is the buy-direction tick of `anchorSqrtUp`, rounded down. `bucketCharge` and
    ///         `bucketLevel` are in 1e-6 tick units; `bucketLevel` is the cranked GROUP's own level after its charge
    ///         (v2.14, P4b F-1: one level per group).
    event Cranked(
        address indexed token,
        CrankGroup indexed group,
        int24 refTick,
        int24 anchorTickUp,
        uint256 bucketCharge,
        uint256 bucketLevel
    );
    event Burned(address indexed token, uint256 quoteSpent, uint256 tokensBurned);
    /// @notice A lock is reported as a lock, never as a burn (M). Terms follow DEC-4.
    event Locked(address indexed token, uint256 quoteSpent, uint256 tokensLocked, address vault);
    event LiquidityAdded(
        address indexed token,
        uint256 quoteSwapped,
        uint256 tokensBought,
        uint256 quoteAdded,
        uint256 tokensAdded,
        uint128 liquidity
    );
    event CrankSkipped(address indexed token, CrankGroup indexed group, SkipReason reason);
    /// @notice R-LV-1 q1 fallback (P4a builder name): the vault refused the lock share, so the burn share executed
    ///         alone and `tokensPending` launch tokens wait in the executor for `retryLock(token)` or the next executed
    ///         BUY crank. Never a burn and never a `Locked`. From `retryLock`, `quoteSpent` and `tokensDeferred` are 0.
    event LockDeferred(address indexed token, uint256 quoteSpent, uint256 tokensDeferred, uint256 tokensPending);
    /// @notice §10 step 2: the deployer's one-shot wiring of the Portal (R-EX-1 reads launches from it).
    event PortalSet(address indexed portal);

    // ---------------------------------------------------------------- errors (P4a builder names)
    error NotDeployer();
    error PortalAlreadySet();
    error PortalNotSet();
    error ZeroAddress();
    error NotPoolManager();
    error UnexpectedCallback();
    /// @notice R-EX-1: `portal.launches(token)` has no record (a forged token).
    error NotALaunch(address token);
    /// @notice R-EX-1: the token's hook, escrow, locker or vault differs from the Portal's record or this line.
    error BindingMismatch(address token);
    /// @notice R-EX-1: the position's pool key is not the hook's pool, or not the (token, quote) pair.
    error PoolMismatch(address token);
    /// @notice R-EX-1: the Portal's position is not owned by the launch's locker.
    error PositionMismatch(address token);
    /// @notice R-EX-1: the escrow is not this launch's, or does not name this executor.
    error EscrowMismatch(address token);
    /// @notice R-LV-1 q1: the caller passed too little gas for the vault call (the caller's fault, not the vault's).
    error InsufficientGasForVault();
    error TickOutOfRange();

    // ---------------------------------------------------------------- entry points (R-EX-0)
    function crankBuy(address token) external;
    function crankLiquidity(address token) external;
    /// @notice Both groups. The interim keeper calls this (§8.4). Both groups' `cap_g` come from the budget shares at
    ///         the call's start (v2.13 Q-2, v2.14 Q-B1); each group spends only its own level (v2.14, P4b F-1).
    function crank(address token) external;
    /// @notice R-LV-1 (v2.13, P4a Q-5): permissionless. Offers the launch's `lockPending` to the vault under the same
    ///         gas guard as a BUY crank (a starved call reverts `InsufficientGasForVault`). Emits `Locked` for what the
    ///         vault took and `LockDeferred` for what it did not. With nothing pending it is a no-op and never reverts.
    function retryLock(address token) external;

    // ---------------------------------------------------------------- wiring (§10 step 2, R-POR-11)
    /// @notice One-shot; only `deployer`, a constructor argument (v2.13, Q-D1).
    function setPortal(address portal_) external;
    function portal() external view returns (address);
    function deployer() external view returns (address);
    /// @notice The lock vault, a constructor immutable: one vault for Portal 9's life (R-LV-1, P4a Q-7). The Portal's
    ///         wiring cross-check reads it (R-POR-11, Q-D3).
    function lockVault() external view returns (address);

    // ---------------------------------------------------------------- views
    /// @notice Slot 1 (R-EX-0): the shared anchor and the per-group rate stamps.
    function launchState(address token)
        external
        view
        returns (uint160 anchorSqrtUp, uint32 anchorBlock, uint32 lastCrankBuy, uint32 lastCrankLiquidity);
    /// @notice Slot 2 (R-EX-0, v2.14): both group levels as last written (1e-6 tick units), the shared refill stamp,
    ///         the cached CAP (0 = never cranked) and the lock share waiting on the vault.
    function bucketState(address token)
        external
        view
        returns (uint32 levelBuy, uint32 levelLiq, uint32 bucketBlock, uint64 cap, uint96 lockPending);
    /// @notice Both group levels now (R-EX-2, v2.14): `cap_g = CAP × share_g` from the CURRENT budgets (a group under
    ///         `minCrankRaw` counts 0), each level refilled at `cap_g / BUCKET_WINDOW` per block and cut to `cap_g`.
    ///         What a single-group crank in this block would see; each is `cap_g` for a launch never cranked.
    function bucketLevelsNow(address token)
        external
        view
        returns (uint256 levelBuy, uint256 levelLiq, uint256 capBuy, uint256 capLiq);
    /// @notice θ in whole ticks, rounded down (§6.14).
    function theta(uint16 buyTaxBps, uint16 sellTaxBps) external pure returns (uint256);
    /// @notice `bucketQ = Y_ref × (getSqrtPriceAtTick(allowance) / 2^96 − 1)`, interpolated, rounded down (R-EX-2).
    function bucketQuote(uint256 yRef, uint256 allowance) external pure returns (uint256);
    /// @notice `charge = getTickAtSqrtPrice(2^96 × (Y_ref + q) / Y_ref)`, interpolated, rounded up (R-EX-2).
    function bucketCharge(uint256 yRef, uint256 q) external pure returns (uint256);
}
