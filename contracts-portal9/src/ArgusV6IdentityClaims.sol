// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {IArgusV6IdentityClaims} from "./interfaces/IArgusV6IdentityClaims.sol";
import {IArgusV6CreatorRegistry} from "./interfaces/IArgusV6CreatorRegistry.sol";
import {IArgusV6Escrow} from "./interfaces/IArgusV6Escrow.sol";
import {Claim, PayoutConfig, PayoutMode} from "./types/ArgusV6Types.sol";
import {ArgusV6SafeOwned} from "./base/ArgusV6SafeOwned.sol";

/// @dev The escrow's public `quote` (P1b), declared here so the shared escrow interface is untouched (§0.5 "Escrow
///      views": `IArgusV6Escrow` gains `quote()` in R8).
interface IEscrowQuote {
    function quote() external view returns (address);
}

/// @title ArgusV6IdentityClaims - provider allowlist, bounded-signature claims, Safe identity powers (Option C)
/// @notice PRD §6.10 (singleton). Replaces Portal 8's IdentityEscrow and attest module.
///
///         KEYS (R-ID-1): `identityKey = keccak256(abi.encode("argus.v6.identity", provider, subject))`, derived exactly
///         as the CreatorRegistry and the escrow derive it. Providers are canonical `bytes32` ids on a Safe-managed
///         ADD-ONLY allowlist, seeded with `x` and `github` (DEC-5); the Safe adds the others when they pass review.
///         A provider id is the ASCII name left-aligned in `bytes32` (`x` = 0x78 followed by zeros); app-scoped ids
///         must fit 32 bytes (v2.14, Q-P3-7).
///
///         CLAIMS (R-ID-3, R-ID-4): EIP-712 `Claim(bytes32 provider,uint256 subject,address recipient,address[] tokens,
///         uint256 nonce,uint256 expiry)` under the domain {name "ArgusIdentityClaims", version "1", chainId,
///         verifyingContract}. A claim carries exactly `threshold` ECDSA signatures (more are refused, v2.14 Q-P3-5)
///         by distinct members of the Safe-managed signer set, ordered by signer address ascending. The per-identity
///         nonce is strictly sequential.
///         Permissionless relay; immediate payout, no limits, no cooldown; at most 50 tokens per claim. For each listed
///         token the WHOLE balance the identity is owed (carry + undrawn identity lane, through `payIdentity`) goes to
///         the SIGNED recipient in the same transaction.
///
///         MIGRATE (R-ID-8, FQ-B1): `migrateIdentity` records `old -> new` once. From then on the old key cannot claim,
///         and the new key claims, on every token, what the old key is owed there: its carry on tokens it is no longer
///         bound to (reassigned away, or CTO'd) and, until a token is remapped, its lane. `migrateTokens` remaps the
///         tokens still bound to the old key (paginated); the escrow then carries the old lane and the old carry on
///         that token forward into the new key's epoch (R-ESC-5). The escrow keeps labelling old carry with the old
///         key; only this contract can instruct `payIdentity`, so the claim right moving is the carry moving. v2.14
///         (Q-P3-1): accepted as built - FQ-B1 carry moves by claim right, no escrow entry, including carry on tokens
///         CTO'd away. `migrateTokens` stays Safe-only (Q-P3-2): a remap moves a token's payee record and activity,
///         so its timing is not a third party's choice. The CreatorRegistry refuses to bind a new launch to a key
///         that has migrated away (R-CR-1, Q-P3-3).
///
///         SAFE POWERS (§7): signer set, threshold and pause (R-ID-3); add a provider (R-ID-1); reassign a never-claimed
///         identity launch (R-ID-7); migrate an identity (R-ID-8); emergency sweep (R-ID-9). All instant.
///
///         WIRING (§10 step 2): deployed before the CreatorRegistry and the Portal (§10 step 3), so both come in through
///         `wire`, deployer-only, once. `deployer` is an explicit constructor argument (v2.13, Q-D1). The signer set is
///         EMPTY at deploy: claims fail closed until the Safe sets it (the deploy key never chooses signers). v2.14
///         (Q-P3-6): the Safe's `setSignerSet` (3 signers, threshold 2) enables claims, before launches unpause
///         (§10 step 4).
contract ArgusV6IdentityClaims is
    IArgusV6IdentityClaims,
    IUnlockCallback,
    ArgusV6SafeOwned,
    EIP712,
    ReentrancyGuardTransient
{
    /// @notice R-ID-3: the EIP-712 type of a claim (the signer services sign this; see the P3 report for vectors).
    bytes32 public constant CLAIM_TYPEHASH = keccak256(
        "Claim(bytes32 provider,uint256 subject,address recipient,address[] tokens,uint256 nonce,uint256 expiry)"
    );
    /// @notice R-ID-4 / E3e: tokens per claim.
    uint256 public constant MAX_TOKENS_PER_CLAIM = 50;
    /// @notice R-ID-3: 2 <= threshold <= signers <= 7; never 1-of-n.
    uint256 public constant MIN_THRESHOLD = 2;
    uint256 public constant MAX_SIGNERS = 7;
    /// @notice R-ID-8 (builder bound): keys whose balances one identity inherits through migrations. Each one adds an
    ///         escrow read per token to that identity's claims.
    uint256 public constant MAX_CARRIED_FROM = 4;
    /// @dev v4-core `Lock.IS_UNLOCKED_SLOT`, read with `exttload` (as the escrow does, R-ESC-2).
    bytes32 internal constant IS_UNLOCKED_SLOT = 0xc090fc4683624cfc3884e9d8de5eca132f2d0ec062aff75d43c0465d5ceeab23;
    bytes32 internal constant EXPECTING_CALLBACK_SLOT = keccak256("argus.v6.identityClaims.expectingCallback");

    /// @notice R-ESC-2: the PoolManager. A claim opens ONE unlock and every escrow redeems its 6909 claims inside it
    ///         (`burn` + `take`, netting to zero), instead of one unlock per escrow.
    IPoolManager public immutable poolManager;

    /// @notice v2.13 Q-D1: the only address that may call `wire`, once.
    address public immutable deployer;
    /// @notice R-POR-11 (Q-D3): read by the Portal's cross-check. Set by `wire`.
    address public portal;
    /// @notice The CreatorRegistry: escrow lookup, the current identity of a token, reassign / migrate / activity.
    address public registry;

    /// @notice R-ID-1: the add-only provider allowlist (the registry checks it at bind and reassign).
    mapping(bytes32 provider => bool) public isProvider;
    /// @notice R-ID-4 step 3 / R-ID-7: a claim by the token's current identity paid at least `minCrankRaw`.
    mapping(address token => bool) public claimedFrom;
    /// @notice R-ID-3: the next nonce `identityKey` must sign (strictly sequential, from 0).
    mapping(bytes32 identityKey => uint256) public nonceOf;
    /// @notice R-ID-8: the key an identity was migrated to (zero if it was not).
    mapping(bytes32 identityKey => bytes32) public migratedTo;
    mapping(bytes32 identityKey => bytes32[]) internal _carriedFrom;
    /// @notice R-ID-8 (FQ-B1): tokens reassigned away from `identityKey` (where it keeps carry), and the reverse.
    mapping(bytes32 identityKey => address[]) internal _carryTokens;
    mapping(address token => bytes32[]) internal _carryKeys;
    /// @dev The (provider, subject) behind each migration target, so `migrateTokens` can remap to it.
    mapping(bytes32 identityKey => Identity) internal _identity;

    address[] internal _signers;
    /// @notice R-ID-3: a member of the current signer set.
    mapping(address signer => bool) public isSigner;
    /// @notice R-ID-3: signatures a claim needs (0 until the Safe sets the signer set).
    uint8 public threshold;
    /// @notice R-ID-3: the Safe paused signing; `claim` reverts.
    bool public paused;

    struct Identity {
        bytes32 provider;
        uint256 subject;
    }

    constructor(address safe_, address deployer_, IPoolManager poolManager_)
        ArgusV6SafeOwned(safe_)
        EIP712("ArgusIdentityClaims", "1")
    {
        if (deployer_ == address(0) || address(poolManager_) == address(0)) revert ZeroAddress();
        deployer = deployer_;
        poolManager = poolManager_;
        // DEC-5: launch with X and GitHub (canonical ids: the ASCII name, left-aligned).
        // forge-lint: disable-next-line(unsafe-typecast)
        _addProvider(bytes32("x"));
        // forge-lint: disable-next-line(unsafe-typecast)
        _addProvider(bytes32("github"));
    }

    // ================================================================ wiring (§10 step 2)
    /// @notice Deployer-only, once: the CreatorRegistry and the Portal (both deployed after this contract).
    function wire(address registry_, address portal_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (registry != address(0)) revert AlreadyWired();
        if (registry_ == address(0) || portal_ == address(0)) revert ZeroAddress();
        registry = registry_;
        portal = portal_;
        emit Wired(registry_, portal_);
    }

    // ================================================================ Safe: signers, pause, providers (R-ID-1, R-ID-3)
    /// @notice Replaces the whole signer set (covers add, remove, replace and a threshold change). Signers strictly
    ///         ascending (so distinct) and non-zero; 2 <= threshold <= signers.length <= 7.
    function setSignerSet(address[] calldata signers_, uint8 threshold_) external onlySafe {
        uint256 n = signers_.length;
        if (threshold_ < MIN_THRESHOLD || threshold_ > n || n > MAX_SIGNERS) revert BadThreshold(threshold_, n);
        for (uint256 i; i < _signers.length; ++i) {
            isSigner[_signers[i]] = false;
        }
        delete _signers;
        address prev;
        for (uint256 i; i < n; ++i) {
            address s = signers_[i];
            if (s <= prev) revert SignersNotAscending(i); // also refuses address(0) at i = 0
            prev = s;
            isSigner[s] = true;
            _signers.push(s);
        }
        threshold = threshold_;
        emit SignerSetChanged(signers_, threshold_);
    }

    /// @notice R-ID-3: pause (or resume) signing. While paused every claim reverts.
    function setPaused(bool paused_) external onlySafe {
        paused = paused_;
        emit SignerPaused(paused_);
    }

    /// @notice R-ID-1: add-only. There is no removal.
    function addProvider(bytes32 provider) external onlySafe {
        _addProvider(provider);
    }

    // ================================================================ claim (R-ID-3, R-ID-4)
    /// @inheritdoc IArgusV6IdentityClaims
    function claim(Claim calldata c, bytes[] calldata sigs) external nonReentrant {
        if (paused) revert SigningPaused();
        _wired();
        // forge-lint: disable-next-line(block-timestamp) -- signature expiry
        if (block.timestamp > c.expiry) revert ClaimExpired(c.expiry);
        if (!isProvider[c.provider]) revert ProviderNotAllowed(c.provider);
        if (c.recipient == address(0)) revert ZeroAddress();
        uint256 n = c.tokens.length;
        if (n == 0 || n > MAX_TOKENS_PER_CLAIM) revert BadTokenCount(n);
        bytes32 key = identityKey(c.provider, c.subject);
        if (migratedTo[key] != bytes32(0)) revert IdentityMigratedAway(key);
        if (c.nonce != nonceOf[key]) revert BadNonce(nonceOf[key], c.nonce);
        _verify(claimDigest(c), sigs);
        nonceOf[key] = c.nonce + 1; // effects before any escrow call
        if (poolManager.exttload(IS_UNLOCKED_SLOT) != bytes32(0)) {
            _payAll(c.provider, c.subject, c.recipient, c.tokens, key); // inside someone else's unlock
        } else {
            bytes32 slot = EXPECTING_CALLBACK_SLOT;
            assembly ("memory-safe") {
                tstore(slot, 1)
            }
            poolManager.unlock(abi.encode(c.provider, c.subject, c.recipient, c.tokens, key));
        }
    }

    /// @notice R-ESC-2: PoolManager only, and only inside `claim` (a one-shot transient flag).
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        bytes32 slot = EXPECTING_CALLBACK_SLOT;
        bool expecting;
        assembly ("memory-safe") {
            expecting := tload(slot)
            tstore(slot, 0)
        }
        if (!expecting) revert UnexpectedCallback();
        (bytes32 provider, uint256 subject, address recipient, address[] memory tokens, bytes32 key) =
            abi.decode(data, (bytes32, uint256, address, address[], bytes32));
        _payAll(provider, subject, recipient, tokens, key);
        return "";
    }

    /// @dev R-ID-4 step 2-4 for every token: the whole balance of `key` and of every key it inherited, to `recipient`.
    function _payAll(bytes32 provider, uint256 subject, address recipient, address[] memory tokens, bytes32 key)
        internal
    {
        IArgusV6CreatorRegistry reg = IArgusV6CreatorRegistry(registry);
        bytes32[] storage from = _carriedFrom[key];
        for (uint256 i; i < tokens.length; ++i) {
            address token = tokens[i];
            for (uint256 j; j < i; ++j) {
                if (tokens[j] == token) revert DuplicateToken(token);
            }
            IArgusV6Escrow escrow = IArgusV6Escrow(reg.escrowOf(token));
            if (address(escrow) == address(0)) revert TokenNotBound(token);
            uint256 amount = _payOwed(escrow, key, recipient);
            for (uint256 k; k < from.length; ++k) {
                amount += _payOwed(escrow, from[k], recipient);
            }
            // R-CR-7 / R-ID-7: only the token's CURRENT identity (this key, or a key it inherited that the token is
            // still bound to while a migration is being applied) counts as activity and as "claimed".
            bytes32 cur = reg.identityKeyOf(token);
            if (cur != bytes32(0) && (cur == key || _inherits(from, cur))) {
                reg.markIdentityActive(token, cur);
                if (amount >= escrow.minCrankRaw()) claimedFrom[token] = true;
            }
            emit Claimed(provider, subject, recipient, token, IEscrowQuote(address(escrow)).quote(), amount);
        }
    }

    // ================================================================ Safe identity powers (R-ID-7, R-ID-8, R-ID-9)
    /// @inheritdoc IArgusV6IdentityClaims
    /// @dev The registry checks the mode (IDENTITY), the target config and settles the escrow (the undrawn stays with
    ///      the original identity as carry); this records the token in the original key's carry list (FQ-B1).
    function reassign(address token, PayoutConfig calldata target) external onlySafe nonReentrant {
        if (claimedFrom[token]) revert AlreadyClaimed(token);
        if (target.mode == PayoutMode.IDENTITY) {
            bytes32 tk = identityKey(target.provider, target.subject);
            if (migratedTo[tk] != bytes32(0)) revert IdentityMigratedAway(tk);
        }
        IArgusV6CreatorRegistry reg = _wired();
        bytes32 oldKey = reg.identityKeyOf(token);
        reg.reassignIdentity(token, target);
        _recordCarry(oldKey, token);
        emit Reassigned(token, oldKey);
    }

    /// @inheritdoc IArgusV6IdentityClaims
    /// @dev O(1): records `old -> new`. The new key inherits the old key's balances on every token (and whatever the
    ///      old key had inherited); the old key can no longer claim. Tokens still bound to the old key are remapped
    ///      with `migrateTokens`. v2.24 §0.16 (IA2-009): the OLD identity is checked like the new one (an allowlisted
    ///      provider, a non-zero subject), so a mistyped old key cannot take one of the new key's `MAX_CARRIED_FROM`
    ///      slots or mark a key that was never valid as migrated away. (Providers are add-only, so every key that could
    ///      ever be bound still passes.)
    function migrateIdentity(bytes32 oldProvider, uint256 oldSubject, bytes32 newProvider, uint256 newSubject)
        external
        onlySafe
    {
        if (!isProvider[oldProvider]) revert ProviderNotAllowed(oldProvider);
        if (oldSubject == 0) revert ZeroSubject();
        if (!isProvider[newProvider]) revert ProviderNotAllowed(newProvider);
        if (newSubject == 0) revert ZeroSubject();
        bytes32 oldKey = identityKey(oldProvider, oldSubject);
        bytes32 newKey = identityKey(newProvider, newSubject);
        if (oldKey == newKey) revert SameIdentity();
        if (migratedTo[oldKey] != bytes32(0)) revert IdentityMigratedAway(oldKey);
        if (migratedTo[newKey] != bytes32(0)) revert IdentityMigratedAway(newKey);
        bytes32[] storage dst = _carriedFrom[newKey];
        bytes32[] storage src = _carriedFrom[oldKey];
        if (dst.length + src.length + 1 > MAX_CARRIED_FROM) revert TooManyCarriedFrom(newKey);
        for (uint256 i; i < src.length; ++i) {
            dst.push(src[i]);
        }
        dst.push(oldKey);
        migratedTo[oldKey] = newKey;
        _identity[newKey] = Identity(newProvider, newSubject);
        emit IdentityMigrated(oldKey, newKey);
    }

    /// @notice R-ID-8 "paginated", Safe-only (v2.14, Q-P3-2): remaps `tokens`, each still bound to `oldKey`, to the
    ///         key `oldKey` was finally migrated to. The registry settles each escrow (the old lane and carry follow
    ///         the new key), restarts the window and cancels CTO applications.
    function migrateTokens(bytes32 oldKey, address[] calldata tokens) external onlySafe nonReentrant {
        bytes32 newKey = migratedTo[oldKey];
        if (newKey == bytes32(0)) revert NotMigrated(oldKey);
        while (migratedTo[newKey] != bytes32(0)) newKey = migratedTo[newKey]; // bounded: chains are acyclic, short
        Identity memory id = _identity[newKey];
        IArgusV6CreatorRegistry reg = _wired();
        for (uint256 i; i < tokens.length; ++i) {
            if (reg.identityKeyOf(tokens[i]) != oldKey) revert NotBoundToKey(tokens[i], oldKey);
            reg.migrateIdentity(tokens[i], id.provider, id.subject);
        }
    }

    /// @inheritdoc IArgusV6IdentityClaims
    /// @dev Sweeps the token's current identity and every key this contract recorded with carry on it (reassigns).
    ///      A key it cannot know (an identity CTO'd away, read from the escrow's `EpochClosed`) is swept with
    ///      `emergencySweepIdentity`.
    function emergencySweep(address token, address to) external onlySafe nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        IArgusV6CreatorRegistry reg = _wired();
        IArgusV6Escrow escrow = _escrowOf(reg, token);
        uint256 amount;
        bytes32 cur = reg.identityKeyOf(token);
        if (cur != bytes32(0)) amount = escrow.emergencySweepIdentity(cur, to);
        bytes32[] storage keys = _carryKeys[token];
        for (uint256 i; i < keys.length; ++i) {
            if (keys[i] != cur) amount += escrow.emergencySweepIdentity(keys[i], to);
        }
        emit IdentityEmergencySweep(token, to, amount);
    }

    /// @notice R-ID-9 for one named key on `token` (e.g. an identity CTO'd away, which this contract never sees).
    function emergencySweepIdentity(address token, bytes32 key, address to) external onlySafe nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = _escrowOf(_wired(), token).emergencySweepIdentity(key, to);
        emit IdentityEmergencySweep(token, to, amount);
    }

    // ================================================================ views
    /// @notice R-ID-1: the identity key, exactly as the registry and the escrow derive it.
    function identityKey(bytes32 provider, uint256 subject) public pure returns (bytes32) {
        return keccak256(abi.encode("argus.v6.identity", provider, subject));
    }

    /// @notice R-ID-3: the EIP-712 digest the signers sign for `c`.
    function claimDigest(Claim calldata c) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    CLAIM_TYPEHASH,
                    c.provider,
                    c.subject,
                    c.recipient,
                    keccak256(abi.encodePacked(c.tokens)),
                    c.nonce,
                    c.expiry
                )
            )
        );
    }

    /// @notice The EIP-712 domain separator of claims.
    // forge-lint: disable-next-line(mixed-case-function)
    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    /// @notice What a claim by `key` would pay on `token` now (zero for a key migrated away).
    function owedTo(bytes32 key, address token) external view returns (uint256 amount) {
        if (migratedTo[key] != bytes32(0)) return 0;
        IArgusV6Escrow escrow = IArgusV6Escrow(IArgusV6CreatorRegistry(registry).escrowOf(token));
        if (address(escrow) == address(0)) return 0;
        amount = escrow.identityOwed(key);
        bytes32[] storage from = _carriedFrom[key];
        for (uint256 k; k < from.length; ++k) {
            amount += escrow.identityOwed(from[k]);
        }
    }

    function signers() external view returns (address[] memory) {
        return _signers;
    }

    /// @notice R-ID-8: the keys whose balances `key` claims (its migration predecessors).
    function carriedFrom(bytes32 key) external view returns (bytes32[] memory) {
        return _carriedFrom[key];
    }

    /// @notice FQ-B1: tokens reassigned away from `key` (it keeps carry there).
    function carryTokensOf(bytes32 key) external view returns (address[] memory) {
        return _carryTokens[key];
    }

    /// @notice FQ-B1: identity keys reassigned away from `token` (each keeps carry there).
    function carryKeysOf(address token) external view returns (bytes32[] memory) {
        return _carryKeys[token];
    }

    // ================================================================ internals
    /// @dev Exactly `threshold` signatures, each by a current signer, recovered addresses strictly ascending.
    function _verify(bytes32 digest, bytes[] calldata sigs) internal view {
        uint256 m = threshold;
        if (m == 0 || sigs.length != m) revert WrongSignatureCount(sigs.length, m);
        address prev;
        for (uint256 i; i < m; ++i) {
            (address s, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, sigs[i]);
            if (err != ECDSA.RecoverError.NoError || !isSigner[s]) revert BadSignature(i);
            if (s <= prev) revert SignersNotAscending(i);
            prev = s;
        }
    }

    function _payOwed(IArgusV6Escrow escrow, bytes32 key, address recipient) internal returns (uint256 owed) {
        owed = escrow.identityOwed(key);
        if (owed != 0) escrow.payIdentity(key, recipient, owed);
    }

    function _inherits(bytes32[] storage from, bytes32 k) internal view returns (bool) {
        for (uint256 i; i < from.length; ++i) {
            if (from[i] == k) return true;
        }
        return false;
    }

    function _recordCarry(bytes32 key, address token) internal {
        _carryTokens[key].push(token);
        _carryKeys[token].push(key);
    }

    function _wired() internal view returns (IArgusV6CreatorRegistry reg) {
        reg = IArgusV6CreatorRegistry(registry);
        if (address(reg) == address(0)) revert NotWired();
    }

    function _escrowOf(IArgusV6CreatorRegistry reg, address token) internal view returns (IArgusV6Escrow escrow) {
        escrow = IArgusV6Escrow(reg.escrowOf(token));
        if (address(escrow) == address(0)) revert TokenNotBound(token);
    }

    function _addProvider(bytes32 provider) internal {
        if (provider == bytes32(0)) revert ZeroProvider();
        if (isProvider[provider]) revert ProviderExists(provider);
        isProvider[provider] = true;
        emit ProviderAdded(provider);
    }
}
