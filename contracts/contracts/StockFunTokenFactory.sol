// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotatoTokenFactory} from "./PotatoTokenFactory.sol";
import {PotatoToken} from "./PotatoToken.sol";
import {StockFunToken} from "./StockFunToken.sol";

/// @title StockFunTokenFactory — deploys stock.fun launches.
///
/// @notice {PotatoTokenFactory} with one substitution: a rewards launch deploys
///         {StockFunToken} rather than {PotatoRewardToken}, so holders are paid
///         in the reflected asset instead of the fee currency.
///
///         The reflected asset and its router are fixed HERE rather than passed
///         per launch. Two reasons. The pad predicts a token's address from this
///         factory's initcode before it commits, so anything in that initcode
///         must be knowable to the pad — and more importantly, a per-launch
///         router would let a creator point their token's payout swap at a
///         contract of their own choosing, which is a rug with extra steps.
///
///         A plain (non-reward) launch is untouched and still deploys
///         {PotatoToken}.
contract StockFunTokenFactory is PotatoTokenFactory {
    /// @notice What holders of a rewards launch get paid in — wNVDAx and friends.
    address public immutable reflected;

    /// @notice The router that can trade {reflected}. Deliberately NOT assumed to
    ///         be the venue this pad launches into: wNVDAx has no HyperSwap pool
    ///         at any fee tier, and trades on Kittenswap (Algebra) instead.
    address public immutable reflectedRouter;

    constructor(
        address pad_,
        address positionManager_,
        address locker_,
        address weth_,
        uint256 totalSupply_,
        uint256 maxWallet_,
        uint256 antiSnipeBlocks_,
        address reflected_,
        address reflectedRouter_
    )
        PotatoTokenFactory(
            pad_, positionManager_, locker_, weth_, totalSupply_, maxWallet_, antiSnipeBlocks_
        )
    {
        reflected = reflected_;
        reflectedRouter = reflectedRouter_;
    }

    /// @inheritdoc PotatoTokenFactory
    function _initCode(string calldata name, string calldata symbol, bool isReward)
        internal
        view
        override
        returns (bytes memory)
    {
        if (isReward) {
            return abi.encodePacked(
                type(StockFunToken).creationCode,
                abi.encode(
                    name,
                    symbol,
                    totalSupply,
                    pad,
                    positionManager,
                    locker,
                    maxWallet,
                    antiSnipeBlocks,
                    weth,
                    reflected,
                    reflectedRouter
                )
            );
        }
        return abi.encodePacked(
            type(PotatoToken).creationCode,
            abi.encode(
                name, symbol, totalSupply, pad, positionManager, locker, maxWallet, antiSnipeBlocks
            )
        );
    }
}
