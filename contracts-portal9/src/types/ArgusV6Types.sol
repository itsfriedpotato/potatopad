// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PoolKey} from "v4-core/types/PoolKey.sol";

/// @title Argus Portal 9 (V6 line) shared types
/// @notice Types named by PRD v2.10 (docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.10_2026-10-02.md). Declarations only, no
///         logic. Where the PRD names a field but not its Solidity type, the type is a builder choice, listed in the
///         phase report (P0 report §5; P1a report "new names"). Later phases may change them.

/// @notice Payout mode (§3 "Payout mode"; R-CR-1).
enum PayoutMode {
    WALLET, // one address
    SPLIT, // 2-10 addresses with bps
    IDENTITY // a (provider, subject) social identity
}

/// @notice The four post-treasury lanes, in the order of `LaunchParams.alloc` (R-POR-2: creator, burn, dividends,
///         liquidity; §3 "Lanes"). The treasury share is taken off the top and is not a lane. Lane removal (M,
///         2026-10-10): the former fifth lane, LOCK (index 4, the last), is gone; indices 0-3 are unchanged.
enum Lane {
    CREATOR,
    BURN,
    DIVIDENDS,
    LIQUIDITY
}

/// @notice Lane-executor crank groups (R-EX-0): BUY = burn (one swap, tokens to 0x…dEaD); LIQUIDITY = swap share + add.
enum CrankGroup {
    BUY,
    LIQUIDITY
}

/// @notice `CrankSkipped` reasons, in the order R-EX-2 checks them (DUST, RATE, ROOM, BUCKET).
enum SkipReason {
    DUST,
    RATE,
    ROOM,
    BUCKET
}

/// @notice DEX venue kinds for `markPool` factory confirmation (R-TOK-5, R-LC-3). "Other kinds need a new LineControl."
/// @dev Pool-lookup kinds only. Price venue kinds are separate and open (R-QR-3, v2.9/v2.10): `bytes32` ids.
enum VenueKind {
    V2, // getPair(t0, t1)
    V3_FEE, // getPool(t0, t1, uint24 fee)
    CL_TICKSPACING, // getPool(t0, t1, int24 tickSpacing) - Aero Lite / Aerodrome-CL style
    ALGEBRA // poolByPair(t0, t1)
}

/// @dev Price venue kinds (R-QR-3) are NOT an enum since v2.10: they are open, `bytes32` ids the Safe registers in the
///      QuoteRegistry together with their audited reader (`setPriceReader`). The day-1 ids are in
///      `src/libraries/ArgusV6PriceVenueKinds.sol`; the registry itself knows none of them.

/// @notice Quote kind (R-QR-1): a basket is priced from its constituents (§6.16).
enum QuoteKind {
    TOKEN,
    BASKET
}

/// @notice FeeRouter legs (R-FR-2: "two per-leg owed ledgers"; R-FR-3 wallets `buyback`, `team`).
enum RouterLeg {
    BUYBACK,
    TEAM
}

/// @notice One `SPLIT` leg (R-CR-1: 2-10 recipients, bps > 0, sum = 10,000, no duplicates, none reserved).
struct SplitLeg {
    address wallet;
    uint16 bps;
}

/// @notice Payout config (§6.9; R-POR-2 "payout (§6.9: mode + wallet | split[] | provider+subject)").
/// @dev Only the fields of `mode` are meaningful; validation is R-CR-1.
struct PayoutConfig {
    PayoutMode mode;
    address wallet; // WALLET
    SplitLeg[] split; // SPLIT
    bytes32 provider; // IDENTITY: canonical provider id (R-ID-1)
    uint256 subject; // IDENTITY: encoded subject (R-ID-2)
}

/// @notice The optional dev lock of the opening buy (§5 step 12; VAULT_AND_LANE_REMOVAL_DESIGN.md §D.1 variant 1c, owner
///         ruling E10 overridden: a PARTIAL lock). `count == 0` = no lock, and then every field is 0. With a lock,
///         `lockBps` of the opening-buy output (floored) goes into `ArgusV6VestingVault` for `openingBuyRecipient`, the
///         rest to that recipient liquid. The schedule is relative to the launch's inclusion (§C.2) and judged by the
///         vault alone (§C.5): the Portal adds no limit of its own.
struct DevLock {
    uint16 lockBps; // share of the opening-buy output locked, [1, 10,000]; 0 when count == 0
    uint32 firstUnlockAfter; // seconds from inclusion to the first tranche (type a: to the unlock)
    uint32 interval; // seconds between tranches; 0 for type (a)
    uint16 count; // tranches; 0 = no lock, 1 = type (a), 2..260 = type (b)
}

