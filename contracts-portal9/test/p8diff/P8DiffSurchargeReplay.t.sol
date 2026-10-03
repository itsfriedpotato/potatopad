// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test, console2} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {TaxHookConfig} from "../../src/types/ArgusV6Types.sol";
import {P8DiffSurchargeProbe} from "./P8DiffSurchargeProbe.sol";

/// @notice R16b D-SUR-3 (DIFFERENTIAL_PLAN §4, live replay; no fork at run time): every Portal 8 swap on Arc that paid a
///         surcharge, blocks <= 23,926,200 (fixture `fixtures/p8_surcharge_swaps.json`, built read-only by
///         `tools/p8diff/fetch_fixtures.py surcharge`: `QuoteFeeTaken` with surcharge > 0, the hook's `buyTaxBps` and
///         `launchedAt` by eth_call at the pin, the block timestamp). For each swap the gross the trader named is
///         recovered from Portal 8's own formula as an exact integer interval, and the REAL V6 surcharge code
///         (`P8DiffSurchargeProbe`) is evaluated at both ends:
///         - seconds 1 and 2: V6 charges exactly what Portal 8 charged, for every gross in the interval (asserted);
///         - second 0: V6 charges more by ⌊g/100⌋ or ⌊g/100⌋ + 1 (asserted at both ends) - the R-HOOK-5 v2.19 difference;
///         - the distribution (count per second, total and largest extra surcharge) is printed for the report.
contract P8DiffSurchargeReplayTest is Test {
    using stdJson for string;

    string constant FIXTURE = "test/p8diff/fixtures/p8_surcharge_swaps.json";
    uint256 constant BPS = 10_000;
    uint256 constant BASE_FEE_BPS = 100; // Portal 8 `ArgusV5TaxHook.sol:108`

    mapping(uint256 leg => P8DiffSurchargeProbe) probes;
    uint256 deployed;

    function setUp() public {
        vm.warp(2_000_000_000);
    }

    /// @dev A probe at buy tax `leg`, deployed at an address carrying the hook's permission bits (R-HOOK-1: 0x28CC).
    function _probe(uint256 leg) internal returns (P8DiffSurchargeProbe p) {
        p = probes[leg];
        if (address(p) != address(0)) return p;
        ++deployed;
        TaxHookConfig memory c;
        (c.poolManager, c.portal, c.escrow, c.locker) = (address(1), address(2), address(3), address(4));
        (c.positionManager, c.router, c.laneExecutor, c.quoteRegistry, c.quote) =
            (address(5), address(6), address(7), address(8), address(9));
        // casting is safe: leg <= 1,000 (asserted by the caller).
        // forge-lint: disable-next-line(unsafe-typecast)
        (c.buyTaxBps, c.sellTaxBps) = (uint16(leg), uint16(leg));
        // casting is safe: `deployed` <= 10 (one probe per buy tax).
        // forge-lint: disable-next-line(unsafe-typecast)
        address at = address(uint160(0x5555000000000000000000000000000000000000) | (uint160(deployed) << 16) | 0x28CC);
        deployCodeTo("P8DiffSurchargeProbe.sol:P8DiffSurchargeProbe", abi.encode(c), at);
        p = P8DiffSurchargeProbe(at);
        probes[leg] = p;
    }

    function _rate5(uint256 leg, uint256 e) internal pure returns (uint256) {
        // forge-lint: disable-next-line(incorrect-shift)
        uint256 s = 9_900 >> ((e * 14) / 3);
        return leg + BASE_FEE_BPS + s > 9_900 ? 9_900 - leg - BASE_FEE_BPS : s;
    }

    function test_DSUR3_liveReplay() public {
        string memory j = vm.readFile(FIXTURE);
        uint256 n = j.readUint(".count");
        assertGt(n, 0, "n > 0");
        uint256[3] memory perSecond;
        uint256 extraLo;
        uint256 extraHi;
        uint256 maxExtra;
        uint256 sumGrossLo;
        for (uint256 i; i < n; ++i) {
            string memory k = string.concat(".swaps[", vm.toString(i), "]");
            uint256 sur = j.readUint(string.concat(k, ".surcharge"));
            uint256 leg = j.readUint(string.concat(k, ".buyTaxBps"));
            uint256 e = j.readUint(string.concat(k, ".elapsed"));
            assertTrue(j.readBool(string.concat(k, ".exactInput")) && j.readBool(string.concat(k, ".isBuy")));
            assertLt(e, 3, "a surcharge only inside the 3-second window");
            assertTrue(leg >= 100 && leg <= 1_000);
            ++perSecond[e];
            // Portal 8 charged sur = floor(g * r5 / BPS): g lies in [ceil(sur * BPS / r5), floor(((sur + 1) * BPS - 1) / r5)].
            uint256 r5 = _rate5(leg, e);
            uint256 gLo = (sur * BPS + r5 - 1) / r5;
            uint256 gHi = ((sur + 1) * BPS - 1) / r5;
            assertLe(gLo, gHi, "a gross exists");
            P8DiffSurchargeProbe p = _probe(leg);
            uint256 s6Lo = p.buySurchargeAt(gLo, e);
            uint256 s6Hi = p.buySurchargeAt(gHi, e);
            if (e == 0) {
                uint256 dLo = s6Lo - sur;
                uint256 dHi = s6Hi - sur;
                assertTrue(dLo == gLo / 100 || dLo == gLo / 100 + 1, "second 0, low end: +100 bps");
                assertTrue(dHi == gHi / 100 || dHi == gHi / 100 + 1, "second 0, high end: +100 bps");
                extraLo += dLo;
                extraHi += dHi;
                if (dHi > maxExtra) maxExtra = dHi;
            } else {
                assertEq(s6Lo, sur, "seconds 1-2: identical (low end)");
                assertEq(s6Hi, sur, "seconds 1-2: identical (high end)");
            }
            sumGrossLo += gLo;
        }
        console2.log("D-SUR-3 surcharged Portal 8 swaps", n);
        console2.log("  in second 0 / 1 / 2", perSecond[0], perSecond[1], perSecond[2]);
        console2.log("  V6 extra surcharge, second 0, total raw quote (low, high)", extraLo, extraHi);
        console2.log("  largest single extra (raw quote)", maxExtra);
        console2.log("  sum of recovered gross (low end, raw quote)", sumGrossLo);
        console2.log("  V6 probes deployed (distinct buy taxes)", deployed);
    }
}
