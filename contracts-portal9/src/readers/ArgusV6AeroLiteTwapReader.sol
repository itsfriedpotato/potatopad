// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6TwapReaderBase} from "./ArgusV6TwapReaderBase.sol";
import {IAeroLitePoolLike, IAeroLiteFactoryLike} from "../interfaces/external/IPriceVenues.sol";
import {ArgusV6PriceVenueKinds} from "../libraries/ArgusV6PriceVenueKinds.sol";

/// @title ArgusV6AeroLiteTwapReader - Aero Lite `observe` TWAP (R-QR-3 venue table: slot0 has SIX fields)
/// @notice Decoding Aero Lite's slot0 with the v3 (7-field) shape reverts, so this venue needs its own reader.
///         Rounding of the USD price (up by < 1 tick when the quote is token1): `ArgusV6TwapReaderBase` (IA1-004).
///         Initial routes on this venue (R-QR-4): WETH `0x6f30…96fc`, EURC `0xbe08…b7fa`, cirBTC (second)
///         `0xd945…2782`, GBPA `0x5e93…02ae`.
contract ArgusV6AeroLiteTwapReader is ArgusV6TwapReaderBase {
    function venueKind() external pure returns (bytes32) {
        return ArgusV6PriceVenueKinds.AERO_LITE_TWAP;
    }

    function _cardinality(address pool) internal view override returns (uint256 cardinality) {
        (,,, cardinality,,) = IAeroLitePoolLike(pool).slot0();
    }

    function _factoryLookup(address factory, address pool, address token0, address token1)
        internal
        view
        override
        returns (address)
    {
        return IAeroLiteFactoryLike(factory).getPool(token0, token1, IAeroLitePoolLike(pool).tickSpacing());
    }
}
