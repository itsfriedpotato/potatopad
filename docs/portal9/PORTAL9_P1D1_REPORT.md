# Portal 9: Phase 1d part 1 report (factories, Portal, the launch flow)

- **Date:** 2026-10-02. **Run:** R7, Part B.
- **Spec:** `docs/portal9/ARGUS_PORTAL9_PRD_FINAL_v2.12_2026-10-02.md` (v2.12, 155,961 bytes, SHA-256 `62c317e2…b11372272`).
- **Branch:** `portal9/p1d-portal`, created from `3415c5a2` (the Part A commit on `portal9/p1c-hook`, "P1c fixes (v2.12)"). One commit. Nothing pushed.
- **Hard rules:** no deploys, no broadcasts, no keys. RPC use was read-only forks. Nothing was deleted. Scratch went under `$TMPDIR`.
- **Scope:** `ArgusV6TokenFactory`, `ArgusV6PartsFactory`, `ArgusV6HookFactory` (R-FAC-1…3), and `ArgusV6Portal` (R-POR-1…12, §5 steps 0–13) through plain `launch(p)`.
  - `launchWithPermit` (R-POR-13) is **not** built. It is run R8.
  - **Real contracts:** P1a (LineControl, QuoteRegistry, readers, FeeRouter), P1b (token, escrow, locker), P1c (hook).
  - **Mocks** (`test/p1d/mocks/P1dMocks.sol`): CreatorRegistry (kept to `IArgusV6CreatorRegistry` exactly as it is on this branch, plus a `portal()` getter), TakeoverDesk, IdentityClaims, lane executor. The lock vault is the existing `MockLockVault`.

## 1. Summary

- **`make ci` is green:**
  - `forge build -D warnings`;
  - the size gate: every `src/` contract is under 24,000 bytes;
  - **208 tests** (182 + 26 new: 23 unit, 3 Arc fork);
  - `check-reqs`.
- **Coverage:** **71 / 107** on-chain MUSTs, up from 53. The 18 new: R-POR-1…12, R-FAC-1…3, R-MCAP-1, R-MCAP-2, R-MCAP-5, R-MCAP-6 (R-MCAP-6 already had the hook side). **The only P1 MUST still uncited is R-POR-13** (R8).
- **Fork block:** Arc mainnet **23,926,200** (the P1a–P1c pin). Real PoolManager `0x8366…0951` and PositionManager `0x6049…f82b`. EURC is priced from Arc's real pools (Aero Lite TWAP + v4 cross-check). USDC uses the P1b precompile mocks.
- **Sizes:**
  - Portal **23,552** bytes runtime, a margin of **448**. This is with the default compiler settings, which are unchanged.
  - Written straight, the Portal was **26,613** bytes. **No candidate compiler setting alone brings that under 24,000** (§5.2).
  - So its pure launch maths moved to a linked public library, `ArgusV6LaunchMath`. Portal 8 did the same with `ArgusV4Curve`.
  - The PartsFactory is the next-tightest: 22,866 bytes, a margin of 1,134.
- **Launch gas, mining excluded:**
  - typical launch: **11,573,141** in unit tests, **11.44–11.60M** on the fork;
  - worst case this phase allows (25 snipe entries, a 10-leg split, an opening buy): **12,827,590**, over the §9.2 target of ≤ 12M (Q-D7).
- **Mutation-checked:** 12 Portal / factory / launch-math mutants, all killed. The sources were restored and verified `cmp`-identical (§4.5).
- **Deviations:** none from a requirement.
  - **One addition not in §4.1's inventory:** the deployed library `ArgusV6LaunchMath`, which R-POR-12 forced (Q-D8).
- **Spec questions:** 12 (§8).

## 2. What was built

### 2.1 Files

| File | What |
|---|---|
| `src/ArgusV6Portal.sol` | The Portal (singleton) |
| `src/factories/ArgusV6TokenFactory.sol` | CREATE2 token, Portal-only |
| `src/factories/ArgusV6PartsFactory.sol` | CREATE2 escrow + locker, Portal-only |
| `src/factories/ArgusV6HookFactory.sol` | CREATE2 hook, Portal-only |
| `src/base/ArgusV6FactoryBase.sol` | The shared deployer-only one-shot `setPortal`, Portal-only guard, and CREATE2 with the PORTAL-11 refusal |
| `src/libraries/ArgusV6LaunchMath.sol` | `anchorTicks` (§5 step 7b) and `seedRange` (step 8). Public, so it is linked and out of the Portal's runtime |
| `src/interfaces/IArgusV6Portal.sol` | The P1d surface; `PortalWiring`; `launchWithPermit` moved to `IArgusV6PortalPermit` (R8) |
| `src/interfaces/IArgusV6Factories.sol` | The factories' full surface (it was a P0 placeholder) |
| `test/p1d/…` | `P1dBase.sol`, `ArgusV6PortalWiring.t.sol`, `ArgusV6Portal.t.sol`, `Scratch.t.sol` (fixture self-test, see §9), `fork/ArgusV6P1dFork.t.sol`, `mocks/P1dMocks.sol` |

