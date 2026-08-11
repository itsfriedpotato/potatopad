// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice A fee recipient that refuses ETH.
///
///         Stands in for the realistic version of this mistake: a treasury that is
///         a multisig, a Safe with a guard, or any contract without a payable
///         fallback. Setting one as `feeRecipient` must NOT be able to stop people
///         trading, which is the invariant {PotatoFeeLocker._payTreasury} already
///         holds and {HigherFeeRouter} now matches.
contract RejectingRecipient {
    receive() external payable {
        revert("no thanks");
    }
}
