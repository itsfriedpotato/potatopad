// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6TwapReaderBase} from "./ArgusV6TwapReaderBase.sol";
import {IUniV3PoolLike, IUniV3FactoryLike} from "../interfaces/external/IPriceVenues.sol";
import {ArgusV6PriceVenueKinds} from "../libraries/ArgusV6PriceVenueKinds.sol";

/// @title ArgusV6UniV3TwapReader - Uniswap v3 `observe` TWAP (R-QR-3 venue table: slot0 has 7 fields)
/// @notice Initial routes on this venue (R-QR-4): cirBTC `0x8291…db41`, ARGUS `0x6a3b…1e02`, XAUM `0x5e82…8a52`.
///         Rounding of the USD price (up by < 1 tick when the quote is token1): `ArgusV6TwapReaderBase` (IA1-004).
contract ArgusV6UniV3TwapReader is ArgusV6TwapReaderBase {
    function venueKind() external pure returns (bytes32) {
        return ArgusV6PriceVenueKinds.UNI_V3_TWAP;
    }

    function _cardinality(address pool) internal view override returns (uint256 cardinality) {
        (,,, cardinality,,,) = IUniV3PoolLike(pool).slot0();
    }

    function _factoryLookup(address factory, address pool, address token0, address token1)
        internal
        view
        override
        returns (address)
    {
        return IUniV3FactoryLike(factory).getPool(token0, token1, IUniV3PoolLike(pool).fee());
    }
}
