// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IArgusV6TakeoverDesk} from "./interfaces/IArgusV6TakeoverDesk.sol";
import {IArgusV6CreatorRegistry} from "./interfaces/IArgusV6CreatorRegistry.sol";
import {IArgusV6Portal} from "./interfaces/IArgusV6Portal.sol";
import {ArgusV6SafeOwned} from "./base/ArgusV6SafeOwned.sol";

/// @title ArgusV6TakeoverDesk - CTO applications, deposits and atomic approval (permanent singleton)
/// @notice PRD §6.11.
///
///         WRITE SURFACE (R-CTO-1, I-6): the desk calls exactly `CreatorRegistry.ctoApply` (which runs the escrow's
///         `settleCreator`), the launch token's `transfer` / `transferFrom` (deposits) and USDC's `transfer` /
///         `transferFrom`. It is in no fee path: no hook, escrow or router ever calls it. It is excluded from dividends
///         on every Portal 9 token at launch (§5 step 6).
///
///         PARAMETERS (R-CTO-2): Safe-adjustable, each setter emits the old and new value, and every application
///         SNAPSHOTS them when it is made: holdBps 1,000, burnBps 500, fee 250 USDC, lapse 14 days, minAge 0,
///         inactivityWindow 3 days.
///
///         APPLY (R-CTO-3): the token is a Portal 9 launch whose current payout mode is not IDENTITY (Delta D1, I11),
///         the applicant is not reserved (R-POR-8); pulls
///         `holdBps x totalSupply / 10,000` tokens and `fee` USDC. More than one open application = contested.
///
///         APPROVE (R-CTO-4): Safe-only; exactly one open application ("open" = unresolved and `now < appliedAt +
///         lapse`); `now >= appliedAt + minAge`; `now >= registry.lastActive(token) + inactivityWindow`, else
///         `PayeeStillActive` (on-chain activity hard-blocks a CTO, even for the Safe). Atomically: `ctoApply`, burn
///         `burnBps` of supply to 0x...dEaD, return the rest of the deposit, credit the fee to the router as a pull
///         balance. No USDC moves inside `approve`, so a blocklisted router or desk cannot revert it (I-11).
///
///         REFUNDS (R-CTO-5, R-CTO-6): reject, rejectAll, expire and cancelAll never push funds: each credits the
///         deposit to the applicant's pull balance (`withdrawRefund`), and the fee too unless the application was
///         rejected: v2.32 (AF-102) a rejected application's fee is credited to the router like an approved one's
///         (`routerFeesOwed`, paid by `withdrawRouterFees`). The applicant cannot withdraw early.
contract ArgusV6TakeoverDesk is IArgusV6TakeoverDesk, ArgusV6SafeOwned, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint256 internal constant BPS = 10_000;
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    /// @notice R-CTO-2 (v2.13, Q-P2B-1): at most 10 unresolved applications per token, lapsed ones included until
    ///         `expire`. `cancelAll` runs inside the registry's recovery, reassign and migrate (R-CR-3, R-CR-5), so its
    ///         loop stays bounded: a recovery can never be made to revert (R-CTO-5).
    uint256 public constant MAX_PENDING_PER_TOKEN = 10;

    /// @notice R-CTO-2 v2.13 setter bounds (Q-P2B-3). Each setter reverts outside them. The inactivity floor is the
    ///         default, so the Safe can only lengthen the window ("even the Safe can't override", R-CTO-4).
    uint64 public constant MIN_INACTIVITY_WINDOW = 3 days;
    uint64 public constant MAX_INACTIVITY_WINDOW = 30 days;
    uint64 public constant MAX_MIN_AGE = 7 days;
    /// @notice `lapse >= minAge + LAPSE_OVER_MIN_AGE` and `lapse <= MAX_LAPSE`.
    uint64 public constant LAPSE_OVER_MIN_AGE = 1 days;
    uint64 public constant MAX_LAPSE = 60 days;
    uint16 public constant MIN_HOLD_BPS = 100;
    uint16 public constant MAX_HOLD_BPS = 2_000;
    /// @notice 5,000 USDC (6 decimals, the `0x3600` ERC-20 view).
    uint256 public constant MAX_FEE = 5_000e6;

    /// @notice USDC (the `0x3600` ERC-20 view on Arc): the application fee asset.
    IERC20 public immutable usdc;
    /// @notice The CreatorRegistry: `ctoApply`, `lastActive`, and the only caller of `cancelAll`. Read by the
    ///         Portal's cross-check (R-POR-11, Q-D3).
    address public immutable registry;
    /// @notice The FeeRouter: receives approved fees through `withdrawRouterFees`.
    address public immutable router;
    /// @notice §10 step 2: the only address that may call `wire`, once. An explicit constructor argument (v2.13,
    ///         Q-D1, R-POR-11): deploys go through the CREATE2 deployer, so `msg.sender` here is that contract.
    address public immutable deployer;
    /// @notice The Portal (`isPortal9Launch`, `isReserved`), set once by `wire` (the Portal is deployed last, §10).
    address public portal;

    Params internal _params;
    /// @notice The next application id (ids start at 1).
    uint256 public nextAppId = 1;
    mapping(uint256 appId => Application) internal _apps;
    mapping(address token => uint256[]) internal _pending;
    mapping(uint256 appId => uint256) internal _pendingSlot; // index + 1 in `_pending[token]`
    /// @notice R-CTO-5 pull balances: applicant => asset (a launch token or USDC) => amount.
    mapping(address applicant => mapping(address asset => uint256)) public refundOf;
    mapping(address applicant => address[]) internal _refundAssets;
    mapping(address applicant => mapping(address asset => bool)) internal _refundListed;
    /// @notice R-CTO-4 step 4: approved fees owed to the router (a pull balance, v2.5).
    uint256 public routerFeesOwed;

    constructor(address safe_, address deployer_, address usdc_, address registry_, address router_)
        ArgusV6SafeOwned(safe_)
    {
        if (deployer_ == address(0) || usdc_ == address(0) || registry_ == address(0) || router_ == address(0)) {
            revert ZeroAddress();
        }
        usdc = IERC20(usdc_);
        registry = registry_;
        router = router_;
        deployer = deployer_;
        _params = Params({
            holdBps: 1_000, burnBps: 500, lapse: 14 days, minAge: 0, inactivityWindow: 3 days, fee: 250e6
        });
    }

    // ================================================================ wiring (§10 step 2)
    /// @notice Breaks the Portal <-> desk address cycle: deployer-only, once, then locked.
    function wire(address portal_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (portal != address(0)) revert AlreadyWired();
        if (portal_ == address(0)) revert ZeroAddress();
        portal = portal_;
        emit Wired(portal_);
    }

    // ================================================================ parameters (R-CTO-2)
    // v2.13 bounds (Q-P2B-3): holdBps 100-2,000; burnBps <= holdBps; fee <= 5,000 USDC; minAge 0-7 days;
    // minAge + 1 day <= lapse <= 60 days (checked from both setters); inactivityWindow 3-30 days.
    function setHoldBps(uint16 x) external onlySafe {
        if (x < MIN_HOLD_BPS || x > MAX_HOLD_BPS) revert HoldBpsOutOfRange(x);
        if (_params.burnBps > x) revert BurnAboveHold(_params.burnBps, x);
        emit HoldBpsSet(_params.holdBps, x);
        _params.holdBps = x;
    }

    function setBurnBps(uint16 x) external onlySafe {
        if (x > _params.holdBps) revert BurnAboveHold(x, _params.holdBps);
        emit BurnBpsSet(_params.burnBps, x);
        _params.burnBps = x;
    }

    function setFee(uint256 x) external onlySafe {
        if (x > MAX_FEE) revert FeeTooHigh(x);
        emit FeeSet(_params.fee, x);
        _params.fee = x;
    }

    function setLapse(uint64 x) external onlySafe {
        if (x > MAX_LAPSE || x < uint256(_params.minAge) + LAPSE_OVER_MIN_AGE) revert LapseOutOfRange(x, _params.minAge);
        emit LapseSet(_params.lapse, x);
        _params.lapse = x;
    }

    function setMinAge(uint64 x) external onlySafe {
        if (x > MAX_MIN_AGE || uint256(x) + LAPSE_OVER_MIN_AGE > _params.lapse) revert MinAgeOutOfRange(x, _params.lapse);
        emit MinAgeSet(_params.minAge, x);
        _params.minAge = x;
    }

    function setInactivityWindow(uint64 x) external onlySafe {
        if (x < MIN_INACTIVITY_WINDOW || x > MAX_INACTIVITY_WINDOW) revert InactivityWindowOutOfRange(x);
        emit InactivityWindowSet(_params.inactivityWindow, x);
        _params.inactivityWindow = x;
    }

    // ================================================================ apply (R-CTO-3)
    /// @inheritdoc IArgusV6TakeoverDesk
    function applyForTakeover(address token, uint256 tweetId, string calldata contact)
        external
        nonReentrant
        returns (uint256 appId)
    {
        IArgusV6Portal p = IArgusV6Portal(portal);
        if (address(p) == address(0)) revert NotWired();
        if (!p.isPortal9Launch(token)) revert NotPortal9Launch(token);
        // Delta D1 (I11): never an IDENTITY launch, by its CURRENT mode (`identityKeyOf` is non-zero exactly then). A
        // launch reassigned away from IDENTITY follows the normal rules; a reassign or migrate cancels open
        // applications (R-CR-5) and nothing turns a launch INTO identity, so `approve` needs no second check.
        if (IArgusV6CreatorRegistry(registry).identityKeyOf(token) != bytes32(0)) {
            revert IdentityLaunchNotTakeoverEligible(token);
        }
        if (p.isReserved(token, msg.sender)) revert ReservedApplicant(msg.sender);
        uint256[] storage pending = _pending[token];
        if (pending.length >= MAX_PENDING_PER_TOKEN) revert TooManyApplications(token);

        Params memory snap = _params;
        uint256 deposit = snap.holdBps * IERC20(token).totalSupply() / BPS;
        appId = nextAppId++;
        _apps[appId] = Application({
            token: token,
            appliedAt: uint64(block.timestamp),
            status: Status.PENDING,
            applicant: msg.sender,
            deposit: deposit,
            snap: snap
        });
        pending.push(appId);
        _pendingSlot[appId] = pending.length;

        IERC20(token).safeTransferFrom(msg.sender, address(this), deposit);
        usdc.safeTransferFrom(msg.sender, address(this), snap.fee);
        emit Applied(token, msg.sender, appId, tweetId, contact);
    }

    // ================================================================ Safe (R-CTO-4, R-CTO-5)
    /// @inheritdoc IArgusV6TakeoverDesk
    function approve(address token, uint256 appId) external onlySafe nonReentrant {
        Application storage a = _pendingApp(token, appId);
        // forge-lint: disable-next-line(block-timestamp) -- day-scale windows: validator skew is immaterial
        if (block.timestamp < uint256(a.appliedAt) + a.snap.minAge) revert TooEarly(appId);
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= uint256(a.appliedAt) + a.snap.lapse) revert Lapsed(appId);
        if (openCount(token) != 1) revert Contested();
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < uint256(IArgusV6CreatorRegistry(registry).lastActive(token)) + a.snap.inactivityWindow) {
            revert PayeeStillActive();
        }

        address applicant = a.applicant;
        uint256 burned = uint256(a.snap.burnBps) * IERC20(token).totalSupply() / BPS;
        uint256 returned = a.deposit - burned;
        uint256 fee = a.snap.fee;
        a.status = Status.APPROVED;
        _removePending(token, appId);
        routerFeesOwed += fee;

        IArgusV6CreatorRegistry(registry).ctoApply(token, applicant); // settles the escrow first (R-CR-4)
        if (burned != 0) IERC20(token).safeTransfer(DEAD, burned);
        if (returned != 0) IERC20(token).safeTransfer(applicant, returned);
        emit Approved(token, appId, applicant, burned, returned, fee);
    }

    /// @inheritdoc IArgusV6TakeoverDesk
    function reject(address token, uint256 appId) external onlySafe nonReentrant {
        _pendingApp(token, appId);
        _refund(appId, Status.REJECTED);
        emit Rejected(token, appId);
    }

    /// @inheritdoc IArgusV6TakeoverDesk
    function rejectAll(address token) external onlySafe nonReentrant {
        uint256[] storage pending = _pending[token];
        while (pending.length != 0) {
            uint256 appId = pending[pending.length - 1];
            _refund(appId, Status.REJECTED);
            emit Rejected(token, appId);
        }
    }

    // ================================================================ permissionless / registry (R-CTO-5)
    /// @inheritdoc IArgusV6TakeoverDesk
    function expire(uint256 appId) external nonReentrant {
        Application storage a = _apps[appId];
        if (a.status != Status.PENDING) revert NotPending(appId);
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < uint256(a.appliedAt) + a.snap.lapse) revert NotLapsed(appId);
        _refund(appId, Status.EXPIRED);
        emit Expired(appId);
    }

    /// @inheritdoc IArgusV6TakeoverDesk
    function cancelAll(address token) external nonReentrant {
        if (msg.sender != registry) revert NotRegistry();
        uint256[] storage pending = _pending[token];
        while (pending.length != 0) {
            uint256 appId = pending[pending.length - 1];
            _refund(appId, Status.CANCELLED);
            emit Cancelled(token, appId);
        }
    }

    /// @inheritdoc IArgusV6TakeoverDesk
    /// @dev Pays every asset the caller is owed. If one asset cannot be paid (e.g. USDC blocklists the caller),
    ///      `withdrawRefundToken` pays the others one by one.
    function withdrawRefund() external nonReentrant {
        address[] memory assets = _refundAssets[msg.sender];
        delete _refundAssets[msg.sender];
        for (uint256 i; i < assets.length; ++i) {
            _refundListed[msg.sender][assets[i]] = false;
            _withdraw(assets[i]);
        }
    }

    /// @notice Pays the caller's pull balance in one asset (a launch token or USDC).
    function withdrawRefundToken(address asset) external nonReentrant {
        _withdraw(asset);
    }

    /// @notice Pays the router its approved fees (R-CTO-4 step 4: credited in `approve`, paid here). Permissionless;
    ///         a blocklisted router stalls only this call, never an approval.
    function withdrawRouterFees() external nonReentrant {
        uint256 amount = routerFeesOwed;
        if (amount == 0) return;
        routerFeesOwed = 0;
        usdc.safeTransfer(router, amount);
        emit RouterFeesWithdrawn(router, amount);
    }

    // ================================================================ views
    /// @notice The current R-CTO-2 parameters (new applications snapshot these).
    function params() external view returns (Params memory) {
        return _params;
    }

    function applicationOf(uint256 appId) external view returns (Application memory) {
        return _apps[appId];
    }

    /// @notice Unresolved application ids of `token` (lapsed ones included until `expire`).
    function pendingOf(address token) external view returns (uint256[] memory) {
        return _pending[token];
    }

    /// @notice R-CTO-4 "open": unresolved and `now < appliedAt + lapse`. A lapsed application never counts.
    function openCount(address token) public view returns (uint256 n) {
        uint256[] storage pending = _pending[token];
        for (uint256 i; i < pending.length; ++i) {
            Application storage a = _apps[pending[i]];
            // forge-lint: disable-next-line(block-timestamp)
            if (block.timestamp < uint256(a.appliedAt) + a.snap.lapse) ++n;
        }
    }

    /// @notice R-CTO-3: more than one open application ("nobody wins" until the Safe resolves it).
    function isContested(address token) external view returns (bool) {
        return openCount(token) > 1;
    }

    /// @notice The assets the applicant may be owed (some may be zero after `withdrawRefundToken`).
    function refundAssetsOf(address applicant) external view returns (address[] memory) {
        return _refundAssets[applicant];
    }

    // ================================================================ internals
    function _pendingApp(address token, uint256 appId) internal view returns (Application storage a) {
        a = _apps[appId];
        if (a.token != token || token == address(0)) revert UnknownApplication(appId);
        if (a.status != Status.PENDING) revert NotPending(appId);
    }

    /// @dev R-CTO-5: never pushes. Credits the full deposit to the applicant's pull balances; the fee goes back too on
    ///      EXPIRED and CANCELLED, and to the router on REJECTED (v2.32, AF-102: a rejected applicant pays the fee).
    function _refund(uint256 appId, Status status) internal {
        Application storage a = _apps[appId];
        a.status = status;
        _removePending(a.token, appId);
        _credit(a.applicant, a.token, a.deposit);
        if (status == Status.REJECTED) routerFeesOwed += a.snap.fee;
        else _credit(a.applicant, address(usdc), a.snap.fee);
    }

    function _credit(address applicant, address asset, uint256 amount) internal {
        if (amount == 0) return;
        refundOf[applicant][asset] += amount;
        if (!_refundListed[applicant][asset]) {
            _refundListed[applicant][asset] = true;
            _refundAssets[applicant].push(asset);
        }
        emit RefundCredited(applicant, asset, amount);
    }

    function _withdraw(address asset) internal {
        uint256 amount = refundOf[msg.sender][asset];
        if (amount == 0) return;
        refundOf[msg.sender][asset] = 0;
        IERC20(asset).safeTransfer(msg.sender, amount);
        emit RefundWithdrawn(msg.sender, asset, amount);
    }

    function _removePending(address token, uint256 appId) internal {
        uint256[] storage pending = _pending[token];
        uint256 slot = _pendingSlot[appId];
        uint256 last = pending[pending.length - 1];
        pending[slot - 1] = last;
        _pendingSlot[last] = slot;
        pending.pop();
        delete _pendingSlot[appId];
    }
}
