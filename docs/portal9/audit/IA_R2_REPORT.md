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

## IA-R2b (follow-up, 2026-10-05)

Same branch, on top of `63b83f6f`. Spec v2.24 §0.16 governs. No deploy, no broadcast, no key; RPC read-only
(`ARC_RPC_URL=https://5042.rpc.thirdweb.com`, Foundry home `$TMPDIR/iar2-fhome`) for the fork suites and the zap fork
mutants only. Not pushed.

**M's answers to §10.** Q1: keep the six per-file isolate headers; no project-wide isolate. Q2: extend the inflow rule
to every pool flagged by `markPool`, not to other excluded addresses (item 1). Q3: accepted as part of §15.24; no Zap
change. Q4: rename to `selfActive` (item 2). Q5: the §7 text goes in the post-verify bump; W3 handles the bundle
generator. Q6: accepted; M flags it for Potato's off-chain review. Q7: recorded for the post-verify bump; no code.
Q8: list side here (item 3); W3 fixes `mutate.py`.

| # | Commit | Item |
|---|---|---|
| 1 | `e6de5c63` | Q2: tokens out of a marked pool are inflow too |
| 2 | `a2e2d828` | Q4: `CreatorClaimed.selfCalled` → `selfActive` |
| 3 | (this commit) | this section (item 3 needed no change: see below) |

### Item 1: marked pools are inflow sources

**PoC first, red on `63b83f6f`.** `test/ia/IA2R2Inflow.t.sol::test_IA2R2b_flashFromAMarkedV3PoolCapturesNothing`
(isolated, full line, unit environment). A whale's tokens (y = 718,256,082e18, bought with 200,000 USDC) sit in a
v3-shaped pool that is listed (`addDexFactory(V3_FEE)`) and marked through the real `markPool`; the attacker
(`IA2R2bV3FlashBorrower`) flash-borrows all y through v3's `flash(recipient, amount0, amount1, data)`, makes a 1,000 USDC
taxed v4 buy inside the callback, and repays. Control: the same buy with a 1-wei loan. S = 269,177,583e18.

| | 1-wei loan | loan y, `63b83f6f` (red) | loan y, `e6de5c63` (green) |
|---|---|---|---|
| dividend slice of the buy | 1,400,000 | 1,400,000 | 1,400,000 |
| kept by the attacker | 0 | **1,018,355** (= slice × y/(S+y), exactly) | **0** |
| to TRADER | 1,204,211 | 328,272 | 1,204,211 |

Red run: `[FAIL: IA-R2b: the marked pool's loan earns nothing in its transaction: 1018355 != 0]`. After the fix the
loan is repaid, only the bought tokens remain, the ledger check (`_checkLedger`: no inflow survives, cohort exact,
`rawLiability − Σ pendingOf ≤ holders + 2`, I-3) passes, and next transaction the bought tokens earn pro rata.

**Fork variant: not added; unit mock.** A v3 pool holding a launch token cannot exist on the Arc fork: launch tokens
exist only after a launch on this line, which no fork state contains (the fork suites launch their own). The mock's
flash fee is 0; a real v3 fee only adds to the borrower's cost, not to what it captures.

**Fix** (`src/ArgusV6Token.sol`, NatSpec in `IArgusV6Token` and `ArgusV6RewardAccounting`). `markPool` now writes a
third exclusion flag, `EXCLUDED_MARKED_POOL = 3` (`_exclude(account, flag)`; the Portal's launch-transaction `exclude`
still writes `EXCLUDED = 1`), and `_update` passes `fromFlag >= EXCLUDED_POOL_MANAGER` to `moveInflow`: the PoolManager
(2) and marked pools (3) are inflow sources, nothing else. The flag is read from the slot `_update` already loads, so
no extra storage read. No change to the library's logic.

**Unit test** `test/p1b/ArgusV6Token.t.sol::test_IA2R2b_markedPoolOutflowIsInflowOtherExcludedIsNot` (one Forge
transaction): before the mark the pool is an ordinary holder (no inflow); after it, 40e18 out of it is inflow; payouts
from the Portal, vault, desk and escrow are not; an accrual pays BOB on its 10e18 only; returning the 40e18 to the pool
clears the total.

