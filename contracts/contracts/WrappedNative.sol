// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title WrappedNative
/// @notice A canonical WETH9 clone with a configurable name and symbol, for
///         chains that ship no wrapped-native token of their own.
/// @dev    Deployed on Arc as "Wrapped USDC" / "WUSDC". Arc's gas token is USDC
///         at 18 native decimals, so this wraps 1:1 exactly like WETH does on an
///         ETH chain and no decimal conversion is involved anywhere.
///
///         IMPORTANT: Arc also exposes USDC through an ERC-20 view at
///         0x3600...0000 with SIX decimals. That is the same asset seen through a
///         different interface, NOT a second token. This contract deliberately
///         wraps the 18-decimal NATIVE balance via msg.value, so that every
///         balance the pads and Uniswap see is 18 decimals. Never mix the
///         6-decimal view into pad or pool accounting.
///
///         Behaviourally identical to the WETH9 every Uniswap V3 periphery
///         deployment expects: `totalSupply()` reports the contract's native
///         balance, `transfer` routes through `transferFrom`, and an infinite
///         allowance is not decremented.
contract WrappedNative {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Deposit(address indexed dst, uint256 wad);
    event Withdrawal(address indexed src, uint256 wad);
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory name_, string memory symbol_) {
        name = name_;
        symbol = symbol_;
    }

    receive() external payable {
        deposit();
    }

    function deposit() public payable {
        balanceOf[msg.sender] += msg.value;
        emit Deposit(msg.sender, msg.value);
    }

    /// @dev The native send can revert for chain-specific reasons beyond a short
    ///      balance (Arc enforces a runtime blocklist and forbids sends to the
    ///      zero address or to precompiles). That is the caller's own problem:
    ///      the revert unwinds this whole call, so no balance is ever lost.
    function withdraw(uint256 wad) external {
        require(balanceOf[msg.sender] >= wad, "WrappedNative: balance");
        balanceOf[msg.sender] -= wad;
        (bool ok,) = msg.sender.call{value: wad}("");
        require(ok, "WrappedNative: send");
        emit Withdrawal(msg.sender, wad);
    }

    function totalSupply() external view returns (uint256) {
        return address(this).balance;
    }

    function approve(address guy, uint256 wad) external returns (bool) {
        allowance[msg.sender][guy] = wad;
        emit Approval(msg.sender, guy, wad);
        return true;
    }

    function transfer(address dst, uint256 wad) external returns (bool) {
        return transferFrom(msg.sender, dst, wad);
    }

    function transferFrom(address src, address dst, uint256 wad) public returns (bool) {
        require(balanceOf[src] >= wad, "WrappedNative: balance");
        if (src != msg.sender && allowance[src][msg.sender] != type(uint256).max) {
            require(allowance[src][msg.sender] >= wad, "WrappedNative: allowance");
            allowance[src][msg.sender] -= wad;
        }
        balanceOf[src] -= wad;
        balanceOf[dst] += wad;
        emit Transfer(src, dst, wad);
        return true;
    }
}
