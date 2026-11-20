// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Builds a commutative-hash Merkle tree in memory for tests. The JS library's tree shape differs
///         but OpenZeppelin's MerkleProof accepts any sorted-pair tree. Byte-for-byte parity with the real
///         library is proven separately by MerkleParity.t.sol against a tool-generated fixture.
library MerkleHelper {
    function leaf(address holder, uint256 balance) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(holder, balance))));
    }

    /// HH3: an eligibility leaf, the contract's own encoding (ELIGIBILITY_TAG, rootIndex, account, amount), double-hashed.
    function eligibilityLeaf(bytes32 tag, uint256 rootIndex, address holder, uint256 amount) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(tag, rootIndex, holder, amount))));
    }

    function root(bytes32[] memory leaves) internal pure returns (bytes32) {
        bytes32[] memory level = leaves;
        while (level.length > 1) level = _next(level);
        return level[0];
    }

    function proof(bytes32[] memory leaves, uint256 index) internal pure returns (bytes32[] memory) {
        bytes32[] memory path = new bytes32[](32);
        uint256 depth;
        bytes32[] memory level = leaves;
        while (level.length > 1) {
            uint256 sibling = index ^ 1;
            if (sibling < level.length) path[depth++] = level[sibling];
            level = _next(level);
            index /= 2;
        }
        bytes32[] memory trimmed = new bytes32[](depth);
        for (uint256 i; i < depth; i++) {
            trimmed[i] = path[i];
        }
        return trimmed;
    }

    function _next(bytes32[] memory level) private pure returns (bytes32[] memory next) {
        next = new bytes32[]((level.length + 1) / 2);
        for (uint256 i; i < next.length; i++) {
            uint256 left = i * 2;
            next[i] = left + 1 < level.length ? _hashPair(level[left], level[left + 1]) : level[left];
        }
    }

    function _hashPair(bytes32 a, bytes32 b) private pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }
}
