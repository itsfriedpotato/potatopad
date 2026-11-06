// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ArgusV6TaxHook} from "../../src/ArgusV6TaxHook.sol";
import {TaxHookConfig} from "../../src/types/ArgusV6Types.sol";

/// @notice D-SUR-3 (DIFFERENTIAL_PLAN §4): the REAL V6 hook's surcharge code (`_snipeTaxBps`, `_surcharge`) on a given
///         (gross, elapsed) for a buy at this hook's buy tax. A test harness only: it inherits the hook unchanged and adds
///         one entry point that sets `launchedAt` so `elapsed` seconds have passed, then calls the two internal functions
///         the hook's swap path calls.
contract P8DiffSurchargeProbe is ArgusV6TaxHook {
    constructor(TaxHookConfig memory c) ArgusV6TaxHook(c) {}

    function buySurchargeAt(uint256 gross, uint256 elapsed) external returns (uint256) {
        // casting is safe: test timestamps are far below 2^40.
        // forge-lint: disable-next-line(unsafe-typecast)
        launchedAt = uint40(block.timestamp - elapsed);
        return _surcharge(gross, _snipeTaxBps(), true);
    }
}
