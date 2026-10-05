// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IArgusV6TaxHook - per-launch quote-only fee machine with 6909 booking and the reference price
/// @notice PRD §4.1, §6.2, §6.15. Phase P1, INCLUDING the reference tick (R-HOOK-8) and the outside-liquidity gate
///         (R-HOOK-12); P4 proves them (v2.9 §12, answering P0 Q-PH-1).
///         - Permission bits 0x28EC = Portal 8's 0x20CC + BEFORE_ADD_LIQUIDITY (R-HOOK-1, R-HOOK-12) + BEFORE_DONATE
///           (v2.24, IA1-001: every donation is refused).
///         - Fee per leg = the creator's tax exactly, `pips = legBps * 100`; no base fee, no pool fee (R-HOOK-2,
///           R-HOOK-2b). Bounds come only from the `ArgusV6Fees` library (`MIN_FEE_BPS = 100`,
///           `MAX_FEE_BPS = 1_000`, src/libraries/ArgusV6Fees.sol) (R-HOOK-2b).
///         - Booking by ERC-6909 `mint`, never `take`, at every fee site (R-HOOK-3).
///         - Exemption classes FULL / SURCHARGE-ONLY / public (R-HOOK-4); `hookData` SEED/OPENING honoured only when
///           `sender == portal` (R-POR-7).
///         - Bond latch only from public-class swaps; no on-chain KOTH (R-HOOK-7); live-USD cached bond (R-MCAP-7).
/// @dev The hook also implements v4's `IHooks` callbacks it has bits for (`beforeInitialize`, `beforeAddLiquidity`,
///      `beforeSwap`, `afterSwap`, accepted from the PoolManager only, R-HOOK-12; and `beforeDonate`, which always
///      reverts `DonationRefused`); not repeated here.
///      P1c builder names (PORTAL9_P1C_REPORT.md): `bindSnipeList` (§5 step 7), `bindBond` (§5 step 10), `SEED`,
///      `OPENING`, `bondTickLive`, `bondTickBlock`, the views and every event and error below except `FeeBooked`,
///      `Bonded`, `PartialFill`, `InvalidAmount` and `ExactOutputInSnipeWindow` (the PRD's / Portal 8's).
interface IArgusV6TaxHook {
    // ---------------------------------------------------------------- refusals kept from Portal 8 (R-HOOK-11)
    /// @notice Kept (Portal 8 `ArgusV5SwapCases.PartialFill`). The lane executor is exempt (R-HOOK-11, v2.5).
    error PartialFill();
    /// @notice Dust sells that cannot pay their fee (Portal 8 `ArgusV5FeeMath.InvalidAmount`) (R-HOOK-11).
    error InvalidAmount();
    /// @notice Exact-output swaps refused inside the 3-second window, except exempt senders (R-HOOK-5, R-HOOK-11;
    ///         Portal 8 `ArgusV5TaxHook.ExactOutputInSnipeWindow`).
    error ExactOutputInSnipeWindow();

    // ---------------------------------------------------------------- P1c errors
    error NotPoolManager();
    error NotPortal();
    /// @notice The deployed address does not carry exactly the 0x28EC permission bits (R-HOOK-1).
    error HookAddressNotValid(address self);
    /// @notice A leg tax outside [`ArgusV6Fees.MIN_FEE_BPS`, `ArgusV6Fees.MAX_FEE_BPS`] (R-HOOK-2b constructor check).
    error TaxOutOfBounds(uint16 buyTaxBps, uint16 sellTaxBps);
    error ZeroAddress();
    error AlreadyBound();
    error NotBound();
    error WrongPool(bytes32 got, bytes32 want);
    /// @notice Not a dynamic-fee pool with tick spacing 200 (§5 step 8).
    error PoolShapeRejected();
    error QuoteNotInPair();
    error AmountOverflow();
    error BondMcapOutOfRange(uint256 bondMcapUsd);
    /// @notice R-HOOK-12: an add that is not the launch's own position.
    error OutsideLiquidity(address sender, address msgSender);
    /// @notice v2.24 (IA1-001 = IA3-001): `beforeDonate` refuses every donation to the launch pool.
    error DonationRefused();

