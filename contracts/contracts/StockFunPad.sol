// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotatoCurvePad} from "./PotatoCurvePad.sol";
import {PotatoFeeLocker} from "./PotatoFeeLocker.sol";
import {StockFunFeeLocker} from "./StockFunFeeLocker.sol";
import {IUniswapV3Factory, INonfungiblePositionManager, IWETH9} from "./interfaces/IUniswapV3.sol";
import {IPoorRegistry} from "./interfaces/IPoorRegistry.sol";
import {PotatoTokenFactory} from "./PotatoTokenFactory.sol";
import {PotatoPoorTokenFactory} from "./PotatoPoorTokenFactory.sol";

/// @title StockFunPad — the stock.fun launchpad, on HyperSwap V3 (HyperEVM, chain 999).
///
/// @notice {PotatoCurvePad} unchanged in every respect that matters, plus the one
///         entry point HyperSwap renamed. Everything else about this venue is
///         genuinely Uniswap V3 and was verified on-chain rather than assumed —
///         see `scripts/preflight-stockfun.ts`, which re-proves all of it and
///         refuses to let a deploy proceed if any of it has moved:
///
///         - the factory is keyed by `fee` (uint24), not by tick spacing; its
///           `tickSpacingToFee` does not exist. This is NOT Slipstream, and none
///           of the reasoning behind {HigherCurvePad} applies here.
///         - the canonical fee tiers are present and unedited, so the 1% tier is
///           spacing **200** — the Uniswap number. On up. that same 200 means
///           0.3%, which is the mistake {HigherCurvePad} exists to prevent.
///         - `slot0()` returns the Uniswap seven fields, and `positions()` twelve.
///
///         ## The one real difference: the callback is renamed
///
///         HyperSwap's pools call **`hyperswapV3SwapCallback`** (selector
///         0xfa85398b). `uniswapV3SwapCallback` (0xfa461e33) appears nowhere in
///         the deployed pool bytecode. The same is true of the mint callback.
///
///         That is a nasty failure mode because nothing catches it early: a pad
///         exposing only the Uniswap name compiles, deploys, verifies, and then
///         reverts the first time it swaps, because the pool calls a function the
///         pad does not have. The pad's own tests pass against a Uniswap fork.
///
///         Only the SWAP callback matters here. The pad opens its position
///         through the position manager, and the NPM implements the mint callback
///         itself, so that path is already insulated. The direct `pool.swap()` in
///         the dev buy is the one place the pad talks to a pool itself.
///
///         Both names are routed into the same {_handleSwapCallback}, which is
///         guarded on the pool the pad is currently mid-swap with. A second entry
///         point onto a guarded body is a second door into a locked room, not a
///         second lock: an outside caller reaches `UnexpectedCallback` through
///         either name.
///
///         ## Deploying this requires big blocks
///
///         Creating a pool costs ~4.62M gas. HyperEVM small blocks cap at 3M, so
///         a launch CANNOT be included in one. Big blocks hold 30M but arrive
///         only every 61 blocks (~60s), and eligibility is a per-address HyperCore
///         flag (`eth_usingBigBlocks`), set by the L1 action
///         `{"type":"evmUserModify","usingBigBlocks":true}` — an EVM transaction
///         cannot request it. Any address that launches here must have it set
///         first, or its transaction is simply never includable.
contract StockFunPad is PotatoCurvePad {
    constructor(
        address treasury_,
        uint256 startFdvWei_,
        uint256 bondFdvWei_,
        uint256 antiSnipeBlocks_,
        IUniswapV3Factory v3Factory_,
        INonfungiblePositionManager positionManager_,
        IWETH9 weth_,
        address owner_,
        string[] memory initialBannedWords_,
        IPoorRegistry poorRegistry_,
        PotatoTokenFactory tokenFactory_,
        PotatoPoorTokenFactory poorTokenFactory_
    )
        PotatoCurvePad(
            treasury_,
            startFdvWei_,
            bondFdvWei_,
            antiSnipeBlocks_,
            v3Factory_,
            positionManager_,
            weth_,
            owner_,
            initialBannedWords_,
            poorRegistry_,
            tokenFactory_,
            poorTokenFactory_
        )
    {}

    /// @inheritdoc PotatoCurvePad
    /// @dev Brand only. The locker is what a buyer opens to verify the liquidity
    ///      is locked, so it should not introduce itself as another product.
    function _deployLocker(
        INonfungiblePositionManager positionManager_,
        IWETH9 weth_,
        address treasury_
    ) internal override returns (PotatoFeeLocker) {
        return new StockFunFeeLocker(positionManager_, weth_, treasury_);
    }

    /// @notice HyperSwap's swap callback. Identical in effect to the inherited
    ///         `uniswapV3SwapCallback`; only the name the pool calls differs.
    /// @dev Not an override — the parent's is a different selector, and both are
    ///      kept so this same pad works unmodified against either venue.
    function hyperswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data)
        external
    {
        _handleSwapCallback(amount0Delta, amount1Delta, data);
    }
}
