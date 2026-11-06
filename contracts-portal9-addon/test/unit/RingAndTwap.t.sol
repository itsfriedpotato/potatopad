// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// Test code: casts of bounded test values throughout.
// forge-lint: disable-start(unsafe-typecast)

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {ArgusV6V4PriceRecorder as R} from "../../src/ArgusV6V4PriceRecorder.sol";
import {MockPoolManager, MockPortal, MockToken} from "../helpers/AddonMocks.sol";

/// @notice A reference model of the recorder: every stored sample kept in plain arrays (no ring), each window integrated
///         directly, piece by piece. It knows nothing of cumulatives or binary search, so it checks both.
contract RingModel is Test {
    address constant SAFE = address(0x5AFE);
    address constant KEEPER = address(0x4EE9);

    MockPoolManager public pm;
    R public rec;
    address public asset;
    bytes32 public poolId;

    uint32[] public ts;
    int24[] public ticks;
    uint128[] public liqs;
    int24 public curTick = 1_000;
    uint128 public curLiq = 1e6;
    uint32 public spacing = 30;
    uint32 public maxAge = 300;
    uint32 public minSamples = 10;
    uint128 public floorLiq = 1_000;
    uint256 public stores;
    uint256 public skips;
    /// @dev The gap rule (round 8 C1): the time of the latest stored sample that came more than maxAge after the one
    ///      before it, with maxAge as it stood at that poke.
    uint256 public gapEnd;
    uint256 public gaps;

    enum Out {
        Ok,
        ZeroWindow,
        Thin,
        Short,
        Stale,
        Few,
        Gap,
        Floor,
        WindowFloor
    }

    constructor() {
        vm.warp(1_800_000_000);
        pm = new MockPoolManager();
        MockPortal portal = new MockPortal();
        MockToken usdc = new MockToken("USDC", 6);
        MockToken a = new MockToken("A", 18);
        asset = address(a);
        rec = new R(SAFE, address(portal), IPoolManager(address(pm)), address(usdc));
        (address c0, address c1) = asset < address(usdc) ? (asset, address(usdc)) : (address(usdc), asset);
        PoolKey memory key = PoolKey(Currency.wrap(c0), Currency.wrap(c1), 2500, 50, IHooks(address(0)));
        poolId = PoolId.unwrap(key.toId());
        _push();
        vm.startPrank(SAFE);
        rec.setKeeper(KEEPER, true);
        rec.addFeed(key, asset, spacing, maxAge, minSamples, floorLiq);
        vm.stopPrank();
        ts.push(uint32(vm.getBlockTimestamp()));
        ticks.push(curTick);
        liqs.push(curLiq);
    }

    function _push() internal {
        pm.setPool(poolId, TickMath.getSqrtPriceAtTick(curTick), curTick, curLiq);
    }

    // ---------------------------------------------------------------- the handler's actions
    function move(int24 tickSeed, uint128 liqSeed) public {
        curTick = int24(bound(tickSeed, -887_272, 887_272));
        curLiq = _liq(liqSeed);
        _push();
    }

    /// @dev Mostly near the floors; often exactly 0; sometimes anywhere in uint128, for the cap and the scale.
    function _liq(uint128 seed) internal pure returns (uint128) {
        uint256 pick = seed % 8;
        if (pick == 0) return 0;
        if (pick == 1) return uint128(bound(seed, 1, type(uint128).max));
        return uint128(bound(seed, 1, 1e7));
    }

    function warpMoveAndPoke(uint32 dtSeed, int24 tickSeed, uint128 liqSeed) public {
        warp(dtSeed);
        curTick = int24(bound(tickSeed, -887_272, 887_272));
        curLiq = _liq(liqSeed);
        _push();
        poke();
    }

    function warp(uint32 dtSeed) public {
        vm.warp(vm.getBlockTimestamp() + bound(dtSeed, 1, 3 * spacing));
    }

    function poke() public returns (bool stored) {
        vm.prank(KEEPER);
        stored = rec.pokeChecked(asset, curTick, 0);
        if (stored) {
            ++stores;
            if (vm.getBlockTimestamp() - ts[ts.length - 1] > maxAge) {
                gapEnd = vm.getBlockTimestamp();
                ++gaps;
            }
            ts.push(uint32(vm.getBlockTimestamp()));
            ticks.push(curTick);
            liqs.push(curLiq);
        } else {
            ++skips;
        }
    }

    function warpAndPoke(uint32 dtSeed, int24 tickSeed) public {
        warp(dtSeed);
        curTick = int24(bound(tickSeed, -887_272, 887_272));
        _push();
        poke();
    }

    function setParams(uint32 s, uint32 age, uint32 samples, uint128 floorSeed) public {
        spacing = uint32(bound(s, 1, 120));
        maxAge = uint32(bound(age, spacing, uint256(spacing) * 10));
        minSamples = uint32(bound(samples, 1, 40));
        floorLiq = uint128(bound(floorSeed, 1, 1e6));
        vm.prank(SAFE);
        rec.setFeedParams(asset, spacing, maxAge, minSamples, floorLiq);
    }

    // ---------------------------------------------------------------- the model's answer
    function count() external view returns (uint256) {
        return ts.length;
    }

    /// @dev One interval's term: the model's own arithmetic, no cumulative.
    function _term(uint256 dt, uint128 l) internal pure returns (uint256 down, uint256 up) {
        if (l == 0) return (dt << 192, dt << 192);
        down = (dt << 128) / l;
        up = down + ((dt << 128) % l == 0 ? 0 : 1);
    }

    /// @dev What `consult(window)` must do, and the exact floored mean tick when it must succeed.
    function model(uint32 window) public view returns (Out out, int24 mean) {
        (out, mean,,) = modelFull(window);
    }

    /// @return out The outcome.
    /// @return mean The mean tick.
    /// @return hm The harmonic mean, from each interval's floored term.
    /// @return hmLow The mean from each term rounded UP instead: at or below the exact harmonic mean.
    function modelFull(uint32 window) public view returns (Out out, int24 mean, uint128 hm, uint128 hmLow) {
        if (window == 0) return (Out.ZeroWindow, 0, 0, 0);
        if (uint256(minSamples) * 2 * spacing < window) return (Out.Thin, 0, 0, 0);
        uint256 len = ts.length;
        uint256 nowTs = vm.getBlockTimestamp();
        uint256 target = nowTs - window;
        uint256 last = len - 1;
        if (ts[last] > target) {
            uint256 oldest = len > 256 ? len - 256 : 0;
            if (ts[oldest] > target) return (Out.Short, 0, 0, 0);
        }
        if (nowTs - ts[last] > maxAge) return (Out.Stale, 0, 0, 0);
        // walk back from the newest sample: each holds its tick from its time to the next sample's
        int256 sum;
        uint256 sumDown;
        uint256 sumUp;
        uint256 end = nowTs;
        uint256 inside;
        uint256 i = len;
        while (i > 0) {
            --i;
            uint256 start = ts[i] > target ? ts[i] : target;
            sum += int256(ticks[i]) * int256(end - start);
            (uint256 down, uint256 up) = _term(end - start, liqs[i]);
            sumDown += down;
            sumUp += up;
            end = start;
            if (ts[i] > target) ++inside;
            else break;
        }
        if (inside < minSamples) return (Out.Few, 0, 0, 0);
        if (gapEnd > target) return (Out.Gap, 0, 0, 0);
        if (liqs[last] < floorLiq) return (Out.Floor, 0, 0, 0);
        uint256 full = (uint256(window) << 128) / sumDown;
        hm = full > type(uint128).max ? type(uint128).max : uint128(full);
        uint256 low = (uint256(window) << 128) / sumUp;
        hmLow = low > type(uint128).max ? type(uint128).max : uint128(low);
        if (hm < floorLiq) return (Out.WindowFloor, 0, hm, hmLow);
        int256 w = int256(uint256(window));
        int256 q = sum / w;
        if (sum < 0 && sum % w != 0) --q;
        // forge-lint: disable-next-line(unsafe-typecast) -- a mean of int24 ticks
        return (Out.Ok, int24(q), hm, hmLow);
    }

    /// @dev Consult must agree with the model, in outcome and in value.
    function check(uint32 window) public view {
        (Out want, int24 wantMean, uint128 wantHm, uint128 wantLow) = modelFull(window);
        try rec.consult(asset, window) returns (int24 m, uint128 h, uint128 l, uint128, uint128, bool) {
            require(want == Out.Ok, "consult passed where the model refuses");
            require(m == wantMean, "the mean tick differs from the model's");
            require(h == wantHm, "the harmonic mean differs from the model's");
            require(h >= wantLow, "the harmonic mean is below the exact one's lower bound");
            require(h >= floorLiq, "a mean under the floor was returned");
            require(l == liqs[liqs.length - 1], "the latest liquidity differs");
        } catch (bytes memory e) {
            bytes4 sel = bytes4(e);
            bytes4 wantSel;
            if (want == Out.ZeroWindow) wantSel = R.ZeroWindow.selector;
            else if (want == Out.Thin) wantSel = R.WindowTooThin.selector;
            else if (want == Out.Short) wantSel = R.ShortHistory.selector;
            else if (want == Out.Stale) wantSel = R.Stale.selector;
            else if (want == Out.Few) wantSel = R.TooFewSamples.selector;
            else if (want == Out.Gap) wantSel = R.GapInWindow.selector;
            else if (want == Out.Floor) wantSel = R.LiquidityBelowFloor.selector;
            else if (want == Out.WindowFloor) wantSel = R.WindowLiquidityBelowFloor.selector;
            else revert("consult refused where the model passes");
            require(sel == wantSel, "consult refused with another reason than the model's");
            if (want == Out.WindowFloor) {
                (uint128 gotHm, uint128 gotFloor) = abi.decode(_args(e), (uint128, uint128));
                require(gotHm == wantHm && gotFloor == floorLiq, "the refusal's mean differs from the model's");
            }
        }
    }

    function _args(bytes memory e) internal pure returns (bytes memory a) {
        a = new bytes(e.length - 4);
        for (uint256 i; i < a.length; ++i) {
            a[i] = e[i + 4];
        }
    }
}

