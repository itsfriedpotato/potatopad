# Portal 9 remediation IA-R2 (window W2): the IA-2 findings

2026-10-04. Branch `portal9/ia-fix-2`, cut from `origin/portal9/ia-base` (`4f507edc`) and merged `--no-ff` with
`origin/portal9/ia-1` (`3471bb2e`), `origin/portal9/ia-2` (`86f96918`) and `origin/portal9/ia-3` (`c1937550`), all
verified after `git fetch`; the three merges had no conflict (merge commits `303bc177`, `b23918e8`, `32dac126`).
Spec `outputs/ARGUS_PORTAL9_PRD_FINAL_v2.24_2026-10-04.md`: 222,254 bytes, SHA-256
`3a9c5bf5b2c0a51c6d32365099f12e95d7788392ae330663cdc0a5fe7a72923b` (verified). §0.16 (the triage) governs where it
differs from the body. Findings: `docs/portal9/audit/IA2_FINDINGS.md`.

No deploy, no broadcast, no key. RPC read-only (`ARC_RPC_URL=https://5042.rpc.thirdweb.com`, Foundry home under
`$TMPDIR/iar2-fhome` seeded with the existing RPC cache). Compiler settings unchanged; `foundry.toml`, `script/`, the
workflow, README, REQUIREMENTS and the spec copies untouched. Not pushed.

## Commits (one per item, `make ci` green at each)

| # | Commit | Item |
|---|---|---|
| 1 | `a694a89a` | IA2-003 (High): PoolManager inflow earns nothing in its own transaction |
| 2 | `06641a48` | IA2-004 (High): Zap sell settles the seller's tokens from the seller |
| 3 | `2888f347` | IA2-001 (Medium): `approvePayoutRequest` names the reviewed wallet |
| 4 | `fd5113af` | IA2-002 (Medium): `FeeRouter.setBasketFactory` probes the factory |
| 5 | `41fdb4ee` | IA2 Info: `selfCalled`, no-op events, `migrateIdentity`, NatSpec (IA2-005..009) |
| 6 | (this commit) | this report |

