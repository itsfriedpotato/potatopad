// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Minimal surface {PotatoPoorToken} and {PotatoCurvePad} need from
///         {PoorRegistry}. Declared once so neither pulls in the full registry.
interface IPoorRegistry {
    function tierOf(address account) external view returns (uint8);
    function owner() external view returns (address);
}
