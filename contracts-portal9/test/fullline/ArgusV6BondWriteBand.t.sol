// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {IArgusV6QuoteRegistry} from "../../src/interfaces/IArgusV6QuoteRegistry.sol";
import {FullLineUnitBase} from "./FullLineUnitBase.sol";

/// @notice Etched over the QuoteRegistry: every call is delegated to the registry's own code (copied to `IMPL`, so the
///         storage and immutables are the real ones). After a `bondPriceUsd` it burns its stipend down to `KEEP` gas
///         before returning: a registry that uses everything it is given, after a REAL read and its real writes
///         (`BondLatchGasSweep`'s tail probe, here on the unit line).
contract BondWriteBandBurner {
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

/// @notice AF-43 (P9 audit final changes; `R2 J7`): the round-1 review's missing F1 test,
///         `test_F1_bondWriteNeverRevertsAnyStipend`, as a gas-limit band on the unit line (so `make ci` runs it; the
///         Arc-fork sweeps of the Universal Router routes are `BondLatchGasSweep` and `BondReadMultiHop`). F1: after
///         the shared bond read the hook still writes the level (`bondTickLive`, R-MCAP-7) and finishes the swap, so a
///         refresh-due public swap must never revert because of the read, whatever stipend the registry gets and
///         however much of it the registry uses. The hook keeps `BOND_READ_RESERVE` (204,000, DR-C-95) back from the
///         read; I-16: a failed or skipped read never reverts a swap.
///         The launch: Q18 (a non-USD quote, $2 on the mock TWAP), pumped past its bond level inside one block (no latch:
///         that block opened below it), then 1,300 quiet blocks, so the measured swap is its block's first, its open
///         tick is past the level, the refresh is due on either interval and no stored shared price is fresh. Each
///         gas limit is its own transaction from the same snapshot (`isolate`). Every limit from the lowest passing one
///         to `BAND` above it must pass; below some threshold the swap passes without the read, from it on every limit
///         refreshes the level and latches the bond.
/// forge-config: default.isolate = true
contract ArgusV6BondWriteBandTest is FullLineUnitBase {
    address constant PUMPER = address(0xF1A0);
    address constant BUYER = address(0xF1B0);
    uint256 constant BAND = 800_000;
    uint256 constant STEP = 2_500;
    uint256 constant BUY = 10e18; // 10 Q18

    address token;
    ArgusV6TaxHook hook;
    bytes buyCall;

    /// @notice F1 with the real registry: no revert band between "passes without the read" and "reads and latches".
    ///         Cites R-MCAP-7 and I-16 (spec v2.31 §9.1, R-MCAP-7 as restated by AF-73).
    function test_F1_bondWriteNeverRevertsAnyStipend() public {
        _arm();
        _band();
    }

    /// @notice F1 with a registry that uses its whole stipend after a real read (keeps 1,000 gas to return): the hook
    ///         gets back only its reserve, and the level write and the rest of the swap still fit at every gas limit.
    ///         Cites R-MCAP-7 and I-16 (spec v2.31 §9.1, R-MCAP-7 as restated by AF-73).
    function test_F1_bondWriteNeverRevertsAnyStipend_registryUsesItAll() public {
        _arm();
        address impl = makeAddr("registry code");
        vm.etch(impl, address(reg).code);
        BondWriteBandBurner burner = new BondWriteBandBurner(impl, 1_000);
        vm.etch(address(reg), address(burner).code);
        _band();
    }

    function _arm() internal {
        token = _launchOne(Q18, _wallet(W));
        hook = ArgusV6TaxHook(portal.launches(token).hook);
        _next(10);
        for (uint256 k; k < 60 && !_pastLevel(); ++k) {
            _swap(PUMPER, token, true, 50_000e18);
        }
        assertTrue(_pastLevel(), "the pump ends past the bond level");
        assertFalse(hook.bonded(), "no latch in the pump's block (it opened below the level)");
        _next(1_300);
        (, uint256 at) = hook.bondTickLive();
        assertLt(at, vm.getBlockNumber() - 1_200, "refresh due on either interval");
        assertTrue(_pastLevel(), "the measured block opens past the bond level");

        (PoolKey memory key, bool q0) = _key(token);
        _give(Q18, BUYER, BUY);
        vm.startPrank(BUYER, BUYER);
        IERC20(Q18).approve(address(trader), type(uint256).max);
        vm.stopPrank();
        SwapParams memory sp;
        sp.zeroForOne = q0; // a buy pays the quote in
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(BUY);
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        buyCall = abi.encodeWithSelector(trader.swap.selector, key, sp);
    }

    function _pastLevel() internal view returns (bool) {
        (int24 lvl,) = hook.bondTickLive();
        (, bool q0) = _key(token);
        int24 t = _tick(token);
        return q0 ? t <= lvl : t >= lvl;
    }

    /// @dev One public buy at transaction gas limit `g`: whether it passed, refreshed the level and latched the bond.
    function _try(uint256 g) internal returns (bool ok, bool refreshed, bool latched) {
        uint256 before = IERC20(token).balanceOf(BUYER);
        vm.prank(BUYER, BUYER);
        (ok,) = address(trader).call{gas: g}(buyCall);
        (, uint256 at) = hook.bondTickLive();
        refreshed = at == vm.getBlockNumber();
        latched = hook.bonded();
        if (ok) assertGt(IERC20(token).balanceOf(BUYER), before, "the buy paid out");
    }

    /// @dev The lowest gas limit (to 100 gas) at which the buy passes, then every limit from it to `BAND` above it.
    function _band() internal {
        uint256 snap = vm.snapshotState();
        uint256 lo = 50_000;
        uint256 hi = 3_000_000;
        (bool okHi, bool readHi, bool latchedHi) = _try(hi);
        assertTrue(okHi && readHi && latchedHi, "with ample gas the buy reads and latches");
        while (hi - lo > 100) {
            uint256 mid = (lo + hi) / 2;
            vm.revertToState(snap);
            (bool okMid,,) = _try(mid);
            if (okMid) hi = mid;
            else lo = mid;
        }
        // Two thresholds, each crossed once: the refresh read (the level is written), then the confirming read (the
        // bond latches). Between them a limit can fund the first read but not the second: that swap passes unlatched
        // (I-16), and the next read-capable swap latches.
        uint256 firstRead;
        uint256 firstLatch;
        for (uint256 g = hi; g <= hi + BAND; g += STEP) {
            vm.revertToState(snap);
            (bool ok, bool refreshed, bool latched) = _try(g);
            assertTrue(ok, "F1: a gas limit at or above the lowest passing one reverted (a revert band)");
            if (firstRead != 0) assertTrue(refreshed, "F1: above the read threshold every limit writes the level");
            if (firstLatch != 0) assertTrue(latched, "above the latch threshold every limit latches");
            if (latched) assertTrue(refreshed, "a latch here follows the due refresh");
            if (refreshed && firstRead == 0) firstRead = g;
            if (latched && firstLatch == 0) firstLatch = g;
        }
        assertGt(firstRead, 0, "the band reaches the refresh read");
        assertGt(firstLatch, 0, "the band reaches the latch");
        emit log_named_uint("lowest passing gas limit", hi);
        emit log_named_uint("first limit that writes the level", firstRead);
        emit log_named_uint("first limit that latches", firstLatch);
        emit log_named_uint("limits swept", BAND / STEP + 1);
    }
}