### 2.2 Requirements

| R-ID | How |
|---|---|
| R-POR-1 | No owner and no admin function. The entry points are `launch`, the PoolManager's `unlockCallback` (only inside `launch`, while its transient reentrancy lock is held), and the deployer's one-shot `wire`. Nothing is held after a launch. LineControl and QuoteRegistry values are snapshotted into the launch's contracts. |
| R-POR-2 | `LaunchParams` unchanged: no `totalSupply`, no `payoutAsset`, no base fee. |
| R-POR-3 | Steps 0, 0b, 1, 2 and 3 run in §5's order. Then, **still before any deploy**, come step 5's `HookMismatch` (the hook address is predicted) and step 11's `SeedTooExpensive` (the seed is known from the step-1 price). After the deploys only step 12 (`BundleCrossedTheBond`, then `Slippage`) and internal-consistency errors remain (Q-D5). |
| R-POR-4 | `termsHash` exactly as written: `PORTAL_VERSION`, `treasuryBps`, `launchFee`, quote, decimals, `priceSourceHash`, `minCrankRaw`, `START_MCAP_USD`, `BOND_MCAP_USD`, `basketCompositionHash` (0, since no BASKET can be admitted before P2b), `SEED_USD_CENTS`, both taxes, `alloc`. `previewTerms` returns `(hash, seedAmountNow, treasuryBps, launchFee, priceUsed)`. The seed and the ticks are not hashed. |
| R-POR-5 | The opening buy is `OPENING` with one recipient. It refuses if the post-swap tick is at or past the bond tick (`BundleCrossedTheBond`), then if `out < minTokensOut` (`Slippage`). There is no size cap. |
| R-POR-6 | The seed is `ceil($0.01 × SEED_USD_CENTS × 10^dec / price)`, at least 1. For a $1 quote that is exactly `10^dec / 100`: 10,000 on USDC. It is pulled from `msg.sender` by `transferFrom` straight into the PoolManager, never as native value, swapped as `SEED`, and its tokens go to dEaD. |
| R-POR-7 | The seed and opening-buy swaps carry `hookData = SEED / OPENING`. The hook honours them only from the Portal (P1c). |
| R-POR-8 | `isReserved(token, addr)` covers every class §6.1 lists. **v2.12:** the predicted token, hook, escrow and locker are written into the launch record **before step 3 validates anything**, so the CreatorRegistry's `bind` at step 9 gets the right answer for the in-flight launch. Price readers come from the registry's new `isPriceReader` (Q-D12). Baskets: Q-D2. |
| R-POR-9 | `Launched` carries all 19 fields. Its 16 non-indexed fields are encoded from an all-static struct and emitted with `log4`, because the legacy pipeline runs out of stack; the ABI encoding is identical, and a test decodes it. `payoutHash = keccak256(abi.encode(p.payout))`, which equals the hash of `configOf` (v2.12). `identityKey` comes from the registry's `identityKeyOf`. `OpeningBuy` and `SeedBurned` are emitted too. |
| R-POR-10 | `predictToken`, `predictEscrow`, `hookInitCodeHash(creator, partsSalt, quote, buyTaxBps, sellTaxBps)`, `launches`, `isPortal9Launch`, `launchCount`, `tokenAt`. |
| R-POR-11 | `wire(PortalWiring)`: deployer-only, once. It cross-checks `portal()` on the three factories, the lane executor, the CreatorRegistry and the TakeoverDesk, and the PartsFactory's `laneExecutor()`, `poolManager()` and `positionManager()`. `launch` refuses `LaunchesPaused` until it has passed (Q-D3). |
| R-POR-12 | 23,552 bytes (§5). Also a test on the deployed instances. |
| R-FAC-1 | `setPortal` is deployer-only and one-shot (`PortalSet`). Every `deploy*` is Portal-only. |
| R-FAC-2 | token salt `keccak256(abi.encode(portal, creator, tokenSalt))`; escrow salt `keccak256(abi.encode(portal, creator, partsSalt))`; locker salt `keccak256(abi.encode(portal, creator, partsSalt, "locker"))`; hook salt = the mined `hookSalt`, over init code that embeds the Portal, the predicted escrow and locker, and the PositionManager. Each factory refuses a target with code (`TargetHasCode`), and the Portal refuses first (`TokenSaltUsed` / `PartsSaltUsed` / `HookMismatch`). |
| R-FAC-3 | `tokenInitCodeHash(name, symbol)`, `escrowInitCodeHash()`, `lockerInitCodeHash()`, `hookInitCodeHash(TaxHookConfig)`, plus the Portal's per-launch `hookInitCodeHash(...)`. |
| R-MCAP-1 | `START_MCAP_USD = 2,500e18` and `BOND_MCAP_USD = 45,000e18` are constants with no setter. |
| R-MCAP-2 | `ArgusV6LaunchMath.anchorTicks`. **Start:** the sqrt price is rounded **up**, then the tick is snapped to 200 toward the bond, so the launch never opens below $2,500. **Bond:** rounded down and snapped toward the start, so the bond tick is at or below $45,000 (Q-D4). Both stay within one spacing. |
| R-MCAP-5 | No economics setter exists. The Safe's one lever, the price source, is in `termsHash`. |
| R-MCAP-6 | Tested for every TOKEN quote case. Baskets are P2b. |
| §5 step 0b / R-LC-5 | The launch fee in USDC (`0x3600`, a constant) goes from `msg.sender` straight to the FeeRouter. Failure: `LaunchFeeUnpaid`. Above `maxLaunchFee`: `LaunchFeeTooHigh`. Skipped when the fee is 0. |
| §5 steps 6–10 | **Exclusions:** PoolManager, PositionManager, escrow, locker, hook, lane executor, LockVault, TakeoverDesk, IdentityClaims and FeeRouter. The token excludes the Portal and dEaD itself. Then `bindHook`, `bindSnipeList` and `escrow.bind` with the `sharesHash` check (`SharesMismatch`). **The pool:** initialised at the start tick; the whole supply minted single-sided through the PositionManager to the locker (`msgSender() == portal`, which R-HOOK-12 allows). `SETTLE` comes from the PositionManager's own balance, so no approval is granted anywhere. The rounding dust is swept to dEaD (Q-D6). Then `locker.bindPosition`, `CreatorRegistry.bind(token, payout, msg.sender)`, and `hook.bindBond(tickBond)` with the dividend-share check (`SharesNotWired`). |
| §5 step 3, payout (§6.9, v2.12) | **WALLET:** non-zero, not reserved, no other field. **SPLIT:** 2–10 legs, bps > 0, sum 10,000, no duplicates, none reserved, no other field. **IDENTITY:** the provider on IdentityClaims' allowlist (`isProvider`, the P2a name), subject ≠ 0, no other field. |

