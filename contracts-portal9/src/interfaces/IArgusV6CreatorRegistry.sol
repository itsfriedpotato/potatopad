// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PayoutConfig, PayoutMode} from "../types/ArgusV6Types.sol";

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
///      Vault coupling (lane removal, 2026-10-10): none. A vesting lock's beneficiary is fixed at lock time; no registry
///      path (recovery, payout change, CTO, reassign) reaches it.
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
    /// @notice Portal-only, once. Sets `lastActive[token] = now` and `creatorOfRecord[token] = launcher`. v2.14
    ///         (Q-P3-3): an IDENTITY config whose key has migrated away is refused (`IdentityMigrated(key)`).
    function bind(address token, PayoutConfig calldata config, address launcher) external;

    // ---------------------------------------------------------------- Safe recovery (R-CR-3)
    /// @notice Safe-only, instant. One leg's address; that leg's undrawn follows; no new epoch; reverts on IDENTITY;
    ///         cancels open CTO applications; restarts the inactivity window.
    function recoverLeg(address token, uint8 legIndex, address newAddress) external;

    // ---------------------------------------------------------------- creator-requested change (R-CR-3b)
    /// @notice Only the leg's current payout address. One pending request per leg; expires after 7 days.
    function requestPayoutChange(address token, uint8 legIndex, address newAddress) external;
    function cancelPayoutRequest(address token, uint8 legIndex) external;
    /// @notice Safe-only, instant; moves the leg exactly like `recoverLeg`. v2.24 §0.16 (IA2-001): `expectedWallet` is
    ///         the address the Safe reviewed in `pendingRequest`; the call reverts (`RequestMismatch`) unless the
    ///         pending request still names exactly it. The Safe's runbook reads `pendingRequest(token, legIndex)` and
    ///         signs that address.
    function approvePayoutRequest(address token, uint8 legIndex, address expectedWallet) external;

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
    /// @notice v2.24 §0.16 (IA2-008): emitted by `markActive`, so a keeper can verify every activity write by its event
    ///         (the escrow's `CreatorClaimed` in the same transaction names the caller and why it counted).
    event CreatorActivity(address indexed token, address indexed escrow);

    // ---------------------------------------------------------------- views (R-CR-6)
    function configOf(address token) external view returns (PayoutConfig memory);
    function payeesOf(address token) external view returns (address[] memory);
    function creatorOfRecord(address token) external view returns (address);
    function lastActive(address token) external view returns (uint64);
    function identityKeyOf(address token) external view returns (bytes32);

    // ================================================================ P2a additions (PORTAL9_P2A_REPORT.md "new names")
    // Surface the PRD requires but does not name (v2.9 header). Added here; nothing above this line was changed.

    /// @notice R-CR-1: `bind` succeeded (the config itself is read with `configOf`).
    event PayoutBound(address indexed token, PayoutMode mode, address indexed launcher, address escrow);
    /// @notice R-CR-3 (v2.11, P1b Q-B5): a CLOSED epoch's leg address replaced by the Safe.
    event ClosedPayoutRecovered(
        address indexed token, uint256 indexed epoch, uint8 indexed legIndex, address oldAddress, address newAddress
    );
    /// @notice R-CR-3b: a pending request cleared by a recovery, a CTO or a reassign (not by its requester).
    event PayoutChangeCleared(address indexed token, uint8 indexed legIndex, address newAddress);
    /// @notice R-CR-5 / R-ID-7: identity reassign, acting party IdentityClaims (the Safe's power lives there).
    event PayoutReassigned(address indexed token, bytes32 oldIdentityKey, PayoutMode newMode, bytes32 newIdentityKey);
    /// @notice R-CR-5 / R-ID-8: identity migrate on one token.
    event PayoutMigrated(address indexed token, bytes32 oldIdentityKey, bytes32 newIdentityKey);
    /// @notice §10 step 2: the one-shot deployer wiring.
    event Wired(address portal, address takeoverDesk, address identityClaims);

    /// @notice §10 step 2 (address cycles): deployer-only, once, then locked.
    function wire(address portal, address takeoverDesk, address identityClaims) external;

    /// @notice R-CR-3 (v2.11): Safe-only, instant. Replaces leg `legIndex` of CLOSED epoch `epoch` through the escrow;
    ///         changes no current config, no `lastActive`, no creator of record.
    function recoverClosedLeg(address token, uint256 epoch, uint8 legIndex, address newAddress) external;

    /// @notice R-CR-5 / R-ID-7: IdentityClaims only, IDENTITY launches only. Settles (undrawn stays with the old
    ///         identity), sets `target`, clears the creator of record, restarts the window, cancels CTO applications.
    function reassignIdentity(address token, PayoutConfig calldata target) external;

    /// @notice R-CR-5 / R-ID-8: IdentityClaims only, IDENTITY launches only. Settles (undrawn follows the new key),
    ///         sets the new (provider, subject), cancels CTO applications.
    function migrateIdentity(address token, bytes32 newProvider, uint256 newSubject) external;

    /// @notice R-CR-7 "Identity: a claim on that identity's tokens (IdentityClaims -> registry)". IdentityClaims only.
    ///         Counts only while `identityKey` is the token's CURRENT payout identity; otherwise a no-op.
    function markIdentityActive(address token, bytes32 identityKey) external;

    // ================================================================ v2.13 additions (PORTAL9_P3_REPORT.md, Part A)
    // R-POR-11 (Q-D1, Q-D3). Nothing above this line was changed.

    /// @notice Q-D1: the explicit constructor argument; the only address that may call `wire`.
    function deployer() external view returns (address);
    /// @notice Q-D3: read by the Portal's cross-check (zero until `wire`).
    function portal() external view returns (address);
    function takeoverDesk() external view returns (address);
    function identityClaims() external view returns (address);

    // ================================================================ P3 additions (PORTAL9_P3_REPORT.md)
    /// @notice The escrow bound for `token` (zero if unbound). Already public on the registry since P2a; declared here
    ///         for IdentityClaims, which finds a token's escrow through the registry (only the Portal binds).
    function escrowOf(address token) external view returns (address);
}