**Consequence (same class as §0.16's, for the post-verify bump with Q7):** launch tokens bought from a marked v2/v3
pool earn nothing on later accruals in the same transaction (e.g. the v4 leg of a v3→v4 arbitrage).

### Item 2: `selfActive`

`CreatorClaimed(..., bool selfActive, bool byCreatorOfRecord)`: event, `ArgusV6Escrow`'s local and emit, interface
NatSpec, `test/ia/IA2R2Info.t.sol` (test renamed `test_IA2R2_007_008_selfActiveMeansCountedAndMarkActiveEmits`),
the p1b escrow comment. Same types, same topic. The spec copies and earlier reports still say `selfCalled` (untouched).

### Item 3: `zap.json` and the fork suite: kept

Run with `test/p2b/fork/ArgusV6P2bFork.t.sol` removed from `zap.json` and `ARC_RPC_URL` unset: **7/16 killed, 9
survived** (Z3, Z4, Z5, Z6, Z7, Z8, Z9, Z13, Z16). The same nine with the fork suite listed (read-only RPC): **9/9
killed**. So the fork suite stays; `zap.json` is unchanged. Killers:

| Mutant | Killed only by (fork suite) |
|---|---|
| Z3, Z4, Z7, Z8 (minOut / minTokensOut / minBasketOut) | `test_fork_R_BSK_5_zapSlippageBounds` |
| Z5 (leftover pay token kept) | `test_fork_BSK_3_constituentCapGasTable`, `test_fork_R_BSK_5_zapBuySellUsdcEurc`, `test_fork_R_BSK_5_zapSweepsStrayAndPaysTheRecipient` |
| Z6, Z9 (leftover launch tokens kept; constituents to `msg.sender`) | `test_fork_R_BSK_5_zapSweepsStrayAndPaysTheRecipient` |
| Z13, Z16 (basket minted to / launch leg settled from the caller) | 5 of the 8 fork tests (checked by hand: the runner recorded no names) |

**Tooling defect found (W3, with Q8):** the runner recorded no killer for Z13 and Z16 although five tests failed. Its
`failing_tests` regex `^\[FAIL[^\]]*\] (\w+)\(` stops at the first `]`, and these failures carry one inside the reason
(`ERC20InsufficientBalance(..., 10000000000000000000 [1e19])`). Same blind spot as the fuzz-only case.

### Results (M's machine, 2026-10-05)

| Run | Result | Time |
|---|---|---|
| `make ci`, `ARC_RPC_URL` unset, at `a2e2d828` | exit 0; build `-D warnings` clean, sizes OK, **502/502 in 53 suites**, reqs 107/107 cited | 205 s |
| `FOUNDRY_PROFILE=ci forge test --match-path test/fullline/ArgusV6FullLineInvariant.t.sol` | **18/18**, 512 runs × 500 depth (256,000 calls each, 0 reverts) | 1,350 s |
| fork, `--threads 1`, one at a time: p1b (token, escrow) | 8/8 | 4 s |
| fork: p1c (the hook's accrual into the token) | 8/8 | 3 s |
| fork: p2b (zap, baskets) | 8/8 | 31 s |
| fork: p8diff `P8DiffLedgerFork` (the ledger / inflow vs Portal 8) | 1/1 | 4 s |
| fork: full line | 4/4 | 180 s |
| `mutate.py --target inflow,token,zap --jobs 2`, `ARC_RPC_URL` unset (zap list without its fork suite) | below | 1,588 s |
| zap Z3–Z9, Z13, Z16 with the fork suite | 9/9 killed | 1,463 s |

**Mutation** (`make mutate-check`: 12 lists, 224 mutants, all valid):

| List | Generated | Killed | Survived | Equivalent | Score |
|---|---|---|---|---|---|
| inflow | 21 | 20 | 0 | 1 (I16, as before) | 20/20 |
| token | 3 | 3 | 0 | 0 | 3/3 |
| zap (with its fork suite) | 16 | 16 | 0 | 0 | 16/16 (7 without the fork suite) |

Inflow list changes: **I15 re-anchored** to the new comparison (`fromFlag >= EXCLUDED_POOL_MANAGER` → `fromFlag != 0`:
the check applied to every excluded sender), **I18** (`markPool` writes plain `EXCLUDED`: the marked-pool check
removed), **I19** (`>=` → `==`: the PoolManager only), **I20** (`>=` → `>`: marked pools only), **I21** (the Portal's
launch-transaction exclusions written as marked pools). All killed.

**Gas** (the same files, run on a `git archive` of `63b83f6f` and on `a2e2d828`; isolated):

| Transaction | IA-R2 (`63b83f6f`) | IA-R2b | Δ |
|---|---|---|---|
| transfer, holder → new holder | 97,489 | 97,492 | +3 |
| transfer, holder → holder | 57,991 | 57,994 | +3 |
| buy 500 USDC (first / again) | 237,828 / 195,068 | 237,831 / 195,071 | +3 / +3 |
| sell ¼ of balance (first / again) | 197,673 / 198,556 | 197,676 / 198,559 | +3 / +3 |

| Launch (plain quote; `launch` / `launchWithPermit`) | IA-R2 | IA-R2b | Δ |
|---|---|---|---|
| WALLET | 11,212,584 / 11,201,168 | 11,259,687 / 11,248,271 | +47,103 / +47,103 |
| SPLIT(10) | 11,639,987 / 11,685,041 | 11,687,090 / 11,732,132 | +47,103 / +47,091 |
| IDENTITY | 11,176,979 / 11,211,933 | 11,224,082 / 11,259,036 | +47,103 / +47,103 |
| **typical max** (basket SPLIT(10) permit) | 11,734,921 | **11,782,024** | +47,103 (217,976 under 12M) |
| **worst case** (max of four) | 12,853,331 | **12,905,156** | +51,825 (2,094,844 under 15M) |

The launch increase is the token's code deposit (+233 B × 200 = 46,600) plus a little execution. The 24 crank calls moved by
−854 to +24 gas.

**Sizes** (runtime bytes; limit 24,000):

| Contract | IA-R2 | IA-R2b | Δ | Margin |
|---|---|---|---|---|
| ArgusV6Token | 7,559 | 7,792 | +233 | 16,208 |
| ArgusV6TokenFactory | 11,451 | 11,685 | +234 | 12,315 |
| ArgusV6Escrow | 14,962 | 14,962 | 0 | 9,038 |
| ArgusV6PartsFactory | 22,385 | 22,385 | 0 | 1,615 |

The escrow rename touched only an event parameter name and a local: bytecode-identical size.

### Questions for M (IA-R2b)

1. **Q6 follow-up for Potato's review:** `_exclusion` now holds 1 (excluded), 2 (the PoolManager) or **3 (a marked
   pool)**. A tool reading the slot directly sees 3 for marked pools; `isExcluded` is unchanged.
2. **The consequence widens with item 1** (above): tokens bought from a marked v2/v3 pool earn nothing later in the
   same transaction. Fold it into the Q7 text in the post-verify bump?
3. **Runner regex (W3):** add the `[FAIL ...]` bracket defect (Z13, Z16 above) to W3's `mutate.py` fix alongside
   the fuzz-only case.
4. **Fuzz coverage:** `testFuzz_IA2R2_ledgerExactAndSolventUnderInflow` has no marked-pool flash operation; item 1 is
   proven by the deterministic PoC, the p1b unit test and four killed mutants. Add a fuzz op (changes the fuzz's
   operation mix), or leave?

## IA-F2 (2026-10-05): IA-V-A's V-A-01 (High) and V-A-03 (Low)

Branch `portal9/iaf-2`, from the local `portal9/ia-fixed` at `fe2b10ad` (M confirmed this base; it is not on origin).
Not pushed.

### Commits

| Commit | What |
|---|---|
| `668f2c5c` | V-A-01 fix (deny-by-default) and V-A-03 dedupe; NatSpec; the V-A-01 regression and V-A-03 gas tests; the p1b test flipped; p1b token/escrow unit contracts isolated; p8diff V6 harness; inflow mutants |
| `a9c2005b` | A3: the inflow fuzz gets three ops and a capture property |
| `7067c32e` | A7 and A9 |
| `a316f50c` | A2 and A4 (fork) |
| `09c8e3fb` | I13 and I18 recorded as equivalent |
| `77143667` | this section |

### V-A-01: the fix

`ArgusV6Token._update`: the inflow source is `fromFlag != 0` (was `fromFlag >= EXCLUDED_POOL_MANAGER`, i.e. flags 2
and 3). The library's parameter `fromPool` is now `fromExcluded`. Flags 2 and 3 are still written (`bindHook`,
`markPool`) but no longer change any behaviour (question 1).

