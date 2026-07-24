// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {PotatoPoorToken} from "./PotatoPoorToken.sol";

/// @title PotatoPoorTokenFactory
/// @notice Deploys "Give the Poor Mode" tokens on behalf of {PotatoCurvePad}.
///         Separate from {PotatoTokenFactory} for one reason: initcode size.
///         Every factory's creation bytecode carries its token types' creation
///         bytecode as data, and every pad's initcode carries its factories'.
///         Adding the poor token to {PotatoTokenFactory} pushed the pads over
///         the 48 KB EIP-3860 initcode limit — a dedicated factory keeps each
///         deployment under it. Everything else (pad-only deploys, CREATE2
///         griefing resistance, baked launch params) mirrors the base factory.
contract PotatoPoorTokenFactory {
    /// @notice The launchpad that deployed this factory — the only permitted caller.
    address public immutable pad;

    // Launch parameters, fixed by the pad at construction (the pad is the
    // single source of truth for token economics). The tier registry is baked
    // here too — one pad, one registry.
    address public immutable positionManager;
    address public immutable locker;
    address public immutable weth;
    address public immutable poorRegistry;
    uint256 public immutable totalSupply;
    uint256 public immutable maxWallet;
    uint256 public immutable antiSnipeBlocks;

    error OnlyPad();
    error DeployFailed();

    constructor(
        address pad_,
        address positionManager_,
        address locker_,
        address weth_,
        address poorRegistry_,
        uint256 totalSupply_,
        uint256 maxWallet_,
        uint256 antiSnipeBlocks_
    ) {
        // Explicit pad rather than msg.sender — see {PotatoTokenFactory}.
        pad = pad_;
        positionManager = positionManager_;
        locker = locker_;
        weth = weth_;
        poorRegistry = poorRegistry_;
        totalSupply = totalSupply_;
        maxWallet = maxWallet_;
        antiSnipeBlocks = antiSnipeBlocks_;
    }

    /// @notice keccak of the full CREATE2 initcode for a poor launch — what the
    ///         pad needs to predict (and vet) a token's address before committing.
    function initCodeHash(string calldata name, string calldata symbol) external view returns (bytes32) {
        return keccak256(_initCode(name, symbol));
    }

    /// @notice CREATE2-deploys a poor-token launch. Pad-only; deploys exactly
    ///         the bytes {initCodeHash} hashes.
    function deploy(string calldata name, string calldata symbol, bytes32 salt)
        external
        returns (address deployed)
    {
        if (msg.sender != pad) revert OnlyPad();

        bytes memory code = _initCode(name, symbol);
        assembly ("memory-safe") {
            deployed := create2(0, add(code, 0x20), mload(code), salt)
        }
        if (deployed == address(0)) revert DeployFailed();
    }

    /// @notice The address a launch will deploy to for `salt`.
    function computeAddress(bytes32 salt, bytes32 hash) external view returns (address) {
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, hash))))
        );
    }

    /// @dev Creation bytecode + constructor args (the reward token's, plus the
    ///      tier registry baked at factory construction).
    function _initCode(string calldata name, string calldata symbol) internal view returns (bytes memory) {
        return abi.encodePacked(
            type(PotatoPoorToken).creationCode,
            abi.encode(
                name,
                symbol,
                totalSupply,
                pad,
                positionManager,
                locker,
                maxWallet,
                antiSnipeBlocks,
                weth,
                poorRegistry
            )
        );
    }
}
