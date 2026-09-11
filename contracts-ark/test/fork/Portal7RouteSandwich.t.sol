// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ArgusUsdcConverter} from "../../src/ArgusUsdcConverter.sol";
import {ArgusV4HookedSplitter7} from "../../src/ArgusV4HookedSplitter7.sol";
import {QuoteRoute, QuoteVenue} from "../../src/interfaces/IArgusQuoteRoutes.sol";
import {IUniswapV3Pool, INonfungiblePositionManager} from "../../src/interfaces/IUniswapV3.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";
import {Arc} from "../utils/Arc.sol";
import {MockToken, RawPoolSwapper} from "../utils/Fixtures.sol";
import {Portal7ForkBase} from "./Portal7Fork.t.sol";

/// @dev The victim: holds the quote, approves the REAL converter, converts.
contract ConvertVictim {
    function sell(ArgusUsdcConverter conv, QuoteRoute calldata r, uint256 amount) external returns (uint256 out) {
        IERC20(r.quote).approve(address(conv), amount);
        (out,) = conv.convert(r, amount, 0);
    }
}

/*//////////////////////////////////////////////////////////////////////////
        THE SLIPPAGE LADDER, ON THE v3 ROUTE (qa-11 §6.3)

    `ArgusV4HookedSandwich.t.sol` S1-S3, re-aimed. There the victim was the
    splitter's netting swap on a single-sided LAUNCH curve. Here it is the
    REAL `ArgusUsdcConverter` selling a quote into a full-range v3 pool,
    which is what `convert` does. The question is the same: at what size, in
    ppm of the quote-side depth, does the best sandwich stop losing money?

    Depth is the converter's own `quoteDepth`, so the ladder and the cap are
    one quantity. The conversion is always a SALE of the quote, so only the
    sell-side sandwich exists: attacker sells first, victim sells into the
    lower price, attacker buys back with every unit of USDC it received.

      S1  zero-tax mock token, fresh 1% v3 pool, full range: the worst case
      S2  the same ladder on a pool ten times deeper: is ppm the right shape?
      S3  real ARGUS on its real pool: its 1% buy tax lands on the
          attacker's back-run, so the break-even should move out
      S4  the JIT attack on the cap's denominator, through a real splitter

    🔴 THE ATTACKER HERE IS THE OPTIMAL ONE. It sells EXACTLY its balance, so
    ARGUS's clamp charges it no sell surcharge, and pays only the 1% skim on
    the buy-back. Measuring an attacker who pays both legs would flatter the
    route.
//////////////////////////////////////////////////////////////////////////*/

