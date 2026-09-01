// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {HigherToken} from "./HigherToken.sol";

/// @title HigherTokenFactory
/// @notice {PotatoTokenFactory} for the up. (Slipstream) pad. Same contract in
///         every respect — same pad-only `deploy`, same CREATE2 griefing
///         resistance, same baked launch params, same `initCodeHash` contract with
///         the pad — except that the holder-rewards branch deploys
///         {HigherRewardToken} instead of {PotatoRewardToken}.
///
///         It deploys {HigherToken} and nothing else. The holder-rewards and
///         Give-the-Poor lines are not carried over to this pad, so this factory
///         has a single branch and carries a single token's creation bytecode.
///
///         A SEPARATE factory rather than a flag on the existing one, for two
///         reasons. Each pad verifies `tokenFactory.pad() == address(this)` at
///         construction, so a new pad needs a new factory regardless. And a
///         factory's runtime code carries the full creation bytecode of every
///         token type it can deploy — carrying both the Uniswap and the up. reward
///         lines would push the pad's own initcode past the EIP-3860 limit, which
///         is the same constraint that split {PotatoPoorTokenFactory} out in the
///         first place.
contract HigherTokenFactory {
    /// @notice The launchpad that deployed this factory — the only permitted caller.
    address public immutable pad;

    // Launch parameters, fixed by the pad at construction so the pad stays the
    // single source of truth for token economics.
    address public immutable positionManager;
    address public immutable locker;
    address public immutable weth;
    uint256 public immutable totalSupply;

    /// @notice What {HigherToken} is constructed with for the base's now-unused
    ///         cap fields. {HigherToken} overrides the check away entirely, so
    ///         these exist only so its inherited getters do not read as a cap that
    ///         is silently not enforced: an unreachable `maxWallet` and a window
    ///         that closes in the launch block.
    uint256 internal constant NO_MAX_WALLET = type(uint256).max;
    uint256 internal constant NO_ANTI_SNIPE_WINDOW = 0;

    error OnlyPad();
    error DeployFailed();

    constructor(
        address pad_,
        address positionManager_,
        address locker_,
        address weth_,
        uint256 totalSupply_
    ) {
        // Explicit pad rather than msg.sender: the factory is deployed by the
        // launch script (pad initcode can't carry its own factories — EIP-3860),
        // and the pad verifies pad()/locker() wiring at construction.
        pad = pad_;
        positionManager = positionManager_;
        locker = locker_;
        weth = weth_;
        totalSupply = totalSupply_;
    }

    /// @notice keccak of the full CREATE2 initcode for a launch — what the pad
    ///         needs to predict (and vet) a token's address before committing.
    function initCodeHash(string calldata name, string calldata symbol)
        external
        view
        returns (bytes32)
    {
        return keccak256(_initCode(name, symbol));
    }

    /// @notice CREATE2-deploys a launch token. Pad-only.
    /// @dev Deploys the very bytes {initCodeHash} hashes, so the address the pad
    ///      vetted cannot diverge from the address that gets deployed.
    function deploy(string calldata name, string calldata symbol, bytes32 salt)
        external
        returns (address deployed)
    {
        if (msg.sender != pad) revert OnlyPad();

        bytes memory code = _initCode(name, symbol);
        assembly ("memory-safe") {
            deployed := create2(0, add(code, 0x20), mload(code), salt)
        }
        // The pad vets each candidate address as code-free before calling, so a
        // zero here means the token's own constructor reverted.
        if (deployed == address(0)) revert DeployFailed();
    }

    /// @notice The address a launch will deploy to for `salt`.
    function computeAddress(bytes32 salt, bytes32 hash) external view returns (address) {
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, hash))))
        );
    }

    /// @dev Creation bytecode + ABI-encoded constructor args. ONE token type: this
    ///      pad ships only the plain launch, so there is no branch here and no
    ///      second creation bytecode riding in this factory's runtime code.
    function _initCode(string calldata name, string calldata symbol)
        internal
        view
        returns (bytes memory)
    {
        return abi.encodePacked(
            type(HigherToken).creationCode,
            abi.encode(
                name, symbol, totalSupply, pad, positionManager, locker,
                NO_MAX_WALLET, NO_ANTI_SNIPE_WINDOW
            )
        );
    }
}
