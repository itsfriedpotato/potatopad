// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title IArgusV6TaxHook - per-launch quote-only fee machine with 6909 booking and the reference price
/// @notice PRD §4.1, §6.2, §6.15. Phase P1 for the fee machine; the reference tick (R-HOOK-8) and the
///         outside-liquidity gate (R-HOOK-12) are listed under P4 in §12 although they live in this per-launch,
///         immutable contract (see docs/portal9/PORTAL9_P0_REPORT.md §6, question Q-PH-1).
///         - Permission bits 0x28CC = Portal 8's 0x20CC + BEFORE_ADD_LIQUIDITY (R-HOOK-1, R-HOOK-12).
///         - Fee per leg = the creator's tax exactly, `pips = legBps * 100`; no base fee, no pool fee (R-HOOK-2,
///           R-HOOK-2b). Bounds come only from the `ArgusV6Fees` library (`MIN_FEE_BPS = 100`,
///           `MAX_FEE_BPS = 1_000`), which P1 creates (R-HOOK-2b).
///         - Booking by ERC-6909 `mint`, never `take`, at every fee site (R-HOOK-3).
///         - Exemption classes FULL / SURCHARGE-ONLY / public (R-HOOK-4); `hookData` SEED/OPENING honoured only when
///           `sender == portal` (R-POR-7).
///         - Bond latch only from public-class swaps; no on-chain KOTH (R-HOOK-7); live-USD cached bond (R-MCAP-7).
/// @dev The hook also implements v4's `IHooks` callbacks (callbacks accepted from the PoolManager only, R-HOOK-12);
///      they are not repeated here. Not yet named by the PRD: the bind entry points (§5 steps 7 and 10) - P1.
interface IArgusV6TaxHook {
    // ---------------------------------------------------------------- refusals kept from Portal 8 (R-HOOK-11)
    /// @notice Kept (Portal 8 `ArgusV5SwapCases.PartialFill`). The lane executor is exempt (R-HOOK-11, v2.5).
    error PartialFill();
    /// @notice Dust sells that cannot pay their fee (Portal 8 `ArgusV5FeeMath.InvalidAmount`) (R-HOOK-11).
    error InvalidAmount();
    /// @notice Exact-output swaps refused inside the 3-second window, except exempt senders (R-HOOK-5, R-HOOK-11;
    ///         Portal 8 `ArgusV5TaxHook.ExactOutputInSnipeWindow`).
    error ExactOutputInSnipeWindow();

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

    // ---------------------------------------------------------------- views
    /// @notice Exactly the two creator taxes (R-HOOK-2, HOOK-01).
    function totalFeeBps() external view returns (uint16 buyTaxBps, uint16 sellTaxBps);

    /// @notice D4: include (R-HOOK-10, HOOK-08). Drop only if bytecode forces it, with M's sign-off.
    function currentSurchargeBps(address origin, bool isBuy) external view returns (uint256);

    /// @notice Pool-orientation tick, clamped to `refTick +/- MAX_STEP * (b - refBlock)` (R-HOOK-8). The executor
    ///         converts it to the buy direction (R-EX-2). `MAX_STEP = 10` is PROVISIONAL (E1a) until P4.
    function effectiveRefTick() external view returns (int24);

    /// @notice Read by the lane executor: `keccak(key) == hook.poolId()` (R-EX-1, EXEC-03).
    function poolId() external view returns (bytes32);

    /// @notice The bond latch (R-HOOK-7, R-MCAP-7).
    function bonded() external view returns (bool);

    // ---------------------------------------------------------------- bond refresh (R-MCAP-7)
    /// @notice Anyone may call; same rules and cost as the swap-path refresh.
    function refreshBond() external;
}
