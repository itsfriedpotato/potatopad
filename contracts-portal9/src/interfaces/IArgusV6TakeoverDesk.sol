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
///           withdrawal (R-CTO-6). The deposit always comes back; the fee too, unless the application was rejected
///           (v2.32, AF-102: then it is credited to the router, as on `approve`).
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
    /// @notice v2.13 (Q-P2B-2): widened to carry the asset (a refund is paid in the launch token and in USDC).
    event RefundCredited(address indexed applicant, address indexed asset, uint256 amount);
    event RefundWithdrawn(address indexed applicant, address indexed asset, uint256 amount);

    // ---------------------------------------------------------------- applicant (R-CTO-3)
    /// @notice R-CTO-3 (v2.9 name): the token is a Portal 9 launch; the applicant is not reserved; pulls
    ///         `snap.holdBps x totalSupply / 10,000` tokens and `snap.fee` USDC using the parameters snapshotted into
    ///         the application; emits `Applied`. Delta D1 (I11, owner ruling 2026-10-08; was "identity launches are
    ///         eligible"): a launch whose CURRENT payout mode is IDENTITY is refused
    ///         (`IdentityLaunchNotTakeoverEligible`); one reassigned to WALLET or SPLIT is eligible again. Several
    ///         applications make the token contested.
    function applyForTakeover(address token, uint256 tweetId, string calldata contact) external returns (uint256 appId);

    // ---------------------------------------------------------------- Safe (R-CTO-4, R-CTO-5)
    /// @notice Atomically: `registry.ctoApply`, burn `burnBps` of supply to 0x...dEaD, return the rest of the
    ///         deposit, credit the fee to the router as a pull balance (v2.5, I-11).
    function approve(address token, uint256 appId) external;
    /// @notice R-CTO-5 (v2.32, AF-102): refunds the deposit as a pull balance; the fee is credited to the router.
    function reject(address token, uint256 appId) external;
    /// @notice As `reject`, for every unresolved application on `token`.
    function rejectAll(address token) external;

    // ---------------------------------------------------------------- permissionless / registry (R-CTO-5)
    /// @notice Permissionless after `lapse`.
    function expire(uint256 appId) external;
    /// @notice Registry only: on recovery, reassign or migrate.
    function cancelAll(address token) external;
    /// @notice v2.13 (Q-P2B-2): pays every asset the caller is owed.
    function withdrawRefund() external;

    // ================================================================ P2b additions (PORTAL9_P2B_REPORT.md "new names")
    // Surface the PRD requires but does not name (v2.9 header). Added here; nothing above this line was changed.

    /// @notice R-CTO-2 parameters. Current values live in the desk; every application keeps its own snapshot.
    struct Params {
        uint16 holdBps;
        uint16 burnBps;
        uint64 lapse;
        uint64 minAge;
        uint64 inactivityWindow;
        uint256 fee;
    }

    /// @notice An application's state. PENDING = unresolved (it may have lapsed; "open" also needs
    ///         `now < appliedAt + lapse`, R-CTO-4).
    enum Status {
        NONE,
        PENDING,
        APPROVED,
        REJECTED,
        EXPIRED,
        CANCELLED
    }

    struct Application {
        address token;
        uint64 appliedAt;
        Status status;
        address applicant;
        uint256 deposit; // launch tokens pulled: snap.holdBps x totalSupply / 10,000
        Params snap; // R-CTO-2 snapshot (the fee included)
    }

    /// @notice §10 step 2: the one-shot deployer wiring of the Portal.
    event Wired(address portal);
    /// @notice R-CTO-2: one event per setter, with the old and new value.
    event HoldBpsSet(uint16 oldValue, uint16 newValue);
    event BurnBpsSet(uint16 oldValue, uint16 newValue);
    event FeeSet(uint256 oldValue, uint256 newValue);
    event LapseSet(uint64 oldValue, uint64 newValue);
    event MinAgeSet(uint64 oldValue, uint64 newValue);
    event InactivityWindowSet(uint64 oldValue, uint64 newValue);
    /// @notice R-CTO-5: an application cancelled by `cancelAll` (the registry's recovery, approved change, reassign
    ///         or migrate). `Rejected` and `Expired` cover the other two refund paths.
    event Cancelled(address indexed token, uint256 indexed appId);
    /// @notice R-CTO-4 step 4: the router's pull balance paid out.
    event RouterFeesWithdrawn(address indexed router, uint256 amount);

    error NotDeployer();
    error AlreadyWired();
    error NotWired();
    error NotRegistry();
    error NotPortal9Launch(address token);
    /// @notice Delta D1 (I11): the launch's CURRENT payout mode is IDENTITY; identity launches are never taken over.
    error IdentityLaunchNotTakeoverEligible(address token);
    error ReservedApplicant(address applicant);
    error TooManyApplications(address token);
    error UnknownApplication(uint256 appId);
    error NotPending(uint256 appId);
    error TooEarly(uint256 appId);
    error Lapsed(uint256 appId);
    error NotLapsed(uint256 appId);
    /// @notice R-CTO-2 v2.13 setter bounds (Q-P2B-3).
    error HoldBpsOutOfRange(uint16 holdBps);
    error BurnAboveHold(uint16 burnBps, uint16 holdBps);
    error FeeTooHigh(uint256 fee);
    error LapseOutOfRange(uint64 lapse, uint64 minAge);
    error MinAgeOutOfRange(uint64 minAge, uint64 lapse);
    error InactivityWindowOutOfRange(uint64 inactivityWindow);

    /// @notice §10 step 2: deployer-only, once, then locked.
    function wire(address portal) external;

    /// @notice R-CTO-2 setters: Safe-only, instant, new applications only (snapshotted).
    function setHoldBps(uint16 x) external;
    function setBurnBps(uint16 x) external;
    function setFee(uint256 x) external;
    function setLapse(uint64 x) external;
    function setMinAge(uint64 x) external;
    function setInactivityWindow(uint64 x) external;

    /// @notice R-CTO-5: the caller's pull balance in one asset (if another asset cannot be paid to it).
    function withdrawRefundToken(address asset) external;
    /// @notice R-CTO-4 step 4: permissionless; pays the router its credited fees (approved and, since v2.32, rejected).
    function withdrawRouterFees() external;

    function params() external view returns (Params memory);
    function applicationOf(uint256 appId) external view returns (Application memory);
    function pendingOf(address token) external view returns (uint256[] memory);
    /// @notice R-CTO-4 "open": unresolved and `now < appliedAt + lapse`.
    function openCount(address token) external view returns (uint256);
    /// @notice R-CTO-3: more than one open application.
    function isContested(address token) external view returns (bool);
    function refundOf(address applicant, address asset) external view returns (uint256);
    function refundAssetsOf(address applicant) external view returns (address[] memory);
    function routerFeesOwed() external view returns (uint256);

    // ================================================================ v2.13 additions (PORTAL9_P3_REPORT.md, Part A)
    /// @notice Q-D1: the explicit constructor argument; the only address that may call `wire`.
    function deployer() external view returns (address);
    /// @notice Q-D3: read by the Portal's cross-check (`portal` is zero until `wire`).
    function registry() external view returns (address);
    function portal() external view returns (address);
}
