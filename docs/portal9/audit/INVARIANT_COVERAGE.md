# Invariant coverage, I-1 to I-18 (R15a)

**R16a update (2026-10-03), on `portal9/p5-full-line` (the full line).** R14's 18 system invariants, one per §9.1 ID, now
run on the all-real full-line fixture (§5 below), so **every one of I-1…I-18 has a Foundry invariant**. The gap list of
§1–§4 is R15a's, measured before the merge, and is kept as written; §5 gives the recount. Recounted here with the same
`grep -E 'function (test|invariant|statefulFuzz)'` over `contracts-portal9/test/**/*.sol`: **561 test functions in 51
files** (`make ci` 463 + `make ci-fork` 98, both green); **38 `invariant_*` functions in 7 suites** (6 files; was 20 in
5); **8 fuzz tests** (was 7: R15b added `testFuzz_HOOK11_zeroTreasuryFullDividendRetiredCarry`), and
`testFuzz_I_12_perGroupLevels` is back at the default runs (512; `ci` 5,000; it was 64 / 512).

Cross-check for W2's R14 invariant work. Branch `portal9/audit-prep`, measured 2026-10-03. Invariant text: spec v2.17
§9.1, whose header says "each is a Foundry invariant or fuzz test". §6.14 was also read for I-12 and I-18.

**Headline.** 8 of the 18 invariants have **neither a Foundry invariant nor a fuzz test** on any branch: I-1, I-2, I-9, I-13,
I-15, I-16, I-17, I-18. Of the other 10, I-12 and I-14 exist only on unmerged branches (p4c, p2b). I-7, the invariant in
bold in §9.1, rests on structure plus one indirect unit test. §3 below lists the tests that would close each gap.

**Population.** 517 test functions (`test*`, `testFuzz*`, `invariant*`) found by `grep -E 'function (test|invariant|statefulFuzz)'`
over `contracts-portal9/test/**/*.sol`:
- `origin/portal9/main` (f6e56e65): 378 in 35 files;
- `portal9/p4c-bucket-split` (f69791a2): 99 in the 7 files main lacks;
- `portal9/p2b-baskets` (f9b47bd8): 40 in the 5 files main lacks.

Two shared files differ from main on those branches: p4c's `test/integration/fork/ArgusV6IntegrationFork.t.sol` and p2b's
`test/p1a/ArgusV6QuoteRegistry.t.sol`. Main's copies were used. `portal9/p3-identity-claims` and `portal9/p5-full-line`
have the same tests as main. Every test source was read (file header NatSpec, bodies, handlers, every `invariant_*` and
every fuzz function).

Labels: **INV** = a Foundry `invariant_*` function; **FUZZ** = a test with fuzzed parameters; **UNIT** = a deterministic
test (including table or loop sweeps); **FORK** = an Arc fork test (block 23,926,200). Paths are under `contracts-portal9/test/`.
Refs are written `main:`, `p4c:`, `p2b-baskets:`.

## 0. Harness facts

**Fuzz and invariant configuration**
- `contracts-portal9/foundry.toml` on all three refs has `[profile.default.fuzz] runs = 512` and `[profile.ci.fuzz] runs = 5000`.
- It has **no `[invariant]` section on any ref.** Invariant suites therefore run on Foundry defaults (runs 256, depth 500, fail_on_revert false) unless the test sets its own config.
- Per-test config found:
  - `ArgusV6IdentityClaimsInvariantTest` sets `invariant.runs = 128`, `invariant.depth = 200` and `fail-on-revert = true` at contract level.
  - Every `invariant_*` in the Escrow, CreatorRegistry (both contracts) and TakeoverDesk suites sets `fail-on-revert = true`. They keep the default runs and depth.
  - `ArgusV6BasketInvariantTest` (p2b-baskets) sets nothing, so it runs at the defaults with fail_on_revert false.
  - `testFuzz_I_12_perGroupLevels` (p4c) sets `default.fuzz.runs = 64` and `ci.fuzz.runs = 512`. This **lowers** the 512 default to 64 runs for the only I-12 fuzz.
  - No `[profile.ci.invariant]` exists, so CI does not run invariants any deeper.

**Population counts**
- Total fuzz tests: 7 (all three refs).
  - main: `testFuzz_R_LC_2_treasuryBps`, `testFuzz_R_FR_2_I5_legAccounting`, `testFuzz_R_TOK_2_noTransferTax`
  - p2b-baskets: `testFuzz_R_BSK_1_mintRoundsUpRedeemRoundsDown`
  - p4c: `testFuzz_I_12_perGroupLevels`, `testFuzz_R_EX_2_chargeIsInverseOfAllowance`, `testFuzz_R_EX_2_chargeCoversQuote`
- Total `invariant_*` functions: 20, in 5 suites.

**Invariant handler contracts**

| Handler (file, ref) | Actions it fuzzes | Real or mocked | Invariants |
|---|---|---|---|
| `P1bHandler` (`test/p1b/ArgusV6EscrowInvariant.t.sol`, main) | `book` (fee + surcharge via the MockTaxHook), `buy`, `move`, `sellToPool`, `claimDividends` (pull/push), `claimLeg`, `pushTreasury`, `draw`, `refund` (MockLaneExecutor), `donate`, `cto` (≤3, MockTakeoverDesk), `recover` (MockCreatorRegistry) | Real token and escrow. Hook, desk, registry and executor are mocks. One launch, one 6-decimal quote, a 3-leg SPLIT, no blocklisted leg. | `invariant_R_ESC_1_identityAndSurplus`, `invariant_I_3_escrowSolvent`, `invariant_I_4_drawsWithinEntitlement`, `invariant_R_TOK_3_ledgerConserves` |
| `P2aHandler` (`test/p2a/ArgusV6CreatorRegistryInvariant.t.sol`, main) | `book`, `warp`, `recover`, `requestChange` (+approve), `cto` (MockDeskP2a), `heartbeat`, `claimSelf`, `claimKeeper`, `claimByCreatorOfRecord`, `claimClosedByOldPayee`, `recoverClosed` | Real registry and escrow. Mock hook and desk. | `invariant_R_CR_6_payeeSetEqualsCurrentConfig`, `invariant_R_CR_7_lastActiveOnlyOnListedEvents`, `invariant_R_CR_1b_creatorOfRecordFollowsTheRules` |
| `P2aIdentityHandler` (same file) | `book`, `warp`, `migrate`, `reassign`, `claimCurrent`, `claimOld`, `markOtherKey` | Real registry. MockIdentityP2a. | `invariant_R_CR_7_identityLastActiveOnlyOnListedEvents`, `invariant_R_CR_1b_identityCreatorOfRecord`, `invariant_R_CR_6_identityKeyAndEmptyPayeeSet` |
| `P2bHandler` (`test/p2b/ArgusV6TakeoverDeskInvariant.t.sol`, main) | `applyFor` (one USDC-blocklisted applicant), `approve` (called when R-CTO-4 allows it, else must revert), `resolveAndApprove`, `reject`, `rejectAll`, `expire`, `recover` (registry cancelAll), `heartbeat`, `withdraw`, `withdrawRouterFees`, `setParams`, `warp`. Each action is state-diff recorded. | Real desk, registry and escrow. Two launches. | `invariant_R_CTO_5_holdingsEqualOpenDepositsPlusPullBalances`, `invariant_R_CTO_5_refundsInFull`, `invariant_R_CTO_1_writeSurface`, `invariant_R_CTO_4_approveExactlyWhenAllowed` |
| `P3Handler` (`test/p3/ArgusV6IdentityClaimsInvariant.t.sol`, main) | `book`, `claim` (real 2-of-3 signatures), `reassign`, `migrate`, `remap`, `cto`, `sweep`, `warp`, all through `targetSelector` | Real IdentityClaims, registry, desk and 4 escrows. Mock hooks. | `invariant_R_ID_4_noDoubleClaim`, `invariant_R_ID_8_carryOwedToExactlyOneLiveKey`, `invariant_R_ID_4_carryConservation`, `invariant_R_ID_3_noncesSequential` |
| `BasketHandler` (`test/p2b/ArgusV6BasketInvariant.t.sol`, **p2b-baskets**) | `mint`, `redeem`, `transfer` | One 3-constituent basket (6/8/18 decimals). No Zap, no factory. | `invariant_R_BSK_1_backing`, `invariant_R_BSK_1_supplyIsMintsMinusRedeems` |

