// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Claim, PayoutConfig} from "../types/ArgusV6Types.sol";

/// @title IArgusV6IdentityClaims - provider allowlist, bounded-signature claims, Safe identity powers (Option C)
/// @notice PRD §4.1, §6.10. Replaces Portal 8's IdentityEscrow + attest module. Phase P3 (§12).
///         - Providers: Safe-managed add-only allowlist; initial set x, github, instagram, facebook, tiktok;
///           launch with x + github (DEC-5) (R-ID-1). `identityKey = keccak256("argus.v6.identity", provider, subject)`.
///         - Subject encoding per R-ID-2 (TikTok `union_id`; verify each platform's id fields at build time).
///         - EIP-712 domain {name:"ArgusIdentityClaims", version:"1", chainId, verifyingContract} (R-ID-3).
///         - m-of-n signer set, default 2-of-3, 2 <= m <= n <= 7, sorted ascending, no duplicates; Safe can pause
///           signing (R-ID-3).
///         - Immediate payout, no limits; <= 50 tokens per claim; no cooldown (R-ID-4). R-ID-5 / R-ID-6 removed.
/// @dev Required by the PRD but not yet NAMED there, so not declared in P0 (P3 names them): signer-set management
///      and pause (R-ID-3, §7), provider add (R-ID-1), and the pagination parameters of `migrateIdentity` (R-ID-8,
///      "paginated"). Event parameter lists marked "P0 choice" are not given by the PRD.
interface IArgusV6IdentityClaims {
    // ---------------------------------------------------------------- events (R-ID-10)
    /// @notice The public "marketing moment".
    event Claimed(
        bytes32 indexed provider,
        uint256 indexed subject,
        address indexed recipient,
        address token,
        address quote,
        uint256 amount
    );
    event SignerSetChanged(address[] signers, uint8 threshold);
    event SignerPaused(bool paused); // P0 choice
    event ProviderAdded(bytes32 indexed provider); // P0 choice
    event Reassigned(address indexed token, bytes32 oldIdentityKey); // P0 choice
    event IdentityMigrated(bytes32 indexed oldIdentityKey, bytes32 indexed newIdentityKey); // P0 choice
    event IdentityEmergencySweep(address indexed token, address indexed to, uint256 amount);

    // ---------------------------------------------------------------- claim (R-ID-4)
    /// @notice Permissionless relay. Verifies `threshold` signer-set signatures, nonce, expiry, not paused; pays the
    ///         WHOLE owed balance per token (`identityCarry` + undrawn identity lane) to the SIGNED recipient in the
    ///         same tx; sets `claimedFrom[token]` when the amount >= that quote's `minCrankRaw`; records activity.
    function claim(Claim calldata c, bytes[] calldata sigs) external;

    /// @notice R-ID-4, R-ID-7.
    function claimedFrom(address token) external view returns (bool);

    /// @notice R-ID-1 / R-CR-1 (P2a name): `provider` is on the add-only allowlist. The CreatorRegistry checks it when
    ///         it binds or reassigns to an IDENTITY config.
    function isProvider(bytes32 provider) external view returns (bool);

    // ---------------------------------------------------------------- Safe powers (R-ID-7, R-ID-8, R-ID-9)
    /// @notice Only if `claimedFrom[token] == false`; target may be a wallet, a split or another identity;
    ///         accrued fees stay reserved for the original identity.
    function reassign(address token, PayoutConfig calldata target) external;

    /// @notice Remaps every token bound to the old key; reserved balances follow. "Paginated" per the PRD - the
    ///         pagination parameters are P3's.
    function migrateIdentity(bytes32 oldProvider, uint256 oldSubject, bytes32 newProvider, uint256 newSubject)
        external;

    /// @notice Moves that token's unclaimed and reserved identity fees to any address (B5). Never changes config.
    function emergencySweep(address token, address to) external;
}
