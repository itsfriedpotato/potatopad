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
/// @dev v2.9: the entry point is `applyForTakeover` (`apply` is a reserved word in Solidity; P0 Q-CTO-1) and the
///      R-CTO-4 error is `PayeeStillActive` (the registry's `PayeeActive` EVENT keeps its name; P0 Q-NAME-1).
///      Not yet named by the PRD: the CTO-parameter setters (R-CTO-2, §7) and their events - P2 names them.
interface IArgusV6TakeoverDesk {
    // ---------------------------------------------------------------- errors
    /// @notice R-CTO-4 (v2.9 name): within `inactivityWindow` of `registry.lastActive(token)`. Even the Safe can't
    ///         override.
    error PayeeStillActive();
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

    // ---------------------------------------------------------------- applicant (R-CTO-3)
    /// @notice R-CTO-3 (v2.9 name): the token is a Portal 9 launch; the applicant is not reserved; pulls
    ///         `snap.holdBps x totalSupply / 10,000` tokens and `snap.fee` USDC using the parameters snapshotted into
    ///         the application; emits `Applied`. Identity launches are eligible; several applications make the token
    ///         contested.
    function applyForTakeover(address token, uint256 tweetId, string calldata contact) external returns (uint256 appId);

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