### 2.3 Hook addresses (B2)

The tests mine `hookSalt` with a simple test-side miner, an assembly loop over a fixed 85-byte CREATE2 preimage. It runs until `CREATE2(hookFactory, salt, portal.hookInitCodeHash(...))` has low 14 bits exactly `0x28CC`. `test_B2_minedHookSaltCarries0x28CC` checks the deployed hook's bits, and that the next salt is refused with `HookMismatch`. Because the init code is fixed before mining (`partsSalt`), each try hashes only the preimage. The production miner is R8.

## 3. Tests

### 3.1 Unit: wiring and factories, `test/p1d/ArgusV6PortalWiring.t.sol` (7)

- `test_R_POR_11_wireCrossChecksAndLaunchesPausedUntilWired`:
  - while unwired, `launch` refuses `LaunchesPaused`;
  - `NotDeployer`; `ZeroAddress` for each of the 8 required slots;
  - `WiringMismatch(x)` for each of the 6 counterparts, and for the PartsFactory's lane executor, PoolManager and PositionManager;
  - a correct wiring emits `Wired`; a second call reverts `AlreadyWired`.
- `test_R_POR_1_noAdminNothingHeldSnapshotsOnly`: no `owner()`; `unlockCallback` outside `launch` refuses; no token, quote or USDC is held after a launch; LineControl and registry changes leave the escrow's snapshot unchanged.
- `test_R_FAC_1_factoriesPortalOnlyOneShot`.
- `test_R_FAC_2_R_FAC_3_targetsFoldPortalAndCreator`:
  - every formula from first principles;
  - another creator gives four different targets;
  - the launch lands on the predictions;
  - the hook's immutables equal its init code;
  - the token reads its Portal from the factory.
