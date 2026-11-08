// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Test token: configurable decimals, optional fee on transfer (burned, like KAIRO's sell fee), and
///         an optional outgoing-transfer ledger for one watched address, used by invariant 6.
contract MockERC20 is ERC20 {
    uint8 private immutable _decimals;
    uint256 public immutable feeBps;

    address public watched;
    address[] public recipients;
    mapping(address recipient => uint256 gross) public grossFromWatched;

    constructor(uint8 decimals_, uint256 feeBps_) ERC20("Mock", "MOCK") {
        _decimals = decimals_;
        feeBps = feeBps_;
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    /// Clears a test account so a later mint gives it an exact balance.
    function burnFromForTest(address account) external {
        _burn(account, balanceOf(account));
    }

    function watch(address account) external {
        watched = account;
    }

    function recipientCount() external view returns (uint256) {
        return recipients.length;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && from == watched) {
            if (grossFromWatched[to] == 0) recipients.push(to);
            grossFromWatched[to] += value;
        }
        if (feeBps == 0 || from == address(0) || to == address(0)) {
            super._update(from, to, value);
            return;
        }
        uint256 fee = value * feeBps / 10_000;
        super._update(from, address(0), fee);
        super._update(from, to, value - fee);
    }
}
