// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Emits the Uniswap v3 events and answers the reads g2-pool-check consumes, so that script's decoding
///         can be proven on a local chain. It is not a pool. It lives here because this is the only Foundry
///         project the tools can build from.
contract MockV3Pool {
    event Initialize(uint160 sqrtPriceX96, int24 tick);
    event Mint(
        address sender,
        address indexed owner,
        int24 indexed tickLower,
        int24 indexed tickUpper,
        uint128 amount,
        uint256 amount0,
        uint256 amount1
    );
    event Swap(
        address indexed sender,
        address indexed recipient,
        int256 amount0,
        int256 amount1,
        uint160 sqrtPriceX96,
        uint128 liquidity,
        int24 tick
    );

    address public immutable factory;
    address public immutable token0;
    address public immutable token1;
    uint24 public immutable fee;
    int24 public immutable tickSpacing;
    uint128 public liquidity;

    int24 private _tick;
    uint160 private _sqrt;

    constructor(address factory_, address token0_, address token1_, uint24 fee_, int24 tickSpacing_) {
        (factory, token0, token1, fee, tickSpacing) = (factory_, token0_, token1_, fee_, tickSpacing_);
    }

    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {
        return (_sqrt, _tick, 0, 1, 1, 0, true);
    }

    function initialize(uint160 sqrtPriceX96, int24 tick) external {
        (_sqrt, _tick) = (sqrtPriceX96, tick);
        emit Initialize(sqrtPriceX96, tick);
    }

    function mint(address positionOwner, int24 tickLower, int24 tickUpper, uint128 amount) external {
        liquidity += amount;
        emit Mint(msg.sender, positionOwner, tickLower, tickUpper, amount, 0, 0);
    }

    /// A sell of token0: the sender pays gross, and a fee-on-transfer token0 burns its fee in the same transaction.
    function sell(uint256 gross) external {
        IERC20 token = IERC20(token0);
        uint256 before = token.balanceOf(address(this));
        token.transferFrom(msg.sender, address(this), gross);
        int256 received = int256(token.balanceOf(address(this)) - before);
        emit Swap(msg.sender, msg.sender, received, -1, _sqrt, liquidity, _tick);
    }
}

/// @notice The part of a NonfungiblePositionManager g2-pool-check reads: IncreaseLiquidity in the Mint's transaction,
///         then ownerOf.
contract MockPositionManager {
    event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);

    mapping(uint256 tokenId => address holder) public ownerOf;

    function mintThrough(MockV3Pool pool, uint256 tokenId, address holder, int24 tickLower, int24 tickUpper, uint128 amount)
        external
    {
        ownerOf[tokenId] = holder;
        pool.mint(address(this), tickLower, tickUpper, amount);
        emit IncreaseLiquidity(tokenId, amount, 0, 0);
    }
}
