// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IArgusLockVault - !!! PLACEHOLDER !!! for Redbullish's lock vault (PRD R-LV-1, DEC-4, §0 item 1)
/// @notice THIS IS NOT THE VAULT INTERFACE. Portal 9 does not ship Portal 8's permanent sink: the lock lane deposits
///         into a real lock vault (unlock / vesting) that is owned and specified by REDBULLISH. Until Redbullish's
///         interface is frozen, Portal 9 codes against this placeholder and `MockLockVault` (test/mocks).
///         Portal 9 is not complete until the vault is: interface frozen before spec freeze for the lock path; vault
///         in Portal 9's P6 audit scope; Portal 9 cannot deploy (§10) until the vault is deployed and verified (P7).
///
///         The six questions R-LV-1 needs Redbullish to answer (verbatim headings from the PRD):
///         1. Deposit call - how the lane executor hands tokens over: transfer then `notify(token, amount)`, or
///            approve and `deposit(token, amount, ...)` with the vault pulling. It must never revert a crank for
///            reasons outside the executor's control, or the BUY group needs a fallback (the burn share still
///            executes).
///         2. Per-launch terms - whether the schedule (cliff, linear, both) is set by the creator at launch. If yes,
///            the Portal passes it at launch, it goes into `termsHash` (R-POR-4), and its bounds are checked at
///            launch.
///         3. Recipient - who receives unlocked tokens (creator payout, holders, an address named at launch), and
///            what a recovery, payout change, CTO or identity reassign does to it.
///         4. Dividends - the vault address is excluded from dividends at launch (§5 step 6, frozen). If locked or
///            vested tokens should earn dividends, the exclusion rule changes, and that must be settled before freeze.
///         5. Address - a singleton whose address every launch binds at launch, so it must be deployed (and
///            non-upgradeable, or upgradeable only under rules M approves) before Portal 9's first launch.
///         6. Events - the executor emits `Locked(token, quoteSpent, tokensLocked, vault)` (R-EX-5); the vault emits
///            its own deposit and release events.
///         Any sweeper or admin power on the vault is listed in PRD §7 once Redbullish specifies it.
///
/// @dev Placeholder surface: BOTH deposit shapes R-LV-1 q1 names, so the executor can be written against either and
///      the choice stays Redbullish's. Nothing here (names, parameters, return values, events) is a requirement;
///      replace this file wholesale when the real interface lands, and update R-LV-1's row in
///      docs/portal9/REQUIREMENTS.md from OPEN.
interface IArgusLockVault {
    /// @notice PLACEHOLDER for R-LV-1 q1 option A: tokens already transferred to the vault, then notified.
    function notify(address token, uint256 amount) external;

    /// @notice PLACEHOLDER for R-LV-1 q1 option B: the vault pulls `amount` of `token` (after approve).
    /// @param terms PLACEHOLDER for R-LV-1 q2 per-launch terms; empty until the answer is known.
    function deposit(address token, uint256 amount, bytes calldata terms) external;
}
