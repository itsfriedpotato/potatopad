# Portal 9: Phase 1c report (the tax hook)

- **Date:** 2026-10-02
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.11_2026-10-02.md` (v2.11, SHA-256 `2f125bae…2a3a3aa`).
- **Branch:** `portal9/p1c-hook`, created from `1511edba` (the P1b-fixes commit on `portal9/p1b-token-escrow-locker`). One local commit. Nothing pushed.
- **Scope (C1):**
  - `ArgusV6TaxHook`: R-HOOK-1…R-HOOK-12, and the hook's side of R-HOOK-2b and of R-MCAP-3/4/7. It uses the QuoteRegistry's shared bond price (R-QR-7).
  - Per v2.9 §12 it includes the reference tick (R-HOOK-8) and the outside-liquidity gate (R-HOOK-12). P4 proves both with the attack suite.
  - **Wired to the real contracts:** P1a's QuoteRegistry, LineControl and FeeRouter; P1b's token, escrow and locker.
  - **Still mocks:** the Portal and factories (P1d; the test contract plays the Portal), the CreatorRegistry and TakeoverDesk (P2), IdentityClaims (P3), the lane executor (P4) and the lock vault.
- **Hard rules:** no deploys, no broadcasts, no keys. RPC use was read-only forks.

## 1. Summary

- **`make ci` is green:**
  - `forge build -D warnings` and the size gate;
  - **181 tests**, 36 of them new in P1c: 28 unit, 8 Arc fork;
  - `check-reqs`.
- **Coverage:** **53 / 107** on-chain MUSTs, up from 38. The 15 new:
  - R-HOOK-1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12;
  - R-MCAP-3, R-MCAP-4, R-MCAP-7 (hook side);
  - R-POR-7 (**partial**: the hook honours `hookData` only from the Portal; the Portal's swaps are P1d).
- **Fork block:** Arc mainnet **23,926,200** (the P1a/P1b pin). Real PoolManager `0x8366…0951`, real PositionManager `0x6049…f82b`, Arc's real EURC price pools; USDC through the P1b precompile mocks.
- **Reference tick gas (E1e, §0 item 6):** **657 gas** on the first swap of a block. The target is < 5,000. Later swaps in the same block pay nothing for it (§5).
- **Size:** `ArgusV6TaxHook` **17,237 / 18,580 bytes** (runtime / initcode), a margin of 6,763 under the 24,000-byte gate. No size profile was needed (C5).
- **Mutation-checked:** 8 hook mutants, all killed. The sources were restored and verified `cmp`-identical (§4.6).
- **Deviations:** none. **Spec questions:** 6 (§8).

## 2. What was built

### 2.1 Files

| File | What |
|---|---|
| `src/ArgusV6TaxHook.sol` | The hook (per launch) |
| `src/libraries/ArgusV6FeeMath.sol` | Port of Portal 8's `ArgusV5FeeMath`, with its pip bounds derived from `ArgusV6Fees` (R-HOOK-2b) |
| `src/libraries/ArgusV6SwapCases.sol` | Port of Portal 8's `ArgusV5SwapCases`: the four-shape table; `complete` gains `checkFill` (R-HOOK-11, v2.5) |
| `src/libraries/ArgusV6SwapHandshake.sol` | Port of Portal 8's `ArgusV5SwapHandshake` (transient storage), carrying the class, surcharge rate and Portal flag too |
| `src/interfaces/IArgusV6TaxHook.sol` | The full P1c surface |
| `src/types/ArgusV6Types.sol` | New struct `TaxHookConfig` (the constructor arguments = the init code) |

The Portal 8 sources were read from the byte-matched baseline (`portal8-baseline/ArgusV5TaxHook` std-JSON, extracted to `$TMPDIR/p8src`).

### 2.2 Requirements

| R-ID | How |
|---|---|
| R-HOOK-1 | Constructor refuses an address whose low 14 bits ≠ **0x28CC** (`HookAddressNotValid`). `beforeInitialize`: PoolManager-only, `sender == portal`, one-shot, dynamic fee + tick spacing 200, the quote in the pair. Fee in `beforeSwap` when the quote is the specified side, `afterSwap` otherwise; exactly one callback carries it. The LP fee is overridden to 0 on every swap (`OVERRIDE_FEE_FLAG`). |
| R-HOOK-2 / 2b | `pips = legBps × 100`, nothing added. The constructor checks both taxes against `ArgusV6Fees.MIN_FEE_BPS` / `MAX_FEE_BPS`. `ArgusV6FeeMath` derives its pip bounds (10,000–100,000) from the same constants and defines no fee constant, only the unit `PIPS` (1e6). `totalFeeBps()` returns the two taxes. The P1a scan `test_R_HOOK_2b_noOtherFeeConstantInSrc` still passes over the new files. |
| R-HOOK-3 | `_book`: `mint(escrow, id, fee − reclassified)` and `mint(router, id, surcharge + reclassified)`, with `reclassified = min(reclassified, fee)`. Never `take`, never a transfer. |
| R-HOOK-4 | **FULL:** sender ∈ {escrow, lane executor, FeeRouter}, or the Portal with `hookData == SEED`. **SURCHARGE-ONLY:** the Portal with `OPENING`, and `snipeListed[tx.origin]` from `launchBlock + 1`. **Public:** everyone else. `hookData` is read only when `sender == portal` (R-POR-7, hook side). |
| R-HOOK-5 | Portal 8's schedule, unchanged: `9,900 >> ((elapsed × 14) / 3)`. Capped so tax + surcharge ≤ 9,900 bps of the gross, floored, minted to the router. Exact-output is refused in the window unless the surcharge does not apply. |
| R-HOOK-6 | `slice = fee × dividendShareBps / 10,000`, read from the escrow at `bindBond`. **v2.11: `accrueQuoteReward` is called only when `slice ≠ 0`** (never on a zero fee, never on a dust fee whose slice floors to 0). Accrual saturates in the token (P1b). |
| R-HOOK-7 / R-MCAP-3 / R-MCAP-4 / R-MCAP-7 | §2.3 |
| R-HOOK-8 | §2.4 |
| R-HOOK-9 | `FeeBooked(poolId, isBuy, exactInput, fee, toEscrow, toRouter, reclassified, surcharge)`. Emitted when a fee or surcharge is booked; FULL swaps emit nothing (Portal 8 behaviour). |
| R-HOOK-10 | `currentSurchargeBps(origin, isBuy)`: the capped rate a public swap by `origin` pays now. 0 after second 3, or for a snipe-listed origin from `launchBlock + 1`. |
| R-HOOK-11 | `PartialFill`, `InvalidAmount` (dust sells) and `ExactOutputInSnipeWindow`, with Portal 8's names. The lane executor skips the fill asserts (`checkFill = sender != laneExecutor`). Integrator notes are in `ArgusV6SwapCases`' NatSpec (HOOK-09). |
| R-HOOK-12 | `beforeAddLiquidity`: PoolManager-only. Allows `sender == locker`, or `sender == positionManager` when `IMsgSender(positionManager).msgSender() ∈ {portal, locker}`; otherwise `OutsideLiquidity(sender, msgSender)`. `locker` and `positionManager` are constructor immutables. Removals are not gated (no bit). |

### 2.3 The live-USD bond (R-HOOK-7, R-MCAP-7, with R-QR-7)

- **Bound at §5 step 10** (`bindBond(bondTick)`, Portal-only, one-shot, after the pool exists). It caches:
  - the dividend share, from the escrow;
  - the quote's decimals and `isUsd`, from the QuoteRegistry;
  - `BOND_MCAP_USD`, read from the Portal, which keeps the single definition (R-MCAP-1).
- **Only public-class swaps take part.** A FULL or SURCHARGE-ONLY swap never refreshes or latches. Once bonded, nothing runs.
- **The comparison uses the block-opening tick**, the one the checkpoint recorded before the block's first swap, against `bondTickLive`.
- **Refresh.** When `block.number − bondTickBlock ≥ interval`, the hook calls `bondPriceUsd(quote, interval)` and recomputes the level.
  - The interval is 120 blocks if the opening tick is within 13,863 ticks (4× in price) below the level or past it, else 1,200.
  - A failed read writes nothing, so the interval is not reset.
- **Latch.** When the opening tick is at or past the level, the hook makes a confirming read, `bondPriceUsd(quote, 120)`.
  - It latches only if `1e9 tokens × tokenPrice(openingTick) × quoteUsd ≥ BOND_MCAP_USD`. The token price comes from P1a's `ArgusV6PriceMath`, rounded down.
  - It emits `Bonded(poolId, openTick, mcapUsd, quoteUsdPrice)`. The latch is permanent.
- **USD quotes never call the registry.** The level stays fixed at launch and the confirm uses $1.
- **The level formula.** It is the tick T of `quote per token` (raw) = `BOND × 10^dec / (1e27 × price)`, floored, then −T when the quote is token0. Both orderings err by under one tick toward "past", so the comparison only pre-filters and the confirm decides. `test_R_MCAP_7_bondLevelMath` checks the ±1-tick property for 6/8/18 decimals, both orderings and $0.0001–$100,000 prices.
- **I-16.** The registry is called with a low-level `call` limited to `BOND_READ_GAS` = 600,000 and keeps 60,000 gas in reserve.
  - The registry's own guard needs at most ~535,000 at the 500,000 cap ceiling (v2.11).
  - A revert, malformed data, `ok = false`, a zero price, or gas exhaustion all read as "no price".
  - The swap continues in every case.

### 2.4 The reference tick (R-HOOK-8)

- **One slot,** `Checkpoint{openTick, refTick, tickBlock, launchBlock}`, written once per block by the first swap, in `beforeSwap`, before the pool moves.
- **Write order.** It first computes `eff = clamp(openTick, refTick ± MAX_STEP × (b − tickBlock))` from the **stored** `tickBlock`, and only then writes `(openTick, refTick = eff, tickBlock = b)`.
- **Initial value.** In the `afterSwap` of every Portal swap (`sender == portal`), `refTick` = the post-swap tick. The last write stands.
- **`effectiveRefTick()`** returns the stored `refTick` if a swap ran this block; otherwise the clamp is computed live from the current tick. `MAX_STEP` comes from `ArgusV6Fees` (10, PROVISIONAL until P4).

## 3. Hook address (C3)

The tests deploy the hook with `deployCodeTo` at addresses whose low 14 bits are exactly `0x28CC`:
- unit: `0x4444…` prefix;
- fork: `0x5555…` prefix.

A constructor run at any other address reverts `HookAddressNotValid` (tested). Real salt mining is P1d.

## 4. Tests

### 4.1 Unit: `test/p1c/ArgusV6TaxHook.t.sol` (12), fresh v4-core PoolManager

- `test_R_HOOK_1_permissionBitsPoolShapeAndCallers`: bits, constructor refusal, second pool / static fee / non-Portal init refused (v4's `WrappedError`), direct callback calls refused.
- `test_R_HOOK_1_lpFeeZeroOneCallbackCarriesFee`: fee growth 0 on both currencies; the fee is booked exactly once in a before cell and in an after cell.
- **`test_R_HOOK_2b_exactTaxAllShapesOrderingsDecimals`:** 72 checks (asserted by count). 6/8/18 decimals × both orderings × {1%/1%, 10%/10%, 1%/10%} × all four shapes.
  - In each, the fee equals `ceil(tax × gross)`, where gross is the trader's total quote side.
  - Exact-in shapes pay or receive exactly the named amount; exact-out shapes deliver exactly the named amount.
  - `totalFeeBps` is exact, and the LP fee is 0.
- `test_R_HOOK_2b_constructorBounds`: 99 and 1,001 bps on either leg are refused with `TaxOutOfBounds`; 100 and 1,000 are allowed.
- `test_R_HOOK_3_R_HOOK_9_bookedByMintNeverTake`: exact `FeeBooked`, the 6909 deltas, and no ERC-20 at the escrow, router or hook (both cells, both orderings).
- `test_R_HOOK_4_fullClass`: lane executor (in-window, including exact-out), Portal `SEED`, the escrow and the router as senders (a stateless router etched at their addresses): nothing booked and no accrual call.
- `test_R_HOOK_4_surchargeOnlyClassAndHookDataFromPortalOnly`:
  - `OPENING` pays the tax only;
  - a snipe-listed origin pays the surcharge in the launch block and not from `launchBlock + 1`;
  - `SEED` from a non-Portal sender is ignored.
- `test_R_HOOK_5_R_HOOK_10_surchargeSchedule`: seconds 0–3 → 9,900 / 618 / 19 / 0, capped per leg (1% and 10% legs). The router holds the whole surcharge, and `currentSurchargeBps` matches.
- `test_R_HOOK_6_accrualReclassifiedAndNoDustAccrual`:
  - no holder → the slice is reclassified to the router; with a holder → it accrues to the holder;
  - **v2.11:** a dust fee and a FULL swap make **no** `accrueQuoteReward` call (`expectCall(accrue(0), 0)`); a 1-wei slice is accrued.
- `test_R_HOOK_11_partialFillDustAndExactOutInWindow`: `PartialFill` on limited exact-in buys and sells; the lane executor's identical swap stops at its limit; dust sell → `InvalidAmount`; exact-out refused in the window and allowed from second 3.
- `test_I_2_blocklistedEscrowAndRouterNeverRevertSwaps`: with both recipients blocklisted by the quote's issuer, buys, sells and the in-window surcharge all settle (I-2, G2).
- `test_R_HOOK_12_gateLockerOnly`: a direct outside LP is refused with `OutsideLiquidity`; the locker's add is allowed.

### 4.2 Unit, bond: `test/p1c/ArgusV6TaxHookBond.t.sol` (11)

- **`test_R_HOOK_7_latchPublicOnlyAtBlockOpeningTickPermanent`** (USD quote):
  - no latch in the pump's own block;
  - the next block's lane executor, `SEED`, `OPENING` and snipe-listed swaps don't latch;
  - the first public swap latches, with exact `Bonded` data;
  - it stays bonded after a full sell-off;
  - **zero registry calls**.
- `test_R_MCAP_7_roundTripInOneBlockNeverLatches`.
- `test_R_MCAP_7_refreshIntervalsAndQuoteRiseBonds` (18 and 8 decimals, both orderings): the far interval is 1,200 blocks; the new level equals `bondTickForPrice(newPrice)`; a 20× quote rise alone bonds the launch (accepted in §15).
- `test_R_MCAP_7_nearIntervalIs120Blocks`.
- `test_R_MCAP_7_refreshAtExactBoundaryReusesSharedPrice`: documents Q-C3.
- `test_R_MCAP_7_confirmingReadPreventsFalseBond`: the quote falls 10×, so a stale low level says "past", but the confirm (a refreshed shared price) refuses.
- `test_R_QR_7_twoLaunchesOneRead`: two launches on one quote, both due → **one** reader read.
- **`test_R_MCAP_7_oracleFailureNeverRevertsSwap`:** registry revert, `ok = false`, zero price, malformed return, a reader failing inside the registry, and a registry that burns all its gas.
  - Every swap succeeds, the level is kept, and the interval is not reset.
  - The swap's gas stays bounded under the stipend.
  - After recovery the next public swap latches.
- `test_R_MCAP_7_refreshBondPublic`: a no-op before the interval and on USD quotes; a refresh with `BondLevelUpdated` when due; it never latches.
- `test_bindsPortalOnlyOneShot`.
- `test_R_MCAP_7_bondLevelMath`: the ±1-tick property, 6/8/18 decimals × both orderings × 4 prices.

### 4.3 Unit, reference tick: `test/p1c/ArgusV6TaxHookRef.t.sol` (4)

- `test_R_HOOK_8_initialValueAfterPortalSwaps`: after `SEED`, then `OPENING`.
- **`test_R_HOOK_8_writeOrderAndClamp`** (the test the spec requires): a pump of more than 1,000 ticks in block b.
  - Block b's stored reference is unchanged, because its opening tick is the pre-pump price.
  - In b+1 the reference has moved exactly `MAX_STEP`, so `b+1 − refBlock = 1`, not 0.
  - The view widens by `MAX_STEP` per quiet block; a dip is clamped the same way. Both orderings.
- `test_R_HOOK_8_quietPoolConverges`: a pump of D ticks is accepted after D / `MAX_STEP` blocks, and the view equals the current tick.
- `test_R_HOOK_8_gasPerSwap`: §5.

### 4.4 Fixture self-test: `test/p1c/Smoke.t.sol` (1)

`P1cFixtureSelfTest.test_fixture_launchStandIn` checks the Portal stand-in itself, across 6/8/18 decimals and both orderings:
- the start tick is on the 200 spacing;
- the whole supply is in the pool (minus liquidity-rounding dust);
- the pool is bound;
- the seed buy barely moves the price.

The filename is a leftover; see §10.

### 4.5 Arc fork: `test/p1c/fork/ArgusV6P1cFork.t.sol` (8), block 23,926,200

Each launch is wired by the test-as-Portal: token, escrow, the **real `ArgusV6Locker`**, the hook, **the real QuoteRegistry** with Arc's EURC route (Aero Lite TWAP + v4 cross-check, 0.25% band), LineControl and the **real FeeRouter**. The whole supply is minted to the locker through Arc's **PositionManager**, with `msgSender() == portal`, so the gate allows it. Then `bindPosition`, `bindBond` and the `SEED` buy.

- **`test_fork_feeBookingAccrualRouterSplit_{EURC,USDC}`:**
  - the `OPENING` buy (3%, slice reclassified, no holder yet);
  - a public 3% buy (the trader pays exactly the named gross; fee `ceil`; the whole fee is 6909-minted to the escrow; the slice accrues to the holder; LP fee 0);
  - a 5% sell;
  - `pushTreasury` (6909) → `router.redeem` → `distribute`: **80% / 20%** per-leg pending, exact;
  - the holder's `claimDividends` through the escrow's own unlock.
- `test_fork_surchargeWindow_{EURC,USDC}`: second 0 → 3% tax + 96% surcharge, with the surcharge to the router; second 3 → tax only.
- **`test_fork_bondLatchAgainstSharedBondPrice_EURC`:**
  - no shared price is stored before the latch;
  - the next block's public swap makes **exactly one** `observe` on the real Aero Lite EURC pool;
  - the registry's `bondPrice(EURC)` is updated in that block;
  - `Bonded`'s price equals the shared price, mcap ≥ $45,000. Logged: mcap $492,647 after a $30,000 pump, EURC $1.1256.
- `test_fork_bondLatchNoOracle_USDC`: latches with zero registry calls.
- **`test_fork_gateRefusesOutsideAllowsLocker_{EURC,USDC}`:**
  - an outsider's mint through Arc's PositionManager reverts; the test asserts the bytes of `OutsideLiquidity(POSM, outsider)` inside v4's `WrappedError`;
  - the locker's add, driven by the (mock) lane executor, is allowed and grows the **same** position by exactly the requested liquidity.

### 4.6 Mutation check (hook and fee math)

- **Method:** `src/ArgusV6TaxHook.sol` and `src/libraries/ArgusV6FeeMath.sol` were copied to `$TMPDIR/p1c-mut/` first. Each mutant was applied, `test/p1c/**` was run, and the file was restored from the copy. **Every restore was verified `cmp`-identical**, and both files were `cmp`-identical at the end.

| Mutant | Killed by |
|---|---|
| H1: the fee rounds down | 6 tests (2b exact-tax, R-HOOK-1, R-HOOK-5, R-HOOK-6, both fork fee tests) |
| H2: reference write order (`b − refBlock = 0`) | 2 (`writeOrderAndClamp`, `quietPoolConverges`) |
| H3: accrual on a dust slice | 1 (`accrualReclassifiedAndNoDustAccrual`) |
| H4: exempt classes may latch | 1 (`latchPublicOnlyAtBlockOpeningTickPermanent`) |
| H5: no confirming mcap check | 1 (`confirmingReadPreventsFalseBond`) |
| H6: the gate ignores `msgSender()` | 2 (both fork gate tests) |
| H7: the surcharge is uncapped | 6 |
| H8: the latch uses the current tick, not the block-opening tick | 5 (including the EURC fork latch) |

### 4.7 `check-reqs`

- **Coverage:** 53 / 107 on-chain MUSTs. The 5 OFF-CHAIN MUSTs are excluded.
- **P1 still uncited:** R-POR-1…6, 8…13, R-FAC-1…3, R-MCAP-1, R-MCAP-5 (Portal and factories, P1d); R-MCAP-2 and R-MCAP-6 (Portal, + P2b).
- **R-POR-7 is cited for its hook half only;** the Portal makes the tagged swaps in P1d.

## 5. Reference-tick gas (E1e, §0 item 6)

**How it was measured** (`test_R_HOOK_8_gasPerSwap`):
- Three hooks on identical launches (6-decimal USD quote, quote = token1, 1%/1%).
- Each with a holder already present, rolled 7 blocks, with the hook, PoolManager, token and quote storage cooled (`vm.cool`).
- Gas measured around the public router's `swap` call: an exact-in buy of 10 quote.
- The variants:
  - the real hook;
  - `ArgusV6TaxHookNoRef`, the same hook with **Portal 8's checkpoint only** (opening tick + block, no reference);
  - `ArgusV6TaxHookNoCheckpoint`, with no checkpoint at all.
- Both harnesses are in `test/p1c/P1cHarness.sol`. They override the one `internal virtual` function, `_checkpoint`.

| Swap | Real | Portal 8 checkpoint only | No checkpoint |
|---|---|---|---|
| First swap of a block | 255,487 | 254,830 | 247,023 |
| Second swap, same block | 136,082 | 136,082 | 134,794 |

- **The reference tick adds 657 gas, on the first swap of a block only.** The target is < 5,000, and the test asserts it.
- `refTick` lives in the checkpoint's existing slot, so it adds no SSTORE: the cost is the clamp arithmetic.
- The whole per-block checkpoint, Portal 8's part included, adds 8,464 on the first swap of a block and 1,288 on later ones.
- These are local-EVM numbers. The USDC precompile mocks are not involved (the quote is a plain ERC-20).

## 6. Sizes (C5; runtime / initcode, bytes; compiler settings unchanged)

| Contract | Runtime | Initcode | Margin to 24,000 |
|---|---|---|---|
| `ArgusV6TaxHook` | **17,237** | **18,580** | 6,763 |
| `ArgusV6FeeMath`, `ArgusV6SwapCases`, `ArgusV6SwapHandshake` (internal libraries, inlined) | 85 each | 135 each | — |

- The hook is under the gate under the current settings (0.8.26, cancun, 200 runs, no via-IR, CBOR kept). No other profile was needed, and `foundry.toml` is unchanged.
- **For P1d (salt mining):** the hook's init code is 18,580 bytes plus the ABI-encoded `TaxHookConfig` (352 bytes), against the spec's R-FAC-2 estimate of "~12 KB". The size does not change the mining cost. CREATE2 hashes the init code once (`keccak(initcode)`), and each attempt then hashes only the 85-byte preimage, as long as `partsSalt` keeps the init code fixed, which R-FAC-2 requires.

## 7. New names

- **Hook constants:**
  - `HOOK_FLAGS` (0x28CC), `TICK_SPACING` (200), `SEED`, `OPENING`;
  - `BOND_REFRESH_NEAR_BLOCKS` (120), `BOND_REFRESH_FAR_BLOCKS` (1,200), `BOND_NEAR_TICKS` (13,863), `BOND_READ_GAS` (600,000);
  - internal: `BOND_READ_RESERVE`, `MAX_REF_BLOCKS`, `TOKEN_SUPPLY`, `MAX_RATE_BPS`, `SNIPE_*`.
- **Hook immutables (constructor `TaxHookConfig`):** `poolManager`, `portal`, `escrow`, `locker`, `positionManager`, `router`, `laneExecutor`, `quoteRegistry`, `quote`, `buyTaxBps`, `sellTaxBps`.
- **Hook state and views:**
  - `poolId`, `token`, `quoteIsToken0`, `launchedAt`, `dividendShareBps`, `snipeListBound`, `snipeListed`;
  - `checkpoint()` → (openTick, refTick, tickBlock, launchBlock);
  - `bondTickLive()` → (tick, refreshedAt), `bondTickForPrice(price)`, `bonded()`.
- **Hook entry points:** `bindSnipeList(address[])` (§5 step 7), `bindBond(int24)` (§5 step 10), `refreshBond()` (interface name, P0).
- **Events:** `PoolBound`, `SnipeListBound(count)`, `BondBound(bondTick, bondMcapUsd, dividendShareBps, usdQuote)`, `BondLevelUpdated(bondTick, quoteUsdPrice)`. `FeeBooked` and `Bonded` are the spec's.
- **Errors:** `NotPoolManager`, `NotPortal`, `HookAddressNotValid`, `TaxOutOfBounds`, `ZeroAddress`, `AlreadyBound`, `NotBound`, `WrongPool`, `PoolShapeRejected`, `QuoteNotInPair`, `AmountOverflow`, `BondMcapOutOfRange`, `OutsideLiquidity(sender, msgSender)`. `PartialFill`, `InvalidAmount` and `ExactOutputInSnipeWindow` keep Portal 8's names.
- **Libraries:**
  - `ArgusV6FeeMath` (`PIPS`, `MAX_HOOK_DELTA`, `pipBounds`, `quoteFeeFromGross`, `quoteFeeFromNet`, `HookDeltaOverflow`);
  - `ArgusV6SwapCases` (`Shape`, `Accounting`, `classify`, `prepare`, `complete(…, checkFill)`);
  - `ArgusV6SwapHandshake` (`PendingSwap` + `checkFill`, `portalSwap`, `publicClass`, `snipeBps`; `PendingSwapExists`, `PendingSwapMissing`).
- **Type:** `TaxHookConfig`.
- **Test-only:**
  - `P1cBase`, `SwapHelper`, `DirectLocker`, `OutsideLp`, `PosmOutsider`, `GasGuzzler`;
  - the harnesses `ArgusV6TaxHookNoRef` and `ArgusV6TaxHookNoCheckpoint`;
  - `P1cFixtureSelfTest`.

## 8. Spec questions not resolved (with R-IDs)

1. **Q-C1 (R-HOOK-4, R-HOOK-7): is a snipe-listed origin "SURCHARGE-ONLY" forever, or only while the surcharge is live?**
   - **Built:** forever from `launchBlock + 1`. Its swaps never refresh or latch the bond, even after second 3. In the launch block it is public.
   - The list is checked lazily, only when there is bond work to do, so it costs nothing on ordinary swaps.
   - The alternative is to treat it as public once the window has passed. That is a one-line change.
2. **Q-C2 (R-HOOK-6 v2.11, R-HOOK-3): the "dust floor" is built as "the dividend slice floors to 0".**
   - No accrual call happens below it. This removes P1b Q-B6 in every realistic case, because a retired carry is under one wei per ~2³⁸ eligible-cohort changes.
   - **One theoretical residue remains:** with `dividendShareBps = 10,000` (treasury 0 and dividends 100%), zero eligible supply, and a retired carry of at least 1 wei. Then `reclassified = slice + carry > fee`, the `min(…, fee)` cap applies, and receipts over-count by that carry.
   - Accept, or should the token cap how much retired carry one accrual drains?
3. **Q-C3 (R-MCAP-7, R-QR-7): the refresh reads `bondPriceUsd(quote, interval)`, exactly as written.**
   - When the swap lands exactly `interval` blocks after the shared price was stored, the price is still "at most `interval` old", so it is reused and the interval restarts. The level can then lag by up to two intervals.
   - `interval − 1` would cap the lag at one. **Built literally**, and documented by `test_R_MCAP_7_refreshAtExactBoundaryReusesSharedPrice`.
4. **Q-C4 (R-MCAP-7): "within 4× of the bond level".** Built as the block-opening tick being within 13,863 ticks (ln 4 / ln 1.0001) **below** the cached level, or at or past it. Confirm.
5. **Q-C5 (R-MCAP-7): `refreshBond()` refreshes only; it never latches, and it respects the interval.** The spec says "same rules, same cost", and a latch needs a public swap's block-opening tick. Confirm.
6. **Q-C6 (R-HOOK-8): the initial `refTick` write keys on `sender == portal` alone, as v2.5 says, so any Portal swap writes it, tagged or not.** The Portal (P1d) only swaps with `SEED` / `OPENING`, so the two readings agree in practice. Confirm.

## 9. Deviations

None. The builder choices are the names in §7 and Q-C1…Q-C6, each built as described.

## 10. Housekeeping

- **Nothing was deleted in any part of this session.**
  - **One file was overwritten instead of deleted:** `test/p1c/Smoke.t.sol` began as a throw-away smoke test of the fixture. Because the session's rule forbids deleting, it now holds a real fixture self-test (`P1cFixtureSelfTest`, §4.4). The filename is the only leftover; rename it in a later phase if wanted.
- **Scratch went under `$TMPDIR`:**
  - `p8src/`: the Portal 8 sources, read-only, from P1b;
  - `p1c-mut/`: backups, the mutant runner and its logs;
  - `p1c-ci.log`, `p1c-lints.txt`.
- **Test lint findings:** 25 lines in the new tests were annotated inline with `forge-lint: disable-next-line`, as P1a and P1b did.
- **No config changed:** no compiler or lint setting, and `foundry.toml` is unchanged.
- `contracts-ark/` and `portal8-baseline/` were not touched. `arc-chain`, `portal9/main` and `portal9/p0-scaffold` were not touched. Nothing was pushed.

## 11. P1c fixes (v2.12)

- **Date:** 2026-10-02. **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.12_2026-10-02.md` (v2.12, 155,961 bytes, SHA-256 `62c317e2…b11372272`), copied unchanged (`cmp` identical); v2.11 kept. Its Appendix A v2.12 entry answers §8's six questions.
- **Branch:** `portal9/p1c-hook`, on `de9a428d`. One commit. Nothing pushed. **Preflight:** no `index.lock` anywhere under the common git dir; `git status` clean.

### 11.1 What changed

| Q | v2.12 answer | Code | Test |
|---|---|---|---|
| **Q-C1** (R-HOOK-4, R-HOOK-7) | A snipe-listed origin is SURCHARGE-ONLY only while the 3-second surcharge window is live; after it, it is an ordinary public trader | **Changed.** `_prepare` now marks a listed origin `surchargeOnly` in the same branch that waives its surcharge (`snipeBps != 0`, i.e. elapsed < 3 s, and `block.number > launchBlock`), so `publicClass` is false only inside the window. The separate snipe check in `_bondCheck` is removed. One rule, one place | **New** `test_R_HOOK_4_snipeListedSurchargeOnlyOnlyWhileWindowLive`: both sides of the boundary **in the same block** (the block opens past the bond). Second 2: no surcharge, no refresh, no latch. Second 3: the same origin's swap latches (USD quote, both orderings) and refreshes the level (priced quote). The sniper line in `test_R_HOOK_7_latchPublicOnlyAtBlockOpeningTickPermanent` ran after the window, so it is removed there |
| **Q-C3** (R-MCAP-7, R-QR-7) | The refresh reads `bondPriceUsd(quote, interval − 1)` | **Changed** in `_refresh` (used by swaps and `refreshBond()`) | `test_R_MCAP_7_refreshAtExactBoundaryReusesSharedPrice` is **replaced** by `test_R_MCAP_7_refreshReusesSharedPriceOnlyWhileYoungerThanOneInterval`: at age = 1,200 the pool is re-read and the new price stored; at age = 1,199 a second launch on the same quote reuses it with **zero** reader calls |
| **Q-C2** (R-HOOK-6) | Dust floor = "the dividend slice floors to 0"; the one residue is accepted, bounded by `min(reclassified, fee)` | Unchanged (matches) | `test_R_HOOK_6_accrualReclassifiedAndNoDustAccrual` |
| **Q-C4** (R-MCAP-7) | "Within 4×" = opening tick within 13,863 ticks below the level, or at/past it | Unchanged (`BOND_NEAR_TICKS = 13,863`) | `test_R_MCAP_7_nearIntervalIs120Blocks` |
| **Q-C5** (R-MCAP-7) | `refreshBond()` refreshes only, never latches, respects the interval | Unchanged; the interface NatSpec now says so | `test_R_MCAP_7_refreshBondPublic` |
| **Q-C6** (R-HOOK-6/8) | The initial `refTick` write keys on `sender == portal` | Unchanged | `test_R_HOOK_8_initialValueAfterPortalSwaps` |

- **Not changed, noted:** the latch's **confirming** read still passes `maxAge = 120` (the near interval). v2.12 changes only the refresh's argument; R-MCAP-7's latch text ("refreshed first if it is older than the near-bond interval") is literally `maxAge = 120`. A one-character change if M wants the confirm on the same `− 1` rule.
- `currentSurchargeBps` needed no change: it already returns 0 after the window for everyone.

### 11.2 Checks

- **`make ci` green:** build `-D warnings`, the size gate, **182 tests** (181 − 1 replaced + 2 new), `check-reqs` 53 / 107 on-chain MUSTs (unchanged; the R-ID set and levels are identical in v2.12). Fork tests at Arc block **23,926,200**.
- **Size:** `ArgusV6TaxHook` **17,193 / 18,536** bytes (was 17,237 / 18,580): the duplicate snipe check is gone.
- **Mutants:** the 8 hook mutants re-run, plus 2 for the fixes. Both files were copied to `$TMPDIR/p1c-fix-mut/` first; after each mutant the file was restored from the copy and **verified `cmp`-identical**; both were `cmp`-identical at the end.

| Mutant | Killed by |
|---|---|
| H1 the fee rounds down | 6 |
| H2 reference write order | 2 |
| H3 accrual on a dust slice | 1 |
| H4 exempt classes may latch | 2 (now also the new Q-C1 test) |
| H5 no confirming mcap check | 1 |
| H6 the gate ignores `msgSender()` | 2 (fork) |
| H7 the surcharge is uncapped | 6 |
| H8 latch on the current tick | 6 (now also the new Q-C1 test) |
| **H9** a listed origin never latches (the pre-v2.12 rule) | 1 (`snipeListedSurchargeOnlyOnlyWhileWindowLive`) |
| **H10** refresh `maxAge = interval` (the pre-v2.12 rule) | 1 (`refreshReusesSharedPriceOnlyWhileYoungerThanOneInterval`) |

- **Shared-file changes:** `docs/portal9/README.md` (spec pointer → v2.12, v2.11 history row, check-reqs ordering note, this report's row); `docs/portal9/REQUIREMENTS.md` (the Source line → v2.12; notes on R-HOOK-4, R-HOOK-6, R-HOOK-7, R-HOOK-8, R-MCAP-7). `src/types/ArgusV6Types.sol` untouched.
- **New names:** none in `src/`. Tests: `test_R_HOOK_4_snipeListedSurchargeOnlyOnlyWhileWindowLive`, `test_R_MCAP_7_refreshReusesSharedPriceOnlyWhileYoungerThanOneInterval`, helper `_openTickNow`.
- **Deviations:** none. Nothing deleted; scratch under `$TMPDIR` (`p1c-fix-mut/`, `p1c-fix-ci.log`).
