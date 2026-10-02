// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IArgusV6TakeoverDesk - CTO applications, deposits, atomic approval (permanent singleton)
/// @notice PRD §4.1, §6.11. Phase P2 (§12).
///         - Excluded from dividends on every Portal 9 token; never in a fee path; write surface is exactly
///           `CreatorRegistry.ctoApply`, escrow `settleCreator` (through the registry), deposit token transfers and
///           USDC transfers (R-CTO-1, I-6).
///         - Parameters snapshotted per application: holdBps 1,000, burnBps 500, fee 250 USDC, lapse 14 days,
///           minAge 0, inactivityWindow 3 days (R-CTO-2).
///         - `approve` needs exactly one open application, `minAge`, not lapsed, and
///           `now >= lastActive + inactivityWindow` (R-CTO-4); on-chain activity hard-blocks a CTO.
///         - Rejections, expiry and cancellations never push funds: pull refunds only (R-CTO-5); no early
///           withdrawal (R-CTO-6).
/// @dev NOT DECLARED - PRD CONFLICT: R-CTO-3 names the entry point `apply(token, uint256 tweetId, string contact)`,
///      but `apply` is a reserved keyword in Solidity 0.8.26 (solc: "Expected identifier but got reserved keyword
///      'apply'"). It cannot compile under that name. The rename is M's call - see PORTAL9_P0_REPORT.md §6, Q-CTO-1.
///      Also not yet named by the PRD: the CTO-parameter setters (R-CTO-2, §7) and their events - P2.
interface IArgusV6TakeoverDesk {
    // ---------------------------------------------------------------- errors
    /// @notice R-CTO-4: within `inactivityWindow` of `registry.lastActive(token)`. Even the Safe can't override.
    error PayeeActive();
    /// @notice R-CTO-4: more than one application open ("nobody wins").
    error Contested();

    // ---------------------------------------------------------------- events (R-CTO-3, R-CTO-6b)
    event Applied(address indexed token, address indexed applicant, uint256 indexed appId, uint256 tweetId, string contact);
    event Approved(
        address indexed token, uint256 indexed appId, address indexed applicant, uint256 burned, uint256 returned, uint256 fee
    );
    event Rejected(address indexed token, uint256 indexed appId);
    event Expired(uint256 indexed appId);
    event RefundCredited(address indexed applicant, uint256 amount);
    event RefundWithdrawn(address indexed applicant, uint256 amount);

    // ---------------------------------------------------------------- Safe (R-CTO-4, R-CTO-5)
    /// @notice Atomically: `registry.ctoApply`, burn `burnBps` of supply to 0x...dEaD, return the rest of the
    ///         deposit, credit the fee to the router as a pull balance (v2.5, I-11).
    function approve(address token, uint256 appId) external;
    function reject(address token, uint256 appId) external;
    function rejectAll(address token) external;

    // ---------------------------------------------------------------- permissionless / registry (R-CTO-5)
    /// @notice Permissionless after `lapse`.
    function expire(uint256 appId) external;
    /// @notice Registry only: on recovery, reassign or migrate.
    function cancelAll(address token) external;
    function withdrawRefund() external;
}
