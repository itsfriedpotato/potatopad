// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IV4PoolManager, IV4PositionManagerPad, IV4StateView} from "../../src/ArgusV4Portal.sol";
import {ArgusV4HookedPortal} from "../../src/ArgusV4HookedPortal.sol";
import {ArgusV4HookedSplitter} from "../../src/ArgusV4HookedSplitter.sol";

/// @title ArgusV4HookedPortalHarness
/// @notice Exposes the two `internal` curve functions {ArgusV4HookedPortal}
///         COPIED from the frozen `ArgusV4Portal`, so a test can drive THIS
///         contract's own bodies rather than a third copy of the arithmetic.
///
/// @dev H-4 of the Portal explains why the duplication exists at all: both
///      functions are `internal` on a contract that is frozen and audited with
///      an open deploy PR, and extracting them into a library would mean editing
///      it. Duplication is a drift hazard, so the drift is MEASURED -
///      `HookedMathParityTest` drives this harness beside
///      {ArgusV4PortalHarness}, which exposes the ORIGINAL's internals, over the
///      same inputs including a fuzz.
///
///      A test carrying its own copy of the arithmetic would share the copy's
///      blind spot and stay green through any mutation of either body. Two
///      independently-compiled bodies compared against each other cannot.
///
///      Adds NOTHING to the deployed surface - internal functions are not in the
///      ABI - and is never deployed outside a test.
contract ArgusV4HookedPortalHarness is ArgusV4HookedPortal {
    constructor(
        IV4PoolManager pm,
        IV4PositionManagerPad posm,
        IV4StateView sv,
        address tokenImpl_,
        address lockerImpl_,
        address splitterImpl_,
        address quoteAsset_,
        address treasury_,
        uint16 treasuryBps_
    )
        ArgusV4HookedPortal(pm, posm, sv, tokenImpl_, lockerImpl_, splitterImpl_, quoteAsset_, treasury_, treasuryBps_)
    {}

    function alignToSpacing(int24 tick, int24 spacing) external pure returns (int24) {
        return _alignToSpacing(tick, spacing);
    }

    function liquidityForWholeSupply(bool tokenIs0, uint160 lo, uint160 hi, uint256 supply)
        external
        pure
        returns (uint128)
    {
        return _liquidityForWholeSupply(tokenIs0, lo, hi, supply);
    }
}

/// @notice Exposes {ArgusV4HookedSplitter-_shares} and {-_weights} so the
///         allocation arithmetic can be fuzzed without a fork, a pool or a swap.
/// @dev Same reasoning as above: the test drives the contract's OWN body. A test
///      that reimplemented either one would share its blind spot and measure
///      nothing.
contract ArgusV4HookedSplitterHarness is ArgusV4HookedSplitter {
    function sharesOf(uint256 pot, uint16 wNamed, uint16 wDividend, uint16 wTotal)
        external
        pure
        returns (uint256 named, uint256 dividend, uint256 rest)
    {
        return _shares(pot, wNamed, wDividend, wTotal);
    }

    function weightsOf(uint160 sqrtPriceX96)
        external
        view
        returns (uint16 wQuote, uint16 wToken, uint16 divQuote, uint16 divToken, bytes32 reason)
    {
        return _weights(sqrtPriceX96);
    }

    /// @dev The two constants the ladder in `HookedSandwichLadderTest` chose, so
    ///      a test can assert the shipped number rather than restate it.
    function swapCapPpm() external pure returns (uint256) {
        return SWAP_CAP_PPM;
    }

    function swapLimitPpm() external pure returns (uint256) {
        return SWAP_LIMIT_PPM;
    }
}
