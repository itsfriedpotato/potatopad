// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IArgusDividendTracker} from "./interfaces/IArgusDividendTracker.sol";
import {IArgusTaxToken} from "./interfaces/IArgusTaxToken.sol";
import {ArgusConstants, ArgusErrors} from "./types/ArgusTypes.sol";

/// @title ArgusDividendTracker
/// @notice Pro-rata native-USDC dividends for holders of one Argus tax token.
///
/// @dev Ported from {PotatoRewardToken}'s X128 accumulator, which is live and
///      proven, with three deliberate departures. Each one is a place the source
///      cannot be copied verbatim without being wrong here:
///
///      1. {setShare} settles against the tracker's OWN stored share, never the
///         `balance` argument. The source settles inside `_update`, BEFORE the
///         balance moves, so "stored share" and "current balance" are the same
///         number there. Here they are not: `balance` is the POST-transfer figure
///         and settling against it would reprice the window that just closed.
///      2. A failed payout credits back to pending and never reverts. The source
///         reverts. Arc enforces a blocklist on native value transfers at the
///         NODE level, below the EVM, so a payout to a blocked holder fails no
///         matter how this contract is written - bubbling it would let one
///         address brick a 200-holder batch. See {_withdrawFor}.
///      3. `_syncEligibleSupply` in the source is delta-based (it sees the
///         transfer amount). An absolute-balance `setShare` has no delta, so the
///         denominator is maintained as `total - old + new`.
///
///      All amounts are native USDC at 18 decimals. Nothing here touches the
///      6-decimal ERC-20 view: payouts are native sends, so no dust split is
///      needed. See {ArgusUnits}.
///
///      EIP-1167 clone target: nothing is `immutable`, all config lands in
///      storage in {initialize}. (OpenZeppelin's ReentrancyGuard is clone-safe
///      as written - its check is `== ENTERED`, so an unconstructed slot of 0
///      reads as not-entered rather than permanently locked.)
contract ArgusDividendTracker is IArgusDividendTracker, ReentrancyGuard {
    /// @notice Largest batch {distributeDividend} will attempt.
    /// @dev A ceiling, not a target. Measured worst case is ~85k gas per holder
    ///      (cold slots, a first payout to an address that does not exist yet),
    ///      so a full 200 costs ~17M against Arc's 30M block limit. That fits,
    ///      but only just: the trigger bot should size batches on the measured
    ///      cost rather than assume 200 is always safe.
    uint256 public constant MAX_BATCH = 200;

    /// @notice Ceiling on the dust filter's EFFECT, as a share of total supply.
    /// @dev `minimumShareBalance` is a `uint96` chosen by the creator, and
    ///      unbounded it is not a dust filter but a funnel: set just under total
    ///      supply, every holder but one reads as share zero and that one holder
    ///      takes every subsequent deposit. It looks like a dust setting in the
    ///      launch config, which is what makes it worth bounding rather than
    ///      documenting.
    ///
    ///      0.1% of supply is far above any plausible dust threshold (1M tokens
    ///      on a 1B supply) and far below a level that could concentrate
    ///      dividends. The bound is applied to the filter's effect rather than
    ///      rejected at initialize - see {_effectiveMinShare} for why it cannot
    ///      be an initialize-time check.
    uint16 public constant MAX_MINIMUM_SHARE_BPS = 10; // 0.1%

    /// @notice Aggregate share that must exist before a banked deposit is
    ///         released, as a share of total supply.
    /// @dev Without it a single one-wei share arriving first takes the entire
    ///      bank, which at launch is every dividend paid before anyone held.
    uint16 public constant HELD_FLUSH_MIN_SHARE_BPS = 10; // 0.1%

    /// @notice How long a banked deposit may wait on {HELD_FLUSH_MIN_SHARE_BPS}
    ///         before it is released regardless.
    /// @dev The floor above, alone, is a permanent lock: a token that never gets
    ///      0.1% of supply into eligible hands would hold the bank forever, with
    ///      no owner and no sweep to recover it. That is the same class of bug as
    ///      the two this audit item sits beside, so the floor gets an expiry.
    ///
    ///      Denominated in SECONDS, deliberately. Arc produces a block roughly
    ///      every 0.506s, so any block count carried over from another chain
    ///      means something very different here.
    ///
    ///      Residual, stated rather than hidden: once the window lapses a small
    ///      holder can still take the bank. That is the price of guaranteeing the
    ///      value is never locked, and it only applies to a token that failed to
    ///      distribute 0.1% of supply in a week.
    uint256 public constant HELD_FLUSH_MAX_WAIT = 7 days;

    error BatchTooLarge();
    error NothingToClaim();
    error PayoutFailed();

    /// @notice Emitted when a deposit lands with nobody eligible to receive it.
    ///         The value is banked, not burnt: the next deposit distributes both.
    event DepositHeld(uint256 amountNative18, uint256 totalHeldNative18);

    /// @notice Emitted once, when the tracker learns the main pool's address and
    ///         stops counting it as a holder.
    event PoolExcluded(address indexed pool);

    /// @notice A banked deposit was distributed to the shareholders who existed
    ///         at that moment.
    event DepositHeldReleased(uint256 amountNative18, uint256 totalShares);

    /// @notice A holder rescued its own dividends to a different address.
    event ClaimedTo(address indexed user, address indexed destination, uint256 amountNative18);

    /// @dev Slot 0: 20 + 12 bytes.
    address public token;
    uint96 public minimumShareBalance;

    address public taxProcessor;
    bool private _initialized;
    /// @notice When {heldNative18} first became non-zero. Zero when nothing is
    ///         banked. Drives {HELD_FLUSH_MAX_WAIT}.
    uint64 public heldSince;

    /// @notice The token's total supply, cached on first read.
    /// @dev Resolved lazily for the same reason {mainPool} is: at the moment the
    ///      tracker is initialized the token has not been initialized yet, so its
    ///      supply is zero. Safe to cache because the token mints once and never
    ///      burns, so the figure is constant - verified rather than assumed.
    uint256 public totalSupplyCache;

    /// @notice The graduation pool, cached the first time the token reports one.
    /// @dev Learned lazily rather than pushed by the token, so no external actor
    ///      is obliged to call anything for the exclusion to take effect. That
    ///      matters: the pool holds the entire graduation LP, so between
    ///      graduation and the exclusion it would be the dominant shareholder and
    ///      would swallow most of the first distribution into a share nobody can
    ///      claim.
    address public mainPool;

    uint256 public accPerShareX128;
    uint256 public totalShares;

    /// @notice Deposits that arrived with no eligible holder to receive them.
    ///         Banked, not burnt: rolled into the next deposit that lands with a
    ///         non-zero supply.
    uint256 public heldNative18;

    uint256 public totalDepositedNative18;
    uint256 public totalPaidNative18;

    /// @notice Settled-but-unpaid dividends. Also where a failed payout lands.
    mapping(address => uint256) public pending;

    mapping(address => uint256) private _share;
    mapping(address => uint256) private _debtX128;
    mapping(address => bool) private _excluded;

    // ------------------------------------------------------------- lifecycle --

    /// @param token_ the ArgusTaxToken clone; the only address allowed to move shares
    /// @param taxProcessor_ the ArgusTaxProcessor clone; the only expected depositor
    /// @param minimumShareBalance_ dust filter, in TOKEN units (18dp)
    function initialize(address token_, address taxProcessor_, uint96 minimumShareBalance_) external {
        if (_initialized) revert ArgusErrors.AlreadyInitialized();
        if (token_ == address(0) || taxProcessor_ == address(0)) revert ArgusErrors.ZeroAddress();
        _initialized = true;

        token = token_;
        taxProcessor = taxProcessor_;
        minimumShareBalance = minimumShareBalance_;

        // Section 1's exclusion list, minus the pool - that address does not
        // exist yet and is picked up by {_syncPool}.
        _excluded[address(this)] = true;
        _excluded[token_] = true;
        _excluded[taxProcessor_] = true;
        _excluded[ArgusConstants.DEAD] = true;
        _excluded[address(0)] = true;
    }

    // ----------------------------------------------------------- share hooks --

    /// @inheritdoc IArgusDividendTracker
    /// @dev Runs inside `pool.swap()` on every taxed trade. Kept deliberately
    ///      thin: no loops, no transfers, and the only external call is the
    ///      one-time pool lookup, which is a `staticcall` whose failure is
    ///      swallowed rather than bubbled.
    function setShare(address user, uint256 balance) external {
        if (msg.sender != token) revert ArgusErrors.OnlyToken();
        _syncPool();

        uint256 newShare = (_excluded[user] || balance < _effectiveMinShare()) ? 0 : balance;
        uint256 oldShare = _share[user];

        // Nothing to do, and nothing lost by skipping the settle: accrual is
        // linear in a share that did not change, so crediting it now or at the
        // next real change produces the same number. Excluded addresses and
        // sub-minimum dust holders take this branch every trade for ~200 gas.
        if (newShare == oldShare) return;

        _settle(user); // settles the window that just closed, at the OLD share

        _share[user] = newShare;
        totalShares = totalShares - oldShare + newShare;

        emit ShareUpdated(user, oldShare, newShare);
    }

    /// @notice The dust filter actually in force: the configured value, capped at
    ///         {MAX_MINIMUM_SHARE_BPS} of total supply.
    /// @dev Applied to the filter's EFFECT rather than checked at initialize,
    ///      because an initialize-time check is not available here: both launch
    ///      paths construct the tracker BEFORE the token is initialized
    ///      (ArgusPortal initializes the tracker at :414 and the token at :435;
    ///      DeployArgus does the same), so `totalSupply()` reads zero at that
    ///      moment and there is no supply to take a fraction of. Anyone adding a
    ///      third launch path will hit the same wall, and this clamp - not an
    ///      argument check - is what stands between a mis-set filter and a
    ///      dividend funnel.
    ///
    ///      Fails toward INCLUSION: if the supply cannot be read the filter is
    ///      dropped entirely rather than applied unbounded, so an unreadable
    ///      supply can never be the thing that concentrates dividends.
    function _effectiveMinShare() internal returns (uint256) {
        uint256 configured = minimumShareBalance;
        if (configured == 0) return 0;

        uint256 supply = _supply();
        if (supply == 0) return 0;

        uint256 cap = (supply * MAX_MINIMUM_SHARE_BPS) / ArgusConstants.BPS;
        return configured > cap ? cap : configured;
    }

    /// @dev Cached after the first successful read. Swallows failure like
    ///      {_syncPool}: this sits on the transfer path.
    function _supply() internal returns (uint256) {
        uint256 cached = totalSupplyCache;
        if (cached != 0) return cached;

        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSelector(IERC20.totalSupply.selector));
        if (!ok || ret.length < 32) return 0;

        uint256 supply = abi.decode(ret, (uint256));
        if (supply != 0) totalSupplyCache = supply;
        return supply;
    }

    /// @notice Mirror the token's `mainPool()` into the exclusion set. Anyone may
    ///         call it; {setShare} does it automatically anyway.
    function syncPool() external {
        _syncPool();
    }

    /// @dev One `staticcall` per {setShare} until the pool exists, none after.
    ///      Every failure mode returns quietly: this sits on the transfer path,
    ///      and a revert here is a reverted trade.
    function _syncPool() internal {
        if (mainPool != address(0)) return;

        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSelector(IArgusTaxToken.mainPool.selector));
        if (!ok || ret.length < 32) return;

        // Decoded as uint256 and narrowed by hand: `abi.decode(ret, (address))`
        // reverts on dirty high bits, and this function must not revert.
        address pool = address(uint160(abi.decode(ret, (uint256))));
        if (pool == address(0)) return;

        mainPool = pool;
        _exclude(pool);
        emit PoolExcluded(pool);
    }

    /// @dev Removes an address from the denominator for good. Settles first: any
    ///      dividend it earned while still eligible is genuinely its own and
    ///      stays claimable - dropping it would destroy value that is already
    ///      accounted for elsewhere.
    function _exclude(address account) internal {
        if (_excluded[account]) return;
        _excluded[account] = true;

        uint256 oldShare = _share[account];
        if (oldShare == 0) return;

        _settle(account);
        _share[account] = 0;
        totalShares -= oldShare;

        emit ShareUpdated(account, oldShare, 0);
    }

    /// @dev Crystallizes what `account` earned since its last checkpoint, at its
    ///      CURRENT stored share, then marks it current.
    function _settle(address account) internal {
        uint256 perShare = accPerShareX128;
        uint256 debt = _debtX128[account];
        if (debt == perShare) return;

        _debtX128[account] = perShare;

        uint256 shares = _share[account];
        if (shares == 0) return; // held no share over that window

        pending[account] += (shares * (perShare - debt)) >> 128;
    }

    // -------------------------------------------------------------- deposits --

    /// @inheritdoc IArgusDividendTracker
    function deposit() external payable {
        _deposit(msg.value);
    }

    /// @notice Whether the banked balance may be distributed to the current
    ///         shareholders.
    /// @dev Two ways to qualify, and the second exists so the first can never be
    ///      a permanent lock:
    ///        1. enough of the supply is in eligible hands to make the bank a
    ///           proportionate payout rather than a windfall to one address, or
    ///        2. the bank has waited out {HELD_FLUSH_MAX_WAIT}.
    ///      An unreadable supply releases rather than holds - stranding the value
    ///      is the worse failure, and the condition is unreachable anyway since a
    ///      non-zero share means the token has minted.
    function _bankReleasable(uint256 currentShares) internal returns (bool) {
        uint64 since = heldSince;
        if (since != 0 && block.timestamp >= uint256(since) + HELD_FLUSH_MAX_WAIT) return true;

        uint256 supply = _supply();
        if (supply == 0) return true;

        return currentShares >= (supply * HELD_FLUSH_MIN_SHARE_BPS) / ArgusConstants.BPS;
    }

    function _deposit(uint256 amountNative18) internal {
        if (amountNative18 == 0) return;
        totalDepositedNative18 += amountNative18;

        uint256 supply = totalShares;

        if (supply == 0) {
            // Nobody eligible holds anything (pre-first-buy the pool holds it
            // all). Do NOT advance the checkpoint: dividing by a supply that
            // does not exist would burn the deposit instead of banking it for
            // whoever holds next. Verbatim from {PotatoRewardToken._accrue}.
            if (heldNative18 == 0) heldSince = uint64(block.timestamp);
            heldNative18 += amountNative18;
            emit DepositHeld(amountNative18, heldNative18);
            emit Deposited(amountNative18, accPerShareX128);
            return;
        }

        // The new deposit always goes to whoever holds now. Only the BANK waits:
        // releasing it to the first one-wei share would hand that address every
        // dividend paid before anybody held.
        uint256 amount = amountNative18;
        uint256 bank = heldNative18;
        if (bank != 0 && _bankReleasable(supply)) {
            amount += bank;
            heldNative18 = 0;
            heldSince = 0;
            emit DepositHeldReleased(bank, supply);
        }

        // The division truncates, and the lost wei STAYS in the contract rather
        // than being carried forward. That is deliberate, and an earlier version
        // of this function got it wrong: recomputing `(delta * supply) >> 128`
        // and banking `amount - credited` looks exact per deposit, but a holder
        // settles many deposits at once and one floor over the summed growth
        // recovers wei that each per-deposit floor had given away. Both sides
        // then claim it, the tracker promises ~1 wei per deposit more than it
        // holds, and the shortfall surfaces as the LAST claimer's payout failing
        // - the residual-carry bug {ArgusUnits} describes, in its other form.
        // Stranding it instead leaves a monotonically growing buffer of at most
        // one wei per deposit (X128 precision against an 18dp supply), which is
        // the same trade {PotatoRewardToken} makes.
        accPerShareX128 += (amount << 128) / supply;

        emit Deposited(amountNative18, accPerShareX128);
    }

    // --------------------------------------------------------------- claiming --

    /// @inheritdoc IArgusDividendTracker
    function withdrawableDividendOf(address user) public view returns (uint256 amountNative18) {
        uint256 shares = _share[user];
        uint256 earned = shares == 0 ? 0 : (shares * (accPerShareX128 - _debtX128[user])) >> 128;
        return pending[user] + earned;
    }

    /// @inheritdoc IArgusDividendTracker
    function withdrawDividends() external nonReentrant returns (uint256 amountNative18) {
        return _withdrawFor(msg.sender);
    }

    /// @inheritdoc IArgusDividendTracker
    function withdrawDividendsFor(address user) external nonReentrant returns (uint256 amountNative18) {
        return _withdrawFor(user);
    }

    /// @notice Full-gas pull for a single holder. Permissionless: the caller pays
    ///         the gas, `user` receives the dividends.
    /// @dev The counterpart to {withdrawDividendsFor}, and the reason both exist.
    ///      Every automation path - {withdrawDividendsFor}, {distributeDividend},
    ///      and the send inside {_withdrawFor} - forwards only
    ///      PAYOUT_GAS_STIPEND, because a keeper batching 200 holders cannot let
    ///      one hostile `receive()` burn 63/64 of its transaction. That stipend is
    ///      correct there and unpayable here: a contract holder whose `receive()`
    ///      costs more than 30k - a DAO treasury, a vault, a 4337 account, which
    ///      are exactly the addresses holding the largest balances - could not be
    ///      paid by ANY caller, including itself, because `withdrawDividends()`
    ///      forwards the same 30k however much gas the transaction carries.
    ///      With no owner, no sweep and no upgrade path on a clone, their
    ///      dividends would be unreachable for good.
    ///
    ///      So the cap stays exactly where it is and this is the fourth exit.
    ///      It reverts rather than crediting back: a single-address pull has no
    ///      batch to protect, and a caller who asked for one payout needs to be
    ///      told it failed.
    function claim(address user) external nonReentrant returns (uint256 amountNative18) {
        if (user == address(0)) revert ArgusErrors.ZeroAddress();

        _settle(user);

        amountNative18 = pending[user];
        if (amountNative18 == 0) revert NothingToClaim();

        pending[user] = 0;
        totalPaidNative18 += amountNative18;

        (bool ok,) = user.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();

        emit Claimed(user, msg.sender, amountNative18);
    }

    /// @notice Send YOUR OWN dividends to an address you nominate. Callable only
    ///         by the holder the dividends belong to.
    /// @dev The recovery path for a holder that cannot receive. Arc enforces a
    ///      blocklist on native transfers at the node level, so a blocklisted
    ///      holder fails {withdrawDividendsFor} (parks), fails {claim} (reverts),
    ///      and would otherwise have its dividends stranded permanently - there
    ///      is no owner, no sweep, and this is a non-upgradeable clone.
    ///
    ///      This does NOT weaken the immutability promise. It cannot redirect
    ///      anyone else's dividends and it cannot change where future dividends
    ///      accrue: `msg.sender` still earns to its own share, and only value
    ///      already settled to `msg.sender` moves. A blocklisted address can
    ///      still SIGN; it just cannot receive.
    ///
    ///      Repeatable, not a one-time fix: the holder keeps its share and keeps
    ///      accruing, so it will need to call this again for each new accrual.
    function claimTo(address destination) external nonReentrant returns (uint256 amountNative18) {
        if (destination == address(0)) revert ArgusErrors.ZeroAddress();

        _settle(msg.sender);

        amountNative18 = pending[msg.sender];
        if (amountNative18 == 0) revert NothingToClaim();

        pending[msg.sender] = 0;
        totalPaidNative18 += amountNative18;

        (bool ok,) = destination.call{value: amountNative18}("");
        if (!ok) revert PayoutFailed();

        emit ClaimedTo(msg.sender, destination, amountNative18);
    }

    /// @inheritdoc IArgusDividendTracker
    /// @dev `skipped` counts every entry that produced no payment - zero address,
    ///      nothing owed, or a send that failed. A failure is one skipped entry,
    ///      never an aborted batch.
    function distributeDividend(address[] calldata users)
        external
        nonReentrant
        returns (uint256 paidNative18, uint256 skipped)
    {
        uint256 n = users.length;
        if (n > MAX_BATCH) revert BatchTooLarge();

        for (uint256 i; i < n;) {
            uint256 got = _withdrawFor(users[i]);
            if (got == 0) {
                unchecked {
                    ++skipped;
                }
            } else {
                paidNative18 += got;
            }
            unchecked {
                ++i;
            }
        }
    }

    /// @dev Effects land before the send and are undone on failure, so a hostile
    ///      recipient cannot be paid twice; every external entrypoint that
    ///      reaches this is `nonReentrant` on top of that.
    function _withdrawFor(address user) internal returns (uint256 amountNative18) {
        if (user == address(0)) return 0;

        _settle(user);

        amountNative18 = pending[user];
        if (amountNative18 == 0) return 0;

        pending[user] = 0;
        totalPaidNative18 += amountNative18;

        // Stipend-capped ON PURPOSE, and it must stay that way: this is the path
        // a keeper batches 200 holders through, and forwarding all gas would let
        // one hostile `receive()` eat 63/64 of the keeper's transaction. A holder
        // that legitimately needs more gas is paid by {claim} instead.
        // ASSEMBLY, for gas rather than for style, and it closes a griefing
        // vector rather than shaving a constant.
        //
        // The high-level form - `(bool ok,) = user.call{...}("")` - copies the
        // callee's return data into freshly allocated memory even though the
        // `bytes` half is discarded, and the free-memory pointer never rewinds
        // inside a batch loop. The stipend bounds what the CALLEE spends, not
        // what the CALLER is billed. A recipient that reverts with ~96KB of
        // return data therefore forces THIS contract to expand its own memory by
        // ~3,000 words per holder, and memory is priced n^2/512.
        //
        // Measured: 20 such holders take a batch from 2.5M to 9.8M gas, and 40
        // take it to 33.7M - past Arc's 30M block limit. Roughly forty minimal
        // contracts, well under $0.10 to deploy, each holding just enough to
        // clear `minimumShareBalance`, make every keeper batch built from the
        // holder list permanently unmineable. It fails as an out-of-gas, which
        // looks like a batch that is too big rather than like an attack.
        // Discarding the return data outright makes the cost strictly linear at
        // about 120k per holder.
        //
        // The argument order is (gas, address, value, inOffset, inSize,
        // outOffset, outSize). Getting `value` wrong here would send nothing
        // while still returning ok == true, which marks a holder paid and pays
        // them nothing - the worst failure this function has - so the tests
        // assert the RECIPIENT'S BALANCE moved, never merely that the call
        // succeeded. A constant cannot be read from inline assembly, hence the
        // local.
        uint256 stipend = ArgusConstants.PAYOUT_GAS_STIPEND;
        bool ok;
        assembly ("memory-safe") {
            ok := call(stipend, user, amountNative18, 0, 0, 0, 0)
        }
        if (!ok) {
            // Mandatory on Arc, not defensive. Arc has TWO blocklists and only
            // one governs this line: the CONTRACT-level one that `0x3600` checks
            // on `transferFrom`'s spender is irrelevant to a native send, but the
            // NODE-level one is enforced on native value transfers below the EVM,
            // so a payout to a blocked holder fails however this is written.
            // Bubbling it would take the other 199 holders in the batch down too.
            //
            // Nothing on a fork reproduces the node-level rule, so the tests
            // stand this in with a `receive()` that reverts. That exercises this
            // branch faithfully; it is not evidence about the blocklist itself.
            pending[user] = amountNative18;
            totalPaidNative18 -= amountNative18;
            emit ClaimFailed(user, amountNative18);
            return 0;
        }

        emit Claimed(user, msg.sender, amountNative18);
    }

    // ------------------------------------------------------------------ views --

    function shareOf(address user) external view returns (uint256) {
        return _share[user];
    }

    function rewardDebtX128Of(address user) external view returns (uint256) {
        return _debtX128[user];
    }

    /// @inheritdoc IArgusDividendTracker
    /// @dev The PERMANENT exclusion set only. The `minimumShareBalance` dust
    ///      filter is a separate, balance-dependent rule that would need a token
    ///      read to answer here; it shows up in {shareOf} instead.
    function isExcluded(address account) external view returns (bool) {
        return _excluded[account];
    }

    /// @notice Dividends owed to holders that the contract is not yet holding.
    ///         Always zero unless a depositor under-funded the tracker.
    function unfundedNative18() external view returns (uint256) {
        uint256 owed = totalDepositedNative18 - totalPaidNative18;
        uint256 funded = address(this).balance;
        return owed > funded ? owed - funded : 0;
    }

    /// @dev Accepts stray native without accounting for it. Deliberately NOT
    ///      routed into {_deposit}: the accumulator must only ever advance from
    ///      the processor's dividend bucket, and on Arc an inbound ERC-20 USDC
    ///      transfer is a native transfer, so a reverting receive() risks
    ///      bricking a payment path that has nothing to do with dividends.
    receive() external payable {}
}
