// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotatoFeeLocker} from "./PotatoFeeLocker.sol";
import {INonfungiblePositionManager, IWETH9} from "./interfaces/IUniswapV3.sol";

/// @title HigherFeeLocker — the LP lock and fee splitter for higher.fm.
/// @notice {PotatoFeeLocker} under this product's name. Empty body: the
///         constructor forwards its arguments and the contract adds nothing else,
///         so every guarantee the base makes about locked principal, the fee
///         split, and the never-revert payout invariants is inherited exactly.
///
///         Same reasoning as {HigherToken}. This contract is user-visible in the
///         way that matters most: it is the address that holds a launch's entire
///         liquidity position and can never give it back, so it is precisely the
///         contract a careful buyer opens on the explorer before deciding whether
///         a coin is safe. Having it identify as another product's contract
///         invites exactly the doubt it exists to remove.
///
///         Forking the base was rejected for the same reason as with the token:
///         it is the custody contract, a second copy is the last place drift
///         should be possible, and a subclass with no body cannot drift.
///
///         NOTE the position manager is typed against the UNISWAP interface here,
///         as in the base. That is deliberate and safe: Slipstream leaves
///         `collect` byte-identical and keeps `positions` at the same 12-field
///         shape with `tickSpacing` occupying the slot Uniswap uses for `fee`, a
///         field the locker never reads. See {HigherCurvePad}'s constructor.
contract HigherFeeLocker is PotatoFeeLocker {
    constructor(INonfungiblePositionManager positionManager_, IWETH9 weth_, address treasury_)
        PotatoFeeLocker(positionManager_, weth_, treasury_)
    {}
}
