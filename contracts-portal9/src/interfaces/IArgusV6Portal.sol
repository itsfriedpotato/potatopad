// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {LaunchParams, PermitData, LaunchRecord, PayoutMode} from "../types/ArgusV6Types.sol";

/// @notice §10 step 2 / R-POR-11: the singletons the Portal is wired to by its one-shot deployer setter (P1d name).
///         The factories, lane executor, CreatorRegistry, TakeoverDesk and IdentityClaims need the Portal's address, so
///         the Portal is deployed after them and takes them here. v2.13 (Q-D2): `basketFactory` and `zap` (P2b) are
///         required non-zero too (mocks in tests until P2b).
struct PortalWiring {
    address tokenFactory;
    address partsFactory;
    address hookFactory;
    address laneExecutor;
    address creatorRegistry;
    address takeoverDesk;
    address identityClaims;
    /// @dev Slot 7: `ArgusV6VestingVault` (owner ruling E18: renamed from `lockVault`, same position). Excluded from
    ///      dividends (§5 step 6, ruling E2), bound as the token's `vault`, reserved (R-POR-8), and the dev lock's
    ///      vault (§5 step 12). `wire` checks it non-zero and distinct only; no on-chain identity check (ruling E14).
    address vestingVault;
    address basketFactory;
    address zap;
}

