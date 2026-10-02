// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {QuoteKind, PricePool} from "../types/ArgusV6Types.sol";

/// @title IArgusV6QuoteRegistry - pricing-only quote registry (PRD §4.1, §6.8, §6.15, §6.16)
/// @notice Per-quote admission, economics, decimals, price pools (1-3 per quote on approved venues) and the shared
///         bond price per quote (R-QR-7). Pool-only pricing, no Chainlink (R-QR-3, R-QR-4). Phase P1 (§12);
///         basket pricing (R-BSK-3) in P2b.
/// @dev Required by the PRD but not yet NAMED there, so not declared in P0 (P1 names them):
///      - admit, `minCrankRaw`, venue-approval and reader-registration setters (R-QR-2, R-QR-3, R-QR-4);
///      - the events for every setter, with old and new values (R-QR-2).
///      None of Portal 7's routes, tiers, keep, keeper-offline or forwarder config exists here (R-QR-5).
interface IArgusV6QuoteRegistry {
    /// @notice R-QR-7 (DEC-7): emitted when the shared bond price is re-read and stored.
    event BondPriceUpdated(address indexed quote, uint256 price, uint256 updatedAt);

    // ---------------------------------------------------------------- per-quote fields (R-QR-1)
    function admitted(address quote) external view returns (bool);
    function revoked(address quote) external view returns (bool);
    function decimals(address quote) external view returns (uint8);
    function kind(address quote) external view returns (QuoteKind);
    function symbolHash(address quote) external view returns (bytes32);
    /// @notice keccak of the quote's price-pool set; goes in `termsHash` (R-QR-1, R-POR-4).
    function priceSourceHash(address quote) external view returns (bytes32);
    /// @notice USDC is flagged `isUsd` and priced at $1 (R-QR-1); price checks are skipped for it (§5 step 1).
    function isUsd(address quote) external view returns (bool);
    /// @notice Minimum lane budget a crank will execute, raw quote units (~$1), snapshotted per launch (R-QR-1).
    function minCrankRaw(address quote) external view returns (uint256);

    // ---------------------------------------------------------------- pricing (R-QR-3, R-QR-7)
    /// @notice USD per whole token, 1e18 (R-QR-3). 3 pools: median; 2: must agree within `maxDeviationBps`;
    ///         1: its TWAP. A v4 current-price pool is a cross-check only. `ok = false` when no pool is usable.
    /// @dev Gas-capped per pool with a `gasleft() >= cap * 64/63 + overhead` guard (R-QR-3, §0 item 7).
    function priceUsd(address quote) external view returns (uint256 price1e18PerWholeToken, uint256 updatedAt, bool ok);

    /// @notice Shared bond price (R-QR-7): stored price if at most `maxAge` BLOCKS old (DEC-3), else one primary-pool
    ///         read, stored, `BondPriceUpdated`. A failed read writes nothing and returns `ok = false`.
    function bondPriceUsd(address quote, uint256 maxAge) external returns (uint256 price, bool ok);

    /// @notice Permissionless refresh of the shared bond price, same rules (R-QR-7).
    function refreshBondPrice(address quote) external;

    // ---------------------------------------------------------------- Safe setters named by the PRD
    /// @notice Safe-only, instant (DEC-8). 1-3 pools; `pools[0]` must be a TWAP venue (R-QR-7). Emits old/new and
    ///         clears the quote's shared bond price (R-QR-4, R-QR-7). Reaches existing launches via R-MCAP-7.
    function setPricePools(address quote, PricePool[] calldata pools, uint16 maxDeviationBps) external;

    /// @notice Stops new launches on `quote`; never touches existing ones (R-QR-2).
    function revoke(address quote) external;
}
