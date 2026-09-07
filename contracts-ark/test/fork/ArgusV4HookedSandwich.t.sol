// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ArgusUnits} from "../../src/libraries/ArgusUnits.sol";
import {RewardMode} from "../../src/ArgusV4LaunchConfig.sol";
import {HookedLineBase, HookedSwapper, ThirdPartyLp} from "./ArgusV4HookedLine.t.sol";
import {ArcV4, IStateViewMin, PoolKey} from "../utils/ArcV4.sol";
import {TickMath} from "../../src/libraries/TickMath.sol";

/*//////////////////////////////////////////////////////////////////////////
        THE SLIPPAGE LADDER - DERIVED HERE, NOT IMPORTED

    The netting swap is a protocol swap of a size an observer can compute,
    triggered by a permissionless entry point. That is sandwichable, and the
    only question worth measuring is AT WHAT SIZE, relative to the pool, the
    sandwich stops losing money.

    Everything here runs at taxBps = 0 ON PURPOSE. A launch's tax is paid by
    the attacker on both legs of the sandwich and is the single largest
    deterrent, and taxBps = 0 is a legal launch - so the cap has to be safe
    in the case where that deterrent is absent. Measuring at 500 bps would
    produce a flattering number that does not bound the shipped range.

    DEPTH is defined the way the contract defines it, so the ladder and the
    cap are the same quantity:

        depth1 = L * sqrtP / 2^96      (currency1 that moves sqrtP by 100%)
        depth0 = L * 2^96 / sqrtP      (currency0 that halves sqrtP)

    To first order a swap of x*depth moves sqrtP by x in either direction,
    which is what makes one ppm number cover both.
//////////////////////////////////////////////////////////////////////////*/
contract HookedSandwichLadderTest is HookedLineBase {
    uint256 private constant Q96 = 1 << 96;

    function setUp() public {
        _fork();
    }

    struct Rung {
        uint128 liquidity;
        uint160 sqrtP;
        uint256 depthQuote6;
    }

    function _rung(Launched memory L) internal view returns (Rung memory r) {
        (uint160 sp,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));
        r.sqrtP = sp;
        r.liquidity = IStateViewMin(ArcV4.STATE_VIEW).getLiquidity(_poolId(L));
        // The QUOTE-side depth, whichever currency the quote sorted into.
        r.depthQuote6 = L.tokenIsToken0
            ? Math.mulDiv(r.liquidity, sp, Q96) // quote is currency1
            : Math.mulDiv(r.liquidity, Q96, sp); // quote is currency0
    }

    /// @dev ONE SANDWICH, either direction. `sell` swaps the roles: the
    ///      attacker sells first, the victim sells into the depressed price, the
    ///      attacker buys back. Returns the attacker's net QUOTE P&L, signed.
    ///
    ///      The attacker is funded generously in the currency they start with and
    ///      ends by converting everything back to quote, so the P&L is a single
    ///      number in one currency and no leg is left unvalued.
    function sandwich(Launched memory L, uint256 frontQ6, uint256 victimQ6, bool sell)
        external
        returns (int256 pnl6)
    {
        PoolKey memory k = _key(L);
        bool buyZ = _buyIsZeroForOne(L);

        if (!sell) {
            HookedSwapper atk = _newSwapper(L, frontQ6, 0);
            HookedSwapper vic = _newSwapper(L, victimQ6, 0);
            uint256 q0 = IERC20(ArgusUnits.USDC).balanceOf(address(atk));
            atk.swap(k, buyZ, -int256(frontQ6), _limit(buyZ));
            vic.swap(k, buyZ, -int256(victimQ6), _limit(buyZ));
            uint256 got = IERC20(L.token).balanceOf(address(atk));
            if (got != 0) atk.swap(k, !buyZ, -int256(got), _limit(!buyZ));
            return int256(IERC20(ArgusUnits.USDC).balanceOf(address(atk))) - int256(q0);
        }

        // SELL SIDE. Sizes are named in quote and converted at spot, so the two
        // directions are comparable on one axis.
        uint256 frontT18 = _tokensForQuote(L, frontQ6);
        uint256 victimT18 = _tokensForQuote(L, victimQ6);
        HookedSwapper a2 = _newSwapper(L, 0, frontT18);
        HookedSwapper v2 = _newSwapper(L, 0, victimT18);
        uint256 t0 = IERC20(L.token).balanceOf(address(a2));
        a2.swap(k, !buyZ, -int256(frontT18), _limit(!buyZ));
        v2.swap(k, !buyZ, -int256(victimT18), _limit(!buyZ));
        uint256 q = IERC20(ArgusUnits.USDC).balanceOf(address(a2));
        if (q != 0) a2.swap(k, buyZ, -int256(q), _limit(buyZ));
        // Value the token position that is left, at the post-sandwich spot.
        int256 tokenDelta = int256(IERC20(L.token).balanceOf(address(a2))) - int256(t0);
        return _quoteOfTokenSigned(L, tokenDelta)
            + int256(IERC20(ArgusUnits.USDC).balanceOf(address(a2)));
    }

    function _tokensForQuote(Launched memory L, uint256 q6) internal view returns (uint256) {
        (uint160 sp,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));
        // token is currency0 iff tokenIsToken0.
        return L.tokenIsToken0
            ? Math.mulDiv(Math.mulDiv(q6, Q96, sp), Q96, sp)
            : Math.mulDiv(Math.mulDiv(q6, sp, Q96), sp, Q96);
    }

    function _quoteOfTokenSigned(Launched memory L, int256 t18) internal view returns (int256) {
        (uint160 sp,,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));
        uint256 m = t18 < 0 ? uint256(-t18) : uint256(t18);
        uint256 v = L.tokenIsToken0
            ? Math.mulDiv(Math.mulDiv(m, sp, Q96), sp, Q96)
            : Math.mulDiv(Math.mulDiv(m, Q96, sp), Q96, sp);
        return t18 < 0 ? -int256(v) : int256(v);
    }

    function _ladder(Launched memory L, bool sell, string memory label) internal {
        Rung memory r = _rung(L);
        emit log_named_string("--- LADDER", label);
        emit log_named_uint("  in-range liquidity", r.liquidity);
        emit log_named_uint("  quote-side depth 6", r.depthQuote6);

        // 5,000 is in the grid because it is the SHIPPED CAP. A cap justified by
        // interpolating between two rungs is one rung short of a measurement.
        uint256[12] memory victimPpm =
            [uint256(250), 1000, 2000, 3000, 5000, 8000, 10_000, 11_000, 12_000, 14_000, 16_000, 24_000];
        for (uint256 i; i < victimPpm.length; ++i) {
            _rungRow(L, r, victimPpm[i], sell);
        }
    }

    /// @dev Split out purely for the 0.8.24 stack limit.
    function _rungRow(Launched memory L, Rung memory r, uint256 vppm, bool sell) internal {
        uint256[6] memory frontPct = [uint256(100), 400, 1600, 6400, 25_600, 102_400];
        uint256 v6 = r.depthQuote6 * vppm / 1_000_000;
        if (v6 == 0) return;
        int256 best = type(int256).min;
        uint256 bestPct;
        uint256 unexecutable;
        for (uint256 j; j < frontPct.length; ++j) {
            uint256 f6 = v6 * frontPct[j] / 100;
            if (f6 == 0) continue;
            uint256 snap = vm.snapshotState();
            // A REVERT IS NOT A ZERO-PROFIT SANDWICH, IT IS A SANDWICH THAT
            // COULD NOT BE EXECUTED. The single-sided pool runs the price into
            // the tick range's edge on the sell side, and v4 refuses a swap whose
            // limit is already met. Skipping those is what keeps `best` a maximum
            // over EXECUTABLE attacks rather than over attempted ones.
            try this.sandwich(L, f6, v6, sell) returns (int256 p) {
                if (p > best) {
                    best = p;
                    bestPct = frontPct[j];
                }
            } catch {
                unexecutable++;
            }
            vm.revertToState(snap);
        }
        emit log_named_string(
            string.concat("  victim ppm ", vm.toString(vppm)),
            string.concat(
                "best front ",
                vm.toString(bestPct),
                "% of victim   pnl6 ",
                vm.toString(best),
                "   ppm of depth ",
                vm.toString(best * int256(1_000_000) / int256(r.depthQuote6)),
                "   unexecutable ",
                vm.toString(unexecutable)
            )
        );
    }

    /// @notice THE LADDER, both directions, at zero tax.
    function test_S1_sandwichLadderAtZeroTax() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchLegsWith(0, 1, [uint16(10000), 0, 0, 0], true);
        {
            bool z = _buyIsZeroForOne(L);
            HookedSwapper s = _newSwapper(L, 400_000_000, 0);
            s.swap(_key(L), z, -int256(300_000_000), _limit(z));
        }
        _ladder(L, false, "BUY side, taxBps = 0");
        _ladder(L, true, "SELL side, taxBps = 0");
    }

    /// @notice DEPTH INVARIANCE. Same ladder on a pool ~10x deeper. If the ppm
    ///         break-even moves, a ppm cap is the wrong shape and the number
    ///         below is not transferable.
    function test_S2_depthInvariance() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchLegsWith(0, 1, [uint16(10000), 0, 0, 0], true);
        {
            bool z = _buyIsZeroForOne(L);
            HookedSwapper s = _newSwapper(L, 400_000_000, 0);
            s.swap(_key(L), z, -int256(300_000_000), _limit(z));
        }

        // A third party adds a large in-range position, multiplying the depth
        // without changing the price.
        ThirdPartyLp lp = new ThirdPartyLp();
        fundUsdc6(address(lp), 500_000_000_000);
        deal(L.token, address(lp), 500_000e24);
        (, int24 tick,,) = IStateViewMin(ArcV4.STATE_VIEW).getSlot0(_poolId(L));
        int24 lo = ((tick - 20_000) / 200) * 200;
        int24 hi = ((tick + 20_000) / 200) * 200;
        lp.open(_key(L), lo, hi, int256(uint256(_rung(L).liquidity) * 10));

        _ladder(L, false, "BUY side, ~10x depth, taxBps = 0");
    }

    /// @notice THE CONTROL FOR THE LADDER ITSELF. At taxBps = 900 the same
    ///         attacker pays the launch's tax on both legs. If the ladder is
    ///         measuring anything real, the break-even must move OUT.
    function test_S3_control_taxMovesTheBreakEvenOut() public {
        _setMode(RewardMode.NONE, 0);
        Launched memory L = _launchWith(900, [uint16(10000), 0, 0, 0], true);
        {
            bool z = _buyIsZeroForOne(L);
            HookedSwapper s = _newSwapper(L, 400_000_000, 0);
            s.swap(_key(L), z, -int256(300_000_000), _limit(z));
        }
        _ladder(L, false, "BUY side, taxBps = 900");
    }
}
