// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Currency} from "v4-core/types/Currency.sol";
import {IArgusV6PriceReader} from "argus-v6/interfaces/IArgusV6PriceReader.sol";
import {PriceRead, PricePoolSpec} from "argus-v6/types/ArgusV6Types.sol";
import {ArgusV6SafePriceFeed} from "./ArgusV6SafePriceFeed.sol";

/// @title ArgusV6SafePriceReader - the reader of kind "SAFE_SET_PRICE" (add-on, run D2, model M1)
/// @notice THE SPEC. `factory` = the feed (the venue), `pool` = the asset, `v4Key` all zero, `twapWindow` 0, and
///         `minLiquidity` > 0, which the registry requires and this reader ignores (a Safe price has no liquidity).
///
///         `confirm` returns (feed, bytes32(asset), sorted(asset, USDC)). The pool id carries the asset because the
///         registry's `PriceRead` has no quote address: (feed, id) is all `read` receives, so an id of 0 could not say
///         which asset to price. It refuses a price that is unset or expired.
///
///         WHAT THE REGISTRY'S OTHER CHECKS THEN DO WITH IT:
///         - `_validatePool`: the venue must be approved and the kind registered; `minLiquidity` must be > 0; the
///           empty key passes the hook and id checks. The quote must be `token0` or `token1`, which holds only for the
///           asset named in the spec; the other must be an admitted USD quote, which is USDC by construction. So the
///           sorted pair is a statement about this feed, not about any real pool: no market is checked.
///         - `quoteIsToken0` and `usdDecimals` are stored and passed to `read`, which ignores them with the quote's
///           decimals: the feed's price is already USD 1e18 per whole token.
///         - `setPricePools`: `currentPriceOnly` is false, so this may be the primary and may price alone (one pool,
///           band 0). In a two- or three-pool route, the registry's band and median apply to it as to any TWAP.
///           `priceSourceHash` changes, so a launch that signed the old terms must re-preview, and the shared bond
///           price is cleared.
///         - Portal path (`priceUsd`): an expired price reverts here, so the pool is left out, and if it is alone the
///           quote does not price (`ok` false, `PriceUnavailable` for new launches).
///         - Bond path (`bondPriceUsd`, `refreshBondPrice`): each successful read writes the shared bond price, stamped
///           with the block. A swap that accepts a stored price of up to `maxAge` blocks gets it WITHOUT calling this
///           reader, so a stored price can outlive the feed's expiry, or a `clearPrice`, by up to that age. A failed
///           read writes nothing, and existing launches keep trading.
///         - `setPrice` does not touch the registry: the Portal path sees a new price at once; the bond path sees it at
///           its next refresh.
contract ArgusV6SafePriceReader is IArgusV6PriceReader {
    bytes32 public constant KIND = "SAFE_SET_PRICE";

    error Expired(uint64 expiry);

    function venueKind() external pure returns (bytes32) {
        return KIND;
    }

    function currentPriceOnly() external pure returns (bool) {
        return false;
    }

    function confirm(address factory, PricePoolSpec calldata s)
        external
        view
        returns (address pool, bytes32 poolId, address token0, address token1)
    {
        if (
            s.pool == address(0) || s.twapWindow != 0 || Currency.unwrap(s.v4Key.currency0) != address(0)
                || Currency.unwrap(s.v4Key.currency1) != address(0) || s.v4Key.fee != 0 || s.v4Key.tickSpacing != 0
                || address(s.v4Key.hooks) != address(0)
        ) revert BadPoolSpec();
        ArgusV6SafePriceFeed feed = ArgusV6SafePriceFeed(factory);
        (uint192 p, uint64 expiry) = feed.priceOf(s.pool);
        // forge-lint: disable-next-line(block-timestamp) -- an expiry of hours or days: seconds of skew are immaterial
        if (p == 0 || block.timestamp > expiry) revert PoolNotConfirmed();
        address usdc = feed.usdc();
        (token0, token1) = s.pool < usdc ? (s.pool, usdc) : (usdc, s.pool);
        return (factory, bytes32(uint256(uint160(s.pool))), token0, token1);
    }

    function read(PriceRead calldata r) external view returns (uint256 price) {
        if (r.twapWindow != 0) revert BadWindow();
        (uint192 p, uint64 expiry) = ArgusV6SafePriceFeed(r.pool).priceOf(address(uint160(uint256(r.poolId))));
        if (p == 0) revert NoPrice();
        // forge-lint: disable-next-line(block-timestamp) -- as above
        if (block.timestamp > expiry) revert Expired(expiry);
        return p;
    }
}
