// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {FixedPointMathLib} from "solmate/src/utils/FixedPointMathLib.sol";
import {ArgusV6Fees} from "../../src/libraries/ArgusV6Fees.sol";

/// @notice R-HOOK-2b (one definition of the fee bounds) and R-EX-2 (crank constants, the MAX_MOVE <= CAP assertion).
contract ArgusV6FeesTest is Test {
    /// @notice R-HOOK-2b: the bounds are exactly 1% and 10%, and the derived pip bounds are 10,000-100,000.
    function test_R_HOOK_2b_feeBounds() public pure {
        assertEq(ArgusV6Fees.MIN_FEE_BPS, 100);
        assertEq(ArgusV6Fees.MAX_FEE_BPS, 1_000);
        assertEq(uint256(ArgusV6Fees.MIN_FEE_BPS) * 100, 10_000);
        assertEq(uint256(ArgusV6Fees.MAX_FEE_BPS) * 100, 100_000);
    }

    /// @notice R-HOOK-2b: no other fee constant is defined anywhere under src/ (no BASE_FEE_BPS, no second
    ///         MIN_FEE_BPS / MAX_FEE_BPS constant, no pip constant). Scans every Solidity file under src/.
    function test_R_HOOK_2b_noOtherFeeConstantInSrc() public view {
        string[] memory banned = new string[](4);
        banned[0] = "BASE_FEE";
        banned[1] = "constant MIN_FEE_BPS";
        banned[2] = "constant MAX_FEE_BPS";
        banned[3] = "FEE_PIPS";
        string[] memory files = _srcFiles();
        uint256 defs;
        for (uint256 i; i < files.length; ++i) {
            string memory src = vm.readFile(files[i]);
            for (uint256 j; j < banned.length; ++j) {
                uint256 n = _count(src, banned[j]);
                if (j == 1 || j == 2) defs += n;
                else assertEq(n, 0, string.concat(banned[j], " found in ", files[i]));
            }
        }
        assertEq(defs, 2, "MIN_FEE_BPS / MAX_FEE_BPS must be defined exactly once each (ArgusV6Fees)");
    }

    /// @notice R-EX-2: the crank constants as specified, PROVISIONAL until P4 (§0 item 12).
    function test_R_EX_2_crankConstants() public pure {
        assertEq(ArgusV6Fees.MAX_STEP, 10);
        assertEq(ArgusV6Fees.MAX_MOVE, 100);
        assertEq(ArgusV6Fees.K, 10);
        assertEq(uint256(ArgusV6Fees.K), uint256(uint24(ArgusV6Fees.MAX_MOVE / ArgusV6Fees.MAX_STEP)));
        assertEq(ArgusV6Fees.MIN_FILL_BPS, 5_000);
        assertEq(ArgusV6Fees.BUCKET_WINDOW, 1_200);
    }

    /// @notice R-EX-2 CI assertion: MAX_MOVE <= the smallest CAP. theta = floor(ln(1/((1-b)(1-s))) / ln(1.0001)) and
    ///         CAP = theta/2; theta grows with either tax, so the smallest CAP is at MIN_FEE_BPS / MIN_FEE_BPS. Also
    ///         checked over the whole allowed grid in steps, and the spec's worked values (201, 404, 2,107).
    function test_R_EX_2_maxMoveAtMostSmallestCap() public pure {
        uint256 thetaMin = _theta(ArgusV6Fees.MIN_FEE_BPS, ArgusV6Fees.MIN_FEE_BPS);
        assertEq(thetaMin, 201, "theta at 1%/1%");
        // CAP in the bucket's fixed point (1e-6 tick) to keep the half tick: 100.5 ticks.
        uint256 capMin1e6 = thetaMin * 1e6 / 2;
        assertEq(capMin1e6, 100_500_000);
        assertLe(uint256(uint24(ArgusV6Fees.MAX_MOVE)) * 1e6, capMin1e6, "MAX_MOVE must be <= the smallest CAP");

        assertEq(_theta(200, 200), 404, "theta at 2%/2%");
        assertEq(_theta(1_000, 1_000), 2_107, "theta at 10%/10%");
        for (uint16 b = ArgusV6Fees.MIN_FEE_BPS; b <= ArgusV6Fees.MAX_FEE_BPS; b += 50) {
            for (uint16 s = ArgusV6Fees.MIN_FEE_BPS; s <= ArgusV6Fees.MAX_FEE_BPS; s += 50) {
                assertLe(uint256(uint24(ArgusV6Fees.MAX_MOVE)) * 1e6, _theta(b, s) * 1e6 / 2);
            }
        }
    }

    /// @dev theta = largest tick t with 1.0001^t <= 1/((1-b)(1-s)), i.e. the floor tick of
    ///      sqrtPrice = 10,000 / sqrt((10,000-b)(10,000-s)) in Q64.96.
    function _theta(uint16 b, uint16 s) internal pure returns (uint256) {
        uint256 prod = (10_000 - uint256(b)) * (10_000 - uint256(s));
        // sqrtPriceX96 = 2^96 * 10,000 / sqrt(prod); computed at 1e18 extra precision then floored.
        uint256 root = FixedPointMathLib.sqrt(prod * 1e36); // sqrt(prod) * 1e18
        // casting is safe: theta is a positive tick below 2^23 and the sqrt price fits 160 bits.
        // forge-lint: disable-next-line(unsafe-typecast)
        uint160 sqrtPriceX96 = uint160((uint256(1) << 96) * 10_000 * 1e18 / root);
        int24 t = TickMath.getTickAtSqrtPrice(sqrtPriceX96);
        // casting is safe: theta is a positive tick below 2^23 and the sqrt price fits 160 bits.
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint256(uint24(t));
    }

    function _srcFiles() internal view returns (string[] memory out) {
        Vm.DirEntry[] memory entries = vm.readDir("src", 4);
        uint256 n;
        for (uint256 i; i < entries.length; ++i) {
            if (!entries[i].isDir && _endsWith(entries[i].path, ".sol")) ++n;
        }
        out = new string[](n);
        n = 0;
        for (uint256 i; i < entries.length; ++i) {
            if (!entries[i].isDir && _endsWith(entries[i].path, ".sol")) out[n++] = entries[i].path;
        }
    }

    function _endsWith(string memory s, string memory suffix) internal pure returns (bool) {
        bytes memory a = bytes(s);
        bytes memory b = bytes(suffix);
        if (b.length > a.length) return false;
        for (uint256 i; i < b.length; ++i) {
            if (a[a.length - b.length + i] != b[i]) return false;
        }
        return true;
    }

    function _count(string memory hay, string memory needle) internal pure returns (uint256 c) {
        bytes memory h = bytes(hay);
        bytes memory n = bytes(needle);
        if (n.length > h.length) return 0;
        for (uint256 i; i <= h.length - n.length; ++i) {
            bool m = true;
            for (uint256 j; j < n.length; ++j) {
                if (h[i + j] != n[j]) {
                    m = false;
                    break;
                }
            }
            if (m) ++c;
        }
    }
}
