// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {LaunchParams, PermitData, LaunchRecord, PayoutMode} from "../types/ArgusV6Types.sol";

/// @title IArgusV6Portal - launch orchestration singleton (PRD §4.1, §5, §6.1)
/// @notice The only caller of the factories. No owner and no admin functions (R-POR-1); the deployer-only one-shot
///         wiring setters of §10 step 2 are the only exception (R-POR-11). Phase P1 (§12).
/// @dev Required by the PRD but not yet NAMED there, so not declared in P0 (P1 names them):
///      - the deployer-only one-shot setters and their events (R-POR-11, §10 step 2);
///      - `hookInitCodeHash(...)` (R-POR-10): its arguments depend on the hook constructor (R-HOOK-12 immutables:
///        Portal, predicted escrow, predicted locker, PositionManager), which P1 fixes;
///      - the per-check error names of §5 step 3 ("named errors per check").
///      Lock-vault coupling (R-LV-1, DEC-4, OPEN with Redbullish): if the vault takes per-launch terms (R-LV-1 q2),
///      they join `LaunchParams` and `termsHash` (R-POR-4); the vault address is reserved (R-POR-8) and excluded
///      (§5 step 6) subject to R-LV-1 q4.
interface IArgusV6Portal {
    // ---------------------------------------------------------------- errors (§5 table, refusal order R-POR-3)
    error LaunchesPaused(); // §5 step 0, R-LC-1
    error LaunchExpired(); // §5 step 0: block.timestamp > p.deadline (v2.9 name; the desk's `Expired` EVENT keeps its)
    error LaunchFeeTooHigh(); // §5 step 0b, R-LC-5
    error LaunchFeeUnpaid(); // §5 step 0b
    error QuoteNotAdmitted(); // §5 step 1
    error QuoteRevoked(); // §5 step 1
    error DecimalsMismatch(); // §5 step 1, GOV-09
    error PriceUnavailable(); // §5 steps 1 and 7b, R-QR-3
    error TermsChanged(bytes32 expected, bytes32 actual); // §5 step 2, R-POR-4
    error TokenSaltUsed(); // §5 step 4
    error HookMismatch(); // §5 step 5
    error SharesMismatch(); // §5 step 7
    error SeedFailed(); // §5 steps 8 and 11
    error SharesNotWired(); // §5 step 10
    error SeedTooExpensive(); // §5 step 11, R-POR-6
    error BundleCrossedTheBond(); // §5 step 12, R-POR-5
    error Slippage(); // §5 step 12, R-POR-5

    // ---------------------------------------------------------------- events (R-POR-9, PORTAL-06)
    /// @notice Every term of a launch, for indexers (R-POR-9; v2.5 adds the price used and the fee paid).
    event Launched(
        address indexed token,
        address indexed creator,
        address indexed quote,
        bytes32 poolId,
        address hook,
        address escrow,
        address locker,
        uint256 positionId,
        PayoutMode payoutMode,
        bytes32 payoutHash,
        bytes32 identityKey,
        uint16 buyTax,
        uint16 sellTax,
        uint16[5] alloc,
        uint16 treasuryBps,
        int24 tickStart,
        int24 tickBond,
        uint256 quotePriceUsd,
        uint256 launchFee
    );
    /// @notice Optional opening buy (§5 step 12). One recipient (`MAX_BUNDLE = 1`, R-POR-5).
    event OpeningBuy(address indexed token, address indexed recipient, uint256 quoteIn, uint256 tokensOut);
    /// @notice Mandatory seed buy, tokens sent to 0x...dEaD (§5 step 11, R-POR-6, PORTAL-06).
    event SeedBurned(address indexed token, uint256 quoteIn, uint256 tokensBurned);

    // ---------------------------------------------------------------- launch
    /// @notice One transaction, all-or-nothing (§5). Refusal order per R-POR-3.
    function launch(LaunchParams calldata p) external returns (address token);

    /// @notice One-signature launch (R-POR-13). Must ship in the first version (the Portal is immutable).
    /// @dev `PermitData` is a P0 placeholder; the scheme is decided in P1 (§0 item 8). The launcher is the SIGNER,
    ///      never the relayer (§3 "Creator of record").
    function launchWithPermit(LaunchParams calldata p, PermitData calldata d) external returns (address token);

    // ---------------------------------------------------------------- views
    /// @notice Front-end preview of the terms hash and the seed (R-POR-4).
    function previewTerms(address quote, uint16 buyTaxBps, uint16 sellTaxBps, uint16[5] calldata alloc)
        external
        view
        returns (bytes32 hash, uint256 seedAmountNow, uint16 treasuryBps, uint256 launchFee, uint256 priceUsed);

    /// @notice Reserved-address check, exported for the registry and the desk (R-POR-8, PORTAL-04).
    function isReserved(address token, address addr) external view returns (bool);

    /// @notice R-POR-10 / R-FAC-2: token address = CREATE2(keccak(portal, creator, tokenSalt)).
    function predictToken(address creator, bytes32 tokenSalt, string calldata name, string calldata symbol)
        external
        view
        returns (address);

    /// @notice R-POR-10 / R-FAC-2 (v2.5: `partsSalt`, not `hookSalt`).
    function predictEscrow(address creator, bytes32 partsSalt) external view returns (address);

    /// @notice R-POR-10.
    function launches(address token) external view returns (LaunchRecord memory);

    /// @notice R-POR-10; indexers recognise launches only via the Portal (§8.5).
    function isPortal9Launch(address token) external view returns (bool);

    /// @notice R-POR-10 (v2.5).
    function launchCount() external view returns (uint256);

    /// @notice R-POR-10 (v2.5).
    function tokenAt(uint256 i) external view returns (address);

    /// @notice R-HOOK-2b (v2.9): the front end reads the fee bounds here; both come from `ArgusV6Fees`, never
    ///         redefined (MIN_FEE_BPS = 100, MAX_FEE_BPS = 1,000).
    function feeBounds() external pure returns (uint16 minFeeBps, uint16 maxFeeBps);

    // ---------------------------------------------------------------- constants named by the PRD
    /// @notice Hard-coded USD start market cap, 1e18-scaled: $2,500 (R-MCAP-1, MC-1).
    function START_MCAP_USD() external view returns (uint256);

    /// @notice Hard-coded USD bond market cap, 1e18-scaled: $45,000 (R-MCAP-1, MC-1).
    function BOND_MCAP_USD() external view returns (uint256);

    /// @notice First field of `termsHash` (R-POR-4).
    function PORTAL_VERSION() external view returns (uint256);

    /// @notice Seed size in USD cents (= 1) (R-POR-4, R-POR-6).
    function SEED_USD_CENTS() external view returns (uint256);

    /// @notice Opening-buy recipients (= 1) (R-POR-5).
    function MAX_BUNDLE() external view returns (uint256);
}