**No invariant handler exists** for the tax hook (swaps), the FeeRouter, the Portal, the factories, LineControl, the lane executor, the Zap, or the hook's bond/oracle path. Everything about swaps, cranks and attacks (I-1, I-2, I-12, I-15 to I-18) is UNIT, FORK or one fuzz.

## 1. Per-invariant map

### I-1: the trader pays exactly `ceil(legTax × gross)` (+ the surcharge in the window), in 4 shapes × 2 orderings × 6/8/18 decimals

| Test | Type | Clauses |
|---|---|---|
| main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_2b_exactTaxAllShapesOrderingsDecimals | UNIT | All 4 shapes × 2 orderings × 6/8/18 decimals × taxes {1/1, 10/10, 1/10}. Exact `ceil` per leg. Out of window. One fixed gross per shape. |
| main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_5_R_HOOK_10_surchargeSchedule | UNIT | The surcharge part: the schedule 9900/618/19/0, the cap and the floor. 8-decimal quote only, both orderings, 1/10 tax. |
| main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_11_partialFillDustAndExactOutInWindow | UNIT | Partial fills and exact-out in the window |
| main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_4_fullClass, ::test_R_HOOK_4_surchargeOnlyClassAndHookDataFromPortalOnly | UNIT | Which callers pay tax and/or surcharge |
| main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_1_lpFeeZeroOneCallbackCarriesFee | UNIT | No LP fee on top |
| main:p1d/ArgusV6Portal.t.sol::test_R_HOOK_2b_feeBoundsAndExactTaxThroughThePortal | UNIT | Exact tax on a Portal-launched pool |
| main:p1c/fork/ArgusV6P1cFork.t.sol::test_fork_feeBookingAccrualRouterSplit_{EURC,USDC}, ::test_fork_surchargeWindow_{EURC,USDC} | FORK | Real quotes |

**Gaps**
- **No FUZZ and no INV.** The gross is one hand-picked value per shape (`1000·unit+7`, `1e25+3`, `unit+3`, balance/3), and only 3 tax pairs are tested. No fuzz over gross, tax pair (99..1000 bps), pool price or liquidity.
- Surcharge exactness is checked at one decimal count (8) and one tax pair. The surcharge is not crossed with 6/18 decimals or with the 4 shapes.

### I-2: no swap reverts because of fee delivery (blocklisted escrow or router, empty PoolManager float)

| Test | Type | Clauses |
|---|---|---|
| main:p1c/ArgusV6TaxHook.t.sol::test_I_2_blocklistedEscrowAndRouterNeverRevertSwaps | UNIT | Escrow and router both blocklisted, both orderings, buy and sell, in and out of the window. 6-decimal quote, 5/5 tax. |
| main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_3_R_HOOK_9_bookedByMintNeverTake | UNIT | The fee is a 6909 mint, never a take or transfer. This is the structural reason I-2 holds. |
| main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_4_fullClass | UNIT | Escrow and router code etched away mid-test (`vm.etch` at L317-323), swaps still settle |

**Gaps**
- **The "empty PoolManager float" clause has no test.** A grep for float/empty/drain in the p1c and p1b tests returns nothing relevant.
- UNIT only. No fuzz over recipient state × shape × ordering, and no invariant handler that swaps.

### I-3: escrow solvency (ERC-20 + 6909 ≥ Σ owed lanes + `rawLiability`); the R-ESC-1 identity within flooring dust

| Test | Type | Clauses |
|---|---|---|
| main:p1b/ArgusV6EscrowInvariant.t.sol::invariant_I_3_escrowSolvent | INV | The solvency inequality with every owed term: treasury, pool forfeit, dividend surplus, creator undrawn, 3 lane budgets, rawLiability |
| main:p1b/ArgusV6EscrowInvariant.t.sol::invariant_R_ESC_1_identityAndSurplus | INV | The R-ESC-1 identity. Asserted **exactly** (surplus == donations), which is stronger than "≤ dust". |
| main:p1b/ArgusV6EscrowInvariant.t.sol::invariant_R_TOK_3_ledgerConserves | INV | The token-ledger side of rawLiability; pending sums to the liability within 6 wei |
| main:p3/ArgusV6IdentityClaimsInvariant.t.sol::invariant_R_ID_4_carryConservation | INV | The creator lane on identity launches (4 real escrows) |
| main:p1b/ArgusV6Escrow.t.sol::test_R_ESC_1_receiptsBalanceDerivedWithReclassified, ::test_R_ESC_1_claimCoverageMismatch, ::test_R_ESC_2_*, ::test_R_ESC_9_* | UNIT | Identity pieces, the shortfall redeem, donations |
| main:p3/ArgusV6IdentityClaimsIntegration.t.sol::test_int_carryConservationAcrossFlows | UNIT | Carry across flows |
| main:p1b/fork/ArgusV6P1bFork.t.sol::test_fork_E3b_*, ::test_fork_R_ESC_2_* | FORK | Burn-then-take and the locked path |

**Gaps**
- The escrow handler books fees through **`MockTaxHook`**, not the real hook, and draws through `MockLaneExecutor`. The real executor's draw/refund (p4c) is never under an invariant.
- The escrow invariant does not exercise IdentityClaims payouts or the emergency sweep. The P3 invariant covers the creator lane only and does not re-assert the full solvency inequality.
- The escrow invariant has one quote (6 decimals) and runs at default runs and depth (256/500).

### I-4: Σ creator-leg draws ≤ creator entitlement; no leg failure changes another leg's entitlement

| Test | Type | Clauses |
|---|---|---|
| main:p1b/ArgusV6EscrowInvariant.t.sol::invariant_I_4_drawsWithinEntitlement | INV | Σ creator draws + identity carry ≤ accrued. Per-leg via `legOwed` (it would underflow on an over-draw). Also every executor lane's drawn ≤ accrued, and the dividend lane. |
| main:p1b/ArgusV6Escrow.t.sol::test_G4_blockedLegBlocksOnlyItself | UNIT | The second clause: a blocklisted payee's own claim reverts, the others are untouched, and the blocked leg's entitlement is intact |
| main:p1b/ArgusV6Escrow.t.sol::test_R_ESC_4_splitLegs, ::test_R_ESC_5_recoveryPerLegNoNewEpoch, ::test_R_ESC_5_recoverClosedLeg | UNIT | Per-leg accounting under recovery |
| main:p2a/ArgusV6CreatorRegistryEscrow.t.sol::test_int_R_CR_3_recoveryMovesTheLegsUndrawn | UNIT | Undrawn follows the recovery |

**Gap**
- The "no leg failure changes another leg's entitlement" clause is UNIT only. `P1bHandler` never makes a leg fail: there is no blocklisting action and the quote is a plain MockERC20D. Adding a blocklist quote and a `blockLeg` action, with a ghost of the other legs' `legOwed`, would close it.

### I-5: router: Σ withdrawn per leg ≤ Σ distributed × leg share; one leg's failure never blocks the other

