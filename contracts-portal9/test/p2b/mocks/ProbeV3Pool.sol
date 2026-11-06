// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice A whitelisted v3-style leg pool that, inside its `swap`, has an outside address (`prober`) call the Zap's
///         `uniswapV3SwapCallback`, then reverts with `Probe(whether that call went through)`. Only the active pool may
///         be paid by the callback (R-BSK-5; R16a, mutant Z2), so the outside call must fail.
contract ProbeV3Pool {
    error Probe(bool strangerCallbackSucceeded);

    address public immutable token0;
    address public immutable token1;
    address internal immutable _prober;

    constructor(address t0, address t1, address prober) {
        token0 = t0;
        token1 = t1;
        _prober = prober;
    }

    function swap(address, bool, int256, uint160, bytes calldata) external returns (int256, int256) {
        (bool ok, bytes memory ret) = _prober.call(abi.encodeWithSignature("poke(address)", msg.sender));
        revert Probe(ok && abi.decode(ret, (bool)));
    }
}
