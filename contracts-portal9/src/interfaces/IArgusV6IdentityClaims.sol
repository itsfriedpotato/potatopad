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

    /// @notice Records `old -> new` (O(1)); from then on the new key claims everything the old key could, on every
    ///         token, and the old key never claims again (v2.14 Q-P3-1: carry moves by claim right). The tokens still
    ///         bound to the old key are remapped with `migrateTokens` ("paginated"). v2.24 (IA2-009): both the old and
    ///         the new identity must use an allowlisted provider and a non-zero subject.
    function migrateIdentity(bytes32 oldProvider, uint256 oldSubject, bytes32 newProvider, uint256 newSubject)
        external;

    /// @notice Moves that token's unclaimed and reserved identity fees to any address (B5). Never changes config.
    function emergencySweep(address token, address to) external;

    // ================================================================ P3 additions (PORTAL9_P3_REPORT.md "new names")
    // Surface the PRD requires but does not name (v2.9 header). Added here; nothing above this line was changed.

    /// @notice §10 step 2: the one-shot deployer wiring (the registry and the Portal are deployed after this).
    event Wired(address registry, address portal);

    error NotDeployer();
    error AlreadyWired();
    error NotWired();
    /// @notice R-ID-3 signer set: `2 <= threshold <= signers <= 7`.
    error BadThreshold(uint8 threshold, uint256 signers);
    /// @notice R-ID-3: signers (in `setSignerSet`) or recovered claim signers not strictly ascending (distinct, non-zero).
    error SignersNotAscending(uint256 index);
    /// @notice R-ID-3: a claim carries exactly `threshold` signatures; fewer and more are refused (v2.14, Q-P3-5).
    error WrongSignatureCount(uint256 got, uint256 threshold);
    /// @notice R-ID-3: signature `index` does not recover to a current signer.
    error BadSignature(uint256 index);
    error SigningPaused();
    error ClaimExpired(uint256 expiry);
    error BadNonce(uint256 expected, uint256 got);
    /// @notice R-ID-4: 1-50 tokens per claim.
    error BadTokenCount(uint256 count);
    error DuplicateToken(address token);
    error TokenNotBound(address token);
    error ProviderNotAllowed(bytes32 provider);
    error ProviderExists(bytes32 provider);
    error ZeroProvider();
    error ZeroSubject();
    /// @notice R-ID-7: the token was claimed from; reassign is refused.
    error AlreadyClaimed(address token);
    /// @notice R-ID-8: the key was migrated away; it cannot claim, be reassigned to, or migrate (again / into).
    error IdentityMigratedAway(bytes32 key);
    error SameIdentity();
    error NotMigrated(bytes32 key);
    error NotBoundToKey(address token, bytes32 key);
    error TooManyCarriedFrom(bytes32 key);
    /// @notice R-ESC-2: `unlockCallback` from anyone but the PoolManager, or outside `claim`.
    error NotPoolManager();
    error UnexpectedCallback();

    /// @notice §10 step 2: deployer-only, once.
    function wire(address registry, address portal) external;
    /// @notice R-ID-3 (§7): replaces the whole signer set and threshold. Safe-only.
    function setSignerSet(address[] calldata signers, uint8 threshold) external;
    /// @notice R-ID-3 (§7): pause / resume signing. Safe-only.
    function setPaused(bool paused) external;
    /// @notice R-ID-1 (§7): add-only. Safe-only.
    function addProvider(bytes32 provider) external;
    /// @notice R-ID-8 "paginated": remaps tokens still bound to `oldKey` to its final migration target. Safe-only
    ///         (v2.14, Q-P3-2).
    function migrateTokens(bytes32 oldKey, address[] calldata tokens) external;
    /// @notice R-ID-9 for one named key on `token`. Safe-only.
    function emergencySweepIdentity(address token, bytes32 key, address to) external;

    function deployer() external view returns (address);
    /// @notice R-POR-11 (Q-D3): read by the Portal's cross-check.
    function portal() external view returns (address);
    function registry() external view returns (address);
    function identityKey(bytes32 provider, uint256 subject) external pure returns (bytes32);
    function claimDigest(Claim calldata c) external view returns (bytes32);
    function nonceOf(bytes32 key) external view returns (uint256);
    /// @notice R-ID-8: zero unless `key` migrated away. The CreatorRegistry's `bind` refuses a key where it is
    ///         non-zero (R-CR-1, v2.14 Q-P3-3).
    function migratedTo(bytes32 key) external view returns (bytes32);
    function owedTo(bytes32 key, address token) external view returns (uint256);
    function signers() external view returns (address[] memory);
    function isSigner(address signer) external view returns (bool);
    function threshold() external view returns (uint8);
    function paused() external view returns (bool);
    function carriedFrom(bytes32 key) external view returns (bytes32[] memory);
    function carryTokensOf(bytes32 key) external view returns (address[] memory);
    function carryKeysOf(address token) external view returns (bytes32[] memory);
}
