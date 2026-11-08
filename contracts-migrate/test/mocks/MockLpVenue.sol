// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface IMintableToken {
    function mint(address to, uint256 amount) external;
}

/// @notice For tools/migrate-snapshot's local proof (round 8 T15): the logs and reads the snapshot's LP scan takes from a
///         Uniswap V3 pool. It is not a pool: it holds the tokens its positions stand for, and nothing prices them. It lives
///         here because this is the only Foundry project the tools build from.
contract MockLpPool {
    event Mint(
        address sender,
        address indexed owner,
        int24 indexed tickLower,
        int24 indexed tickUpper,
        uint128 amount,
        uint256 amount0,
        uint256 amount1
    );

    struct Position {
        uint128 liquidity;
        uint256 feeGrowthInside0LastX128;
        uint256 feeGrowthInside1LastX128;
        uint128 tokensOwed0;
        uint128 tokensOwed1;
    }

    address public immutable token0;
    address public immutable token1;
    uint24 public immutable fee;
    /// The pool's key: keccak256(abi.encodePacked(owner, tickLower, tickUpper)), as the real pool keys them.
    mapping(bytes32 key => Position) public positions;
    uint128 internal _protocolFee0;
    uint128 internal _protocolFee1;

    constructor(address token0_, address token1_, uint24 fee_) {
        (token0, token1, fee) = (token0_, token1_, fee_);
    }

    function protocolFees() external view returns (uint128, uint128) {
        return (_protocolFee0, _protocolFee1);
    }

    /// Protocol fees the pool holds: minted into it, as swaps would leave them.
    function addProtocolFees(uint128 amount0, uint128 amount1) external {
        if (amount0 != 0) IMintableToken(token0).mint(address(this), amount0);
        if (amount1 != 0) IMintableToken(token1).mint(address(this), amount1);
        _protocolFee0 += amount0;
        _protocolFee1 += amount1;
    }

    /// What pool.mint logs, with the tokens it is paid minted into it.
    function logMint(address sender, address owner, int24 tickLower, int24 tickUpper, uint128 amount, uint256 amount0, uint256 amount1)
        external
    {
        if (amount0 != 0) IMintableToken(token0).mint(address(this), amount0);
        if (amount1 != 0) IMintableToken(token1).mint(address(this), amount1);
        emit Mint(sender, owner, tickLower, tickUpper, amount, amount0, amount1);
    }

    /// A live position minted on the pool itself, by an owner other than the manager.
    function mintDirect(address owner, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 amount1) external {
        this.logMint(msg.sender, owner, tickLower, tickUpper, liquidity, 0, amount1);
        positions[keccak256(abi.encodePacked(owner, tickLower, tickUpper))].liquidity += liquidity;
    }

    function pay(address token, address to, uint256 amount) external {
        require(IERC20(token).transfer(to, amount), "pay");
    }
}

