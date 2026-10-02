// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PayoutConfig} from "../types/ArgusV6Types.sol";

/// @title IArgusV6CreatorRegistry - payout config, payee set, lastActive, recovery, CTO/identity write paths
/// @notice PRD §4.1, §6.9. Phase P2 (§12).
///         - `bind` once, Portal-only; payees may be EOAs or contracts (R-CR-1).
///         - Creator of record: activity-only, never paid (R-CR-1b, DEC-2; defaults per §0 item 15).
///         - No creator-callable function changes the payout by itself (R-CR-2).
///         - Activity: self-claim, heartbeat, creator-of-record claim, identity claim, payout changes (R-CR-7);
///           `SPLIT`: any one current leg (CTO-A); a payout change restarts the window (CTO-B).
///         - Events name the acting party, not `msg.sender` (R-CR-6, CREATOR-07).
/// @dev Required by the PRD but not yet NAMED there, so not declared in P0 (P1/P2 name them):
///      - the IdentityClaims-only reassign / migrate write paths (R-CR-5);
///      - the escrow-only `markActive` parameters (R-CR-7 names it; signature P2's).
///      Event parameter lists marked "P0 choice" are not given by the PRD.
///      Lock-vault coupling (R-LV-1 q3, OPEN): what recovery, payout change, CTO or reassign does to the vault's
///      unlock recipient.
interface IArgusV6CreatorRegistry {
    // ---------------------------------------------------------------- events
    event CreatorOfRecordChanged(address indexed token, address oldCreator, address newCreator); // R-CR-1b
    event PayoutRecovered(address indexed token, uint8 indexed legIndex, address oldAddress, address newAddress); // R-CR-3
    event PayoutChangeRequested(address indexed token, uint8 indexed legIndex, address requester, address newAddress); // R-CR-3b, P0 choice
    event PayoutChangeCancelled(address indexed token, uint8 indexed legIndex, address requester); // R-CR-3b, P0 choice
    event PayoutChangeApproved(address indexed token, uint8 indexed legIndex, address oldAddress, address newAddress); // R-CR-3b, P0 choice
    event PayeeActive(address indexed token, uint8 indexed leg, address indexed payee); // R-CR-7
    event CtoApplied(address indexed token, bytes32 oldPayeesHash, address newPayout); // R-CTO-6b

    // ---------------------------------------------------------------- bind (R-CR-1)
    /// @notice Portal-only, once. Sets `lastActive[token] = now` and `creatorOfRecord[token] = launcher`.
    function bind(address token, PayoutConfig calldata config, address launcher) external;

    // ---------------------------------------------------------------- Safe recovery (R-CR-3)
    /// @notice Safe-only, instant. One leg's address; that leg's undrawn follows; no new epoch; reverts on IDENTITY;
    ///         cancels open CTO applications; restarts the inactivity window.
    function recoverLeg(address token, uint8 legIndex, address newAddress) external;

    // ---------------------------------------------------------------- creator-requested change (R-CR-3b)
    /// @notice Only the leg's current payout address. One pending request per leg; expires after 7 days.
    function requestPayoutChange(address token, uint8 legIndex, address newAddress) external;
    function cancelPayoutRequest(address token, uint8 legIndex) external;
    /// @notice Safe-only, instant; moves the leg exactly like `recoverLeg`.
    function approvePayoutRequest(address token, uint8 legIndex) external;

    // ---------------------------------------------------------------- CTO (R-CR-4)
    /// @notice TakeoverDesk only, inside `approve`: settle, set `WALLET(newPayout)`, creator of record = winner.
    function ctoApply(address token, address newPayout) external;

    // ---------------------------------------------------------------- activity (R-CR-7)
    /// @notice Only that leg's current payee; works with nothing to claim; one SSTORE.
    function heartbeat(address token, uint8 leg) external;

    /// @notice SHOULD (CTO-C, PROVISIONAL; §0 item 11): EIP-712 `Heartbeat(token, leg, payee, deadline, nonce)`,
    ///         verified with OpenZeppelin `SignatureChecker` (ECDSA or ERC-1271). Relayable by anyone.
    function heartbeatBySig(address token, uint8 leg, uint256 deadline, bytes calldata sig) external;

    /// @notice R-CR-7: escrow-only. The token's escrow reports a creator claim that counts as activity (a self-claim by
    ///         the payee being paid, or a claim by the creator of record); the registry sets `lastActive[token] = now`.
    ///         Signature named in P1b (the escrow calls it); implemented in P2.
    function markActive(address token) external;

    // ---------------------------------------------------------------- views (R-CR-6)
    function configOf(address token) external view returns (PayoutConfig memory);
    function payeesOf(address token) external view returns (address[] memory);
    function creatorOfRecord(address token) external view returns (address);
    function lastActive(address token) external view returns (uint64);
    function identityKeyOf(address token) external view returns (bytes32);
}