/// @notice Fuzz: random keeper histories against the model, long enough to wrap the ring.
contract RingFuzzTest is Test {
    function _run(uint256 seed, uint256 steps, uint32[4] memory windows) internal {
        RingModel m = new RingModel();
        uint256 s = seed;
        for (uint256 i; i < steps; ++i) {
            s = uint256(keccak256(abi.encode(s, i)));
            uint256 pick = s % 16;
            // forge-lint: disable-start(unsafe-typecast) -- random seeds: every value is bounded by the handler
            if (pick == 0) {
                m.move(int24(uint24(s >> 8)), uint128(s >> 64));
            } else if (pick == 1) {
                m.warp(uint32(s >> 8));
            } else if (pick == 2) {
                m.poke();
            } else if (pick == 3 && i % 37 == 0) {
                m.setParams(uint32(s >> 8), uint32(s >> 40), uint32(s >> 72), uint128(s >> 104));
            } else if (pick < 10) {
                m.warpMoveAndPoke(uint32(s >> 8), int24(uint24(s >> 40)), uint128(s >> 64));
            } else {
                m.warpAndPoke(uint32(s >> 8), int24(uint24(s >> 40)));
            }
            // forge-lint: disable-end(unsafe-typecast)
            if (i % 11 == 0 || i + 1 == steps) {
                for (uint256 w; w < windows.length; ++w) {
                    m.check(windows[w]);
                }
            }
        }
    }

    function testFuzz_ring_matchesModel_acrossAWrap(uint256 seed) public {
        _run(seed, 320, [uint32(600), 300, 37, uint32(seed % 8_000)]);
    }

    function testFuzz_ring_arbitraryWindow(uint256 seed, uint32 window) public {
        _run(seed, 60, [uint32(600), window, uint32(bound(window, 0, 4_000)), 1]);
    }

    /// @dev A held tick at the extremes: means at MIN_TICK and MAX_TICK never overflow or round out of range.
    function testFuzz_ring_extremeHeldTicks(bool high, uint32 window) public {
        RingModel m = new RingModel();
        int24 t = high ? int24(887_272) : int24(-887_272);
        m.move(t, 1e6);
        for (uint256 i; i < 300; ++i) {
            m.warpAndPoke(uint32(30), t);
        }
        uint32 w = uint32(bound(window, 1, 600));
        m.check(w);
        (RingModel.Out out, int24 mean) = m.model(w);
        if (out == RingModel.Out.Ok) assertEq(mean, t);
    }
}

