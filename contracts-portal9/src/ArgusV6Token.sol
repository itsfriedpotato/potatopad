// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IArgusV6Token} from "./interfaces/IArgusV6Token.sol";
import {IArgusV6TokenFactory} from "./interfaces/IArgusV6Factories.sol";
import {IArgusV6LineControl} from "./interfaces/IArgusV6LineControl.sol";
import {ArgusV6RewardAccounting} from "./libraries/ArgusV6RewardAccounting.sol";
import {VenueKind} from "./types/ArgusV6Types.sol";

/// @notice Minimal views of the four DEX shapes `markPool` confirms against (R-TOK-5, R-LC-3).
interface IDexPoolLike {
    function token0() external view returns (address);
    function token1() external view returns (address);
}

interface IDexV3PoolLike is IDexPoolLike {
    function fee() external view returns (uint24);
}

interface IDexClPoolLike is IDexPoolLike {
    function tickSpacing() external view returns (int24);
}

interface IDexV2FactoryLike {
    function getPair(address a, address b) external view returns (address);
}

interface IDexV3FactoryLike {
    function getPool(address a, address b, uint24 fee) external view returns (address);
}

interface IDexClFactoryLike {
    function getPool(address a, address b, int24 tickSpacing) external view returns (address);
}

interface IDexAlgebraFactoryLike {
    function poolByPair(address a, address b) external view returns (address);
}