Per-commit `make ci` (each run started from the previous commit's build cache): 1: exit 0, 496/496 in 52 suites, 1,289 s (full via-IR rebuild); 2: exit 0, 496/496, 853 s; 3: exit 0, 496/496, 904 s; 4: exit 0, 496/496, 795 s; 5: exit 0, **500/500 in 53 suites**, 943 s. `make mutate-check` passed before each (209, 212, 212, 216, 220 mutants). Commit 5's `src/` is byte-identical to the `src/` of every run in §9. Its tests are the final set; the full-line invariant run, the mutation run and the first `ci-fork` ran before four test-only changes (the D-DIV-3 harness fix, `testFuzz_DDIV4_twoInflowHoldersOneAccrual`, `test_IA2R2_severalInflowHoldersInOneTransaction`, the two fork-suite headers); the fork re-run, the I12 re-run and the per-commit `make ci` include them. The report commit touches only this file.

## 1. IA2-003 (High): flash-held launch tokens and the trade's own dividend slice

**Diff.** `src/libraries/ArgusV6RewardAccounting.sol` (+155), `src/ArgusV6Token.sol` (+87/−), `IArgusV6Token` (+6).
- **Inflow, transient (EIP-1153), per account and in total.** Every launch token transferred OUT of the PoolManager
  to an eligible account is inflow for the rest of the transaction (`moveInflow`). The accrual divides by
  `eligibleSupply − inflowTotal`; every checkpoint, `pendingOf` and `consumeClaim` uses `balance − inflow`
  (`_earning`). A transfer moves the sender's inflow with the tokens FIRST (`min(value, inflow)`), so a relay through
  other accounts stays inflow; inflow that reaches an excluded address (back to the PoolManager, anywhere excluded)
  leaves the total; `markPool` of a pool holding inflow settles it at its earning balance and drops its inflow
  (`dropInflow`). Everything is gone when the transaction ends.
- **What I chose to make the transaction end exact.** When the slots clear, an inflow holder's earning balance jumps
  from `balance − inflow` to `balance` with no code running. That is exact only if the account's last checkpoint is
  at or after the transaction's last accrual. So every account that receives inflow is appended to a transient list,
  and `accrue` re-checkpoints each listed account still holding inflow right after it moves the accumulator. Within
  the transaction the cohort's earning balances sum to exactly the denominator; at its end every inflow holder's
  `paidAccumulator` is the final accumulator; nothing is stranded or counted twice. The active carry is NOT retired at
  the transaction end (no code runs there): it is a scaled-quote remainder smaller than the denominator it was formed
  with, and any later accrual distributes it over a cohort whose earning balances sum to that accrual's denominator,
  so it stays exact (proven by D-DIV-4's carry conservation and the fuzzed exactness check below). The list costs
  nothing on a plain buy: the buy's accrual happens before its tokens leave the PoolManager.
- **How the token knows the PoolManager.** `bindHook` reads the escrow's `poolManager()` (the one the Portal checked
  against its own, §5 step 5), requires it excluded (`PlumbingNotExcluded(pm)` otherwise) and stores it as an
  exclusion FLAG (`mapping(address => uint8) _exclusion`: 1 excluded, 2 the excluded PoolManager; `isExcluded` is now
  an explicit view with the same ABI). A transfer reads the sender's exclusion slot anyway, so recognising the
  PoolManager costs no extra storage read (a separate `poolManager` slot would cost 2,100 gas on every buy). No
  Portal change: the `bindHook` signature is unchanged.
- **Consequence (accepted, §0.16), documented in the library NatSpec and tested:** tokens bought from the pool earn
  nothing on later accruals in the SAME transaction (several trades by one router in one transaction, a launch's
  opening buy followed by another taxed swap in the launch transaction).

**Tests proving it.**
- `test/ia/IA2Findings.t.sol::test_IA2_003_flashHeldTokensCaptureTheTradesOwnDividendSlice` (flipped, "regression since
  IA-R2"): on the real line, the same buy and sell with and without a 99% flash. Buy: the trader keeps 0 (was 923,333
  of 1,400,000, 66%); TRADER gets 1,244,179 with or without the flash (its full pro-rata share). Sell: the seller keeps
  221,616 with or without the flash (its own pro-rata share, as Portal 8), the holders' share is unchanged; the loan is
  repaid; the trader's claim is only its pro-rata share.
- `test/ia/IA2R2Inflow.t.sol` (new, isolated):
  - `test_IA2R2_normalBuySellTransferUnchangedAcrossTransactions`: a buy, a sell and a transfer, each its own
    transaction, earn exactly pro rata (Portal 8 behaviour); no inflow survives a transaction.
  - `test_IA2R2_poolBoughtTokensSkipLaterAccrualsInTheSameTransaction`: the documented consequence (two buys in one
    transaction: the first buy's tokens earn nothing on the second's slice; from the next transaction they earn).
  - `test_IA2R2_severalInflowHoldersInOneTransaction`: three buyers in one transaction; none earns in it; the ledger is
    exact after; each earns pro rata next transaction (kills mutant I12, below).
  - `test_IA2R2_multiAccountRelayIsBlocked`: A takes half the PoolManager's tokens, moves them to B, B swaps (holding
    them in `afterSwap`), B returns them, A repays: B and A earn 0, TRADER's share equals the 1-wei-loan control.
  - `testFuzz_IA2R2_ledgerExactAndSolventUnderInflow` (512 runs; 5,000 under `ci`): 10 random whole transactions per run
    (buys, sells, transfers, flash buys and sells, relays, two buys in one transaction, claims); after each: no inflow
    survives, the tracked holders are the whole eligible cohort, `rawLiability ≥ Σ pendingOf` (nothing double counted)
    and `rawLiability − Σ pendingOf ≤ holders + 2` wei (nothing stranded beyond flooring dust), and I-3 by the full-line
    suite's formula.
- `test/p1b/ArgusV6Token.t.sol::test_IA2R2_markPoolDropsThePoolsInflow` (one Forge transaction, so inflow is visible):
  a pool that received PoolManager tokens earns only on its own balance; `markPool` forfeits that and drops its inflow
  from the total. `test_R_TOK_6_bindOneShotPortalOnly` now also asserts `PlumbingNotExcluded(pm)`.
