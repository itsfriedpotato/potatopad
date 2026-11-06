// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/libraries/LPFeeLibrary.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {IPositionManager} from "v4-periphery/src/interfaces/IPositionManager.sol";
import {IArgusV6TaxHook} from "../../../src/interfaces/IArgusV6TaxHook.sol";
import {ArgusV6TaxHook} from "../../../src/ArgusV6TaxHook.sol";
import {LaunchParams, QuoteKind} from "../../../src/types/ArgusV6Types.sol";
import {ArcUsdc} from "../../arc/ArcUsdcPrecompiles.sol";
import {P1dTrader} from "../../p1d/P1dBase.sol";
import {IntegrationBase} from "../../integration/IntegrationBase.sol";
import {P8, IP8Hook} from "../P8DiffPortal8.sol";
import {ArcForkRpc} from "../../arc/ArcForkRpc.sol";

/// @notice R16b, DIFFERENTIAL_PLAN §4 (surcharge schedule), Arc fork at 23,926,200, by EXECUTION on both lines.
///         - Portal 8: live, deployed `ArgusV5TaxHook`s on Arc's PoolManager, one per buy tax 100/200/300/400/500/1,000
///           bps (USDC launches; the sample launch is the 1,000 one). The window is re-opened with `vm.store` on the
///           hook's `launchedAt` (slot found by value, not assumed); nothing else is touched. Buy taxes are immutables
///           on Portal 8, so its legs are the live launches' legs.
///         - V6: the REAL line deployed in the test (`IntegrationBase`, as R11c's fork test), USDC launches at each of
///           those buy taxes, the window measured from the launch.
///         Each case is the same exact-input public buy of the same gross, in its own snapshot, read from the fee event
///         (`QuoteFeeTaken.surcharge` / `FeeBooked.surcharge`).
contract P8DiffSurchargeForkTest is IntegrationBase {
    IPoolManager constant PM = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    IPositionManager constant POSM = IPositionManager(0x6049c9a0e26405C0985f9E3685C87d0aE917f82B);
    address constant BUYER = address(0xB0E7);

    /// @dev Live Portal 8 USDC launches by buy tax (eth_call `buyTaxBps()` / `quoteAsset()` at the pin).
    address[6] P8_HOOKS = [
        0xa34CDC8b758b460EE940F7f01b6526604280e0Cc, // 100
        0x40e97F50E4247FFB7dE10e5757C88Ab6Db1520cc, // 200
        0xB312D98c129634DF7EDd0ff14fB71f79481860cC, // 300
        0x0f37e437d613324A7F77f31562cd23550F0460cC, // 400
        0x993f0cAa08cb7360aF14C1aF502B32Ca2E9860cC, // 500
        P8.SAMPLE_HOOK // 1,000
    ];
    uint256[10] GROSS = [uint256(10_000), 10_001, 99_999, 123_457, 1e6, 1e6 + 3, 7_777_777, 50e6, 100e6 + 1, 1_000e6];

    function setUp() public {
        vm.createSelectFork(ArcForkRpc.url(), P8.FORK_BLOCK);
        assertEq(block.chainid, 5042);
        ArcUsdc.install();
        pm = PM;
        posm = POSM;
        trader = new P1dTrader(PM);
        _bringUp();
    }

    function _configureQuotes() internal override {
        vm.prank(SAFE);
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, 1e6, 0);
    }

    function _give(address asset, address who, uint256 amount) internal override {
        require(asset == USDC, "USDC only");
        ArcUsdc.give6(who, amount);
    }

    // ================================================================ Portal 8 side
    /// @dev The storage slot of a Portal 8 hook that packs `token` (low 160 bits) and `launchedAt` (next 40 bits):
    ///      found by value, so the test does not rely on a layout it did not read.
    function _launchedAtSlot(address hook) internal view returns (bytes32 slot) {
        uint256 want = uint256(uint160(IP8Hook(hook).token())) | (uint256(IP8Hook(hook).launchedAt()) << 160);
        for (uint256 s; s < 64; ++s) {
            uint256 w = uint256(vm.load(hook, bytes32(s)));
            if (w & ((1 << 200) - 1) == want) return bytes32(s);
        }
        revert("launchedAt slot not found");
    }

    function _reopenWindow(address hook, uint256 elapsed) internal {
        bytes32 slot = _launchedAtSlot(hook);
        uint256 w = uint256(vm.load(hook, slot));
        uint256 t = vm.getBlockTimestamp() - elapsed;
        w = (w & ~(uint256(type(uint40).max) << 160)) | (t << 160);
        vm.store(hook, slot, bytes32(w));
        assertEq(IP8Hook(hook).launchedAt(), t, "only launchedAt moved");
        assertLt(IP8Hook(hook).launchBlock(), vm.getBlockNumber(), "past the launch block (exemption rule)");
    }

    /// @dev A public exact-input buy of `gross` USDC on a live Portal 8 pool; returns the event's surcharge.
    function _p8Buy(address hook, uint256 gross) internal returns (uint256 surcharge, uint256 bucketFee) {
        IP8Hook h = IP8Hook(hook);
        bool q0 = h.quoteIsToken0();
        address token = h.token();
        PoolKey memory key = PoolKey(
            Currency.wrap(q0 ? USDC : token),
            Currency.wrap(q0 ? token : USDC),
            LPFeeLibrary.DYNAMIC_FEE_FLAG,
            h.tickSpacing(),
            IHooks(hook)
        );
        ArcUsdc.give6(BUYER, gross);
        vm.startPrank(BUYER, BUYER);
        IERC20(USDC).approve(address(trader), type(uint256).max);
        SwapParams memory sp;
        sp.zeroForOne = q0; // buy: quote in
        // forge-lint: disable-next-line(unsafe-typecast)
        sp.amountSpecified = -int256(gross);
        sp.sqrtPriceLimitX96 = sp.zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1;
        vm.recordLogs();
        trader.swap(key, sp);
        vm.stopPrank();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == hook && logs[i].topics[0] == IP8Hook.QuoteFeeTaken.selector) {
                bool exactIn;
                bool isBuy;
                (bucketFee, surcharge, exactIn, isBuy) = abi.decode(logs[i].data, (uint256, uint256, bool, bool));
                assertTrue(exactIn && isBuy);
                ++n;
            }
        }
        assertEq(n, 1, "one QuoteFeeTaken");
    }

    // ================================================================ V6 side
    function _v6Launch(uint16 buyTax) internal returns (address token, ArgusV6TaxHook hook, uint256 t0) {
        LaunchParams memory p = _params(CREATOR, USDC, _wallet(address(0xC0FFEE)));
        p.buyTaxBps = buyTax;
        _finalize(p, CREATOR);
        (token,) = _launch(p, CREATOR);
        hook = ArgusV6TaxHook(portal.launches(token).hook);
        t0 = hook.launchedAt();
        assertEq(t0, vm.getBlockTimestamp());
    }

    function _v6Buy(address token, address hook, uint256 gross) internal returns (uint256 surcharge, uint256 fee) {
        vm.recordLogs();
        _swap(BUYER, token, true, gross);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == hook && logs[i].topics[0] == IArgusV6TaxHook.FeeBooked.selector) {
                bool isBuy;
                bool exactIn;
                (isBuy, exactIn, fee,,,, surcharge) =
                    abi.decode(logs[i].data, (bool, bool, uint256, uint256, uint256, uint256, uint256));
                assertTrue(exactIn && isBuy);
                ++n;
            }
        }
        assertEq(n, 1, "one FeeBooked");
    }

    // ================================================================ the schedule
    function _sched(uint256 elapsed) internal pure returns (uint256) {
        // forge-lint: disable-next-line(incorrect-shift)
        return elapsed >= 3 ? 0 : 9_900 >> ((elapsed * 14) / 3);
    }

    /// @notice D-SUR-1 and D-SUR-2 by execution, for each live Portal 8 buy tax, elapsed 0…10 s and ten grosses:
    ///         - D-SUR-1 (exact): the schedule. Where neither cap binds (every second but 0), both lines charge
    ///           `gross × (9,900 >> (elapsed × 14 / 3)) / 10,000` (618 bps in second 1, 19 in second 2, 0 from second 3),
    ///           to the wei, and V6's `currentSurchargeBps` returns that rate.
    ///         - D-SUR-2 (the intended difference, R-HOOK-5 v2.19): in second 0 the caps bind on both lines, Portal 8
    ///           at `9,900 − (leg + BASE_FEE_BPS)` and V6 at `9,900 − leg`. The difference is EXACTLY
    ///           `⌊g·(9,900 − leg)/10⁴⌋ − ⌊g·(9,800 − leg)/10⁴⌋`, which is ⌊g/100⌋ or ⌊g/100⌋ + 1 (100 bps of the
    ///           gross, to flooring) and > 0 for every gross here; every other second it is 0.
    function test_DSUR1_DSUR2_byExecution() public {
        uint256 cases;
        for (uint256 k; k < P8_HOOKS.length; ++k) {
            address h5 = P8_HOOKS[k];
            assertEq(IP8Hook(h5).quoteAsset(), USDC);
            assertFalse(IP8Hook(h5).snipeExemptOf(BUYER));
            uint256 leg = IP8Hook(h5).buyTaxBps();
            // forge-lint: disable-next-line(unsafe-typecast)
            (address tok6, ArgusV6TaxHook h6, uint256 t6) = _v6Launch(uint16(leg));
            assertEq(h6.buyTaxBps(), leg, "same leg on both lines");
            for (uint256 e; e <= 10; ++e) {
                for (uint256 gi; gi < GROSS.length; ++gi) {
                    uint256 g = GROSS[gi];
                    uint256 snap = vm.snapshotState();
                    _reopenWindow(h5, e);
                    (uint256 s5,) = _p8Buy(h5, g);
                    vm.revertToState(snap);

                    snap = vm.snapshotState();
                    vm.warp(t6 + e);
                    uint256 rate6 = h6.currentSurchargeBps(BUYER, true);
                    (uint256 s6,) = _v6Buy(tok6, address(h6), g);
                    vm.revertToState(snap);

                    uint256 sched = _sched(e);
                    if (e == 0) {
                        assertEq(rate6, 9_900 - leg, "V6 second 0: capped at 9,900 - leg");
                        assertEq(s6, g * (9_900 - leg) / 10_000, "V6 second 0");
                        assertEq(s5, g * (9_900 - leg - P8.BASE_FEE_BPS) / 10_000, "Portal 8 second 0: base fee in cap");
                        uint256 d = s6 - s5;
                        assertTrue(d == g / 100 || d == g / 100 + 1, "second 0: V6 larger by 100 bps of the gross");
                        assertGt(d, 0);
                    } else {
                        assertEq(rate6, sched, "D-SUR-1: V6 rate == the schedule");
                        assertEq(s5, g * sched / 10_000, "D-SUR-1: Portal 8 == the schedule");
                        assertEq(s6, s5, "D-SUR-1: equal to the wei");
                    }
                    ++cases;
                }
            }
        }
        emit log_named_uint("D-SUR-1/2 cases (6 legs x 11 seconds x 10 grosses)", cases);
        assertEq(cases, 660);
    }

    /// @notice D-SUR-2's bound over V6's whole leg range (no Portal 8 counterpart for legs Portal 8 never launched):
    ///         `currentSurchargeBps` in second 0 is `9,900 − leg`, i.e. exactly 100 bps above Portal 8's formula
    ///         `9,900 − (leg + 100)`, for every leg 100…1,000; seconds 1…2 equal the schedule for every leg.
    function test_DSUR2_v6EveryLeg() public {
        for (uint16 leg = 100; leg <= 1_000; leg += 100) {
            (, ArgusV6TaxHook h6, uint256 t6) = _v6Launch(leg);
            for (uint256 e; e < 4; ++e) {
                vm.warp(t6 + e);
                uint256 r = h6.currentSurchargeBps(BUYER, true);
                if (e == 0) assertEq(r - (9_900 - (leg + P8.BASE_FEE_BPS)), 100, "second 0: +100 bps exactly");
                else assertEq(r, _sched(e));
            }
            vm.warp(t6);
        }
    }
}
