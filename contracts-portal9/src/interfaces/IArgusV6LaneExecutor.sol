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
interface IArgusV6LaneExecutor {
    // ---------------------------------------------------------------- events (R-EX-5, indexer-complete)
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

    // ---------------------------------------------------------------- entry points (R-EX-0)
    function crankBuy(address token) external;
    function crankLiquidity(address token) external;
    /// @notice Both groups. The interim keeper calls this (§8.4).
    function crank(address token) external;
}
