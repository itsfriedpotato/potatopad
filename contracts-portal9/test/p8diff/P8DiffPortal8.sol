// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice R16b (spec v2.20 §9.2) differential tests against Portal 8: the deployed Portal 8 contracts the tests call on
///         the Arc fork, and the interfaces they are called through. Addresses and source lines:
///         `docs/portal9/audit/DIFFERENTIAL_PLAN.md` §1; byte-matched at block 23,924,419 (`portal8-baseline/MATCH_REPORT.md`,
///         solc 0.8.24). Every signature below was read from the baseline std-JSON (`portal8-baseline/<Contract>/`).
library P8 {
    /// @dev The one fork pin for both lines (DIFFERENTIAL_PLAN §1; every V6 fork test uses it).
    uint256 internal constant FORK_BLOCK = 23_926_200;
    address internal constant PORTAL = 0xeed7559B8A6ABf64427dc41Cb5cc6400109C5D93;
    /// @dev `ArgusV4Curve`, the Portal 8 Portal's linked library (std-JSON `settings.libraries`).
    address internal constant CURVE = 0x307a733ad8816827aBD271ca5aa67C71E64d5C18;
    address internal constant ROUTE_REGISTRY = 0x58398C03C7a6240D8aa1cED42592933ad857843A;
    /// @dev The sample launch (P0 baseline).
    address internal constant SAMPLE_TOKEN = 0xEDf569700fE57704f3A6d4AD3210366CFB33081A;
    address internal constant SAMPLE_HOOK = 0xa41f7DCB21f5Fb956bEE95b8efc633b307aC60Cc;
    uint256 internal constant SUPPLY = 1e27;
    int24 internal constant SPACING = 200;
    /// @dev `ArgusV5TaxHook.sol:108` (deleted in V6, R-HOOK-2).
    uint256 internal constant BASE_FEE_BPS = 100;
}

/// @dev `ArgusV4Curve.sol` (public library functions, called directly on the deployed library).
interface IP8Curve {
    function sqrtPriceX96FromFdv(bool tokenIsToken0, uint256 supply, uint256 fdvUsdc6) external pure returns (uint160);
    function tickForFdv(bool tokenIsToken0, uint256 supply, uint256 fdvUsdc6, int24 spacing) external pure returns (int24);
    function alignToSpacing(int24 tick, int24 spacing) external pure returns (int24);
    function liquidityForWholeSupply(bool tokenIs0, uint160 sqrtLower, uint160 sqrtUpper, uint256 supply)
        external
        pure
        returns (uint128);
}

/// @dev `IArgusQuoteRoutes.sol:71` / `ArgusQuoteRouteRegistry.sol:578`.
struct P8QuoteEconomics {
    uint128 startFdvQuote;
    uint128 bondFdvQuote;
    uint8 decimals;
}

interface IP8RouteRegistry {
    function economicsFor(address quote) external view returns (P8QuoteEconomics memory);
}

/// @dev `ArgusV5TaxHook.sol` public getters and the fee event.
interface IP8Hook {
    event QuoteFeeTaken(uint256 bucketFee, uint256 surcharge, bool exactInput, bool isBuy);

    function poolId() external view returns (bytes32);
    function token() external view returns (address);
    function launchedAt() external view returns (uint40);
    function launchBlock() external view returns (uint64);
    function quoteIsToken0() external view returns (bool);
    function quoteAsset() external view returns (address);
    function tickSpacing() external view returns (int24);
    function buyTaxBps() external view returns (uint16);
    function sellTaxBps() external view returns (uint16);
    function snipeExemptOf(address) external view returns (bool);
}

/// @dev `ArgusV5RewardedToken.sol` ledger views.
interface IP8Token {
    function pendingOf(address holder) external view returns (uint256);
    function balanceOf(address holder) external view returns (uint256);
    function isExcluded(address holder) external view returns (bool);
    function rawLiability() external view returns (uint256);
    function carryScaled() external view returns (uint256 active, uint256 retired);
}
