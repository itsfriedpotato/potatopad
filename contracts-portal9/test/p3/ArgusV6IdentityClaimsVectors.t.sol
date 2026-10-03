// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {ArgusV6IdentityClaims} from "../../src/ArgusV6IdentityClaims.sol";
import {Claim} from "../../src/types/ArgusV6Types.sol";
import {IArgusV6IdentityClaims} from "../../src/interfaces/IArgusV6IdentityClaims.sol";
import {IArgusV6CreatorRegistry} from "../../src/interfaces/IArgusV6CreatorRegistry.sol";


/// @notice R-ID-3 test vectors for the signer services (O8-O10): the domain, the type string, the struct hash, the
///         digest and three signatures, at a FIXED verifying contract on chain 5042. The values are hard-coded here and
///         in PORTAL9_P3_REPORT.md; a signer implementation must reproduce them byte for byte.
contract ArgusV6IdentityClaimsVectorsTest is Test {
    address constant VERIFIER = 0x1D3a000000000000000000000000000000000001;

    function _vectorClaim() internal pure returns (Claim memory c) {
        // forge-lint: disable-next-line(unsafe-typecast)
        c.provider = bytes32("x");
        c.subject = 1_234_567_890;
        c.recipient = 0x00000000000000000000000000000000000A11cE;
        c.tokens = new address[](2);
        c.tokens[0] = 0x1111111111111111111111111111111111111111;
        c.tokens[1] = 0x2222222222222222222222222222222222222222;
        c.nonce = 0;
        c.expiry = 1_800_003_600;
    }

    function test_R_ID_3_eip712Vectors() public {
        vm.chainId(5042);
        deployCodeTo(
            "ArgusV6IdentityClaims.sol:ArgusV6IdentityClaims",
            abi.encode(address(0x5AFE), address(this), IPoolManager(address(0x8366a39CC670B4001A1121B8F6A443A643e40951))),
            VERIFIER
        );
        ArgusV6IdentityClaims ic = ArgusV6IdentityClaims(VERIFIER);
        Claim memory c = _vectorClaim();
        bytes32 typeHash = keccak256(
            "Claim(bytes32 provider,uint256 subject,address recipient,address[] tokens,uint256 nonce,uint256 expiry)"
        );
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("ArgusIdentityClaims"),
                keccak256("1"),
                uint256(5042),
                VERIFIER
            )
        );
        bytes32 tokensHash = keccak256(abi.encodePacked(c.tokens));
        bytes32 structHash =
            keccak256(abi.encode(typeHash, c.provider, c.subject, c.recipient, tokensHash, c.nonce, c.expiry));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domain, structHash));
        assertEq(typeHash, 0xff4a2e10eca92ba9611fbee27c6de592983d2efde9b192801f2e9e2cba8b88f6);
        assertEq(domain, 0xe2b95ac4d18810563db0bcfbb4e7e48ebe247a16e6e960d712201f0d8e4e3280);
        assertEq(tokensHash, 0x1bbe365357fe28ec15df954baa1b29fb309dd0e8a21208d768bce9ab1c0c4fd0);
        assertEq(structHash, 0xf4e2f2d4fcee5bc633d80b451acf9e34a0d51091577fbeeb118de6593e3d24df);
        assertEq(digest, 0x3f07d6f6fa935b66d56ca36659b152035bb8cc904cba915d2a79b22d5d9ae78b);
        assertEq(ic.CLAIM_TYPEHASH(), typeHash);
        assertEq(ic.DOMAIN_SEPARATOR(), domain);
        assertEq(ic.claimDigest(c), digest);

        // TEST-ONLY keys: pk_i = keccak256("argus.p3.vector.signer." || i). Signatures are RFC 6979 (deterministic),
        // 65 bytes r || s || v, low-s. Sorted by signer address ascending: 1, 2, 0.
        address[3] memory signer = [
            0x3CF5f9C7d9F468327a5779c4e88623658f2d16cc, // i = 1
            0xd162401cE6050751bD7262E625bEDe8843a583a2, // i = 2
            0xd92ec30700bAA2577757D218a5ED0e076b7f6E16 // i = 0
        ];
        bytes[3] memory sig = [
            bytes(hex"c091ccc1ef7e58825ec1d48a00fab96ec4d4d3ad7a13521fcfb02b2fe8286d500f7760e85cc686eb47f5c3e1174177d2eeb6b69a33aaa270c6fd702d7364ccf11b"),
            bytes(hex"2bf1178f7cf29ab1780d9f118b1dc933c0f4da8903ea7f8da03b0a8bdfdc26400557959ab629884df767b5eb12015a686a83b1af2858cb2ef8e8ae69c72760501c"),
            bytes(hex"f571c5d4dd3c38bf102dad6e63c67621e68df62b5e14c902e149a769abb2b38333bec4678a1b547523287b92f17b0e65f2c780e6b30eb3e56d51bf617f2798821b")
        ];
        uint256[3] memory idx = [uint256(1), 2, 0];
        for (uint256 i; i < 3; ++i) {
            uint256 pk = uint256(keccak256(abi.encodePacked("argus.p3.vector.signer.", vm.toString(idx[i]))));
            assertEq(vm.addr(pk), signer[i]);
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
            assertEq(abi.encodePacked(r, s, v), sig[i]);
        }

        // The contract accepts them: any two, ascending, pass `_verify` (the claim then stops at the first token,
        // which is not bound in this bare fixture).
        address reg = address(0xBEEF);
        ic.wire(reg, address(0xB0B0));
        address[] memory set = new address[](3);
        (set[0], set[1], set[2]) = (signer[0], signer[1], signer[2]);
        vm.prank(address(0x5AFE));
        ic.setSignerSet(set, 2);
        vm.mockCall(reg, abi.encodeWithSelector(IArgusV6CreatorRegistry.escrowOf.selector), abi.encode(address(0)));
        vm.mockCall(
            0x8366a39CC670B4001A1121B8F6A443A643e40951,
            abi.encodeWithSelector(bytes4(keccak256("exttload(bytes32)"))),
            abi.encode(bytes32(uint256(1)))
        );
        vm.warp(c.expiry);
        bytes[] memory two = new bytes[](2);
        (two[0], two[1]) = (sig[0], sig[2]);
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.TokenNotBound.selector, c.tokens[0]));
        ic.claim(c, two);
        (two[0], two[1]) = (sig[2], sig[0]); // descending: refused before any token
        vm.expectRevert(abi.encodeWithSelector(IArgusV6IdentityClaims.SignersNotAscending.selector, uint256(1)));
        ic.claim(c, two);
    }
}
