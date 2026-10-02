// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @title Argus Portal 9 (V6 line) shared types
/// @notice Types named by PRD v2.8 (docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.8_2026-10-02.md). Declarations only, no
///         logic. Where the PRD names a field but not its Solidity type, the type is a P0 builder choice and is listed
///         in docs/portal9/PORTAL9_P0_REPORT.md §5 ("signatures chosen in P0"); P1 may change them.

/// @notice Payout mode (§3 "Payout mode"; R-CR-1).
enum PayoutMode {
    WALLET, // one address
    SPLIT, // 2-10 addresses with bps
    IDENTITY // a (provider, subject) social identity
}

/// @notice The five post-treasury lanes, in the order of `LaunchParams.alloc` (R-POR-2: creator, burn, dividends,
///         liquidity, lock; §3 "Lanes"). The treasury share is taken off the top and is not a lane.
enum Lane {
    CREATOR,
    BURN,
    DIVIDENDS,
    LIQUIDITY,
    LOCK
}

/// @notice Lane-executor crank groups (R-EX-0): BUY = burn + lock in one swap; LIQUIDITY = swap share + add.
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
enum VenueKind {
    V2, // getPair(t0, t1)
    V3_FEE, // getPool(t0, t1, uint24 fee)
    CL_TICKSPACING, // getPool(t0, t1, int24 tickSpacing) - Aero Lite / Aerodrome-CL style
    ALGEBRA // poolByPair(t0, t1)
}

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

/// @notice Launch params, one struct (R-POR-2). No `totalSupply` (fixed 1B), no `payoutAsset`, no base or pool fee.
struct LaunchParams {
    string name; // <= 64 bytes (§5 step 3)
    string symbol; // <= 16 bytes, != any admitted quote's symbol (§5 step 3)
    bytes32 tokenSalt; // token CREATE2: keccak(portal, creator, tokenSalt) (R-FAC-2)
    bytes32 hookSalt; // mined for permission bits 0x28CC (R-HOOK-1, R-FAC-2)
    bytes32 partsSalt; // escrow/locker CREATE2 (R-FAC-2, v2.5)
    uint16 buyTaxBps; // [100, 1,000] (R-HOOK-2, R-HOOK-2b)
    uint16 sellTaxBps; // [100, 1,000]
    uint16[5] alloc; // creator, burn, dividends, liquidity, lock; sums to 10,000 (§5 step 3)
    address quote;
    PayoutConfig payout;
    address[] snipeList; // <= 25, no duplicates, no reserved addresses (§5 step 3, R-HOOK-4)
    uint256 openingBuyQuote; // optional opening buy (§5 step 12)
    address openingBuyRecipient;
    uint256 minTokensOut;
    uint256 maxSeedQuote; // slippage bound on the source-priced seed (R-POR-6)
    bytes32 expectedTermsHash; // R-POR-4
    uint256 deadline; // §5 step 0
    uint256 maxLaunchFee; // refuses if LineControl.launchFee is higher (§5 step 0b, R-LC-5)
}

/// @notice PLACEHOLDER for `launchWithPermit`'s signature payload (R-POR-13).
/// @dev The scheme is OPEN, decided by the builder in P1 (§0 item 8): EIP-3009 `receiveWithAuthorization`
///      (preferred) or EIP-2612 `permit` for USDC; Permit2 or the quote's own permit for other quotes (SHOULD).
///      This opaque shape exists only so the entry point can be declared in P0; P1 replaces it.
struct PermitData {
    uint8 kind;
    bytes payload;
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

/// @notice One registered price pool for a quote (R-QR-1 `pricePools`: 1-3 readers, each with venue, pool,
///         `twapWindow`, `minLiquidity`; R-QR-3).
/// @dev `pool` is a bytes32 because a v4 cross-check pool is identified by its pool id, not an address (R-QR-4
///      routes table). A v3 / Aero Lite pool address is stored left-padded. The `CHAINED` entry (R-QR-4, MAY) is
///      not modelled in P0.
struct PricePool {
    address reader;
    address factory;
    bytes32 pool;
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