/// @notice Invariants: the ring, against the model, after every action of a random campaign.
contract RingInvariantTest is Test {
    RingModel m;

    function setUp() public {
        m = new RingModel();
        // close to the wrap: every campaign crosses slot 255
        for (uint256 i; i < 250; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast) -- a small tick
            m.warpAndPoke(uint32(30 + i % 7), int24(int256(i)) * 100 - 12_000);
        }
        bytes4[] memory sel = new bytes4[](6);
        sel[0] = RingModel.warpAndPoke.selector;
        sel[1] = RingModel.warp.selector;
        sel[2] = RingModel.move.selector;
        sel[3] = RingModel.poke.selector;
        sel[4] = RingModel.setParams.selector;
        sel[5] = RingModel.warpMoveAndPoke.selector;
        targetSelector(FuzzSelector({addr: address(m), selectors: sel}));
        targetContract(address(m));
    }

    function invariant_consultAgreesWithTheModel() public view {
        m.check(600);
        m.check(120);
    }

    function invariant_gapEndAsModelled() public view {
        assertEq(m.rec().gapEndOf(m.asset()), m.gapEnd(), "gapEndOf");
    }

    function invariant_ringBookkeeping() public view {
        R.Feed memory f = m.rec().feed(m.asset());
        uint256 n = m.count();
        assertEq(f.card, n < 256 ? n : 256, "card");
        assertEq(f.index, (n - 1) % 256, "index");
        assertEq(f.lastTick, m.ticks(n - 1), "lastTick");
        R.Observation memory o = m.rec().observation(m.asset(), f.index);
        assertEq(o.n, n, "stored samples");
        assertEq(o.ts, m.ts(n - 1), "latest ts");
        assertEq(o.liq, m.liqs(n - 1), "latest liq");
    }

    function invariant_ringOrderAndCumulative() public view {
        R.Feed memory f = m.rec().feed(m.asset());
        uint256 n = m.count();
        // the newest few observations: strictly increasing times, spacing respected at its time, exact cumulative steps
        uint256 span = n < 6 ? n : 6;
        for (uint256 k = 1; k < span; ++k) {
            R.Observation memory b = m.rec().observation(m.asset(), (uint256(f.index) + 256 - k + 1) % 256);
            R.Observation memory a = m.rec().observation(m.asset(), (uint256(f.index) + 256 - k) % 256);
            assertGt(b.ts, a.ts, "times increase");
            assertEq(b.n, a.n + 1, "one sample each");
            int256 step = int256(m.ticks(n - k - 1)) * int256(uint256(b.ts - a.ts));
            assertEq(int256(b.tickCum) - int256(a.tickCum), step, "the cumulative grew at the held tick");
            uint256 dt = b.ts - a.ts;
            uint128 held = m.liqs(n - k - 1);
            uint256 term = held == 0 ? dt << 192 : (dt << 128) / held;
            assertEq(b.secPerLiqCum - a.secPerLiqCum, term, "the Q128 cumulative grew at the held liquidity");
        }
    }
}
