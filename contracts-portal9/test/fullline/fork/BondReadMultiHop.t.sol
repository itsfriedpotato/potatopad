// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BondTailFixture} from "./BondLatchGasSweep.t.sol";

/// @notice Audit round 2 R2-C-2 (M, 2026-10-13: option A, `BOND_READ_RESERVE` 204,000). I-16's reserve must cover the
///         tail after the hook returns on single-hop AND two-hop Universal Router routes through a Portal 9 pool, the
///         pool first or last, both token orderings, by >= 20%. Two-hop routes here: the Portal 9 pool and Arc's real
///         USDC/EURC v4 pool (fee 500, spacing 10, no hook). Portal 9 pool LAST: a buy, USDC -> EURC -> token. FIRST: a
///         sell, token -> EURC -> USDC (the whole second hop runs after the hook returns). Same measurement as
///         `BondLatchGasSweep.tailCost` (`_tailAt`: a REAL read, the registry handing back the reserve + keep, the
///         hook's reserve patched to the old 60,000 so the read runs at every limit), at trader gas limits 450k-1.2M;
///         a limit at which no read happens even with a generous keep is logged and skipped. The margin is checked
///         against `BOND_READ_RESERVE` read from the contract (`_reserveFromHook`), never a literal. Three or more hops
///         are NOT guaranteed (an accepted limit: such a swap can revert, no funds lost); one three-hop route is
///         measured and logged here, not asserted. Measured 2026-10-13 at reserve 204,000 (session (ah)): see the
///         spec's §0.22 C10 / I-16 and the decisions register (R2-C-2).
/// forge-config: default.isolate = true
contract BondReadMultiHop is BondTailFixture {
    uint256[8] internal LIMITS = [uint256(450_000), 500_000, 550_000, 600_000, 700_000, 800_000, 1_000_000, 1_200_000];

    /// @notice R2-C-2 regression: the Portal 9 pool LAST (a buy USDC -> EURC -> token), the token as currency0.
    function test_fork_BondReadMultiHop_p9Last_tokenIsCurrency0() public {
        _twoHop(true, true);
    }

    /// @notice R2-C-2 regression: the Portal 9 pool LAST (a buy USDC -> EURC -> token), the token as currency1.
    function test_fork_BondReadMultiHop_p9Last_tokenIsCurrency1() public {
        _twoHop(false, true);
    }

    /// @notice R2-C-2 regression: the Portal 9 pool FIRST (a sell token -> EURC -> USDC), the token as currency0.
    function test_fork_BondReadMultiHop_p9First_tokenIsCurrency0() public {
        _twoHop(true, false);
    }

    /// @notice R2-C-2 regression: the Portal 9 pool FIRST (a sell token -> EURC -> USDC), the token as currency1 (the
    ///         worst two-hop case measured: 169,752 at a 450k limit).
    function test_fork_BondReadMultiHop_p9First_tokenIsCurrency1() public {
        _twoHop(false, false);
    }

    /// @notice R2-C-2's accepted limit, MEASURED ONLY (no margin assertion): a three-hop route with the Portal 9 pool
    ///         first, token -> EURC -> USDC -> ARGUS (Arc's USDC/ARGUS v4 pool, fee 9,850, spacing 99, no hook), the
    ///         token as currency1. The worst tail is logged for the record (the decisions register's R2-C-2 entry,
    ///         spec §15).
    function test_fork_BondReadMultiHop_threeHop_p9First_measureOnly() public {
        _armOrdered(false);
        address[] memory route = new address[](4);
        (route[0], route[1], route[2], route[3]) = (token, EURC, USDC, ARGUS);
        sellCall = _urPath(route, IERC20(token).balanceOf(UR_SELLER) / 2);
        sellOut = ARGUS;
        (uint256 worst, uint256 measured) = _measure(false, false, "token>EURC>USDC>ARGUS (P9 first, sell, 3 hops)");
        uint256 reserve = _reserveFromHook();
        console2.log("THREEHOP worst tail", worst, "reserve", reserve);
        if (reserve > worst) console2.log("THREEHOP margin (bps over the tail)", (reserve - worst) * 10_000 / worst);
        else console2.log("THREEHOP shortfall (gas)", worst - reserve);
        assertGt(measured, 0, "the three-hop route sat behind a real read at some limit");
    }

    function _twoHop(bool tokenFirst, bool p9Last) internal {
        _armOrdered(tokenFirst);
        address[] memory route = new address[](3);
        if (p9Last) {
            _give(USDC, UR_BUYER, 100e6);
            _approveUr(UR_BUYER, USDC);
            (route[0], route[1], route[2]) = (USDC, EURC, token);
            buyCall = _urPath(route, 10e6);
        } else {
            (route[0], route[1], route[2]) = (token, EURC, USDC);
            sellCall = _urPath(route, IERC20(token).balanceOf(UR_SELLER) / 2);
            sellOut = USDC;
        }
        (uint256 worst, uint256 measured) =
            _measure(tokenFirst, p9Last, p9Last ? "USDC>EURC>token (P9 last, buy)" : "token>EURC>USDC (P9 first, sell)");
        uint256 reserve = _reserveFromHook();
        console2.log("TWOHOP worst tail", worst, "reserve (from the contract)", reserve);
        console2.log("TWOHOP margin (bps over the tail)", (reserve - worst) * 10_000 / worst);
        assertEq(measured, LIMITS.length, "every limit sat behind a real read");
        assertGe(reserve * 10, worst * 12, "reserve >= the worst two-hop tail + 20% (R2-C-2, I-16)");
    }

    /// @dev The tail at every limit in `LIMITS` on the armed call (`isBuy` picks `buyCall` / `sellCall`), with the hook's
    ///      reserve (read from the contract) patched to the old 60,000; returns the worst and how many limits read.
    function _measure(bool tokenFirst, bool isBuy, string memory label)
        internal
        returns (uint256 worst, uint256 measured)
    {
        _patchReserve(_reserveFromHook(), OLD_RESERVE);
        address impl = makeAddr("registry code copy");
        vm.etch(impl, address(reg).code);
        uint256 snap = vm.snapshotState();
        for (uint256 k; k < LIMITS.length; ++k) {
            uint256 tail = _tailOrZero(snap, impl, isBuy, LIMITS[k]);
            console2.log(
                string.concat(
                    "MULTIHOP|tokenFirst=",
                    tokenFirst ? "1" : "0",
                    "|route=",
                    label,
                    "|limit=",
                    vm.toString(LIMITS[k]),
                    "|tail=",
                    tail == 0 ? "no read" : vm.toString(tail)
                )
            );
            if (tail != 0) ++measured;
            if (tail > worst) worst = tail;
        }
        vm.deleteStateSnapshot(snap);
    }

    /// @dev `_tailAt`, or 0 when even a generous keep finds no read at this limit (the read never starts there).
    function _tailOrZero(uint256 snap, address impl, bool isBuy, uint256 limit) internal returns (uint256) {
        (bool okHi, bool readHi) = _probe(snap, impl, 300_000, isBuy, limit);
        if (!(okHi && readHi)) return 0;
        return _tailAt(snap, impl, isBuy, limit);
    }
}