/// @title IArgusV6Portal - launch orchestration singleton (PRD §4.1, §5, §6.1)
/// @notice The only caller of the factories. No owner and no admin functions (R-POR-1); the deployer-only one-shot
///         wiring setters of §10 step 2 are the only exception (R-POR-11). Phase P1 (§12).
/// @dev P1d names (PORTAL9_P1D1_REPORT.md "new names"): `PortalWiring`, `wire`, `Wired`, `wired`, `deployer`,
///      `NotDeployer`, `AlreadyWired`, `WiringMismatch`, `ZeroAddress`; `hookInitCodeHash(launcher, partsSalt, quote,
///      buyTaxBps, sellTaxBps)`; the §5 step 3 errors below the step-0..13 block.
///      P1d-2 (R8) names: `launchDigest`, `isLaunchPart`; `PermitData` (in the types file) replaces the P0
///      placeholder; `LAUNCH_TYPEHASH`, `WITNESS_TYPEHASH`, `WITNESS_TYPE_STRING` live in `ArgusV6LaunchMath`.
///      Vault slot: `PortalWiring.vestingVault` is the dev-supply vesting vault (VAULT_AND_LANE_REMOVAL_DESIGN.md
///      §C/§D): reserved (R-POR-8), excluded (§5 step 6), bound as the token's `vault`, and the depositor target of
///      the optional dev lock (`LaunchParams.devLock`, §5 step 12).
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
    error Slippage(); // §5 step 12, R-POR-5
    // v2.32 (AF-101, J11): a contract launcher on `launch` names a non-zero payout wallet, its creator of record
    // (a SPLIT names none); IDENTITY launches are exempt.
    error ContractLauncherWithoutWallet();
    // §5 step 12, the dev lock (refused at step 3, before any deploy): `count == 0` with any other field set, or
    // `count != 0` with `lockBps` outside [1, 10,000]. A bad schedule is the vault's refusal, inside the launch.
    error BadDevLock();
    error DevLockWithoutBuy(); // a dev lock with no opening buy to lock

    // §5 step 3 "named errors per check" (P1d names; the registry's names where it checks the same thing, R-CR-1)
    error TaxOutOfBounds(uint16 buyTaxBps, uint16 sellTaxBps); // [100, 1,000] from ArgusV6Fees (R-HOOK-2b)
    error AllocationSum(uint256 sum); // alloc must sum to 10,000
    error DividendShareNotExact(); // (10,000 - treasuryBps) * div divisible by 10,000
    error NameTooLong(); // > 64 bytes
    error SymbolTooLong(); // > 16 bytes
    error SymbolIsQuoteSymbol(); // exact bytes of an admitted quote's symbol (v2.10)
    error SnipeListTooLong(uint256 length); // > 25
    error DuplicateSnipe(address origin);
    error ReservedAddress(address addr); // R-POR-8: snipe list, payees, opening-buy recipient
    error PayoutFieldOfOtherMode(); // v2.12 (P2a Q-P2A-7): a field of another payout mode is set
    error BadSplitLength(uint256 legs); // SPLIT: 2-10
    error ZeroBps(uint8 leg);
    error BpsSumNot10000(uint256 sum);
    error DuplicatePayee(address payee);
    error ProviderNotAllowed(bytes32 provider); // IDENTITY: not on IdentityClaims' allowlist
    error ZeroSubject();
    error ZeroAddress(); // WALLET wallet / opening-buy recipient / wiring
    error PartsSaltUsed(); // the predicted escrow or locker already has code
    error OpeningBuyUnpaid(); // §5 step 12: the opening buy's quote could not be pulled from the launcher
    error NotPoolManager(); // `unlockCallback` outside the Portal's own swap
    // §10 step 2 / R-POR-11 wiring
    error NotDeployer();
    error AlreadyWired();
    error WiringMismatch(address counterpart); // the cross-check failed on this contract
    /// @notice Delta D1 (I8a): two of `wire`'s ten addresses are the same contract (all ten must be distinct).
    error DuplicateWiredAddress(address addr);

    // ---------------------------------------------------------------- events (R-POR-9, PORTAL-06)
    /// @notice Every term of a launch, for indexers (R-POR-9; v2.5 adds the price used and the fee paid). `creator` is
    ///         the creator of record (R-CR-1b): a contract launcher's payout wallet can name ANY address, so it never
    ///         proves who launched. `launcher` (v2.32, AF-121; unindexed, the three indexed slots are taken) is the
    ///         address key, the one who actually launched: `msg.sender` on `launch`, the signer on `launchWithPermit`.
    ///         `launcher == creator` except for a contract launcher's WALLET launch (AF-101). Appended last, so every
    ///         earlier data word keeps its offset.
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
        uint16[4] alloc,
        uint16 treasuryBps,
        int24 tickStart,
        int24 tickBond,
        uint256 quotePriceUsd,
        uint256 launchFee,
        address launcher
    );
    /// @notice Optional opening buy (§5 step 12). One recipient (`MAX_BUNDLE = 1`, R-POR-5). Unchanged by a dev lock
    ///         (owner ruling E12, amended): `recipient` is `openingBuyRecipient` and `tokensOut` the FULL output; the
    ///         vault's `Locked` in the same transaction carries the locked part and names the Portal as depositor.
    event OpeningBuy(address indexed token, address indexed recipient, uint256 quoteIn, uint256 tokensOut);
    /// @notice Mandatory seed buy, tokens sent to 0x...dEaD (§5 step 11, R-POR-6, PORTAL-06).
    event SeedBurned(address indexed token, uint256 quoteIn, uint256 tokensBurned);
    /// @notice §10 step 2 / R-POR-11: the one-shot wiring, cross-checked; launches can start (subject to LineControl).
    event Wired(PortalWiring w);

    // ---------------------------------------------------------------- launch
    /// @notice One transaction, all-or-nothing (§5). Refusal order per R-POR-3. Pulls only from `msg.sender`'s own
    ///         allowance; `msg.sender` is the creator of record (R-POR-13), except that a contract launcher
    ///         (`msg.sender.code.length != 0 || msg.sender != tx.origin`) of a WALLET launch names `p.payout.wallet`
    ///         (v2.32, AF-101, J11; a SPLIT is refused, `ContractLauncherWithoutWallet`). AF-120: the predicted token,
    ///         escrow, locker and hook are keyed on `msg.sender` (the launcher) always, never on the payout wallet.
    function launch(LaunchParams calldata p) external returns (address token);

    /// @notice R-POR-13 (v2.5, v2.11 C22): the one-signature launch. Anyone may submit; the launch is exactly `p`, for
    ///         `d.signer`, who is its creator of record, its address key (AF-120) and its only payer. USDC: EIP-3009
    ///         `receiveWithAuthorization` only, `to = Portal`, `value` = seed + opening buy + launch fee, `nonce = launchDigest`, `validAfter = 0`,
    ///         `validBefore = p.deadline`. Other quotes: one Permit2 `permitWitnessTransferFrom` (batch with a USDC leg
    ///         when a launch fee is due), witness `ArgusV6LaunchWitness(launchDigest)`. No EIP-2612 `permit`, no
    ///         allowance, no fallback. Refusals: §5 steps 0-3 (and the pre-deploy step 5 / 11 checks), then the
    ///         authorization (reverts inside USDC or Permit2), then the rest of §5.
    function launchWithPermit(LaunchParams calldata p, PermitData calldata d) external returns (address token);

    // ---------------------------------------------------------------- wiring (§10 step 2, R-POR-11)
    /// @notice Deployer-only, once, then locked: stores `w` and cross-checks every wired address against its
    ///         counterpart (v2.13 Q-D3): `portal()` on the three factories, the lane executor, CreatorRegistry,
    ///         TakeoverDesk and IdentityClaims; the PartsFactory's lane executor / PoolManager / PositionManager;
    ///         `creatorRegistry.takeoverDesk()` and `.identityClaims()`; `takeoverDesk.registry()`;
    ///         every slot non-zero and pairwise distinct, the BasketFactory answering `isBasket`. Any failure is
    ///         `WiringMismatch(counterpart)`. `launch` refuses (`LaunchesPaused`) until it has passed.
    function wire(PortalWiring calldata w) external;

    /// @notice True once `wire` has passed its cross-check.
    function wired() external view returns (bool);

    // ---------------------------------------------------------------- views
    /// @notice Front-end preview of the terms hash and the seed (R-POR-4).
    function previewTerms(address quote, uint16 buyTaxBps, uint16 sellTaxBps, uint16[4] calldata alloc)
        external
        view
        returns (bytes32 hash, uint256 seedAmountNow, uint16 treasuryBps, uint256 launchFee, uint256 priceUsed);

    /// @notice Reserved-address check, exported for the registry and the desk (R-POR-8, PORTAL-04). v2.13 (Q-D10): every
    ///         Portal 9 launch's token, hook, escrow and locker are reserved whatever `token` is asked about.
    ///         v2.24 (IA1-003): `addr == address(0)` is never reserved (it is no address of the line; every caller
    ///         refuses zero on its own), so a non-launch `token`'s empty record no longer answers true for it.
    function isReserved(address token, address addr) external view returns (bool);

    /// @notice R-POR-8 v2.13 (Q-D10): true for every launched hook, escrow and locker (recorded at §5 step 13).
    function isLaunchPart(address addr) external view returns (bool);

    /// @notice R-POR-10 / R-FAC-2: token address = CREATE2(keccak(portal, launcher, tokenSalt)). `launcher` is the
    ///         address key (AF-120): the caller of `launch` (a contract launcher too, whatever its payout wallet) or
    ///         the signer of `launchWithPermit`; never the creator of record when the two differ.
    function predictToken(address launcher, bytes32 tokenSalt, string calldata name, string calldata symbol)
        external
        view
        returns (address);

    /// @notice R-POR-10 / R-FAC-2 (v2.5: `partsSalt`, not `hookSalt`). `launcher` is the address key (AF-120).
    function predictEscrow(address launcher, bytes32 partsSalt) external view returns (address);

    /// @notice R-POR-10 / R-FAC-3: the hook's init-code hash for this launch (fixed before mining: it embeds the
    ///         Portal, the predicted escrow and locker, and the PositionManager). A miner searches `hookSalt` until
    ///         CREATE2(hookFactory, hookSalt, this hash) has low 14 bits 0x28EC. `launcher`: the address key (AF-120).
    function hookInitCodeHash(address launcher, bytes32 partsSalt, address quote, uint16 buyTaxBps, uint16 sellTaxBps)
        external
        view
        returns (bytes32);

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