/// @notice Launch params, one struct (R-POR-2). No `totalSupply` (fixed 1B), no `payoutAsset`, no base or pool fee.
struct LaunchParams {
    string name; // <= 64 bytes (§5 step 3)
    string symbol; // <= 16 bytes, != any admitted quote's symbol (§5 step 3)
    bytes32 tokenSalt; // token CREATE2: keccak(portal, launcher, tokenSalt) (R-FAC-2; the launcher, AF-120)
    bytes32 hookSalt; // mined for permission bits 0x28EC, incl. BEFORE_DONATE (R-HOOK-1 v2.24, R-FAC-2)
    bytes32 partsSalt; // escrow/locker CREATE2 (R-FAC-2, v2.5)
    uint16 buyTaxBps; // [100, 1,000] (R-HOOK-2, R-HOOK-2b)
    uint16 sellTaxBps; // [100, 1,000]
    uint16[4] alloc; // creator, burn, dividends, liquidity; sums to 10,000 (§5 step 3)
    address quote;
    PayoutConfig payout;
    address[] snipeList; // <= 25, no duplicates, no reserved addresses (§5 step 3, R-HOOK-4)
    uint256 openingBuyQuote; // optional opening buy (§5 step 12)
    address openingBuyRecipient;
    uint256 minTokensOut;
    DevLock devLock; // optional: lock part or all of the opening buy's output (§5 step 12); count 0 = none
    uint256 maxSeedQuote; // slippage bound on the source-priced seed (R-POR-6)
    bytes32 expectedTermsHash; // R-POR-4
    uint256 deadline; // §5 step 0
    uint256 maxLaunchFee; // refuses if LineControl.launchFee is higher (§5 step 0b, R-LC-5)
}

/// @notice `launchWithPermit`'s signature payload (R-POR-13, v2.11 C22; built in P1d-2 / R8).
/// @dev Every amount and the deadline come from `LaunchParams` itself, so nothing here can widen what was signed:
///      - USDC quote: EIP-3009 `receiveWithAuthorization` (the `bytes` signature form, so ERC-1271 wallets work too)
///        with `from = signer`, `to = Portal`, `value` = seed + opening buy + launch fee, `validAfter = 0`,
///        `validBefore = p.deadline`, `nonce = launchDigest`. `nonce` below is unused (0).
///      - Any other quote: one Permit2 `permitWitnessTransferFrom` (the batch form when a USDC launch fee is due), owner
///        `signer`, spender the Portal, `deadline = p.deadline`, permitted `p.maxSeedQuote + p.openingBuyQuote` of the
///        quote (and `p.maxLaunchFee` of USDC), witness `ArgusV6LaunchWitness(bytes32 launchDigest)`.
struct PermitData {
    address signer; // the creator of record (R-CR-1b) and the address key (AF-120); never the relayer
    uint256 nonce; // Permit2's unordered nonce (non-USDC quotes only)
    bytes signature; // EIP-3009 or Permit2 signature by `signer`
}

/// @notice Per-launch record (§5 step 13: "incl. quote, pool id and positionId"; R-POR-10 `launches(token)`;
///         R-EX-1 reads `positionId` from it).
/// @dev The PRD names quote, poolId and positionId; the other fields carry Portal 8's `launches()` tuple forward
///      (hook, escrow, locker, tickStart, tickBond, tokenIsToken0). Exact layout is P1's.
struct LaunchRecord {
    address hook;
    address escrow;
    address locker;
    address quote;
    bytes32 poolId;
    uint256 positionId;
    int24 tickStart;
    int24 tickBond;
    bool tokenIsToken0;
}

