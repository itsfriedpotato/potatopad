// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {IV4StateView} from "./ArgusV4Portal.sol";
import {ArgusV4HookFlags, ArgusV4TaxHook} from "./ArgusV4TaxHook.sol";
import {V4PoolKey} from "./ArgusV4FeeLocker.sol";

/// @notice The Portal getters this lens reads. All four are already public on
///         {ArgusV4HookedPortal}, so the lens needs no new surface there.
interface IArgusV4HookedPortalView {
    function poolManager() external view returns (address);
    function stateView() external view returns (address);
    function quoteAsset() external view returns (address);
    function tokenImpl() external view returns (address);
    function splitterImpl() external view returns (address);
    function poolIdFor(address token, address hook) external view returns (bytes32);
}

/// @notice The four miner-facing views, off the Portal.
///
/// @dev MEASUREMENT ARTEFACT. This exists to price the EIP-170 lever, not to
///      ship. It carries its OWN copy of `type(ArgusV4TaxHook).creationCode`,
///      which is the whole catch: the Portal keeps its copy too, because
///      `_deployHook` splices the same blob on the launch path. Nothing leaves
///      the Portal except the four function bodies and their dispatcher entries.
///
///      🔴 AND THE SECOND COPY IS THE RISK THE PORTAL'S OWN NATSPEC NAMES. The
///      reason those views were on the Portal is that a miner rebuilding the
///      init code mines against its own reconstruction. A lens is exactly such a
///      reconstruction: it agrees only while both are compiled from one source
///      tree with one solc and one settings block, and a divergence produces a
///      salt the Portal rejects for a reason no error message can explain.
contract ArgusV4HookedLens {
    IArgusV4HookedPortalView public immutable portal;

    /// @dev Hard-coded because it is `private constant` on the Portal. Another
    ///      thing that can silently drift.
    bytes32 private constant SPLITTER_SALT_DOMAIN = "ARGUS_V4_HOOKED_SPLITTER";

    uint24 private constant POOL_FEE = 10_000;
    int24 private constant TICK_SPACING = 200;

    error LaunchGriefed();

    constructor(address portal_) {
        portal = IArgusV4HookedPortalView(portal_);
    }

    function hookInitCodeHash(address splitter_, uint16 taxBps) public view returns (bytes32) {
        return keccak256(_hookInitCode(splitter_, taxBps));
    }

    function hookCreate2Salt(address creator, bytes32 hookSalt) public pure returns (bytes32) {
        return keccak256(abi.encode(creator, hookSalt));
    }

    function predictSplitter(address creator, bytes32 salt) public view returns (address) {
        return Clones.predictDeterministicAddress(
            portal.splitterImpl(),
            keccak256(abi.encode(creator, salt, SPLITTER_SALT_DOMAIN)),
            address(portal)
        );
    }

    function predictHook(address creator, bytes32 salt, bytes32 hookSalt, uint16 taxBps)
        external
        view
        returns (address hook, uint160 mask, bool valid)
    {
        bytes32 h = hookInitCodeHash(predictSplitter(creator, salt), taxBps);
        hook = _create2Address(h, hookCreate2Salt(creator, hookSalt));
        mask = uint160(hook) & ArgusV4HookFlags.ALL_MASK;
        valid = mask == ArgusV4HookFlags.REQUIRED;
    }

    function predictToken(address creator, bytes32 salt, address hook)
        external
        view
        returns (address predicted)
    {
        bytes32 tokenSalt = keccak256(abi.encode(creator, salt));
        predicted = Clones.predictDeterministicAddress(portal.tokenImpl(), tokenSalt, address(portal));
        if (predicted.code.length != 0) revert LaunchGriefed();
        (uint160 sqrtPriceX96,,,) =
            IV4StateView(portal.stateView()).getSlot0(portal.poolIdFor(predicted, hook));
        if (sqrtPriceX96 != 0) revert LaunchGriefed();
    }

    /// @dev THE SECOND COPY. Byte-for-byte the Portal's `_hookInitCode`, and it
    ///      has to be: the Portal's copy is not readable from here.
    function _hookInitCode(address splitter_, uint16 taxBps) private view returns (bytes memory) {
        return abi.encodePacked(
            type(ArgusV4TaxHook).creationCode,
            abi.encode(
                portal.poolManager(),
                address(portal),
                splitter_,
                portal.quoteAsset(),
                POOL_FEE,
                TICK_SPACING,
                taxBps
            )
        );
    }

    function _create2Address(bytes32 initCodeHash, bytes32 salt) private view returns (address) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return address(
            uint160(
                uint256(keccak256(abi.encodePacked(bytes1(0xff), address(portal), salt, initCodeHash)))
            )
        );
    }
}
