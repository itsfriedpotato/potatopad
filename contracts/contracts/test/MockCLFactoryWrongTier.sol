// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice A CLFactory whose spacing->fee table disagrees with {HigherCurvePad}:
///         it answers 0.3% for spacing 2000 instead of 1%.
///
///         Exists to prove the pad's constructor guard catches a WRONG TIER TABLE,
///         not merely a missing function. Pointing the guard at an EOA or an
///         unrelated contract would revert for the trivial reason that the call
///         has no target — which would leave the interesting case (a real factory
///         with a different table, e.g. a redeploy that reorders its tiers)
///         completely untested.
contract MockCLFactoryWrongTier {
    function tickSpacingToFee(int24) external pure returns (uint24) {
        return 3000;
    }

    function getPool(address, address, int24) external pure returns (address) {
        return address(0);
    }
}
