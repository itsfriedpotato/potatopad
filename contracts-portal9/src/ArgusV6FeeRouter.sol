// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IArgusV6FeeRouter} from "./interfaces/IArgusV6FeeRouter.sol";
import {RouterLeg} from "./types/ArgusV6Types.sol";
import {ArgusV6SafeOwned} from "./base/ArgusV6SafeOwned.sol";

/// @title ArgusV6FeeRouter - receives all platform revenue, splits it 80/20, pays each leg independently (PRD §6.12)
/// @notice Flow (§4.2): `redeem` 6909 -> ERC-20; `distribute` the unallocated balance into two per-leg owed ledgers at
///         the CURRENT `buybackBps`; `withdraw` per leg. Every step is permissionless. A leg whose wallet cannot
///         receive (e.g. a Circle blocklist, AR-5) only stalls its own `withdraw`; the other leg is unaffected (I-5).
contract ArgusV6FeeRouter is IArgusV6FeeRouter, IUnlockCallback, ArgusV6SafeOwned, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @notice R-FR-1: the native sentinel. `distribute(NATIVE)` is a no-op alias: on Arc, native USDC arriving is
    ///         counted through the `0x3600` ERC-20 balance and distributed by `distribute(0x3600)`.
    address public constant NATIVE = address(0);
    /// @notice R-FR-3 bound (X1, §0 item 10): the full range 0-10,000, not narrowed.
    uint16 public constant MAX_BUYBACK_BPS = 10_000;
    /// @notice R-FR-1: Arc native USDC has 18 decimals, the `0x3600` view 6; a balance below 1e12 wei is invisible to
    ///         the ERC-20 view, so only `sweepNativeDust` can move it.
    uint256 public constant NATIVE_DUST_UNIT = 1e12;
    /// @notice Gas forwarded with each native dust push, so a hostile wallet cannot starve the other leg's push.
    uint256 public constant NATIVE_DUST_GAS = 100_000;

    IPoolManager public immutable poolManager;

    uint16 public buybackBps = 8_000; // R-FR-2 default
    address public buybackWallet;
    address public teamWallet;
    /// @notice Sum of both legs' owed balances per token; the rest of the balance is "unallocated".
    mapping(address token => uint256) public allocated;
    mapping(RouterLeg leg => mapping(address token => uint256)) internal _owed;

    constructor(address safe_, IPoolManager poolManager_, address buybackWallet_, address teamWallet_)
        ArgusV6SafeOwned(safe_)
    {
        if (address(poolManager_) == address(0) || buybackWallet_ == address(0) || teamWallet_ == address(0)) {
            revert ZeroAddress();
        }
        poolManager = poolManager_;
        buybackWallet = buybackWallet_;
        teamWallet = teamWallet_;
        emit WalletsSet(address(0), address(0), buybackWallet_, teamWallet_);
        emit BuybackBpsSet(0, 8_000);
    }

    /// @notice R-FR-1: native USDC can arrive (Portal 1-7 / Portal 8 forwarding, anything else).
    receive() external payable {}

    // ---------------------------------------------------------------- R-FR-2
    function redeem(address quote) external nonReentrant {
        uint256 amount = poolManager.balanceOf(address(this), Currency.wrap(quote).toId());
        if (amount != 0) poolManager.unlock(abi.encode(quote, amount));
        emit Redeemed(quote, amount);
    }

    /// @dev Burn our own claims (credits the router) and take the same amount (debits it): the deltas net to zero.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (address quote, uint256 amount) = abi.decode(data, (address, uint256));
        Currency currency = Currency.wrap(quote);
        poolManager.burn(address(this), currency.toId(), amount);
        poolManager.take(currency, address(this), amount);
        return "";
    }

    function distribute(address token) external nonReentrant {
        if (token == NATIVE) return; // R-FR-1 no-op alias
        // P2b HOOK POINT (R-BSK-6, BSK-4): if `token` is a basket, redeem it into its constituents here, before the
        // split, so both wallets receive constituents (USDC/ARGUS), never basket tokens.
        uint256 balance = IERC20(token).balanceOf(address(this));
        uint256 alloc = allocated[token];
        if (balance <= alloc) return;
        uint256 amount = balance - alloc;
        uint16 bps = buybackBps;
        uint256 toBuyback = amount * bps / 10_000;
        uint256 toTeam = amount - toBuyback;
        _owed[RouterLeg.BUYBACK][token] += toBuyback;
        _owed[RouterLeg.TEAM][token] += toTeam;
        allocated[token] = balance;
        emit Distributed(token, amount, toBuyback, toTeam, bps);
    }

    function withdraw(RouterLeg leg, address token) external nonReentrant {
        uint256 amount = _owed[leg][token];
        if (amount == 0) return;
        _owed[leg][token] = 0;
        allocated[token] -= amount;
        address wallet = leg == RouterLeg.BUYBACK ? buybackWallet : teamWallet;
        IERC20(token).safeTransfer(wallet, amount);
        emit Withdrawn(leg, token, wallet, amount);
    }

    /// @notice R-FR-1. Only the sub-1e12 remainder is touched, so the `0x3600` view of the balance never changes.
    function sweepNativeDust() external nonReentrant {
        uint256 dust = address(this).balance % NATIVE_DUST_UNIT;
        if (dust == 0) return;
        uint256 toBuyback = dust * buybackBps / 10_000;
        uint256 toTeam = dust - toBuyback;
        bool buybackPaid = toBuyback == 0 || _pushNative(buybackWallet, toBuyback);
        bool teamPaid = toTeam == 0 || _pushNative(teamWallet, toTeam);
        emit NativeDustSwept(dust, toBuyback, buybackPaid, toTeam, teamPaid);
    }

    // ---------------------------------------------------------------- R-FR-3 (Safe-only, instant)
    function setWallets(address buyback, address team) external onlySafe {
        if (buyback == address(0) || team == address(0)) revert ZeroAddress();
        emit WalletsSet(buybackWallet, teamWallet, buyback, team);
        buybackWallet = buyback;
        teamWallet = team;
    }

    function setBuybackBps(uint16 x) external onlySafe {
        if (x > MAX_BUYBACK_BPS) revert BuybackBpsAboveMax(x);
        emit BuybackBpsSet(buybackBps, x);
        buybackBps = x;
    }

    // ---------------------------------------------------------------- R-FR-4
    function pending(RouterLeg leg, address token) external view returns (uint256) {
        return _owed[leg][token];
    }

    function _pushNative(address to, uint256 amount) internal returns (bool ok) {
        (ok,) = to.call{value: amount, gas: NATIVE_DUST_GAS}("");
    }
}