- `test_B2_minedHookSaltCarries0x28CC`.
- `test_R_FAC_2_alreadyDeployedTargetRefused`: salt reuse, and squatted code at each of the four predicted addresses, refused by the Portal; each factory's own `TargetHasCode`.
- `test_R_POR_12_deployedSizesUnderGate`.

### 3.2 Unit: the launch flow, `test/p1d/ArgusV6Portal.t.sol` (15)

- **`test_R_POR_2_R_POR_9_R_POR_10_fullLaunchEveryQuoteBothOrderings`:** 8 launches: USDC with quote as currency0 and as currency1, and 6/8/18-decimal quotes in both orderings. Each one checks:
  - every `Launched` field;
  - the record and the listing;
  - all 12 exclusions and every bind;
  - the bond bound at the anchored tick;
  - the PositionManager NFT is owned by the locker;
  - pool + dEaD + opening buy = 1e27 tokens;
  - creator of record = `msg.sender`;
  - the Portal holds nothing.
- **`test_R_POR_3_everyRefusalInStatedOrder`:** one launch that breaks **every** check is fixed one check at a time, and 25 refusals appear in §5's order:
  - step 0: `LaunchesPaused`, `LaunchExpired`;
  - step 0b: `LaunchFeeTooHigh`, `LaunchFeeUnpaid`;
  - step 1: `QuoteNotAdmitted`, `QuoteRevoked`, `DecimalsMismatch`, `PriceUnavailable`;
  - step 2: `TermsChanged(expected, actual)`;
  - step 3: `TaxOutOfBounds`, `AllocationSum`, `DividendShareNotExact`, `NameTooLong`, `SymbolTooLong`, `SymbolIsQuoteSymbol`, `SnipeListTooLong`, `DuplicateSnipe`, `ReservedAddress` (snipe), `PayoutFieldOfOtherMode`, `ReservedAddress` (payee), `ReservedAddress` (opening-buy recipient), `TokenSaltUsed`, `PartsSaltUsed`;
  - step 5: `HookMismatch`;
  - step 11: `SeedTooExpensive`.

  `vm.expectCall(…, 0)` on all three factories proves none of these refusals deployed anything.
- `test_R_POR_3_payoutModesAndStrayFields`:
  - every stray-field case in each mode;
  - WALLET zero; SPLIT 1 or 11 legs, a zero bps, a bad sum, a duplicate, a reserved leg; IDENTITY with an unlisted provider or a zero subject;
  - then WALLET, SPLIT ×2, SPLIT ×10 and IDENTITY launches, each with `payoutHash == hash(configOf)`, and the IDENTITY key = `keccak256(abi.encode("argus.v6.identity", provider, subject))`.
- `test_R_POR_3_symbolExactBytesOnly`: "USDC" and "QT" are refused; "usdc", "USDC.e" and "QT " launch; a 64-byte name and a 16-byte symbol launch.
- `test_R_POR_4_R_MCAP_5_termsHashCoversEverySnapshot`:
  - the formula from first principles;
  - a price move leaves the hash unchanged but changes the seed;
  - `treasuryBps`, `launchFee`, re-pointed price pools, `minCrankRaw`, a tax and the allocation each give `TermsChanged(expected, actual)`.
- `test_R_POR_5_R_MCAP_6_openingBuyNeverCrossesTheBond`, both orderings: a $10,000 opening buy crosses (and the bond refusal precedes `Slippage`); `minTokensOut = out + 1` gives `Slippage`; `= out` launches; `OpeningBuy` is exact.
- `test_R_POR_6_oneCentSeedEveryQuote`: 7 quote cases × 3 prices ($2, $0.37, $61,234.5). The seed is exact; `maxSeedQuote = seed − 1` refuses, `= seed` launches; exactly the seed leaves `msg.sender`; `SeedBurned` is emitted and the tokens are at dEaD.
- `test_R_POR_7_seedExemptOpeningTaxedNoSurcharge`: the SEED swap books nothing; OPENING books exactly `ceil(7%)` with surcharge 0 in second 0.
- `test_R_POR_8_isReservedEveryClassAndInFlight`:
  - 24 reserved classes;
  - a payee and a quote are not reserved;
  - the registry's recorded in-flight answers;
  - each of the in-flight launch's four predicted addresses is refused as a snipe entry, a payee and an opening-buy recipient.
