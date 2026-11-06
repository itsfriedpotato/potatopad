// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {IArgusV6PriceReader} from "../../src/interfaces/IArgusV6PriceReader.sol";
import {ArgusV6PriceMath} from "../../src/libraries/ArgusV6PriceMath.sol";
import {P1cBase} from "./P1cBase.sol";

/// @notice A registry stand-in that burns all the gas it is given (I-16: a gas-starved bond read never reverts a swap).
contract GasGuzzler {
    fallback() external {
        uint256 x;
        while (true) {
            x = uint256(keccak256(abi.encode(x)));
        }
    }
}

/// @notice The live-USD bond on the hook (R-HOOK-7, R-MCAP-7, with the QuoteRegistry's shared bond price R-QR-7):
///         public-class swaps only, the block-opening tick, the cached level and its adaptive refresh, the confirming
///         read, the permanent latch, USD quotes never reading an oracle, and every oracle failure leaving the swap
///         intact (I-15, I-16). Both token orderings, 6/8/18-decimal quotes.
/// forge-config: default.isolate = true
contract ArgusV6TaxHookBondTest is P1cBase {
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant SNIPER = address(0x5419E);

    // ---------------------------------------------------------------- helpers
    /// @dev Market cap (USD, 1e18) at pool tick `t`: the hook's own formula, computed independently here.
    function _mcap(L memory l, int24 t, uint256 priceUsd) internal pure returns (uint256) {
        uint256 tokenPrice =
            ArgusV6PriceMath.usdPerWholeToken(TickMath.getSqrtPriceAtTick(t), !l.q0, 18, l.dec);
        return tokenPrice * 1e9 * priceUsd / 1e18;
    }

    function _past(L memory l, int24 a, int24 b) internal pure returns (bool) {
        return l.q0 ? a <= b : a >= b;
    }

    function _level(L memory l) internal view returns (int24 t, uint256 at) {
        return l.hook.bondTickLive();
    }

    /// @dev Push the price past the bond level in one public buy.
    function _pump(L memory l, address who) internal {
        _swap(l, who, true, -int256(30_000 * 10 ** l.dec * 1e18 / l.priceUsd));
    }

    function _bondCfg(uint8 dec, bool low, bool usd) internal pure returns (Cfg memory c) {
        c = _cfg(dec, low, 100, 100);
        c.usd = usd;
        c.snipe = new address[](1);
        c.snipe[0] = SNIPER;
    }

    // ================================================================ R-HOOK-7, R-MCAP-7: the latch
    /// @notice R-HOOK-7 / R-MCAP-7 (USD quote, so no oracle at all): the latch reads the BLOCK-OPENING tick, so a pump
    ///         does not bond in its own block; in the next block the FULL class (lane executor, Portal SEED) and the
    ///         SURCHARGE-ONLY class (Portal OPENING) never latch (a snipe-listed origin, SURCHARGE-ONLY only inside the
    ///         3-second window: `test_R_HOOK_4_snipeListedSurchargeOnlyOnlyWhileWindowLive`); the first PUBLIC swap does,
    ///         emitting `Bonded(poolId, openTick, mcapUsd, $1)` with mcap >= $45,000. The latch is permanent: a full
    ///         sell-off does not clear it. A USD launch never calls the registry (R-MCAP-7: fixed at launch). R-MCAP-4
    ///         (hook side): the bond is a flag and an event only; nothing else happens at the latch.
    function test_R_HOOK_7_latchPublicOnlyAtBlockOpeningTickPermanent() public {
        vm.expectCall(address(reg), abi.encodeWithSelector(IArgusV6QuoteRegistry.bondPriceUsd.selector), 0);
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_bondCfg(6, o == 0, true));
            vm.warp(vm.getBlockTimestamp() + 3);
            vm.roll(vm.getBlockNumber() + 1);
            _pump(l, ALICE);
            assertTrue(_past(l, _tick(l), l.tickBond), "pumped past the bond");
            _swap(l, BOB, true, -int256(1e6));
            assertFalse(l.hook.bonded(), "not in the pump's own block (its opening tick was below)");

            vm.roll(vm.getBlockNumber() + 1);
            _swapVia(executor, l, BOB, true, -int256(1e6), "");
            _portalSwap(l, true, -int256(1e6), l.hook.SEED(), DEAD);
            _portalSwap(l, true, -int256(1e6), l.hook.OPENING(), DEAD);
            assertFalse(l.hook.bonded(), "no exempt class latches");

            int24 open = _tick(l);
            (,,, uint256 lb) = l.hook.checkpoint();
            assertGt(vm.getBlockNumber(), lb);
            bytes32 pid = l.hook.poolId();
            uint256 expectMcap = _mcap(l, _openTick(l), 1e18);
            assertGe(expectMcap, BOND_MCAP_USD);
            vm.recordLogs();
            _swap(l, BOB, false, -int256(1e18));
            assertTrue(l.hook.bonded(), "the first public swap latches");
            _assertBondedLog(address(l.hook), pid, expectMcap, 1e18);
            open;

            // Permanent: sell everything back, new block, more swaps: still bonded.
            _swap(l, ALICE, false, -int256(l.token.balanceOf(ALICE)));
            vm.roll(vm.getBlockNumber() + 1);
            _swap(l, BOB, true, -int256(1e6));
            assertTrue(l.hook.bonded(), "permanent");
        }
    }

    function _openTick(L memory l) internal view returns (int24 t) {
        (t,,,) = l.hook.checkpoint();
    }

    function _assertBondedLog(address hook, bytes32 pid, uint256 mcap, uint256 price) internal view {
        (bool found, bytes32 topic1, bytes memory data) = _bondedLog(hook);
        assertTrue(found, "Bonded emitted");
        assertEq(topic1, pid);
        (, uint256 m, uint256 p) = abi.decode(data, (int24, uint256, uint256));
        assertEq(m, mcap, "Bonded mcap");
        assertEq(p, price, "Bonded quote price");
        assertGe(m, BOND_MCAP_USD);
    }

    /// @dev The `Bonded` log `hook` emitted since `vm.recordLogs()` (the latch is permanent: at most one). Its own frame,
    ///      apart from the assertions: under via-IR (v2.13) the `Vm.Log[]` decoder inlined into one function with the
    ///      assertions was too deep in the stack.
    function _bondedLog(address hook) internal view returns (bool found, bytes32 topic1, bytes memory data) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == hook && logs[i].topics[0] == IArgusV6TaxHook.Bonded.selector) {
                (found, topic1, data) = (true, logs[i].topics[1], logs[i].data);
            }
        }
    }

    /// @notice R-MCAP-7: a buy-and-sell round trip inside one block cannot earn the badge; the price has to be held
    ///         across a block boundary.
    function test_R_MCAP_7_roundTripInOneBlockNeverLatches() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_bondCfg(6, o == 0, true));
            vm.warp(vm.getBlockTimestamp() + 3);
            vm.roll(vm.getBlockNumber() + 1);
            _pump(l, ALICE);
            _swap(l, ALICE, false, -int256(l.token.balanceOf(ALICE)));
            assertFalse(_past(l, _tick(l), l.tickBond));
            vm.roll(vm.getBlockNumber() + 1);
            _swap(l, BOB, true, -int256(1e6));
            assertFalse(l.hook.bonded());
        }
    }

    // ================================================================ R-MCAP-7: the cached level and its refresh
    /// @notice R-MCAP-3 option (B), live USD, as specified by R-MCAP-7 / R-QR-7 (a priced quote, 18 and 8 decimals,
    ///         both orderings): the cached level is refreshed
    ///         only by the first public swap after the interval - ~1,200 blocks far from the bond, ~120 within 4x of it -
    ///         from the shared bond price; the new level is the tick of $45,000 at the new quote price. A quote price
    ///         rise alone can bond a launch (accepted, §15): the refresh moves the level past the price and the same swap
    ///         confirms against the shared price.
    function test_R_MCAP_7_refreshIntervalsAndQuoteRiseBonds() public {
        uint8[2] memory decs = [uint8(18), 8];
        for (uint256 d; d < 2; ++d) {
            for (uint256 o; o < 2; ++o) {
                L memory l = _launch(_bondCfg(decs[d], o == 0, false));
                vm.warp(vm.getBlockTimestamp() + 3);
                (int24 lvl0, uint256 at0) = _level(l);
                assertEq(lvl0, l.tickBond);
                // Far from the bond (~18x below): 1,200 blocks.
                vm.roll(at0 + 1_199);
                _swap(l, BOB, true, -int256(10 ** l.dec));
                (, uint256 at1) = _level(l);
                assertEq(at1, at0, "not yet due");
                vm.roll(at0 + 1_200);
                _setQuotePrice(l, 4e18); // the quote doubles
                _swap(l, BOB, true, -int256(10 ** l.dec));
                (int24 lvl2, uint256 at2) = _level(l);
                assertEq(at2, vm.getBlockNumber(), "refreshed at 1,200 blocks");
                assertEq(lvl2, l.hook.bondTickForPrice(4e18), "the level of $45k at the new price");
                assertFalse(l.hook.bonded());

                // The quote rises 20x (from $2): the token's USD mcap is now above $45k without any buying.
                _setQuotePrice(l, 40e18);
                vm.roll(at2 + 1_199);
                _swap(l, BOB, true, -int256(10 ** l.dec));
                assertFalse(l.hook.bonded(), "the level is stale but the refresh is not due");
                vm.roll(at2 + 1_201);
                _swap(l, BOB, true, -int256(10 ** l.dec));
                assertTrue(l.hook.bonded(), "a quote rise alone bonds the launch (R-MCAP-7, accepted in section 15)");
            }
        }
    }

    /// @notice R-MCAP-7 + R-QR-7, v2.12 (P1c Q-C3): the refresh reads `bondPriceUsd(quote, interval - 1)`, so a stored
    ///         shared price is reused only while it is YOUNGER than one interval. Both sides of the boundary:
    ///         - a refresh landing exactly `interval` (1,200) blocks after the shared price was stored re-reads the pool
    ///           and stores the new price (the old one is not reused, so the level never lags by more than one interval);
    ///         - a refresh by another launch on the same quote when the stored price is `interval - 1` (1,199) blocks old
    ///           reuses it: no pool read.
    function test_R_MCAP_7_refreshReusesSharedPriceOnlyWhileYoungerThanOneInterval() public {
        L memory a = _launch(_bondCfg(18, true, false));
        L memory b = _launchOnQuote(a);
        (, uint256 at0) = _level(a);
        vm.roll(at0 + 1_200);
        a.hook.refreshBond(); // reads and stores the shared price (none stored yet)
        (uint256 p1, uint256 u1) = reg.bondPrice(address(a.quote));
        assertEq(u1, vm.getBlockNumber());
        assertEq(p1, 2e18);

        // Side 1: age == interval -> re-read.
        _setQuotePrice(a, 3e18);
        vm.roll(u1 + 1_200);
        a.hook.refreshBond(); // a fresh pool read: the stored price moves to this block and the new value
        (uint256 p2, uint256 u2) = reg.bondPrice(address(a.quote));
        assertEq(u2, vm.getBlockNumber(), "age == interval: the stored price is not reused");
        assertEq(p2, 3e18);
        (int24 lvlA, uint256 atA) = _level(a);
        assertEq(atA, vm.getBlockNumber());
        assertEq(lvlA, a.hook.bondTickForPrice(3e18));

        // Side 2: age == interval - 1 -> reused by launch b (due since at0, far interval), no pool read.
        _setQuotePrice(a, 5e18);
        vm.roll(u2 + 1_199);
        vm.expectCall(address(reader), abi.encodeWithSelector(IArgusV6PriceReader.read.selector), 0);
        b.hook.refreshBond();
        (uint256 p3, uint256 u3) = reg.bondPrice(address(a.quote));
        assertEq(u3, u2, "age == interval - 1: reused");
        assertEq(p3, 3e18);
        (int24 lvlB, uint256 atB) = _level(b);
        assertEq(atB, vm.getBlockNumber(), "b's interval restarted");
        assertEq(lvlB, b.hook.bondTickForPrice(3e18));
    }

    /// @notice R-MCAP-7, v2.13 (P1d Q-D9): the latch's CONFIRMING read uses the same `interval - 1` maxAge as the refresh
    ///         (119 blocks near the bond). The level is fresh (no refresh due), the block opens past it, and the shared
    ///         price ($2) was stored by a keeper at block `u`; the pool now says the quote fell far enough that the tick is
    ///         below $45,000. Both orderings,
    ///         both sides of the boundary:
    ///         - at `u + 119` the stored $2 price is reused (no pool read) and the swap latches;
    ///         - at `u + 120` the stored price is too old: the confirm re-reads the pool, stores the fallen price, and does
    ///           NOT latch.
    function test_R_MCAP_7_latchConfirmMaxAgeIsIntervalMinusOne() public {
        for (uint256 o; o < 2; ++o) {
            (L memory l, uint256 u, uint256 fell) = _heldPastAFreshLevel(o == 0);
            uint256 snap = vm.snapshotState();
            // Side 1: age 119 -> reused, no pool read, latches. (Level age 118 < 120: no refresh is due.)
            _confirmAt(l, u + 119);
            assertTrue(l.hook.bonded(), "age == interval - 1: the stored $2 confirms (a re-read would refuse)");
            _assertShared(l, 2e18, u, "no pool read: the stored price is unchanged");
            // Side 2: age 120 -> the confirm re-reads the pool and refuses. (Level age 119: still not due.)
            vm.revertToState(snap);
            _confirmAt(l, u + 120);
            assertFalse(l.hook.bonded(), "age == interval: re-read, the fallen price does not confirm");
            _assertShared(l, fell, vm.getBlockNumber(), "the confirm read the pool and stored the fresh price");
            (, uint256 at2) = _level(l);
            assertEq(at2, u + 1, "the level was not refreshed (not due): the confirm alone read the pool");
        }
    }

    /// @dev A priced launch whose level was refreshed at `u + 1` from a shared price ($2) a keeper stored at `u`, pumped
    ///      past that level in block `u + 1`; the pool then reports `fell`, at which the held tick is below $45,000.
    function _heldPastAFreshLevel(bool quoteLow) internal returns (L memory l, uint256 u, uint256 fell) {
        l = _launch(_bondCfg(18, quoteLow, false));
        (, uint256 at0) = _level(l);
        vm.warp(vm.getBlockTimestamp() + 3); // past the surcharge window: ALICE and BOB are public
        vm.roll(at0 + 1_200);
        reg.refreshBondPrice(address(l.quote)); // a keeper stores the shared price ($2) at block u
        uint256 stored;
        (stored, u) = reg.bondPrice(address(l.quote));
        assertEq(stored, 2e18);
        vm.roll(u + 1);
        l.hook.refreshBond(); // due since the launch: reuses the stored price, the level is fresh at u + 1
        (int24 lvl, uint256 at1) = _level(l);
        assertEq(at1, u + 1);
        _pump(l, ALICE); // same block: its own opening tick is below the level, nothing latches
        assertFalse(l.hook.bonded());
        assertTrue(_past(l, _tick(l), lvl), "held past the level into the next blocks");
        // A fresh read would refuse the bond: the quote falls to half the price at which this tick is $45,000.
        uint256 m2 = _mcap(l, _tick(l), 2e18);
        assertGt(m2, BOND_MCAP_USD, "at $2 the tick is past $45,000");
        fell = 2e18 * BOND_MCAP_USD / m2 / 2;
        assertLt(_mcap(l, _tick(l), fell), BOND_MCAP_USD, "at the fallen price it is not");
        _setQuotePrice(l, fell);
    }

    function _confirmAt(L memory l, uint256 blockNumber) internal {
        vm.roll(blockNumber);
        _swap(l, BOB, true, -int256(1e18));
    }

    function _assertShared(L memory l, uint256 price, uint256 at, string memory why) internal view {
        (uint256 p, uint256 updatedAt) = reg.bondPrice(address(l.quote));
        assertEq(updatedAt, at, why);
        assertEq(p, price, why);
    }

    /// @notice R-HOOK-4 / R-HOOK-7, v2.12 (P1c Q-C1): a snipe-listed origin is SURCHARGE-ONLY from `launchBlock + 1` only
    ///         WHILE the 3-second surcharge window is live; after it, it is an ordinary public trader. Both sides of the
    ///         boundary, in the same block (the block-opening tick is past the bond in both):
    ///         - at second 2 (surcharge 19 bps) the listed origin pays no surcharge and its swap neither refreshes nor
    ///           latches the bond;
    ///         - at second 3 its swap is public: it latches (USD quote) and refreshes the level (priced quote).
    function test_R_HOOK_4_snipeListedSurchargeOnlyOnlyWhileWindowLive() public {
        // The latch, both orderings, USD quote.
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_bondCfg(6, o == 0, true));
            uint256 t0 = vm.getBlockTimestamp();
            vm.warp(t0 + 2);
            vm.roll(vm.getBlockNumber() + 1);
            _pump(l, ALICE); // public, pays the 19 bps surcharge; its own block's opening tick is below the bond
            vm.roll(vm.getBlockNumber() + 1);
            assertTrue(_past(l, _openTickNow(l), l.tickBond), "the block opens past the bond");
            assertEq(l.hook.currentSurchargeBps(SNIPER, true), 0, "listed: no surcharge in the window");
            assertGt(l.hook.currentSurchargeBps(BOB, true), 0, "public: surcharge live");
            uint256 routerBefore = _claims(l, address(router));
            _swap(l, SNIPER, true, -int256(1e6));
            assertEq(_claims(l, address(router)), routerBefore, "no surcharge, no reclassification (holder present)");
            assertFalse(l.hook.bonded(), "second 2: SURCHARGE-ONLY never latches");

            vm.warp(t0 + 3); // same block: the window has passed
            assertEq(l.hook.currentSurchargeBps(BOB, true), 0);
            _swap(l, SNIPER, true, -int256(1e6));
            assertTrue(l.hook.bonded(), "second 3: the listed origin is public and latches");
        }
        // The refresh, priced quote.
        L memory p = _launch(_bondCfg(18, false, false));
        uint256 t1 = vm.getBlockTimestamp();
        (int24 lvl0, uint256 at0) = _level(p);
        _setQuotePrice(p, 4e18);
        vm.warp(t1 + 2);
        vm.roll(at0 + 1_200);
        _swap(p, SNIPER, true, -int256(1e18));
        (int24 lvl1, uint256 at1) = _level(p);
        assertEq(at1, at0, "second 2: SURCHARGE-ONLY never refreshes");
        assertEq(lvl1, lvl0);
        vm.warp(t1 + 3);
        _swap(p, SNIPER, true, -int256(1e18));
        (int24 lvl2, uint256 at2) = _level(p);
        assertEq(at2, vm.getBlockNumber(), "second 3: public, refreshes");
        assertEq(lvl2, p.hook.bondTickForPrice(4e18));
    }

    /// @dev The opening tick the next swap in this block will see (the current tick if none ran yet).
    function _openTickNow(L memory l) internal view returns (int24) {
        (int24 open,, uint256 tb,) = l.hook.checkpoint();
        return tb == vm.getBlockNumber() ? open : _tick(l);
    }

    /// @notice R-MCAP-7: within 4x of the level the interval is ~120 blocks.
    function test_R_MCAP_7_nearIntervalIs120Blocks() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_bondCfg(18, o == 0, false));
            vm.warp(vm.getBlockTimestamp() + 3);
            // Buy to within 4x of the level (about 1/3 of the way to the bond in price).
            _swap(l, ALICE, true, -int256(3_000e18));
            int24 t = _tick(l);
            int256 dist = l.q0 ? int256(t) - l.tickBond : int256(l.tickBond) - t;
            assertLt(dist, 13_863, "within 4x");
            assertGt(dist, 0, "not past");
            (, uint256 at0) = _level(l);
            vm.roll(at0 + 119);
            _swap(l, BOB, true, -int256(1e18));
            (, uint256 at1) = _level(l);
            assertEq(at1, at0);
            vm.roll(at0 + 120);
            _swap(l, BOB, true, -int256(1e18));
            (, uint256 at2) = _level(l);
            assertEq(at2, vm.getBlockNumber(), "near: refreshed at 120 blocks");
        }
    }

    /// @notice R-MCAP-7 "never falsely": a stale level that is too LOW (the quote fell since the last refresh) lets the
    ///         comparison say "past", but the confirming read - the shared price, refreshed because it is older than
    ///         the near-bond interval - shows mcap < $45,000, so nothing latches. The next due refresh corrects the
    ///         level.
    function test_R_MCAP_7_confirmingReadPreventsFalseBond() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_bondCfg(18, o == 0, false));
            vm.warp(vm.getBlockTimestamp() + 3);
            _setQuotePrice(l, 0.2e18); // the quote falls 10x: the cached level (at $2) is now far too low
            vm.roll(vm.getBlockNumber() + 1);
            _pump(l, ALICE); // past the stale level, below the true bond
            assertTrue(_past(l, _tick(l), l.tickBond));
            vm.roll(vm.getBlockNumber() + 1);
            _swap(l, BOB, true, -int256(1e18));
            assertFalse(l.hook.bonded(), "the confirming read refuses a false bond");
            (uint256 shared, uint256 upd) = reg.bondPrice(address(l.quote));
            assertEq(shared, 0.2e18, "the confirm refreshed the shared price");
            assertEq(upd, vm.getBlockNumber());
        }
    }

    /// @notice R-QR-7 through the hook: two launches on one quote, both due in the same block, cause ONE pool read; the
    ///         second reuses the shared price.
    function test_R_QR_7_twoLaunchesOneRead() public {
        L memory a = _launch(_bondCfg(18, true, false));
        // A second launch on the same quote: reuse the quote by re-pointing it (same address, same pool).
        L memory b = _launchOnQuote(a);
        vm.warp(vm.getBlockTimestamp() + 3);
        (, uint256 at) = _level(a);
        vm.roll(at + 1_200);
        vm.expectCall(address(reader), abi.encodeWithSelector(IArgusV6PriceReader.read.selector), 1);
        _swap(a, BOB, true, -int256(1e18));
        _swap(b, BOB, true, -int256(1e18));
        (, uint256 atA) = _level(a);
        (, uint256 atB) = _level(b);
        assertEq(atA, vm.getBlockNumber());
        assertEq(atB, vm.getBlockNumber());
    }

    /// @dev A second launch on `a`'s quote (same registry entry): new token, escrow, locker, hook.
    function _launchOnQuote(L memory a) internal returns (L memory l) {
        quoteOverride = address(a.quote);
        l = _launch(_bondCfg(18, true, false));
        quoteOverride = address(0);
    }

    // ================================================================ I-16: oracle failures
    /// @notice I-16 / R-MCAP-7: an oracle failure - the registry reverting, returning `ok = false`, a zero price,
    ///         malformed data, or burning all the gas it is given - keeps the old level, skips the latch, does NOT reset
    ///         the refresh interval, and never reverts the swap. When the oracle recovers the next public swap latches.
    function test_R_MCAP_7_oracleFailureNeverRevertsSwap() public {
        for (uint256 o; o < 2; ++o) {
            L memory l = _launch(_bondCfg(18, o == 0, false));
            vm.warp(vm.getBlockTimestamp() + 3);
            vm.roll(vm.getBlockNumber() + 1);
            _pump(l, ALICE);
            (int24 lvl0, uint256 at0) = _level(l);
            bytes4 sel = IArgusV6QuoteRegistry.bondPriceUsd.selector;
            vm.roll(at0 + 1_200);

            vm.mockCallRevert(address(reg), abi.encodeWithSelector(sel), "down");
            _swap(l, BOB, true, -int256(1e18));
            vm.mockCall(address(reg), abi.encodeWithSelector(sel), abi.encode(uint256(3e18), false));
            _swap(l, BOB, true, -int256(1e18));
            vm.mockCall(address(reg), abi.encodeWithSelector(sel), abi.encode(uint256(0), true));
            _swap(l, BOB, true, -int256(1e18));
            vm.mockCall(address(reg), abi.encodeWithSelector(sel), abi.encode(uint256(3e18)));
            _swap(l, BOB, true, -int256(1e18));
            vm.clearMockedCalls();
            (int24 lvl1, uint256 at1) = _level(l);
            assertEq(lvl1, lvl0, "level kept");
            assertEq(at1, at0, "a failed read never resets the interval");
            assertFalse(l.hook.bonded());

            // A reader that fails inside the registry (its price removed): ok = false, same outcome.
            _setQuotePrice(l, 0);
            _swap(l, BOB, true, -int256(1e18));
            assertFalse(l.hook.bonded());
            _setQuotePrice(l, 2e18);

            // A registry that burns every unit of gas: the call is bounded (BOND_READ_GAS) and the swap completes.
            bytes memory regCode = address(reg).code;
            vm.etch(address(reg), address(new GasGuzzler()).code);
            uint256 g0 = gasleft();
            _swap(l, BOB, true, -int256(1e18));
            uint256 used = g0 - gasleft();
            // Unbounded, the 63/64 rule would hand the guzzler ~all of the test's gas (~1e9); the stipend caps it.
            assertLt(used, l.hook.BOND_READ_GAS() + 1_000_000, "bounded by the hook's stipend");
            assertFalse(l.hook.bonded());
            vm.etch(address(reg), regCode);

            // Recovered: the next public swap refreshes, and latches (the price is past the bond at $2).
            _swap(l, BOB, true, -int256(1e18));
            assertTrue(l.hook.bonded(), "latches once the oracle answers");
        }
    }

    // ================================================================ refreshBond and the binds
    /// @notice R-MCAP-7: anyone may call `refreshBond()`, with the swap path's rules: a no-op before the interval or on
    ///         a USD quote; a refresh (and `BondLevelUpdated`) when due; it never latches.
    function test_R_MCAP_7_refreshBondPublic() public {
        L memory l = _launch(_bondCfg(18, false, false));
        (int24 lvl0, uint256 at0) = _level(l);
        vm.prank(BOB);
        l.hook.refreshBond();
        (, uint256 at1) = _level(l);
        assertEq(at1, at0, "not due: no-op");
        vm.roll(at0 + 1_200);
        _setQuotePrice(l, 4e18);
        vm.expectEmit(address(l.hook));
        emit IArgusV6TaxHook.BondLevelUpdated(l.hook.bondTickForPrice(4e18), 4e18);
        vm.prank(BOB);
        l.hook.refreshBond();
        (int24 lvl2, uint256 at2) = _level(l);
        assertEq(at2, vm.getBlockNumber());
        assertTrue(lvl2 != lvl0);
        assertFalse(l.hook.bonded(), "refreshBond never latches");
        // USD quote: nothing to refresh.
        L memory u = _launch(_bondCfg(6, true, true));
        vm.roll(vm.getBlockNumber() + 5_000);
        vm.expectCall(address(reg), abi.encodeWithSelector(IArgusV6QuoteRegistry.bondPriceUsd.selector), 0);
        u.hook.refreshBond();
    }

    /// @notice §5 steps 7 and 10: `bindSnipeList` and `bindBond` are Portal-only and one-shot; `bindBond` needs the
    ///         pool, caches the escrow's dividend share, the registry's decimals and `isUsd`, and the Portal's
    ///         `BOND_MCAP_USD`.
    function test_bindsPortalOnlyOneShot() public {
        L memory l = _launch(_bondCfg(8, true, false));
        vm.prank(ALICE);
        vm.expectRevert(IArgusV6TaxHook.NotPortal.selector);
        l.hook.bindBond(0);
        vm.expectRevert(IArgusV6TaxHook.AlreadyBound.selector);
        l.hook.bindBond(0);
        vm.prank(ALICE);
        vm.expectRevert(IArgusV6TaxHook.NotPortal.selector);
        l.hook.bindSnipeList(new address[](0));
        vm.expectRevert(IArgusV6TaxHook.AlreadyBound.selector);
        l.hook.bindSnipeList(new address[](0));
        assertTrue(l.hook.snipeListed(SNIPER));
        assertEq(l.hook.dividendShareBps(), l.escrow.dividendShareBps());
        assertEq(l.hook.bondTickForPrice(l.priceUsd), l.tickBond, "the bound level is the $45k tick at launch");
    }

    /// @notice R-MCAP-7 level math, every decimals/ordering pair and prices from $0.0001 to $100,000: the level is the
    ///         tick at which mcap crosses $45,000, erring at most one tick toward "past" (the confirming read decides).
    function test_R_MCAP_7_bondLevelMath() public {
        uint8[3] memory decs = [uint8(6), 8, 18];
        uint256[4] memory prices = [uint256(1e14), 1e18, 3_000e18, 100_000e18];
        for (uint256 d; d < 3; ++d) {
            for (uint256 o; o < 2; ++o) {
                L memory l = _launch(_bondCfg(decs[d], o == 0, false));
                for (uint256 p; p < 4; ++p) {
                    int24 lvl = l.hook.bondTickForPrice(prices[p]);
                    int24 step = l.q0 ? int24(-1) : int24(1); // one tick toward "past"
                    assertLt(_mcap(l, lvl - step, prices[p]), BOND_MCAP_USD, "one tick before the level: below");
                    assertGe(_mcap(l, lvl + step, prices[p]), BOND_MCAP_USD, "one tick past the level: at or above");
                }
            }
        }
    }
}
