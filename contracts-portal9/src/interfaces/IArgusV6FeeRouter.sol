// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {RouterLeg} from "../types/ArgusV6Types.sol";

/// @title IArgusV6FeeRouter - the line-wide 80/20 fee router (PRD §4.1, §6.12)
/// @notice Everywhere the PRD says "treasury", the destination is this router (§3). Receives 6909 claims, ERC-20
///         and native USDC; on Arc native USDC and the `0x3600` ERC-20 are one balance, accounted only through
///         `0x3600` (R-FR-1). Baskets are redeemed into constituents before the split (R-BSK-6, P2b). Phase P1 (§12).
/// @dev Names the PRD does not give (P1a builder names, listed in PORTAL9_P1A_REPORT.md): every event and error below,
///      `buybackWallet`, `teamWallet`, `allocated`, `NATIVE`, `MAX_BUYBACK_BPS`, `NATIVE_DUST_UNIT`,
///      `NATIVE_DUST_GAS`. `distribute(NATIVE)` (NATIVE = address(0)) is R-FR-1's "no-op alias".
///      P2b (R-BSK-6): `basketFactory`, `setBasketFactory`, `BasketFactorySet`, `BasketUnwrapped`,
///      `BasketUnwrapFailed`, `BasketFactoryAlreadySet`.
interface IArgusV6FeeRouter {
    // ---------------------------------------------------------------- errors
    error BuybackBpsAboveMax(uint16 x);
    error NotPoolManager();
    /// @notice P2b: `setBasketFactory` is one-shot.
    error BasketFactoryAlreadySet();
    /// @notice v2.24 §0.16 (IA2-002): `setBasketFactory` refuses an address with no code.
    error BasketFactoryNoCode(address factory);
    /// @notice v2.24 §0.16 (IA2-002): `setBasketFactory` refuses a factory that does not answer `isBasket(address(0))`
    ///         with exactly one word equal to `false` (the Portal's wiring probe, Q-R8-7).
    error BasketFactoryProbeFailed(address factory);

    // ---------------------------------------------------------------- events (R-FR-4)
    event Redeemed(address indexed quote, uint256 amount);
    event Distributed(address indexed token, uint256 amount, uint256 toBuyback, uint256 toTeam, uint16 buybackBps);
    event Withdrawn(RouterLeg indexed leg, address indexed token, address indexed wallet, uint256 amount);
    /// @notice R-FR-1: sub-1e12 native dust, split by `buybackBps` and pushed natively; a failed leg keeps its dust.
    event NativeDustSwept(uint256 dust, uint256 toBuyback, bool buybackPaid, uint256 toTeam, bool teamPaid);
    event WalletsSet(address oldBuyback, address oldTeam, address newBuyback, address newTeam);
    event BuybackBpsSet(uint16 oldBps, uint16 newBps);
    /// @notice P2b: the BasketFactory was wired (one-shot; old value is always zero).
    event BasketFactorySet(address oldFactory, address newFactory);
    /// @notice R-BSK-6: `amount` basket tokens were redeemed into their constituents, each then distributed.
    event BasketUnwrapped(address indexed basket, uint256 amount);
    /// @notice R-BSK-6 / R-BSK-7: the redeem reverted (e.g. a constituent's issuer blocklists the basket or the router).
    ///         The basket tokens stay here, unallocated; nothing else is affected and a later `distribute` retries.
    event BasketUnwrapFailed(address indexed basket, uint256 amount);

    /// @notice Permissionless: burns the held 6909 of `quote` into ERC-20 (R-FR-2).
    function redeem(address quote) external;

    /// @notice Permissionless: splits the whole unallocated balance by `buybackBps` into two per-leg ledgers (R-FR-2).
    ///         A basket (`basketFactory.isBasket`) is first redeemed into its constituents and each constituent is then
    ///         distributed on its own (R-BSK-6, BSK-4); the basket itself is never split.
    function distribute(address token) external;

    /// @notice Permissionless: pays that leg's wallet; legs independent (R-FR-2, I-5).
    function withdraw(RouterLeg leg, address token) external;

    /// @notice Sub-1e12 native dust into the same split (R-FR-1).
    function sweepNativeDust() external;

    /// @notice Safe-only, instant (R-FR-3). Initial buyback = the existing ARGUS dev wallet; team = a new treasury.
    function setWallets(address buyback, address team) external;

    /// @notice Safe-only, instant; default 8,000; bounds 0-10,000 (R-FR-3, X1, §0 item 10: not narrowed, see report).
    function setBuybackBps(uint16 x) external;

    /// @notice P2b, Safe-only, ONE-SHOT: the BasketFactory whose baskets `distribute` unwraps (R-BSK-6).
    ///         v2.24 §0.16 (IA2-002): `factory` must have code and answer `isBasket(address(0)) == false` (exactly one
    ///         word), else `BasketFactoryNoCode` / `BasketFactoryProbeFailed`: a value that cannot answer `isBasket` would
    ///         freeze every `distribute` with no way to set it again.
    function setBasketFactory(address factory) external;
    function basketFactory() external view returns (address);

    function buybackBps() external view returns (uint16);
    function buybackWallet() external view returns (address);
    function teamWallet() external view returns (address);

    /// @notice R-FR-4: owed to `leg` in `token`, not yet withdrawn.
    function pending(RouterLeg leg, address token) external view returns (uint256);
}
