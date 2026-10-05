# Portal 8 audit → Portal 9 regression map (R15a)

**R16a update (2026-10-03).** EXEC-01, -02, -03 and -05 now point at the full line (`full:` below), with its
system-level tests added beside the branch tests. Recount on `portal9/p5-full-line`: 55 findings, 42 PROVEN (all on
the full line), 0 PARTIAL, 0 MISSING, 7 off-chain, 6 not applicable; unchanged from R15b except where each test lives.

Every finding of the Portal 8 audit of 2026-09-27 (`outputs/ARGUS_PORTAL8_AUDIT_2026-09-27_extract.txt`), traced to its
V6 disposition (spec v2.17 §14 / §15), the V6 requirement, and the existing V6 test(s) that prove it. Where no test proves
it, the row is **MISSING** or **PARTIAL**, with a test spec in §3 that R15/R16 can write as is.

Branch `portal9/audit-prep`, measured 2026-10-03. Every proving test named here was opened and its body and NatSpec read.
A test counts as proving only if its assertion would fail were the Portal 8 bug put back.

**Test references** are `ref:path::test`, with `path` under `contracts-portal9/test/`:
- `main:` = `origin/portal9/main` (f6e56e65);
- `p4c:` = `portal9/p4c-bucket-split` (f69791a2, not yet merged into main).
- `full:` = `portal9/p5-full-line` (the full line, R16a: main + p4c + p2b-baskets + p5-fixes merged). Every `main:` and `p4c:` test below exists there at the same path (checked R16a: 101 references, 0 missing).
- `p5diff:` = `portal9/p5-diff` (R16b, spec v2.20; based on `portal9/p5-fixes` 26f35bce). Merged into `portal9/ia-base` by IA-0 (`7aee7f37`, merging `95321a22`); the one `p5diff:` test cited below exists there at the same path (checked IA-R3; v2.24 §0.16, IA-0 Q5).

No finding depends on `portal9/p2b-baskets`.

## 1. Population and counts

**55 findings** = 52 open (the extract's header and per-finding blocks: High 2, Medium 7, Low 30, Info 13; recounted
from the finding blocks at extract lines 715–2140) + 3 accepted whole (HOOK-03 and PORTAL-13 Medium, HOOK-04 Low).
CREATOR-01 is accepted only in part (AR-4) and is counted once, as open. Findings that the audit itself folded into
another (HOOK-10, EXEC-04, CREATOR-04, GOV-03, NEW-V3-01, the PORTAL-03 revert, live-state 2.1) are listed in §4 and
not counted twice.

| Severity | Open | Accepted | Total |
|---|---|---|---|
| High | 2 | 0 | 2 |
| Medium | 7 | 2 | 9 |
| Low | 30 | 1 | 31 |
| Info | 13 | 0 | 13 |
| **Total** | **52** | **3** | **55** |

| V6 status | Count | IDs |
|---|---|---|
| fixed | 30 | (ESCROW-03 moved here from redesigned in R15b, spec v2.19) |
| redesigned | 8 | EXEC-01, EXEC-02, EXEC-05, CREATOR-01, CREATOR-02, CREATOR-03, CREATOR-06, CREATOR-10 |
| accepted in §15 | 4 | GOV-02 ("Unbounded identity risk"), HOOK-03 (AR-5), PORTAL-13 (AR-3), HOOK-04 (AR-2) |
| not applicable | 6 | ESCROW-02, ESCROW-06, GOV-05, EXEC-07 (payout ≠ quote removed); PORTAL-02 (no on-chain KOTH); EXEC-06 (design constraint) |
| docs / UI / ops (off-chain) | 7 | HOOK-05, HOOK-09, HOOK-12, HOOK-13, PORTAL-07, GOV-04, GOV-07 |

| Test verdict | Count |
|---|---|
| PROVEN (≥ 1 proving test) | 42, all on the full line (`full:`, R16a). EXEC-01, -02, -03, -05 were only on `p4c` before the P5a merge; ESCROW-03, HOOK-07 and HOOK-11 were added in R15b |
| PARTIAL (test spec in §3) | 0 (HOOK-07 proven in R15b) |
| MISSING (test spec in §3) | 0 (HOOK-11 proven in R15b) |
| Off-chain (no contract test possible) | 7 |
| Not applicable | 6 |

Plus three **recommended** regression tests for PROVEN findings whose proof is indirect (§3.4–§3.6: the EXEC-01 PoC
port that §9.2 names, the HOOK-02 empty-float case, and a GOV-04 deploy-time Safe check).

## 2. The map

Kinds of status: **fixed**, **redesigned**, **accepted §15**, **n/a**, **off-chain**. "Req" is the V6 requirement from §14 or
the finding's fix.

### 2.1 High

