// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Everything a creator chooses at launch. Immutable afterwards: there
///         is no setter for any field, and the only two owner functions on the
///         token are {reduceTaxes} (down-only) and {renounce}.
/// @dev Written to storage in `initialize()`, never `immutable` - these are
///      EIP-1167 clones, and an `immutable` lives in the IMPLEMENTATION's code,
///      so every clone would read the implementation's value. That mistake is
///      silent: it compiles, deploys, and gives every token the same tax rate.
struct TaxConfig {
    /// @dev 0..1000 (max 10%). Skimmed on transfers OUT of the main pool.
    uint16 buyTaxBps;
    /// @dev 0..1000 (max 10%). Charged as a surcharge on the seller's REMAINING
    ///      balance - never deducted from what the pool receives. See ArkErrors.
    uint16 sellTaxBps;
    /// @dev creatorBps + burnBps + dividendBps MUST equal 10000. They split the
    ///      tax inflow AFTER the protocol fee has been skimmed off the top.
    uint16 creatorBps;
    uint16 burnBps;
    uint16 dividendBps;
    /// @dev Required non-zero when creatorBps > 0.
    address creatorWallet;
    /// @dev Seconds. 0 means permanent; otherwise all taxes read as 0 once
    ///      `launchedAt + taxDuration` has passed. Expiry can never be undone
    ///      and can never be re-armed.
    uint32 taxDuration;
    /// @dev Dust filter: holders below this earn no dividends and cost no gas.
    ///      In TOKEN units (18dp), not native.
    uint96 minimumShareBalance;
}

library ArkConstants {
    uint16 internal constant BPS = 10_000;

    /// @dev Hard ceiling on either tax, enforced at initialize AND in
    ///      reduceTaxes. 10%.
    uint16 internal constant MAX_TAX_BPS = 1_000;

    /// @dev Paid to whoever calls `liquidate()`, out of the proceeds. Exists so
    ///      liquidation still happens when our own trigger bot is down - the
    ///      whole trust model is "permissionless core, bot as convenience".
    uint16 internal constant LIQUIDATION_BOUNTY_BPS = 50; // 0.5%

    /// @dev A liquidation reverts if it returns less than this share of the
    ///      output implied by the pool's pre-swap price. Anti-sandwich.
    uint16 internal constant SLIPPAGE_FLOOR_BPS = 8_500; // 85%

    /// @dev Ceiling on how far ONE swap may push the pool price, as a fraction of
    ///      the pool's in-range virtual reserve of whichever token is going in.
    ///
    ///      It is derived, not guessed. For an exact-input swap of size `x` into a
    ///      constant-liquidity range, realised output is exactly
    ///      `spotOutput / (1 + d)`, where `d = x·sqrtP/L` for token0-in and
    ///      `d = x/(L·sqrtP)` for token1-in - and both reduce to
    ///      `d = x / the pool's virtual reserve of the input token`. On the worst
    ///      canonical fee tier (1%) the realised fraction of spot is
    ///      `0.99 / (1 + d)`, so {SLIPPAGE_FLOOR_BPS} is only reached at
    ///      d ~= 0.165. 5% leaves roughly 3x margin for liquidity thinning across
    ///      tick boundaries.
    ///
    ///      Shared, and deliberately so. Both swap paths against the pool size
    ///      themselves with this: {ArkTaxToken-liquidate} selling the tax
    ///      accumulator, and {ArkTaxProcessor-executeBurn} spending the burn
    ///      bucket the other way. They are the same guard against the same pool,
    ///      and the two grew the same deadlock independently - an uncapped swap
    ///      whose size ratchets past its own slippage floor and then reverts
    ///      forever. Keeping one constant is what stops them drifting apart again.
    ///
    ///      CAVEAT, now covering two call sites: the derivation assumes a fee tier
    ///      of AT MOST 1%. Neither caller reads `pool.fee()`. Arc's canonical
    ///      tiers top out there, so the 3x margin holds today; a non-canonical
    ///      tier would eat into it silently.
    uint16 internal constant MAX_PRICE_IMPACT_BPS = 500; // 5%

    /// @dev Liquidation thresholds as parts-per-million of total supply, so they
    ///      are supply-independent. On a 1B supply: 400ppm = 400k tokens,
    ///      50ppm = 50k tokens - the figures in the spec.
    uint32 internal constant PPM = 1_000_000;
    uint32 internal constant START_LIQ_THRESHOLD_PPM = 400; // 0.04%, also the recovery ceiling
    uint32 internal constant MIN_LIQ_THRESHOLD_PPM = 50; //  0.005%, hard floor

    /// @dev The threshold moves by 1% per liquidation, up when the market is
    ///      weak and down when it is strong, clamped to [MIN, START].
    uint16 internal constant THRESHOLD_STEP_BPS = 100; // 1%

    /// @dev Weight of the newest observation in the expected-output EMA, so the
    ///      reference tracks the price regime instead of anchoring to launch
    ///      forever.
    uint16 internal constant EMA_WEIGHT_BPS = 2_000; // 20%

    /// @dev OZ's ERC20 reverts on transfers to address(0), so burns go here.
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    /// @dev Gas forwarded to a holder on a dividend payout. Enough for an EOA
    ///      and a thin receiver, not enough for a contract to grief the batch.
    uint256 internal constant PAYOUT_GAS_STIPEND = 30_000;
}

library ArkErrors {
    error AlreadyInitialized();
    error NotInitialized();

    error TaxTooHigh(); // > MAX_TAX_BPS at initialize or reduceTaxes
    error TaxesNotDownOnly(); // reduceTaxes tried to raise one
    error AllocationMustSumTo10000();
    error ZeroTaxNotAllowed(); // buyTaxBps + sellTaxBps == 0: use a plain token
    error CreatorWalletRequired(); // creatorBps > 0 with a zero wallet

    error OnlyToken();
    error OnlyOwner();
    error OnlyPortal();

    error PoolAlreadySet();
    error PoolNotSet();
    error PreGraduationPoolTransfer(); // §1 Phase A: no pool may be seeded early

    error BelowLiquidationThreshold();
    error LiquidationSlippage(); // proceeds under SLIPPAGE_FLOOR_BPS of expected
    error NothingToLiquidate();
    error UnexpectedCallback(); // swap callback from a pool we did not call

    error NothingToDispatch();
    error ZeroAddress();
}
