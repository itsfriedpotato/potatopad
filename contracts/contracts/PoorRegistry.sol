// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title PoorRegistry — wallet tiers for "Give the Poor Mode".
/// @notice Maps wallets to their tier: 0 = NONE (restricted), 1 = POOR
///         (earned: established wallet, weak trading PnL). Tiers are written
///         ONLY by the keeper (an off-chain classifier that watches the whole
///         chain and scores wallets). The formula lives off-chain; this
///         contract is just the tiny, instant source of truth that
///         {PotatoPoorToken} reads on every transfer.
///
///         Nothing here can move tokens, block sells, or freeze balances — the
///         only thing a tier changes is a token's per-wallet balance cap and
///         its holder-fee eligibility, both enforced by the token itself.
contract PoorRegistry is Ownable {
    /// @notice tier values used across the system.
    uint8 public constant NONE = 0;
    uint8 public constant POOR = 1;

    /// @notice account => tier (0 default, 1 = POOR).
    mapping(address => uint8) public tierOf;

    event TierSet(address indexed account, uint8 tier);

    error LengthMismatch();

    /// @param keeper the off-chain classifier's EOA — the only tier writer.
    constructor(address keeper) Ownable(keeper) {}

    /// @notice Batch-set tiers. Batched because tier changes per keeper tick
    ///         are rare (a wallet's tier flips only when its history crosses
    ///         the formula's thresholds).
    function setTiers(address[] calldata accounts, uint8[] calldata tiers) external onlyOwner {
        if (accounts.length != tiers.length) revert LengthMismatch();
        for (uint256 i; i < accounts.length; ++i) {
            tierOf[accounts[i]] = tiers[i];
            emit TierSet(accounts[i], tiers[i]);
        }
    }
}
