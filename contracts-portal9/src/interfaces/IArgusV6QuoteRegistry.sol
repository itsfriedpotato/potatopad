// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {QuoteKind, PricePool, PricePoolSpec} from "../types/ArgusV6Types.sol";

/// @title IArgusV6QuoteRegistry - pricing-only quote registry (PRD §4.1, §6.8, §6.15, §6.16)
/// @notice Per-quote admission, decimals, price pools (1-3 per quote on approved venues) and the shared bond price per
///         quote (R-QR-7). Pool-only pricing, no Chainlink (R-QR-3, R-QR-4). None of Portal 7's routes, tiers, keep,
///         keeper-offline or forwarder config exists here (R-QR-5). Phase P1 (§12); baskets (kind BASKET, R-BSK-2,
///         R-BSK-3, R-QR-7 composition) are P2b.
/// @dev Names the PRD does not give (P1a builder names, listed in PORTAL9_P1A_REPORT.md): every error and event below
///      except `BondPriceUpdated`, and `admitQuote`, `setMinCrankRaw`, `setPriceVenue`, `setPriceReader`, `flags`,
///      `pricePools`, `priceVenues`, `priceReader`, `bondPrice`, `isQuoteSymbol`, `PRICE_READ_GAS_CAP`,
///      `PRICE_READ_GAS_OVERHEAD`, `FLAG_REBASING`, `FLAG_FEE_ON_TRANSFER`, `feeOnTransferException`.
///      v2.11 (C23): `PRICE_READ_GAS_CAP` became the Safe-settable `priceReadGasCap` with `DEFAULT_PRICE_READ_GAS_CAP`,
///      `MIN_PRICE_READ_GAS_CAP`, `MAX_PRICE_READ_GAS_CAP`, `setPriceReadGasCap`, `PriceReadGasCapSet`,
///      `PriceReadGasCapOutOfRange`.
///      P2b (baskets): `basketFactory`, `setBasketFactory`, `admitBasket`, `basketCompositionHash`, `basketParts`,
///      `BasketFactorySet`, `BasketAdmitted`, and the errors `BasketFactoryAlreadySet`, `NotBasketFactory`,
///      `BasketViaFactoryOnly`, `BasketHasNoPools`, `IsABasket`, `BadConstituent`. `BasketsNotYetSupported` is gone.
///      P1a fixes (v2.10): `setRevoked`, `isCurrentPriceOnly`, `bytes32` venue kinds, and the errors `ZeroVenueKind`,
///      `VenueKindNotRegistered`, `ReaderKindMismatch`, `CurrentPriceOnlyChanged`, `PoolIdMismatch`.
interface IArgusV6QuoteRegistry {
    // ---------------------------------------------------------------- errors
    error AlreadyAdmitted(address quote);
    error NotAdmitted(address quote);
    /// @notice R-QR-6: REBASING, or FEE_ON_TRANSFER on any quote other than the one named at deploy (ARGUS).
    error NotAdmissible(address quote, uint8 flags);
    error UnknownFlags(uint8 flags);
    error UnsupportedDecimals(uint8 decimals);
    error NoCode(address account);
    error ZeroMinCrankRaw();
    /// @notice P2b: `setBasketFactory` is one-shot.
    error BasketFactoryAlreadySet();
    /// @notice P2b: only the wired BasketFactory admits a basket (R-BSK-2).
    error NotBasketFactory();
    /// @notice P2b: kind BASKET is never admitted through `admitQuote`; the BasketFactory's `create` admits it.
    error BasketViaFactoryOnly();
    /// @notice R-QR-7: a basket has no price pools of its own; it is priced from its constituents.
    error BasketHasNoPools(address quote);
    /// @notice P2b: a basket the BasketFactory created cannot be admitted as a TOKEN quote.
    error IsABasket(address quote);
    /// @notice R-BSK-2: a constituent is not an admitted, unrevoked TOKEN quote with a live price.
    error BadConstituent(address constituent);
    /// @notice A $1 quote is priced at $1 and takes no price pools.
    error UsdQuoteHasNoPools(address quote);
    error BadPoolCount(uint256 count);
    error BadMaxDeviation(uint16 maxDeviationBps);
    /// @notice R-QR-7: `pools[0]` must be a TWAP venue; a v4 current-price pool can never be primary.
    error PrimaryMustBeTwap();
    /// @notice v2.24 (IA1-002): a quote's route holds at most one current-price-only pool, so two of them can never
    ///         outvote the TWAP in the median of three (R-QR-3: a v4 current price never prices).
    error TooManyCurrentPricePools(uint256 count);
    error VenueNotApproved(address factory);
    /// @notice v2.10: venue kind ids are non-zero.
    error ZeroVenueKind();
    /// @notice v2.10: the kind has no registered reader (approving a venue, or registering a pool, on it).
    error VenueKindNotRegistered(bytes32 kind);
    /// @notice v2.10: the reader does not declare the kind it is registered for.
    error ReaderKindMismatch(address reader, bytes32 expected);
    /// @notice v2.10: a replacement reader declares a different current-price-only status than the kind has.
    error CurrentPriceOnlyChanged(bytes32 kind);
    /// @notice A current-price-only pool was given a `twapWindow` (v2.10: it must be 0). The reader may refuse other
    ///         fields that do not belong to its kind with the same error (`IArgusV6PriceReader.BadPoolSpec`).
    error BadPoolSpec();
    /// @notice R-QR-4 (v2.9): a v4 cross-check pool must have a zero hook address. Checked for every kind.
    error V4PoolHasHook(address hooks);
    /// @notice v2.9/v2.10: the registry derives a v4 pool id from the PoolKey itself; the reader returned another.
    error PoolIdMismatch();
    error QuoteNotInPool();
    /// @notice The pool's other currency must be an admitted `isUsd` quote (USDC), so the pool price is a USD price.
    error CounterNotUsd(address counter);
    error ZeroMinLiquidity();
    error DuplicatePool();
    /// @notice R-QR-3 gas-starvation guard on the Portal path: `gasleft() < cap * 64/63 + overhead` before a capped read.
    error InsufficientGasForPriceRead();
    /// @notice R-QR-3 (v2.11): `setPriceReadGasCap` outside [150,000, 500,000] (Delta D1, I5: floor was 120,000).
    error PriceReadGasCapOutOfRange(uint256 cap);

