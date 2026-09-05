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
    ///      balance - never deducted from what the pool receives. See ArgusErrors.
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

library ArgusConstants {
    uint16 internal constant BPS = 10_000;

    /// @dev Hard ceiling on either tax, enforced at initialize AND in
    ///      reduceTaxes. 10%.
    uint16 internal constant MAX_TAX_BPS = 1_000;

    /// @dev Paid to whoever calls `swapBack()`, out of the proceeds. Exists so
    ///      swap-back still happens when our own trigger bot is down - the
    ///      whole trust model is "permissionless core, bot as convenience".
    uint16 internal constant SWAPBACK_BOUNTY_BPS = 50; // 0.5%

    /// @dev A swap-back reverts if it returns less than this share of the
    ///      output implied by the pool's pre-swap price.
    ///
    ///      This is a FILL-QUALITY check, and calling it sandwich protection -
    ///      as this comment used to - describes a protection that does not
    ///      exist. The benchmark is derived from `sqrtPriceX96` read in the same
    ///      call as the swap, so a sandwicher's front-run leg has ALREADY moved
    ///      the price by the time the quote is taken, and the floor is computed
    ///      against the moved price. What it does catch is a fill far worse than
    ///      the pool's own posted state implied: thin depth past the tick, or a
    ///      pool poisoned between blocks. That is worth having; it is just not
    ///      the thing the old name promised.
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
    ///      themselves with this: {ArgusTaxToken-swapBack} selling the tax
    ///      accumulator, and {ArgusTaxProcessor-executeBurn} spending the burn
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

    /// @dev Parts-per-million. Retained for callers that denominate in supply;
    ///      the swap-back trigger no longer does. See below.
    uint32 internal constant PPM = 1_000_000;

    /// @notice Swap back once the accumulated tax is worth this much, in the 6dp
    ///         USDC view. $10.
    ///
    /// @dev Denominated in QUOTE VALUE, deliberately, and this replaced an
    ///      earlier supply-denominated rule (400ppm of supply) that was wrong on
    ///      this chain. A supply-denominated trigger has a dollar value that
    ///      scales with price, so it withheld more and more tax as a token
    ///      succeeded: on a 1B supply it meant $1 at a $2.5k FDV but $20,000 at
    ///      $50M. The thing it was amortising - a full swapBack + dispatch cycle
    ///      at 25 gwei - costs about $0.0112 on Arc. Batching thousands of
    ///      dollars to save one cent is not a trade, and it has a real cost: one
    ///      large swap-back is a single visible dump, where the same volume in
    ///      small slices is absorbed into normal flow and partly recovers between
    ///      sells.
    ///
    ///      $10 is ~900x the gas cost, so swap-back stays efficient at every
    ///      FDV, and it makes the 0.5% caller bounty $0.05 against $0.0063 of gas
    ///      for `swapBack()` alone - third-party keeping is profitable at any
    ///      size, which under the old rule it was not at low FDV.
    /// TWO NUMBERS, TWO QUESTIONS. Worth stating together, because they look
    /// parallel and are not, and conflating them is what the removed EMA
    /// controller did.
    ///
    ///   MIN_SWAPBACK_VALUE_USDC6  answers "is this worth selling yet?"
    ///                                and is therefore in DOLLARS
    ///   MAX_PRICE_IMPACT_BPS         answers "how much can the pool absorb?"
    ///                                and is therefore a fraction of RESERVE
    ///
    /// One quantity cannot track two independent things without conflating
    /// them. The old threshold was supply-denominated and fed a controller whose
    /// input was output-per-token, which is dominated by price level rather than
    /// by depth: a token whose price doubled produced "better output" and the
    /// controller read that as a strong market. It was integrating price drift
    /// and reporting it as market health.
    ///
    /// A dollar trigger absorbs that drift for free. In a weak market the same
    /// accrual is worth less, so it takes longer to reach the threshold and
    /// sells become rarer on their own, with no feedback loop and no lag.
    uint256 internal constant MIN_SWAPBACK_VALUE_USDC6 = 10e6;

    /// @dev Sanity floor, in TOKENS, under the value trigger above: a pool that
    ///      is empty, unpriceable, or manipulated to an absurd price must not be
    ///      able to satisfy a $10 valuation with dust. Expressed as a fraction of
    ///      supply so it scales with the launch rather than assuming 1B.
    ///
    ///      Set so low it cannot bind under any honest valuation, and the claim
    ///      is falsifiable rather than vague: the floor binds only once $10 buys
    ///      fewer than `totalSupply / 1e9` tokens, i.e. above an FDV of
    ///      `$10 * 1e9` = $10 BILLION. On a 1B-token supply the floor is 1 token.
    uint256 internal constant MIN_SWAPBACK_SUPPLY_DIVISOR = 1e9;

    /// @dev OZ's ERC20 reverts on transfers to address(0), so burns go here.
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;

    /// @dev Gas forwarded to a holder on a dividend payout. Enough for an EOA
    ///      and a thin receiver, not enough for a contract to grief the batch.
    uint256 internal constant PAYOUT_GAS_STIPEND = 30_000;
}

library ArgusErrors {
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

    error BelowSwapBackThreshold();
    error SlippageFloorBreached(); // proceeds under SLIPPAGE_FLOOR_BPS of expected
    error NothingToSwapBack();
    error UnexpectedCallback(); // swap callback from a pool we did not call

    // NothingToDispatch was removed rather than left unraised. A declared error
    // is documentation: a reader seeing it here reasonably concludes dispatch
    // reverts on empty buckets, which is the exact wrong inference and the one
    // that cost three agents a round of work. dispatch() is a no-op when there
    // is nothing to do.
    error ZeroAddress();
}