| Test | Type | Clauses |
|---|---|---|
| main:p1a/ArgusV6FeeRouter.t.sol::testFuzz_R_FR_2_I5_legAccounting | FUZZ | The first clause: 6 receipts, fuzzed ratios and withdrawals; withdrawn + pending == distributed share per leg; allocated == Σ pending ≤ balance. One ERC-20 quote. |
| main:p1a/ArgusV6FeeRouter.t.sol::test_R_FR_2_legsIndependent | UNIT | The second clause: BUYBACK blocklisted, TEAM still withdraws; owed survives |
| main:p1a/ArgusV6FeeRouter.t.sol::test_R_FR_2_distributeSplits, ::test_R_FR_1_receives6909AndRedeems, ::test_R_FR_4_eventsAndPending | UNIT | Split arithmetic, 6909 receipts |
| p2b-baskets:p2b/ArgusV6FeeRouterBaskets.t.sol::test_R_BSK_6_blockedWalletStallsOnlyItsConstituent, ::test_R_BSK_6_failedRedeemStallsOnlyThatBasket | UNIT | Leg and basket isolation for basket quotes |
| main:p1a/fork/ArgusV6PricingFork.t.sol::test_fork_R_FR_2_redeemOnArcPoolManager | FORK | |

**Gaps**
- The leg-failure clause is not fuzzed: the fuzz never blocklists a leg.
- The fuzz uses one token and no 6909 receipts.
- There is no stateful handler (receipts in 6909 + ERC-20, multiple tokens, set-wallet changes).

### I-6: only the §7 powers can change a creator stream; the desk's and IdentityClaims' write surfaces are exactly as specified

| Test | Type | Clauses |
|---|---|---|
| main:p2b/ArgusV6TakeoverDeskInvariant.t.sol::invariant_R_CTO_1_writeSurface | INV | The desk's write surface: state-diff recording over random sequences, only `ctoApply` + token/USDC transfer/transferFrom |
| main:p2b/ArgusV6TakeoverDesk.t.sol::test_R_CTO_1_writeSurface | UNIT | The same, every entry point once |
| main:p2a/ArgusV6CreatorRegistryInvariant.t.sol::invariant_R_CR_6_payeeSetEqualsCurrentConfig, ::invariant_R_CR_1b_creatorOfRecordFollowsTheRules, ::invariant_R_CR_6_identityKeyAndEmptyPayeeSet, ::invariant_R_CR_1b_identityCreatorOfRecord | INV | The stream equals the config set by the allowed actions. The handler only calls **authorised** paths. |
| main:p2a/ArgusV6CreatorRegistry.t.sol::test_R_CR_2_noCreatorCallablePayoutChange | UNIT | No creator-callable change (selectors absent) |
| main:p2a/ArgusV6CreatorRegistry.t.sol::test_R_CR_7_markActiveEscrowOnly, NotIdentityClaims reverts (L617, 655, 813), NotSafe reverts | UNIT | Auth on the registry mutators |
| main:p1b/ArgusV6Escrow.t.sol::test_R_ESC_5_emergencySweepAndIdentityAuth | UNIT | IdentityClaims-only sweep and payIdentity |
| main:p3/ArgusV6IdentityClaims.t.sol::test_R_ID_7_reassignRules, ::test_R_ID_8_migrateRules, ::test_R_ID_9_emergencySweep (NotSafe reverts) | UNIT | Safe-only IdentityClaims powers |
| main:integration/ArgusV6IntegrationWiring.t.sol::test_R_POR_11_* | UNIT | Real cross-wiring |

**Gaps**
- **IdentityClaims' write surface has no state-diff check**, neither unit nor invariant. Only the desk has one.
- No invariant drives **unauthorised** callers (random sender × every registry/escrow mutator) and asserts the config is unchanged. Both registry handlers only make legitimate calls, so the "only §7 powers" clause is proven by unit auth tests, not by fuzzing.
- The registry invariant uses `MockDeskP2a` and `MockIdentityP2a`, not the real contracts.

### I-7: accrual never depends on the desk, IdentityClaims, the router's destinations, or any payout recipient

| Test | Type | Clauses |
|---|---|---|
| main:p1b/ArgusV6Token.t.sol::test_R_HOOK_6_onlyHookAccrues | UNIT | Only the bound hook accrues |
| main:p1b/ArgusV6Token.t.sol::test_R_HOOK_6_accrualSaturatesNeverReverts | UNIT | Accrual never reverts |
| main:p1c/ArgusV6TaxHook.t.sol::test_I_2_blocklistedEscrowAndRouterNeverRevertSwaps | UNIT | Indirect: booking survives a blocklisted router/escrow |
| main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_6_accrualReclassifiedAndNoDustAccrual | UNIT | Accrual path |
| main:p1b/ArgusV6EscrowInvariant.t.sol::invariant_R_TOK_3_ledgerConserves | INV | Indirect: the ledger conserves while (mock) CTO/recover run |

**Gaps (the largest relative gap)**
- No test makes the **desk, IdentityClaims, the router's BUYBACK/TEAM wallets or a creator payee** revert, run out of gas or be etched away, and then asserts that a swap still accrues the same amounts.
- No `vm.expectCall(desk|ic|registry, …, 0)` on the swap path.
- The headline invariant in bold in §9.1 rests on structure plus one indirect unit test. It needs an INV in which a swap handler runs alongside desk/IC/router actions that are made to fail.

### I-8: the token's exclusion set changes only in the launch tx and via `markPool`

| Test | Type | Clauses |
|---|---|---|
| main:p1b/ArgusV6Token.t.sol::test_R_TOK_4_exclusionsFrozenAfterBind | UNIT | Written by the Portal in the launch tx, frozen by the bind |
| main:p1b/ArgusV6Token.t.sol::test_R_TOK_6_bindOneShotPortalOnly | UNIT | One-shot, Portal-only bind |
| main:p1b/ArgusV6Token.t.sol::test_R_TOK_5_markPoolAllFourKinds, ::test_R_TOK_5_markPoolRefusals | UNIT | The markPool path and its refusals |
| main:p1b/ArgusV6EscrowInvariant.t.sol::invariant_R_TOK_3_ledgerConserves | INV (partial) | `eligibleSupply == Σ actor balances` over random transfers, buys and sells. It implies no actor was excluded or included and nothing else became eligible, but `markPool` is never in the handler. |

**Gap**
- No invariant whose handler includes `markPool`, Portal transfers and random callers attempting exclusion changes, with a ghost of the exclusion set. The INV is only implicit.

### I-9: every CREATE2 target folds in the Portal and the caller; salts can't be reused; the factories are Portal-only

| Test | Type | Clauses |
|---|---|---|
| main:p1d/ArgusV6PortalWiring.t.sol::test_R_FAC_2_R_FAC_3_targetsFoldPortalAndCreator | UNIT | Fold-in for token, escrow, locker and hook; another creator gives other addresses; init-code hashes |
| main:p1d/ArgusV6PortalWiring.t.sol::test_R_FAC_2_alreadyDeployedTargetRefused | UNIT | Salt reuse and squatting refused (Portal and each factory) |
| main:p1d/ArgusV6PortalWiring.t.sol::test_R_FAC_1_factoriesPortalOnlyOneShot | UNIT | Portal-only factories |
| main:p1d/ArgusV6PortalWiring.t.sol::test_B2_minedHookSaltCarries0x28EC, ::test_B2_offlineMinerMatchesPortalAndLaunches | UNIT | Hook salt |
| main:p1d/fork/ArgusV6P1dFork.t.sol::test_fork_squattedCreate2TargetRefused, ::test_fork_offlineMinedSaltsLaunch_wrongBitsRefused | FORK | |
| main:p2a/ArgusV6CreatorRegistry.t.sol / p2b/ArgusV6TakeoverDesk.t.sol / p3/ArgusV6IdentityClaims.t.sol::test_QD1_deployerArgThroughCreate2Factory | UNIT | Singleton deployer argument (adjacent) |

**Gaps**
- UNIT and FORK only. No fuzz over (creator, tokenSalt, partsSalt) asserting that predicted == deployed and that a differing creator or Portal gives a differing address.
- The basket factory's CREATE2 (p2b-baskets) has no fold-in test that I found.

### I-10: identity claims: pays only the signed recipient, only what's owed, in the same tx; needs `threshold` distinct signers; no nonce replay; a paused signer set pays nothing

