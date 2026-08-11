// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/*
 * Test-only adversaries for PotatoLPRouter. Not deployed.
 *
 *  - ReentrantOwner: a CONTRACT that owns v3 position NFTs. The router pays the
 *    owner's ETH share with a raw `.call`, so this contract gets control in the
 *    middle of `_settle` and tries to re-enter the router from there. It records
 *    the outcome instead of bubbling, so the outer tx completes and the test can
 *    inspect both the re-entry result AND the final balances.
 *
 *  - ReentrantToken: a standard ERC20 (usable in a real v3 pool) that re-enters
 *    the router from inside `transfer`, but ONLY when the router itself is the
 *    caller — the pool moves this token too, and hooking that would break the
 *    swap plumbing rather than test the router.
 */

interface IRouterLike {
    function collectFees(uint256 tokenId) external returns (uint256, uint256);
    function collectFeesMany(uint256[] calldata tokenIds) external returns (uint256);
    function addTwoSided(
        address token,
        uint24 fee,
        int24 tickLower,
        int24 tickUpper,
        uint256 tokenAmount,
        uint256 amountEthMin,
        uint256 amountTokenMin,
        uint256 deadline
    ) external payable returns (uint256);
}

/// Modes: 0 = passive, 1 = collectFees, 2 = collectFeesMany, 3 = addTwoSided.
contract ReentrantOwner {
    address public router;
    uint256 public mode;
    uint256 public reenterId;
    address public reenterToken;

    bool public attempted;
    bool public succeeded;
    bytes public lastReturn;

    function arm(address _router, uint256 _mode, uint256 _id, address _token) external {
        router = _router;
        mode = _mode;
        reenterId = _id;
        reenterToken = _token;
    }

    /// Drive an arbitrary call from this contract (mint, approve, collect, ...).
    function exec(address target, uint256 value, bytes calldata data) external payable returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call{value: value}(data);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        return ret;
    }

    receive() external payable {
        if (mode == 0 || router == address(0)) return;
        // Only re-enter on the router's payout, not on unrelated ETH.
        if (msg.sender != router) return;
        attempted = true;

        bytes memory data;
        uint256 value;
        if (mode == 1) {
            data = abi.encodeWithSelector(IRouterLike.collectFees.selector, reenterId);
        } else if (mode == 2) {
            uint256[] memory ids = new uint256[](1);
            ids[0] = reenterId;
            data = abi.encodeWithSelector(IRouterLike.collectFeesMany.selector, ids);
        } else {
            data = abi.encodeWithSelector(
                IRouterLike.addTwoSided.selector,
                reenterToken,
                uint24(10000),
                int24(-600),
                int24(600),
                uint256(1),
                uint256(0),
                uint256(0),
                type(uint256).max
            );
            value = 1;
        }

        (bool ok, bytes memory ret) = router.call{value: value}(data);
        succeeded = ok;
        lastReturn = ret;
    }
}

/// Minimal ERC20 that re-enters the router from `transfer` when the router calls it.
contract ReentrantToken {
    string public name = "EVIL";
    string public symbol = "EVIL";
    uint8 public decimals = 18;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    address public router;
    uint256 public mode;
    uint256 public reenterId;

    bool public attempted;
    bool public succeeded;
    bytes public lastReturn;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    function arm(address _router, uint256 _mode, uint256 _id) external {
        router = _router;
        mode = _mode;
        reenterId = _id;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
        emit Transfer(address(0), to, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        _hook();
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) allowance[from][msg.sender] = a - amount;
        _move(from, to, amount);
        _hook();
        return true;
    }

    function _move(address from, address to, uint256 amount) private {
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }

    /// Fires only for router-initiated moves; the pool's own transfers pass through.
    function _hook() private {
        if (mode == 0 || router == address(0) || msg.sender != router) return;
        attempted = true;
        bytes memory data;
        if (mode == 1) {
            data = abi.encodeWithSelector(IRouterLike.collectFees.selector, reenterId);
        } else {
            uint256[] memory ids = new uint256[](1);
            ids[0] = reenterId;
            data = abi.encodeWithSelector(IRouterLike.collectFeesMany.selector, ids);
        }
        (bool ok, bytes memory ret) = router.call(data);
        succeeded = ok;
        lastReturn = ret;
    }
}
