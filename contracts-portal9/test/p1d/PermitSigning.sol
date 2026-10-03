// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {IEIP712} from "permit2/src/interfaces/IEIP712.sol";
import {LaunchParams} from "../../src/types/ArgusV6Types.sol";
import {MockUsdc3009} from "./mocks/P1dMocks.sol";

/// @notice Shared signing helpers for R-POR-13 (unit and fork): the launch digest from first principles, EIP-3009
///         `ReceiveWithAuthorization` and Permit2 `Permit(Batch)WitnessTransferFrom` signatures by a test key.
abstract contract PermitSigning {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address internal constant PERMIT2_ADDR = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    bytes32 internal constant RECEIVE_WITH_AUTHORIZATION_TYPEHASH =
        0xd099cc98ef71107a616c4f0f941f04c322d8e254fe26b3c6668db87aae413de8;
    bytes32 internal constant TOKEN_PERMISSIONS_TYPEHASH = keccak256("TokenPermissions(address token,uint256 amount)");
    string internal constant WITNESS_TYPE_STRING =
        "ArgusV6LaunchWitness witness)ArgusV6LaunchWitness(bytes32 launchDigest)TokenPermissions(address token,uint256 amount)";
    bytes32 internal constant LAUNCH_TYPEHASH = keccak256(
        "ArgusV6Launch(uint256 chainId,address portal,bytes32 params,address signer,uint256 totalAmount,uint256 deadline)"
    );
    /// @dev Permit2's `SignatureVerification` / `PermitErrors`.
    bytes4 internal constant P2_INVALID_SIGNER = bytes4(keccak256("InvalidSigner()"));
    bytes4 internal constant P2_INVALID_NONCE = bytes4(keccak256("InvalidNonce()"));

    /// @dev R-POR-13's formula, written out here (not through the library).
    function _digestOf(LaunchParams memory p, address portal_, address signer, uint256 total)
        internal
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(LAUNCH_TYPEHASH, block.chainid, portal_, keccak256(abi.encode(p)), signer, total, p.deadline)
        );
    }

    function _sig(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = VM.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    /// @dev EIP-3009 `ReceiveWithAuthorization(from, to, value, validAfter = 0, validBefore, nonce)` on `usdc`.
    function _sign3009(uint256 pk, address usdc, address to, uint256 value, uint256 validBefore, bytes32 nonce)
        internal
        view
        returns (bytes memory)
    {
        bytes32 h = keccak256(
            abi.encode(RECEIVE_WITH_AUTHORIZATION_TYPEHASH, VM.addr(pk), to, value, uint256(0), validBefore, nonce)
        );
        return _sig(pk, keccak256(abi.encodePacked("\x19\x01", MockUsdc3009(usdc).DOMAIN_SEPARATOR(), h)));
    }

    function _witness(bytes32 launchDigest_) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256("ArgusV6LaunchWitness(bytes32 launchDigest)"), launchDigest_));
    }

    /// @dev Permit2 witness transfer: one token = `PermitWitnessTransferFrom`, two = `PermitBatchWitnessTransferFrom`.
    function _signPermit2(
        uint256 pk,
        address spender,
        address[] memory tokens,
        uint256[] memory amounts,
        uint256 nonce,
        uint256 deadline,
        bytes32 witness,
        string memory typeString
    ) internal view returns (bytes memory) {
        bytes32 structHash;
        if (tokens.length == 1) {
            structHash = keccak256(
                abi.encode(
                    keccak256(
                        abi.encodePacked(
                            "PermitWitnessTransferFrom(TokenPermissions permitted,address spender,uint256 nonce,uint256 deadline,",
                            typeString
                        )
                    ),
                    keccak256(abi.encode(TOKEN_PERMISSIONS_TYPEHASH, tokens[0], amounts[0])),
                    spender,
                    nonce,
                    deadline,
                    witness
                )
            );
        } else {
            bytes32[] memory hs = new bytes32[](tokens.length);
            for (uint256 i; i < tokens.length; ++i) {
                hs[i] = keccak256(abi.encode(TOKEN_PERMISSIONS_TYPEHASH, tokens[i], amounts[i]));
            }
            structHash = keccak256(
                abi.encode(
                    keccak256(
                        abi.encodePacked(
                            "PermitBatchWitnessTransferFrom(TokenPermissions[] permitted,address spender,uint256 nonce,uint256 deadline,",
                            typeString
                        )
                    ),
                    keccak256(abi.encodePacked(hs)),
                    spender,
                    nonce,
                    deadline,
                    witness
                )
            );
        }
        return _sig(pk, keccak256(abi.encodePacked("\x19\x01", IEIP712(PERMIT2_ADDR).DOMAIN_SEPARATOR(), structHash)));
    }

    function _copy(LaunchParams memory p) internal pure returns (LaunchParams memory) {
        return abi.decode(abi.encode(p), (LaunchParams));
    }
}