| Test | Type | Clauses |
|---|---|---|
| main:p3/ArgusV6IdentityClaimsInvariant.t.sol::invariant_R_ID_4_noDoubleClaim | INV | Exactly what is owed, paid in the same tx; recipients receive exactly the claimed sums |
| main:p3/ArgusV6IdentityClaimsInvariant.t.sol::invariant_R_ID_3_noncesSequential | INV | Nonce == successful claims (no skip, no reuse) |
| main:p3/ArgusV6IdentityClaimsInvariant.t.sol::invariant_R_ID_8_carryOwedToExactlyOneLiveKey, ::invariant_R_ID_4_carryConservation | INV | Owed balances belong to exactly one live key |
| main:p3/ArgusV6IdentityClaims.t.sol::test_R_ID_3_signatureRules, ::test_R_ID_3_malleableSignatureRefused, ::test_R_ID_3_nonceAndExpiry, ::test_R_ID_3_crossChainAndCrossContractReplay, ::test_R_ID_3_pauseAndSignerChanges, ::test_R_ID_4_claimPaysWholeBalanceToSignedRecipient, ::test_R_ID_4_otherIdentitysTokenPaysNothing, ::test_R_ID_4_* | UNIT | Threshold and distinct signers, malleability, replay, pause, signed recipient |
| main:p3/ArgusV6IdentityClaimsVectors.t.sol::test_R_ID_3_eip712Vectors | UNIT | Digest vectors |
| main:p3/fork/ArgusV6P3Fork.t.sol::test_fork_R_ID_4_claimThreeEscrowsOneUnlock_{EURC,USDC} | FORK | |

**Gaps**
- The handler only submits **valid** 2-of-3 claims. No fuzz or invariant action submits forged, duplicate-signer, below-threshold, replayed or wrong-recipient claims, or pauses the signer set, and then asserts nothing moved. "Needs threshold distinct signers", "nonce can't be replayed" (negative side) and "paused signer set pays nothing" are UNIT only.
- "Only the signed recipient" is asserted in aggregate (Σ to 3 recipients == Σ paid), not per claim.

### I-11: CTO (approve rules, lastActive sources, keeper claims, full refunds, expire availability, no revert of Safe actions)

| Test | Type | Clauses |
|---|---|---|
| main:p2b/ArgusV6TakeoverDeskInvariant.t.sol::invariant_R_CTO_4_approveExactlyWhenAllowed | INV | Approve succeeds iff 1 open application, minAge, not lapsed and the inactivity window has passed. **lastActive is moved in the handler only by heartbeat and recover**, so self-claim, identity claim and payout change are not exercised here. |
| main:p2b/ArgusV6TakeoverDeskInvariant.t.sol::invariant_R_CTO_5_refundsInFull, ::invariant_R_CTO_5_holdingsEqualOpenDepositsPlusPullBalances | INV | Deposits and fees returned in full as pull refunds for rejected, expired and cancelled applications |
| P2bHandler `expire` + `reject`/`rejectAll`/`approve` with a USDC-blocklisted applicant, fail-on-revert | INV (implicit) | `expire` is always callable after the lapse; a blocklisted applicant never reverts a Safe action |
| main:p2a/ArgusV6CreatorRegistryInvariant.t.sol::invariant_R_CR_7_lastActiveOnlyOnListedEvents (+ the identity variant) | INV | Keeper and old-payee claims never update lastActive; the listed events do |
| main:p2b/ArgusV6TakeoverDeskIntegration.t.sol::test_int_R_CTO_4_{selfClaimBlocks, zeroSelfClaimBlocks, heartbeatBlocks, creatorOfRecordClaimBlocks, identityClaimBlocks, heartbeatBySigBlocks, anySplitLegBlocks, payoutChangeBlocks, keeperAndOldPartiesNeverBlock, lapsedThenExpired, fullCto, contestedThenResolved, snapshotGovernsApproval, identityLaunch} | UNIT | Each lastActive source, one by one |
| main:p2b/ArgusV6TakeoverDesk.t.sol::test_R_CTO_4_*, ::test_R_CTO_5_*, ::test_R_CTO_6_noEarlyWithdrawal, ::test_R_CTO_5_blocklistedApplicantNeverBlocks, ::test_R_CTO_4_blocklistedRouterOrDeskNeverBlocksApprove | UNIT | Approve rules, refunds, blocklisted router or desk |
| main:p3/ArgusV6IdentityClaimsIntegration.t.sol::test_int_R_ID_4_identityClaimBlocksCto, ::test_int_R_ID_7_R_ID_8_writePathsCancelCto | UNIT | |
| main:integration/ArgusV6Integration.t.sol::test_e2e_ctoFull, ::test_e2e_ctoContested | UNIT | Real Portal |
| main:p1b/ArgusV6Escrow.t.sol::test_R_ESC_5_ctoClosesEpochOldStaysPullable | UNIT | |

