// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV5RewardAccounting} from "./v5/ArgusV5RewardAccounting.sol";
import {ArgusV6RewardAccounting} from "../../src/libraries/ArgusV6RewardAccounting.sol";

/// @notice D-DIV (DIFFERENTIAL_PLAN §3): two thin harnesses, one per line's dividend library, around the SAME token
///         ledger logic. The logic is the tokens' own, which is identical on both lines (read side by side):
///         - `_update`: `ArgusV5RewardedToken.sol:234` = `ArgusV6Token.sol:267` (settle both eligible parties at their
///           pre-transfer balances, retire the carry when value crosses the eligibility boundary, move the eligible
///           supply, then the balances);
///         - `exclude`: `ArgusV5RewardedToken.sol:131` (launch-transaction exclusion: checkpoint, retire, shrink). V6's
///           post-launch `markPool` exclusion (`_exclude`, which consumes the pending amount as a forfeit, R-TOK-5) has
///           no Portal 8 counterpart and is not part of the differential;
///         - `accrueQuoteReward`, `consumeClaim`, `pendingOf`, `rawLiability`, `carryScaled`: one library call each.
///         Only the library differs: Portal 8's `ArgusV5RewardAccounting` (test/p8diff/v5/, pragma-only copy) and V6's
///         `ArgusV6RewardAccounting` (src/).
contract P8DiffLedgerV5 {
    using ArgusV5RewardAccounting for ArgusV5RewardAccounting.State;

    ArgusV5RewardAccounting.State internal _rewards;
    mapping(address => uint256) public balanceOf;
    mapping(address => bool) public isExcluded;
    uint256 public eligibleSupply;

    constructor(address[] memory excluded) {
        for (uint256 i; i < excluded.length; ++i) {
            isExcluded[excluded[i]] = true;
        }
    }

    function transfer(address from, address to, uint256 value) external {
        _update(from, to, value);
    }

    function exclude(address account) external {
        uint256 bal = balanceOf[account];
        if (bal != 0) {
            _rewards.checkpoint(account, bal);
            _rewards.retireActiveCarry();
            eligibleSupply -= bal;
            _rewards.setEligibleSupply(eligibleSupply);
        }
        isExcluded[account] = true;
    }

    function accrue(uint256 quoteAmount) external returns (uint256) {
        return _rewards.accrue(quoteAmount);
    }

    function consume(address holder) external returns (uint256) {
        return _rewards.consume(holder, _eligibleBalance(holder));
    }

    function pendingOf(address holder) external view returns (uint256 raw) {
        (raw,) = _rewards.pending(holder, _eligibleBalance(holder));
    }

    function pendingFull(address holder) external view returns (uint256 raw, uint256 fraction) {
        return _rewards.pending(holder, _eligibleBalance(holder));
    }

    function rawLiability() external view returns (uint256) {
        return _rewards.rawLiability();
    }

    function carryScaled() external view returns (uint256, uint256) {
        return (_rewards.activeCarryScaled, _rewards.retiredCarryScaled);
    }

    function totals()
        external
        view
        returns (uint256 accepted, uint256 reclassified, uint256 withdrawn, uint256 overflow, uint256 cumulative)
    {
        return (
            _rewards.totalAcceptedRaw,
            _rewards.totalReclassifiedRaw,
            _rewards.totalWithdrawnRaw,
            0,
            _rewards.cumulativeQuotePerEligibleToken
        );
    }

    function _update(address from, address to, uint256 value) internal {
        bool fromEligible = from != address(0) && !isExcluded[from];
        bool toEligible = to != address(0) && !isExcluded[to];
        if (fromEligible) _rewards.checkpoint(from, balanceOf[from]);
        if (toEligible) _rewards.checkpoint(to, balanceOf[to]);
        if (fromEligible != toEligible && value != 0) {
            _rewards.retireActiveCarry();
            if (toEligible) eligibleSupply += value;
            else eligibleSupply -= value;
            _rewards.setEligibleSupply(eligibleSupply);
        }
        if (from != address(0)) balanceOf[from] -= value;
        if (to != address(0)) balanceOf[to] += value;
    }

    function _eligibleBalance(address holder) internal view returns (uint256) {
        return isExcluded[holder] ? 0 : balanceOf[holder];
    }
}

/// @notice The same harness over V6's library (see `P8DiffLedgerV5`).
contract P8DiffLedgerV6 {
    using ArgusV6RewardAccounting for ArgusV6RewardAccounting.State;

    ArgusV6RewardAccounting.State internal _rewards;
    mapping(address => uint256) public balanceOf;
    mapping(address => bool) public isExcluded;
    uint256 public eligibleSupply;

    constructor(address[] memory excluded) {
        for (uint256 i; i < excluded.length; ++i) {
            isExcluded[excluded[i]] = true;
        }
    }

    function transfer(address from, address to, uint256 value) external {
        _update(from, to, value);
    }

    function exclude(address account) external {
        uint256 bal = balanceOf[account];
        if (bal != 0) {
            _rewards.checkpoint(account, bal);
            _rewards.retireActiveCarry();
            eligibleSupply -= bal;
            _rewards.setEligibleSupply(eligibleSupply);
        }
        isExcluded[account] = true;
    }

    function accrue(uint256 quoteAmount) external returns (uint256) {
        return _rewards.accrue(quoteAmount);
    }

    function consume(address holder) external returns (uint256) {
        return _rewards.consume(holder, _eligibleBalance(holder));
    }

    function pendingOf(address holder) external view returns (uint256 raw) {
        (raw,) = _rewards.pending(holder, _eligibleBalance(holder));
    }

    function pendingFull(address holder) external view returns (uint256 raw, uint256 fraction) {
        return _rewards.pending(holder, _eligibleBalance(holder));
    }

    function rawLiability() external view returns (uint256) {
        return _rewards.rawLiability();
    }

    function carryScaled() external view returns (uint256, uint256) {
        return (_rewards.activeCarryScaled, _rewards.retiredCarryScaled);
    }

    function totals()
        external
        view
        returns (uint256 accepted, uint256 reclassified, uint256 withdrawn, uint256 overflow, uint256 cumulative)
    {
        return (
            _rewards.totalAcceptedRaw,
            _rewards.totalReclassifiedRaw,
            _rewards.totalWithdrawnRaw,
            _rewards.overflowReclassifiedRaw,
            _rewards.cumulativeQuotePerEligibleToken
        );
    }

    function _update(address from, address to, uint256 value) internal {
        bool fromEligible = from != address(0) && !isExcluded[from];
        bool toEligible = to != address(0) && !isExcluded[to];
        if (fromEligible) _rewards.checkpoint(from, balanceOf[from]);
        if (toEligible) _rewards.checkpoint(to, balanceOf[to]);
        if (fromEligible != toEligible && value != 0) {
            _rewards.retireActiveCarry();
            if (toEligible) eligibleSupply += value;
            else eligibleSupply -= value;
            _rewards.setEligibleSupply(eligibleSupply);
        }
        if (from != address(0)) balanceOf[from] -= value;
        if (to != address(0)) balanceOf[to] += value;
    }

    function _eligibleBalance(address holder) internal view returns (uint256) {
        return isExcluded[holder] ? 0 : balanceOf[holder];
    }
}
