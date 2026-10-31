// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Currency} from "v4-core/types/Currency.sol";
import {IArgusV6PriceReader} from "../../src/interfaces/IArgusV6PriceReader.sol";
import {PriceRead, PricePoolSpec} from "../../src/types/ArgusV6Types.sol";

/// @title ProtoSafePriceFeed - TEST-ONLY PROTOTYPE (run D1, model M1). NOT AUDITED. NOT FOR DEPLOYMENT.
/// @notice The venue of kind "SAFE_SET_PRICE": the Safe writes a USD price per whole asset (1e18) with an expiry, as
///         Portals 7 and 8 took a Safe-set quote price. `counter` is the USD quote the registry will check (USDC).
contract ProtoSafePriceFeed {
    struct Price {
        uint192 price;
        uint64 validUntil; // unix seconds; the reader refuses after it
    }

    address public immutable safe;
    address public immutable counter;
    mapping(address asset => Price) public prices;

    error NotSafe();

    event PriceSet(address indexed asset, uint256 oldPrice, uint256 price, uint64 validUntil);

    constructor(address safe_, address counter_) {
        safe = safe_;
        counter = counter_;
    }

    function setPrice(address asset, uint192 price, uint64 validUntil) external {
        if (msg.sender != safe) revert NotSafe();
        emit PriceSet(asset, prices[asset].price, price, validUntil);
        prices[asset] = Price(price, validUntil);
    }
}

/// @title ProtoSafePriceReader - TEST-ONLY PROTOTYPE (run D1, model M1). NOT AUDITED. NOT FOR DEPLOYMENT.
/// @notice Spec shape: `factory` = the feed (the venue), `pool` = the asset, `v4Key` zero, `twapWindow` 0,
///         `minLiquidity` > 0 (the registry requires it; ignored). `confirm` returns the feed as `pool`, the asset as
///         `poolId`, and (asset, counter) sorted as the "pool's" currencies. `read` returns the stored price while it
///         is unexpired and non-zero, else reverts (the registry's "can't price").
contract ProtoSafePriceReader is IArgusV6PriceReader {
    bytes32 public constant KIND = "SAFE_SET_PRICE";

    error Expired(uint64 validUntil);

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
        (uint192 p, uint64 until) = ProtoSafePriceFeed(factory).prices(s.pool);
        // forge-lint: disable-next-line(block-timestamp) -- an expiry of hours or days: seconds of skew are immaterial
        if (p == 0 || until < block.timestamp) revert PoolNotConfirmed();
        address c = ProtoSafePriceFeed(factory).counter();
        (token0, token1) = s.pool < c ? (s.pool, c) : (c, s.pool);
        return (factory, bytes32(uint256(uint160(s.pool))), token0, token1);
    }

    function read(PriceRead calldata r) external view returns (uint256 price) {
        (uint192 p, uint64 until) = ProtoSafePriceFeed(r.pool).prices(address(uint160(uint256(r.poolId))));
        // forge-lint: disable-next-line(block-timestamp) -- as above
        if (block.timestamp > until) revert Expired(until);
        if (p == 0) revert NoPrice();
        return p;
    }
}