**Gaps**
- The desk invariant's handler never performs a **self-claim, identity claim or approved payout change**, so "approve impossible within inactivityWindow" is fuzzed only against heartbeat and recovery. The other sources are UNIT only.
- The "except the approved burn" clause (the approved application's burn/return split, Q-P2B-5) has no INV ghost: `refundsInFull` covers only rejected, expired and cancelled applications.
- A blocklisted **router** during settlement is UNIT only. The handler blocklists only an applicant.

### I-12: lane executor (window bound, `bound`, MIN_FILL, minCrankRaw, skips, MAX_STEP, one crank per K, quiet pools)

All tests below are on **portal9/p4c-bucket-split**. None of them is on main.

| Test | Type | Clauses |
|---|---|---|
| p4c/ArgusV6P4cBucketSplit.t.sol::testFuzz_I_12_perGroupLevels | FUZZ (seed; **64 runs** by default, 512 in ci) | Σ charges ≤ CAP + CAP·h/1200 from the run's start. Σ cap_g ≤ CAP, level ≤ cap_g, charge ≤ own level. Random budgets (0, floor−1, floor, large), random entry points, gaps 0-199 blocks, 4 tax settings, both orderings. **6-decimal quote only.** |
| p4a/ArgusV6LaneExecutor.t.sol::test_I_12_meteredSpendBoundOverWindow | UNIT | The window bound, 150 cranks, 1/1 tax, BUY only |
| p4a/ArgusV6LaneExecutor.t.sol::testFuzz_R_EX_2_chargeIsInverseOfAllowance, ::testFuzz_R_EX_2_chargeCoversQuote | FUZZ | "Quote-metered": charge/allowance inverse and rounding, so no quote is spent unmetered |
| p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_2_sharedAnchorBoundsBothGroupsAfterDip (L740), ::test_R_EX_2_quietPoolCranksAtMoveFitAfterOneHour (L817), ::test_R_EX_2_dipCranksExecute | UNIT | "Each crank ends ≤ bound"; the anchor is `min_up(anchor, spot)` |
| p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_2_bucketSizedSweep40 | UNIT | Below MIN_FILL the crank skips BUCKET, never reverts |
| p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_2_subFloorGroupCountsZero, ::test_R_EX_2_subFloorNonEmptyGroupCountsZero; p4c::test_R_EX_2_subFloorGroupCutToZeroThenRefillsFromZero, ::test_R_EX_2_groupAtFloorCounts | UNIT | The minCrankRaw floor |
| p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_2_skipOrderEachFreeAndEmitted, ::test_R_EX_2_skipLeavesStateUnchanged; p4c::test_R_EX_2_zeroAllowanceSkipsBucketNeverReverts | UNIT | Skips never revert and change no state; RATE = one crank per group per K blocks |
| main:p1c/ArgusV6TaxHookRef.t.sol::test_R_HOOK_8_writeOrderAndClamp, ::test_R_HOOK_8_quietPoolConverges | UNIT | Reference moves ≤ MAX_STEP per block |
| p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_2_quietPoolCranksAtMoveFitAfterOneHour | UNIT | Quiet pools crank |
| p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_2_bucketRefillFractionalAndCapped, ::test_R_EX_2_groupFairnessBuyFirstStillLeavesLiquidity, ::test_R_EX_2_crankBothAllowancesFromStartLevel, ::test_R_EX_2_bucketFairShareThreshold, ::test_R_EX_2_minorityGroupExecutesAtFairShareOnePercent; p4c::test_R_EX_2_capGIsCapTimesShare, ::test_R_EX_2_shareShiftCutsNeverRaises | UNIT | Bucket mechanics behind the bound |
| p4b/fork/ArgusV6P4bAttacks.t.sol (28) and p4b/fork/ArgusV6P4bRatchet.t.sol (8) | FORK | The fixture (`P4bForkBase` L522-610) asserts on every crank: Σ charges ≤ CAP + CAP·h/1200, charge ≤ level, and the reference ≤ MAX_STEP per block (`_meterRef`). `test_fairness_*_quiet` covers quiet pools. |
| p4a/fork/ArgusV6P4aFork.t.sol::test_fork_bucketDrainsAndRefills_{EURC,USDC} | FORK | |
| integration/ArgusV6LaneExecutorIntegration.t.sol::test_e2e_skips_bothOrderings, ::test_e2e_sameBlockSharesTheAnchor_bothOrderings | UNIT | Real Portal |

**Gaps**
- **The window is "from the meter's start", never "any window of h blocks".** Both the fuzz and the fork fixture compare Σ since `start` with CAP + CAP·h/1200. A sliding-window check (min over window starts) is not asserted, and it is the stronger statement.
- "No crank executes below MIN_FILL_BPS of its full size" is only checked as "skips below the threshold". No test asserts `executed size ≥ MIN_FILL × full` on every executed crank.
- "Each crank ends ≤ bound" and "skips change no state" are not in the fuzz loop. They are UNIT at fixed states.
- "One executed crank per group per launch per K blocks" is not asserted in the fuzz, even though its gaps of 0-199 blocks allow same-block cranks. It is UNIT only (the RATE skip).
- The only I-12 fuzz runs 64 times by default, 6-decimal quote only. There is no stateful invariant handler that interleaves trades, income, cranks and time.
- Nothing is on main yet: p4c is unmerged, and W2 is mid-merge (see §3).

### I-13: the pause affects only `launch`

| Test | Type | Clauses |
|---|---|---|
| main:p1a/ArgusV6LineControl.t.sol::test_R_LC_1_pauseBySafeOrPauser, ::test_R_LC_1_pauseByOtherReverts, ::test_R_LC_1_unpauseSafeOnly, ::test_R_LC_1_setPauser | UNIT | Who can pause |
| main:p1d/ArgusV6Portal.t.sol::test_R_POR_3_everyRefusalInStatedOrder | UNIT | `launch` reverts `LaunchesPaused` (step 0) |
| main:p1d/ArgusV6PortalWiring.t.sol::test_R_POR_11_wireCrossChecksAndLaunchesPausedUntilWired; main:integration/ArgusV6IntegrationWiring.t.sol (L80-84) | UNIT | `launch` refused while paused |

**Gaps**
- **No test asserts the "only" half.** No test pauses and then shows that swaps, claims, dividends, cranks, desk actions, IdentityClaims claims and router withdrawals still succeed.
- It holds today only structurally: `launchesPaused()` is read in `src` solely at `ArgusV6Portal.sol:294`, on all three refs, by grep.
- No fuzz or invariant exists. A handler-level boolean "paused" toggled inside the existing Escrow, Desk and IC invariant handlers would cover it cheaply.

### I-14: basket always fully collateralised; mint/redeem exact and rounding against the user; the zap holds nothing after a tx

All tests below are on **portal9/p2b-baskets**. None of them is on main.

| Test | Type | Clauses |
|---|---|---|
| p2b/ArgusV6BasketInvariant.t.sol::invariant_R_BSK_1_backing | INV | Full collateral at all times (3 constituents, 6/8/18 decimals, odd unit amounts) |
| p2b/ArgusV6BasketInvariant.t.sol::invariant_R_BSK_1_supplyIsMintsMinusRedeems | INV | |
| p2b/ArgusV6Baskets.t.sol::testFuzz_R_BSK_1_mintRoundsUpRedeemRoundsDown | FUZZ | Exact mint and redeem, rounding against the user |
| p2b/ArgusV6Baskets.t.sol::test_R_BSK_1_dustRoundsAgainstTheUser, ::test_R_BSK_1_mintRefusesShortArrival (fee-on-transfer after creation), ::test_R_BSK_1_nonReentrant, ::test_R_BSK_1_zeroAmountAndRedeemMoreThanHeld | UNIT | |
| p2b/ArgusV6Zap.t.sol::test_R_BSK_5_noFeeSurface | UNIT | No standing allowances at rest (not balances after a tx) |
| p2b/fork/ArgusV6P2bFork.t.sol::test_fork_R_BSK_5_zapBuySellUsdcEurc (`_assertZapEmpty`), ::test_fork_R_BSK_5_zapSlippageBounds | FORK | The zap holds nothing after buy and sell |

**Gaps**
- **"The zap holds nothing after a tx" is FORK-only.** No unit, fuzz or invariant test exists.
- The basket invariant runs at default runs and depth, with fail_on_revert false and no transfer-fee/rogue constituent action.
- Everything here is unmerged (p2b-baskets).
- Merge hazard: `contracts-portal9/test/p2b/P2bBase.sol` and `test/p2b/mocks/P2bMocks.sol` exist on both main (the TakeoverDesk base, blob b3b5dc55) and p2b-baskets (the basket base, blob 0dd7b28d). Both declare `abstract contract P2bBase`, so the merge into the full line will conflict on these files.

### I-15: start mcap within one tick-spacing of `START_MCAP_USD` for every quote kind; the bond latch (fresh oracle read, block-opening price, never falsely, ≤ one refresh interval late); dead pools perform zero oracle reads

| Test | Type | Clauses |
|---|---|---|
| main:p1d/ArgusV6Portal.t.sol::test_R_MCAP_1_R_MCAP_2_R_MCAP_6_usdStartAndBondEveryQuote | UNIT | Start (and bond tick) within one tick-spacing; USDC both orderings, 6/8/18 decimals, 3 prices |
| main:p1d/ArgusV6Portal.t.sol::test_R_POR_6_oneCentSeedEveryQuote, ::test_R_POR_5_R_MCAP_6_openingBuyNeverCrossesTheBond | UNIT | |
| main:p1c/ArgusV6TaxHookBond.t.sol::test_R_HOOK_7_latchPublicOnlyAtBlockOpeningTickPermanent | UNIT | Block-opening tick, permanent latch; a USD quote makes 0 registry calls |
| main:p1c/ArgusV6TaxHookBond.t.sol::test_R_MCAP_7_confirmingReadPreventsFalseBond, ::test_R_MCAP_7_roundTripInOneBlockNeverLatches | UNIT | "Never falsely", the confirming fresh read |
| main:p1c/ArgusV6TaxHookBond.t.sol::test_R_MCAP_7_refreshIntervalsAndQuoteRiseBonds, ::test_R_MCAP_7_nearIntervalIs120Blocks, ::test_R_MCAP_7_latchConfirmMaxAgeIsIntervalMinusOne, ::test_R_MCAP_7_refreshReusesSharedPriceOnlyWhileYoungerThanOneInterval, ::test_R_MCAP_7_bondLevelMath | UNIT | Misses at most one refresh interval; level math |
| main:p1c/fork/ArgusV6P1cFork.t.sol::test_fork_bondLatchAgainstSharedBondPrice_EURC, ::test_fork_bondLatchNoOracle_USDC | FORK | |
| p2b-baskets:p2b/fork/ArgusV6P2bFork.t.sol::test_fork_R_MCAP_6_basketBonds; p2b-baskets:p2b/ArgusV6Baskets.t.sol::test_R_QR_7_basketBondComposed | FORK/UNIT | The BASKET quote kind |

**Gaps**
- **"Dead pools perform zero oracle reads" has no test.** No test leaves a priced-quote pool idle across intervals and asserts `expectCall(reader/registry, 0)`. The `expectCall(…, 0)` cases cover only USD quotes and an interval-not-due reuse.
- No FUZZ or INV: start mcap is checked at 3 fixed prices, and the latch at scripted sequences.
- The BASKET kind's start-mcap check is FORK-only and unmerged.

### I-16: no oracle failure (revert, bad data, gas) can revert a swap; it only skips the latch check

| Test | Type | Clauses |
|---|---|---|
| main:p1c/ArgusV6TaxHookBond.t.sol::test_R_MCAP_7_oracleFailureNeverRevertsSwap | UNIT | Revert, `ok=false`, zero price, malformed return, a reader that fails inside the registry, a gas-guzzling registry (bounded by BOND_READ_GAS). Level kept, interval not reset, recovery latches. Both orderings, 18 decimals. |
| main:p1a/ArgusV6QuoteRegistry.t.sol::test_R_QR_7_failedReadWritesNothing, ::test_R_QR_7_gasStarvedBondPathSkipsWithoutSideEffects, ::test_R_QR_3_gasStarvedCallerCannotForceFailedRead, ::test_R_QR_3_failedPoolsLeftOut, ::test_R_QR_3_gasCapPerPool | UNIT | Registry side |
| main:p1a/fork/ArgusV6PricingFork.t.sol::test_fork_R_QR_7_failedBondReadWritesNothing, ::test_fork_R_QR_7_gasStarvedBondPath, ::test_fork_R_QR_3_gasStarvedCallerCannotForceFailedRead, ::test_fork_R_QR_3_drainedAndLowCardinalityLeftOut | FORK | |
| p2b-baskets:p2b/ArgusV6Baskets.t.sol::test_R_QR_7_basketBondFailureKeepsProgress, ::test_R_BSK_3_anyFailureFails | UNIT | Basket quotes |

**Gap**
- UNIT and FORK only. There is no fuzz over failure mode × gas forwarded to the swap (caller gas-griefing the 63/64 rule at random gas limits) × shape × ordering.

### I-17: only the launch's own position can add liquidity to a Portal 9 pool

| Test | Type | Clauses |
|---|---|---|
| main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_12_gateLockerOnly | UNIT | A direct PoolManager add by an outsider is refused; the locker is allowed |
| main:p1c/fork/ArgusV6P1cFork.t.sol::test_fork_gateRefusesOutsideAllowsLocker_{EURC,USDC} | FORK | The PositionManager path |
| main:p1b/fork/ArgusV6P1bFork.t.sol::test_fork_R_LCK_1_addOnlyFromExecutorSamePosition, ::test_fork_R_LCK_1_noExitAndOutsideAddsRefused | FORK | Locker same-position, no exit |
| p4c:p4b/fork/ArgusV6P4bAttacks.t.sol::test_jit_gateOnRefusesEveryOutsideAdd | FORK | Under attack, PositionManager + direct, 4 tax settings |
| p4c:p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_4_liquiditySamePositionAllOrderingsDecimals; main:p1d/ArgusV6Portal.t.sol::test_R_POR_10_launchRecordPositionIdIsTheLockers | UNIT | The allowed paths (executor via locker, Portal at launch) |

**Gap**
- No fuzz over (caller, PositionManager tokenId, range, path) against the gate.
- The PositionManager path for an outsider is FORK-only. Unit tests cover only the direct PoolManager path (`test_R_HOOK_12_gateLockerOnly` notice: "the PositionManager path is a fork test").

### I-18: no sequence of trades, LP actions and cranks within one block yields an attacker profit at any allowed tax

All tests below are on **portal9/p4c-bucket-split**.

| Test | Type | Clauses |
|---|---|---|
| p4b/fork/ArgusV6P4bRatchet.t.sol::test_ratchetOneBlock_{1_1,2_2,10_10,1_10} | FORK (grid) | The ratchet in one block: dips {0, 500, 2000, 8000} × buys 0.5-5% Y × variants A/B/C (C = multi-lane in one `crank`) × both orderings; `assertLt(pnl, 0)` |
| p4b/fork/ArgusV6P4bRatchet.t.sol::test_ratchetMultiBlock_* | FORK | Across blocks (no profit before 1200 blocks); context, not I-18 itself |
| p4b/fork/ArgusV6P4bAttacks.t.sol::test_sandwichThirdPartySell | FORK | Third-party trades |
| p4b/fork/ArgusV6P4bAttacks.t.sol::test_jit_gateOnRefusesEveryOutsideAdd (+ `test_jit_gateOffDocumentsProfit_*`, which document only and assert nothing about profit) | FORK | JIT and LP actions |
| p4b/fork/ArgusV6P4bAttacks.t.sol::test_pumpAndHold_* | FORK | Multi-block context |

**Gaps**
- **FORK-grid only. No fuzz and no invariant.** "At any allowed tax" is tested at 4 tax pairs out of the 99..1000 × 99..1000 space.
- The one-block sequence space is a fixed grid of three scripted variants. No fuzzed sequence of {buy, sell, crankBuy, crankLiquidity, crank, (gated) add} in one block with a PnL assertion.
- All of it is on an unmerged branch, and the suite needs an RPC.
- `test_griefOneTick_expectedFail` is a known-failing liveness test (10/10 tax), wrapped so that it passes. It concerns I-12 liveness, not I-18 funds.

## 2. Summary table

| ID | INV | FUZZ | UNIT | FORK | Where | Biggest gap |
|---|---|---|---|---|---|---|
| I-1 | 0 | 0 | 7 | 4 | main | No fuzz at all; one gross per shape, 3 tax pairs; surcharge tested at 8 decimals only |
| I-2 | 0 | 0 | 3 | 0 | main | "Empty PoolManager float" untested; UNIT only |
| I-3 | 4 | 0 | ~8 | 4 | main | Invariant uses a mock hook and mock executor; the real executor is never under the invariant |
| I-4 | 1 | 0 | 5 | 0 | main | "Leg failure doesn't change other legs" UNIT only; the handler never fails a leg |
| I-5 | 0 | 1 | 5 (+2 baskets) | 1 | main (+p2b) | Leg-failure isolation not fuzzed; no 6909/multi-token handler |
| I-6 | 5 | 0 | ~9 | 0 | main | IdentityClaims write surface unchecked; no unauthorised-caller fuzz |
| I-7 | 1 (indirect) | 0 | 4 | 0 | main | Nothing makes the desk, IC, router wallets or payees fail while asserting accrual unchanged |
| I-8 | 1 (implicit) | 0 | 4 | 0 | main | `markPool` not in any handler; the exclusion set is not ghosted |
| I-9 | 0 | 0 | ~7 | 2 | main | UNIT only; no salt/creator fuzz; basket factory not covered |
| I-10 | 4 | 0 | ~14 | 2 | main | Negative cases (bad signatures, replay, pause) never fuzzed; the handler submits only valid claims |
| I-11 | 5 | 0 | ~30 | 0 | main | Desk invariant moves lastActive only via heartbeat/recover; the approved-burn split has no ghost |
| I-12 | 0 | 3 | ~25 | 38 | **p4c only** | Bound checked from the run start, not over any window; MIN_FILL executed size unasserted; fuzz at 64 runs |
| I-13 | 0 | 0 | ~6 | 0 | main | The "only launch" half is never tested; it is structural only |
| I-14 | 2 | 1 | 4 (+1 zap) | 2 | **p2b only** | "Zap holds nothing" FORK-only; the branch collides with main's `test/p2b/P2bBase.sol` |
| I-15 | 0 | 0 | ~11 | 3 | main (+p2b) | "Dead pools zero oracle reads" untested; no fuzz |
| I-16 | 0 | 0 | ~8 (+2) | 4 | main (+p2b) | No fuzz over failure mode × caller gas |
| I-17 | 0 | 0 | 3 | 4 (+1 p4c) | main (+p4c) | Outsider PositionManager path FORK-only; no fuzz |
| I-18 | 0 | 0 | 0 | ~13 | **p4c only** | Fork grid only (4 tax pairs, scripted variants); no fuzzed in-block sequence |

Counts marked ~ are tests I judged to assert part of the clause. Tests that only set up state are excluded.

**Against §9.1's "each is a Foundry invariant or fuzz test":**
- Met, at least in part, by I-3, I-4, I-5, I-6, I-10, I-11, I-12 and I-14, plus I-7 and I-8 indirectly.
- **Not met: I-1, I-2, I-9, I-13, I-15, I-16, I-17 and I-18 have neither an invariant nor a fuzz test.**

## 3. Branch state

- `portal9/p5-full-line` == `origin/portal9/main` == f6e56e65. `git log origin/portal9/main..portal9/p5-full-line` is empty, so there are no commits beyond main.
- **W2** (`/Users/slabz/Desktop/Agent Mac/argus-portal9-w2`, branch `portal9/p5-full-line`) is mid-merge.
  - MERGE_HEAD = f69791a2 = `portal9/p4c-bucket-split`.
  - It is staged with unresolved conflicts: `AA test/integration/IntegrationBase.sol`, `AA test/integration/fork/ArgusV6IntegrationFork.t.sol`, `UU docs/portal9/README.md` and `UU docs/portal9/REQUIREMENTS.md`.
  - The p4a/p4b/p4c tests, the executor source and the P4 reports are added.
  - `ArgusV6LaneExecutorIntegration.t.sol` is modified to inherit from a new `LaneIntegrationBase`.
  - There are no untracked files.
  - **No new invariant or fuzz work exists in W2 yet.** The only `invariant_*` functions there are the existing p1b/p2a/p2b/p3 ones, and no new `testFuzz_` or handler appears.
  - `p2b-baskets` is not part of this merge.
  - W2's `docs/portal9/REQUIREMENTS.md:133` states R-CTO-1 is "checked by state-diff recording in a unit test and an invariant".

## 4. Tests that would close the gaps (for R14 / R16)

Each line is written so it can be built as it stands. "Handler" means a Foundry invariant handler with `targetSelector`
and `fail_on_revert = true` unless stated. A shared `[invariant]` section in `foundry.toml` (e.g. runs 256, depth 200;
`ci`: runs 1,000, depth 500) should land first. Today there is none, and the per-test overrides disagree.

| ID | Test to add | Setup | Action | Assertion |
|---|---|---|---|---|
| I-1 | `testFuzz_I_1_exactTax(gross, buyBps, sellBps, shape, q0, dec, elapsed)` | `P1cBase` real hook; quote decimals ∈ {6, 8, 18}; both orderings | one swap of fuzzed shape (exact-in/out × buy/sell), gross ∈ [1, 1e30 scaled], taxes ∈ [100, 1,000], elapsed ∈ [0, 5] s | quote paid by the trader − pool-side amount == `ceil(leg × gross)` + `surcharge(elapsed)`; escrow 6909 + router 6909 deltas == that fee |
| I-2 | `test_I_2_emptyFloatNeverReverts` + a fuzz over recipient state | `P1cBase`; a fresh quote with **no** other v4 liquidity (PoolManager float = 0) | the first taxed buy at max size; then with escrow and router blocklisted or etched away, every shape | swap succeeds; `balanceOf(escrow, id)` rose by the fee (6909 mint) |
| I-3 | Extend `P1bHandler` with a **real-hook** swap action and the real executor's `draw`/`refund` (p4c) | merge p4c first; `P1bBase` + `LaneIntegrationBase` | interleave swaps, cranks, claims, pushes | the existing `invariant_I_3_escrowSolvent` unchanged |
| I-4 | `P1bHandler.blockLeg(i)` on a blocklist-capable quote | `ArcUsdc` blocklist mock | blocklist one SPLIT leg, keep booking and claiming | ghost: every other leg's `legOwed` equals its share of accrual, whatever the blocked leg did |
| I-5 | `FeeRouterHandler`: `receive6909`, `receiveErc20`, `distribute`, `withdraw(leg)`, `blockWallet(leg)`, `setWallets`, `setRatio` | 2 quotes (6 and 18 decimals) | random | per leg Σ withdrawn ≤ Σ distributed × share; blocking leg A never changes leg B's withdrawable |
| I-6 | `UnauthorisedCallerHandler`: a random `msg.sender` × every external mutator of CreatorRegistry, Escrow, IdentityClaims and TakeoverDesk | integration fixture | call with random args, expect a revert or no state change | `vm.record` / `accesses`: no storage write in any stream slot unless the sender is the §7 holder; add the IdentityClaims state-diff unit test that the desk already has |
| I-7 | `test_I_7_accrualIndependentOfDownstream` + a handler action that breaks downstream | integration fixture | etch revert / out-of-gas code into the desk, IdentityClaims, both router wallets and each payee; then swap | `vm.expectCall(desk|ic|registry|router, …, 0)` on the swap path; the token's `accrued` delta and the escrow's 6909 delta are identical to a control run with healthy downstreams |
| I-8 | `ExclusionHandler`: `markPool(randomFactoryPool)`, `markPool(nonPool)`, Portal transfers, random-sender calls to every token mutator | `P1bBase` | random | ghost exclusion set == the token's after every step; it changes only through an accepted `markPool` |
| I-9 | `testFuzz_I_9_create2FoldIn(creator, tokenSalt, partsSalt, hookSalt)` | `P1dBase` | predict, then launch; repeat with another creator and another Portal | predicted == deployed; a different creator or Portal gives a different address; a second use of the same salt reverts; add the BasketFactory fold-in test on the merged line |
| I-10 | Extend `P3Handler` with `claimForged`, `claimDuplicateSigner`, `claimBelowThreshold`, `claimReplay`, `claimWrongRecipient`, `pauseSigning` | `P3` fixture | random | ghost: no balance moved on any negative action; per claim, only the signed recipient's balance increases |
| I-11 | Extend `P2bHandler` with `selfClaim`, `identityClaim`, `approvedPayoutChange`, `blocklistRouter` | integration fixture | random | `approveExactlyWhenAllowed` covers every `lastActive` source; ghost the approved application's burn / return split (Q-P2B-5) |
| I-12 | `LaneHandler` (stateful, merged line): trades, fee income, `crank`, `crankBuy`, `crankLiquidity`, `retryLock`, `vm.roll` 0–1,500 | `LaneIntegrationBase`, 6/8/18 decimals, 4 tax pairs | random | sliding window: for every past block `s`, Σ charges in `[s, now]` ≤ CAP + CAP·(now − s)/1,200; every executed crank ≥ MIN_FILL × full and ends ≤ `bound`; ≤ 1 executed crank per group per K blocks; skips leave state unchanged. Raise `testFuzz_I_12_perGroupLevels` back to the default 512 runs |
| I-13 | Add a `togglePause` action to the Escrow, Desk, IdentityClaims, Router and Lane handlers | each handler | random | every non-launch action has the same success or revert outcome whether paused or not (run each action twice under `vm.snapshot`, paused and unpaused) |
| I-14 | `testFuzz_I_14_zapHoldsNothing` (unit, mock pools) | `P2b` baskets fixture | fuzzed buy/sell sizes and pay tokens | Zap ERC-20 balances and allowances are 0 after every call; add transfer-fee and rogue-constituent actions to `BasketHandler` |
| I-15 | `testFuzz_I_15_startMcap(price, dec, q0, kind)`; `test_I_15_deadPoolZeroReads` | `P1dBase`; `P1cBase` with a priced quote | launch at a fuzzed price; leave a pool idle over 3 refresh intervals, then swap once | start mcap within one spacing of `START_MCAP_USD`; `vm.expectCall(registry, priceSelector, 0)` while idle |
| I-16 | `testFuzz_I_16_oracleFailure(mode, gasLimit, shape, q0)` | `P1cBase` with a failing reader (revert, `ok=false`, zero, malformed, gas guzzler) | swap with a fuzzed gas limit near the 63/64 boundary | swap succeeds or fails exactly as it would with no oracle; the latch never sets on a failed read |
| I-17 | `testFuzz_I_17_outsideAddRefused(caller, path, tickLower, tickUpper)` | fork (`P1cFork`) for the PositionManager path | outsider adds via PoolManager directly and via PositionManager | always reverts; the locker / executor path always succeeds |
| I-18 | `SameBlockAttackHandler` (fork): {buy, sell, crank, crankBuy, crankLiquidity, gated add} in one block | `P4bForkBase`, taxes fuzzed over [100, 1,000]² | random sequence inside one block, close all positions | attacker PnL < 0 (net of taxes) for every sequence; keep the existing grid as named regressions |

**W2 (R14) cross-check.** At the time of this run, W2 (`argus-portal9-w2`, `portal9/p5-full-line`) is part-way through
merging p4c. There are 4 unresolved conflicts (`test/integration/IntegrationBase.sol`,
`test/integration/fork/ArgusV6IntegrationFork.t.sol`, `docs/portal9/README.md`, `docs/portal9/REQUIREMENTS.md`). It has
**no new `invariant_`, `testFuzz_` or handler** yet. When R14 lands, re-run this map: each row above either names a
W2 test or stays open.

## 5. System invariants on the full line (R14, merged R16a)

`contracts-portal9/test/fullline/ArgusV6FullLineInvariant.t.sol` (`ArgusV6FullLineInvariantTest`, handler `FullLineHandler`, every action `fail-on-revert = true`). Fixture: the real line deployed through CREATE2 in §10 order (only the lock vault mocked), five real launches: L0 USDC (quote = currency0) WALLET 3%/5%; L1 USDC (quote = currency1) SPLIT(3) 1%/10%; L2 basket IDENTITY 10%/1%; L3 QB (6 decimals, blocklistable) WALLET 2%/2%; L4 Q18 (18 decimals) SPLIT(2) 5%/3%. Details: `docs/portal9/PORTAL9_P5A_REPORT.md` §6. All 18 pass in `make ci` (R16a). Runs: the suite sets its own 32 × 100 (`ci` 128 × 200), below the profile defaults (256 × 500; `ci` 512 × 500); see R16a question 1.

| ID | Full-line invariant test | What it asserts at system level |
|---|---|---|
| I-1 | `invariant_I_1_exactTaxEveryShape` | every handler swap: 6909 minted to escrow + router = `ceil(b × paid)` (buy) / `ceil(s × (received + fee))` (sell); 4 shapes, both orderings, 6/18 decimals, plain, basket and blocklistable quotes |
| I-2 | `invariant_I_2_noSwapRevertsFromFeeDelivery` | no swap reverts while the blocklistable quote QB blocklists the escrow, router, payees or wallets |
| I-3 | `invariant_I_3_escrowsSolvent` | each of the five escrows: ERC-20 + 6909 ≥ every owed lane + `rawLiability` |
| I-4 | `invariant_I_4_drawsWithinEntitlement` | creator draws + identity carry ≤ accrued; lane draws ≤ accrued; every leg of every epoch readable; a failing leg leaves the others' owed unchanged |
| I-5 | `invariant_I_5_routerLegs` | per token per leg: withdrawn + pending = Σ distributed share; allocated held and = owed; a leg fails only under its own blocklist |
| I-6 | `invariant_I_6_streamsChangeOnlyByPowers` | each launch's payout config hash changes only on a Safe-approved CTO |
| I-7 | `invariant_I_7_accrualOnlyFromSwaps` | receipts, creator and lane accruals and the token's accrual change only in swap actions, never through the desk, IdentityClaims, router, claims, blocklists or cranks |
| I-8 | `invariant_I_8_exclusionsFrozen` | each token's exclusion flags over 26 addresses (R16a: the token itself and the Portal added, ESCROW-03) never change after launch |
| I-9 | `invariant_I_9_factoriesPortalOnly` | no factory deploys for anyone but the Portal (the deploy key included) |
| I-10 | `invariant_I_10_identityClaims` | a claim pays exactly the owed, to the signed recipient, in the same tx; replay, 1-of-3 and paused are refused and pay nothing |
| I-11 | `invariant_I_11_cto` | `approve` succeeds exactly when the p2b predicate holds; `expire` always works after the lapse; desk holdings = open deposits + pull balances; refunds in full |
| I-12 | `invariant_I_12_laneExecutor` | no crank reverts (except AR-5, §15); a call with no `Cranked` leaves both executor slots unchanged; ≤ 1 execution per group per K blocks; none under `minCrankRaw`; spot after a crank ≤ anchor + MAX_MOVE ticks; Σ charges ≤ CAP + CAP·h/BUCKET_WINDOW; the executor holds no quote; the hook's stored reference moves ≤ MAX_STEP × Δblocks |
| I-13 | `invariant_I_13_pauseAffectsOnlyLaunch` | while paused a valid launch is refused; every other action keeps working (fail-on-revert) |
| I-14 | `invariant_I_14_basketCollateralisedZapEmpty` | mint/redeem move exactly `amountsFor(…, up/down)`; backing ≥ unit × supply; the Zap holds nothing |
| I-15 | `invariant_I_15_bondNeverFalse` | when `bonded` flips, that block's opening tick was at or past the bond tick (1–2 latches per run) |
| I-16 | `invariant_I_16_oracleFailureNeverRevertsSwap` | no swap reverts while Q18's price pool reverts (Q18 and the basket priced off it) |
| I-17 | `invariant_I_17_onlyOwnPositionAddsLiquidity` | an outsider's full-range add through the PoolManager is always refused |
| I-18 | `invariant_I_18_noSameBlockProfit` | buy → (keeper `crank`) → sell in one block never returns more quote than paid, at all five tax settings |

**Not reachable by this handler** (v2.20 §0.12 R14 Q6: they stay covered by the P1c / P4 branch tests, and the audit package names them): I-12 "quiet pools always crank"; I-15 "start mcap within one tick-spacing", "misses at most one refresh interval", "dead pools perform zero oracle reads"; I-9 "salts can't be reused" (P1d); I-6 the IdentityClaims write surface (P3).

**§2 recounted on the full line** (INV column only; FUZZ, UNIT and FORK as R15a counted them; every "p4c only" and "p2b only" row is now on the full line):

| ID | INV (R15a) | INV (R16a, full line) |
|---|---|---|
| I-1 | 0 | 1 |
| I-2 | 0 | 1 |
| I-3 | 4 | 5 |
| I-4 | 1 | 2 |
| I-5 | 0 | 1 |
| I-6 | 5 | 6 |
| I-7 | 1 (indirect) | 2 |
| I-8 | 1 (implicit) | 2 |
| I-9 | 0 | 1 |
| I-10 | 4 | 5 |
| I-11 | 5 | 6 |
| I-12 | 0 | 1 |
| I-13 | 0 | 1 |
| I-14 | 2 | 3 |
| I-15 | 0 | 1 |
| I-16 | 0 | 1 |
| I-17 | 0 | 1 |
| I-18 | 0 | 1 |
| **`invariant_*` functions** (not the column sum: one function can serve two IDs) | **20** in 5 suites | **38** in 7 suites |

**Against §9.1's "each is a Foundry invariant or fuzz test":** met for all 18 (R15a: not met for I-1, I-2, I-9, I-13, I-15, I-16, I-17 and I-18). The parts listed above as not reachable are met by branch tests only.