- `test_R_LC_5_launchFeeToRouter`: 5 USDC to the router. On USDC one approval covers the fee, the seed and the opening buy; on another quote the fee needs its own USDC approval (`LaunchFeeUnpaid` without it); `LaunchFeeTooHigh`.
- `test_plainLaunchPullsOnlyFromMsgSender`:
  - a wallet with a standing approval cannot be launched for by anyone else;
  - the stranger's launch pulls from the stranger and fails `SeedFailed`;
  - funded, the stranger is its own creator of record;
  - an unfunded opening buy fails `OpeningBuyUnpaid`.
- `test_R_HOOK_2b_feeBoundsAndExactTaxThroughThePortal`:
  - `feeBounds()` returns (100, 1,000) from `ArgusV6Fees`;
  - 99 and 1,001 bps on either leg are refused;
  - 1%/1% and 10%/10% launches in both orderings: `totalFeeBps`, and after the window a buy and a sell each pay exactly `ceil(tax × gross)`.
- `test_R_MCAP_1_R_MCAP_2_R_MCAP_6_usdStartAndBondEveryQuote`: 8 quote cases × 3 prices ($2, $0.0042, $97,310):
  - start mcap ≥ $2,500 and ≤ $2,500 × 1.02031;
  - bond-tick mcap ≤ $45,000 and ≥ $45,000 × 0.98019;
  - both ticks on the 200 spacing.
- `test_R_POR_10_listingBounds`, `test_launchGas`.

### 3.3 Fixture self-test, `test/p1d/Scratch.t.sol` (1)

`P1dFixtureSelfTest.test_fixture_launchesOnEveryQuote`.

### 3.4 Arc fork, `test/p1d/fork/ArgusV6P1dFork.t.sol` (3), block **23,926,200**

- **`test_fork_fullLaunch_USDC`**, both orderings: a 2 USDC launch fee to the router; seed exactly 10,000; a 250 USDC opening buy; the whole supply in the locker's position on Arc's PositionManager; the start and bond anchored. The first public buy in second 0 pays the surcharge; after 3 s a buy pays exactly 3% and a sell exactly 5% of the gross.
- **`test_fork_fullLaunch_EURC`**, both orderings: the same, priced from Arc's real pools.
  - **EURC price used: $1.125575077889346482.**
  - Seed: 8,885 raw (0.008885 EURC, i.e. $0.0100006).
  - Start mcap **$2,526.56**, bond-tick mcap **$44,111.24**.
  - On USDC: $2,530.86 and $44,186.29.
- **`test_fork_squattedCreate2TargetRefused`:** code placed at the predicted token, escrow, locker or hook is refused by the Portal; the PartsFactory's own `TargetHasCode`.

### 3.5 `check-reqs`

- **71 / 107** on-chain MUSTs cited.
- Still uncited in P1: **R-POR-13** only, which is R8. The tests deliberately do not cite it: the plain-launch test proves only the plain-`launch` half.

### 3.6 Mutation check (Portal, factories, launch maths)

- **Method:** `src/ArgusV6Portal.sol`, `src/factories/ArgusV6TokenFactory.sol` and `src/libraries/ArgusV6LaunchMath.sol` were copied to `$TMPDIR/p1d-mut/` first. Each mutant ran `test/p1d/**`, unit and fork, and the file was restored from the copy (in a `finally`). **Each restore was verified `cmp`-identical**, and all three files were `cmp`-identical at the end.

| Mutant | Killed by |
|---|---|
| D1: the in-flight parts are not recorded before step 3 (v2.12) | 10 |
| D2: WALLET stray fields are allowed (v2.12) | 2 |
| D3: the opening buy may cross the bond | 1 |
| D4: the seed rounds down | 2 (incl. the EURC fork) |
| D5: `minCrankRaw` is missing from `termsHash` | 1 |
| D6: `wire` skips the lane-executor cross-check | 1 |
| D7: the snipe list is not checked for reserved addresses | 2 |
| D8: the start tick may open below $2,500 | 3 (incl. both fork launches) |
| D9: the token salt omits the creator | 1 |
| D10: price readers are not reserved | 1 |
| D11: there is no pre-deploy seed bound | 2 |
| D12: `unlockCallback` accepts any caller | 1 |

## 4. Launch gas (§9.2: target ≤ 12M; Portal 8 was 7.85–10.34M)

| Launch | Gas |
|---|---|
| Typical (WALLET, no snipe list, an opening buy), unit | **11,573,141** |
| Same, Arc fork (USDC / EURC, both orderings) | 11,443,089 – 11,602,484 |
| Worst case allowed (25 snipes, a 10-leg split, an opening buy), unit | **12,827,590** |

