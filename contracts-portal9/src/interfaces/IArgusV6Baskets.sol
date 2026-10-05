// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";

/// @title Basket quotes: ArgusV6Basket, ArgusV6BasketFactory, ArgusV6Zap (PRD §4.1, §6.16)
/// @notice Three interfaces in one file; they share §6.16. Phase P2b (§12; R-BSK-9 SHOULD: own phase and own audit
///         scope item). BSK-2 decided (v2.14, M): FIXED-QUANTITY baskets. The constituent engineering cap is the
///         BasketFactory's `MAX_CONSTITUENTS`, set in P2b from measured gas (R-BSK-1 gas note, BSK-3).
/// @dev Names the PRD does not give (P2b builder names, listed in PORTAL9_BASKETS_REPORT.md): every error, event and
///      struct below; `factory`, `constituentCount`, `compositionHash`, `amountsFor` on the basket; `quoteRegistry`,
///      `MAX_CONSTITUENTS`, `basketCount`, `basketAt` on the factory; everything on the Zap except `buy` / `sell`'s
///      purpose.

/// @notice Fixed-quantity, fully collateralised basket ERC-20, 18 decimals (R-BSK-1). Permissionless,
///         `nonReentrant`, no fees, no owner, no pause, no upgrade. Invariant:
///         `balanceOf(constituent_i) >= unitAmounts_i * totalSupply / 1e18` (I-14).
interface IArgusV6Basket is IERC20 {
    error ZeroAmount();
    error BadComposition();
    /// @notice A constituent arrived short (it charges a fee on transfer in, or rebased down): the backing invariant
    ///         would break, so the mint reverts.
    error Undercollateralised(address constituent);

    event Minted(address indexed by, address indexed to, uint256 amount);
    event Redeemed(address indexed by, address indexed to, uint256 amount);

    /// @notice The BasketFactory that created this basket.
    function factory() external view returns (address);
    function constituentCount() external view returns (uint256);
    function constituents() external view returns (address[] memory);
    /// @notice Per 1e18 basket, raw constituent units, immutable.
    function unitAmounts() external view returns (uint256[] memory);
    /// @notice keccak256(abi.encode(constituents, unitAmounts)): the R-POR-4 `basketCompositionHash`.
    function compositionHash() external view returns (bytes32);
    /// @notice What `mint(amount)` pulls (`roundUp`) or `redeem(amount)` returns (`!roundUp`), per constituent.
    function amountsFor(uint256 amount, bool roundUp) external view returns (uint256[] memory);
    /// @notice Pulls `unitAmounts * amount / 1e18` of each constituent from `msg.sender`, rounded UP.
    function mint(uint256 amount, address to) external;
    /// @notice Burns `amount` from `msg.sender` and sends exactly that, rounded DOWN, to `to`.
    function redeem(uint256 amount, address to) external;
}

/// @notice Safe-only creation from admitted TOKEN quotes with live price sources; no fee-on-transfer or rebasing
///         constituent (checked by a test transfer). The basket is then admitted as `kind = BASKET` (R-BSK-2).
///         Safe-created only (BSK-1 decided).
interface IArgusV6BasketFactory {
    error BadConstituentCount(uint256 count);
    error LengthMismatch();
    error ZeroUnitAmount(address constituent);
    /// @notice The QuoteRegistry packs a unit amount into 96 bits.
    error UnitAmountTooLarge(address constituent);
    error DuplicateConstituent(address constituent);
    /// @notice No nested baskets (R-BSK-1).
    error NestedBasket(address constituent);
    /// @notice The test transfer moved a different amount than asked, in either direction (R-BSK-2).
    error TransferTestFailed(address constituent);

    event BasketCreated(
        address indexed basket, address[] constituents, uint256[] unitAmounts, bytes32 compositionHash, string name, string symbol
    );

    function create(address[] calldata constituents, uint256[] calldata unitAmounts, string calldata name, string calldata symbol)
        external
        returns (address basket);

    /// @notice v2.13 (Q-D2, R-POR-8): true for EVERY basket this factory ever created, admitted or not. The Portal's
    ///         `isReserved` calls it.
    function isBasket(address addr) external view returns (bool);
    function basketCount() external view returns (uint256);
    function basketAt(uint256 i) external view returns (address);
}

/// @notice Buy or sell a basket-quoted launch with USDC or any constituent in one tx (R-BSK-5). Stateless; custody
///         only within one tx; per-leg `minOut`, a `deadline`, refund of every leftover; no approvals held between
///         transactions; no Argus fee. Constituent legs run only on Safe-whitelisted pools (§7 "Set the Zap's
///         whitelisted pools"); the launch leg runs on the basket-quoted v4 launch pool the caller names.
interface IArgusV6Zap {
    error Expired();
    error NotBasketPool();
    error PoolNotWhitelisted(address pool);
    error BadLeg(uint256 i);
    error LegSlippage(uint256 i, uint256 out, uint256 minOut);
    error Slippage(uint256 out, uint256 minOut);
    error BadPayToken(address token);
    error UnexpectedCallback();
    error NotPoolManager();
    error ZeroAmount();

    /// @notice §7: the Safe's whitelist of constituent-leg pools (instant; old and new value).
    event PoolWhitelistSet(address indexed pool, bool oldAllowed, bool newAllowed);
    event ZapBuy(
        address indexed user, address indexed token, address payToken, uint256 paid, uint256 basketMinted, uint256 tokensOut
    );
    event ZapSell(
        address indexed user, address indexed token, uint256 tokensIn, uint256 basketRedeemed, address outToken, uint256 out
    );

    /// @notice One constituent leg: swap on `pool` (a whitelisted Uniswap-v3-style pool) with `amountIn`, receive at
    ///         least `minOut`. Unused legs (the pay / out token's own slot) are all zero.
    struct Leg {
        address pool;
        uint256 amountIn;
        uint256 minOut;
    }

    struct BuyParams {
        PoolKey launchKey; // the basket-quoted v4 launch pool
        address payToken; // USDC or a constituent
        uint256 payAmount; // pulled from msg.sender
        uint256 basketAmount; // basket units to mint (18 decimals)
        Leg[] legs; // one per constituent, in the basket's order; the pay token's own slot is zero
        uint256 minTokensOut; // launch tokens, after the hook's tax
        address recipient;
        uint256 deadline;
    }

    struct SellParams {
        PoolKey launchKey;
        // launch tokens sold for msg.sender: settled from msg.sender straight to the PoolManager inside the Zap's unlock,
        // after the swap (v2.24 IA2-004: the seller holds them while the sell's dividend accrues; the Zap never does).
        // Needs an allowance to the Zap; only what the swap uses is moved.
        uint256 tokensIn;
        uint256 minBasketOut;
        address outToken; // address(0): deliver the constituents; else USDC or a constituent
        Leg[] legs; // when `outToken != 0`: one per constituent; `amountIn` is ignored (the whole redeemed amount sells)
        uint256 minOut; // total `outToken` delivered (ignored when `outToken == 0`)
        address recipient;
        uint256 deadline;
    }

    function buy(BuyParams calldata p) external returns (uint256 tokensOut);
    function sell(SellParams calldata p) external returns (uint256 out);

    function setPoolWhitelisted(address pool, bool allowed) external;
    function isWhitelisted(address pool) external view returns (bool);
}
