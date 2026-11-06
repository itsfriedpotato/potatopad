// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "v4-core/types/PoolOperation.sol";

/// @notice Test-only: swaps and adds liquidity on the real PoolManager, settling ERC-20 or native sides.
contract AddonForkRouter is IUnlockCallback {
    IPoolManager public immutable pm;

    constructor(IPoolManager pm_) {
        pm = pm_;
    }

    receive() external payable {}

    function swap(PoolKey calldata key, SwapParams calldata params) external payable returns (BalanceDelta) {
        return abi.decode(pm.unlock(abi.encode(uint8(0), key, abi.encode(params), msg.sender)), (BalanceDelta));
    }

    function addLiquidity(PoolKey calldata key, ModifyLiquidityParams calldata params)
        external
        payable
        returns (BalanceDelta)
    {
        return abi.decode(pm.unlock(abi.encode(uint8(1), key, abi.encode(params), msg.sender)), (BalanceDelta));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (uint8 op, PoolKey memory key, bytes memory p, address who) = abi.decode(data, (uint8, PoolKey, bytes, address));
        BalanceDelta d;
        if (op == 0) {
            d = pm.swap(key, abi.decode(p, (SwapParams)), "");
        } else {
            (d,) = pm.modifyLiquidity(key, abi.decode(p, (ModifyLiquidityParams)), "");
        }
        _settle(key.currency0, d.amount0(), who);
        _settle(key.currency1, d.amount1(), who);
        return abi.encode(d);
    }

    function _settle(Currency c, int128 amt, address who) internal {
        if (amt < 0) {
            // forge-lint: disable-next-line(unsafe-typecast) -- amt < 0, so -amt > 0
            uint256 owed = uint256(uint128(-amt));
            pm.sync(c);
            if (Currency.unwrap(c) == address(0)) {
                pm.settle{value: owed}();
            } else {
                // forge-lint: disable-next-line(erc20-unchecked-transfer) -- a test token: reverts on failure
                IERC20(Currency.unwrap(c)).transferFrom(who, address(pm), owed);
                pm.settle();
            }
        } else if (amt > 0) {
            // forge-lint: disable-next-line(unsafe-typecast) -- amt > 0
            pm.take(c, who, uint256(uint128(amt)));
        }
    }
}