- Most of it is code deposit for four new contracts: about 45 KB of runtime at 200 gas per byte, roughly 9M gas.
- The worst case adds about 1.25M: 35 `isReserved` checks, the registry's own 10 checks, and 25 snipe-list `SSTORE`s.
- Q-D7.

## 5. Sizes (runtime / initcode, bytes; settings unchanged: 0.8.26, cancun, 200 runs, no via-IR, CBOR kept)

### 5.1 This build

| Contract | Runtime | Initcode | Margin to 24,000 |
|---|---|---|---|
| **`ArgusV6Portal`** | **23,552** | 24,309 | **448** |
| `ArgusV6PartsFactory` (holds the escrow and locker init codes) | 22,866 | 23,253 | 1,134 |
| `ArgusV6HookFactory` (holds the hook's init code) | 20,045 | 20,217 | 3,955 |
| `ArgusV6TokenFactory` (holds the token's init code) | 11,355 | 11,527 | 12,645 |
| `ArgusV6LaunchMath` (linked library) | 3,993 | 4,045 | 20,007 |
| `ArgusV6TaxHook` | 17,193 | 18,536 | 6,807 |
| `ArgusV6Escrow` | 15,087 | 15,383 | 8,913 |
| `ArgusV6QuoteRegistry` (+`isPriceReader`) | 12,043 | 12,325 | 11,957 |
| `ArgusV6Token` | 7,408 | 9,738 | 16,592 |
| `ArgusV6Locker` | 5,240 | 5,559 | 18,760 |

### 5.2 Why the library, and the options for R8

These were measured in a scratch copy (`$TMPDIR/sizeprobe`, `FOUNDRY_PROFILE` = `r1` / `ir` / `ir1`). **`foundry.toml` is unchanged** and no profile was added to it.

| Portal variant | 200 runs (default) | 1 run | via-IR, 200 | via-IR, 1 |
|---|---|---|---|---|
| Written straight (maths inline) | **26,613** | 26,226 | 24,652 | 24,630 |
| As built (maths in `ArgusV6LaunchMath`) | **23,552** | 23,301 | **20,697** | 20,690 |

- **No compiler setting alone fits the straight Portal**, so the code had to split. Measured weights inline: TickMath, FullMath, sqrt and LiquidityAmounts together about 2.4–3.1 KB; `wire` 1.8 KB; `isReserved` 1.3 KB; `unlockCallback` 1.6 KB.
- **R8 adds `launchWithPermit`** (the EIP-3009 call, the launch digest, the Permit2 witness), likely 1.5–3 KB, against a margin of 448. The options:
  1. **via-IR** (any run count): the Portal drops to about 20.7 KB, a margin of about 3.3 KB. Every contract's bytecode changes, so P1c's gas measurements (E1e) and the frozen-settings record (§10 step 5) would need redoing. It is a line-wide decision.
  2. **Keep the legacy pipeline and move more pure code into `ArgusV6LaunchMath`:** the launch digest, the EIP-3009 / Permit2 calldata building, the `Launched` encoding.
  3. **Move `isReserved`'s registry part into the QuoteRegistry** (one `isReservedQuoteSide(addr)` call).
- PartsFactory (1,134 margin): any escrow growth over about 1.1 KB breaks it. If that happens, split it into an `EscrowFactory` and a `LockerFactory`; the spec names one PartsFactory, so that would need a spec change.

## 6. New names (all P1d builder names; `PORTAL9_P1D1_REPORT.md` lists them per the v2.9 header)

- **Portal:**
  - `PortalWiring` (struct, in `IArgusV6Portal.sol`), `wire`, `wired`, `Wired(PortalWiring)`, `deployer`, `IArgusV6PortalPermit` (holds `launchWithPermit` until R8);
  - constants `PORTAL_VERSION = 9`, `TICK_SPACING`, `USDC`, `PERMIT2`, `DEAD`;
  - immutables `poolManager`, `positionManager`, `universalRouter`, `lineControl`, `quoteRegistry`, `feeRouter`.
- **Portal errors:**
  - step 3: `TaxOutOfBounds(buy, sell)`, `AllocationSum(sum)`, `DividendShareNotExact`, `NameTooLong`, `SymbolTooLong`, `SymbolIsQuoteSymbol`, `SnipeListTooLong(length)`, `DuplicateSnipe(origin)`, `ReservedAddress(addr)`, `PayoutFieldOfOtherMode`, `BadSplitLength(legs)`, `ZeroBps(leg)`, `BpsSumNot10000(sum)`, `DuplicatePayee(payee)`, `ProviderNotAllowed(provider)`, `ZeroSubject`, `ZeroAddress`, `PartsSaltUsed`;
  - also `OpeningBuyUnpaid`, `NotPoolManager`;
  - wiring: `NotDeployer`, `AlreadyWired`, `WiringMismatch(counterpart)`.
  - The payout names match P2a's registry names, so the selectors are the same.
- **Portal views:** `hookInitCodeHash(creator, partsSalt, quote, buyTaxBps, sellTaxBps)`.
- **Factories:**
  - `IArgusV6FactoryWiring` (`deployer`, `portal`, `setPortal`, `PortalSet`, `NotDeployer`, `PortalAlreadySet`, `NotPortal`, `ZeroAddress`, `TargetHasCode(target)`);
  - `tokenInitCodeHash`, `predictToken`;
  - `poolManager`, `positionManager`, `escrowInitCodeHash`, `lockerInitCodeHash`, `predictEscrow`, `predictLocker`;
  - `hookInitCodeHash(TaxHookConfig)`, `predictHook`;
  - `deployHook(bytes32, TaxHookConfig)` (P0 had `bytes initArgs`).
- **Base / library:** `ArgusV6FactoryBase`; `ArgusV6LaunchMath` (`anchorTicks`, `seedRange`, `PriceUnavailable`).
- **Elsewhere:**
  - QuoteRegistry: `isPriceReader(address)`;
  - hook interface: `dividendShareBps()` declared (the variable already existed);
  - IdentityClaims interface: `isProvider(bytes32)` (P2a's name, byte-identical, §7).
- **Test-only:** `P1dBase`, `P1dTrader`, `P1dForkTrader`, `MockP1dCreatorRegistry` (+`inFlightReserved`, `setPortal`), `MockP1dTakeoverDesk`, `MockP1dLaneExecutor`, `MockP1dIdentityClaims`, `P1dFixtureSelfTest`, `_mineHookSalt`.

## 7. Shared-file and cross-window changes, line by line

| File | Change |
|---|---|
| `src/types/ArgusV6Types.sol` | **None.** `PortalWiring` lives in `IArgusV6Portal.sol` |
| `docs/portal9/README.md` | +1 row: `PORTAL9_P1D1_REPORT.md` |
| `docs/portal9/REQUIREMENTS.md` | The notes column only, on this run's rows: R-POR-1…13, R-FAC-1, R-FAC-2, R-FAC-3, R-MCAP-1, R-MCAP-2, R-MCAP-5, R-MCAP-6 (20 rows). No level, status or phase changed |
| `src/interfaces/IArgusV6IdentityClaims.sol` | +4 lines: `isProvider(bytes32)`, **byte-identical to P2a's addition at the same spot** (applied from `git diff …portal9/p2a-creator-registry`; `git diff portal9/p2a-creator-registry -- <file>` is empty), so the later merge is clean. Needed for §5 step 3's IDENTITY check |
| `src/interfaces/IArgusV6Portal.sol` | **An existing declaration changed:** `launchWithPermit` moved out of `IArgusV6Portal` into a new `IArgusV6PortalPermit` in the same file (R8 builds it). Everything else is additions. The P2a registry uses only `isReserved`, which is unchanged |
| `src/interfaces/IArgusV6Factories.sol` | Rewritten from the P0 placeholder: `deployHook(bytes32, bytes)` → `deployHook(bytes32, TaxHookConfig)`. Nothing implemented it before |
| `src/interfaces/IArgusV6QuoteRegistry.sol`, `src/ArgusV6QuoteRegistry.sol` | +`isPriceReader` (P1a contract, R-POR-8) |
| `src/interfaces/IArgusV6TaxHook.sol` | +`dividendShareBps()` view declaration (P1c contract; the public variable already existed) |
| CreatorRegistry / TakeoverDesk sources and interfaces | **Untouched** |

## 8. Spec questions not resolved (with R-IDs)

1. **Q-D1 (§10 step 2, R-POR-11, R-FAC-1): the deployer address.** Deploys go through the canonical CREATE2 deployer `0x4e59…956c`, so `msg.sender` at construction is that contract and not the deploy key, and a `deployer = msg.sender` setter could never be called.
   - **Built:** the Portal and the factories take `deployer` as an explicit constructor argument.
   - **Cross-window:** P2a's `ArgusV6CreatorRegistry` uses `deployer = msg.sender`. Under §10 its `wire` is uncallable. Flag it to the P2 window.
2. **Q-D2 (R-POR-8, P2b): "every basket", the BasketFactory and the Zap.**
   - **Built:** the BasketFactory and the Zap are wiring slots, which may be zero until P2b. A basket is reserved when the registry has it admitted as `BASKET`.
   - The Portal is immutable, so the rule must be final before deploy. Should the BasketFactory expose `isBasket(addr)` (every basket it created, admitted or not) for the Portal to call? That would be an interface addition in P2b.
3. **Q-D3 (R-POR-11): the cross-check set.**
   - **Built:** `portal()` on the three factories, the lane executor, the CreatorRegistry and the TakeoverDesk; the PartsFactory's executor, PoolManager and PositionManager.
   - **Not built:** IdentityClaims (its P3 surface is unknown), the registry's `takeoverDesk()` / `identityClaims()`, the vault.
   - Confirm. The real P2, P3 and P4 contracts must expose `portal()`.
4. **Q-D4 (R-MCAP-2): the bond tick's rounding.**
   - **Built:** at or **below** $45,000, rounding toward the start, so "at or past the bond" (R-POR-5, the hook's pre-filter) is never late. Portal 8's `alignToSpacing` rounded to the **nearest** spacing.
   - Effect: an opening buy is refused up to one spacing (about 2%) before the true $45,000. Confirm.
5. **Q-D5 (R-POR-3): refusal order.** "Follows §5" and "before any deploy where possible" are read together. Steps 0–3 run in order, then step 5's `HookMismatch` and step 11's `SeedTooExpensive` before any deploy. This keeps every caller-reachable refusal in §5's relative order. Confirm.
6. **Q-D6 (§5 step 8): the liquidity-rounding dust.** The 1B supply's few wei that `getLiquidityFor*` cannot place are swept to dEaD in the same `modifyLiquidities` call. The alternative is leaving them in the locker. Confirm.
7. **Q-D7 (§9.2): launch gas.** The worst case this phase allows is 12.83M, over the 12M target; the typical launch is 11.57M. Accept the worst case, cap the snipe list or split size, or ask for gas work? Code deposit of the four per-launch contracts is the floor.
8. **Q-D8 (R-POR-12, §4.1): `ArgusV6LaunchMath` is a new deployed library**, linked into the Portal, with no owner and no state. It is not in §4.1's inventory. It is required to meet R-POR-12 under the frozen settings (§5.2). R8 decides whether via-IR folds it back in. It needs the canonical CREATE2 deploy, a §10 position (before the Portal), Etherscan library linking, and an audit-scope entry.
9. **Q-D9 (R-MCAP-7, Part A): the latch's confirming read.** It still uses `maxAge = 120` (R-MCAP-7: "refreshed first if it is older than the near-bond interval"). v2.12 changed only the refresh to `interval − 1`. Should the confirm use `119` too?
10. **Q-D10 (R-POR-8): scope of a launch's parts.** `isReserved(token, addr)` reserves launch A's hook, escrow and locker only when `token = A`. So A's escrow is a valid payee of launch B. Should every Portal 9 launch's parts be reserved line-wide? That would need a reverse lookup (`partOf[addr]`).
11. **Q-D11 (§5 step 3): "the lane executor is wired for funded lanes".** No separate check exists: `launch` refuses until `wire` has passed, and `wire` refuses a zero executor, so the check cannot fail and would be dead code. Confirm.
12. **Q-D12 (R-POR-8): "every registered price reader".** Built as `QuoteRegistry.isPriceReader`, set at `setPriceReader` and **never cleared**, because pools snapshot their reader. Confirm.

## 9. Deviations

- **None from a requirement.**
- **Builder choices:** listed in §6 and Q-D1 to Q-D12.
- `ArgusV6LaunchMath` is an addition, not a deviation (Q-D8).
- The opening-buy recipient is checked only when `openingBuyQuote != 0`.

## 10. Housekeeping

- **Nothing was deleted.**
  - `test/p1d/Scratch.t.sol` began as a smoke test. The no-delete rule means it now holds the real fixture self-test, `P1dFixtureSelfTest`. Rename it later if wanted.
- **Scratch under `$TMPDIR`:**
  - `p8src-p1d/`: Portal 8's curve, Portal and factory sources, read-only;
  - `sizeprobe/`: profile measurements;
  - `p1d-mut/`: backups, the runner and its logs;
  - `p1d-ci.log`, `p1c-fix-ci.log`, `ic.patch`.
- `foundry.toml` is unchanged. `contracts-ark/`, `portal8-baseline/` and `~/Desktop/Agent Mac/argus-portal9-w2` were not touched. Nothing was pushed.
- Test lint findings were annotated inline (`forge-lint: disable-next-line`), as in earlier phases. One `src/` annotation: `block-timestamp` on the launch deadline.