- **Portal 8 differential** (`test/p8diff/`): the V6 harness mirrors the token's new `_update` / `_eligibleBalance` /
  `accrueQuoteReward` (the first excluded address is the PoolManager role) with `endTx()` modelling the end of a
  transaction. **D-DIV-1** now ends each of its 96 random steps with `endTx()` and is still exact against Portal 8 in
  every field (across transactions nothing changed). **D-DIV-4 (new, the intended difference)**:
  `test_DDIV4_poolInflowEarnsNothingInItsTransaction` (worked example), `testFuzz_DDIV4_inflowIsTheTransactionsAccrualsFirst`
  (a random history, then one transaction of buy + accrue + relay + accrue, or flash + accrue + repay: V6 equals
  Portal 8 run with the transaction's accruals first and its pool flows after, in every holder's raw and fractional
  pending, the accumulator, rawLiability and the totals; the carry is conserved) and
  `testFuzz_DDIV4_twoInflowHoldersOneAccrual`. D-DIV-2 and D-DIV-3 unchanged in substance (`endTx()` after their buys;
  D-DIV-3's live replay has no PoolManager role, so it still checks the library alone).

**Gas** (`test/ia/IA2R2Gas.t.sol`; each measured call is a whole isolated transaction, 21,000 intrinsic included; the
identical file run on `ia-base`):

| Transaction | ia-base | IA-R2 | Δ |
|---|---|---|---|
| transfer, holder → new holder | 96,306 | 97,489 | +1,183 |
| transfer, holder → holder | 56,808 | 57,991 | +1,183 |
| buy 500 USDC (first) | 235,562 | 237,828 | +2,266 |
| buy 500 USDC (again) | 192,802 | 195,068 | +2,266 |
| sell ¼ of balance (first) | 196,333 | 197,673 | +1,340 |
| sell ¼ of balance (again) | 197,216 | 198,556 | +1,340 |

Per transfer +1,183 (two transient reads for the parties' inflow plus slot hashing); per swap +1,340 (sell) and +2,266
(buy: the take records new inflow: four transient writes). Launch gas, below, +~243k (the token's larger init code).

## 2. IA2-004 (High): the Zap as an eligible holder during a zap sell

**Diff.** `src/ArgusV6Zap.sol` (+34/−), `IArgusV6Baskets` NatSpec. `sell` no longer pulls `tokensIn` into the Zap.
`_swapLaunch` / `unlockCallback` take a `payer`: for a sell it is the seller, and the input is settled with
`sync → transferFrom(seller → PoolManager) → settle` inside the Zap's unlock, AFTER the swap, so the seller holds its
tokens while the hook accrues the sell's slice in `afterSwap` (exactly a direct seller's position). For a buy the payer
is the Zap (its minted basket), unchanged. Only what the swap uses is moved (an exact-in swap that hits the price
limit takes less, instead of refunding). `_refund(token, msg.sender)` stays (§15.24 strays). The seller still approves
the Zap. The Zap is not added to §5 step 6 (no Portal bytes, the Zap stays replaceable, R12 Q6).

**Tests.** `test_IA2_004_zapSellBooksTheSellersDividendShareToTheZap` (flipped): from one snapshot, the same sell
direct and through the Zap: the seller's share of its own sell is identical (67,878,710,420,527,173 basket wei both
ways, = its pro-rata share of the slice ±2 wei); after the transaction `pendingOf(zap) == 0`, the Zap holds no tokens,
exactly `x` left the seller, and a third party's `claimDividendsFor(zap)` pays nothing. Existing Zap suites unchanged
and green; zap mutants Z14 (the IA-2 shape restored), Z15, Z16 added and killed.

## 3. IA2-001 (Medium): `approvePayoutRequest` binds the reviewed address

**Diff.** `approvePayoutRequest(address token, uint8 legIndex, address expectedWallet)`; reverts
`RequestMismatch(leg, pending, expected)` (new error on the registry) unless the pending request names exactly
`expectedWallet`; checked after `NoPendingRequest` and before expiry. Interface signature and NatSpec (the Safe's
runbook reads `pendingRequest(token, leg)` and signs that address). Callers: the P1d registry mock and every test
caller (p2a ×3 files, integration, p2b ×2). No script or tool calls it (searched `script/`, `tools/`).

**Tests.** `test_IA2_001_approvePayoutRequestAppliesASwappedAddress` (flipped): W requests NEW_WALLET (reviewed), W's
key cancels and re-requests ATTACKER, the Safe's call naming NEW_WALLET reverts `RequestMismatch(0, ATTACKER,
NEW_WALLET)`, the leg stays W's, a keeper's claim pays W the whole undrawn balance, ATTACKER gets nothing; then the
reviewed request, re-made, applies. The flipped file declares the IA-R2 surface locally so it also compiles on
`ia-base`; `test_IA2R2_findingsSurfaceMatchesTheSources` pins those local declarations to the real ones.

## 4. IA2-002 (Medium): the router's one-shot basket factory

**Diff.** `setBasketFactory` now requires `factory.code.length != 0` (`BasketFactoryNoCode`) and a staticcall of
`isBasket(address(0))` that succeeds and returns exactly one word equal to 0 (`BasketFactoryProbeFailed`), the Portal's
`_expect` probe. Errors in `IArgusV6FeeRouter`. (W3 owns the checker side.)

**Tests.** `test_IA2_002_unansweringBasketFactoryFreezesEveryDistribute` (flipped): a code-less address, the
QuoteRegistry (no `isBasket`), a contract answering `true`, and a contract whose fallback returns success with no data
are each refused with the named error and nothing is stored; `distribute(USDC)` still splits; the real factory can
then be set and `distribute` still works. FeeRouter mutants R17–R20 (each probe clause) added and killed.

## 5. Info

- **IA2-007** (`ArgusV6Escrow`): `CreatorClaimed.selfCalled` is now `msg.sender == payee && epoch == currentEpoch`, the
  self-claim that counts; the same flag drives `markActive`. **I chose to keep the event's name and signature** (same
  topic, no indexer break) and redefine it in the interface NatSpec. `test_R_ESC_5_closedEpochClaimPaysButIsNotActivity`
  updated to expect `false`.
- **IA2-008**: `distribute(NATIVE)`, a `distribute` with nothing unallocated (plain or basket) and a `withdraw` with
  nothing owed emit `Distributed(token, 0, 0, 0, bps)` / `Withdrawn(leg, token, wallet, 0)`; `markActive` emits the new
  `CreatorActivity(token, escrow)` (registry interface). Two p1a router assertions that counted zero logs now expect
  one zero-amount event. FeeRouter R6 became equivalent (argued in the list); R16 re-anchored; R21–R24 added and
  killed.
- **IA2-009** (`ArgusV6IdentityClaims.migrateIdentity`): the old provider must be allowlisted (`ProviderNotAllowed(old)`)
  and the old subject non-zero (`ZeroSubject`), checked first.
- **IA2-005** (`legOwed` NatSpec): the closed-epoch flooring dust bound (≤ n − 1 ≤ 9 wei per closed epoch, held, never
  owed, I-3 unaffected). **IA2-006** (`heartbeatBySig` NatSpec): one nonce sequence per payee across every launch and
  leg; signing-order relay; liveness only.
- Tests: `test/ia/IA2R2Info.t.sol` (no-op router events; `CreatorActivity` and `selfCalled == true` on a current-epoch
  self-claim; after a real CTO the old payee's closed-epoch claim is `selfCalled == false` and not activity; the old-key
  checks).

## 6. The flipped PoCs fail on ia-base

The final `test/ia/IA2Findings.t.sol` and `test/ia/IA2R2Gas.t.sol` were run, unchanged, in a `git archive` of
`4f507edc` (scratch directory, `lib/` linked). Gas file: passes (the baseline numbers above). Flipped PoCs: **0 passed,
4 failed**, each on the fixed behaviour:
- IA2-001: `call reverted as expected, but without data` (ia-base has no 3-argument approval to refuse with);
- IA2-002: `next call did not revert as expected` (the code-less factory is accepted);
- IA2-003: `FIXED: the flash-held tokens earn nothing either: 923333 != 0`;
- IA2-004: `FIXED (I-14): the Zap holds no dividend claim after the transaction: 33939355210263586 != 0`.

## 7. Tests that model several transactions in one Forge test (a decision, and two more files)

A non-isolated Forge test is ONE transaction. With IA2-003 fixed, a test that buys and then makes another taxed swap
inside one test function sees the buyer's tokens as inflow for the rest of the test, which is the accepted consequence
but not what those tests mean (on chain those are separate transactions). No production-side keying fixes them all
(the hook tests swap repeatedly without even rolling the block). Measured: the one line
`/// forge-config: default.isolate = true` (one transaction per top-level call) above the test contract makes them pass
unchanged. M approved it in this session for the four W1 suites that failed in `make ci`:
`test/fullline/ArgusV6FullLine.t.sol` (2 tests), `test/p1c/ArgusV6TaxHook.t.sol` (4), `test/p1c/ArgusV6TaxHookBond.t.sol`
(1), `test/p1d/ArgusV6Portal.t.sol` (1) → 57/57 pass. **`make ci-fork` then showed the same class in two more W1 fork
suites**, and I applied the same one line to them under that decision: `test/p1c/fork/ArgusV6P1cFork.t.sol`
(`test_fork_feeBookingAccrualRouterSplit_{USDC,EURC}`) and `test/fullline/fork/ArgusV6FullLineFork.t.sol` (3 e2e
tests). Six one-line additions in W1 files in all (Q1). My own new suites run isolated too.

