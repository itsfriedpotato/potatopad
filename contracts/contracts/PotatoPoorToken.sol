// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotatoRewardToken} from "./PotatoRewardToken.sol";
import {IPoorRegistry} from "./interfaces/IPoorRegistry.sol";

/// @title PotatoPoorToken — "Give the Poor Mode" launch token.
/// @notice A {PotatoRewardToken} with wallet tiers enforced on-chain:
///
///         - **default (restricted) wallets** may hold at most 1% of supply and
///           earn holder fees at a 1x weight;
///         - **POOR wallets** (tier 1 in {PoorRegistry} — earned off-chain via an
///           established history of weak trading PnL) may hold up to 2.5% and
///           earn holder fees at a 9x weight.
///
///         ## The reward split is weighted, not binary
///
///         Every non-infrastructure holder earns from its first token; the tier
///         only sets the RATE. A POOR-held token accrues 9x what a default-held
///         token does, so the two tiers split the holder-fee pool 9:1 by weighted
///         balance. When the tiers hold equal float that is a clean 90/10 to the
///         poor; it tilts further to the poor as they hold more, and below 90% if
///         default wallets hold more float. The number is emergent, not fixed.
///
///         Mechanically this is the base accumulator with a weighted denominator:
///         {eligibleSupply} is `9·(POOR float) + 1·(default float)` and each
///         wallet's {rewardShares} is `weight · balance`. Accrual stays O(1) — no
///         holder loop — because the weighting lives entirely in those two
///         quantities.
///
///         ## Caps
///
///         The cap is a recipient balance cap checked on EVERY transfer — buys,
///         wallet-to-wallet, everything — so there is no router or UI path around
///         it. Selling is never restricted: the pool is exempt, and a demoted
///         wallet can always exit (it just can't grow back above its cap). The
///         launch infrastructure (pad, pool, NPM, locker, DEAD) is exempt via the
///         anti-snipe exempt set and earns nothing. The creator is NOT exempt: in
///         this mode even the dev is capped and earns only at its tier weight.
///
///         ## Tier changes are settled atomically by the keeper
///
///         A wallet's weight is stored ({isPoorTier}), not read live, so the
///         denominator it was added to always matches the one it is removed from.
///         Only {syncTier} — callable by the registry owner (the keeper) — moves a
///         wallet between weights, and it settles first so the change is exact:
///
///         - promotion (default → POOR): settles at 1x, then re-weights the
///           wallet's float from 1x to 9x from this point onward. The window it
///           spent at 1x is paid at 1x — never retroactively boosted.
///         - demotion (POOR → default): settles at 9x first — it keeps everything
///           it earned while POOR — then drops back to 1x.
///
///         The keeper can only change a wallet's cap and reward weight. It can
///         never move tokens, block a sell, freeze a balance, or mint.
contract PotatoPoorToken is PotatoRewardToken {
    /// @notice The tier source. Read on every non-exempt transfer (one
    ///         `tierOf` staticcall, ~2.6k gas) for the cap — caps are always current.
    IPoorRegistry public immutable poorRegistry;

    /// @notice account => currently weighted as POOR (9x) rather than default (1x).
    ///         Stored, not derived from {poorRegistry} live, so the weighted
    ///         {eligibleSupply} can never be corrupted by a tier that flips
    ///         between an account's add and remove. Only {syncTier} changes it.
    mapping(address => bool) public isPoorTier;

    /// @notice Reward weights per tier. POOR balances accrue 9x default balances,
    ///         so the two tiers split holder fees 9:1 by weighted float.
    uint256 internal constant DEFAULT_WEIGHT = 1;
    uint256 internal constant POOR_WEIGHT = 9;

    /// @notice Buy caps as a share of total supply, in bps.
    uint256 internal constant DEFAULT_CAP_BPS = 100; // 1%
    uint256 internal constant POOR_CAP_BPS = 250; // 2.5%

    event TierSynced(address indexed account, bool poor, uint256 balance);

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

    /// @notice The reward weight `account` currently accrues at: 0 for exempt
    ///         infrastructure, 9 for POOR, 1 for default wallets.
    function rewardWeight(address account) public view returns (uint256) {
        return _weight(account);
    }

    /// @notice Syncs an account's reward weight (and, implicitly, everything it
    ///         earns from here on) to its registry tier. Keeper-only (the registry
    ///         owner). Idempotent.
    function syncTier(address account) external {
        if (msg.sender != poorRegistry.owner()) revert OnlyKeeper();

        _accrue();
        // Crystallize what `account` earned at its CURRENT weight before it moves.
        _settle(account);

        bool poor = poorRegistry.tierOf(account) == 1; // POOR
        if (isPoorTier[account] == poor) return;

        // Re-weight the wallet's float in the denominator: default (1x) <-> POOR
        // (9x). Exempt or zero-balance wallets contribute nothing, so there is
        // nothing to move; the flag still flips so a later buy weights correctly.
        if (!rewardExcluded[account]) {
            uint256 bal = balanceOf(account);
            if (bal != 0) {
                uint256 delta = (POOR_WEIGHT - DEFAULT_WEIGHT) * bal; // 8 * bal
                if (poor) {
                    eligibleSupply += delta;
                } else {
                    eligibleSupply -= delta;
                }
            }
        }

        isPoorTier[account] = poor;
        // _settle above marked the debt current for any non-exempt wallet; set it
        // explicitly so future accrual starts clean at the new weight regardless.
        rewardDebtX128[account] = rewardPerShareX128;
        emit TierSynced(account, poor, balanceOf(account));
    }

    /// @dev The wallet's reward weight: infrastructure earns nothing, POOR earns
    ///      9x, default earns 1x. Uses the STORED tier, never a live registry
    ///      read, so it is identical at add-time and remove-time.
    function _weight(address account) internal view returns (uint256) {
        if (rewardExcluded[account]) return 0;
        return isPoorTier[account] ? POOR_WEIGHT : DEFAULT_WEIGHT;
    }

    /// @dev Weighted reward shares: `weight · balance`. This is what the base
    ///      accumulator multiplies by per-share growth, and what {eligibleSupply}
    ///      sums, so POOR balances accrue 9x without any holder loop.
    function _rewardShares(address account) internal view override returns (uint256) {
        return _weight(account) * balanceOf(account);
    }

    /// @dev Keeps the WEIGHTED {eligibleSupply} exact as tokens move. `value`
    ///      tokens leave `from` (−weight(from)·value shares) and join `to`
    ///      (+weight(to)·value shares); the net is applied here. Same-weight moves
    ///      (incl. both-exempt mints/burns) net to zero. {syncTier} handles the
    ///      orthogonal case where a wallet's weight itself changes.
    function _syncEligibleSupply(address from, address to, uint256 value) internal override {
        uint256 wFrom = _weight(from);
        uint256 wTo = _weight(to);
        if (wFrom == wTo) return;
        if (wTo > wFrom) {
            eligibleSupply += (wTo - wFrom) * value;
        } else {
            eligibleSupply -= (wFrom - wTo) * value;
        }
    }

    /// @dev Runs the reward accrual + anti-snipe cap (super), then the tier cap on
    ///      the recipient's post-move balance. The exempt check comes FIRST so the
    ///      genesis mint to the pad (exempt) never touches the registry immutable
    ///      before it is initialized.
    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (to != address(0) && !antiSnipeExempt[to]) {
            uint256 cap = capFor(to);
            if (balanceOf(to) > cap) revert PoorCapExceeded(to, cap);
        }
    }
}
