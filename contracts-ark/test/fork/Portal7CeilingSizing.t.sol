// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {DeployPortal7} from "../../script/DeployPortal7.s.sol";
import {ArgusUsdcConverter} from "../../src/ArgusUsdcConverter.sol";
import {QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";
import {IUniswapV3Pool} from "../../src/interfaces/IUniswapV3.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {ArcPrecompiles} from "../utils/Fixtures.sol";
import {ArcV4} from "../utils/ArcV4.sol";

/*//////////////////////////////////////////////////////////////////////////
        THE ROUTE CEILING'S SIZING RULE, MEASURED ON THE ARGUS v3 ROUTE

    THE RULE (SPEC_PORTAL7.md §6.3): a route's `maxPerWindow` is the quote
    the splitter SPENDS - the sale plus the quote's own sell surcharge, which
    is what `_convertQuoteUsed` meters - when the sale moves the route's spot
    price down 1%, measured when the route is registered, rounded down to two
    significant figures.

    PIN 20,371,900: the latest Arc block when this was measured, on the day
    the owner set the rule. The fork suite's 20,357,000 is not "today".

      M1  the measurement, by a price-limited swap on the real pool whose
          callback reverts with the two deltas: no token moves. The deploy
          script's `ARGUS_ROUTE_MAX_PER_WINDOW` must be exactly what the rule
          yields here
      M2  the seed, end to end: the REAL converter spends the seed's whole
          ceiling on the real pool, and the price moves by about 1%
//////////////////////////////////////////////////////////////////////////*/

contract Portal7CeilingSizingTest is Test {
    uint256 internal constant PIN = 20_371_900;

    address internal constant USDC = ArgusUnits.USDC;
    address internal constant ARGUS = 0xeCe5cA8bf9220718E5727754026757512212cb3c;
    address internal constant ARGUS_POOL = 0x6A3bAcAa6493734c1Ac221EBF42CF530A96C1e02;
    uint16 internal constant ARGUS_SELL_TAX = 100;

    /// @dev The price move the rule sizes to, in ppm of the price.
    uint256 internal constant MOVE_PPM = 10_000;

    ArgusUsdcConverter internal converter;

    function setUp() public {
        vm.createSelectFork(vm.envString("ARC_RPC_URL"), PIN);
        ArcPrecompiles.install();
        converter = new ArgusUsdcConverter(USDC, ArcV4.POOL_MANAGER, ArcV4.STATE_VIEW);
    }

    /// @dev The quoter's trick: pay nothing, report the deltas by reverting.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external pure {
        assembly ("memory-safe") {
            let p := mload(0x40)
            mstore(p, amount0Delta)
            mstore(add(p, 0x20), amount1Delta)
            revert(p, 0x40)
        }
    }

    /// @notice The ARGUS a sale into the pool takes, pool fee included, to move
    ///         ARGUS's USDC price down `movePpm`, and the USDC it returns.
    /// @dev token0 is USDC and token1 is ARGUS, so selling ARGUS raises sqrtP.
    ///      ARGUS's price in USDC falls by m when sqrtP rises by
    ///      sqrt(1 / (1 - m)).
    function _saleToMove(uint256 movePpm) internal returns (uint256 argusIn, uint256 usdcOut, uint160 sqrtP) {
        (sqrtP,,,,,,) = IUniswapV3Pool(ARGUS_POOL).slot0();
        uint256 factor = Math.sqrt(1e24 / (1_000_000 - movePpm)); // 1e9 * sqrt(1 / (1 - m))
        uint160 target = uint160(Math.mulDiv(sqrtP, factor, 1e9));
        try IUniswapV3Pool(ARGUS_POOL).swap(address(this), false, type(int256).max, target, "") {
            revert("the price-limited swap did not report by reverting");
        } catch (bytes memory reason) {
            require(reason.length == 64, "the pool reverted for its own reason");
            (int256 a0, int256 a1) = abi.decode(reason, (int256, int256));
            argusIn = uint256(a1);
            usdcOut = uint256(-a0);
        }
    }

    function _usdcAtSpot(uint256 argus, uint160 sqrtP) internal pure returns (uint256) {
        return Math.mulDiv(Math.mulDiv(argus, 1 << 96, sqrtP), 1 << 96, sqrtP);
    }

    function _twoSignificantFigures(uint256 x) internal pure returns (uint256) {
        uint256 unit = 1;
        while (x / unit >= 100) unit *= 10;
        return x / unit * unit;
    }

    function _argusRoute(uint256 ceiling) internal pure returns (QuoteRoute memory) {
        return QuoteRoute({
            venue: QuoteVenue.V3,
            quote: ARGUS,
            pool: ARGUS_POOL,
            usdc: USDC,
            fee: 10_000,
            tickSpacing: 0,
            surchargeBps: ARGUS_SELL_TAX,
            maxPerWindow: ceiling
        });
    }

    /// @notice M1. THE MEASUREMENT.
    function test_M1_theOnePercentMoveOnTheArgusRoute() public {
        (uint256 argusIn, uint256 usdcOut, uint160 sqrtP) = _saleToMove(MOVE_PPM);
        uint256 spent = argusIn * (10_000 + ARGUS_SELL_TAX) / 10_000;
        uint256 ceiling = _twoSignificantFigures(spent);
        uint256 depth = converter.quoteDepth(_argusRoute(ceiling));

        emit log_named_uint("block", block.number);
        emit log_named_decimal_uint("ARGUS spot, USDC per ARGUS x1e6", _usdcAtSpot(1e24, sqrtP), 6);
        emit log_named_decimal_uint("sale moving the price 1%, ARGUS (pool fee incl.)", argusIn, 18);
        emit log_named_decimal_uint("  its value at spot, USDC", _usdcAtSpot(argusIn, sqrtP), 6);
        emit log_named_decimal_uint("  USDC it returns", usdcOut, 6);
        emit log_named_decimal_uint("spent, sale + 1% surcharge, ARGUS", spent, 18);
        emit log_named_decimal_uint("ceiling, two significant figures, ARGUS", ceiling, 18);
        emit log_named_decimal_uint("  its value at spot, USDC", _usdcAtSpot(ceiling, sqrtP), 6);
        emit log_named_decimal_uint("quote-side depth, ARGUS", depth, 18);
        emit log_named_decimal_uint("  5,000 ppm of it, ARGUS", depth * 5_000 / 1_000_000, 18);
        assertGt(argusIn, 0, "the measurement moved nothing");

        QuoteRoute memory seed = new DeployPortal7().argusRouteSeed();
        assertEq(seed.maxPerWindow, ceiling, "the deploy seed's ceiling is not what the sizing rule yields at the pin");
        assertEq(seed.surchargeBps, ARGUS_SELL_TAX, "the seed's buffer is not ARGUS's sell tax");
        assertEq(seed.pool, ARGUS_POOL, "the seed's pool");
    }

    /// @notice M2. THE SEED, END TO END. A holder hands the REAL converter
    ///     exactly the seed's ceiling. It spends it (sale plus ARGUS's own 1%
    ///     surcharge) and the pool's ARGUS price falls by about 1%: between
    ///     0.9% and 1%, the rounding to two significant figures taking the
    ///     rest.
    function test_M2_theSeedsCeilingMovesThePriceAboutOnePercent() public {
        QuoteRoute memory seed = new DeployPortal7().argusRouteSeed();
        address seller = address(0x5E11E7);
        deal(ARGUS, seller, seed.maxPerWindow);
        (uint160 s0,,,,,,) = IUniswapV3Pool(ARGUS_POOL).slot0();

        vm.startPrank(seller);
        IERC20(ARGUS).approve(address(converter), seed.maxPerWindow);
        (uint256 usdcOut,) = converter.convert(seed, seed.maxPerWindow, 0);
        vm.stopPrank();

        (uint160 s1,,,,,,) = IUniswapV3Pool(ARGUS_POOL).slot0();
        // ARGUS's price is proportional to 1 / sqrtP^2, so the fall is 1 - (s0 / s1)^2.
        uint256 movePpm = 1_000_000 - Math.mulDiv(Math.mulDiv(1_000_000, s0, s1), s0, s1);
        uint256 spent = seed.maxPerWindow - IERC20(ARGUS).balanceOf(seller);

        emit log_named_uint("price move, ppm", movePpm);
        emit log_named_decimal_uint("ARGUS spent (sale + surcharge)", spent, 18);
        emit log_named_decimal_uint("USDC realised", usdcOut, 6);
        assertLe(movePpm, MOVE_PPM, "the seed's ceiling moves the price more than 1%");
        assertGe(movePpm, 9_000, "the seed's ceiling moves the price much less than 1%");
        assertLe(spent, seed.maxPerWindow, "the converter spent past the ceiling");
        assertGe(spent, seed.maxPerWindow - 1e18, "the converter did not spend the ceiling");
    }
}
