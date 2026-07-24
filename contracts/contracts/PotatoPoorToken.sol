// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotatoRewardToken} from "./PotatoRewardToken.sol";
import {IPoorRegistry} from "./interfaces/IPoorRegistry.sol";

/// @title PotatoPoorToken — "Give the Poor Mode" launch token.
/// @notice A {PotatoRewardToken} with wallet tiers enforced on-chain:
///
///         - **default (restricted) wallets** may hold at most 1% of supply
///           and earn no holder fees;
///         - **POOR wallets** (tier 1 in {PoorRegistry} — earned off-chain via
///           an established history of weak trading PnL) may hold up to 2.5%
///           and earn the holder fee share exactly like a reward token.
///
///         The cap is a recipient balance cap checked on EVERY transfer —
///         buys, wallet-to-wallet transfers, everything — so there is no
///         router or UI path around it. Selling is never restricted: the pool
///         is exempt, and a demoted wallet can always exit (it just can't grow
///         back above its cap). The launch infrastructure (pad, pool, NPM,
///         locker, DEAD) is exempt via the existing anti-snipe exempt set.
///         The creator is NOT exempt: in this mode even the dev is capped.
///
///         ## Reward inclusion is opt-in per wallet, synced by the keeper
///
///         {PotatoRewardToken}'s accrual is denominator-based ({eligibleSupply}),
///         so tier changes must settle, adjust the denominator, and reset the
///         reward debt atomically — a lazy read is not enough. That is what
///         {syncTier} does, callable only by the registry owner (the keeper):
///
///         - promotion (default → POOR): the wallet's frozen debt is marked
///           current, so it earns from inclusion onward and is NEVER paid the
///           window it was excluded for;
///         - demotion (POOR → default): the wallet settles at the current
///           per-share first — it keeps everything it earned while POOR —
///           then leaves the denominator and stops accruing.
contract PotatoPoorToken is PotatoRewardToken {
    /// @notice The tier source. Read on every non-exempt transfer (one
    ///         `tierOf` staticcall, ~2.6k gas) — caps are always current.
    IPoorRegistry public immutable poorRegistry;

    /// @notice account => earns holder fees and counts toward {eligibleSupply}.
    ///         Default false: a wallet earns nothing until the keeper includes
    ///         it (its registry tier became POOR and {syncTier} ran).
    mapping(address => bool) public rewardIncluded;

    /// @notice Buy caps as a share of total supply, in bps.
    uint256 internal constant DEFAULT_CAP_BPS = 100; // 1%
    uint256 internal constant POOR_CAP_BPS = 250; // 2.5%

    event TierSynced(address indexed account, bool included, uint256 balance);

    error PoorCapExceeded(address account, uint256 cap);
    error OnlyKeeper();

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 supply_,
        address pad_,
        address positionManager_,
        address locker_,
        uint256 maxWallet_,
        uint256 antiSnipeBlocks_,
        address weth_,
        address poorRegistry_
    )
        PotatoRewardToken(
            name_, symbol_, supply_, pad_, positionManager_, locker_, maxWallet_, antiSnipeBlocks_, weth_
        )
    {
        poorRegistry = IPoorRegistry(poorRegistry_);
    }

    /// @notice Marker for indexers and the frontend: this is a Give-the-Poor launch.
    function isPoorToken() external pure returns (bool) {
        return true;
    }

    /// @notice The max balance `account` may hold under its current tier.
    function capFor(address account) public view returns (uint256) {
        return (totalSupply() * (poorRegistry.tierOf(account) == 1 ? POOR_CAP_BPS : DEFAULT_CAP_BPS)) / BPS;
    }

    /// @notice Syncs an account's reward inclusion with its registry tier.
    ///         Keeper-only (the registry owner). Idempotent.
    function syncTier(address account) external {
        if (msg.sender != poorRegistry.owner()) revert OnlyKeeper();

        _accrue();
        // Settles only when the account is CURRENTLY included (the demotion
        // path) — crystallizing what it earned while POOR. On promotion the
        // early-return no-ops, which is correct: nothing was earned.
        _settle(account);

        bool include = poorRegistry.tierOf(account) == 1; // POOR
        if (rewardIncluded[account] == include) return;

        uint256 bal = balanceOf(account);
        if (include) {
            eligibleSupply += bal;
            rewardIncluded[account] = true;
            // Mark the debt current NOW so inclusion never pays the excluded window.
            rewardDebtX128[account] = rewardPerShareX128;
        } else {
            eligibleSupply -= bal;
            rewardIncluded[account] = false;
        }
        emit TierSynced(account, include, bal);
    }

    /// @dev Non-included wallets see zero pending rewards — their debt is frozen
    ///      by design, so the base view would otherwise show phantom earnings.
    function pendingRewards(address account) public view override returns (uint256) {
        if (rewardExcluded[account] || !rewardIncluded[account]) return 0;
        return super.pendingRewards(account);
    }

    /// @dev Only POOR-included wallets settle (and thereby earn).
    function _settle(address account) internal override {
        if (rewardExcluded[account] || !rewardIncluded[account]) return;
        super._settle(account);
    }

    /// @dev {eligibleSupply} counts POOR-included balances only. Transfers
    ///      between two non-included sides (e.g. pool → default buyer) leave it
    ///      untouched; {syncTier} handles the tier-flip adjustments.
    function _syncEligibleSupply(address from, address to, uint256 value) internal override {
        bool fromIn = !rewardExcluded[from] && rewardIncluded[from];
        bool toIn = !rewardExcluded[to] && rewardIncluded[to];
        if (fromIn == toIn) return;
        if (!fromIn) {
            eligibleSupply += value;
        } else {
            eligibleSupply -= value;
        }
    }

    /// @dev Runs the reward accrual + anti-snipe cap (super), then the tier cap
    ///      on the recipient's post-move balance. The exempt check comes FIRST
    ///      so the genesis mint to the pad (exempt) never touches the registry
    ///      immutable before it is initialized.
    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (to != address(0) && !antiSnipeExempt[to]) {
            uint256 cap = capFor(to);
            if (balanceOf(to) > cap) revert PoorCapExceeded(to, cap);
        }
    }
}