**Every excluded address, and what it can send to an eligible account** (enumerated before coding, from
`ArgusV6Portal._deployAndBind` step 6, the token's constructor and `markPool`). The consequence of deny-by-default is
the same for every row: the recipient does not earn on those tokens for the rest of that transaction, and earns on
them fully from the next one.

| Excluded sender | Outflow to an eligible account | Under deny-by-default |
|---|---|---|
| PoolManager (flag 2) | `take` | unchanged (already inflow) |
| Marked pools (flag 3) | `flash`, flash swap, LP withdraw | unchanged (already inflow, IA-R2b) |
| **PositionManager** | `SWEEP` to any address, no lock needed (V-A-01) | swept tokens are inflow: **V-A-01 closed** |
| TakeoverDesk | `approve` returns the deposit to the applicant (Safe); `_withdraw` pays a credited refund | that refund earns nothing for the rest of its transaction |
| FeeRouter | `withdraw(leg, token)`, permissionless, to the buyback/team wallet | the wallet's receipt earns nothing for the rest of that transaction |
| Locker | pays only the executor and the PositionManager (both excluded) | no eligible recipient: no effect |
| LaneExecutor | pays only dEaD, the locker, the escrow and the PoolManager (all excluded) | no effect |
| Lock vault | placeholder (`IArgusLockVault`) | any future same-transaction release is inflow: **V-A-06 closed by construction** |
| Portal | after launch holds no launch token; the opening buy is paid out of the PoolManager | no effect |
| Escrow, hook, IdentityClaims | move no launch token | no effect |
| dEaD, the token itself | no code path sends from them | no effect |

No path breaks safety or accounting, so no STOP was needed. The ledger arithmetic does not depend on the sender: an
excluded-to-eligible transfer raises `eligibleSupply` and `inflowTotal` by the same value, so
`inflowTotal <= eligibleSupply` and `balance - inflow >= 0` still hold. An excluded-to-excluded transfer moves no
inflow.

**What deny-by-default broke: test expectations only.** `make ci` on the first tree had 15 failures, all in
non-isolated suites, which are one Forge transaction:
- **p1b token (10) and p1b escrow (3).** `P1bBase._give` hands out tokens from the Portal, an excluded address, so
  every `_give`n balance was inflow for the rest of the test.
  - Isolated (`FOUNDRY_ISOLATE=true`), all 13 pass unchanged.
  - Fix: both unit contracts are now isolated (`/// forge-config: default.isolate = true`).
  - The two token tests that need inflow visible across several steps (`test_IA2R2_markPoolDropsThePoolsInflow` and
    the flipped test) run those steps in one external self-call (`this.oneTx_...`), which is one transaction.
  - **`test/p1b/ArgusV6Escrow.t.sol` is outside my owned list.** The only change there is the header and its
    comment; it is not on the do-not-edit list.
- **p8diff (2).** The V6 harness's `endTx()` simulates the transaction end by clearing transient slots by hand, and it
  did not clear the new "listed" marker.
  - That is a harness gap; on chain the EVM clears every transient slot.
  - Fixed. The harness now also models deny-by-default (it applied the old PoolManager-only rule).
  - `testFuzz_DDIV1_sameLedgerEveryStep`, which runs an excluded `SIDE` address's outflow across `endTx()`, still
    equals Portal 8 at every step.

### V-A-01: the regression test, red then green

`test/ia/IAVAPosmSweep.t.sol` uses the real v4 PoolManager and the **real v4-periphery PositionManager** from the unit
fixture (`IntegrationUnitBase`), on the real line. It compares each trade with the same trade without the loan, from
one snapshot. All three tests fail on `fe2b10ad` and pass here:

| Test | Slice | y/(S+y) of the slice | Trader kept, `fe2b10ad` | Trader kept, IA-F2 | TRADER got, `fe2b10ad` / IA-F2 / control |
|---|---|---|---|---|---|
| `test_IAVA_posmSweepLaundersPoolManagerInflow` (buy; S = 338.2M, y = 655.2M) | 1,400,000 | 923,333 | **923,333** | **0** | 423,613 / 1,244,179 / 1,244,179 |
| `test_IAVA_posmSweepLaundersPoolManagerInflowSell` | 772,418 | 509,788 (y+b)/(S+y) | **509,788** (control 221,616) | **221,616** | 233,399 / 489,497 / 489,497 |
| `test_IAVA_posmSweepLaundersMarkedPoolInflow` (marked v3 loan → PositionManager → SWEEP) | 1,400,000 | 920,475 | **920,475** | **0** | 426,153 / 1,244,179 / 1,244,179 |

The capture before the fix is exactly `y/(S+y)` of the slice, IA2-003's 66%.

**Fork, A2.** `test/ia/fork/IAVAFork.t.sol::test_IAVA_fork_posmSweepLaundersPoolManagerInflow` runs on Arc's
PositionManager `0x6049…f82b` at 23,926,200. Red under the old predicate: 923,333 kept, `923333 != 0`. Green here: 0
kept, TRADER 1,244,179 = control.

**Flipped p1b test.** `test_IA2R2b_markedPoolOutflowIsInflowOtherExcludedIsNot` is now
`test_IAF2_everyExcludedSenderIsAnInflowSource`. It checks:
- out of the Portal, vault, desk, escrow, locker, executor, IdentityClaims, router and hook: inflow (13e18);
- out of a marked pool: inflow (40e18);
- excluded to excluded: none;
- the accrual pays only the 110e18 that earn;
- inflow sent back to an excluded address leaves the total.

### V-A-03: dedupe and gas (no cap)

`_listPush` writes a transient per-account "listed" marker (`INFLOW_LISTED_SLOT`), so an account is pushed at most
once per transaction. Its re-checkpoint is unchanged: the loop still skips entries whose inflow is 0.

`test/ia/IAVAInflowGas.t.sol::test_IAVA_inflowListGas`: the gas of a taxed buy after `n` inflow holders were listed
earlier in the same transaction.

| n inflow holders | 1st later buy | 5th later buy |
|---|---|---|
| 0 | 215,143 (first touch of the transaction: cold) | 86,685 |
| 10 | 109,059 | 109,005 |
| 100 | 309,944 | 309,887 |
| 500 | 1,202,762 | 1,202,697 |

- That is **2,232 gas per listed holder per later accrual** (5th buy, n=500 vs n=0), linear. k = 1 and k = 5 cost the
  same per accrual, so a transaction with k later accruals pays about k × 2,232 × n.
- **IA-V-A's two-call case.** A lone buy costs 237,339. With 1.5× that (356k) and no list, the second call succeeds.
  After a first call in the same transaction listed 500 holders, the same 1.5× budget **reverts (out of gas)**. Per
  M, documented, not capped.
- `test_IAVA_inflowListDedupe`: the later buy after 1 take-and-return round trip costs 86,684; after 200 round trips,
  86,694.
- Without the dedupe (mutants I22 and I23), the 200 duplicate entries would each be re-checkpointed; both mutants are
  killed by this test.

### More tests (IA-V-A §3)

**A3.** `testFuzz_IA2R2_ledgerExactAndSolventUnderInflow` gains three ops:
- (8) a flash from a marked v3 pool;
- (9) `IAVAMarkMidTx`: a buy whose output goes to a not-yet-marked pool, then `markPool` on it, then an accrual, all
  in one transaction;
- (10) the PositionManager hop (buy or sell).

It also gains the **capture property**: after every loan op (3, 4, 8, 10), the borrower's pending rises by at most
`slices × b0 / S0 + 2`, where `b0` and `S0` are its balance and the eligible supply before the transaction.
- Under the old predicate the fuzz fails on its first run ("PositionManager hop: … 5059 > 2").
- Here: green at 512 runs (default profile, `make ci`) and at 5,000 runs (`FOUNDRY_PROFILE=ci`).

**A4.** `test_IAVA_fork_markedV3PoolFlashCapturesNothing`:
- after a fork launch, a **real Uniswap v3 pool** for the launch token is created through Arc's v3 factory
  `0xf0db…918` (`createPool`, `initialize`), funded with full-range liquidity (636.3M tokens and 10,000 USDC), the
  factory listed and the pool marked;
- the borrower flashes 636.3M tokens and pays the real 0.3% fee from its own tokens;
- its share equals its 1-wei-loan control (9,959 both), and TRADER's share is unchanged.

The pre-fix capture would have been 905,787 of the 1,400,000 slice. This test passes on both predicates, because the
loan is direct; IA-R2b already covered that.

**A7.** `test_IAVA_probePassingFactoryStillFreezesDistribute`: a factory answers `isBasket(0) == false` and reverts
for anything else. The setter accepts it, and `distribute(USDC)` then reverts. The value is one-shot, so the Safe
cannot replace it. This documents the bound that the checker closes.

**A9.**
- `test_IAVA_approveAfterSameWalletReRequestApplies`: a cancel and a re-request of the same wallet, then the approval
  applies.
- `test_IAVA_approveAfterRecoverOrCtoReverts`: after `recoverLeg`, and separately after the desk's `ctoApply`, the
  pending request is cleared, so the approval reverts `NoPendingRequest(0)` and the recovery or takeover stands.

### Mutation

`make mutate-check`: 14 lists, 244 mutants, all valid.

| List | Generated | Killed | Survived | Equivalent | Score |
|---|---|---|---|---|---|
| inflow | 22 | 19 | 0 | 3 (I13, I16, I18) | 19/19 |
| token | 3 | 3 | 0 | 0 | 3/3 |

Inflow list changes:

| Mutant | Change | Result |
|---|---|---|
| **I15** | now "IA-F2 reverted: only flags 2 and 3" (`fromFlag != 0` → `>= EXCLUDED_POOL_MANAGER`) | killed by the three `test_IAVA_posmSweep…` tests, `test_IAF2_everyExcludedSenderIsAnInflowSource` and the fuzz (M's requirement) |
| **I19** (`== 2`) | re-anchored on `toEligible, fromFlag != 0` | killed |
| **I20** (`> 2`) | re-anchored on `toEligible, fromFlag != 0` | killed |
| I7, I8, I10 | re-anchored on `fromExcluded` | killed |
| **I21** | **retired** (launch exclusions flagged 3), reason in the list's `retired` field | under deny-by-default flags 1 and 3 behave alike in `_update`; the only remaining effect is `bindHook` refusing the PoolManager, a kill that tests nothing about inflow |
| **I22, I23** (new) | the dedupe check removed / the marker never set | killed by `test_IAVA_inflowListDedupe` |
| **I13, I18** | flags 2 and 3 never written | **now equivalent** (reason in the list): every non-zero flag is an inflow source, `_exclusion` is private, `isExcluded` and `markPool`'s idempotency read `!= 0`. See question 1 |

### Results (M's machine, 2026-10-05)

| Run | Result | Time |
|---|---|---|
| `env -u ARC_RPC_URL make ci` (final code tree) | exit 0. Build `-D warnings` clean, sizes OK, **547/547 in 60 suites**, reqs 107/107 cited | 183 s |
| `make audit-index` at `09c8e3fb` | **1 miss**: index line 251 names `test_IA2R2b_markedPoolOutflowIsInflowOtherExcludedIsNot`, renamed here to `test_IAF2_everyExcludedSenderIsAnInflowSource`. With that row renamed (scratch `--index`), 238/238. IA-M2 updates the index | — |
| `FOUNDRY_PROFILE=ci make fullline-invariants` | **18/18**, 512 runs × 500 depth, 0 reverts | 1,094 s |
| fork, `--threads 1`, one at a time: p1b | 8/8 | 5 s |
| fork: p1c | 8/8 | 5 s |
| fork: p2b | 8/8 | 32 s |
| fork: `P8DiffLedgerFork` | 1/1 | 5 s |
| fork: `IAVAFork` (A2, A4) | 2/2 | 8 s |
| fork: full line | **2/4**: `e2e_eurc` and `e2e_basket` fail the old 12M assertion (below); `e2e_usdc` and `gas_worstCase` pass | 139 s |
| `make mutate TARGET=inflow JOBS=2` + I13, I18 re-run | above | 2,291 s + 194 s |
| `make mutate TARGET=token JOBS=2` | 3/3 | 156 s |

### Gas (against `fe2b10ad`)

Measured on a `git archive` of `fe2b10ad` and on this branch, with the same test files; isolated.

**Transactions** (`IA2R2Gas`):

| Transaction | `fe2b10ad` | IA-F2 | Δ |
|---|---|---|---|
| transfer, holder → new holder | 97,492 | 97,477 | −15 |
| transfer, holder → holder | 57,994 | 57,979 | −15 |
| buy 500 USDC (first / again) | 237,831 / 195,071 | 238,129 / 195,369 | +298 / +298 |
| sell ¼ of balance (first / again) | 197,676 / 198,559 | 197,643 / 198,526 | −33 / −33 |

The buy pays the marker (keccak, `tload`, `tstore`) on its recipient's first push.

**Launch, unit** (`test/fullline/ArgusV6FullLine.t.sol`):

| Launch | `fe2b10ad` | IA-F2 | Δ |
|---|---|---|---|
| **typical max** (basket SPLIT(10) permit) | 11,925,281 | **11,942,627** | +17,346 (57,373 under the 12M target; 557,373 under the 12.5M limit) |
| **worst case** (max of four) | 13,049,251 | **13,061,875** | +12,624 (1,938,125 under 15M) |

**Launch, fork** (Arc, `test/fullline/fork/ArgusV6FullLineFork.t.sol`):

| Launch | `fe2b10ad` | IA-F2 | Δ |
|---|---|---|---|
| EURC SPLIT(10) permit (`e2e_eurc`, M's known failure) | 12,003,405 | **12,016,041** | +12,636 |
| basket SPLIT(10) permit (`e2e_basket`) | 11,999,359 | **12,007,563** | +8,204: **newly over the old 12M assertion** |
| worst case | 13,150,287 | 13,162,923 | +12,636 |

Both fork typical launches are under the new 12.5M hard limit. The old assertion `TYPICAL_GAS = 12_000_000` in
`test/fullline/FullLineFlow.sol` is IA-M's to update on ia-fixed. Once it is at 12.5M, both pass.

The launch increase is mostly the token's code deposit (+61 B × 200 = 12,200).

### Sizes (runtime bytes; limit 24,000)

| Contract | `fe2b10ad` | IA-F2 | Δ | Margin |
|---|---|---|---|---|
| ArgusV6Token | 7,792 | 7,853 | +61 | 16,147 |
| ArgusV6TokenFactory | 11,685 | 11,806 | +121 | 12,194 |

### For the post-verify bump: §15 lines (listed, not written)

1. **V-A-05.** Unmarked v2/v3 pools and non-markable lenders (a Balancer vault, a lending market) are eligible
   holders. A loan from one is not inflow, so the borrower earns on it in its transaction. The lender's own earning
   falls by the same amount, so other holders lose nothing; what moves is the lender's share (for an unmarked pool,
   the router's future `poolForfeitRaw`). The protection of a v2/v3 pool depends on a keeper running `markPool`.
2. **Deny-by-default.** Launch tokens an eligible account receives from **any** excluded address earn nothing on
   later accruals in the same transaction, and fully from the next one. That covers the PoolManager, a marked pool,
   the PositionManager (`SWEEP`), a desk refund, a router withdrawal and a future vault release. §0.16's "out of the
   PoolManager" becomes "out of any excluded address". IA-R2b's marked-pool wording is subsumed.
3. **V-A-06** (vault review item G5) is closed in the token: a vault's same-transaction release can no longer launder
   a loan. The G5 review item becomes informational.
4. **V-A-03.** The re-checkpoint list is deduped per account per transaction and not capped: about 2,232 gas per
   inflow holder per later accrual in the same transaction (n = 500: about 1.2M per later swap). A batch that creates
   n inflow holders and then swaps k times pays about k × n × 2,232. A caller that estimates gas without the list can
   run out (shown).

### Not written

None. Every test IA-F2 was asked for (step 1 and A2, A3, A4, A6, A7, A9) is written and run.

### Questions for M (IA-F2)

1. **Flags 2 and 3 are now labels only** (I13 and I18 are equivalent).
   - Keep them? They record what the address is for a reader of storage, and `bindHook` still requires the
     PoolManager at flag 1 before it writes 2.
   - Or drop to one flag? That removes the two equivalent mutants and the `EXCLUDED_POOL_MANAGER` /
     `EXCLUDED_MARKED_POOL` constants, saves a few bytes, and changes no behaviour.
   - Recommendation: keep them until the post-verify bump, then decide with Potato's storage-reading tool in view.
2. **`test/p1b/ArgusV6Escrow.t.sol`** (outside my list) got the isolate header. Confirm, or have its owner take it.
3. **`e2e_basket` on the fork** now crosses the old 12M assertion by 7,563, on top of `e2e_eurc`'s known failure.
   Both are under 12.5M. Please include it in IA-M's threshold update.
