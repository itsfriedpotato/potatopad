// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6UniV3TwapReader} from "../../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePoolSpec} from "../../src/types/ArgusV6Types.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {MockUniV3Pool, MockUniV3Factory} from "../p1a/mocks/PriceVenueMocks.sol";
import {IntegrationBase} from "../integration/IntegrationBase.sol";
import {IntegrationUnitBase} from "../integration/IntegrationUnitBase.sol";
import {FullLineBase} from "./FullLineBase.sol";
import {FullLineFlow} from "./FullLineFlow.sol";

/// @notice R14 unit environment: R11c's unit bring-up (fresh v4-core PoolManager and v4-periphery PositionManager,
///         Permit2, `MockUsdc3009` at `0x3600…`, the CREATE2 deployer stand-in at `0x4e59…`) under the full line.
///         The price reader is the REAL `ArgusV6UniV3TwapReader` (§10 step 3 item 10, through CREATE2); the venue it
///         reads (a v3 factory and pool) is P1a's mock, because a unit EVM has no Uniswap v3 deployment.
///         Quotes: USDC (USD), `Q18` (18 decimals, $2 on the v3 TWAP) and the basket USDC 0.5 + Q18 0.25 ($1),
///         created through the REAL BasketFactory.
abstract contract FullLineUnitBase is IntegrationUnitBase, FullLineFlow {
    /// @dev 1.0001^-269392 x 1e12 = 2.00004: Q18 (token0, below USDC) at ~$2 against USDC (token1).
    int24 constant Q18_TICK = -269_392;

    ArgusV6UniV3TwapReader v3Reader;
    MockUniV3Factory v3Factory;
    MockUniV3Pool q18Pool;

    /// @dev §10 step 3 item 10: the REAL v3 TWAP reader, through the CREATE2 deployer.
    function _deployReaders(Line memory, bytes32 ns) internal override(IntegrationBase) {
        v3Reader = ArgusV6UniV3TwapReader(_c2(_salt("UniV3TwapReader", ns), type(ArgusV6UniV3TwapReader).creationCode));
    }

    /// @dev §10 step 4: the line-wide settings, the v3 venue and reader, USDC and Q18 with Q18's route, `minCrankRaw`
    ///      ~$1, then the basket through the REAL factory (admitted as BASKET, its `minCrankRaw` = $1 by admission).
    function _configureQuotes() internal override(IntegrationBase, IntegrationUnitBase) {
        _configureLine();
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("Quote", "QT", uint8(18)), Q18);
        v3Factory = new MockUniV3Factory();
        q18Pool = new MockUniV3Pool(USDC, Q18, 500);
        q18Pool.setMeanTick(Q18_TICK);
        v3Factory.register(q18Pool);
        PricePoolSpec[] memory specs = new PricePoolSpec[](1);
        specs[0].factory = address(v3Factory);
        specs[0].pool = address(q18Pool);
        specs[0].twapWindow = 600;
        specs[0].minLiquidity = 1;
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(v3Reader));
        reg.setPriceVenue(address(v3Factory), Kinds.UNI_V3_TWAP, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(Q18, QuoteKind.TOKEN, false, 0.5e18, 0);
        reg.setPricePools(Q18, specs, 0);
        vm.stopPrank();
        address[] memory cs = new address[](2);
        uint256[] memory us = new uint256[](2);
        (cs[0], us[0], cs[1], us[1]) = (USDC, 0.5e6, Q18, 0.25e18);
        basket = _createBasket(cs, us, "BUSD");
    }

    function _give(address asset, address who, uint256 amount) internal override(IntegrationBase, IntegrationUnitBase) {
        if (asset == address(basket) && asset != address(0)) return _giveBasket(who, amount);
        MockERC20D(asset).mint(who, amount);
    }

    // The full line's deployment hooks (FullLineBase) over R11c's defaults: both bases inherit IntegrationBase.
    function _create2All() internal pure override(IntegrationBase, FullLineBase) returns (bool) {
        return true;
    }

    function _deployExecutor(Line memory l, bytes32 ns)
        internal
        override(IntegrationBase, FullLineBase)
        returns (address)
    {
        return FullLineBase._deployExecutor(l, ns);
    }

    function _wireExecutor(Line memory l) internal override(IntegrationBase, FullLineBase) {
        FullLineBase._wireExecutor(l);
    }

    function _deployBaskets(Line memory l, bytes32 ns) internal override(IntegrationBase, FullLineBase) {
        FullLineBase._deployBaskets(l, ns);
    }
}
