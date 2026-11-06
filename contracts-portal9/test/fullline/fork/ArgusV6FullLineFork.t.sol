// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {ArgusV6AeroLiteTwapReader} from "../../../src/readers/ArgusV6AeroLiteTwapReader.sol";
import {ArgusV6UniV4SpotReader} from "../../../src/readers/ArgusV6UniV4SpotReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePoolSpec} from "../../../src/types/ArgusV6Types.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {P1dTrader} from "../../p1d/P1dBase.sol";
import {FullLineFlow} from "../FullLineFlow.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice R14 on the Arc mainnet fork (block 23,926,200, the pin of every earlier fork suite): the whole line, real
///         everywhere except the lock vault, deployed through Arc's REAL CREATE2 deployer `0x4e59…956c` in §10 order on
///         Arc's REAL PoolManager `0x8366…0951` and PositionManager `0x6049…f82b`, with the REAL Aero Lite TWAP and v4
///         spot readers pricing EURC from Arc's pools (the R-QR-4 route). USDC is Arc's real FiatToken (EIP-3009) over
///         the P1b native-balance precompile mock. Quotes: EURC (plain) and the basket USDC/EURC ($0.50 each at the
///         pin) created through the REAL BasketFactory. The same flow as the unit suite runs on both.
/// forge-config: default.isolate = true
contract ArgusV6FullLineForkTest is FullLineFlow {
    uint256 constant FORK_BLOCK = 23_926_200;
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant EURC = 0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1;
    address constant AERO_LITE_FACTORY = 0xb89Df768aF2CFE637ceB352c587Fe8edAf491d03;
    address constant EURC_AERO = 0xbe080aC37ad1305DFCc9521F5e6F68CFDc41B7fa;

    ArgusV6AeroLiteTwapReader aero;
    ArgusV6UniV4SpotReader v4r;

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), FORK_BLOCK);
        assertEq(vm.getChainId(), 5042);
        assertGt(CREATE2_DEPLOYER.code.length, 0, "Arc has the canonical CREATE2 deployer (10 step 2)");
        ArcUsdc.install();
        pm = PM;
        posm = POSM;
        trader = new P1dTrader(PM);
        _bringUp();
    }

    /// @dev §10 step 3 item 10 on Arc: the REAL Aero Lite TWAP and v4 spot readers, through Arc's CREATE2 deployer.
    function _deployReaders(Line memory, bytes32 ns) internal override {
        aero = ArgusV6AeroLiteTwapReader(
            _c2(_salt("AeroLiteTwapReader", ns), type(ArgusV6AeroLiteTwapReader).creationCode)
        );
        v4r = ArgusV6UniV4SpotReader(_c2(_salt("UniV4SpotReader", ns), type(ArgusV6UniV4SpotReader).creationCode));
    }

    /// @dev §10 step 4 on Arc: the line-wide settings, venues and readers, USDC and EURC with EURC's R-QR-4 route
    ///      (`minCrankRaw` 0.85 EURC ~ $1), then the USDC/EURC basket through the REAL factory.
    function _configureQuotes() internal override {
        _configureLine();
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.AERO_LITE_TWAP, address(aero));
        reg.setPriceReader(Kinds.UNI_V4_SPOT, address(v4r));
        reg.setPriceVenue(AERO_LITE_FACTORY, Kinds.AERO_LITE_TWAP, true);
        reg.setPriceVenue(address(PM), Kinds.UNI_V4_SPOT, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.admitQuote(EURC, QuoteKind.TOKEN, false, 0.85e6, 0);
        PricePoolSpec[] memory specs = new PricePoolSpec[](2);
        specs[0].factory = AERO_LITE_FACTORY;
        specs[0].pool = EURC_AERO;
        specs[0].twapWindow = 600;
        specs[0].minLiquidity = 1;
        specs[1].factory = address(PM);
        specs[1].v4Key = PoolKey(Currency.wrap(USDC), Currency.wrap(EURC), 500, 10, IHooks(address(0)));
        specs[1].minLiquidity = 1;
        reg.setPricePools(EURC, specs, 25);
        vm.stopPrank();
        (uint256 pe,, bool ok) = reg.priceUsd(EURC);
        assertTrue(ok, "EURC priced on Arc");
        address[] memory cs = new address[](2);
        uint256[] memory us = new uint256[](2);
        (cs[0], us[0], cs[1], us[1]) = (USDC, 0.5e6, EURC, Math.mulDiv(0.5e18, 1e6, pe));
        basket = _createBasket(cs, us, "UEUR");
    }

    /// @dev Additive credits: USDC through the Arc precompile mock, EURC by `deal`, the basket only by a real mint.
    function _give(address asset, address who, uint256 amount) internal override {
        if (asset == address(basket) && asset != address(0)) return _giveBasket(who, amount);
        if (asset == USDC) ArcUsdc.deal6(who, IERC20(USDC).balanceOf(who) + amount);
        else deal(asset, who, IERC20(asset).balanceOf(who) + amount);
    }

    /// @notice The full flow on EURC (plain quote; `launchWithPermit` = the Permit2 path against Arc's real Permit2).
    function test_fork_fullLine_e2e_eurc() public {
        assertEq(block.gaslimit, 30_000_000, "Arc block gas limit");
        _flow(EURC, 1e6);
    }

    /// @notice The full flow on USDC (`launchWithPermit` = EIP-3009 against Arc's real FiatToken).
    function test_fork_fullLine_e2e_usdc() public {
        _flow(USDC, 1e6);
    }

    /// @notice The full flow on the USDC/EURC basket: the router unwraps it into USDC and EURC (R-BSK-6).
    function test_fork_fullLine_e2e_basket() public {
        _flow(address(basket), 1e18);
    }

    /// @notice §9.2 worst case on Arc, both entry points, EURC and the basket: <= 15M (and <= 50% of Arc's 30M).
    function test_fork_fullLine_gas_worstCase() public {
        _worstCase(EURC);
        _worstCase(address(basket));
    }
}
