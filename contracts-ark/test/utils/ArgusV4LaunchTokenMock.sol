// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {IArgusV4LaunchToken} from "../../src/ArgusV4Portal.sol";

/// @title ArgusV4LaunchTokenMock
/// @notice A minimal clone-target ERC-20 that satisfies {IArgusV4LaunchToken}.
///
/// @dev THIS IS A TEST DOUBLE AND THE REPORT SAYS SO. It exists because the token
///      is a SEAM of `ArgusV4Portal`, not part of it: the Portal's launch core
///      makes exactly one call on whatever `tokenImpl` is, and `ArgusTaxToken`
///      cannot be that implementation today because its `setMainPool(address)`
///      wants a v3 pool address and v4 has no pool contract to name.
///
///      What that means for every result in `V4_PORTAL_REPORT.md`: the pool, the
///      position, the locker, Permit2, the PoolManager and the PositionManager
///      are all REAL and LIVE on Arc. The launched ERC-20 is this. Anything a
///      hostile or unusual token could do to a launch - a transfer that returns
///      false, a fee on transfer, a `balanceOf` that reverts - is NOT covered by
///      this double and is named as unmeasured in section 7.
///
///      Written from scratch rather than inheriting OZ's ERC20: a clone has no
///      constructor, so `name` and `symbol` have to be storage, and OZ's are
///      `immutable`-adjacent private constructor state in the version pinned here.
contract ArgusV4LaunchTokenMock is IArgusV4LaunchToken {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;

    string public logo;
    uint256 public totalSupply;
    address public owner;
    address public portal;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public isExempt;

    bool private _initialized;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    error AlreadyInitialized();

    /// @dev Locks the implementation, exactly as {ArgusV4FeeLocker} does: an
    ///      un-initialized clone sitting on chain is claimable by anyone.
    constructor() {
        _initialized = true;
    }

    function initialize(
        string calldata name_,
        string calldata symbol_,
        string calldata logoURI_,
        uint256 totalSupply_,
        address supplyRecipient,
        address owner_,
        address portal_,
        address[] calldata extraExempt
    ) external {
        if (_initialized) revert AlreadyInitialized();
        _initialized = true;

        name = name_;
        symbol = symbol_;
        logo = logoURI_;
        owner = owner_;
        portal = portal_;
        totalSupply = totalSupply_;
        balanceOf[supplyRecipient] = totalSupply_;
        for (uint256 i; i < extraExempt.length; ++i) {
            isExempt[extraExempt[i]] = true;
        }
        emit Transfer(address(0), supplyRecipient, totalSupply_);
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) {
            require(a >= amount, "allowance");
            allowance[from][msg.sender] = a - amount;
        }
        _transfer(from, to, amount);
        return true;
    }

    function _transfer(address from, address to, uint256 amount) private {
        require(balanceOf[from] >= amount, "balance");
        require(to != address(0), "zero");
        unchecked {
            balanceOf[from] -= amount;
            balanceOf[to] += amount;
        }
        emit Transfer(from, to, amount);
    }
}