    // ---------------------------------------------------------------- events
    /// @notice Replaces Portal 8's `QuoteFeeTaken` (R-HOOK-9, HOOK-07). Indexers read this, not Transfers (§8.5).
    event FeeBooked(
        bytes32 indexed poolId,
        bool isBuy,
        bool exactInput,
        uint256 fee,
        uint256 toEscrow,
        uint256 toRouter,
        uint256 reclassified,
        uint256 surcharge
    );
    /// @notice Permanent latch (R-MCAP-7, R-HOOK-7).
    event Bonded(bytes32 indexed poolId, int24 tick, uint256 mcapUsd, uint256 quoteUsdPrice);
    event PoolBound(bytes32 indexed poolId, address indexed token, bool quoteIsToken0);
    /// @notice The count only: the list is in the launch calldata (Portal 8's shape).
    event SnipeListBound(uint256 count);
    event BondBound(int24 bondTick, uint256 bondMcapUsd, uint16 dividendShareBps, bool usdQuote);
    /// @notice `bondTickLive` recomputed from the shared bond price (R-MCAP-7, R-QR-7).
    event BondLevelUpdated(int24 bondTick, uint256 quoteUsdPrice);

    // ---------------------------------------------------------------- binds (Portal-only, one-shot)
    /// @notice §5 step 7: the launch's snipe list (<= 25, validated by the Portal). SURCHARGE-ONLY by `tx.origin` from
    ///         `launchBlock + 1` while the 3-second surcharge window is live; public after it (R-HOOK-4, AR-2, v2.12).
    function bindSnipeList(address[] calldata origins) external;

    /// @notice §5 step 10: the USD-anchored bond tick (R-MCAP-2, R-MCAP-7) and the dividend share, read from the
    ///         escrow (R-HOOK-6). Also caches the quote's decimals and `isUsd` from the QuoteRegistry and
    ///         `BOND_MCAP_USD` from the Portal.
    function bindBond(int24 bondTick) external;

    // ---------------------------------------------------------------- views
    /// @notice Exactly the two creator taxes (R-HOOK-2, HOOK-01).
    function totalFeeBps() external view returns (uint16 buyTaxBps, uint16 sellTaxBps);

    /// @notice D4: include (R-HOOK-10, HOOK-08). The surcharge a public swap by `origin` would pay now, capped so tax
    ///         plus surcharge <= 9,900 bps.
    function currentSurchargeBps(address origin, bool isBuy) external view returns (uint256);

    /// @notice Pool-orientation tick, clamped to `refTick +/- MAX_STEP * (b - refBlock)` (R-HOOK-8). The executor
    ///         converts it to the buy direction (R-EX-2). `MAX_STEP = 10` is DECIDED (E1a, DEC-1; v2.17 §6.14).
    function effectiveRefTick() external view returns (int24);

    /// @notice Read by the lane executor: `keccak(key) == hook.poolId()` (R-EX-1, EXEC-03).
    function poolId() external view returns (bytes32);

    /// @notice The bond latch (R-HOOK-7, R-MCAP-7).
    function bonded() external view returns (bool);

    /// @notice R-HOOK-6: the dividend lane's share of every fee, read from the escrow at `bindBond`. The Portal checks
    ///         it against the escrow's at §5 step 10 (`SharesNotWired`).
    function dividendShareBps() external view returns (uint16);

    // ---------------------------------------------------------------- bond refresh (R-MCAP-7)
    /// @notice Anyone may call; same rules and cost as the swap-path refresh. Refreshes only, never latches, and
    ///         respects the interval (R-MCAP-7, v2.12 Q-C5).
    function refreshBond() external;
}
