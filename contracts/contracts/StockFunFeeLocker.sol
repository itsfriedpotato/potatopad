// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotatoFeeLocker} from "./PotatoFeeLocker.sol";
import {INonfungiblePositionManager, IWETH9} from "./interfaces/IUniswapV3.sol";

/// @title StockFunFeeLocker — where a stock.fun launch's liquidity lives, forever.
///
/// @notice {PotatoFeeLocker} with an empty body. Brand only, and deliberately so.
///
///         This is the contract a buyer opens when they want to check that the
///         liquidity really is locked, so its name is one of the few things
///         standing between a launch and a stranger's trust. A verified name is
///         permanent on the explorer; a stock.fun coin whose locker calls itself
///         "PotatoFeeLocker" reads as though it was launched somewhere else.
///
///         Forking the base was rejected. The locker is the most
///         security-critical contract in the system and the most exercised in
///         production — duplicating it to change a string would put a second
///         copy in circulation that could drift from the audited one. A subclass
///         with an empty body cannot drift, and inherits every guarantee
///         unchanged: no withdraw, no rescue, no sweep, no path of any kind that
///         moves the principal.
contract StockFunFeeLocker is PotatoFeeLocker {
    constructor(INonfungiblePositionManager positionManager_, IWETH9 weth_, address treasury_)
        PotatoFeeLocker(positionManager_, weth_, treasury_)
    {}
}
