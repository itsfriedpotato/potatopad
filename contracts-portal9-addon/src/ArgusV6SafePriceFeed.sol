// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6SafeOwned} from "argus-v6/base/ArgusV6SafeOwned.sol";

/// @title ArgusV6SafePriceFeed - a Safe-set USD price with an expiry (add-on, run D2, model M1)
/// @notice The price VENUE of kind "SAFE_SET_PRICE", the Portal 7/8-like mode. For Argus-launched tokens at first, and a
///         stopgap for any asset whose v4 pool is thin. It has no market input to manipulate; the risk is the Safe's own
///         (a stale or mistyped price, a compromised quorum), the same trust the Safe holds over every route.
/// @dev Safe-owned: immutable Safe, no transfer, no proxy, no upgrade. `maxExpirySpan` is a constructor value.
contract ArgusV6SafePriceFeed is ArgusV6SafeOwned {
    /// @notice A change above this (5,000 bps = 50% of the baseline, either way) needs the override flag: a typo of a
    ///         digit is refused unless the signers said they meant it. The baseline is the last price set, expired or
    ///         cleared or not: `clearPrice` does not delete it (round 8 C2), so only an asset's very first price has no
    ///         limit. Without the flag the baseline changes at most once per block (a second, different price in the
    ///         same block is refused), so one Safe transaction, a batch included, moves the price at most 50%.
    ///         Separate transactions can still compound 50% steps; each is signed on its own and recorded on chain.
    uint256 public constant MAX_CHANGE_BPS = 5_000;

    struct Price {
        uint192 price; // USD per whole asset, 1e18; the bond path cannot store more than 192 bits (R-QR-7)
        uint64 expiry; // unix seconds; the reader prices up to and including this second
    }

    struct Baseline {
        uint192 price; // the last price set (0 = none ever); `clearPrice` leaves it
        uint64 blockNumber; // the block it was set in
    }

    address public immutable usdc;
    /// @notice The furthest ahead of `now` an expiry may be set, in seconds.
    uint256 public immutable maxExpirySpan;

    mapping(address asset => Price) public priceOf;
    /// @notice What `MAX_CHANGE_BPS` compares with. Round 8 C2.
    mapping(address asset => Baseline) public baselineOf;

    error BadAsset(address asset);
    error BadPrice(uint256 price);
    error BadExpiry(uint64 expiry, uint256 latest);
    error ChangeTooLarge(uint256 oldPrice, uint256 price);
    error OneChangePerBlock(uint256 oldPrice, uint256 price);
    error ZeroExpirySpan();

    event PriceSet(
        address indexed asset, uint256 oldPrice, uint64 oldExpiry, uint256 price, uint64 expiry, bool overrideUsed
    );
    event PriceCleared(address indexed asset, uint256 oldPrice, uint64 oldExpiry);

    constructor(address safe_, address usdc_, uint256 maxExpirySpan_) ArgusV6SafeOwned(safe_) {
        if (usdc_ == address(0)) revert ZeroAddress();
        if (maxExpirySpan_ == 0) revert ZeroExpirySpan();
        usdc = usdc_;
        maxExpirySpan = maxExpirySpan_;
    }

    /// @notice Sets a price valid to `expiry` (inclusive). `now` < `expiry` <= `now + maxExpirySpan`.
    /// @param overrideMaxChange True allows a change above `MAX_CHANGE_BPS` and marks the event.
    function setPrice(address asset, uint256 priceUsd1e18, uint64 expiry, bool overrideMaxChange) external onlySafe {
        if (asset == address(0) || asset == usdc) revert BadAsset(asset);
        if (priceUsd1e18 == 0 || priceUsd1e18 > type(uint192).max) revert BadPrice(priceUsd1e18);
        uint256 latest = block.timestamp + maxExpirySpan;
        // forge-lint: disable-next-line(block-timestamp) -- an expiry of hours or days: seconds of skew are immaterial
        if (expiry <= block.timestamp || expiry > latest) revert BadExpiry(expiry, latest);
        Price memory old = priceOf[asset];
        Baseline memory base = baselineOf[asset];
        if (!overrideMaxChange && base.price != 0) {
            uint256 diff = priceUsd1e18 > base.price ? priceUsd1e18 - base.price : base.price - priceUsd1e18;
            if (diff * 10_000 > uint256(base.price) * MAX_CHANGE_BPS) revert ChangeTooLarge(base.price, priceUsd1e18);
            if (diff != 0 && base.blockNumber == block.number) revert OneChangePerBlock(base.price, priceUsd1e18);
        }
        emit PriceSet(asset, old.price, old.expiry, priceUsd1e18, expiry, overrideMaxChange);
        // forge-lint: disable-next-line(unsafe-typecast) -- checked above: priceUsd1e18 <= type(uint192).max
        priceOf[asset] = Price(uint192(priceUsd1e18), expiry);
        // forge-lint: disable-next-line(unsafe-typecast) -- as above; a block number fits 64 bits
        baselineOf[asset] = Baseline(uint192(priceUsd1e18), uint64(block.number));
    }

    /// @notice Stops a price at once, for an incident: the reader then refuses, as for an expired price. The baseline
    ///         stays, so the next `setPrice` is limited against the cleared price.
    function clearPrice(address asset) external onlySafe {
        Price memory old = priceOf[asset];
        emit PriceCleared(asset, old.price, old.expiry);
        delete priceOf[asset];
    }
}
