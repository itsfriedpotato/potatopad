// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FullLineForkBase} from "./FullLineForkBase.sol";

/// @notice R14 on the Arc mainnet fork (block 23,926,200, the pin of every earlier fork suite): the whole line, real
///         everywhere except the lock vault, deployed through Arc's REAL CREATE2 deployer `0x4e59…956c` in §10 order on
///         Arc's REAL PoolManager `0x8366…0951` and PositionManager `0x6049…f82b`, with the REAL Aero Lite TWAP and v4
///         spot readers pricing EURC from Arc's pools (the R-QR-4 route). USDC is Arc's real FiatToken (EIP-3009) over
///         the P1b native-balance precompile mock. Quotes: EURC (plain) and the basket USDC/EURC ($0.50 each at the
///         pin) created through the REAL BasketFactory. The same flow as the unit suite runs on both.
/// forge-config: default.isolate = true
contract ArgusV6FullLineForkTest is FullLineForkBase {
    /// @notice The full flow on EURC (plain quote; `launchWithPermit` = the Permit2 path against Arc's real Permit2).
    function test_fork_fullLine_e2e_eurc() public {
        assertEq(block.gaslimit, 30_000_000, "Arc block gas limit");
        _flow(EURC, 1e6);
    }

    /// @notice The full flow on USDC (`launchWithPermit` = EIP-3009 against Arc's real FiatToken).
    function test_fork_fullLine_e2e_usdc() public {
        _flow(USDC, 1e6);
    }

    /// @notice The full flow on the USDC/EURC basket: the router unwraps it into USDC and EURC (R-BSK-6).
    function test_fork_fullLine_e2e_basket() public {
        _flow(address(basket), 1e18);
    }

    /// @notice §9.2 worst case on Arc, both entry points, EURC and the basket: <= 15M (and <= 50% of Arc's 30M).
    function test_fork_fullLine_gas_worstCase() public {
        _worstCase(EURC);
        _worstCase(address(basket));
    }
}