contract Portal7RouteSandwichTest is Portal7ForkBase {
    uint256 private constant Q96 = 1 << 96;

    function setUp() public {
        _fork();
    }

    // ------------------------------------------------------------ fixtures --

    /// @dev A zero-tax 18-decimal token on a fresh 1% pool, full range, at
    ///      `usdc6` of USDC against `tokens18` of token.
    function _mockRoute(uint256 tokens18, uint256 usdc6) internal returns (QuoteRoute memory r) {
        MockToken t = new MockToken("MOCK", "MOCK", 0);
        address pool = createAndInitPool(address(t), tokens18, usdc6);
        address lp = address(0x1D0);
        t.mint(lp, tokens18 * 2);
        fundUsdc6(lp, usdc6 * 2);
        mintFullRange(address(t), tokens18, usdc6, lp);
        r = QuoteRoute({
            venue: QuoteVenue.V3,
            quote: address(t),
            pool: pool,
            usdc: USDC,
            fee: 10_000,
            tickSpacing: 0,
            surchargeBps: 0,
            maxPerWindow: type(uint256).max
        });
    }

    function _spotUsdcPerQuoteX96(QuoteRoute memory r) internal view returns (uint256) {
        (uint160 sqrtP,,,,,,) = IUniswapV3Pool(r.pool).slot0();
        uint256 pX96 = Math.mulDiv(sqrtP, sqrtP, Q96);
        // token0/token1 price in raw units is (sqrtP/2^96)^2 = token1 per token0.
        return uint160(r.quote) < uint160(USDC) ? pX96 : Math.mulDiv(Q96, Q96, pX96);
    }

    function _quoteValueUsdc(QuoteRoute memory r, int256 q) internal view returns (int256) {
        uint256 m = q < 0 ? uint256(-q) : uint256(q);
        uint256 v = Math.mulDiv(m, _spotUsdcPerQuoteX96(r), Q96);
        return q < 0 ? -int256(v) : int256(v);
    }

    function _fundQuote(address quote, address who, uint256 amount) internal {
        if (quote == ARGUS) deal(ARGUS, who, amount);
        else MockToken(quote).mint(who, amount);
    }

    // ------------------------------------------------------------- the rung --

    /// @notice ONE SANDWICH around the real converter. Returns the attacker's
    ///         net P&L in USDC units: its quote position valued at the
    ///         post-sandwich spot, plus any USDC left.
    function sandwich(QuoteRoute memory r, uint256 frontQ, uint256 victimQ) external returns (int256 pnl6) {
        bool quoteIs0 = uint160(r.quote) < uint160(USDC);
        RawPoolSwapper atk = new RawPoolSwapper();
        ConvertVictim vic = new ConvertVictim();
        _fundQuote(r.quote, address(atk), frontQ);
        _fundQuote(r.quote, address(vic), victimQ);

        // FRONT: sell exactly the balance - so the clamp charges no surcharge.
        atk.swap(r.pool, quoteIs0, int256(frontQ), _limitFor(quoteIs0), address(atk));
        // VICTIM: the converter sells into the lower price.
        vic.sell(converter, r, victimQ);
        // BACK: buy the quote back with every unit of USDC the front produced.
        uint256 usdcHeld = IERC20(USDC).balanceOf(address(atk));
        if (usdcHeld != 0) atk.swap(r.pool, !quoteIs0, int256(usdcHeld), _limitFor(!quoteIs0), address(atk));

        int256 quoteDelta = int256(IERC20(r.quote).balanceOf(address(atk))) - int256(frontQ);
        pnl6 = _quoteValueUsdc(r, quoteDelta) + int256(IERC20(USDC).balanceOf(address(atk)));
    }

    /// @dev The best EXECUTABLE sandwich at `vppm` of depth, over the front grid.
    function _bestAt(QuoteRoute memory r, uint256 depth, uint256 vppm) internal returns (int256 best, uint256 bestPct) {
        uint256[6] memory frontPct = [uint256(100), 400, 1600, 6400, 25_600, 102_400];
        uint256 v = depth * vppm / 1_000_000;
        best = type(int256).min;
        for (uint256 j; j < frontPct.length; ++j) {
            uint256 f = v * frontPct[j] / 100;
            if (f == 0) continue;
            uint256 snap = vm.snapshotState();
            try this.sandwich(r, f, v) returns (int256 p) {
                if (p > best) {
                    best = p;
                    bestPct = frontPct[j];
                }
            } catch {}
            vm.revertToState(snap);
        }
    }

    function _ladder(QuoteRoute memory r, string memory label) internal returns (int256 atCap) {
        uint256 depth = converter.quoteDepth(r);
        uint256 depthUsdc = uint256(_quoteValueUsdc(r, int256(depth)));
        emit log_named_string("--- ROUTE LADDER", label);
        emit log_named_decimal_uint("  quote-side depth, quote", depth, 18);
        emit log_named_decimal_uint("  quote-side depth, USDC at spot", depthUsdc, 6);

        uint256[12] memory victimPpm =
            [uint256(250), 1000, 2000, 3000, 5000, 8000, 10_000, 11_000, 12_000, 14_000, 16_000, 24_000];
        for (uint256 i; i < victimPpm.length; ++i) {
            (int256 best, uint256 pct) = _bestAt(r, depth, victimPpm[i]);
            if (victimPpm[i] == 5_000) atCap = best;
            emit log_named_string(
                string.concat("  victim ppm ", vm.toString(victimPpm[i])),
                string.concat(
                    "best front ",
                    vm.toString(pct),
                    "% of victim   pnl6 ",
                    vm.toString(best),
                    "   ppm of depth ",
                    vm.toString(best == type(int256).min ? int256(0) : best * 1_000_000 / int256(depthUsdc))
                )
            );
        }
    }

    // ---------------------------------------------------------------- S1-S3 --

    /// @notice S1. THE WORST CASE: no tax anywhere, a 1% pool, full range. The
    ///     5,000 ppm row is the seeded (v3, 1%) tier's cap (the registry's
    ///     `SEEDED_TIER_CAP_PPM`); the assertion is that the best sandwich
    ///     there does not win.
    function test_S1_routeLadderZeroTax() public {
        QuoteRoute memory r = _mockRoute(50_000_000e18, 75_000e6);
        int256 atCap = _ladder(r, "zero-tax mock, 1% v3, full range, ~$75k a side");
        assertLe(atCap, 0, "at the provisional 5,000 ppm cap the best sandwich WINS on a zero-tax 1% route");
    }

    /// @notice S2. DEPTH INVARIANCE: the same token and price, ten times the
    ///     liquidity. If the ppm figures move, one ppm number is the wrong
    ///     shape for a cap that must cover routes of any size.
    function test_S2_routeLadderTenTimesDeeper() public {
        QuoteRoute memory r = _mockRoute(500_000_000e18, 750_000e6);
        int256 atCap = _ladder(r, "zero-tax mock, 1% v3, full range, ~$750k a side");
        assertLe(atCap, 0, "at 5,000 ppm the best sandwich wins on the deeper pool");
    }

    /// @notice S3. REAL ARGUS, its real pool, its 1% taxes live: the control
    ///     that the ladder measures something - the tax should move the
    ///     break-even out relative to S1.
    function test_S3_routeLadderRealArgus() public {
        int256 atCap = _ladder(argusRoute(), "ARGUS/USDC 1% v3, the live pool at the pin");
        assertLe(atCap, 0, "at 5,000 ppm the best sandwich wins on the real ARGUS route");
    }

    // -------------------------------------------------------------------- S4 --

    /// @notice S4. THE JIT ATTACK ON THE CAP'S DENOMINATOR (qa-11 §3.5,
    ///     reasoned there, measured here). An attacker adds a NARROW in-range
    ///     position on the real ARGUS pool, inflating the in-range L the
    ///     converter reads, then a STOLEN keeper converts at minOut 0. The ppm
    ///     budget grows with the injected liquidity; the route's absolute
    ///     ceiling is what stops it.
    function test_S4_jitInflatesTheDepthBudgetAndTheCeilingBindsIt() public {
        // A launch with a large queue: 20M ARGUS of revenue, dealt straight in.
        // Creator and holders only, both quote-side, so a quote-only arrival
        // needs no netting swap and the whole 20M is processed in one crank
        // rather than carried by the netting's own cap.
        ALLOC = [uint16(5_000), 0, 5_000, 0];
        Launched memory L = _launch(portal, ARGUS, 1_625_000e18, 29_250_000e18, 2);
        ArgusV4HookedSplitter7 s = ArgusV4HookedSplitter7(L.splitter);
        deal(ARGUS, L.splitter, IERC20(ARGUS).balanceOf(L.splitter) + 20_000_000e18);
        vm.warp(block.timestamp + 3);
        s.distribute();
        uint256 queued = _queued(s);
        assertGt(queued, ARGUS_CEILING, "fixture: the queue does not exceed the ceiling");

        uint256 depth0 = converter.quoteDepth(argusRoute());
        uint256 budget0 = depth0 * 5_000 / 1_000_000;

        // JIT: +30x the in-range liquidity inside one spacing either side of spot.
        uint128 injected = IUniswapV3Pool(ARGUS_POOL).liquidity() * 30;
        _jit(injected);
        uint256 depth1 = converter.quoteDepth(argusRoute());
        assertGt(depth1, depth0 * 25, "the JIT did not inflate the depth the converter reads");
        uint256 budget1 = depth1 * 5_000 / 1_000_000;
        assertGt(budget1, ARGUS_CEILING, "fixture: the inflated budget does not pass the ceiling");

        (uint256 spent, uint256 got) = _keeperConvert(s, type(uint256).max, 0);
        assertLe(spent, ARGUS_CEILING, "a JIT-inflated depth let a conversion past the ceiling");
        assertGt(spent, budget0, "fixture: the conversion did not use the inflated budget");

        emit log_named_decimal_uint("S4 depth before JIT, ARGUS", depth0, 18);
        emit log_named_decimal_uint("S4 depth after JIT, ARGUS", depth1, 18);
        emit log_named_decimal_uint("S4 ppm budget before, ARGUS", budget0, 18);
        emit log_named_decimal_uint("S4 ppm budget after, ARGUS", budget1, 18);
        emit log_named_decimal_uint("S4 ceiling, ARGUS", ARGUS_CEILING, 18);
        emit log_named_decimal_uint("S4 converted, ARGUS (sale + surcharge)", spent, 18);
        emit log_named_decimal_uint("S4 realised, USDC", got, 6);
    }

    function _jit(uint128 liquidity) internal {
        (, int24 tick,,,,,) = IUniswapV3Pool(ARGUS_POOL).slot0();
        int24 lo = (tick / 200) * 200 - 200;
        int24 hi = lo + 400;
        address lp = address(0x717);
        deal(ARGUS, lp, 1e30);
        fundUsdc6(lp, 10_000_000e6);
        vm.startPrank(lp);
        IERC20(ARGUS).approve(Arc.NPM, type(uint256).max);
        IERC20(USDC).approve(Arc.NPM, type(uint256).max);
        // Sized by amounts rather than L: generous on both sides, and the
        // position manager takes what `liquidity` needs at this range.
        (uint256 a0, uint256 a1) = _amountsFor(liquidity, tick, lo, hi);
        INonfungiblePositionManager(Arc.NPM).mint(
            INonfungiblePositionManager.MintParams({
                token0: USDC,
                token1: ARGUS,
                fee: 10_000,
                tickLower: lo,
                tickUpper: hi,
                amount0Desired: a0,
                amount1Desired: a1,
                amount0Min: 0,
                amount1Min: 0,
                recipient: lp,
                deadline: block.timestamp
            })
        );
        vm.stopPrank();
    }

    /// @dev Upper bounds on the two amounts a position of `liquidity` needs in
    ///      [lo, hi] at `tick`, from the range's own bounds, doubled for margin.
    function _amountsFor(uint128 liquidity, int24, int24 lo, int24 hi) internal pure returns (uint256, uint256) {
        uint160 sa = _sqrtAt(lo);
        uint160 sb = _sqrtAt(hi);
        uint256 a0 = Math.mulDiv(uint256(liquidity) << 96, sb - sa, uint256(sb) * sa);
        uint256 a1 = Math.mulDiv(liquidity, sb - sa, Q96);
        return (a0 * 2, a1 * 2);
    }

    function _sqrtAt(int24 t) internal pure returns (uint160) {
        return TickMath.getSqrtRatioAtTick(t);
    }
}
