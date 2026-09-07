// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {
    ArgusV4Portal,
    IV4PoolManager,
    IV4PositionManagerPad,
    IV4StateView
} from "../../src/ArgusV4Portal.sol";

/// @title ArgusV4PortalHarness
/// @notice Exposes three `internal` members of {ArgusV4Portal} so tests drive
///         THE PORTAL'S OWN CODE rather than a copy of it.
///
/// @dev WHY THIS EXISTS RATHER THAN A REIMPLEMENTATION IN THE TEST. A check
///      built on the same model as the thing it checks is not independent, and
///      the way that shows up is a mutation run in which nothing dies: mutate
///      `_alignToSpacing` and a unit test carrying its own copy of the same
///      arithmetic stays green forever.
///
///      It adds NOTHING to `ArgusV4Portal`'s deployed surface - internal
///      functions are not in the ABI, and
///      `test_U3_externalSurfaceIsExactlyThis` still enumerates twenty-two
///      entries against the real artifact. This contract is never deployed
///      anywhere but a test.
contract ArgusV4PortalHarness is ArgusV4Portal {
    constructor(
        IV4PoolManager pm,
        IV4PositionManagerPad posm,
        IV4StateView sv,
        address tokenImpl_,
        address feeLockerImpl_,
        address treasury_,
        uint16 lockerTreasuryBps_,
        uint16 devBuyMaxBps_
    ) ArgusV4Portal(pm, posm, sv, tokenImpl_, feeLockerImpl_, treasury_, lockerTreasuryBps_, devBuyMaxBps_) {}

    function verify(Built memory b) external view {
        _verifyPosition(b);
    }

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
