// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title IArgusV4LaunchToken6
/// @notice The launch-token seam Portal #6 calls: the frozen eight-argument
///         `IArgusV4LaunchToken` plus a NINTH argument, the launch's own quote asset.
///
/// @dev `initialize(string,string,string,uint256,address,address,address,address[],address)`
///      = `0x92e481f4`. The frozen form, `0xc4ee371e`, stays in `types/ArgusV4Types.sol`
///      for Portals #3-#5 and is not touched.
///
///      A DIFFERENT SELECTOR ON PURPOSE, AND THE BREAK IS THE LOUD KIND. A Portal
///      that still calls the eight-argument form against {ArgusV4LaunchToken6}
///      reverts inside `_deployParts` - the token has no fallback - instead of
///      launching a token whose QUOTE-mode rewards pay in an asset the launch never
///      collects. {ArgusV4LaunchToken6} inherits this interface, so the compiler
///      rather than a test holds the implementation to it.
///
///      `quoteAsset` is the asset the Portal admitted this launch under and paired
///      its pool against. The token stores it per clone and hands it to the reward
///      tracker as the payout asset of a `RewardMode.QUOTE` launch.
///
///      The strings are `memory`, not the frozen seam's `calldata`, for the
///      implementation's stack; see {ArgusV4LaunchToken6-initialize}. Data location
///      is not part of the ABI, so neither the selector nor a caller changes.
interface IArgusV4LaunchToken6 {
    function initialize(
        string memory name,
        string memory symbol,
        string memory logoURI,
        uint256 totalSupply,
        address supplyRecipient,
        address owner,
        address portal,
        address[] calldata extraExempt,
        address quoteAsset
    ) external;
}