/// @title ArgusV6Token - the per-launch 1B fixed-supply ERC-20 with the per-swap dividend ledger (PRD §6.3)
/// @notice - R-TOK-1: 18 decimals, 1,000,000,000e18 minted once to the Portal. The constructor takes (name, symbol)
///           only; the Portal is read from the deploying TokenFactory (`portal()`), so the vanity init code depends on
///           nothing else.
///         - R-TOK-2: a plain ERC-20. No transfer tax; the tax exists only in the pool.
///         - R-TOK-3 / R-HOOK-6: the dividend ledger, as Portal 8 (`ArgusV6RewardAccounting`), with the hook's per-swap
///           accrual entry `accrueQuoteReward`; it saturates at the ledger bound and never reverts.
///         - R-TOK-4: the constructor excludes the Portal, dEaD and the token's own address (v2.19, ESCROW-03); the
///           rest are written by the Portal in the launch transaction and frozen by `bindHook`; after that, only
///           `markPool` can exclude (R-TOK-5).
///         - R-TOK-6: `bindHook` is one-shot and Portal-only.
///         Serves I-3 (`rawLiability`), I-7 (accrual depends on nothing but the hook's call) and I-8 (the exclusion set
///         changes only in the launch transaction and through `markPool`).
/// @dev Every transfer checkpoints both eligible parties at their pre-transfer balances and retires the carry before
///      the eligible supply changes - the one calling discipline the ledger cannot enforce on its own (Portal 8).
contract ArgusV6Token is ERC20, IArgusV6Token {
    using ArgusV6RewardAccounting for ArgusV6RewardAccounting.State;

    /// @notice R-TOK-1: the fixed supply.
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;
    /// @notice §5 step 6: always excluded.
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    /// @notice R-TOK-5: gas forwarded to `a.factory()`.
    uint256 public constant FACTORY_CALL_GAS = 30_000;

    // forge-lint: disable-next-line(screaming-snake-case-immutable)
    address public immutable portal;

    ArgusV6RewardAccounting.State private _rewards;

    address public hook;
    address public escrow;
    address public locker;
    address public vault;
    address public lineControl;

    mapping(address account => bool) public isExcluded;
    /// @notice Circulating holder supply: total minus every excluded balance. The denominator of every accrual.
    uint256 public eligibleSupply;
    /// @notice R-TOK-5: pending rewards of marked DEX pools, owed to the router via the escrow's `pushTreasury`.
    uint256 public poolForfeitRaw;

    event Excluded(address indexed account);
    event HookBound(address indexed hook, address indexed escrow, address locker, address vault, address lineControl);
    event QuoteAccrued(uint256 quoteAmount, uint256 reclassifiedRaw);
    event ClaimConsumed(address indexed holder, uint256 amountRaw);
    event PoolMarked(address indexed pool, address indexed factory, uint256 forfeitRaw);

    error NotPortal();
    error NotHook();
    error NotEscrow();
    error AlreadyBound();
    error NotBound();
    error ZeroAddress();
    error ExclusionsFrozen();
    error AlreadyExcluded();
    error PlumbingNotExcluded(address account);
    error NoCode(address account);
    error BadFactoryReturn();
    error FactoryNotListed(address factory);
    error NotThisTokensPool();
    error PoolNotConfirmed();

    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {
        address portal_ = IArgusV6TokenFactory(msg.sender).portal();
        if (portal_ == address(0)) revert ZeroAddress();
        portal = portal_;
        isExcluded[portal_] = true;
        emit Excluded(portal_);
        isExcluded[DEAD] = true;
        emit Excluded(DEAD);
        // v2.19 R-TOK-4 (ESCROW-03): tokens sent to the token's own address earn nothing, as at dEaD.
        isExcluded[address(this)] = true;
        emit Excluded(address(this));
        // eligibleSupply starts at 0: the whole supply sits with the excluded Portal.
        _mint(portal_, TOTAL_SUPPLY);
    }

    // ================================================================ launch-transaction wiring (R-TOK-4, R-TOK-6)
    /// @notice §5 step 6: Portal-only, until `bindHook` freezes the list. An address that already holds is settled
    ///         first and its balance leaves the denominator.
    function exclude(address account) external {
        if (msg.sender != portal) revert NotPortal();
        if (hook != address(0)) revert ExclusionsFrozen();
        if (account == address(0)) revert ZeroAddress();
        if (isExcluded[account]) revert AlreadyExcluded();
        _exclude(account);
    }

    /// @notice §5 step 7, R-TOK-6: one-shot, Portal-only. Freezes the exclusion list, so every bound part must already
    ///         be excluded (Portal 8 audit 3.11: never freeze around a hole).
    function bindHook(address hook_, address escrow_, address locker_, address vault_, address lineControl_) external {
        if (msg.sender != portal) revert NotPortal();
        if (hook != address(0)) revert AlreadyBound();
        if (lineControl_ == address(0)) revert ZeroAddress();
        address[4] memory parts = [hook_, escrow_, locker_, vault_];
        for (uint256 i; i < 4; ++i) {
            if (parts[i] == address(0) || !isExcluded[parts[i]]) revert PlumbingNotExcluded(parts[i]);
        }
        hook = hook_;
        escrow = escrow_;
        locker = locker_;
        vault = vault_;
        lineControl = lineControl_;
        emit HookBound(hook_, escrow_, locker_, vault_, lineControl_);
    }

    // ================================================================ dividend ledger (R-TOK-3, R-HOOK-6)
    /// @notice The hook's per-swap accrual (R-HOOK-6): divide `quoteAmount` raw quote units across the eligible
    ///         cohort, O(1). Returns what could not be divided (nobody eligible, retired carry, or past the lifetime
    ///         bound); the hook books that to the router. Never reverts for the hook (ESCROW-05).
    function accrueQuoteReward(uint256 quoteAmount) external returns (uint256 reclassifiedRaw) {
        if (msg.sender != hook) revert NotHook();
        reclassifiedRaw = _rewards.accrue(quoteAmount);
        emit QuoteAccrued(quoteAmount, reclassifiedRaw);
    }

    /// @notice Escrow-only: settle `holder` and return everything owed, raw quote units. The escrow pays.
    function consumeClaim(address holder) external returns (uint256 amount) {
        if (msg.sender != escrow) revert NotEscrow();
        amount = _rewards.consume(holder, _eligibleBalance(holder));
        emit ClaimConsumed(holder, amount);
    }

    function pendingOf(address holder) external view returns (uint256 raw) {
        (raw,) = _rewards.pending(holder, _eligibleBalance(holder));
    }

    function rawLiability() external view returns (uint256) {
        return _rewards.rawLiability();
    }

    /// @notice ESCROW-01 / R-ESC-1: everything the ledger never paid a holder because it could not be divided -
    ///         within the accepted total (no eligible holder, retired carry) plus the v2.10 saturation overflow. The
    ///         escrow counts it as an already-drawn dividend term.
    function totalReclassifiedRaw() external view returns (uint256) {
        return _rewards.totalReclassifiedRaw + _rewards.overflowReclassifiedRaw;
    }

    /// @notice Lifetime quote handed to `accrueQuoteReward` (accepted + overflow), saturating (R-ESC-9, v2.11).
    function totalAccruedRaw() external view returns (uint256) {
        uint256 a = _rewards.totalAcceptedRaw;
        uint256 o = _rewards.overflowReclassifiedRaw;
        unchecked {
            return a + o < a ? type(uint256).max : a + o;
        }
    }

    /// @notice Ledger totals, for the escrow's identity and the invariant tests.
    function ledgerTotals()
        external
        view
        returns (uint256 accepted, uint256 reclassifiedInLedger, uint256 withdrawn, uint256 overflowReclassified)
    {
        return (
            _rewards.totalAcceptedRaw,
            _rewards.totalReclassifiedRaw,
            _rewards.totalWithdrawnRaw,
            _rewards.overflowReclassifiedRaw
        );
    }

    /// @notice The carry ledgers, so a test can see a missing `retireActiveCarry` (Portal 8's RM7 discipline).
    function carryScaled() external view returns (uint256 active, uint256 retired) {
        return (_rewards.activeCarryScaled, _rewards.retiredCarryScaled);
    }

    // ================================================================ DEX-pool exclusion (R-TOK-5, D6c)
    /// @notice Permissionless and idempotent. `a` must have code; `a.factory()` (gas-bounded staticcall) must return
    ///         exactly 32 bytes decoding to a non-zero address listed on `LineControl.dexFactories`; `a.token0()` or
    ///         `a.token1()` must be this token; the factory must confirm `a` by the lookup its stored kind fixes.
    ///         Then `a`'s pending rewards move to `poolForfeitRaw` and `a` is excluded. A periphery contract that
    ///         merely exposes `factory()` fails the confirmation. v4 side pools need nothing (the PoolManager is
    ///         excluded at launch).
    function markPool(address a) external {
        address lc = lineControl;
        if (lc == address(0)) revert NotBound();
        if (isExcluded[a]) return; // idempotent
        if (a.code.length == 0) revert NoCode(a);

        (bool ok, bytes memory ret) = a.staticcall{gas: FACTORY_CALL_GAS}(abi.encodeWithSignature("factory()"));
        if (!ok || ret.length != 32) revert BadFactoryReturn();
        uint256 word = abi.decode(ret, (uint256));
        if (word == 0 || word >> 160 != 0) revert BadFactoryReturn();
        // casting is safe: `word >> 160 == 0` is checked on the line above.
        // forge-lint: disable-next-line(unsafe-typecast)
        address factory = address(uint160(word));

        (bool listed, VenueKind kind) = IArgusV6LineControl(lc).dexFactories(factory);
        if (!listed) revert FactoryNotListed(factory);

        address t0 = IDexPoolLike(a).token0();
        address t1 = IDexPoolLike(a).token1();
        if (t0 != address(this) && t1 != address(this)) revert NotThisTokensPool();

        address confirmed;
        if (kind == VenueKind.V2) {
            confirmed = IDexV2FactoryLike(factory).getPair(t0, t1);
        } else if (kind == VenueKind.V3_FEE) {
            confirmed = IDexV3FactoryLike(factory).getPool(t0, t1, IDexV3PoolLike(a).fee());
        } else if (kind == VenueKind.CL_TICKSPACING) {
            confirmed = IDexClFactoryLike(factory).getPool(t0, t1, IDexClPoolLike(a).tickSpacing());
        } else {
            confirmed = IDexAlgebraFactoryLike(factory).poolByPair(t0, t1);
        }
        if (confirmed != a) revert PoolNotConfirmed();

        uint256 forfeit = _exclude(a);
        emit PoolMarked(a, factory, forfeit);
    }

    // ================================================================ internals
    /// @dev Settle `account`, consume its pending rewards (forfeited to the router via `poolForfeitRaw` - zero for a
    ///      launch-tx exclusion, which happens before any accrual), retire the carry and shrink the eligible supply.
    function _exclude(address account) private returns (uint256 forfeit) {
        uint256 bal = balanceOf(account);
        // Consumed even at a zero balance: an excluded address must keep no claimable dividend behind it.
        forfeit = _rewards.consume(account, bal);
        if (forfeit != 0) poolForfeitRaw += forfeit;
        if (bal != 0) {
            _rewards.retireActiveCarry();
            eligibleSupply -= bal;
            _rewards.setEligibleSupply(eligibleSupply);
        }
        isExcluded[account] = true;
        emit Excluded(account);
    }

    /// @dev Portal 8's checkpoint shape: settle both ELIGIBLE parties at their PRE-transfer balances, retire the carry,
    ///      then move the eligible supply by the flow's direction, and only then let the balances change.
    function _update(address from, address to, uint256 value) internal override {
        bool fromEligible = from != address(0) && !isExcluded[from];
        bool toEligible = to != address(0) && !isExcluded[to];

        if (fromEligible) _rewards.checkpoint(from, balanceOf(from));
        if (toEligible) _rewards.checkpoint(to, balanceOf(to));

        if (fromEligible != toEligible && value != 0) {
            _rewards.retireActiveCarry();
            if (toEligible) eligibleSupply += value;
            else eligibleSupply -= value;
            _rewards.setEligibleSupply(eligibleSupply);
        }

        super._update(from, to, value);
    }

    function _eligibleBalance(address holder) private view returns (uint256) {
        return isExcluded[holder] ? 0 : balanceOf(holder);
    }
}
