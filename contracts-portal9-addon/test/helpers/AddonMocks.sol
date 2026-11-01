// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {PoolId} from "v4-core/types/PoolId.sol";
import {LaunchRecord} from "argus-v6/types/ArgusV6Types.sol";

/// @notice The PoolManager surface the recorder reads: `extsload` and `exttload`, with v4's real slot layout, so a test
///         can set any tick or liquidity without a swap (fast enough for the ring's fuzz and invariant runs).
contract MockPoolManager {
    bytes32 internal constant POOLS_SLOT = bytes32(uint256(6));
    bytes32 internal constant IS_UNLOCKED_SLOT = 0xc090fc4683624cfc3884e9d8de5eca132f2d0ec062aff75d43c0465d5ceeab23;

    mapping(bytes32 => bytes32) internal _s;
    bool public unlocked;

    function _state(bytes32 id) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(id, POOLS_SLOT));
    }

    function setPool(bytes32 id, uint160 sqrtP, int24 tick, uint128 liq) external {
        // forge-lint: disable-next-line(unsafe-typecast) -- the int24's two's-complement bits, as slot0 packs them
        uint256 packed = uint256(sqrtP) | (uint256(uint24(tick)) << 160);
        _s[_state(id)] = bytes32(packed);
        _s[bytes32(uint256(_state(id)) + 3)] = bytes32(uint256(liq));
    }

    function setUnlocked(bool on) external {
        unlocked = on;
    }

    function extsload(bytes32 slot) external view returns (bytes32) {
        return _s[slot];
    }

    function exttload(bytes32 slot) external view returns (bytes32) {
        return slot == IS_UNLOCKED_SLOT && unlocked ? bytes32(uint256(1)) : bytes32(0);
    }
}

/// @notice The Portal surface the recorder reads.
contract MockPortal {
    address public quoteRegistry;
    mapping(address => address) public hookOf;

    function setQuoteRegistry(address r) external {
        quoteRegistry = r;
    }

    function setHook(address token, address hook) external {
        hookOf[token] = hook;
    }

    function launches(address token) external view returns (LaunchRecord memory r) {
        r.hook = hookOf[token];
    }
}

contract MockToken is ERC20 {
    uint8 internal immutable _d;

    constructor(string memory s, uint8 d_) ERC20(s, s) {
        _d = d_;
    }

    function decimals() public view override returns (uint8) {
        return _d;
    }

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }
}
