// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";

/// @notice The Safe v1.4.1 calls the fork tests use (Safe, SafeProxyFactory). ABI from safe-smart-account v1.4.1; every
///         one is identical in v1.5.0 and v1.3.0 (the fixture's other versions), except `setModuleGuard` (v1.5.0 only).
interface ISafeV141 {
    function setup(
        address[] calldata owners,
        uint256 threshold,
        address to,
        bytes calldata data,
        address fallbackHandler,
        address paymentToken,
        uint256 payment,
        address payable paymentReceiver
    ) external;
    function execTransaction(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address payable refundReceiver,
        bytes memory signatures
    ) external payable returns (bool);
    function getTransactionHash(
        address to,
        uint256 value,
        bytes calldata data,
        uint8 operation,
        uint256 safeTxGas,
        uint256 baseGas,
        uint256 gasPrice,
        address gasToken,
        address refundReceiver,
        uint256 nonce
    ) external view returns (bytes32);
    function approveHash(bytes32 hashToApprove) external;
    function nonce() external view returns (uint256);
    function enableModule(address module) external;
    function setGuard(address guard) external;
    function changeThreshold(uint256 threshold) external;
    function addOwnerWithThreshold(address owner, uint256 threshold) external;
    function removeOwner(address prevOwner, address owner, uint256 threshold) external;
    function getOwners() external view returns (address[] memory);
    function setFallbackHandler(address handler) external;
    function setModuleGuard(address moduleGuard) external; // v1.5.0 only
}

interface ISafeProxyFactoryV141 {
    function createProxyWithNonce(address singleton, bytes memory initializer, uint256 saltNonce)
        external
        returns (address proxy);
}

/// @title SafeV141Fixture - a REAL Safe v1.4.1 proxy on the Arc fork (IA3-005, v2.24 §0.16), for the deploy-path tests
/// @notice Arc's canonical Safe v1.4.1 deployments, measured read-only on Arc (code present at the fork pin 23,926,200
///         and at 24,304,709; `VERSION()` = "1.4.1" on both singletons): `Safe` 0x4167…461a, `SafeL2` 0x29fc…C762,
///         `SafeProxyFactory` 0x4e1D…ec67, `CompatibilityFallbackHandler` 0xfd07…Ec99. The proxy is created exactly as
///         the Safe UI does (`createProxyWithNonce` + `setup`). `_safeExec` runs ONE Safe transaction with two owners'
///         approvals (the pre-approved-hash signature, v = 1: one owner `approveHash`es, the other executes), so the
///         Safe's own signature check runs (the R18 `StandInSafe` had none).
///         IA-R3b (M's Q1 / Q2 answers): also Arc's canonical Safe v1.5.0 deployments, and v1.3.0 as a real version the
///         gate must refuse. Measured read-only on Arc at the pin and at 24,322,793 (`VERSION()` on each singleton;
///         every runtime code hash equals the canonical one in safe-global/safe-deployments, the handlers' too):
///         v1.5.0 `Safe` 0xFf51…a44b, `SafeL2` 0xEdd1…7C7e, `SafeProxyFactory` 0x14F2…5e7b,
///         `CompatibilityFallbackHandler` 0x3EfC…77f4; v1.3.0 `Safe` 0xd9Db…9552 ("1.3.0"), its factory 0xa6B7…6AB2.
abstract contract SafeV141Fixture is Test {
    address internal constant SAFE_SINGLETON = 0x41675C099F32341bf84BFc5382aF534df5C7461a;
    address internal constant SAFE_SINGLETON_L2 = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;
    address internal constant SAFE_PROXY_FACTORY = 0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67;
    address internal constant SAFE_FALLBACK_HANDLER = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;
    address internal constant SAFE150_SINGLETON = 0xFf51A5898e281Db6DfC7855790607438dF2ca44b;
    address internal constant SAFE150_SINGLETON_L2 = 0xEdd160fEBBD92E350D4D398fb636302fccd67C7e;
    address internal constant SAFE150_PROXY_FACTORY = 0x14F2982D601c9458F93bd70B218933A6f8165e7b;
    address internal constant SAFE150_FALLBACK_HANDLER = 0x3EfCBb83A4A7AfcB4F68D501E2c2203a38be77f4;
    address internal constant SAFE130_SINGLETON = 0xd9Db270c1B5E3Bd161E8c8503c55cEABeE709552;
    address internal constant SAFE130_PROXY_FACTORY = 0xa6B71E26C5e0845f74c812102Ca7114b6a896AB2;
    // TEST-ONLY stand-in owners (unlocked by vm.prank; no keys). 2-of-3, as §10 step 4's example.
    address internal constant SAFE_OWNER_A = address(0x0A11CE);
    address internal constant SAFE_OWNER_B = address(0x0B0B);
    address internal constant SAFE_OWNER_C = address(0x0C0C);

    /// @dev A proxy of `singleton` from its own version's factory, with that version's CompatibilityFallbackHandler
    ///      (v1.3.0: none), as the Safe UI creates one.
    function _newSafe(address singleton, uint256 threshold, uint256 saltNonce) internal returns (address safe) {
        if (singleton == SAFE150_SINGLETON || singleton == SAFE150_SINGLETON_L2) {
            return _newSafeWith(SAFE150_PROXY_FACTORY, singleton, SAFE150_FALLBACK_HANDLER, threshold, saltNonce);
        }
        if (singleton == SAFE130_SINGLETON) {
            return _newSafeWith(SAFE130_PROXY_FACTORY, singleton, address(0), threshold, saltNonce);
        }
        return _newSafeWith(SAFE_PROXY_FACTORY, singleton, SAFE_FALLBACK_HANDLER, threshold, saltNonce);
    }

    function _newSafeWith(address factory, address singleton, address handler, uint256 threshold, uint256 saltNonce)
        internal
        returns (address safe)
    {
        address[] memory owners = new address[](3);
        owners[0] = SAFE_OWNER_A;
        owners[1] = SAFE_OWNER_B;
        owners[2] = SAFE_OWNER_C;
        bytes memory init = abi.encodeCall(
            ISafeV141.setup, (owners, threshold, address(0), "", handler, address(0), 0, payable(address(0)))
        );
        safe = ISafeProxyFactoryV141(factory).createProxyWithNonce(singleton, init, saltNonce);
    }

    /// @dev ONE Safe transaction (`operation` 0 = CALL, 1 = DELEGATECALL, e.g. to MultiSendCallOnly), approved by owners
    ///      A and B. Reverts as a whole if the inner call reverts (safeTxGas = 0, gasPrice = 0: GS013).
    function _safeExec(address safe, address to, uint256 value, bytes memory data, uint8 operation) internal {
        ISafeV141 s = ISafeV141(safe);
        bytes32 h = s.getTransactionHash(to, value, data, operation, 0, 0, 0, address(0), address(0), s.nonce());
        (address lo, address hi) =
            SAFE_OWNER_A < SAFE_OWNER_B ? (SAFE_OWNER_A, SAFE_OWNER_B) : (SAFE_OWNER_B, SAFE_OWNER_A);
        vm.prank(lo);
        s.approveHash(h);
        // Signatures sorted by owner; v = 1: `lo` approved the hash, `hi` is msg.sender.
        bytes memory sigs = abi.encodePacked(
            bytes32(uint256(uint160(lo))), bytes32(0), uint8(1), bytes32(uint256(uint160(hi))), bytes32(0), uint8(1)
        );
        vm.prank(hi);
        require(
            s.execTransaction(to, value, data, operation, 0, 0, 0, address(0), payable(address(0)), sigs),
            "Safe transaction failed"
        );
    }
}
