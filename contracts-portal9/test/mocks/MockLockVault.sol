// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IArgusLockVault} from "../../src/interfaces/IArgusLockVault.sol";

/// @title MockLockVault - test double for the PLACEHOLDER IArgusLockVault (PRD R-LV-1, DEC-4)
/// @notice Records what the lane executor hands over, so P4 tests can assert R-EX-0's pro-rata lock share and
///         R-EX-5's `Locked` event. It has NO unlock, vesting, recipient or dividend logic: those are R-LV-1 q2-q4,
///         unanswered. A `failMode` switch lets tests exercise R-LV-1 q1's requirement that a vault failure never
///         reverts a crank for reasons outside the executor's control (or that the BUY group's fallback holds).
contract MockLockVault is IArgusLockVault {
    enum FailMode {
        NONE,
        REVERT, // every call reverts
        OUT_OF_GAS // every call burns all gas
    }

    event MockNotified(address indexed caller, address indexed token, uint256 amount, uint256 balanceAfter);
    event MockDeposited(address indexed caller, address indexed token, uint256 amount, bytes terms);

    error MockVaultReverted();
    error NotifiedMoreThanReceived(uint256 notified, uint256 unaccounted);

    FailMode public failMode;
    mapping(address token => uint256) public lockedOf;
    uint256 public notifyCalls;
    uint256 public depositCalls;

    function setFailMode(FailMode m) external {
        failMode = m;
    }

    function notify(address token, uint256 amount) external {
        _maybeFail();
        uint256 bal = IERC20(token).balanceOf(address(this));
        // Option A semantics: the tokens must already be here and not yet accounted.
        if (bal < lockedOf[token] + amount) revert NotifiedMoreThanReceived(amount, bal - lockedOf[token]);
        lockedOf[token] += amount;
        notifyCalls++;
        emit MockNotified(msg.sender, token, amount, bal);
    }

    function deposit(address token, uint256 amount, bytes calldata terms) external {
        _maybeFail();
        // Option B semantics: the vault pulls.
        require(IERC20(token).transferFrom(msg.sender, address(this), amount), "MockLockVault: pull failed");
        lockedOf[token] += amount;
        depositCalls++;
        emit MockDeposited(msg.sender, token, amount, terms);
    }

    function _maybeFail() internal view {
        if (failMode == FailMode.REVERT) revert MockVaultReverted();
        if (failMode == FailMode.OUT_OF_GAS) {
            uint256 i;
            while (gasleft() > 0) {
                unchecked {
                    ++i;
                }
            }
        }
    }
}
