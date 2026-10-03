// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title Basket quotes: ArgusV6Basket, ArgusV6BasketFactory, ArgusV6Zap (PRD §4.1, §6.16)
/// @notice Three interfaces in one file; they share §6.16. Phase P2b (§12; R-BSK-9 SHOULD: own phase and own audit
///         scope item). OPEN: BSK-2 fixed quantities vs rebalanced (fixed recommended; revisit when P2b starts,
///         §0 item 14) - the declarations below follow the recommended fixed-quantity design and change if BSK-2
///         goes the other way. Constituent count needs an engineering cap from measured gas (R-BSK-1 gas note).

/// @notice Fixed-quantity, fully collateralised basket ERC-20, 18 decimals (R-BSK-1). Permissionless,
///         `nonReentrant`, no fees, no owner, no pause, no upgrade. Invariant:
///         `balanceOf(constituent_i) >= unitAmounts_i * totalSupply / 1e18` (I-14).
interface IArgusV6Basket is IERC20 {
    function constituents() external view returns (address[] memory);
    /// @notice Per 1e18 basket, immutable.
    function unitAmounts() external view returns (uint256[] memory);
    /// @notice Pulls `unitAmounts * amount / 1e18` of each constituent, rounded UP.
    function mint(uint256 amount, address to) external;
    /// @notice Returns exactly that, rounded DOWN.
    function redeem(uint256 amount, address to) external;
}

/// @notice Safe-only creation from admitted TOKEN quotes with live price sources; no fee-on-transfer or rebasing
///         constituent (checked by a test transfer). The basket is then admitted as `kind = BASKET` (R-BSK-2).
///         Safe-created only (BSK-1 decided).
interface IArgusV6BasketFactory {
    function create(address[] calldata constituents, uint256[] calldata unitAmounts, string calldata name, string calldata symbol)
        external
        returns (address basket);

    /// @notice v2.13 (Q-D2, R-POR-8): true for EVERY basket this factory ever created, admitted or not. The Portal's
    ///         `isReserved` calls it; P2b implements it.
    function isBasket(address addr) external view returns (bool);
}

/// @notice Buy or sell a basket-quoted launch with USDC or any constituent in one tx (R-BSK-5). Stateless; custody
///         only within one tx; per-leg `minOut`, a `deadline`, refund of every leftover; no approvals held between
///         transactions; no Argus fee.
/// @dev Not yet named by the PRD: the buy and sell entry points and the Safe's whitelisted-pool setter (§7) - P2b.
interface IArgusV6Zap {}
