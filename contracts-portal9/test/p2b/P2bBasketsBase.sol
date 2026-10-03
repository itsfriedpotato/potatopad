// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockERC20D} from "../p1a/mocks/MockTokens.sol";
import {ArgusV6QuoteRegistry} from "../../src/ArgusV6QuoteRegistry.sol";
import {ArgusV6BasketFactory} from "../../src/factories/ArgusV6BasketFactory.sol";
import {ArgusV6Basket} from "../../src/ArgusV6Basket.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {QuoteKind, PricePoolSpec} from "../../src/types/ArgusV6Types.sol";
import {MockUniV3Pool, MockKindReader} from "../p1a/mocks/PriceVenueMocks.sol";

/// @notice P2b unit base: the real QuoteRegistry (pricing through a registered mock reader kind whose price per pool is
///         set directly), the real BasketFactory, and constituents with 6 / 8 / 18 decimals. USDC sits at Arc's
///         `0x3600` address (the Zap's USDC constant).
abstract contract P2bBasketsBase is Test {
    address constant SAFE = address(0x5AFE);
    address constant EVE = address(0xE7E);
    address constant USDC = 0x3600000000000000000000000000000000000000;
    bytes32 constant KIND = keccak256("argus.v6.test.KIND");
    address constant VENUE = address(0xFAC7);

    ArgusV6QuoteRegistry reg;
    ArgusV6BasketFactory factory;
    MockKindReader reader;
    MockERC20D a18; // 18 decimals
    MockERC20D b8; // 8 decimals
    MockERC20D c6; // 6 decimals
    mapping(address token => address) poolOf;

    function setUp() public virtual {
        deployCodeTo("MockTokens.sol:MockERC20D", abi.encode("USD Coin", "USDC", uint8(6)), USDC);
        a18 = new MockERC20D("Eighteen", "A18", 18);
        b8 = new MockERC20D("Eight", "B8", 8);
        c6 = new MockERC20D("Six", "C6", 6);
        reg = new ArgusV6QuoteRegistry(SAFE, address(0));
        reader = new MockKindReader(KIND, false);
        factory = new ArgusV6BasketFactory(SAFE, IArgusV6QuoteRegistry(address(reg)));
        vm.startPrank(SAFE);
        reg.setPriceReader(KIND, address(reader));
        reg.setPriceVenue(VENUE, KIND, true);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
        reg.setBasketFactory(address(factory));
        vm.stopPrank();
        _admitPriced(address(a18), 2_000e18); // $2,000
        _admitPriced(address(b8), 60_000e18); // $60,000
        _admitPriced(address(c6), 1.1e18); // $1.10
    }

    function _admitPriced(address t, uint256 price) internal {
        MockUniV3Pool pool = new MockUniV3Pool(t, USDC, 500);
        poolOf[t] = address(pool);
        reader.setConfirmed(VENUE, address(pool), true);
        reader.setPrice(address(pool), price);
        PricePoolSpec[] memory s = new PricePoolSpec[](1);
        s[0].factory = VENUE;
        s[0].pool = address(pool);
        s[0].twapWindow = 600;
        s[0].minLiquidity = 1;
        vm.startPrank(SAFE);
        reg.admitQuote(t, QuoteKind.TOKEN, false, 1, 0);
        reg.setPricePools(t, s, 0);
        vm.stopPrank();
    }

    function _setPrice(address t, uint256 price) internal {
        reader.setPrice(poolOf[t], price);
    }

    function _fundSafe(address t, uint256 amount) internal {
        MockERC20D(t).mint(SAFE, amount);
        vm.prank(SAFE);
        IERC20(t).approve(address(factory), type(uint256).max);
    }

    /// @dev Safe-created basket; the Safe holds and approves one basket's worth for the test transfer.
    function _create(address[] memory cs, uint256[] memory us) internal returns (ArgusV6Basket b) {
        for (uint256 i; i < cs.length; ++i) {
            _fundSafe(cs[i], us[i]);
        }
        vm.prank(SAFE);
        b = ArgusV6Basket(factory.create(cs, us, "Basket", "BSK"));
    }

    function _two(address x, uint256 ux, address y, uint256 uy)
        internal
        pure
        returns (address[] memory cs, uint256[] memory us)
    {
        cs = new address[](2);
        us = new uint256[](2);
        (cs[0], us[0], cs[1], us[1]) = (x, ux, y, uy);
    }

    function _three(address x, uint256 ux, address y, uint256 uy, address z, uint256 uz)
        internal
        pure
        returns (address[] memory cs, uint256[] memory us)
    {
        cs = new address[](3);
        us = new uint256[](3);
        (cs[0], us[0], cs[1], us[1], cs[2], us[2]) = (x, ux, y, uy, z, uz);
    }

    /// @dev USDC 0.5 + A18 0.00025 per basket: $0.50 + $0.50 = $1.00 at creation.
    function _usdcA() internal returns (ArgusV6Basket) {
        (address[] memory cs, uint256[] memory us) = _two(USDC, 0.5e6, address(a18), 0.00025e18);
        return _create(cs, us);
    }

    function _mintTo(ArgusV6Basket b, address who, uint256 amount) internal {
        uint256[] memory need = b.amountsFor(amount, true);
        address[] memory cs = b.constituents();
        for (uint256 i; i < cs.length; ++i) {
            MockERC20D(cs[i]).mint(who, need[i]);
        }
        vm.startPrank(who);
        for (uint256 i; i < cs.length; ++i) {
            IERC20(cs[i]).approve(address(b), need[i]);
        }
        b.mint(amount, who);
        vm.stopPrank();
    }
}