    // ---------------------------------------------------------------- events (R-QR-2: old and new values)
    /// @notice Admission (old value: not admitted, since a second admit reverts).
    event QuoteAdmitted(
        address indexed quote, QuoteKind kind, bool isUsd, uint8 decimals, bytes32 symbolHash, uint256 minCrankRaw, uint8 flags
    );
    event QuoteRevokedSet(address indexed quote, bool oldRevoked, bool newRevoked);
    event MinCrankRawSet(address indexed quote, uint256 oldMinCrankRaw, uint256 newMinCrankRaw);
    event PriceVenueSet(address indexed factory, bool oldApproved, bytes32 oldKind, bool newApproved, bytes32 newKind);
    /// @notice v2.10: a venue kind registered (`oldReader == 0`) or its reader replaced. `currentPriceOnly` is the
    ///         reader's declaration (unchanged on a replacement).
    event PriceReaderSet(bytes32 indexed kind, address oldReader, address newReader, bool currentPriceOnly);
    /// @notice R-QR-4: every change emits old and new values; the shared bond price is cleared in the same call.
    event PricePoolsSet(
        address indexed quote,
        PricePool[] oldPools,
        uint16 oldMaxDeviationBps,
        bytes32 oldPriceSourceHash,
        PricePool[] newPools,
        uint16 newMaxDeviationBps,
        bytes32 newPriceSourceHash
    );
    /// @notice R-QR-7 (DEC-7): the shared bond price was re-read and stored. `updatedAt` is a block number (DEC-3).
    /// @notice R-QR-3 (v2.11): the price-read gas cap changed (old, new).
    event PriceReadGasCapSet(uint256 oldCap, uint256 newCap);
    event BondPriceUpdated(address indexed quote, uint256 price, uint256 updatedAt);
    /// @notice P2b: the BasketFactory was wired (one-shot; old value is always zero).
    event BasketFactorySet(address oldFactory, address newFactory);
    /// @notice R-BSK-2: a basket was admitted as kind BASKET (`QuoteAdmitted` is emitted too).
    event BasketAdmitted(address indexed basket, bytes32 compositionHash, address[] constituents, uint256[] unitAmounts);