## 8. Mutation testing

`make mutate-check`: 12 lists, 220 mutants, all valid. Lists changed: `token` (two finds re-anchored to `_exclusion`),
`zap` (+Z14–Z16, IA2-004), `feerouter` (+R17–R24; R6 re-anchored and argued equivalent; R16 re-anchored), new `inflow`
(17 mutants: 12 on the library's inflow logic, 5 on the token's use of it). Run with `tools/mutate/mutate.py --target
inflow,zap,feerouter,basket,token --jobs 2` (RPC read-only, `$TMPDIR` home), 4,185 s:

| List | Generated | Killed | Survived | Equivalent | Score |
|---|---|---|---|---|---|
| inflow (new) | 17 | 16 | 0 | 1 | 16/16 |
| zap | 16 | 16 | 0 | 0 | 16/16 |
| feerouter | 24 | 23 | 0 | 1 | 23/23 |
| basket | 16 | 16 | 0 | 0 | 16/16 |
| token | 3 | 3 | 0 | 0 | 3/3 |

One survivor in the first run, **closed**: `inflow:I12` (the inflow list's length never advances, so a second inflow
holder overwrites the first). No test had two accounts holding inflow across one accrual. Added
`testFuzz_DDIV4_twoInflowHoldersOneAccrual` and `test_IA2R2_severalInflowHoldersInOneTransaction`; re-run of I12: KILLED
(70 s); checked by hand against the mutant: the full-line test fails `no trader earned in its own transaction: 184839
!= 0` (the over-credit the list prevents). Equivalent: `inflow:I16` (the token's `_earning` reading the whole balance:
an inflow holder's checkpoint is always at the current accumulator mid-transaction, so the balance multiplies a zero
delta; kept as the spec's statement of the rule) and `feerouter:R6` (argued in the list). The runner does not record
killer names for fuzz-only kills (I12's row shows none).

## 9. Results (M's machine, 2026-10-04)

| Run | Result | Time |
|---|---|---|
| `make ci`, merged tree before any change (baseline) | exit 0; 486/486 in 50 suites | 255 s |
| `make ci`, final tree | exit 0; build `-D warnings` clean, sizes OK, 500/500 in 53 suites (commit 5), reqs 107/107 cited | 943 s (commit 5) |
| `make ci` per commit | see the commit table | — |
| `FOUNDRY_PROFILE=ci forge test --match-path test/fullline/ArgusV6FullLineInvariant.t.sol` (unchanged suite) | 18/18, 512 runs × 500 depth (256,000 calls each, 0 reverts) | 1,621 s |
| `make ci-fork` (first, parallel) | 108/122; 12 failures were HTTP 429 from the public RPC, 2 the one-transaction class (§7), 1 a harness bug of mine (D-DIV-3 built the harness with no exclusion list: fixed) | 275 s |
| fork suites re-run one at a time (`-j 1`, 10 s apart), after the fixes | every suite green; the full-line fork suite 4/4 after its header | 691 s + 175 s |
| flipped PoCs on `ia-base` | 0/4 pass (by design, §6) | 71 s compile |
| `make mutate` (5 lists) + I12 re-run | above | 4,185 s + 70 s |

**Sizes** (runtime bytes; limit 24,000; unchanged contracts omitted):

| Contract | Before | After | Δ | Margin |
|---|---|---|---|---|
| ArgusV6Token | 6,426 | 7,559 | +1,133 | 16,441 |
| ArgusV6TokenFactory (embeds the token's init code) | 9,569 | 11,451 | +1,882 | 12,549 |
| ArgusV6FeeRouter | 4,696 | 5,112 | +416 | 18,888 |
| ArgusV6CreatorRegistry | 11,884 | 12,022 | +138 | 11,978 |
| ArgusV6IdentityClaims | 12,051 | 12,079 | +28 | 11,921 |
| ArgusV6Escrow | 14,953 | 14,962 | +9 | 9,038 |
| ArgusV6PartsFactory (embeds the escrow) | 22,376 | 22,385 | +9 | 1,615 |
| ArgusV6Zap | 7,890 | 7,886 | −4 | 16,114 |

The Portal, hook, locker, executor and QuoteRegistry are byte-identical.

**Launch gas** (`test/fullline/ArgusV6FullLine.t.sol`, both sides isolated so the numbers compare):

| Launch | ia-base | IA-R2 | Δ |
|---|---|---|---|
| WALLET, launch / permit | 10,969,428 / 10,953,064 | 11,212,584 / 11,201,168 | +243,156 / +248,104 |
| SPLIT(10), launch / permit | 11,391,883 / 11,441,873 | 11,635,039 / 11,685,029 | +243,156 / +243,156 |
| IDENTITY, launch / permit | 10,933,823 / 10,973,713 | 11,176,979 / 11,211,933 | +243,156 / +238,220 |
| worst case (max) | 12,614,885 | 12,853,343 | +238,458 |

The increase is the token's code deposit (1,133 B × 200 = 226,600) plus the one-time PoolManager read and flag in
`bindHook`. Every typical launch stays ≤ 12M (largest 11.69M, SPLIT(10) permit: 315k margin); the worst case stays
≤ 15M. Cranks moved by about +1k gas.

## 10. Questions for M

1. **The isolate headers in W1 files.** You approved four; `make ci-fork` needed the same line in two more W1 fork
   suites (§7), which I added under the same decision. W1 must keep all six lines when IA-M merges (a one-line
   conflict at most). Any future test that models several transactions inside one Forge test needs the same.
   Confirm, or should W3 instead set `isolate = true` for the whole project in `foundry.toml` (changes every gas
   number the suites report)?
2. **Other flash lenders.** §0.16 scopes the rule to the PoolManager. A marked (excluded) v2/v3 pool that offers flash
   swaps lends the same way: tokens out of it become eligible at once, so a trader could flash-borrow from a marked
   v3 pool and capture `Y / (S + Y)` of its swap's slice exactly as IA2-003 did. Extending the rule to every pool
   flagged by `markPool` is a token-only change (the flag already exists; mutant I15 shows that making EVERY excluded
   sender count, e.g. the Portal, desk and vault, would be wrong). Extend to marked pools, or accept in §15 with the
   bound?
3. **IA2-004 and strays.** No zap leaves a claim at the Zap now. A launch token sent to the Zap outside a zap (§15.24)
   still earns dividends there until a later zap sweeps the tokens, and that claim stays with the Zap's address
   (anyone can push it with `claimDividendsFor(zap)`, and the next caller's `_refund` collects it). Accept as part of
   §15.24, or should the Zap also push its own dividends during each zap?
4. **IA2-007.** I kept the event name `selfCalled` and changed its meaning (counts as activity). Rename to
   `selfActive` in the post-verify bump (a topic-neutral ABI rename, but every indexer's field name changes)?
5. **§7 / runbook text.** The §7 row "Approve a creator's own payout-change request" and the Safe bundle generator (W3)
   should name the third argument (the wallet read from `pendingRequest`). Nothing in `script/` calls it today.
6. **Storage layout.** `ArgusV6Token.isExcluded` moved from a `bool` mapping to the `uint8` `_exclusion` mapping
   (same slot index, same ABI). Any off-chain tool that reads that slot directly reads 1 or 2 instead of `true`.
   None in this repo does; confirm none outside it does.
7. **Same-transaction launches.** A launch's opening buy is inflow for the rest of the launch transaction; if a snipe
   or any taxed swap with a dividend slice ever runs later in that same transaction, the opening-buy recipient does not
   earn on it. Today nothing does (the opening swap is surcharge-only and last); flagging it for the post-verify bump.
8. **Mutation tooling.** `tools/mutate/mutate.py` records no killer names for fuzz-only kills, and its tests list for
   `zap` includes a fork suite, so `make mutate` needs `ARC_RPC_URL`. Fix in the tooling (W3), or leave?