| ID | Title | Status | Req | Proving tests | Verdict |
|---|---|---|---|---|---|
| HOOK-01 | 1% base fee stacks on every leg (2–11%) | fixed | R-HOOK-2, R-HOOK-2b | main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_2b_exactTaxAllShapesOrderingsDecimals (fee == ceil(G·tax), 4 shapes × 2 orderings × 6/8/18 decimals; `totalFeeBps` == the two taxes); main:p1a/ArgusV6Fees.t.sol::test_R_HOOK_2b_noOtherFeeConstantInSrc (no `BASE_FEE`/`FEE_PIPS` in src); main:p1d/ArgusV6Portal.t.sol::test_R_HOOK_2b_feeBoundsAndExactTaxThroughThePortal; main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_2b_constructorBounds; main:p1a/ArgusV6Fees.t.sol::test_R_HOOK_2b_feeBounds | PROVEN |
| GOV-02 | One hot key attests identities (absorbs CREATOR-04, NEW-V3-01) | **accepted §15** ("Unbounded identity risk"); §14 "Reduced and accepted". **Not built as the audit approved** (the audit and owner item 11: the Safe approves every claim). V6 uses a 2-of-3 server signer set with immediate, unlimited claims. See Q1 in `R15A_REPORT.md` | R-ID-3, §15, O1 | main:p3/ArgusV6IdentityClaims.t.sol::test_R_ID_3_signatureRules (one signature refused, `WrongSignatureCount(1,2)`); ::test_R_ID_3_signerSetSafeOnlyAndBounds (threshold 1 refused); ::test_R_ID_3_nonceAndExpiry; ::test_R_ID_7_reassignRules (no reassign after a claim, the NEW-V3-01 analogue) | PROVEN (single-key property). The Portal 8 module itself is still enabled (§11 O1, §0.4 #17) |

### 2.2 Medium

| ID | Title | Status | Req | Proving tests | Verdict |
|---|---|---|---|---|---|
| HOOK-02 | Fee take spends the PoolManager float (absorbs the PORTAL-03 revert) | fixed | R-HOOK-3, R-POR-6 | main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_3_R_HOOK_9_bookedByMintNeverTake (fresh quote per launch, so the float is only the 0.01-unit seed; the swap helper settles after the swap; a `take`-based hook reverts here); main:p1c/ArgusV6TaxHook.t.sol::test_I_2_blocklistedEscrowAndRouterNeverRevertSwaps; main:p1c/fork/ArgusV6P1cFork.t.sol::test_fork_feeBookingAccrualRouterSplit_USDC / _EURC ; main:p1c/ArgusV6TaxHook.t.sol::test_HOOK02_emptyFloatLargeFirstBuyNeverReverts (R15b, §3.5: two large buys, the router burning and taking its whole claim in between) | PROVEN (explicit test added R15b) |
| PORTAL-01 | Fee-free opening buy | fixed | R-HOOK-4, R-POR-7 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_7_seedExemptOpeningTaxedNoSurcharge (one `FeeBooked`, fee = ceil(7%), surcharge 0); main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_4_surchargeOnlyClassAndHookDataFromPortalOnly; main:p1c/fork/ArgusV6P1cFork.t.sol::test_fork_feeBookingAccrualRouterSplit_USDC | PROVEN |
| PORTAL-03 | Mandatory opening buy (`minSeedPpm` floor) | fixed | R-POR-6 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_6_oneCentSeedEveryQuote (with `openingBuyQuote` = 0 the creator is debited exactly the seed, `SeedBurned` fires, seed − 1 reverts) | PROVEN |
| ESCROW-01 | Reclassified dividend strands coverage (absorbs live-state 2.1) | fixed | R-ESC-1, R-TOK-3 | main:p1b/ArgusV6Escrow.t.sol::test_R_ESC_1_receiptsBalanceDerivedWithReclassified (receipts 1,000,000 while the escrow holds 860,000 in claims; each lane 140,000; surplus 0); ::test_R_ESC_1_claimCoverageMismatch; main:p1b/ArgusV6EscrowInvariant.t.sol::invariant_R_ESC_1_identityAndSurplus, ::invariant_I_3_escrowSolvent; main:p1b/ArgusV6Token.t.sol::test_R_HOOK_6_noEligibleHoldersReclassified | PROVEN (mock hook; a real-hook end-to-end test is optional) |
| ESCROW-02 | Payout ≠ quote never works (absorbs EXEC-04) | n/a: payout ≠ quote removed | §4.1; R-POR-2, R-ESC-8 | main:p1a/ArgusV6QuoteRegistry.t.sol::test_R_QR_5_noPortal7RouteSurface (`payoutAssetFor` gone) | n/a (supporting test) |
| EXEC-01 | Executor reference is the inherited price | redesigned | R-EX-0…5, R-HOOK-8, R-HOOK-12, R-LCK-2 | main:p1c/ArgusV6TaxHookRef.t.sol::test_R_HOOK_8_writeOrderAndClamp (the block after a > 1,000-tick pump, the reference is r0 + `MAX_STEP`); full:p4b/fork/ArgusV6P4bAttacks.t.sol::test_pumpAndHold_* (8; no profit before 1,200 blocks); full:p4b/fork/ArgusV6P4bRatchet.t.sol::test_ratchetOneBlock_*, ::test_ratchetMultiBlock_* (8); full:p4b/fork/ArgusV6P4bAttacks.t.sol::test_sandwichThirdPartySell; full:p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_2_skipOrderEachFreeAndEmitted; full:fullline/ArgusV6FullLineInvariant.t.sol::invariant_I_12_laneExecutor (system level: the hook's stored reference moves ≤ `MAX_STEP` per block, every executed crank ends ≤ `bound`), ::invariant_I_18_noSameBlockProfit (buy → keeper crank → sell in one block never profits, five tax settings) | PROVEN (full line, R16a). §9.2's "EXEC-01 PoC must fail" is not a literal port (§3.4) |
| CREATOR-01 | Takeover not as designed (absorbs GOV-03); Safe authority accepted in part as AR-4 | redesigned | §6.9, §6.11; R-CTO-*, R-CR-4 | main:p2b/ArgusV6TakeoverDesk.t.sol::test_R_CTO_4_payeeStillActiveBoundary, ::test_R_CTO_4_approveRefusals, ::test_R_CTO_4_approveAtomically; main:p2a/ArgusV6CreatorRegistry.t.sol::test_R_CR_4_ctoApply (`NotTakeoverDesk`); main:p2b/ArgusV6TakeoverDeskIntegration.t.sol::test_int_R_CTO_4_fullCto (old wallet pulls its undrawn), ::test_int_R_CTO_4_zeroSelfClaimBlocks, ::test_int_R_CTO_4_heartbeatBySigBlocks, ::test_int_R_CTO_4_keeperAndOldPartiesNeverBlock | PROVEN |
| HOOK-03 | Blocklisted escrow/treasury bricks trading | **accepted §15 (AR-5)** for payouts; the trading brick is fixed | R-HOOK-3, R-ESC-4, R-FR-2 | main:p1c/ArgusV6TaxHook.t.sol::test_I_2_blocklistedEscrowAndRouterNeverRevertSwaps; main:p1b/ArgusV6Escrow.t.sol::test_G4_blockedLegBlocksOnlyItself; main:p1a/ArgusV6FeeRouter.t.sol::test_R_FR_2_legsIndependent; main:p2b/ArgusV6TakeoverDesk.t.sol::test_R_CTO_4_blocklistedRouterOrDeskNeverBlocksApprove | PROVEN |
| PORTAL-13 | Opening buy size uncapped | **accepted §15 (AR-3)** | R-POR-5 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_5_R_MCAP_6_openingBuyNeverCrossesTheBond (the bond is the only bound) | PROVEN (accepted behaviour pinned) |

### 2.3 Low

| ID | Title | Status | Req | Proving tests | Verdict |
|---|---|---|---|---|---|
| HOOK-04 | Snipe-listed origin buys surcharge-free | **accepted §15 (AR-2)**; V6 also narrows the exemption to while the window is live | R-HOOK-4 | main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_4_surchargeOnlyClassAndHookDataFromPortalOnly; main:p1c/ArgusV6TaxHookBond.t.sol::test_R_HOOK_4_snipeListedSurchargeOnlyOnlyWhileWindowLive | PROVEN |
| HOOK-05 | Listed contract wallets never match | off-chain (UI copy) | §8 | — | off-chain |
| HOOK-06 | Bond latch on a price touch | fixed | R-HOOK-7, R-POR-5 | main:p1c/ArgusV6TaxHookBond.t.sol::test_R_MCAP_7_roundTripInOneBlockNeverLatches, ::test_R_HOOK_7_latchPublicOnlyAtBlockOpeningTickPermanent | PROVEN |
| HOOK-07 | Fee event overstates escrow income | fixed | R-HOOK-9 (`FeeBooked`) | main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_3_R_HOOK_9_bookedByMintNeverTake; main:p1d/ArgusV6Portal.t.sol::test_R_POR_7_seedExemptOpeningTaxedNoSurcharge. Both assert the event only with `reclassified = 0`. **R15b:** main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_9_feeBookedExactWithReclassified asserts `reclassified > 0` in the event, after the window and in second 0, both orderings, every term equal to the measured 6909 deltas | **PROVEN** (R15b, §3.1) |
| HOOK-08 | No surcharge view | fixed | R-HOOK-10 | main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_5_R_HOOK_10_surchargeSchedule | PROVEN |
| HOOK-09 | Integrator traps (price limit, dust sell, exact-out in window) | off-chain (docs); the asserts are kept on purpose | R-HOOK-11, §8 | main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_11_partialFillDustAndExactOutInWindow (pins the kept behaviour) | off-chain |
| HOOK-13 | Hookless side pools trade untaxed | off-chain (UI flag) + `markPool` | §8.1, R-TOK-5 | main:p1b/ArgusV6Token.t.sol::test_R_TOK_5_markPoolAllFourKinds | off-chain |
| PORTAL-02 | KOTH latch below start (absorbs HOOK-10) | n/a: no on-chain KOTH | R-HOOK-7 | bond analogue: main:p1c/ArgusV6TaxHookBond.t.sol::test_R_HOOK_7_latchPublicOnlyAtBlockOpeningTickPermanent; main:p1d/ArgusV6Portal.t.sol::test_R_POR_5_R_MCAP_6_openingBuyNeverCrossesTheBond | n/a |
| PORTAL-04 | Payout to a line contract accepted | fixed | R-POR-8 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_8_isReservedEveryClassAndInFlight, ::test_R_POR_3_everyRefusalInStatedOrder | PROVEN |
| PORTAL-05 | Factories permissionless (look-alike parts) | fixed | §6.6, R-FAC-1 | main:p1d/ArgusV6PortalWiring.t.sol::test_R_FAC_1_factoriesPortalOnlyOneShot | PROVEN |
| PORTAL-06 | Events missing fields | fixed | R-POR-9 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_2_R_POR_9_R_POR_10_fullLaunchEveryQuoteBothOrderings (via `_checkLaunch`), ::test_R_POR_5_R_MCAP_6_openingBuyNeverCrossesTheBond (`OpeningBuy` recipient) | PROVEN |
| PORTAL-10 | Name and symbol unchecked | fixed | R-POR-3 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_3_everyRefusalInStatedOrder, ::test_R_POR_3_symbolExactBytesOnly | PROVEN |
| ESCROW-03 | Plain-transfer income; tokens at the token address earn unclaimable dividends | **fixed (v2.19, R15a Q2; built R15b)**: the token excludes its own address at construction; other contract addresses remain the sender's loss; DEX pools via `markPool` (§14) | R-ESC-9, R-TOK-1, R-TOK-4, R-TOK-5 | main:p1b/ArgusV6Token.t.sol::test_ESCROW03_tokensAtTokenAddressEarnNothing (the V6 port of Portal 8's `test_token_tokensAtTokenAddress_earnUnclaimable`, fix asserted); main:p1d/ArgusV6Portal.t.sol::test_ESCROW03_tokenSelfAddressDividends (a real launch, §3.2 with the asserts flipped); main:p1b/ArgusV6Escrow.t.sol::test_R_ESC_9_donationsAreIncome, ::test_R_ESC_9_donationDividendShareToRouter; main:p1b/ArgusV6Token.t.sol::test_R_TOK_5_markPoolAllFourKinds. Mutant `T-SELF` (drop the self-exclusion) is killed by both ESCROW03 tests (`tools/mutate`, R15b) | **PROVEN** (R15b) |
| ESCROW-06 | Conversion spends flooring slack | n/a: payout ≠ quote removed | §4.1 | — | n/a |
| EXEC-02 | Full-range sizing leaves residue | redesigned | R-LCK-2, R-EX-4 | full:p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_4_openingPricePairsAtPlannedPrice (≥ 90% of tokens paired and ≥ 90% of the add quote used); supporting main:p1b/fork/ArgusV6P1bFork.t.sol::test_fork_R_LCK_2_bindStoresRealRange; supporting full:fullline/ArgusV6FullLine.t.sol::test_fullLine_e2e_plainQuote, ::test_fullLine_e2e_basketQuote (`crankLiquidity` grows the launch's own position, no new NFT) | PROVEN (full line, R16a) |
| EXEC-05 | A 200-tick move reverts the crank | redesigned | R-EX-2 | full:p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_2_skipOrderEachFreeAndEmitted (ROOM skips, never reverts); full:p4c/ArgusV6P4cBucketSplit.t.sol::test_R_EX_2_zeroAllowanceSkipsBucketNeverReverts; full:p4b/fork/ArgusV6P4bAttacks.t.sol::test_griefOneTick_1_10; full:fullline/ArgusV6FullLineInvariant.t.sol::invariant_I_12_laneExecutor (no crank reverts except AR-5; a call with no `Cranked` leaves both executor slots unchanged) | PROVEN (full line, R16a). The known failure `test_griefOneTick_expectedFail` (10/10: "60 < 65") is liveness only and accepted (v2.15 Q-C1) |
| CREATOR-02 | Narrow proof of life | redesigned (superseded) | R-CR-1b, R-CR-7, R-CTO-4, R-CTO-7 | main:p1b/ArgusV6Escrow.t.sol::test_R_ESC_4_claimCreatorWalletAndActivity; main:p2b/ArgusV6TakeoverDeskIntegration.t.sol::test_int_R_CTO_4_zeroSelfClaimBlocks, ::test_int_R_CTO_4_heartbeatBySigBlocks, ::test_int_R_CTO_4_keeperAndOldPartiesNeverBlock | PROVEN |
| CREATOR-03 | Identity holder cannot rotate or split | redesigned: no splits for identity launches | R-CR-1 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_3_payoutModesAndStrayFields (IDENTITY with a split refused, `PayoutFieldOfOtherMode`) | PROVEN |
| CREATOR-05 | Stale attestation replay | fixed | R-ID-3 | main:p3/ArgusV6IdentityClaims.t.sol::test_R_ID_3_nonceAndExpiry | PROVEN |
| CREATOR-06 | No accept step; narrow reserved check | redesigned | §6.11; R-CTO-3, R-CR-4 | main:p2b/ArgusV6TakeoverDesk.t.sol::test_R_CTO_3_applyRefusals (`ReservedApplicant`; the applicant's own wallet pays); main:p2a/ArgusV6CreatorRegistry.t.sol::test_R_CR_4_ctoApply | PROVEN |
| CREATOR-07 | Cancel event names the escrow | fixed | R-CR-6 | main:p1b/ArgusV6Escrow.t.sol::test_R_ESC_4_claimCreatorWalletAndActivity (`CreatorClaimed` carries payee, caller, selfCalled); main:p2a/ArgusV6CreatorRegistry.t.sol::test_R_CR_7_heartbeat (`PayeeActive` names the payee). Note: registry `markActive` (src L277) emits no event of its own | PROVEN |
| CREATOR-08 | Split recipients barely checked | fixed | R-CR-1 | main:p2a/ArgusV6CreatorRegistry.t.sol::test_R_CR_1_bindRefusals (`ReservedAddress(DEAD)` on a leg), ::test_R_CR_3b_requestCancelApprove; main:p1d/ArgusV6Portal.t.sol::test_R_POR_3_payoutModesAndStrayFields | PROVEN |
| CREATOR-09 | Initiated takeover never expires | fixed | R-CTO-2, -4, -5 | main:p2b/ArgusV6TakeoverDesk.t.sol::test_R_CTO_4_lapse, ::test_R_CTO_5_expire | PROVEN |
| CREATOR-10 | Stale proposal survives | redesigned: no proposals; requests (R-CR-3b) | R-CR-3b | main:p2a/ArgusV6CreatorRegistry.t.sol::test_R_CR_3b_requestCancelApprove, ::test_R_CR_3b_expiryAfter7Days, ::test_R_CR_4_ctoApply (`PayoutChangeCleared`) | PROVEN |
| CREATOR-11 | Variant provider spelling binds a different vault | fixed | R-ID-1 | main:p2a/ArgusV6CreatorRegistry.t.sol::test_R_CR_1_bindRefusals (`ProviderNotAllowed`); main:p3/ArgusV6IdentityClaims.t.sol::test_R_ID_1_providersSeededAddOnly | PROVEN (optional: add a literal `"Github"` case) |
| GOV-01 | Registry write re-prices an in-flight launch | fixed | R-POR-4, R-POR-5 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_4_R_MCAP_5_termsHashCoversEverySnapshot, ::test_R_POR_3_everyRefusalInStatedOrder (`LaunchExpired`, `TermsChanged`), ::test_R_POR_5_R_MCAP_6_openingBuyNeverCrossesTheBond (`Slippage`); main:p1a/ArgusV6QuoteRegistry.t.sol::test_R_QR_5_noPortal7RouteSurface | PROVEN |
| GOV-04 | Admission module reach / Safe modules | off-chain (new Safe, §7) | §7, §10 step 1 | — | off-chain (recommended deploy check §3.6) |
| GOV-05 | Converter accepts a non-canonical oracle pool | n/a: no converter | §4.1 | — | n/a |
| GOV-06 | Dead registry config (keep, tier, keeper) | fixed | R-QR-5 | main:p1a/ArgusV6QuoteRegistry.t.sol::test_R_QR_5_noPortal7RouteSurface | PROVEN |
| GOV-07 | Docs | off-chain | R-QR-5, §11 | — | off-chain |
| GOV-08 | Open factories (look-alikes from genuine factories) | fixed | §6.6, R-FAC-1 | main:p1d/ArgusV6PortalWiring.t.sol::test_R_FAC_1_factoriesPortalOnlyOneShot | PROVEN |

### 2.4 Info

| ID | Title | Status | Req | Proving tests | Verdict |
|---|---|---|---|---|---|
| HOOK-11 | Underflow and lifetime cap reachable under adjustable fees | fixed | R-HOOK-3, R-HOOK-6 | main:p1c/ArgusV6TaxHook.t.sol::test_R_HOOK_6_accrualReclassifiedAndNoDustAccrual touches the area but runs at `treasuryBps` = 3,000; `P1cBase._launch` hard-codes 3,000, so the case could not be reached. **R15b:** `P1cBase.Cfg` takes a per-test split (default unchanged at 3,000); main:p1c/ArgusV6TaxHook.t.sol::testFuzz_HOOK11_zeroTreasuryFullDividendRetiredCarry (treasury 0, 100% dividends, sell-out, retired carry, dust; §3.3) and ::test_HOOK11_retiredCarryAboveFeeClamped (a whole-wei retired carry above the fee, written with `vm.store` because ~1e11 retirements are needed to reach it naturally; drives the `reclassified <= fee` clamp). **R16b (v2.20 §15 "HOOK-11 clamp edge", R15b Q4):** p5diff:p1c/ArgusV6TaxHook.t.sol::testFuzz_HOOK11_clampBoundReceiptsOverCountExactlyTheExcess pins the accepted edge's bound: `receipts()` over-counts by exactly the clamped excess and no more, the escrow stays solvent (within holdings + excess, and measured within holdings), and the excess is paid to the router as dividend surplus | **PROVEN** (R15b, §3.3); clamp edge **accepted §15** (v2.20), bound pinned (R16b) |
| HOOK-12 | Block-opening tick NatSpec | off-chain (NatSpec) | §8 | — | off-chain |
| PORTAL-07 | Template length differs from NatSpec | off-chain (NatSpec) | §8 | — | off-chain |
| PORTAL-08 | `alloc[2] = 1` reverts late (`SharesNotWired`) | fixed | R-POR-3 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_3_everyRefusalInStatedOrder (`DividendShareNotExact` before any deploy) | PROVEN |
| PORTAL-09 | Bad tax surfaces as `HookMismatch` | fixed | R-POR-3 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_3_everyRefusalInStatedOrder (`TaxOutOfBounds` at step 3), ::test_R_HOOK_2b_feeBoundsAndExactTaxThroughThePortal | PROVEN |
| PORTAL-11 | Salt reuse burns all gas | fixed | R-POR-3, R-FAC-2 | main:p1d/ArgusV6PortalWiring.t.sol::test_R_FAC_2_alreadyDeployedTargetRefused; main:p1d/ArgusV6Portal.t.sol::test_R_POR_3_everyRefusalInStatedOrder | PROVEN |
| PORTAL-12 | Bytecode margins | fixed | R-POR-12 | main:p1d/ArgusV6PortalWiring.t.sol::test_R_POR_12_deployedSizesUnderGate (the ≥ 1,500-byte margin is enforced by `make sizes`, not by this test) | PROVEN |
| ESCROW-04 | Executor never cross-checked | fixed | R-POR-11 | main:p1d/ArgusV6PortalWiring.t.sol::test_R_POR_11_wireCrossChecksAndLaunchesPausedUntilWired; p4c:integration/ArgusV6LaneExecutorIntegration.t.sol::test_R_POR_11_realExecutorPassesTheCrossCheck | PROVEN |
| ESCROW-05 | Lifetime dividend cap reverts | fixed | R-HOOK-6 | main:p1b/ArgusV6Token.t.sol::test_R_HOOK_6_accrualSaturatesNeverReverts | PROVEN |
| EXEC-03 | Executors trust any escrow | fixed | R-EX-1 | full:p4a/ArgusV6LaneExecutor.t.sol::test_R_EX_1_forgedTokenHookEscrowPositionRefused; full:integration/ArgusV6LaneExecutorIntegration.t.sol::test_e2e_escrowViewsAuthenticated (an escrow answering for another token or quote is refused, `EscrowMismatch`) | PROVEN (full line, R16a) |
| EXEC-06 | Executor parameters fixed at deploy | n/a: design constraint (E1d); see §15 "the lane executor has no pause" | E1d | — | n/a |
| EXEC-07 | Converter | n/a: converter removed | §4.1 | — | n/a |
| GOV-09 | Decimals guard; hot deployer | fixed (decimals) + ops (cold owners, §7) | §5 step 1, §7 | main:p1d/ArgusV6Portal.t.sol::test_R_POR_3_everyRefusalInStatedOrder (`DecimalsMismatch`) | PROVEN |

## 3. Test specs for R15 / R16

### 3.1 HOOK-07: `FeeBooked` is exact when part of the fee is reclassified

**Done in R15b:** `test_R_HOOK_9_feeBookedExactWithReclassified`. The spec below is kept as written in R15a.

- **File:** `test/p1c/ArgusV6TaxHook.t.sol` (`ArgusV6TaxHookTest`, base `P1cBase`). Name:
  `test_R_HOOK_9_feeBookedExactWithReclassified`.
- **Setup:** both orderings (`o ∈ {0, 1}`), `_launch(_cfg(6, o == 0, 1_000, 1_000))` with the default allocation, and
  **no holder** (so the dividend slice is reclassified).
- **Action A** (after the window): `vm.warp(+3)`; ALICE buys `100e6` exact-in.
- **Assert A:** `vm.expectEmit` on `FeeBooked(poolId, isBuy=true, …, fee=10e6, toEscrow=fee − reclassified,
  toRouter=reclassified, reclassified, surcharge=0)` with `reclassified` = the dividend slice (with the default
  allocation, `fee × (1 − treasuryBps) × divShare`). Then read the PoolManager 6909 balances: `Δescrow == toEscrow` and
  `Δrouter == toRouter`, exactly.
- **Action B** (in the window): a second-0 buy on a fresh launch, also with no holders.
- **Assert B:** `toRouter == surcharge + reclassified`, `toEscrow == fee − reclassified`, both equal to the measured 6909
  deltas. This is the HOOK-07 regression: Portal 8's event reported the reclassified slice as escrow income.

### 3.2 ESCROW-03: tokens sent to the token's own address

**Done in R15b** (spec v2.19 fixed it): written with the asserts flipped, as `test_ESCROW03_tokenSelfAddressDividends`. The spec below is kept as written in R15a.

- **File:** `test/p1d/ArgusV6Portal.t.sol` (base `P1dBase`) or `test/integration/ArgusV6Integration.t.sol`. Name:
  `test_ESCROW03_tokenSelfAddressDividends`.
- **Setup:** `_launch(_params(CREATOR, quotes[0]), CREATOR)`; ALICE buys after the window.
- **Action:** ALICE transfers `1e24` tokens to `address(token)`; BOB makes a taxed buy (dividend slice > 0).
- **Assert, as V6 stands (pins current behaviour):** `token.isExcluded(address(token)) == false`;
  `token.pendingOf(address(token)) > 0`; nobody can claim it (the token has no claim path for itself), so that
  amount stays in the escrow's dividend liability for good. Record the amount.
- **If M decides the token must exclude itself (Q2):** the fix is one entry in the Portal's step-6 list (or one line in
  the token constructor). Flip the asserts to `isExcluded == true` and `pendingOf == 0`, and check the Portal's runtime
  margin still holds (≥ 1,500 bytes).

### 3.3 HOOK-11: zero treasury, 100% dividends, retired carry

**Done in R15b:** `testFuzz_HOOK11_zeroTreasuryFullDividendRetiredCarry` (dust bounded to [2, 200]: a gross of 1 is refused by design) and `test_HOOK11_retiredCarryAboveFeeClamped`. The spec below is kept as written in R15a.

**R16b (spec v2.20 §15, R15b Q4):** the clamp edge is accepted; `testFuzz_HOOK11_clampBoundReceiptsOverCountExactlyTheExcess` (same file) is the test that pins its bound. It writes the state ~1e11 retirements would reach (retired carry, the same wei in `totalAcceptedRaw` and in the escrow's 6909 claims), drives the clamp with a dust fee below it, with and without an eligible holder, both orderings, and asserts: `receipts()` == fees booked before; `receipts()` == fees + the excess after, where excess = ledger reclassified delta − booked reclassified; a later unclamped buy adds exactly its fee; obligations ≤ holdings + excess (and, measured, ≤ holdings); `dividendSurplusOwed()` == the excess and `pushTreasury` pays exactly that to the router; every holder's claim then succeeds.

- **File:** `test/p1c/ArgusV6TaxHook.t.sol`. Name: `testFuzz_HOOK11_zeroTreasuryFullDividendRetiredCarry(uint256 dust)`.
- **Setup:** add `treasuryBps` and `alloc` overrides to `Cfg` in `test/p1c/P1cBase.sol` (today `_launch` hard-codes
  `treasuryBps` = 3,000). Launch with `treasuryBps = 0`, `alloc = [0, 0, 10_000, 0, 0]` (all to dividends), taxes
  1,000/1,000, both orderings; `vm.warp(+3)`.
- **Action:**
  1. ALICE buys `100e6`, then BOB buys `1e6`.
  2. Both sell out, so `eligibleSupply == 0` with a retired carry ≥ 1 wei (assert it via `ledgerTotals`).
  3. CAROL buys `100e6`, then buys dust with gross `bound(dust, 1, 200)`.
- **Assert:** no swap reverts; every `FeeBooked` has `reclassified ≤ fee`, `toEscrow == fee − reclassified` and
  `toEscrow + toRouter == fee` (no surcharge after the window); the escrow's receipts == Σ fees booked to it; the token's
  `rawLiability` never exceeds the dividend slice booked.

### 3.4 EXEC-01: port the Portal 8 PoC literally (recommended; §9.2 names it)

- **File:** `test/p4b/fork/ArgusV6P4bAttacks.t.sol` (base `P4bForkBase`, fork 23,926,200). Name:
  `test_EXEC01_crossBlockPump_burn_mustFail`, `test_EXEC01b_crossBlockPump_liquidityLocked_mustFail`.
- **Setup:** a USDC launch, 1%/1%, burn and liquidity budgets funded as in the Portal 8 PoC (Portal 8:
  `EXEC/ExecMev.t.sol::test_EXEC01_crossBlockPump_burn` and `::test_EXEC01b_crossBlockPump_liquidityLocked`; get the exact
  numbers from the harness when it arrives, see `HARNESS_PORT_PLAN.md`).
- **Action:** block N, the attacker pumps; block N+1, crank (`crankBuy`, then `crankLiquidity`); block N+1, the attacker
  dumps.
- **Assert:** attacker PnL (quote in − quote out, net of taxes) < 0; the crank in N+1 charged ≤ `CAP` and moved the
  reference ≤ `MAX_STEP` from the pre-pump reference.

### 3.5 HOOK-02: explicit empty-float buy (recommended; closes I-2's float clause too)

**Done in R15b:** `test_HOOK02_emptyFloatLargeFirstBuyNeverReverts` (a large buy rather than "the largest short of the bond": the bond latch is not involved in fee delivery). The spec below is kept as written in R15a.

- **File:** `test/p1c/ArgusV6TaxHook.t.sol`. Name: `test_HOOK02_emptyFloatLargeFirstBuyNeverReverts`.
- **Setup:** a fresh 6-decimal quote with **no** liquidity in the PoolManager other than the launch's seed (assert
  `quote.balanceOf(poolManager)` ≤ seed); a router that settles **after** the swap (as the Universal Router does).
- **Action:** the first taxed buy at the largest size short of the bond; then, with an ERC-6909 holder burning and taking
  its whole claim just before, a second large buy.
- **Assert:** both swaps succeed; the fee arrives as a 6909 mint to the escrow (and the router for any surcharge), and
  the PoolManager's ERC-20 balance of the quote equals the trader's settled input.

### 3.6 GOV-04: the new Safe has no modules (recommended, P7 deploy check)

- **Where:** the P7 deploy script's post-deploy checks (none exists yet; see `AUDIT_PACKAGE_DRAFT.md` §6 item 10).
- **Assert:** `ISafe(safe).getModulesPaginated(SENTINEL, 10)` returns an empty list; `getOwners()` does not contain the
  deployer or the hot EOA; `getThreshold() ≥ 2`; every §7 role getter returns the Safe (or the pauser for `pause`).

## 4. Absorbed and uncounted IDs

| ID | Where it went | V6 |
|---|---|---|
| HOOK-10 | → PORTAL-02 | n/a |
| PORTAL-03's empty-pool revert | → HOOK-02 | fixed |
| EXEC-04 | → ESCROW-02 | n/a |
| CREATOR-04 (live module PoC on BBTC) | → GOV-02 | accepted §15 for V6; Portal 8 O1 still open |
| GOV-03 | → CREATOR-01 | redesigned |
| NEW-V3-01 (key overwrites an honest pending claim) | → GOV-02 | V6 has no pending-claim state; main:p3/ArgusV6IdentityClaims.t.sol::test_R_ID_7_reassignRules covers the related reassign case |
| Live-state Finding 2.1 | → ESCROW-01 | fixed |
| V1-N1 (hooked side pools) | verification note | UI only |
| V2-N1 | verification note | n/a |
| V2-N2 (force-sent USDC counts as income) | verification note; §9.2 adversarial list | main:p1b/ArgusV6Escrow.t.sol::test_R_ESC_9_donationsAreIncome |
| V2-N3 | verification note (a measurement) | nothing to test |
| V2-N4 (blocklisted escrow freezes payouts) | verification note | accepted under AR-5; trading no longer freezes (test_I_2) |
| NEW-V3-02 | verification note | n/a (V6 has no Safe attestation path) |

## 5. Portal 8 evidence tests per finding (for the harness port)

These are the names the audit cites. They live in the 270-test harness, which is not on this machine
(`HARNESS_PORT_PLAN.md`). R16 ports each one, or maps it to the V6 test above, when the files arrive.

| ID | Portal 8 harness tests |
|---|---|
| HOOK-01 | HOOK/HookLibraries::test_HOOK01_minimumCompositeIsTwoPercent; HOOK/HookFee::test_HOOK01_baseFeeStacksOnTheLeg |
| GOV-02 | GOV/GOV_Identity::test_GOV02_attestModuleSignerKey_stealsUnboundIdentityFees, ::test_GOV02_adminSafe_redirectsUnboundIdentity_instant; CREATOR/CreatorFork::test_CREATOR04_live_attestModuleSingleKeyTakesUnboundIdentity; V3/V3_CreatorGov::test_V3_GOV02_singleKeyOverwritesHonestPendingClaim, ::test_V3_GOV02_holds_noStandingSignature_pauseAndSignerZeroStopIt |
| HOOK-02 | HOOK/HookFloat::test_HOOK02_floatCapacityPerQuoteAtPin, ::test_HOOK02_thirdPartyFloatWithdrawalRevertsBuy, ::test_HOOK02_newQuoteFirstBuyBoundary, ::test_sellsNeverDependOnOutsideFloat_fullExit; DevBuyRootCause P10a/P10b/P10c; PORTAL/PortalFindings::test_PORTAL03_floorBundleLeavesTakeRevert |
| PORTAL-01 | PORTAL/PortalFindings::test_PORTAL01_bundleBuysToBondFeeFree_USDC, ::test_PORTAL01_bundleBuysToBondFeeFree_bothOrientations, ::test_PORTAL01_ordinaryBuyerPaysWhatTheBundleSkips; HOOK/HookWindow::test_portalBundle_exemptFromAllFees_upTo76PercentOfSupply |
| PORTAL-03 | PORTAL/PortalFindings::test_PORTAL03_floorIsExact, ::test_PORTAL03_floorBundleLeavesTakeRevert; DevBuyRootCause (13) |
| ESCROW-01 | ESCROW/EscrowUnit::test_ESCROW01_emptyCohortFee_strandsCoverage_fullDividend, ::_fiveLanes, ::test_ESCROW01_lastSellerPresettle_strands; ESCROW/EscrowFork::EscrowForkFresh::test_ESCROW01_fork_emptiedCohortBuy_strandsCoverage; EscrowFix (3); V2/V2EscrowFixDifferential::testFuzz_V2_ESCROW01_fix_fiveLanes, _fullDividend, _halfDividend |
| ESCROW-02 | ESCROW/EscrowUnit::test_ESCROW02_nonQuotePayout_freeQuoteStarved_pushDead_creatorForced, ::test_ESCROW02_sliverClaim_fallsBack; ESCROW/EscrowFork::EscrowForkFresh::test_ESCROW02_fork_nonQuotePayout, EscrowForkLive::test_live_CIRL_nonQuotePayout_starved; EXEC/ExecConverter::test_EXEC04_converterCanNeverDrawMoreThanDust, ::test_EXEC04b_converterAdminBounds; V2/V2EscrowFixDifferential::V2EscrowFixNonQuote::testFuzz_V2_ESCROW01_fix_nonQuotePayout |
| EXEC-01 | EXEC/ExecMev::test_EXEC01_crossBlockPump_burn, ::test_EXEC01b_crossBlockPump_liquidityLocked; EXEC/ExecMath::testFuzz_EXEC01_fillFloorNeverBindsInsideTickCap; EXEC/ExecLive::test_EXEC01_live_ARCD_budgetTooSmallToExtract |
| CREATOR-01 | CREATOR/CreatorFork::test_CREATOR01_live_activeCreatorDispossessed_KATF; CREATOR/CreatorRegistryUnit::test_CREATOR01_noEligibilityGate_recentlyActiveCreatorDispossessed, ::test_CREATOR01_takeoverOfBrandNewLaunch, ::testFuzz_CREATOR01_lastCreatorActionIgnored, ::test_holds_everyCreatorActionCancels; GOV/GOV_Identity::test_GOV04_takeover_movesAccruedAndFutureCreatorStream, ::test_GOV03_takeoverOfUnclaimedIdentityLaunch_isUncontestable; V3/V3_CreatorGov::test_V3_CREATOR01_watcherSettlesAccrualToCreatorMidWindow_KATF, ::test_V3_takeoverHasNoModulePath |
| HOOK-03 | V1/V1HookPortal::test_V1_HOOK03_realEurcBlacklistBricksLaunch, ::test_V1_HOOK03_blacklistedTraderDoesNotBrickOthers; HOOK/HookRobust::test_HOOK03_blocklistedEscrowBricksAllTrading, ::test_HOOK03_blocklistedTreasury_onlyWindowTradesFail |
| PORTAL-13 | PORTAL/PortalFindings::test_PORTAL01_bundleBuysToBondFeeFree_USDC; HOOK/HookWindow::test_portalBundle_exemptFromAllFees_upTo76PercentOfSupply |
| HOOK-04 | HOOK/HookWindow::test_HOOK04_listedOriginRelaysSurchargeFreeBuysForManyRecipients, ::test_listedWallet_paysSurchargeInLaunchBlock |
| HOOK-05 | HOOK/HookWindow::test_HOOK05_listedContractWalletNeverMatches |
| HOOK-06 | HOOK/HookRobust::test_HOOK06_bondLatchSpoofedByRoundTrip, ::test_bondLatchOrientation_bothOrderings |
| HOOK-07 | HOOK/HookRobust::test_HOOK07_eventOverstatesEscrowIncome |
| HOOK-09 | HOOK/HookFee::test_HOOK09_priceLimitOnExactIn_revertsPartialFill; HOOK/HookRobust::test_HOOK09_dustSellRevertsInvalidAmount; HOOK/HookWindow::test_exactOutputRefusedInWindow_bothSides |
| HOOK-12 | HOOK/HookRobust::test_blockOpeningTick_firstSwapOfBlockOnly |
| HOOK-13 | HOOK/HookSidePool::test_sidePool_hooklessV4_tradesTaxFree |
| PORTAL-02 | PORTAL/PortalFindings::test_PORTAL02_kothBelowStartLatchesAtLaunch_USDC, ::test_PORTAL02_kothBoundary_bothOrientations, ::test_PORTAL02_kothAtCeilingLatchedByBundle; HOOK/HookRobust::test_kothBelowStartLatchesAtLaunch |
| PORTAL-04 | PORTAL/PortalFindings::test_PORTAL04_payoutToLineContractAccepted_takeoverRescues |
| PORTAL-05 | PORTAL/PortalFindings::test_PORTAL05_strangerDeploysLookAlikePartsViaLiveFactories, ::test_PORTAL05_liveFactoryNoncesVsLaunches |
| PORTAL-07 | PORTAL/PortalFindings::test_PORTAL07_templateLengthDiffersFromNatSpec |
| PORTAL-08 | test_PORTAL08_oneBpsDividendRevertsSharesNotWired |
| PORTAL-09 | test_PORTAL09_badTaxSurfacesAsHookMismatch |
| PORTAL-10 | PORTAL/PortalFindings::test_PORTAL10_nameSymbolUnchecked |
| PORTAL-11 | test_PORTAL11_saltReuseBurnsAllGas |
| PORTAL-12 | test_PORTAL_gas_launchDefaultAndWorstCase |
| ESCROW-03 | ESCROW/EscrowUnit::test_lanes_authAndBounds, ::test_token_tokensAtTokenAddress_earnUnclaimable |
| ESCROW-04 | test_locker_executorMismatch_refusesAndUnbound |
| ESCROW-05 | test_token_lifetimeRewardBound |
| ESCROW-06 | ESCROW/EscrowUnit::test_ESCROW06_conversionSpendsFlooringSlack_escrowShortByWei; V2/V2EscrowNonQuoteBound::V2_NonQuote_SolvencyWithin5Wei |
| EXEC-02 | EXEC/ExecMev::test_EXEC02_halfRangeRefund_fork; EXEC/ExecMath::testFuzz_EXEC02_halfRangeResidue, ::test_EXEC02_residueTable |
| EXEC-03 | test_EXEC03_fakeEscrow_takesStrayQuote |
| EXEC-05 | EXEC/ExecMev::test_EXEC05_griefOneBlock |
| CREATOR-02 | CREATOR/CreatorFork::test_CREATOR02_fresh_claimViaRelayAndTradingNotProofOfLife; CREATOR/CreatorRegistryUnit::test_CREATOR02_nonPayoutClaimantDoesNotCancel |
| CREATOR-03 | CREATOR/CreatorRegistryUnit::test_CREATOR03_claimedIdentityHolder_cannotRotateOrSplit_claimsNeverCount, ::test_holds_identity_vaultValueSurvivesTakeover; CREATOR/CreatorFork::test_CREATOR03_live_unclaimedIdentityLaunch_BBTC; V3/V3_CreatorGov::test_V3_CREATOR03_watcherParksAccrualInVaultMidWindow_BBTC |
| CREATOR-05 | CREATOR/CreatorRegistryUnit::test_CREATOR05_staleAttestationReplay_overridesCorrection (+ the V3 replay checks) |
| CREATOR-06 | CREATOR/CreatorRegistryUnit::test_CREATOR06_candidateReservedCheckNarrow_noAcceptStep |
| CREATOR-07 | CREATOR/CreatorRegistryUnit::test_CREATOR07_cancelEventNamesEscrowNotCreator |
| CREATOR-08 | CREATOR/CreatorRegistryUnit::test_CREATOR08_splitAcceptsPortalReservedAddresses |
| CREATOR-09 | CREATOR/CreatorRegistryUnit::test_CREATOR09_initiatedTakeoverNeverExpires |
| CREATOR-10 | CREATOR/CreatorRegistryUnit::test_CREATOR10_staleProposalSurvivesAndCannotBeCleared |
| CREATOR-11 | CREATOR/CreatorRegistryUnit::test_CREATOR11_providerVariantBindsDifferentVault |
| GOV-01 | GOV/GOV_Registry: five test_GOV01_economicsFrontRun_*, ::test_GOV_holds_registryWritesDoNotReachExistingLaunch; V3/V3_CreatorGov::test_V3_GOV01_realisticResize_effectOnInFlightLaunch |
| GOV-04 | GOV/GOV_Modules::test_GOV04_admissionModule_reachIsPortal6ApproveQuoteOnly, ::test_GOV04_portal6ApproveQuote_isSafeGated; V3/V3_CreatorGov::test_V3_GOV04_admissionModule_callSiteFingerprint |
| GOV-05 | GOV/GOV_Ops::test_GOV05_converterSetRoute_acceptsNonCanonicalOraclePool |
| GOV-06 | GOV/GOV_Registry::test_GOV_deadConfig_keepTierKeeperOfflineIgnoredByPortal8 |
| GOV-08 | GOV/GOV_Ops::test_GOV06_strangerBuildsLookalikeFromGenuineFactories |
| HOOK-08, HOOK-11, PORTAL-06, GOV-07, GOV-09, EXEC-06, EXEC-07 | none named in the extract |

Suite paths are as the extract lists them, under `audit/foundry/test/audit/`. Where the extract gives a test without
its file, the file is left blank.
