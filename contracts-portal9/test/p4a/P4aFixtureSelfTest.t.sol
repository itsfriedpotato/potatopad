// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {IArgusV6TaxHook} from "../../src/interfaces/IArgusV6TaxHook.sol";
import {P4aBase} from "./P4aBase.sol";

/// @notice Self-test of the P4a fixture (the Portal stand-in and `MockPositionManager`), across 6/8/18 decimals and
///         both orderings: the position is owned by the locker and is the pool's whole liquidity; the locker's stored
///         range matches; the gate (R-HOOK-12) sees the stand-in exactly as it sees Arc's PositionManager (the
///         Portal's mint passed it; an outsider's mint through the stand-in is refused); `launches(token)` answers.
///         The filename is a leftover of a scratch smoke test (this run may not delete files).
contract P4aFixtureSelfTest is P4aBase {
    using StateLibrary for IPoolManager;

    function test_fixture_launchStandInAndPositionManager() public {
        uint8[3] memory decs = [uint8(6), 8, 18];
        for (uint256 d; d < 3; ++d) {
            for (uint256 o; o < 2; ++o) {
                L memory l = _launch(_cfg(decs[d], o == 0));
                assertEq(posm.ownerOf(l.positionId), address(l.locker));
                assertEq(l.locker.positionId(), l.positionId);
                assertEq(l.locker.tickLower(), l.tl);
                assertEq(l.locker.tickUpper(), l.tu);
                assertEq(l.locker.sqrtPriceLowerX96(), TickMath.getSqrtPriceAtTick(l.tl));
                assertEq(
                    posm.getPositionLiquidity(l.positionId),
                    IPoolManager(address(pm)).getLiquidity(l.key.toId()),
                    "the own position is the whole pool"
                );
                assertEq(this.launches(address(l.token)).positionId, l.positionId);
                assertEq(this.launches(address(l.token)).poolId, l.hook.poolId());
                assertEq(l.tickStart % 200, 0, "start tick on the spacing");
                // An outsider minting through the PositionManager stand-in is refused by the hook's gate.
                _outsiderMintRefused(l);
            }
        }
    }

    function _outsiderMintRefused(L memory l) internal {
        bytes memory actions = abi.encodePacked(uint8(0x02)); // MINT_POSITION
        bytes[] memory params = new bytes[](1);
        params[0] = abi.encode(l.key, l.tl, l.tu, uint256(1e9), type(uint128).max, type(uint128).max, ALICE, bytes(""));
        vm.prank(ALICE);
        (bool ok, bytes memory ret) = address(posm)
            .call(abi.encodeCall(posm.modifyLiquidities, (abi.encode(actions, params), vm.getBlockTimestamp())));
        assertFalse(ok, "outside add refused");
        bytes memory inner = abi.encodeWithSelector(IArgusV6TaxHook.OutsideLiquidity.selector, address(posm), ALICE);
        assertTrue(_contains(ret, inner), "it is the gate's OutsideLiquidity, not an incidental revert");
    }

    function _contains(bytes memory hay, bytes memory needle) internal pure returns (bool) {
        if (needle.length > hay.length) return false;
        for (uint256 i; i + needle.length <= hay.length; ++i) {
            bool m = true;
            for (uint256 j; j < needle.length; ++j) {
                if (hay[i + j] != needle[j]) {
                    m = false;
                    break;
                }
            }
            if (m) return true;
        }
        return false;
    }
}
