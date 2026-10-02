// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Test doubles for the two TWAP venues (shapes as measured on Arc: v3 slot0 has 7 fields, Aero Lite 6).
///         `observe([w, 0])` returns cumulatives whose mean tick over `w` is `meanTick` and whose harmonic-mean
///         liquidity is ~`liquidity`. Knobs make a read revert or burn gas.
abstract contract MockTwapPoolBase {
    address public token0;
    address public token1;
    int24 public meanTick;
    uint128 public liquidity = 1e18;
    uint16 public cardinality = 1_000;
    bool public revertObserve;
    uint256 public gasBurn;
    uint256 public minGasLeft;

    constructor(address a, address b) {
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    function setMeanTick(int24 t) external {
        meanTick = t;
    }

    function setLiquidity(uint128 l) external {
        liquidity = l;
    }

    function setCardinality(uint16 c) external {
        cardinality = c;
    }

    function setRevertObserve(bool r) external {
        revertObserve = r;
    }

    function setGasBurn(uint256 g) external {
        gasBurn = g;
    }

    /// @notice Models a read that fails CHEAPLY when short of gas (reverts early instead of running out of gas), so
    ///         the caller keeps most of its gas - the case a gas-starvation attack needs.
    function setMinGasLeft(uint256 g) external {
        minGasLeft = g;
    }

    function observe(uint32[] calldata secondsAgos)
        external
        view
        returns (int56[] memory tickCumulatives, uint160[] memory spl)
    {
        require(!revertObserve, "OLD");
        require(gasleft() >= minGasLeft, "gas");
        uint256 start = gasleft();
        uint256 x;
        while (start - gasleft() < gasBurn) {
            x = uint256(keccak256(abi.encode(x)));
        }
        uint32 w = secondsAgos[0];
        tickCumulatives = new int56[](2);
        spl = new uint160[](2);
        tickCumulatives[0] = 1_000_000;
        tickCumulatives[1] = 1_000_000 + int56(meanTick) * int56(uint56(w));
        spl[0] = 7;
        spl[1] = 7 + uint160((uint256(w) << 128) / liquidity);
    }
}

contract MockUniV3Pool is MockTwapPoolBase {
    uint24 public fee;

    constructor(address a, address b, uint24 fee_) MockTwapPoolBase(a, b) {
        fee = fee_;
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (1 << 96, meanTick, 0, cardinality, cardinality, 0, true);
    }
}

contract MockAeroLitePool is MockTwapPoolBase {
    int24 public tickSpacing;

    constructor(address a, address b, int24 ts) MockTwapPoolBase(a, b) {
        tickSpacing = ts;
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, bool) {
        return (1 << 96, meanTick, 0, cardinality, cardinality, true);
    }
}

contract MockUniV3Factory {
    mapping(bytes32 => address) internal pools;

    function register(MockUniV3Pool p) external {
        pools[keccak256(abi.encode(p.token0(), p.token1(), p.fee()))] = address(p);
    }

    function getPool(address a, address b, uint24 fee) external view returns (address) {
        (a, b) = a < b ? (a, b) : (b, a);
        return pools[keccak256(abi.encode(a, b, fee))];
    }
}

contract MockAeroLiteFactory {
    mapping(bytes32 => address) internal pools;

    function register(MockAeroLitePool p) external {
        pools[keccak256(abi.encode(p.token0(), p.token1(), p.tickSpacing()))] = address(p);
    }

    function getPool(address a, address b, int24 ts) external view returns (address) {
        (a, b) = a < b ? (a, b) : (b, a);
        return pools[keccak256(abi.encode(a, b, ts))];
    }
}