    // ---------------------------------------------------------------- per-quote fields (R-QR-1)
    function admitted(address quote) external view returns (bool);
    function revoked(address quote) external view returns (bool);
    function decimals(address quote) external view returns (uint8);
    function kind(address quote) external view returns (QuoteKind);
    function symbolHash(address quote) external view returns (bytes32);
    /// @notice keccak of the quote's price-pool set and band; goes in `termsHash` (R-QR-1, R-POR-4). For a BASKET it is
    ///         computed live from the composition hash and every constituent's own `priceSourceHash`, so re-pointing a
    ///         constituent's pools changes the terms hash of every basket that holds it.
    function priceSourceHash(address quote) external view returns (bytes32);
    /// @notice USDC is flagged `isUsd` and priced at $1 (R-QR-1); price checks are skipped for it (§5 step 1).
    function isUsd(address quote) external view returns (bool);
    /// @notice Minimum lane budget a crank will execute, raw quote units (~$1), snapshotted per launch (R-QR-1).
    function minCrankRaw(address quote) external view returns (uint256);
    /// @notice R-QR-1 `flags` as declared at admission (R-QR-6).
    function flags(address quote) external view returns (uint8);
    /// @notice R-POR-4 `basketCompositionHash`: keccak256(abi.encode(constituents, unitAmounts)) for a BASKET, 0 for a
    ///         TOKEN quote.
    function basketCompositionHash(address quote) external view returns (bytes32);
    /// @notice R-BSK-3: a basket's constituents and unit amounts (raw units per 1e18 basket), as admitted.
    function basketParts(address basket) external view returns (address[] memory constituents, uint256[] memory unitAmounts);
    /// @notice P2b: the BasketFactory whose `create` admits baskets (zero until the Safe wires it).
    function basketFactory() external view returns (address);
    /// @notice R-QR-1 `pricePools` and the two-pool band.
    function pricePools(address quote) external view returns (PricePool[] memory pools, uint16 maxDeviationBps);
    /// @notice §5 step 3 support: is this `keccak256(bytes(symbol))` the symbol of an admitted quote.
    function isQuoteSymbol(bytes32 symbolHash_) external view returns (bool);
    /// @notice R-POR-8 (P1d name): `reader` was ever registered for a venue kind (never cleared, because pools snapshot
    ///         their reader). The Portal reserves every registered price reader.
    function isPriceReader(address reader) external view returns (bool);

    // ---------------------------------------------------------------- venues and readers (R-QR-3, R-QR-4, v2.10)
    function priceVenues(address factory) external view returns (bool approved, bytes32 kind);
    /// @notice The reader registered for a venue kind; zero = the kind is not registered.
    function priceReader(bytes32 kind) external view returns (address);
    /// @notice The kind's current-price-only status, as its reader declared it (v2.10).
    function isCurrentPriceOnly(bytes32 kind) external view returns (bool);

