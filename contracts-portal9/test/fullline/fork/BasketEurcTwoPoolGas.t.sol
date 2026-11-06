// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {Actions} from "v4-periphery/src/libraries/Actions.sol";
import {IV4Router} from "v4-periphery/src/interfaces/IV4Router.sol";
import {ArgusV6TaxHook} from "../../../src/ArgusV6TaxHook.sol";
import {ArgusV6UniV3TwapReader} from "../../../src/readers/ArgusV6UniV3TwapReader.sol";
import {ArgusV6PriceVenueKinds as Kinds} from "../../../src/libraries/ArgusV6PriceVenueKinds.sol";
import {QuoteKind, PricePoolSpec, LaunchParams, DevLock, PricePool} from "../../../src/types/ArgusV6Types.sol";
import {BondTailFixture, IUniversalRouterLike} from "./BondLatchGasSweep.t.sol";

/// @notice Run A15 (2026-10-26; Andrew's round-6 O3 / R1, whose gas analysis predates EURC's second pool): the gas of
///         the two-pool EURC basket (`bUSDC-EURC`: 0.5 USDC + 0.444173 EURC a unit, the committed config's basket 0)
///         with EURC on its two committed TWAP pools (Aero Lite `0xbe08…B7fa` primary, Uniswap v3 fee-500 `0x6fd5…bFc1`,
///         band 25 bps; run A12), at the committed `priceReadGasCap` (150,000) and at 350,000 and 500,000:
///         1. the Portal path's `priceUsd(basket)` (every EURC pool read under the cap, the median / band) and the bond
///            path's cold `refreshBondPrice` (ONE read: EURC's primary; USDC is $1 with no pool), each cold;
///         2. a public swap's bond refresh on a sparsely traded bUSDC-EURC launch: the lowest gas limit at which the
///            swap passes (what a wallet's estimate gives: the read is skipped, never a revert), the first gas limit at
///            which it refreshes AND latches the badge, and whether it latches at all up to `LATCH_MAX`; a buy and a sell;
///         3. the worst launch shape on the basket (a 64 / 16-byte name / symbol, 25 snipe entries, a 10-leg split, an
///            opening buy, a 50% dev lock in 7 tranches) by `launch`, and by `launchWithPermit` with a USDC launch fee
///            (the Permit2 batch), against Arc's per-transaction gas cap 16,777,216 (round 6; the keeper's
///            `ARC_MAX_TX_GAS`, run B13) and the §9.2 ceiling 15,000,000.
///         The hook forwards at most `BOND_READ_GAS` (600,000) less nothing, after keeping `BOND_READ_RESERVE`
///         (204,000) for itself; each registry read needs `cap * 64 / 63 + PRICE_READ_GAS_OVERHEAD` left, so the cap
///         decides how much gas a swap must carry above its estimate to latch. Measured gas is in-test gas on a warm
///         fixture (as the existing launch-gas tests), cold where the test says so.
///         Run A17 (M, 2026-10-27): the committed EURC route is the v3 fee-500 pool ALONE (band 0; the Aero Lite pool
///         drained, run A16b), so the fixture applies the committed config's pools whatever their number (`_eurcPools`)
///         and the test now measures the committed one-pool route; run A15's two-pool figures stay the record (runbook
///         §9 (A15), AF-247). The contract keeps its indexed name.
contract BasketEurcTwoPoolGasTest is BondTailFixture {
    address constant UNI_V3_FACTORY = 0xf0db7b58379503491d857dB50AC9ece64c653918;
    uint256 constant ARC_MAX_TX_GAS = 16_777_216;
    uint256 constant Q_D7_CEILING = 15_000_000;
    uint256 constant LATCH_MAX = 1_500_000;
    uint256 constant BUY_B = 10e18; // 10 units of the $1 basket

    ArgusV6UniV3TwapReader v3r;
    string json;

    function _deployReaders(Line memory l, bytes32 ns) internal override {
        super._deployReaders(l, ns);
        v3r = ArgusV6UniV3TwapReader(_c2(_salt("UniV3TwapReader", ns), type(ArgusV6UniV3TwapReader).creationCode));
    }

    /// @dev §10 step 4 from the COMMITTED config: USDC ($1) and EURC on its committed TWAP pools (two in run A15, one
    ///      since run A17) with their windows, floors and band, the committed cap, then basket 0 (`bUSDC-EURC`) through
    ///      the real factory with the committed units.
    function _configureQuotes() internal override {
        json = vm.readFile(string.concat(vm.projectRoot(), "/../docs/portal9/deploy/portal9-deploy-config.json"));
        _configureLine();
        vm.startPrank(SAFE);
        reg.setPriceReader(Kinds.AERO_LITE_TWAP, address(aero));
        reg.setPriceReader(Kinds.UNI_V3_TWAP, address(v3r));
        reg.setPriceVenue(AERO_LITE_FACTORY, Kinds.AERO_LITE_TWAP, true);
        reg.setPriceVenue(UNI_V3_FACTORY, Kinds.UNI_V3_TWAP, true);
        reg.setPriceReadGasCap(vm.parseJsonUint(json, ".priceReadGasCap"));
        reg.admitQuote(USDC, QuoteKind.TOKEN, true, vm.parseJsonUint(json, ".quotes.USDC.minCrankRaw"), 0);
        reg.admitQuote(EURC, QuoteKind.TOKEN, false, vm.parseJsonUint(json, ".quotes.EURC.minCrankRaw"), 0);
        uint256 n = _eurcPools();
        PricePoolSpec[] memory specs = new PricePoolSpec[](n);
        for (uint256 i; i < n; ++i) {
            string memory p = string.concat(".quotes.EURC.pricePools[", vm.toString(i), "]");
            specs[i].factory = vm.parseJsonAddress(json, string.concat(p, ".factory"));
            specs[i].pool = vm.parseJsonAddress(json, string.concat(p, ".pool"));
            // casting is safe: the committed windows and floors are far below the field widths.
            // forge-lint: disable-next-line(unsafe-typecast)
            specs[i].twapWindow = uint32(vm.parseJsonUint(json, string.concat(p, ".twapWindow")));
            // forge-lint: disable-next-line(unsafe-typecast)
            specs[i].minLiquidity = uint128(vm.parseJsonUint(json, string.concat(p, ".minLiquidity")));
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        reg.setPricePools(EURC, specs, uint16(vm.parseJsonUint(json, ".quotes.EURC.maxDeviationBps")));
        vm.stopPrank();
        (PricePool[] memory pools,) = reg.pricePools(EURC);
        assertEq(pools.length, n, "EURC on its committed pools (one since run A17)");
        (,, bool ok) = reg.priceUsd(EURC);
        assertTrue(ok, "EURC priced on Arc from its committed TWAP pools");
        address[] memory cs = vm.parseJsonAddressArray(json, ".baskets[0].constituentAddresses");
        uint256[] memory us = vm.parseJsonUintArray(json, ".baskets[0].unitAmounts");
        assertEq(cs[0], USDC);
        assertEq(cs[1], EURC);
        basket = _createBasket(cs, us, vm.parseJsonString(json, ".baskets[0].symbol"));
        (uint256 pb,, bool okB) = reg.priceUsd(address(basket));
        assertTrue(okB, "the basket prices");
        assertApproxEqRel(pb, 1e18, 0.01e18, "about $1 a unit");
    }

    /// @dev The committed config's EURC pool count (run A17: one; run A15 measured two).
    function _eurcPools() internal view returns (uint256 n) {
        while (vm.keyExistsJson(json, string.concat(".quotes.EURC.pricePools[", vm.toString(n), "]"))) ++n;
    }

    function _caps() internal pure returns (uint256[3] memory c) {
        c = [uint256(150_000), 350_000, 500_000];
    }

    function _setCap(uint256 cap) internal {
        vm.prank(SAFE);
        reg.setPriceReadGasCap(cap);
    }

    /// @dev The quote's pools and readers, and the registry, cooled (a cold read: the worst case).
    function _cool(address quote) internal {
        vm.cool(address(reg));
        address[] memory parts = new address[](1);
        parts[0] = quote;
        if (reg.kind(quote) == QuoteKind.BASKET) (parts,) = reg.basketParts(quote);
        for (uint256 j; j < parts.length; ++j) {
            vm.cool(parts[j]);
            if (reg.isUsd(parts[j])) continue;
            (PricePool[] memory pools,) = reg.pricePools(parts[j]);
            for (uint256 k; k < pools.length; ++k) {
                vm.cool(pools[k].pool);
                vm.cool(pools[k].reader);
            }
        }
    }

    function _coldPriceUsd(address quote) internal returns (uint256 g) {
        uint256 snap = vm.snapshotState();
        _cool(quote);
        g = gasleft();
        (uint256 price,, bool ok) = reg.priceUsd(quote);
        g -= gasleft();
        assertTrue(ok && price > 0, "priceUsd ok");
        vm.revertToState(snap);
    }

    function _coldRefresh(address quote) internal returns (uint256 g) {
        uint256 snap = vm.snapshotState();
        _cool(quote);
        g = gasleft();
        (uint256 price, bool ok) = reg.refreshBondPrice(quote);
        g -= gasleft();
        assertTrue(ok && price > 0, "bond refresh ok");
        vm.revertToState(snap);
    }

    // ================================================================ 1. the price reads
    /// @notice The basket's Portal-path read (one read per committed EURC pool: two and the band in run A15, one since
    ///         run A17) and its bond refresh (one read, EURC's primary) at each cap, cold. The reads' own gas does not move with the cap (the cap bounds the
    ///         staticcall; the reader uses what it needs); what moves is the headroom a caller must bring.
    function test_fork_A15_eurcBasket_priceReadGas() public {
        uint256[3] memory caps = _caps();
        for (uint256 i; i < 3; ++i) {
            _setCap(caps[i]);
            uint256 gP = _coldPriceUsd(address(basket));
            uint256 gPE = _coldPriceUsd(EURC);
            uint256 gB = _coldRefresh(address(basket));
            uint256 gBE = _coldRefresh(EURC);
            console2.log("cap", caps[i]);
            console2.log("  cold priceUsd(bUSDC-EURC) / priceUsd(EURC)", gP, gPE);
            console2.log("  cold refreshBondPrice(bUSDC-EURC) / refreshBondPrice(EURC)", gB, gBE);
            assertLt(gBE, caps[i], "EURC's one bond read under the cap");
            assertLt(gB, caps[i], "the basket's bond refresh is one constituent read: under the cap");
            // Each Portal-path read ran under the cap (the registry returned ok), and together with the composition they
            // fit under the cap per pool plus the registry's own work.
            assertLt(gP, _eurcPools() * caps[i] + 60_000, "a capped read per pool plus the band and the composition");
        }
    }

    // ================================================================ 2. the public swap's bond refresh
    /// @dev A WALLET launch on the basket, pumped past the $45,000 bond level (the basket is ~$1 a unit), then 1,300
    ///      quiet blocks: the next public swap is its block's first, the refresh is due on either interval, and the open
    ///      tick is past the level, so a swap that refreshes also latches (R-MCAP-7).
    function _armBasket() internal {
        token = _launchOne(address(basket), _wallet(CREATOR));
        hook = ArgusV6TaxHook(portal.launches(token).hook);
        _next(10);
        _swap(TRADER, token, true, 60_000e18);
        _swap(UR_SELLER, token, true, 100e18);
        _next(1_300);
        (int24 lvl, uint256 at) = hook.bondTickLive();
        assertLt(at, vm.getBlockNumber() - 1_200, "refresh due on either interval");
        assertFalse(hook.bonded(), "not yet bonded");
        (PoolKey memory key, bool q0) = _key(token);
        int24 t = _tick(token);
        assertTrue(q0 ? t <= lvl : t >= lvl, "open tick past the bond level");
        _give(address(basket), UR_BUYER, BUY_B * 10);
        assertEq(IERC20(token).balanceOf(UR_BUYER), 0, "the buy pays out to a fresh holder");
        _approveUr(UR_BUYER, address(basket));
        _approveUr(UR_SELLER, token);
        sellOut = address(basket);
        buyCall = _urSwapBasket(key, q0, true, BUY_B);
        sellCall = _urSwapBasket(key, q0, false, IERC20(token).balanceOf(UR_SELLER) / 2);
    }

    /// @dev `_urSwap` with the basket as the quote asset.
    function _urSwapBasket(PoolKey memory key, bool q0, bool isBuy, uint256 amountIn)
        internal
        view
        returns (bytes memory)
    {
        (address tin, address tout) = isBuy ? (address(basket), token) : (token, address(basket));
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

    /// @dev `BondLatchGasSweep._lowestPassing`: the lowest gas limit (to 100) at which the swap passes; the read is
    ///      skipped there (what a wallet's estimate gives).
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

    /// @dev The first gas limit on the 2,500 grid from `low` at which the swap refreshes and latches, or 0 when none up
    ///      to `LATCH_MAX` does. Every tried limit must pass (a skipped read never reverts the swap).
    function _firstLatching(bool isBuy, uint256 snap, uint256 low) internal returns (uint256 threshold) {
        for (uint256 g = (low / SWEEP_STEP + 1) * SWEEP_STEP; g <= LATCH_MAX; g += SWEEP_STEP) {
            vm.revertToState(snap);
            (bool ok, bool refreshed, bool latched) = _try(isBuy, g);
            assertTrue(ok, "no out-of-gas revert at any gas limit");
            assertEq(refreshed, latched, "a refreshing swap also latches (the open tick is past the level)");
            if (refreshed) return g;
        }
        return 0;
    }

    /// @notice A sparsely traded bUSDC-EURC launch's badge, a buy and a sell, at each cap: the lowest passing gas limit
    ///         (the wallet's estimate: the read skipped), the first limit that refreshes and latches, their difference
    ///         (what the badge copy must tell traders to add), and whether it latches at all. The committed cap must.
    function test_fork_A15_eurcBasket_publicSwapLatches() public {
        _armBasket();
        uint256 armed = vm.snapshotState();
        uint256[3] memory caps = _caps();
        for (uint256 i; i < 3; ++i) {
            vm.revertToState(armed);
            _setCap(caps[i]);
            uint256 snap = vm.snapshotState();
            for (uint256 s; s < 2; ++s) {
                bool isBuy = s == 0;
                uint256 low = _lowestPassing(isBuy, snap);
                uint256 threshold = _firstLatching(isBuy, snap, low);
                console2.log(isBuy ? "BUY  cap" : "SELL cap", caps[i]);
                console2.log("  lowest passing gas limit (read skipped)", low);
                console2.log("  first gas limit that refreshes and latches (0 = none up to 1,500,000)", threshold);
                if (threshold != 0) console2.log("  gas above the lowest passing limit to latch", threshold - low);
                if (caps[i] == 150_000) {
                    assertGt(threshold, 0, "a sparsely traded bUSDC-EURC launch latches at the committed cap 150,000");
                }
            }
        }
    }

    // ================================================================ 3. the worst launch shape
    function _worst(LaunchParams memory p) internal pure {
        p.name = "0123456789012345678901234567890123456789012345678901234567890123";
        p.symbol = "0123456789ABCDEF";
        p.snipeList = new address[](25);
        for (uint256 i; i < 25; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            p.snipeList[i] = address(uint160(0x5100 + i));
        }
        p.devLock = DevLock(5_000, 1 days, 1 days, 7);
    }

    /// @notice The worst launch shape the Portal allows, on the committed EURC basket (two pools in run A15, one since
    ///         run A17), at each cap: by `launch`, and by
    ///         `launchWithPermit` with a 5 USDC launch fee (the Permit2 batch of the basket and USDC). Against Arc's
    ///         16,777,216 per-transaction cap and the §9.2 ceiling 15,000,000.
    function test_fork_A15_eurcBasket_worstLaunchGas() public {
        uint256[3] memory caps = _caps();
        address signer = vm.addr(SIGNER_PK);
        for (uint256 i; i < 3; ++i) {
            uint256 snap = vm.snapshotState();
            _setCap(caps[i]);
            LaunchParams memory w = _params(CREATOR, address(basket), _split(10, 0));
            _worst(w);
            _finalize(w, CREATOR);
            (, uint256 g) = _launch(w, CREATOR);
            console2.log("cap", caps[i]);
            console2.log("  launch gas, worst shape on bUSDC-EURC (25 snipes, 10-leg split, opening buy, 50% dev lock x7)", g);
            assertLe(g, Q_D7_CEILING, "worst launch under the 9.2 ceiling");
            assertLe(g, ARC_MAX_TX_GAS, "worst launch under Arc's per-transaction gas cap");

            vm.prank(SAFE);
            lineControl.setLaunchFee(5e6);
            LaunchParams memory wp = _params(signer, address(basket), _split(10, 10));
            _worst(wp);
            _finalize(wp, signer);
            (, uint256 gp) = _launchWithPermit(wp, SIGNER_PK);
            console2.log("  launchWithPermit gas, the same shape plus a 5 USDC fee (Permit2 batch)", gp);
            assertLe(gp, Q_D7_CEILING, "worst permit launch under the 9.2 ceiling");
            assertLe(gp, ARC_MAX_TX_GAS, "worst permit launch under Arc's per-transaction gas cap");
            vm.revertToState(snap);
        }
    }
}