/// @notice The NonfungiblePositionManager reads and logs the LP scan uses: Mint on the pool then IncreaseLiquidity in one
///         transaction, ownerOf, positions, and decreaseLiquidity plus collect through multicall, from the owner only.
contract MockPositionManager {
    event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1);
    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);

    struct DecreaseLiquidityParams {
        uint256 tokenId;
        uint128 liquidity;
        uint256 amount0Min;
        uint256 amount1Min;
        uint256 deadline;
    }

    struct CollectParams {
        uint256 tokenId;
        address recipient;
        uint128 amount0Max;
        uint128 amount1Max;
    }

    struct Pos {
        address owner;
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
        uint128 owed0;
        uint128 owed1;
        uint256 value0;
        uint256 value1;
    }

    MockLpPool public immutable pool;
    uint256 public nextId = 1;
    mapping(uint256 tokenId => Pos) internal _pos;

    constructor(MockLpPool pool_) {
        pool = pool_;
    }

    function mint(address owner, int24 tickLower, int24 tickUpper, uint128 liquidity, uint256 amount0, uint256 amount1)
        external
        returns (uint256 id)
    {
        pool.logMint(address(this), address(this), tickLower, tickUpper, liquidity, amount0, amount1);
        id = nextId++;
        _pos[id] = Pos(owner, tickLower, tickUpper, liquidity, 0, 0, amount0, amount1);
        emit Transfer(address(0), owner, id);
        emit IncreaseLiquidity(id, liquidity, amount0, amount1);
    }

    function increase(uint256 id, uint128 liquidity, uint256 amount0, uint256 amount1) external {
        Pos storage p = _pos[id];
        pool.logMint(address(this), address(this), p.tickLower, p.tickUpper, liquidity, amount0, amount1);
        (p.liquidity, p.value0, p.value1) = (p.liquidity + liquidity, p.value0 + amount0, p.value1 + amount1);
        emit IncreaseLiquidity(id, liquidity, amount0, amount1);
    }

    /// Fees earned by a position: minted into the pool and owed to the position.
    function earn(uint256 id, uint128 fee0, uint128 fee1) external {
        if (fee0 != 0) IMintableToken(pool.token0()).mint(address(pool), fee0);
        if (fee1 != 0) IMintableToken(pool.token1()).mint(address(pool), fee1);
        (_pos[id].owed0, _pos[id].owed1) = (_pos[id].owed0 + fee0, _pos[id].owed1 + fee1);
    }

    function transferFrom(address from, address to, uint256 id) external {
        require(_pos[id].owner == from && from != address(0), "not the owner");
        _pos[id].owner = to;
        emit Transfer(from, to, id);
    }

    /// Withdraws everything to the owner, as decreaseLiquidity, collect and burn would, so the pool's balance stays true.
    function close(uint256 id) external {
        Pos memory p = _pos[id];
        uint256 out0 = p.value0 + p.owed0;
        uint256 out1 = p.value1 + p.owed1;
        delete _pos[id];
        if (out0 != 0) pool.pay(pool.token0(), p.owner, out0);
        if (out1 != 0) pool.pay(pool.token1(), p.owner, out1);
        emit Transfer(p.owner, address(0), id);
    }

    function ownerOf(uint256 id) external view returns (address owner) {
        owner = _pos[id].owner;
        require(owner != address(0), "Invalid token ID");
    }

    function positions(uint256 id)
        external
        view
        returns (uint96, address, address, address, uint24, int24, int24, uint128, uint256, uint256, uint128, uint128)
    {
        Pos memory p = _pos[id];
        require(p.owner != address(0), "Invalid token ID");
        return (0, address(0), pool.token0(), pool.token1(), pool.fee(), p.tickLower, p.tickUpper, p.liquidity, 0, 0, p.owed0, p.owed1);
    }

    function decreaseLiquidity(DecreaseLiquidityParams calldata d) external returns (uint256 amount0, uint256 amount1) {
        Pos storage p = _pos[d.tokenId];
        require(msg.sender == p.owner, "Not approved");
        require(d.liquidity != 0 && d.liquidity <= p.liquidity, "liquidity");
        amount0 = p.value0 * d.liquidity / p.liquidity;
        amount1 = p.value1 * d.liquidity / p.liquidity;
        (p.value0, p.value1, p.liquidity) = (p.value0 - amount0, p.value1 - amount1, p.liquidity - d.liquidity);
        (p.owed0, p.owed1) = (p.owed0 + uint128(amount0), p.owed1 + uint128(amount1));
    }

    /// Read statically by the scan, so it only does the arithmetic. A real collect also pays the tokens out.
    function collect(CollectParams calldata c) external returns (uint256 amount0, uint256 amount1) {
        Pos storage p = _pos[c.tokenId];
        require(msg.sender == p.owner, "Not approved");
        amount0 = p.owed0 < c.amount0Max ? p.owed0 : c.amount0Max;
        amount1 = p.owed1 < c.amount1Max ? p.owed1 : c.amount1Max;
        (p.owed0, p.owed1) = (p.owed0 - uint128(amount0), p.owed1 - uint128(amount1));
    }

    function multicall(bytes[] calldata data) external payable returns (bytes[] memory results) {
        results = new bytes[](data.length);
        for (uint256 i; i < data.length; i++) {
            (bool ok, bytes memory result) = address(this).delegatecall(data[i]);
            if (!ok) {
                assembly ("memory-safe") {
                    revert(add(result, 32), mload(result))
                }
            }
            results[i] = result;
        }
    }
}