/// @notice One price pool as the Safe registers it (R-QR-3, R-QR-4; input of `setPricePools`).
/// @dev The venue's reader interprets the fields (v2.10: the reader confirms the pool against its factory). Day-1 kinds:
///      - TWAP kinds (`UNI_V3_TWAP`, `AERO_LITE_TWAP`): `pool` is the pool address; `v4Key` must be empty.
///      - `UNI_V4_SPOT` (v2.9): `pool` must be zero and `v4Key` is the FULL PoolKey. For ANY kind, the registry refuses a
///        non-zero `v4Key.hooks` and, when a key is given, derives the pool id itself and requires the reader's to match.
///      - `twapWindow` is in SECONDS (the unit `observe` takes); it must be 0 for a current-price-only kind (v2.10).
///      - `minLiquidity`: harmonic-mean liquidity over the window (TWAP) or current in-range liquidity (v4 spot).
struct PricePoolSpec {
    address factory; // an approved price venue; its stored kind selects the reader
    address pool;
    PoolKey v4Key;
    uint32 twapWindow;
    uint128 minLiquidity;
}

/// @notice One registered price pool as stored and hashed (R-QR-1 `pricePools`: 1-3 per quote, each with its venue,
///         pool, `twapWindow` and `minLiquidity`; `priceSourceHash` is keccak of the set).
/// @dev The reader address and its `currentPriceOnly` declaration are snapshotted at registration, so replacing a
///      venue kind's reader never changes an existing quote's price source behind `termsHash`: the Safe re-points the
///      quote with `setPricePools`. The other currency of every pool is an admitted `isUsd` quote (USDC), whose
///      decimals are `usdDecimals`.
struct PricePool {
    address reader;
    bool currentPriceOnly; // v2.10: declared by the reader; such a pool is never primary and never prices alone
    bytes32 kind; // the venue kind (R-QR-3, v2.10: open, Safe-registered)
    address pool; // TWAP: the pool. v4 spot: the PoolManager.
    bytes32 poolId; // v4 spot: id derived from the PoolKey. TWAP: 0.
    bool quoteIsToken0;
    uint8 usdDecimals;
    uint32 twapWindow;
    uint128 minLiquidity;
}

/// @notice What a pool reader needs for one read (R-QR-3): the stored entry plus the quote's decimals.
struct PriceRead {
    address pool;
    bytes32 poolId;
    bool quoteIsToken0;
    uint8 quoteDecimals;
    uint8 usdDecimals;
    uint32 twapWindow;
    uint128 minLiquidity;
}

/// @notice Identity claim (R-ID-3), EIP-712 type
///         `Claim(bytes32 provider,uint256 subject,address recipient,address[] tokens,uint256 nonce,uint256 expiry)`.
struct Claim {
    bytes32 provider;
    uint256 subject;
    address recipient;
    address[] tokens; // <= 50 (R-ID-4, E3e)
    uint256 nonce; // per identity, strictly sequential
    uint256 expiry;
}

/// @notice The escrow's one-shot bind (§5 step 7: "snapshot treasuryBps, allocation, quote, minCrankRaw, router, lane
///         executor, registry"). P1b builder shape; `creatorRegistry` is §5's "registry" (the creator lane reads its
///         config there, R-ESC-4) and `identityClaims` is the only caller of `payIdentity` and the B5 sweep (R-ESC-4,
///         R-ESC-5, R-ID-9).
struct EscrowBinding {
    address token;
    address quote;
    address router;
    address laneExecutor;
    address creatorRegistry;
    address identityClaims;
    uint16 treasuryBps;
    uint16[4] alloc; // creator, burn, dividends, liquidity (the `Lane` order); sums to 10,000
    uint256 minCrankRaw;
}

/// @notice `ArgusV6TaxHook`'s constructor arguments, i.e. its init code (R-FAC-2: the hook's init code embeds the Portal,
///         the predicted escrow, the predicted locker and the PositionManager; R-HOOK-12: `locker` and
///         `positionManager` are constructor immutables). Every field is known before the hook salt is mined (§5 step 5).
///         P1c builder shape.
struct TaxHookConfig {
    address poolManager;
    address portal;
    address escrow;
    address locker;
    address positionManager;
    address router; // the FeeRouter (R-FR-1): surcharge + reclassified are minted to it
    address laneExecutor;
    address quoteRegistry; // the shared bond price (R-QR-7)
    address quote;
    uint16 buyTaxBps;
    uint16 sellTaxBps;
}