    // ---------------------------------------------------------------- pricing (R-QR-3, R-QR-7)
    /// @notice USD per whole token, 1e18 (R-QR-3). 3 usable pools: the median; 2: they must agree within
    ///         `maxDeviationBps` (two TWAPs -> their mean; TWAP + current-price cross-check -> the TWAP's value, v2.10);
    ///         1: its TWAP. A pool whose read fails is left out; a current-price-only pool never prices alone. `ok = false` when nothing usable is left. `updatedAt` is the block number of the read.
    /// @dev REVERTS `InsufficientGasForPriceRead` if any capped read is reached without `cap * 64/63 + overhead` gas
    ///      (the Portal path), so a caller cannot make a read fail on purpose.
    function priceUsd(address quote) external view returns (uint256 price1e18PerWholeToken, uint256 updatedAt, bool ok);

    /// @notice Shared bond price (R-QR-7): the stored price if at most `maxAge` BLOCKS old (DEC-3); otherwise one
    ///         primary-pool read, stored, `BondPriceUpdated`. A failed or gas-starved read writes nothing and returns
    ///         `ok = false` (the bond path never reverts on a read).
    function bondPriceUsd(address quote, uint256 maxAge) external returns (uint256 price, bool ok);

    /// @notice Permissionless refresh of the shared bond price, same rules, regardless of age (R-QR-7).
    function refreshBondPrice(address quote) external returns (uint256 price, bool ok);

    /// @notice The stored shared bond price; `updatedAt == 0` means none (never read, or cleared by `setPricePools`).
    function bondPrice(address quote) external view returns (uint256 price, uint256 updatedAt);

    // ---------------------------------------------------------------- Safe setters (R-QR-2: instant, old/new events)
    /// @notice R-QR-1, R-QR-6: kind TOKEN only (a BASKET reverts `BasketViaFactoryOnly`).
    function admitQuote(address quote, QuoteKind kind, bool isUsd, uint256 minCrankRaw, uint8 flags) external;
    /// @notice P2b, Safe-only, ONE-SHOT: the BasketFactory that may admit baskets. Emits `BasketFactorySet(0, f)`.
    function setBasketFactory(address factory) external;
    /// @notice R-BSK-2, BasketFactory-only: admit `basket` as kind BASKET. Each constituent must be an admitted,
    ///         unrevoked TOKEN quote with a live `priceUsd`; `minCrankRaw` = $1 of basket at the admission price
    ///         (rounded up; the Safe can change it with `setMinCrankRaw`).
    function admitBasket(address basket) external;
    /// @notice R-QR-2 (v2.10): `true` stops new launches on `quote`, `false` allows them again; instant; neither ever
    ///         touches existing launches. Emits `QuoteRevokedSet(quote, old, new)`.
    function setRevoked(address quote, bool revoked) external;
    function setMinCrankRaw(address quote, uint256 minCrankRaw) external;
    /// @notice Approve (or withdraw) a price venue by factory address and store its kind; never probe (R-QR-3). The
    ///         kind must be registered to approve. Withdrawal stops new registrations only (v2.10).
    function setPriceVenue(address factory, bytes32 kind, bool approved) external;
    /// @notice Register a venue kind with its audited reader, or replace the kind's reader (R-QR-3, R-QR-4, v2.10).
    ///         Pools snapshot the reader and its current-price-only status when registered.
    function setPriceReader(bytes32 kind, address reader) external;
    /// @notice Safe-only, instant (DEC-8). 1-3 pools; `pools[0]` a TWAP venue (R-QR-7). Emits old/new and clears the
    ///         quote's shared bond price (R-QR-4, R-QR-7). Reaches existing launches via the live-USD bond (R-MCAP-7).
    function setPricePools(address quote, PricePoolSpec[] calldata pools, uint16 maxDeviationBps) external;
    /// @notice R-QR-3 (v2.11, dev review C23): Safe-only, instant, `newCap` in [150,000, 500,000] (default 150,000,
    ///         which is also the floor since Delta D1, I5).
    ///         Emits `PriceReadGasCapSet(old, new)`. The `gasleft()` guard uses the current cap.
    function setPriceReadGasCap(uint256 newCap) external;
    /// @notice The current price-read gas cap per pool (R-QR-3, v2.11).
    function priceReadGasCap() external view returns (uint256);
}
