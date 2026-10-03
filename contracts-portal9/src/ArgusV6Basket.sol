// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IArgusV6Basket} from "./interfaces/IArgusV6Baskets.sol";

/// @title ArgusV6Basket - fixed-quantity, fully collateralised basket token (PRD §6.16, R-BSK-1; BSK-2 decided v2.14)
/// @notice Each 1e18 basket is backed by exactly `unitAmounts[i]` raw units of each constituent, fixed at creation. Mint
///         pulls `unitAmounts * amount / 1e18` of each, rounded UP; redeem returns it, rounded DOWN. No oracle, no
///         rebalancing, no owner, no fee, no pause, no upgrade. Supply = mints - redeems.
///         Backing invariant (I-14): `balanceOf(constituent_i) >= unitAmounts_i * totalSupply / 1e18`. Every mint
///         re-checks it against the live balances, so a constituent that starts charging a fee on transfer in (or
///         rebases down) makes mint revert rather than under-back the supply.
///         R-BSK-7: if a constituent's issuer blocklists this contract, mint and redeem freeze; trading the basket
///         itself (and launch pools quoted in it) continues.
/// @dev Constituents and unit amounts are code immutables (no storage reads on mint / redeem / pricing). The contract
///      holds up to `MAX_SLOTS` = 4; the line's engineering cap (`ArgusV6BasketFactory.MAX_CONSTITUENTS`) is enforced
///      by the only deployer, the factory. Four slots exist so P2b could measure the 4-constituent case on the real
///      contract (report: constituent cap table).
contract ArgusV6Basket is IArgusV6Basket, ERC20, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint256 public constant MAX_SLOTS = 4;
    uint256 internal constant ONE = 1e18;

    // forge-lint: disable-start(screaming-snake-case-immutable)
    address public immutable factory;
    uint256 public immutable constituentCount;
    bytes32 public immutable compositionHash;
    address internal immutable _c0;
    address internal immutable _c1;
    address internal immutable _c2;
    address internal immutable _c3;
    uint256 internal immutable _u0;
    uint256 internal immutable _u1;
    uint256 internal immutable _u2;
    uint256 internal immutable _u3;
    // forge-lint: disable-end(screaming-snake-case-immutable)

    /// @dev The factory validates the composition (R-BSK-2); this only refuses a shape it cannot hold.
    constructor(address[] memory cs, uint256[] memory us, string memory name_, string memory symbol_)
        ERC20(name_, symbol_)
    {
        uint256 n = cs.length;
        if (n < 2 || n > MAX_SLOTS || us.length != n) revert BadComposition();
        for (uint256 i; i < n; ++i) {
            if (cs[i] == address(0) || us[i] == 0) revert BadComposition();
        }
        factory = msg.sender;
        constituentCount = n;
        compositionHash = keccak256(abi.encode(cs, us));
        _c0 = cs[0];
        _c1 = cs[1];
        _c2 = n > 2 ? cs[2] : address(0);
        _c3 = n > 3 ? cs[3] : address(0);
        _u0 = us[0];
        _u1 = us[1];
        _u2 = n > 2 ? us[2] : 0;
        _u3 = n > 3 ? us[3] : 0;
    }

    // ================================================================ views
    function constituents() public view returns (address[] memory cs) {
        uint256 n = constituentCount;
        cs = new address[](n);
        for (uint256 i; i < n; ++i) {
            (cs[i],) = _part(i);
        }
    }

    function unitAmounts() public view returns (uint256[] memory us) {
        uint256 n = constituentCount;
        us = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            (, us[i]) = _part(i);
        }
    }

    function amountsFor(uint256 amount, bool roundUp) external view returns (uint256[] memory out) {
        uint256 n = constituentCount;
        out = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            (, uint256 u) = _part(i);
            out[i] = Math.mulDiv(u, amount, ONE, roundUp ? Math.Rounding.Ceil : Math.Rounding.Floor);
        }
    }

    // ================================================================ mint / redeem (R-BSK-1)
    /// @notice Permissionless. Pulls `ceil(unitAmounts_i * amount / 1e18)` of each constituent from `msg.sender`, then
    ///         checks the backing invariant against the live balances, then mints `amount` to `to`.
    function mint(uint256 amount, address to) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 n = constituentCount;
        uint256 supplyAfter = totalSupply() + amount;
        for (uint256 i; i < n; ++i) {
            (address c, uint256 u) = _part(i);
            IERC20(c).safeTransferFrom(msg.sender, address(this), Math.mulDiv(u, amount, ONE, Math.Rounding.Ceil));
            if (IERC20(c).balanceOf(address(this)) < Math.mulDiv(u, supplyAfter, ONE)) revert Undercollateralised(c);
        }
        _mint(to, amount);
        emit Minted(msg.sender, to, amount);
    }

    /// @notice Permissionless. Burns `amount` from `msg.sender` first, then sends `floor(unitAmounts_i * amount / 1e18)`
    ///         of each constituent to `to`. All or nothing: one constituent that cannot be sent reverts the redeem.
    function redeem(uint256 amount, address to) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        _burn(msg.sender, amount);
        uint256 n = constituentCount;
        for (uint256 i; i < n; ++i) {
            (address c, uint256 u) = _part(i);
            uint256 out = Math.mulDiv(u, amount, ONE);
            if (out != 0) IERC20(c).safeTransfer(to, out);
        }
        emit Redeemed(msg.sender, to, amount);
    }

    function _part(uint256 i) internal view returns (address, uint256) {
        if (i == 0) return (_c0, _u0);
        if (i == 1) return (_c1, _u1);
        if (i == 2) return (_c2, _u2);
        return (_c3, _u3);
    }
}
