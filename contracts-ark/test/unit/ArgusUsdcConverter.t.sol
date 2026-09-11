// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ArgusUsdcConverter} from "../../src/ArgusUsdcConverter.sol";
import {QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";
import {ArgusV4Liquidity} from "../../src/libraries/ArgusV4Liquidity.sol";
import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";

import {
    P7Token,
    P7SurchargeQuote,
    P7FeeOnTransferQuote,
    P7OverdrawQuote,
    P7ReentrantQuote,
    P7V3Pool,
    P7V2Pair,
    P7V4Manager
} from "../utils/Portal7Mocks.sol";
import {Usdc3600Mirror} from "./ArgusV4HookedSplitter6.t.sol";

/*//////////////////////////////////////////////////////////////////////////
    THE ISOLATED CONVERTER

    B  the buffer: what is sold, what comes back, what the caller loses
    T  the quote's own sell tax is PAID, and an uncovered one is refused
    M  minOut, and a refused conversion moves nothing
    G  the callback, unlock and native guards, and reentrancy
    V  each venue: v3, v2 (fee-on-transfer priced on arrival), v4 ERC-20, v4 native
    D  the depth the splitter's cap divides by
    Z  stateless: nothing is left behind
//////////////////////////////////////////////////////////////////////////*/

contract UsdcConverterTest is Test {
    uint256 internal constant BPS = 10_000;

    ArgusUsdcConverter internal conv;
    P7Token internal usdc;
    P7V4Manager internal pm;

    address internal caller = address(0xCA11);

    function setUp() public {
        usdc = new P7Token("USDC", 6);
        pm = new P7V4Manager();
        conv = new ArgusUsdcConverter(address(usdc), address(pm), address(pm));
    }

    // ------------------------------------------------------------ fixtures --

    function _v3Route(address quote, address pool, uint16 surcharge) internal view returns (QuoteRoute memory) {
        return QuoteRoute({
            venue: QuoteVenue.V3,
            quote: quote,
            pool: pool,
            usdc: address(usdc),
            fee: 10_000,
            tickSpacing: 0,
            surchargeBps: surcharge,
            maxPerWindow: type(uint256).max
        });
    }

    /// @dev A v3 pool quoting `quote` at 1 quote = `num/den` USDC, stocked with
    ///      USDC to pay out.
    function _v3Pool(address quote, uint256 num, uint256 den) internal returns (P7V3Pool p) {
        p = new P7V3Pool(quote, address(usdc));
        p.setPrice(num, den);
        usdc.mint(address(p), 1e30);
    }

    function _fundCaller(P7Token q, uint256 a) internal {
        q.mint(caller, a);
        vm.prank(caller);
        q.approve(address(conv), type(uint256).max);
    }

    function _sell(uint256 amountIn, uint16 surcharge) internal pure returns (uint256) {
        return ((amountIn - 1) * BPS) / (BPS + surcharge);
    }

    function _convert(QuoteRoute memory r, uint256 amountIn, uint256 minOut)
        internal
        returns (uint256 out, uint256 used)
    {
        vm.prank(caller);
        (out, used) = conv.convert(r, amountIn, minOut);
    }

    /*//////////////////////////////////////////////////////////////
        B - THE BUFFER
    //////////////////////////////////////////////////////////////*/

    /// @notice B1. A quote with no surcharge: `amountIn - 1` is sold, 1 unit
    ///     comes back, the USDC is the pool's price of the sale, and the
    ///     caller lost exactly what was sold.
    function test_B1_aPlainQuoteSellsAllButOneUnit() public {
        P7Token q = new P7Token("Q", 18);
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12); // 1 whole quote = 1 USDC
        _fundCaller(q, 1_000e18);

        (uint256 out, uint256 used) = _convert(_v3Route(address(q), address(pool), 0), 1_000e18, 0);
        uint256 sold = 1_000e18 - 1;
        assertEq(used, sold, "the caller lost other than the sale");
        assertEq(q.balanceOf(caller), 1, "the unsold unit did not come back");
        assertEq(out, sold / 1e12, "USDC out is not the pool's price of the sale");
        assertEq(usdc.balanceOf(caller), out, "the USDC did not reach the caller");
    }

    /// @notice B2. A buffer with nothing to cover comes back whole: headroom
    ///     reserved on a quote that charges nothing costs the caller nothing.
    function test_B2_anUnusedBufferComesBackWhole() public {
        P7Token q = new P7Token("Q", 18);
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12);
        _fundCaller(q, 1_010e18);

        (, uint256 used) = _convert(_v3Route(address(q), address(pool), 100), 1_010e18, 0);
        uint256 sold = _sell(1_010e18, 100);
        assertEq(used, sold, "the caller lost more than the sale");
        assertEq(q.balanceOf(caller), 1_010e18 - sold, "the buffer did not come back");
    }

    /*//////////////////////////////////////////////////////////////
        T - THE QUOTE'S OWN SELL TAX IS PAID
    //////////////////////////////////////////////////////////////*/

    /// @notice T1. THE OWNER'S RULING. An ArgusTaxToken-shaped quote at 1%: the
    ///     converter sells, the token debits 1% of the sale MORE from the
    ///     converter's buffer, and the caller's loss is the sale plus exactly
    ///     that surcharge. Measured three ways that must agree.
    function test_T1_theSurchargeIsPaidOutOfTheBuffer() public {
        P7SurchargeQuote q = new P7SurchargeQuote(100);
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12);
        q.setMainPool(address(pool));
        _fundCaller(q, 1_010e18);

        (, uint256 used) = _convert(_v3Route(address(q), address(pool), 100), 1_010e18, 0);
        uint256 sold = _sell(1_010e18, 100);
        uint256 surcharge = (sold * 100) / BPS;

        assertEq(q.surchargeTaken(), surcharge, "the token did not take a full 1% of the sale");
        assertEq(q.balanceOf(address(q)), surcharge, "the surcharge did not land at the token");
        assertEq(used, sold + surcharge, "the caller lost other than sale plus surcharge");
        assertEq(q.balanceOf(caller), 1_010e18 - sold - surcharge, "the leftover is wrong");
        assertGt(q.balanceOf(caller), 0, "the buffer was exhausted, so the clamp could have bound");
    }

    /// @notice T2. THE CONTROL THAT MAKES T1 MEAN SOMETHING. A seller holding
    ///     exactly what it sells pays ZERO, because of the clamp. With no
    ///     buffer the converter would be that seller - and it refuses rather
    ///     than sell tax-free.
    function test_T2_aBufferTooSmallForTheTaxIsRefused() public {
        P7SurchargeQuote q = new P7SurchargeQuote(100);
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12);
        q.setMainPool(address(pool));
        _fundCaller(q, 1_000e18);

        // The clamp, shown directly: sell your whole balance, pay nothing.
        address seller = address(0x5E11);
        q.mint(seller, 50e18);
        vm.prank(seller);
        q.transfer(address(pool), 50e18);
        assertEq(q.surchargeTaken(), 0, "CONTROL DEAD: the clamp charged a whole-balance sale");

        vm.prank(caller);
        (bool ok, bytes memory ret) =
            address(conv).call(abi.encodeCall(conv.convert, (_v3Route(address(q), address(pool), 0), 1_000e18, 0)));
        assertFalse(ok, "a sale the tax could not be proven on went through");
        assertEq(bytes4(ret), ArgusUsdcConverter.SurchargeNotCovered.selector, "refused for another reason");
        assertEq(q.balanceOf(caller), 1_000e18, "a refused conversion moved the caller's quote");
        assertEq(usdc.balanceOf(caller), 0, "a refused conversion paid USDC");
    }

    /// @notice T3. A buffer sized EXACTLY to the tax is enough, because of the
    ///     `- 1`: fuzzed over amounts and rates.
    function testFuzz_T3_aBufferSizedToTheTaxAlwaysCoversIt(uint256 amountIn, uint16 tax) public {
        amountIn = bound(amountIn, 2, 1e30);
        tax = uint16(bound(tax, 0, 1_000));
        P7SurchargeQuote q = new P7SurchargeQuote(tax);
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12);
        q.setMainPool(address(pool));
        _fundCaller(q, amountIn);

        uint256 sold = _sell(amountIn, tax);
        vm.assume(sold != 0);
        (, uint256 used) = _convert(_v3Route(address(q), address(pool), tax), amountIn, 0);
        assertEq(q.surchargeTaken(), (sold * tax) / BPS, "the tax was not fully charged");
        assertEq(used, sold + q.surchargeTaken(), "the caller lost other than sale plus tax");
        assertLe(used, amountIn, "the caller lost more than it offered");
    }

    /*//////////////////////////////////////////////////////////////
        M - minOut, AND A REFUSAL MOVES NOTHING
    //////////////////////////////////////////////////////////////*/

    /// @notice M1. One unit of USDC short of `minOut` reverts, and the caller
    ///     still holds everything. At exactly `minOut` it passes.
    function test_M1_belowMinOutRevertsAndMovesNothing() public {
        P7Token q = new P7Token("Q", 18);
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12);
        _fundCaller(q, 2_000e18);
        QuoteRoute memory r = _v3Route(address(q), address(pool), 0);
        uint256 sold = 1_000e18 - 1;
        uint256 expected = sold / 1e12;

        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(ArgusUsdcConverter.BelowMinOut.selector, expected, expected + 1));
        conv.convert(r, 1_000e18, expected + 1);
        assertEq(q.balanceOf(caller), 2_000e18, "a refused conversion moved the quote");

        (uint256 out,) = _convert(r, 1_000e18, expected);
        assertEq(out, expected, "CONTROL: exactly minOut was refused");
    }

    /// @notice M2. A venue that refuses the swap reverts the whole conversion.
    function test_M2_aRefusingVenueRevertsTheWholeConversion() public {
        P7Token q = new P7Token("Q", 18);
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12);
        pool.setRefuse(true);
        _fundCaller(q, 1_000e18);

        vm.prank(caller);
        vm.expectRevert(bytes("P7V3Pool: refused"));
        conv.convert(_v3Route(address(q), address(pool), 0), 1_000e18, 0);
        assertEq(q.balanceOf(caller), 1_000e18, "a refused conversion moved the quote");
    }

    /// @notice M3. A quote that debits its sender MORE than it moves on a pull
    ///     is refused: the caller may never lose more than `amountIn`.
    function test_M3_aSenderOverdrawnIsRefused() public {
        P7OverdrawQuote q = new P7OverdrawQuote(100);
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12);
        _fundCaller(q, 2_000e18);

        vm.prank(caller);
        (bool ok, bytes memory ret) =
            address(conv).call(abi.encodeCall(conv.convert, (_v3Route(address(q), address(pool), 0), 1_000e18, 0)));
        assertFalse(ok, "an overdrawn caller was accepted");
        assertEq(bytes4(ret), ArgusUsdcConverter.SenderOverdrawn.selector, "refused for another reason");
        assertEq(q.balanceOf(caller), 2_000e18, "the refusal moved the quote");
    }

    /*//////////////////////////////////////////////////////////////
        G - THE GUARDS
    //////////////////////////////////////////////////////////////*/

    /// @notice G1. The v3 callback, the v4 unlock callback and `receive` all
    ///     refuse a stranger, and refuse the real venue too when no conversion
    ///     is in flight.
    function test_G1_callbacksAndReceiveRefuseOutsideAConversion() public {
        vm.expectRevert(ArgusUsdcConverter.UnexpectedCallback.selector);
        conv.uniswapV3SwapCallback(1, -1, abi.encode(address(usdc)));

        vm.expectRevert(ArgusUsdcConverter.UnexpectedCallback.selector);
        vm.prank(address(pm));
        conv.unlockCallback("");

        vm.deal(address(pm), 1 ether);
        vm.prank(address(pm));
        (bool ok, bytes memory ret) = address(conv).call{value: 1}("");
        assertFalse(ok, "native was accepted outside a v4 conversion");
        assertEq(bytes4(ret), ArgusUsdcConverter.NativeRefused.selector, "refused for another reason");
    }

    /// @notice G2. A pool other than the route's cannot collect from the
    ///     callback, even while a conversion is in flight: the in-flight slot
    ///     names one pool.
    function test_G2_onlyTheInFlightPoolIsPaid() public {
        P7Token q = new P7Token("Q", 18);
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12);
        P7V3Pool other = _v3Pool(address(q), 1, 1e12);
        _fundCaller(q, 1_000e18);

        vm.expectRevert(ArgusUsdcConverter.UnexpectedCallback.selector);
        vm.prank(address(other));
        conv.uniswapV3SwapCallback(int256(1e18), -1, abi.encode(address(q)));

        // CONTROL: the route's own pool is paid, through a real conversion.
        (, uint256 used) = _convert(_v3Route(address(q), address(pool), 0), 1_000e18, 0);
        assertGt(used, 0, "CONTROL: the real pool was not paid");
    }

    /// @notice G3. Re-entering `convert` from inside the pull is refused.
    function test_G3_reentryIsRefused() public {
        P7ReentrantQuote q = new P7ReentrantQuote();
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12);
        QuoteRoute memory r = _v3Route(address(q), address(pool), 0);
        q.arm(address(conv), r);
        _fundCaller(q, 1_000e18);

        _convert(r, 1_000e18, 0);
        assertTrue(q.attempted(), "INSTRUMENT DEAD: the quote never re-entered");
        assertEq(bytes4(q.refusal()), ArgusUsdcConverter.Reentrant.selector, "re-entry was not refused as such");
    }

    /// @notice G4. An unknown venue is refused, for a conversion and a depth.
    function test_G4_anUnknownVenueIsRefused() public {
        P7Token q = new P7Token("Q", 18);
        _fundCaller(q, 10e18);
        QuoteRoute memory r = _v3Route(address(q), address(1), 0);
        r.venue = QuoteVenue.NONE;
        vm.prank(caller);
        vm.expectRevert(ArgusUsdcConverter.UnknownVenue.selector);
        conv.convert(r, 10e18, 0);
        vm.expectRevert(ArgusUsdcConverter.UnknownVenue.selector);
        conv.quoteDepth(r);
    }

    /*//////////////////////////////////////////////////////////////
        V - THE OTHER VENUES
    //////////////////////////////////////////////////////////////*/

    /// @notice V1. v2, with a fee-on-transfer quote: the output is priced on
    ///     what ARRIVED at the pair, not on what was sent, and the pair's own
    ///     K check accepts it.
    function test_V1_v2PricesAFeeOnTransferQuoteOnWhatArrived() public {
        P7FeeOnTransferQuote q = new P7FeeOnTransferQuote(100);
        P7V2Pair pair = new P7V2Pair(address(q), address(usdc));
        q.mint(address(pair), 1_000_000e18);
        usdc.mint(address(pair), 1_000_000e6);
        pair.sync();
        _fundCaller(q, 1_000e18);

        QuoteRoute memory r = _v3Route(address(q), address(pair), 0);
        r.venue = QuoteVenue.V2;
        r.fee = 3_000;
        (uint256 out, uint256 used) = _convert(r, 1_000e18, 0);

        // The pull loses 1% on the way in, the send to the pair another 1%.
        uint256 received = 1_000e18 - 10e18;
        uint256 sold = received - 1;
        uint256 arrived = sold - sold / 100;
        uint256 withFee = arrived * 997;
        uint256 expected = (withFee * 1_000_000e6) / (1_000_000e18 * 1000 + withFee);
        assertEq(out, expected, "not priced on what arrived");
        assertLe(used, 1_000e18, "the caller lost more than it offered");
    }

    /// @notice V2. v4 with the ERC-20 USDC: settle the quote, take USDC, and the
    ///     manager's own delta check passes.
    function test_V2_v4Erc20() public {
        P7Token q = new P7Token("Q", 18);
        // The manager prices currency1 per currency0; orient it for the sale.
        if (uint160(address(q)) < uint160(address(usdc))) pm.setPrice(1, 1e12);
        else pm.setPrice(1e12, 1);
        usdc.mint(address(pm), 1e30);
        _fundCaller(q, 1_000e18);

        QuoteRoute memory r = _v3Route(address(q), address(0), 0);
        r.venue = QuoteVenue.V4;
        r.tickSpacing = 200;
        (uint256 out, uint256 used) = _convert(r, 1_000e18, 0);
        uint256 sold = 1_000e18 - 1;
        assertEq(used, sold, "sale");
        assertEq(out, sold / 1e12, "USDC out");
        assertEq(q.balanceOf(address(pm)), 1_000e18 - 1, "the manager was not settled in the quote");
    }

    /// @notice V3. v4 against NATIVE USDC: `take` sends value to the converter's
    ///     gated `receive`, and the caller is paid through the `0x3600` view of
    ///     the same balance. The caller never receives native.
    function test_V3_v4NativeIsPaidThroughThe3600View() public {
        vm.etch(ArgusUnits.USDC, address(new Usdc3600Mirror()).code);
        ArgusUsdcConverter nconv = new ArgusUsdcConverter(ArgusUnits.USDC, address(pm), address(pm));
        P7Token q = new P7Token("Q", 18);
        // currency0 is native (address 0), so the sale is oneForZero: currency0
        // out per currency1 in is den/num. 1 whole quote = 1 USDC = 1e18 wei.
        pm.setPrice(1, 1);
        vm.deal(address(pm), 1e30);
        q.mint(caller, 1_000e18);
        vm.prank(caller);
        q.approve(address(nconv), type(uint256).max);

        QuoteRoute memory r = QuoteRoute({
            venue: QuoteVenue.V4,
            quote: address(q),
            pool: address(0),
            usdc: address(0),
            fee: 10_000,
            tickSpacing: 200,
            surchargeBps: 0,
            maxPerWindow: type(uint256).max
        });
        vm.prank(caller);
        (uint256 out,) = nconv.convert(r, 1_000e18, 0);

        uint256 wei18 = 1_000e18 - 1;
        assertEq(out, wei18 / 1e12, "the 0x3600 view did not measure the native take");
        assertEq(caller.balance, out * 1e12, "the caller was not paid through the 0x3600 view");
        assertEq(address(nconv).balance, wei18 - out * 1e12, "more than sub-1e12 dust stayed behind");
        assertLt(address(nconv).balance, 1e12, "the dust is not below one 0x3600 unit");
    }

    /*//////////////////////////////////////////////////////////////
        D - THE DEPTH
    //////////////////////////////////////////////////////////////*/

    /// @notice D1. v3 and v4 depth is the netting cap's `depth0`/`depth1` on the
    ///     QUOTE side, orientation-aware; v2 is the quote's reserve.
    function test_D1_depthIsTheQuoteSideOnEveryVenue() public {
        P7Token q = new P7Token("Q", 18);
        P7V3Pool pool = _v3Pool(address(q), 1, 1);
        uint160 s = uint160(3 << 95);
        pool.setDepth(s, 5e20);
        bool quoteIs0 = uint160(address(q)) < uint160(address(usdc));
        uint256 want = quoteIs0 ? ArgusV4Liquidity.depth0(5e20, s) : ArgusV4Liquidity.depth1(5e20, s);
        assertEq(conv.quoteDepth(_v3Route(address(q), address(pool), 0)), want, "v3 depth");

        pm.setDepth(s, 5e20);
        QuoteRoute memory r4 = _v3Route(address(q), address(0), 0);
        r4.venue = QuoteVenue.V4;
        r4.tickSpacing = 200;
        assertEq(conv.quoteDepth(r4), want, "v4 depth");

        P7V2Pair pair = new P7V2Pair(address(q), address(usdc));
        q.mint(address(pair), 123e18);
        usdc.mint(address(pair), 456e6);
        pair.sync();
        QuoteRoute memory r2 = _v3Route(address(q), address(pair), 0);
        r2.venue = QuoteVenue.V2;
        assertEq(conv.quoteDepth(r2), 123e18, "v2 depth is not the quote reserve");
    }

    /*//////////////////////////////////////////////////////////////
        Z - STATELESS
    //////////////////////////////////////////////////////////////*/

    /// @notice Z1. After a surcharge conversion, a plain one and a failed one,
    ///     the converter holds none of either asset.
    function test_Z1_nothingIsLeftBehind() public {
        P7SurchargeQuote q = new P7SurchargeQuote(100);
        P7V3Pool pool = _v3Pool(address(q), 1, 1e12);
        q.setMainPool(address(pool));
        _fundCaller(q, 5_000e18);
        QuoteRoute memory r = _v3Route(address(q), address(pool), 100);

        _convert(r, 1_010e18, 0);
        _convert(r, 2_020e18, 0);
        vm.prank(caller);
        (bool ok,) = address(conv).call(abi.encodeCall(conv.convert, (r, 1_000e18, type(uint256).max)));
        assertFalse(ok, "fixture: the minOut miss passed");

        assertEq(q.balanceOf(address(conv)), 0, "quote left in the converter");
        assertEq(usdc.balanceOf(address(conv)), 0, "USDC left in the converter");
    }
}
