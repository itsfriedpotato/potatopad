// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {IArgusV6CreatorRegistry} from "./interfaces/IArgusV6CreatorRegistry.sol";
import {IArgusV6Escrow} from "./interfaces/IArgusV6Escrow.sol";
import {IArgusV6Token} from "./interfaces/IArgusV6Token.sol";
import {IArgusV6Portal} from "./interfaces/IArgusV6Portal.sol";
import {IArgusV6TakeoverDesk} from "./interfaces/IArgusV6TakeoverDesk.sol";
import {IArgusV6IdentityClaims} from "./interfaces/IArgusV6IdentityClaims.sol";
import {PayoutConfig, PayoutMode, SplitLeg} from "./types/ArgusV6Types.sol";
import {ArgusV6SafeOwned} from "./base/ArgusV6SafeOwned.sol";

/// @dev The escrow's leg view (`ArgusV6Escrow.legOwed`, P1b), declared here so the shared escrow interface is untouched.
interface IEscrowLegView {
    function legOwed(uint256 epoch, uint256 i) external view returns (address payee, uint16 bps, uint256 owed);
}

/// @title ArgusV6CreatorRegistry - payout config, payee set, lastActive, recovery, CTO and identity write paths
/// @notice PRD §6.9 (singleton).
///
///         CONFIG (R-CR-1, R-CR-2): bound once by the Portal at launch: WALLET (one address), SPLIT (2-10 legs, bps > 0,
///         sum 10,000, no duplicates) or IDENTITY (an allowlisted provider + subject). Payees may be EOAs or contracts.
///         After launch the config changes ONLY through: the Safe's per-leg recovery (R-CR-3), a Safe-approved request
///         from the leg's own wallet (R-CR-3b), a CTO through the TakeoverDesk (R-CR-4), or an identity reassign /
///         migrate through IdentityClaims (R-CR-5). No creator-callable function changes it by itself; there is no
///         split editing, proposal or surrender path.
///
///         PAYEE SET (§3, R-CR-6): derived live from the config (`payeesOf`), so it follows every change. The escrow
///         reads the current epoch's leg table from `configOf` live too, so a recovered leg's undrawn balance follows
///         it with no escrow call and no new epoch (R-ESC-5). A CTO or an identity change closes the epoch FIRST
///         (`settleCreator` / `settleIdentityChange` snapshot the old config), then the config changes.
///
///         CREATOR OF RECORD (R-CR-1b, DEC-2): set to the launcher; follows a recovery or approved change of its own
///         address; the CTO winner on CTO; cleared on identity reassign; no Safe setter. Activity-only: never paid.
///
///         ACTIVITY (R-CR-7): `lastActive` (uint64, seconds) moves ONLY on: bind; `markActive` from the token's own
///         escrow (a current payee's self-claim or a creator-of-record claim - the escrow decides); `heartbeat` /
///         `heartbeatBySig` by a current payee; `markIdentityActive` from IdentityClaims for the current identity;
///         recovery; approved payout change; CTO; identity reassign; identity migrate (v2.12). A closed-leg recovery
///         never moves it. SPLIT: any one leg counts (CTO-A); every payout
///         change restarts the window (CTO-B). Keeper and third-party calls never count.
///
///         Recovery, approved changes and identity changes cancel the token's open CTO applications on the desk
///         (pull refunds there, R-CTO-5). Events name the acting party (R-CR-6, CREATOR-07).
contract ArgusV6CreatorRegistry is IArgusV6CreatorRegistry, ArgusV6SafeOwned, EIP712, Nonces {
    uint16 internal constant BPS = 10_000;
    /// @notice R-CR-1: SPLIT leg count bounds.
    uint256 public constant MIN_SPLIT_LEGS = 2;
    uint256 public constant MAX_SPLIT_LEGS = 10;
    /// @notice R-CR-3b: a pending payout-change request expires 7 days after it is made.
    uint64 public constant REQUEST_TTL = 7 days;
    /// @notice R-CR-7 (CTO-C): EIP-712 type of the signed heartbeat.
    bytes32 public constant HEARTBEAT_TYPEHASH =
        keccak256("Heartbeat(address token,uint8 leg,address payee,uint256 deadline,uint256 nonce)");

    /// @notice §10 step 2: the only address that may call `wire`, once. An explicit constructor argument (v2.13,
    ///         Q-D1, R-POR-11): deploys go through the CREATE2 deployer, so `msg.sender` here is that contract.
    address public immutable deployer;
    /// @notice R-POR-11 (v2.13, Q-D3): the Portal's cross-check reads these three.
    address public portal;
    address public takeoverDesk;
    address public identityClaims;

    /// @dev One launch. SPLIT legs live in `_split` (WALLET and IDENTITY keep it empty).
    struct Launch {
        PayoutMode mode;
        uint64 lastActive;
        address creatorOfRecord;
        address escrow; // the token's escrow, read from the token at bind (§5 step 7 binds it before step 9)
        address wallet; // WALLET
        bytes32 provider; // IDENTITY
        uint256 subject; // IDENTITY
    }

    /// @notice R-CR-3b: one pending request per leg.
    struct PayoutRequest {
        address newAddress;
        uint64 expiresAt;
    }

    mapping(address token => Launch) internal _launch;
    mapping(address token => SplitLeg[]) internal _split;
    mapping(address token => mapping(uint8 leg => PayoutRequest)) internal _request;

    // ---------------------------------------------------------------- errors (P2a names)
    error NotDeployer();
    error AlreadyWired();
    error NotPortal();
    error NotTakeoverDesk();
    error NotIdentityClaims();
    error NotEscrow();
    error NotPayee();
    error AlreadyBound();
    error NotBound();
    error WrongPayoutMode(PayoutMode mode);
    error BadLeg(uint8 leg);
    error BadSplitLength(uint256 legs);
    error ZeroBps(uint8 leg);
    error BpsSumNot10000(uint256 sum);
    error DuplicatePayee(address payee);
    error ReservedAddress(address addr);
    error ProviderNotAllowed(bytes32 provider);
    error ZeroSubject();
    /// @notice R-CR-1 (v2.14, Q-P3-3): `bind` refuses an IDENTITY config whose key has migrated away.
    error IdentityMigrated(bytes32 key);
    error RequestPending(uint8 leg);
    error NoPendingRequest(uint8 leg);
    error RequestExpired(uint8 leg);
    /// @notice v2.24 §0.16 (IA2-001): the pending request names another wallet than the one the Safe approved.
    error RequestMismatch(uint8 leg, address pending, address expected);
    error SignatureExpired(uint256 deadline);
    error BadSignature();

    constructor(address safe_, address deployer_) ArgusV6SafeOwned(safe_) EIP712("ArgusV6CreatorRegistry", "1") {
        if (deployer_ == address(0)) revert ZeroAddress();
        deployer = deployer_;
    }

    // ================================================================ wiring (§10 step 2)
    /// @notice Breaks the Portal / desk / IdentityClaims address cycle: deployer-only, once, then locked.
    function wire(address portal_, address takeoverDesk_, address identityClaims_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (portal != address(0)) revert AlreadyWired();
        if (portal_ == address(0) || takeoverDesk_ == address(0) || identityClaims_ == address(0)) revert ZeroAddress();
        portal = portal_;
        takeoverDesk = takeoverDesk_;
        identityClaims = identityClaims_;
        emit Wired(portal_, takeoverDesk_, identityClaims_);
    }

    // ================================================================ bind (R-CR-1, R-CR-1b)
    /// @notice Portal-only, once per token (§5 step 9). Validates the config (R-CR-1), stores it, sets
    ///         `lastActive = now` and `creatorOfRecord = launcher` (the permit signer on `launchWithPermit`).
    ///         v2.14 (Q-P3-3): an IDENTITY config whose key has migrated away (`identityClaims.migratedTo(key) != 0`,
    ///         the old key of a migration or any intermediate key of a chain) is refused, `IdentityMigrated(key)`: that
    ///         key can never claim again (R-ID-8). Only the final key of a chain (and a never-migrated key) binds.
    function bind(address token, PayoutConfig calldata config, address launcher) external {
        if (msg.sender != portal || msg.sender == address(0)) revert NotPortal();
        Launch storage l = _launch[token];
        if (l.escrow != address(0)) revert AlreadyBound();
        if (launcher == address(0)) revert ZeroAddress();
        address escrow = IArgusV6Token(token).escrow();
        if (escrow == address(0)) revert ZeroAddress();
        l.escrow = escrow;
        _setConfig(token, config);
        if (config.mode == PayoutMode.IDENTITY) {
            bytes32 key = identityKeyOf(token);
            if (IArgusV6IdentityClaims(identityClaims).migratedTo(key) != bytes32(0)) revert IdentityMigrated(key);
        }
        l.lastActive = uint64(block.timestamp);
        l.creatorOfRecord = launcher;
        emit CreatorOfRecordChanged(token, address(0), launcher);
        emit PayoutBound(token, config.mode, launcher, escrow);
    }

    // ================================================================ Safe recovery (R-CR-3)
    /// @notice Safe-only, instant. One leg's address; every other leg and every bps untouched; no new epoch (the
    ///         escrow reads the current legs live, so this leg's undrawn follows it). Refuses IDENTITY.
    function recoverLeg(address token, uint8 legIndex, address newAddress) external onlySafe {
        address old = _moveLeg(token, legIndex, newAddress, true);
        emit PayoutRecovered(token, legIndex, old, newAddress);
    }

    /// @notice v2.11 R-CR-3 companion (P1b Q-B5): Safe-only, instant. Replaces a CLOSED epoch's leg address so its
    ///         pull-claimable balance follows (R-ESC-5). Same address rules as `recoverLeg` (non-zero, not reserved);
    ///         the escrow refuses an open epoch, an IDENTITY epoch and a bad leg. Changes no current config, no
    ///         `lastActive`, no creator of record and cancels nothing.
    function recoverClosedLeg(address token, uint256 epoch, uint8 legIndex, address newAddress) external onlySafe {
        Launch storage l = _bound(token);
        _checkPayee(token, newAddress);
        address old = _closedLegAddress(l.escrow, epoch, legIndex);
        IArgusV6Escrow(l.escrow).recoverClosedLeg(epoch, legIndex, newAddress);
        emit ClosedPayoutRecovered(token, epoch, legIndex, old, newAddress);
    }

    // ================================================================ creator-requested change (R-CR-3b)
    /// @notice Only that leg's CURRENT payout address (`msg.sender == legAddress`; a contract payee calls it the same
    ///         way). One pending request per leg; expires after `REQUEST_TTL`. Not on IDENTITY launches.
    function requestPayoutChange(address token, uint8 legIndex, address newAddress) external {
        address leg = _legAddress(token, legIndex);
        if (msg.sender != leg) revert NotPayee();
        _checkNewLeg(token, newAddress);
        PayoutRequest storage r = _request[token][legIndex];
        // forge-lint: disable-next-line(block-timestamp) -- 7-day expiry: seconds of validator skew are immaterial
        if (r.newAddress != address(0) && block.timestamp <= r.expiresAt) revert RequestPending(legIndex);
        r.newAddress = newAddress;
        r.expiresAt = uint64(block.timestamp) + REQUEST_TTL;
        emit PayoutChangeRequested(token, legIndex, msg.sender, newAddress);
    }

    /// @notice The requester (the leg's current address) withdraws its request, expired or not.
    function cancelPayoutRequest(address token, uint8 legIndex) external {
        address leg = _legAddress(token, legIndex);
        if (msg.sender != leg) revert NotPayee();
        if (_request[token][legIndex].newAddress == address(0)) revert NoPendingRequest(legIndex);
        delete _request[token][legIndex];
        emit PayoutChangeCancelled(token, legIndex, msg.sender);
    }

    /// @notice Safe-only, instant. Moves the leg exactly like `recoverLeg` (address, undrawn, creator of record,
    ///         `lastActive`, CTO cancellations). The new address is re-checked: the config may have changed since.
    ///         v2.24 §0.16 (IA2-001): the Safe names the wallet it reviewed, `expectedWallet`; the call reverts
    ///         `RequestMismatch` unless the pending request names exactly that wallet, so a cancel and re-request by
    ///         the leg's key while the Safe's transaction is being signed can never apply an unreviewed address.
    function approvePayoutRequest(address token, uint8 legIndex, address expectedWallet) external onlySafe {
        PayoutRequest memory r = _request[token][legIndex];
        if (r.newAddress == address(0)) revert NoPendingRequest(legIndex);
        if (r.newAddress != expectedWallet) revert RequestMismatch(legIndex, r.newAddress, expectedWallet);
        // forge-lint: disable-next-line(block-timestamp) -- 7-day expiry
        if (block.timestamp > r.expiresAt) revert RequestExpired(legIndex);
        delete _request[token][legIndex];
        address old = _moveLeg(token, legIndex, r.newAddress, false);
        emit PayoutChangeApproved(token, legIndex, old, r.newAddress);
    }

    /// @notice R-CR-3b view: the pending request of a leg (zero when none; check `expiresAt` against now).
    function pendingRequest(address token, uint8 legIndex)
        external
        view
        returns (address newAddress, uint64 expiresAt)
    {
        PayoutRequest memory r = _request[token][legIndex];
        return (r.newAddress, r.expiresAt);
    }

    // ================================================================ CTO (R-CR-4)
    /// @notice TakeoverDesk only, inside `approve`: (1) escrow `settleCreator` closes the epoch (old undrawn stays
    ///         pull-claimable, or goes to `identityCarry` for an identity); (2) config <- WALLET(newPayout); (3) creator
    ///         of record = newPayout, `lastActive = now`. Every pending request is cleared.
    function ctoApply(address token, address newPayout) external {
        if (msg.sender != takeoverDesk || msg.sender == address(0)) revert NotTakeoverDesk();
        Launch storage l = _bound(token);
        _checkPayee(token, newPayout);
        bytes32 oldPayeesHash = keccak256(abi.encode(payeesOf(token), identityKeyOf(token)));
        IArgusV6Escrow(l.escrow).settleCreator(); // snapshots the OLD config: must run before it changes
        _clearRequests(token);
        PayoutConfig memory w;
        w.wallet = newPayout; // mode WALLET (0)
        _storeConfig(token, w);
        _setCreatorOfRecord(token, newPayout);
        l.lastActive = uint64(block.timestamp);
        emit CtoApplied(token, oldPayeesHash, newPayout);
    }

    // ================================================================ identity write paths (R-CR-5)
    /// @notice IdentityClaims only (R-ID-7: the Safe's reassign; `claimedFrom` is checked there). The old identity's
    ///         undrawn stays reserved for it (`identityCarry`); `target` (wallet, split or identity) becomes the
    ///         payout; the creator of record is cleared (R-CR-1b); the new payee starts fresh (CTO-B); open CTO
    ///         applications are cancelled.
    function reassignIdentity(address token, PayoutConfig calldata target) external {
        Launch storage l = _identityWrite(token);
        bytes32 oldKey = identityKeyOf(token);
        IArgusV6Escrow(l.escrow).settleIdentityChange(false); // before the config changes
        _setConfig(token, target);
        _setCreatorOfRecord(token, address(0));
        l.lastActive = uint64(block.timestamp);
        IArgusV6TakeoverDesk(takeoverDesk).cancelAll(token);
        emit PayoutReassigned(token, oldKey, target.mode, identityKeyOf(token));
    }

    /// @notice IdentityClaims only (R-ID-8, per token; IdentityClaims paginates). The undrawn and the old key's carry
    ///         on this launch follow the new key; the identity stays the payee; the creator of record is unchanged.
    ///         v2.12 (R-CR-7, P2a Q-P2A-1): migrate restarts the inactivity window (`lastActive = now`, CTO-B). Open
    ///         CTO applications are cancelled.
    function migrateIdentity(address token, bytes32 newProvider, uint256 newSubject) external {
        Launch storage l = _identityWrite(token);
        _checkIdentity(newProvider, newSubject);
        bytes32 oldKey = identityKeyOf(token);
        IArgusV6Escrow(l.escrow).settleIdentityChange(true); // before the key changes
        l.provider = newProvider;
        l.subject = newSubject;
        l.lastActive = uint64(block.timestamp);
        IArgusV6TakeoverDesk(takeoverDesk).cancelAll(token);
        emit PayoutMigrated(token, oldKey, identityKeyOf(token));
    }

    // ================================================================ activity (R-CR-7)
    /// @notice The token's own escrow reports a creator claim that counts (a current payee's self-claim, or a claim by
    ///         the creator of record; the escrow decides, a keeper's never does).
    function markActive(address token) external {
        Launch storage l = _launch[token];
        if (msg.sender != l.escrow || msg.sender == address(0)) revert NotEscrow();
        l.lastActive = uint64(block.timestamp);
        emit CreatorActivity(token, msg.sender); // IA2-008
    }

    /// @notice IdentityClaims reports a claim by `identityKey`. Counts only while it is the token's CURRENT payout
    ///         identity; a claim of an old identity's carry (after reassign) is not activity, like a closed-epoch
    ///         payee's claim (R-ESC-5 v2.11). A no-op otherwise, so a multi-token claim never reverts here.
    function markIdentityActive(address token, bytes32 identityKey) external {
        if (msg.sender != identityClaims || msg.sender == address(0)) revert NotIdentityClaims();
        Launch storage l = _launch[token];
        if (l.escrow == address(0) || l.mode != PayoutMode.IDENTITY || identityKeyOf(token) != identityKey) return;
        l.lastActive = uint64(block.timestamp);
    }

    /// @notice Only that leg's CURRENT payee; works with nothing to claim; one SSTORE.
    function heartbeat(address token, uint8 leg) external {
        address payee = _legAddress(token, leg);
        if (msg.sender != payee) revert NotPayee();
        _launch[token].lastActive = uint64(block.timestamp);
        emit PayeeActive(token, leg, payee);
    }

    /// @notice CTO-C (SHOULD, built): relayable by anyone. EIP-712 `Heartbeat(token, leg, payee, deadline, nonce)`
    ///         signed by the leg's CURRENT payee, verified with OpenZeppelin `SignatureChecker` (ECDSA for an EOA,
    ///         ERC-1271 for a contract). `nonce` is the payee's sequential `nonces(payee)`. The event names the payee,
    ///         never the relayer.
    ///         IA2-006 (Info, documented): that nonce is ONE sequence per payee, shared by every launch and leg the payee
    ///         is on (OpenZeppelin `Nonces`). A signer service must relay a payee's signatures in signing order; a lost
    ///         or unrelayed signature blocks every later one of that payee until it is relayed or the payee re-signs at
    ///         the current nonce; and an unused signature stays usable (until its deadline) whenever its signer is again
    ///         the current payee of that (token, leg) at that nonce. Liveness only: nobody but the payee can consume it.
    function heartbeatBySig(address token, uint8 leg, uint256 deadline, bytes calldata sig) external {
        // forge-lint: disable-next-line(block-timestamp) -- signature deadline
        if (block.timestamp > deadline) revert SignatureExpired(deadline);
        address payee = _legAddress(token, leg);
        bytes32 digest =
            _hashTypedDataV4(keccak256(abi.encode(HEARTBEAT_TYPEHASH, token, leg, payee, deadline, _useNonce(payee))));
        if (!SignatureChecker.isValidSignatureNow(payee, digest, sig)) revert BadSignature();
        _launch[token].lastActive = uint64(block.timestamp);
        emit PayeeActive(token, leg, payee);
    }

    /// @notice The EIP-712 domain separator used by `heartbeatBySig`.
    // forge-lint: disable-next-line(mixed-case-function)
    function DOMAIN_SEPARATOR() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ================================================================ views (R-CR-6)
    function configOf(address token) public view returns (PayoutConfig memory c) {
        Launch storage l = _launch[token];
        c.mode = l.mode;
        c.wallet = l.wallet;
        c.split = _split[token];
        c.provider = l.provider;
        c.subject = l.subject;
    }

    /// @notice The CURRENT fee recipient address(es): WALLET the wallet, SPLIT every leg, IDENTITY none (the identity
    ///         is `identityKeyOf`; its claims count as activity). Empty for an unbound token.
    function payeesOf(address token) public view returns (address[] memory payees) {
        Launch storage l = _launch[token];
        if (l.escrow == address(0) || l.mode == PayoutMode.IDENTITY) return new address[](0);
        if (l.mode == PayoutMode.WALLET) {
            payees = new address[](1);
            payees[0] = l.wallet;
            return payees;
        }
        SplitLeg[] storage s = _split[token];
        payees = new address[](s.length);
        for (uint256 i; i < s.length; ++i) {
            payees[i] = s[i].wallet;
        }
    }

    function creatorOfRecord(address token) external view returns (address) {
        return _launch[token].creatorOfRecord;
    }

    function lastActive(address token) external view returns (uint64) {
        return _launch[token].lastActive;
    }

    /// @notice The current payout identity's key (R-ID-1); zero unless IDENTITY.
    /// @dev `keccak256(abi.encode("argus.v6.identity", provider, subject))`, the encoding the P1b escrow tests assume;
    ///      IdentityClaims (P3) must derive keys identically (report question Q-P2A-3).
    function identityKeyOf(address token) public view returns (bytes32) {
        Launch storage l = _launch[token];
        if (l.mode != PayoutMode.IDENTITY || l.escrow == address(0)) return bytes32(0);
        return keccak256(abi.encode("argus.v6.identity", l.provider, l.subject));
    }

    /// @notice The escrow bound for `token` (zero if unbound); the only caller `markActive` accepts.
    function escrowOf(address token) external view returns (address) {
        return _launch[token].escrow;
    }

    // ================================================================ internals
    function _bound(address token) internal view returns (Launch storage l) {
        l = _launch[token];
        if (l.escrow == address(0)) revert NotBound();
    }

    function _identityWrite(address token) internal view returns (Launch storage l) {
        if (msg.sender != identityClaims || msg.sender == address(0)) revert NotIdentityClaims();
        l = _bound(token);
        if (l.mode != PayoutMode.IDENTITY) revert WrongPayoutMode(l.mode);
    }

    /// @dev Validate (R-CR-1) and store. Only the fields of `c.mode` are kept.
    function _setConfig(address token, PayoutConfig calldata c) internal {
        if (c.mode == PayoutMode.WALLET) {
            _checkPayee(token, c.wallet);
        } else if (c.mode == PayoutMode.SPLIT) {
            uint256 n = c.split.length;
            if (n < MIN_SPLIT_LEGS || n > MAX_SPLIT_LEGS) revert BadSplitLength(n);
            uint256 sum;
            for (uint256 i; i < n; ++i) {
                address w = c.split[i].wallet;
                _checkPayee(token, w);
                // forge-lint: disable-next-line(unsafe-typecast) -- i < MAX_SPLIT_LEGS = 10
                if (c.split[i].bps == 0) revert ZeroBps(uint8(i));
                sum += c.split[i].bps;
                for (uint256 j; j < i; ++j) {
                    if (c.split[j].wallet == w) revert DuplicatePayee(w);
                }
            }
            if (sum != BPS) revert BpsSumNot10000(sum);
        } else {
            _checkIdentity(c.provider, c.subject);
        }
        _storeConfig(token, c);
    }

    function _storeConfig(address token, PayoutConfig memory c) internal {
        Launch storage l = _launch[token];
        l.mode = c.mode;
        l.wallet = c.mode == PayoutMode.WALLET ? c.wallet : address(0);
        l.provider = c.mode == PayoutMode.IDENTITY ? c.provider : bytes32(0);
        l.subject = c.mode == PayoutMode.IDENTITY ? c.subject : 0;
        SplitLeg[] storage s = _split[token];
        while (s.length != 0) {
            s.pop();
        }
        if (c.mode == PayoutMode.SPLIT) {
            for (uint256 i; i < c.split.length; ++i) {
                s.push(c.split[i]);
            }
        }
    }

    function _checkPayee(address token, address a) internal view {
        if (a == address(0)) revert ZeroAddress();
        if (IArgusV6Portal(portal).isReserved(token, a)) revert ReservedAddress(a);
    }

    /// @dev A replacement leg address: a valid payee that is not already a leg of the current config (keeps R-CR-1's
    ///      "no duplicates"; this also refuses the leg's own current address).
    function _checkNewLeg(address token, address a) internal view {
        _checkPayee(token, a);
        address[] memory payees = payeesOf(token);
        for (uint256 i; i < payees.length; ++i) {
            if (payees[i] == a) revert DuplicatePayee(a);
        }
    }

    function _checkIdentity(bytes32 provider, uint256 subject) internal view {
        if (!IArgusV6IdentityClaims(identityClaims).isProvider(provider)) revert ProviderNotAllowed(provider);
        if (subject == 0) revert ZeroSubject();
    }

    /// @dev Current address of leg `leg` (WALLET: leg 0 only). Reverts on IDENTITY and on unbound tokens.
    function _legAddress(address token, uint8 leg) internal view returns (address) {
        Launch storage l = _bound(token);
        if (l.mode == PayoutMode.IDENTITY) revert WrongPayoutMode(l.mode);
        if (l.mode == PayoutMode.WALLET) {
            if (leg != 0) revert BadLeg(leg);
            return l.wallet;
        }
        if (leg >= _split[token].length) revert BadLeg(leg);
        return _split[token][leg].wallet;
    }

    /// @dev R-CR-3 / R-CR-3b common path: move one leg, the creator of record with it if it named the old address,
    ///      clear that leg's pending request, restart the window (CTO-B), cancel open CTO applications.
    function _moveLeg(address token, uint8 leg, address newAddress, bool clearRequest) internal returns (address old) {
        old = _legAddress(token, leg);
        _checkNewLeg(token, newAddress);
        Launch storage l = _launch[token];
        if (l.mode == PayoutMode.WALLET) l.wallet = newAddress;
        else _split[token][leg].wallet = newAddress;
        if (l.creatorOfRecord == old) _setCreatorOfRecord(token, newAddress);
        if (clearRequest) _clearRequest(token, leg);
        l.lastActive = uint64(block.timestamp);
        IArgusV6TakeoverDesk(takeoverDesk).cancelAll(token);
    }

    function _clearRequest(address token, uint8 leg) internal {
        address pending = _request[token][leg].newAddress;
        if (pending == address(0)) return;
        delete _request[token][leg];
        emit PayoutChangeCleared(token, leg, pending);
    }

    function _clearRequests(address token) internal {
        Launch storage l = _launch[token];
        uint256 n = l.mode == PayoutMode.SPLIT ? _split[token].length : (l.mode == PayoutMode.WALLET ? 1 : 0);
        for (uint256 i; i < n; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) -- n <= MAX_SPLIT_LEGS = 10
            _clearRequest(token, uint8(i));
        }
    }

    function _setCreatorOfRecord(address token, address newCreator) internal {
        Launch storage l = _launch[token];
        address old = l.creatorOfRecord;
        if (old == newCreator) return;
        l.creatorOfRecord = newCreator;
        emit CreatorOfRecordChanged(token, old, newCreator);
    }

    /// @dev The escrow's current address of leg `legIndex` of `epoch` (its view reverts BadEpoch / WrongPayoutMode on
    ///      an IDENTITY epoch / BadLeg; the escrow's write then refuses an epoch that is not closed).
    function _closedLegAddress(address escrow, uint256 epoch, uint8 legIndex) internal view returns (address payee) {
        (payee,,) = IEscrowLegView(escrow).legOwed(epoch, legIndex);
    }
}
