// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {IV4Router} from "v4-periphery/src/interfaces/IV4Router.sol";
import {PathKey} from "v4-periphery/src/libraries/PathKey.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {ArgusV6TaxHook} from "../../../src/ArgusV6TaxHook.sol";
import {IArgusV6QuoteRegistry} from "../../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {LaunchParams, TaxHookConfig} from "../../../src/types/ArgusV6Types.sol";
import {FullLineForkBase} from "./FullLineForkBase.sol";

interface IUniversalRouterLike {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}

interface IPermit2Like {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

/// @notice Etched over the QuoteRegistry for the tail measurement only: every call is delegated to the registry's own
///         code (copied to `IMPL`, so the registry's storage and immutables are the real ones). After a
///         `bondPriceUsd` it burns its stipend down to `KEEP` gas before returning, so the hook gets back exactly its
///         reserve plus ~`KEEP`: the worst case I-16 must survive (a registry that uses everything it is given), after a
///         REAL read and its real writes.
contract BondReadTailProbe {
    address internal immutable IMPL;
    uint256 internal immutable KEEP;

    constructor(address impl, uint256 keep) {
        IMPL = impl;
        KEEP = keep;
    }

    fallback() external payable {
        address impl = IMPL;
        (bool ok, bytes memory ret) = impl.delegatecall(msg.data);
        if (msg.sig == IArgusV6QuoteRegistry.bondPriceUsd.selector) {
            uint256 keep = KEEP;
            while (gasleft() > keep) {}
        }
        assembly ("memory-safe") {
            if iszero(ok) { revert(add(ret, 0x20), mload(ret)) }
            return(add(ret, 0x20), mload(ret))
        }
    }
}

/// @notice R2-C-2: `ArgusV6TaxHook.BOND_READ_RESERVE` (internal) as the hook's own source compiles it. Never deployed: its
///         runtime is etched and the pure getter called (`BondTailFixture._reserveFromHook`), so the margin checks read
///         the contract's value, not a copy of it.
contract BondReadReserveView is ArgusV6TaxHook {
    constructor(TaxHookConfig memory c) ArgusV6TaxHook(c) {}

    function bondReadReserve() external pure returns (uint256) {
        return BOND_READ_RESERVE;
    }
}

/// @notice The shared fixture of the bond-read tail measurements (single-hop: `BondLatchGasSweep`; two- and three-hop:
///         `BondReadMultiHop`): a launch armed for the bond read, Universal Router calls, the tail bisection, the reserve
///         patch and the registry probe.
abstract contract BondTailFixture is FullLineForkBase {
    address constant UR_BUYER = address(0x5EE9);
    address constant UR_SELLER = address(0x5E11);
    /// @dev Arc's ARGUS (a real v4 pool with USDC: the three-hop measurement's last hop).
    address constant ARGUS = 0xeCe5cA8bf9220718E5727754026757512212cb3c;
    /// @dev M's ruled value of `ArgusV6TaxHook.BOND_READ_RESERVE` (internal), pinned: the single-hop tests check it
    ///      against the contract (`_reserveFromHook`). Delta D1, I14: measured tail + >= 20% (186,000);
    ///      C10 (2026-10-12): 187,000, the worst tail over 24 layouts (155,214) + 20% rounded up to 1,000. R2-C-2
    ///      (M, 2026-10-13): 204,000, the worst two-hop tail (169,752) + 20% rounded up to 1,000.
    uint256 constant BOND_READ_RESERVE = 204_000;
    /// @dev The pre-D1 reserve, patched back in for the tail measurement only.
    uint256 constant OLD_RESERVE = 60_000;
    uint256 constant SWEEP_MAX = 700_000;
    uint256 constant SWEEP_STEP = 2_500;
    uint256 constant BUY = 10e6; // 10 EURC

    address token;
    ArgusV6TaxHook hook;
    bytes buyCall;
    bytes sellCall;
    /// @dev What a sell pays out: EURC on the single-hop route; the route's last asset on a multi-hop one.
    address sellOut = EURC;

    /// @dev A WALLET launch on EURC, pumped past the $45,000 bond level by the stateless trader (which also buys the
    ///      seller's tokens), then 1,300 quiet blocks: the next public swap is the block's first, its open tick is past
    ///      the level, and the refresh is due on either interval (near 120, far 1,200 blocks). Both UR traders approve
    ///      Permit2 and the router up front, so the measured transaction is the swap alone.
    function _arm() internal {
        token = _launchOne(EURC, _wallet(CREATOR));
        _armToken();
    }

    /// @dev `_arm` with the token on a chosen side of EURC: `tokenFirst` = the token is currency0 (address below
    ///      EURC's). Only the token salt changes; the hook salt is mined from the parts salt, as in `_params`.
    function _armOrdered(bool tokenFirst) internal {
        LaunchParams memory p = _params(CREATOR, EURC, _wallet(CREATOR));
        for (uint256 k; (portal.predictToken(CREATOR, p.tokenSalt, p.name, p.symbol) < EURC) != tokenFirst; ++k) {
            p.tokenSalt = keccak256(abi.encode("argus.p9.bondtail.order", p.tokenSalt, k));
        }
        (token,) = _launch(p, CREATOR);
        _armToken();
    }

    function _armToken() internal {
        hook = ArgusV6TaxHook(portal.launches(token).hook);
        _next(10);
        _swap(TRADER, token, true, 30_000e6);
        _swap(UR_SELLER, token, true, 100e6);
        _next(1_300);
        (int24 lvl, uint256 at) = hook.bondTickLive();
        assertLt(at, vm.getBlockNumber() - 1_200, "refresh due on either interval");
        assertFalse(hook.bonded(), "not yet bonded");
        (PoolKey memory key, bool q0) = _key(token);
        int24 t = _tick(token);
        assertTrue(q0 ? t <= lvl : t >= lvl, "open tick past the bond level");

        _give(EURC, UR_BUYER, BUY * 10);
        assertEq(IERC20(token).balanceOf(UR_BUYER), 0, "the buy pays out to a fresh holder");
        _approveUr(UR_BUYER, EURC);
        _approveUr(UR_SELLER, token);
        buyCall = _urSwap(key, q0, true, BUY);
        sellCall = _urSwap(key, q0, false, IERC20(token).balanceOf(UR_SELLER) / 2);
    }

    function _approveUr(address who, address asset) internal {
        vm.startPrank(who, who);
        IERC20(asset).approve(PERMIT2, type(uint256).max);
        IPermit2Like(PERMIT2).approve(asset, UNIVERSAL_ROUTER, type(uint160).max, type(uint48).max);
        vm.stopPrank();
    }

    /// @dev `execute(V4_SWAP)`: SWAP_EXACT_IN_SINGLE (no per-hop price floor), SETTLE_ALL the input (Permit2),
    ///      TAKE_ALL the output.
    function _urSwap(PoolKey memory key, bool q0, bool isBuy, uint256 amountIn) internal view returns (bytes memory) {
        (address tin, address tout) = isBuy ? (EURC, token) : (token, EURC);
        bytes memory actions =
            abi.encodePacked(uint8(Actions.SWAP_EXACT_IN_SINGLE), uint8(Actions.SETTLE_ALL), uint8(Actions.TAKE_ALL));
        bytes[] memory params = new bytes[](3);
        // casting is safe: test amounts are far below 2^128.
        // forge-lint: disable-next-line(unsafe-typecast)
        params[0] = abi.encode(IV4Router.ExactInputSingleParams(key, isBuy == q0, uint128(amountIn), 0, 0, bytes("")));
        params[1] = abi.encode(Currency.wrap(tin), amountIn);
        params[2] = abi.encode(Currency.wrap(tout), uint256(0));
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(actions, params);
        return abi.encodeCall(
            IUniversalRouterLike.execute, (abi.encodePacked(uint8(0x10)), inputs, vm.getBlockTimestamp() + 60)
        );
    }

    /// @dev One public UR swap at transaction gas limit `g` (isolated: its own transaction, cold state).
    function _try(bool isBuy, uint256 g) internal returns (bool ok, bool refreshed, bool latched) {
        (address who, address out) = isBuy ? (UR_BUYER, token) : (UR_SELLER, sellOut);
        uint256 before = IERC20(out).balanceOf(who);
        vm.prank(who, who);
        (ok,) = UNIVERSAL_ROUTER.call{gas: g}(isBuy ? buyCall : sellCall);
        (, uint256 at) = hook.bondTickLive();
        refreshed = at == vm.getBlockNumber();
        latched = hook.bonded();
        if (ok) assertGt(IERC20(out).balanceOf(who), before, "the swap paid out");
    }

    /// @dev The tail at one gas limit: bisect the smallest `keep` (to 50 gas) at which the swap still passes behind a
    ///      REAL read; tail = OLD_RESERVE + that keep. Needs the hook patched to OLD_RESERVE and `impl` holding the
    ///      registry's code.
    function _tailAt(uint256 snap, address impl, bool isBuy, uint256 limit) internal returns (uint256) {
        uint256 lo = 0;
        uint256 hi = 300_000;
        (bool okHi, bool readHi) = _probe(snap, impl, hi, isBuy, limit);
        assertTrue(okHi && readHi, "passes behind a real read with a generous keep");
        // `keep` below the probe's own return cost makes the probe fail (no read, the swap passes): bisect on
        // "passes behind a real read".
        while (hi - lo > 50) {
            uint256 mid = (lo + hi) / 2;
            (bool ok, bool read) = _probe(snap, impl, mid, isBuy, limit);
            if (ok && read) hi = mid;
            else lo = mid;
        }
        (bool okLo,) = _probe(snap, impl, lo, isBuy, limit);
        assertFalse(okLo && lo > 1_000, "below the bound the swap runs out of gas behind the read");
        // The hook kept OLD_RESERVE; the probe's own return costs make this an over-estimate by a few hundred gas
        // (conservative).
        return OLD_RESERVE + hi;
    }

    /// @dev Swaps the hook's reserve constant in its runtime code, for the measurement only: every PUSH3 of `from` and
    ///      of its folded neighbours `from +- 1` (via-IR writes `g <= RESERVE` as `lt(g, RESERVE + 1)`) becomes the same
    ///      offset from `to`. No other PUSH3 in the hook is within 1 of the reserve.
    function _patchReserve(uint256 from, uint256 to) internal {
        bytes memory code = address(hook).code;
        uint256 hits;
        for (uint256 i; i + 3 < code.length; ++i) {
            if (uint8(code[i]) != 0x62) continue; // PUSH3
            uint256 v = (uint256(uint8(code[i + 1])) << 16) | (uint256(uint8(code[i + 2])) << 8) | uint8(code[i + 3]);
            if (v + 1 < from || v > from + 1) continue;
            uint256 w = to + v - from;
            // forge-lint: disable-next-line(unsafe-typecast)
            code[i + 1] = bytes1(uint8(w >> 16));
            // forge-lint: disable-next-line(unsafe-typecast)
            code[i + 2] = bytes1(uint8(w >> 8));
            // forge-lint: disable-next-line(unsafe-typecast)
            code[i + 3] = bytes1(uint8(w));
            ++hits;
            console2.log("patched PUSH3 at", i, v, w);
        }
        assertGt(hits, 0, "the reserve appears as a PUSH3");
        vm.etch(address(hook), code);
    }

    /// @dev Whether the swap at `g` completes with the probe keeping `keep`, and whether the probe sat behind a REAL
    ///      read (the level was refreshed); without one the measurement says nothing.
    function _probe(uint256 snap, address impl, uint256 keep, bool isBuy, uint256 g)
        internal
        returns (bool ok, bool read)
    {
        vm.revertToState(snap);
        BondReadTailProbe probe = new BondReadTailProbe(impl, keep);
        vm.etch(address(reg), address(probe).code);
        (ok, read,) = _try(isBuy, g);
    }

    /// @dev `BOND_READ_RESERVE` read from the contract (R2-C-2): `BondReadReserveView`'s runtime, etched, carries the
    ///      hook's constant. `_patchReserve(_reserveFromHook(), ...)` then also proves the deployed hook's code holds it.
    function _reserveFromHook() internal returns (uint256) {
        address v = makeAddr("bond read reserve view");
        vm.etch(v, vm.getDeployedCode("BondLatchGasSweep.t.sol:BondReadReserveView"));
        return BondReadReserveView(v).bondReadReserve();
    }

    /// @dev `execute(V4_SWAP)`: SWAP_EXACT_IN over `route` (each hop the launch's Portal 9 pool or a real Arc v4 pool,
    ///      `_hop`), SETTLE_ALL the first asset (Permit2), TAKE_ALL the last. No per-hop price floor.
    function _urPath(address[] memory route, uint256 amountIn) internal view returns (bytes memory) {
        PathKey[] memory path = new PathKey[](route.length - 1);
        for (uint256 i; i < path.length; ++i) {
            path[i] = _hop(route[i], route[i + 1]);
        }
        address tin = route[0];
        address tout = route[route.length - 1];
        bytes memory actions =
            abi.encodePacked(uint8(Actions.SWAP_EXACT_IN), uint8(Actions.SETTLE_ALL), uint8(Actions.TAKE_ALL));
        // casting is safe: test amounts are far below 2^128.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint128 amount = uint128(amountIn);
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(IV4Router.ExactInputParams(Currency.wrap(tin), path, new uint256[](0), amount, 0));
        params[1] = abi.encode(Currency.wrap(tin), amountIn);
        params[2] = abi.encode(Currency.wrap(tout), uint256(0));
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(actions, params);
        return abi.encodeCall(
            IUniversalRouterLike.execute, (abi.encodePacked(uint8(0x10)), inputs, vm.getBlockTimestamp() + 60)
        );
    }

    /// @dev The pool between `a` and `b` as a path hop: the launch's Portal 9 pool, Arc's USDC/ARGUS v4 pool (fee 9,850,
    ///      spacing 99, no hook) or Arc's USDC/EURC v4 pool (fee 500, spacing 10, no hook: the R14 price pool).
    function _hop(address a, address b) internal view returns (PathKey memory) {
        if (a == token || b == token) {
            (PoolKey memory key,) = _key(token);
            return PathKey(Currency.wrap(b), key.fee, key.tickSpacing, key.hooks, bytes(""));
        }
        if (a == ARGUS || b == ARGUS) return PathKey(Currency.wrap(b), 9_850, 99, IHooks(address(0)), bytes(""));
        return PathKey(Currency.wrap(b), 500, 10, IHooks(address(0)), bytes(""));
    }
}

/// @notice Delta D1, I14 (owner ruling 2026-10-08) on the Arc fork: a public EURC swap through Arc's REAL Universal
///         Router (`V4_SWAP`: exact-in single, settle-all through Permit2, take-all) on a REAL Portal 9 launch whose bond
///         refresh is due and whose open tick is past the bond level, as a buy (to a fresh holder) and as a sell. The
///         hook keeps `BOND_READ_RESERVE` back from the shared bond read; before D1 it was 60,000, below the swap's
///         tail after the read (measured here: `test_fork_BondLatchGasSweep_tailCost`), so a registry that used its
///         whole stipend left the swap to run out of gas. The sweeps run every gas limit from the lowest passing one to
///         700,000 in steps of 2,500 (each from the same snapshot, each its own transaction): none may revert; below one
///         threshold the swap succeeds WITHOUT the read; from it on the swap refreshes the level and latches the bond.
/// forge-config: default.isolate = true
contract BondLatchGasSweep is BondTailFixture {
    /// @dev The lowest gas limit (to 100 gas) at which the swap succeeds, each probe from `snap`.
    function _lowestPassing(bool isBuy, uint256 snap) internal returns (uint256) {
        uint256 lo = 50_000;
        uint256 hi = SWEEP_MAX;
        vm.revertToState(snap);
        (bool okHi,,) = _try(isBuy, hi);
        assertTrue(okHi, "passes at the sweep's top");
        while (hi - lo > 100) {
            uint256 mid = (lo + hi) / 2;
            vm.revertToState(snap);
            (bool ok,,) = _try(isBuy, mid);
            if (ok) hi = mid;
            else lo = mid;
        }
        return hi;
    }

    /// @notice I14 regression, the buy: see the contract notice.
    function test_fork_BondLatchGasSweep_urEurcBuy() public {
        _sweep(true);
    }

    /// @notice I14 regression, the sell: see the contract notice.
    function test_fork_BondLatchGasSweep_urEurcSell() public {
        _sweep(false);
    }

    function _sweep(bool isBuy) internal {
        _arm();
        uint256 snap = vm.snapshotState();
        uint256 low = _lowestPassing(isBuy, snap);
        uint256 threshold;
        uint256 n;
        for (uint256 g = low; g <= SWEEP_MAX; g = g == low ? (low / SWEEP_STEP + 1) * SWEEP_STEP : g + SWEEP_STEP) {
            vm.revertToState(snap);
            (bool ok, bool refreshed, bool latched) = _try(isBuy, g);
            ++n;
            if (!ok) console2.log("REVERT at gas limit", g);
            assertTrue(ok, "no out-of-gas revert at any gas limit");
            assertEq(refreshed, latched, "a refreshing swap also latches (no refresh-only band)");
            if (threshold == 0) {
                if (refreshed) threshold = g;
            } else {
                assertTrue(refreshed && latched, "above the threshold every swap refreshes and latches");
            }
        }
        assertGt(threshold, 0, "the sweep reaches the read");
        console2.log(isBuy ? "BUY" : "SELL");
        console2.log("  lowest passing gas limit", low);
        console2.log("  first gas limit (2,500 grid) that refreshes and latches", threshold);
        console2.log("  gas limits swept", n);
    }

    /// @notice I14 measurement: the swap's tail after a REAL bond read when the registry hands back nothing but the
    ///         reserve (I-16's worst case: a registry that uses its whole stipend). The probe returns reserve + `keep`;
    ///         the smallest `keep` at which the swap still completes, plus the reserve, is the tail. With the D1 reserve
    ///         the tail always fits (that is the fix), so the measurement runs the SAME hook bytecode with only the
    ///         reserve's PUSH patched back to the old 60,000 (where the read runs from ~390k). Buy and sell, at trader
    ///         gas limits 450k-1M (the outer frames' retained 1/64 shrink at low limits, so the tail is largest there);
    ///         the D1 reserve must cover the worst one by >= 20%. Result (2026-10-09): worst 154,884, a sell at 450k; since
    ///         (aa)'s metadata change the default launch's token is currency1 and the worst is 155,214 (C10); the same at
    ///         the 204,000 reserve (R2-C-2, 2026-10-13).
    function test_fork_BondLatchGasSweep_tailCost() public {
        _arm();
        assertEq(_reserveFromHook(), BOND_READ_RESERVE, "the hook's reserve is M's ruled value (R2-C-2)");
        _patchReserve(BOND_READ_RESERVE, OLD_RESERVE);
        address impl = makeAddr("registry code copy");
        vm.etch(impl, address(reg).code);
        uint256 snap = vm.snapshotState();
        uint256 worst;
        uint256[5] memory limits = [uint256(450_000), 500_000, 600_000, 700_000, 1_000_000];
        for (uint256 d; d < 2; ++d) {
            bool isBuy = d == 0;
            for (uint256 i; i < limits.length; ++i) {
                uint256 tail = _tailAt(snap, impl, isBuy, limits[i]);
                console2.log(isBuy ? "BUY  gas limit" : "SELL gas limit", limits[i], "tail (reserve + min keep)", tail);
                if (tail > worst) worst = tail;
            }
        }
        console2.log("worst tail", worst);
        assertGt(worst, OLD_RESERVE, "the old reserve did not cover the tail (the I14 finding)");
        assertGe(BOND_READ_RESERVE * 10, worst * 12, "reserve >= measured tail + 20%");
    }

    // ---------------------------------------------------------------- C10: the tail over address layouts
    /// @dev C10 (M, 2026-10-12: re-measure and bump). The tail moves with the deployed addresses: (aa)'s NatSpec-only
    ///      edit moved the CREATE2 addresses and the worst tail went 154,884 → 155,214. Each layout is a whole second
    ///      line brought up on the fork under its own CREATE2 salt namespace (every line address moves: Portal, hook
    ///      factory, registry, readers, ... and so every launch's token and hook), measured with the token on each side
    ///      of EURC; layout 0 is `setUp`'s line (namespace 0). Same measurement as `tailCost` (5 gas limits × buy and
    ///      sell), same 20% rule, over every layout. Two layouts per test: a layout costs ~350M gas (a line, a launch,
    ///      ~280 probe swaps) and a test's ceiling is 2^30.

    function test_fork_BondLatchGasSweep_tailLayouts_00_01() public {
        _tailLayouts(0, 2);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_02_03() public {
        _tailLayouts(2, 4);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_04_05() public {
        _tailLayouts(4, 6);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_06_07() public {
        _tailLayouts(6, 8);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_08_09() public {
        _tailLayouts(8, 10);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_10_11() public {
        _tailLayouts(10, 12);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_12_13() public {
        _tailLayouts(12, 14);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_14_15() public {
        _tailLayouts(14, 16);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_16_17() public {
        _tailLayouts(16, 18);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_18_19() public {
        _tailLayouts(18, 20);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_20_21() public {
        _tailLayouts(20, 22);
    }

    function test_fork_BondLatchGasSweep_tailLayouts_22_23() public {
        _tailLayouts(22, 24);
    }

    function _tailLayouts(uint256 from, uint256 to) internal {
        assertEq(_reserveFromHook(), BOND_READ_RESERVE, "the hook's reserve is M's ruled value (R2-C-2)");
        uint256 worst;
        for (uint256 i = from; i < to; ++i) {
            for (uint256 o; o < 2; ++o) {
                uint256 w = _tailLayout(i, o == 0);
                if (w > worst) worst = w;
            }
        }
        console2.log("worst tail over layouts", from, to - 1, worst);
        assertGe(BOND_READ_RESERVE * 10, worst * 12, "reserve >= the worst tail over every layout + 20%");
    }

    function _bringUpAt(bytes32 ns) internal {
        Line memory l = _deployLine(Miswire.NONE, ns);
        vm.prank(DEPLOYER);
        l.portal.wire(_wiringOf(l));
        _useLine(l);
        _configureQuotes();
        _makeSigners(3);
        vm.startPrank(SAFE);
        ic.setSignerSet(signerAddrs, 2);
        lineControl.unpause();
        vm.stopPrank();
    }

    function _tailLayout(uint256 i, bool tokenFirst) internal returns (uint256 worst) {
        uint256 base = vm.snapshotState();
        bytes32 ns = i == 0 ? bytes32(0) : keccak256(abi.encode("argus.p9.bondtail.layout", i));
        if (i != 0) _bringUpAt(ns);
        _armOrdered(tokenFirst);
        _patchReserve(BOND_READ_RESERVE, OLD_RESERVE);
        address impl = makeAddr("registry code copy");
        vm.etch(impl, address(reg).code);
        uint256 snap = vm.snapshotState();
        uint256 at;
        uint256[5] memory limits = [uint256(450_000), 500_000, 600_000, 700_000, 1_000_000];
        for (uint256 d; d < 2; ++d) {
            for (uint256 k; k < limits.length; ++k) {
                uint256 tail = _tailAt(snap, impl, d == 0, limits[k]);
                if (tail > worst) (worst, at) = (tail, d * 10 + k);
            }
        }
        console2.log(
            string.concat(
                "TAIL|layout=",
                vm.toString(i),
                "|tokenFirst=",
                tokenFirst ? "1" : "0",
                "|token=",
                vm.toString(token),
                "|hook=",
                vm.toString(address(hook)),
                "|portal=",
                vm.toString(address(portal)),
                "|reg=",
                vm.toString(address(reg)),
                "|worst=",
                vm.toString(worst),
                "|at=",
                at / 10 == 0 ? "BUY@" : "SELL@",
                vm.toString(limits[at % 10])
            )
        );
        vm.deleteStateSnapshot(snap);
        vm.revertToStateAndDelete(base);
    }

    /// @notice I-16 with the D1 reserve (the real hook bytecode): behind a REAL read, a registry that hands back only
    ///         the reserve (the probe keeps 0-3,000 gas) never makes the swap revert, at every gas limit from the read's
    ///         threshold up, buy and sell. The threshold (the 2,500 grid, `urEurcBuy` / `urEurcSell`) is 542,500 at the
    ///         204,000 reserve (R2-C-2; 525,000 at 187,000).
    function test_fork_BondLatchGasSweep_registryKeepsEverything() public {
        _arm();
        address impl = makeAddr("registry code copy");
        vm.etch(impl, address(reg).code);
        uint256 snap = vm.snapshotState();
        uint256 reads;
        for (uint256 d; d < 2; ++d) {
            bool isBuy = d == 0;
            for (uint256 g = 542_500; g <= 800_000; g += 25_000) {
                for (uint256 keep; keep <= 3_000; keep += 250) {
                    (bool ok, bool read) = _probe(snap, impl, keep, isBuy, g);
                    assertTrue(ok, "never runs out of gas behind the read");
                    if (read) ++reads;
                }
            }
        }
        assertGt(reads, 100, "most probes sat behind a real read");
    }
}
