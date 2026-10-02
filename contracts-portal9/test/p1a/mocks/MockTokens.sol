// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Vm} from "forge-std/Vm.sol";

contract MockERC20D is ERC20 {
    uint8 internal immutable _dec;

    constructor(string memory n, string memory s, uint8 d) ERC20(n, s) {
        _dec = d;
    }

    function decimals() public view override returns (uint8) {
        return _dec;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @notice A token whose issuer can blocklist addresses (the AR-5 class of risk for USDC).
contract MockBlocklistToken is MockERC20D {
    mapping(address => bool) public blocked;

    constructor() MockERC20D("Blockable", "BLK", 6) {}

    function setBlocked(address a, bool b) external {
        blocked[a] = b;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!blocked[from] && !blocked[to], "blocklisted");
        super._update(from, to, value);
    }
}

/// @notice Arc's USDC as measured on a fork: the `0x3600`-style ERC-20 view (6 decimals) is the NATIVE balance
///         (18 decimals) divided by 1e12, one balance. Transfers move native value (via cheatcodes in tests).
contract MockArcUsdc {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    string public constant symbol = "USDC";
    uint8 public constant decimals = 6;

    function balanceOf(address a) external view returns (uint256) {
        return a.balance / 1e12;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        uint256 wei_ = amount * 1e12;
        require(msg.sender.balance >= wei_, "balance");
        vm.deal(msg.sender, msg.sender.balance - wei_);
        vm.deal(to, to.balance + wei_);
        return true;
    }
}
