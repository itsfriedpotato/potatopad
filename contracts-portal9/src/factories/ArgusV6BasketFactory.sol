// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IArgusV6BasketFactory} from "../interfaces/IArgusV6Baskets.sol";
import {IArgusV6QuoteRegistry} from "../interfaces/IArgusV6QuoteRegistry.sol";
import {ArgusV6Basket} from "../ArgusV6Basket.sol";
import {ArgusV6SafeOwned} from "../base/ArgusV6SafeOwned.sol";

/// @title ArgusV6BasketFactory - Safe-only basket creation and admission (PRD §6.16, R-BSK-2; BSK-1: Safe-created only)
/// @notice `create` validates the shape (2..MAX_CONSTITUENTS, no duplicate, no nested basket, unit amounts in (0, 2^96)),
///         runs a TEST TRANSFER of each constituent (Safe -> factory -> Safe, both legs must move exactly the amount
///         asked: a fee-on-transfer constituent fails it), deploys the basket and admits it to the QuoteRegistry as
///         `kind = BASKET` with its composition hash. The registry checks the rest (each constituent an admitted,
///         unrevoked `TOKEN` quote with a live price, R-BSK-2 / R-BSK-3).
///         `isBasket` is true for EVERY basket this factory ever created (v2.13 Q-D2); there is no way to un-create.
/// @dev The Safe approves the factory for `unitAmounts[i]` of each constituent before `create`; all of it comes back
///      in the same call. A rebasing constituent is not detectable by one transfer: the registry's admission refuses
///      `FLAG_REBASING` quotes (R-QR-6) and the basket's mint re-checks its backing against live balances.
contract ArgusV6BasketFactory is IArgusV6BasketFactory, ArgusV6SafeOwned {
    using SafeERC20 for IERC20;

    /// @notice R-BSK-1 / BSK-3 engineering cap, set in P2b from measured gas (report: constituent cap table). The Safe
    ///         chooses freely below it.
    uint256 public constant MAX_CONSTITUENTS = 3;
    uint256 public constant MIN_CONSTITUENTS = 2;

    // forge-lint: disable-next-line(screaming-snake-case-immutable)
    IArgusV6QuoteRegistry public immutable quoteRegistry;

    mapping(address addr => bool) public isBasket;
    address[] internal _baskets;

    constructor(address safe_, IArgusV6QuoteRegistry quoteRegistry_) ArgusV6SafeOwned(safe_) {
        if (address(quoteRegistry_) == address(0)) revert ZeroAddress();
        quoteRegistry = quoteRegistry_;
    }

    function create(address[] calldata cs, uint256[] calldata us, string calldata name, string calldata symbol)
        external
        onlySafe
        returns (address basket)
    {
        uint256 n = cs.length;
        if (n < MIN_CONSTITUENTS || n > MAX_CONSTITUENTS) revert BadConstituentCount(n);
        if (us.length != n) revert LengthMismatch();
        for (uint256 i; i < n; ++i) {
            address c = cs[i];
            if (c == address(0)) revert ZeroAddress();
            if (us[i] == 0) revert ZeroUnitAmount(c);
            if (us[i] > type(uint96).max) revert UnitAmountTooLarge(c);
            if (isBasket[c]) revert NestedBasket(c);
            for (uint256 j; j < i; ++j) {
                if (cs[j] == c) revert DuplicateConstituent(c);
            }
        }
        for (uint256 i; i < n; ++i) {
            _testTransfer(cs[i], us[i]);
        }
        basket = address(new ArgusV6Basket(cs, us, name, symbol));
        isBasket[basket] = true;
        _baskets.push(basket);
        quoteRegistry.admitBasket(basket);
        emit BasketCreated(basket, cs, us, ArgusV6Basket(basket).compositionHash(), name, symbol);
    }

    function basketCount() external view returns (uint256) {
        return _baskets.length;
    }

    function basketAt(uint256 i) external view returns (address) {
        return _baskets[i];
    }

    /// @dev R-BSK-2: Safe -> factory, then factory -> Safe, each leg measured by balance delta.
    function _testTransfer(address c, uint256 amount) internal {
        IERC20 t = IERC20(c);
        uint256 before = t.balanceOf(address(this));
        t.safeTransferFrom(msg.sender, address(this), amount);
        if (t.balanceOf(address(this)) - before != amount) revert TransferTestFailed(c);
        uint256 safeBefore = t.balanceOf(msg.sender);
        t.safeTransfer(msg.sender, amount);
        if (t.balanceOf(address(this)) != before || t.balanceOf(msg.sender) - safeBefore != amount) {
            revert TransferTestFailed(c);
        }
    }
}
