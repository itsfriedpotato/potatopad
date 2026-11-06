# Portal 9 remediation IA-R1 (window W1): report

Run IA-R1, 2026-10-04/05. Branch `portal9/ia-fix-1`, made from `origin/portal9/ia-base` (`4f507edc`) after
`git fetch origin` (checked: ia-base `4f507edc`, ia-1 `3471bb2e`, ia-2 `86f96918`, ia-3 `c1937550`; working tree
clean), then `git merge --no-ff` of `origin/portal9/ia-1`, `ia-2`, `ia-3` in that order: three clean merges, no
conflict (`ed544b02`, `e08219dd`, `c7a2b992`). The merges change no `src/` byte (`git diff ia-base..c7a2b992 --
contracts-portal9/src` is empty), so every "before" figure below is ia-base's.

Spec **v2.24** (`ARGUS_PORTAL9_PRD_FINAL_v2.24_2026-10-04.md`, 222,254 bytes, SHA-256 `3a9c5bf5…7a72923b`, both
measured, match). Read: §0.16 first, then §5, §6.1, §6.2, §6.5, §6.8, §6.14, §9; `IA1_FINDINGS.md`;
`IA3_FINDINGS.md` (IA3-001, IA3-002, IA3-007).

**Rules kept.** No deploy, broadcast or key. RPC: read-only fork reads through `ARC_RPC_URL=https://5042.rpc.thirdweb.com`,
Foundry home `$TMPDIR/iar1-fhome` seeded with a copy of the existing RPC cache. Merge commits only, nothing rewritten,
not pushed. Compiler settings untouched. `make ci` green at every commit (table in Results). Every contract < 24,000
bytes; Portal margin 1,721 (≥ 1,500).

**Files outside the brief's list that I changed (one), and why.** `test/p4a/mocks/MockPositionManager.sol`: the
unit-test stand-in for v4-periphery's PositionManager, documented as running "the SAME action encoding the locker
sends". The locker now sends `DECREASE_LIQUIDITY` and `TAKE_PAIR`, so the mock had to run them (as the real one does,
`_decrease` / `_takePair` + `_getFullCredit`); without it 24 executor tests fail `UnsupportedAction(1)`. Mock-only,
no assertion changed. Question 6.

## Commits

| # | Commit | Item |
|---|---|---|
| 1 | `3ab152fe` | 1(a) IA1-001 = IA3-001 layer 1: the hook refuses donations |
| 2 | `85d7b452` | 1(b) layer 2: the locker resolves both signs (+ 1(e) the layer-2 unit test) |
| 3 | `57854bbf` | 1(c) IA3-002: `LiquidityAdded` reports the principal |
| 4 | `77a1551f` | 1(d) full-line invariants: donate action, I-12 `DeltaNotNegative` check |
| 5 | `51222c8d` | 2 IA1-002: at most one current-price pool per route |
| 6 | `4a20f80b` | 3 IA1-003: `isReserved(token, 0)` false for a non-launch |
| 7 | `0ca05796` | 4 IA1-004: TWAP readers' rounding NatSpec |
| 8 | `277a66e0` | 5 IA3-007: stale PROVISIONAL comments in the executor |
| 9 | (this) | mutation lists and this report (no `src`/`test` change: `make ci` as commit 8) |

## Fixes

### 1(a) — the hook refuses donations (IA1-001 = IA3-001, layer 1)

- **Diff.** `ArgusV6TaxHook.HOOK_FLAGS` gains `Hooks.BEFORE_DONATE_FLAG`: **0x28CC → 0x28EC**. New
  `beforeDonate(...) external pure` that always reverts `DonationRefused()` (new error in `IArgusV6TaxHook`). It is
  `pure` and checks no caller: whoever calls it, it refuses. A refused donation surfaces from the PoolManager as
  `WrappedError(hook, IHooks.beforeDonate.selector, DonationRefused(), HookCallFailed())` (v4-core `Hooks.callHook`).
  `ArgusV6Portal.HOOK_FLAGS` (its step-5 `HookMismatch` check) → 0x28EC; it stays a literal (importing the hook
  would tie the Portal's metadata hash to the hook source) and the launch tests prove the two agree.
  `script/HookSaltMiner.sol`: `FLAGS` → 0x28EC; `MASK` stays 0x3FFF, which is v4's `Hooks.ALL_HOOK_MASK` (the 14
  permission bits; it does not change with the flags). Both remain literals because the miner's inline assembly reads
  them; a test asserts `FLAGS == ArgusV6TaxHook.HOOK_FLAGS` and `MASK == Hooks.ALL_HOOK_MASK`.
  `tools/mine-hook-salt`: only its docstring named the bits (it shells out to `MineHookSalt.s.sol`, which uses
  `HookSaltMiner`). Tests that deploy a hook at a hand-built `…28CC` address now use `…28EC`: `P1cBase`, P1c fork,
  `P4aBase`, P4a fork, `P4bForkBase`, `P8DiffSurchargeReplay`; tests asserting the bits: `ArgusV6TaxHook.t.sol`,
  `ArgusV6PortalWiring.t.sol` (`test_B2_minedHookSaltCarries0x28CC` renamed `…0x28EC`). Every test that mines a salt
  goes through `HookSaltMiner` (P1dBase, IntegrationBase, the fork suites, the deploy-script tests), so they follow
  `FLAGS`. Left alone on purpose: `test/p2b/ArgusV6Zap.t.sol:38` (`IHooks(address(0x28CC))` is a mock pool key, no
  hook deployed; W2's file) and `test/p1a/ArgusV6QuoteRegistry.t.sol:598` (any hooked address).
- **Tests.** New `test/ia/IAR1DonationRefused.t.sol`: the bits and the miner constants; `beforeDonate` reverts for any
  caller and arguments (fuzz, 512 runs); every donation through the PoolManager, any account, either currency, both or
  neither, both token orderings, is refused (fuzz, 512 runs). Flipped PoCs: `test_IA1_001_…`, `test_IA3_001_…`,
  `test_IA3_002_…`, and the Arc fork `test_IA3_001_fork_…` (below).
- **Chosen.** No caller check in `beforeDonate`: a donation has no legitimate use (LP fee 0), so there is nothing to
  allow. Cost: hook +99 bytes; HookFactory +99 (it embeds the hook's creation code).

### 1(b) — the locker resolves both signs (layer 2)

- **Diff, locker.** `increaseLiquidity` keeps its signature and 3-value return (so `test/p1b/mocks/P1bMocks.sol`, not
  mine, still compiles). One PositionManager call with seven actions:
  `DECREASE_LIQUIDITY(id, 0)` (a poke: removes nothing, credits any fee the position accrued) → `TAKE_PAIR(c0, c1,
  locker)` (that credit, to the locker) → `INCREASE_LIQUIDITY` → `SETTLE(c0/c1, OPEN_DELTA, payerIsUser=false)` →
  `SWEEP(c0/c1, executor)`. After the poke the delta can only be a debt, so `SETTLE(OPEN_DELTA)` can never meet a
  credit: the sign is resolved by construction, not by a branch. The residue now goes **straight to the executor**
  (it used to go to the locker and be forwarded), and the principal is measured on the executor's balance
  (`used = have − back`, saturating as before). Only the credit lands at the locker; it is forwarded to the executor
  in the same call and reported by a new `CreditReturned(positionId, amount0, amount1)` event (emitted only when
  non-zero). The locker ends every call holding nothing. Split into `_add` / `_unlockData` helpers (stack depth).
  Pinned v4-periphery checked: `_decrease` accepts 0 liquidity ("will credit the caller with any underlying fees"),
  `_take` returns early on 0, and a 0-delta `modifyLiquidity` calls no hook (our hook has no remove bits; the
  outside-liquidity gate is unaffected because it gates `liquidityDelta > 0` only).
- **Diff, executor.** `_addLiquidity` also returns `quoteBack`, everything the add returned in quote (residue +
  credit). New `_refundLiquidity` sends all of it back to the LIQUIDITY lane through the existing `refundBudget`
  path. `refundBudget` reverts `RefundExceedsDrawn` above `drawn[LIQUIDITY]`, which a refund up to this crank's own
  `draw` can never hit; only when `quoteBack > draw` (a credit) does the executor read `drawn` (through a one-function
  interface declared in its own file: `IArgusV6EscrowDrawn`, because `drawn` is public on the escrow but not in W2's
  `IArgusV6Escrow`) and, if the credit exceeds everything the lane ever drew, pays the part above `drawn` to the escrow
  as plain income (R-ESC-9, as any donation) instead of reverting the crank. A launch-token credit arrives at the
  executor and joins that launch's token residue (R-EX-4: the LIQUIDITY lane's tokens, never sold, offered to the next
  add). The executor ends every call holding no quote. Question 1, question 2.
- **1(e), the test that shows layer 2 apart from layer 1.** `test/ia/IAR1LockerCredit.t.sol`. **How the credit is
  made without a donation:** the pool's `feeGrowthGlobal{0,1}X128` (PoolManager `Pool.State`, offsets 1 and 2 of the
  pool's state slot, `StateLibrary` layout) is raised with `vm.store` by exactly `ceil(F · 2^128 / L)`, `L` being the
  position's liquidity, so the position has accrued exactly `F` of fees (the helper asserts it); the PoolManager is
  given `F` of that currency so it stays solvent, as a donation's settle would have left it. No `donate` call, no
  hook involved. Four tests: a quote credit of 2× the add's quote principal (the freeze condition): the crank adds
  exactly the control's liquidity, `LiquidityAdded` reports the control's principal, the LIQUIDITY budget and
  `ExecutorRefund` grow by exactly `F` and `drawn[LIQUIDITY]` falls by `F`; a token credit of 2× the token principal:
  it joins the residue, and the next crank conserves it (`residue' = residue + bought − added`); a quote credit above
  everything drawn plus a token credit: `drawn[LIQUIDITY]` refunded to 0, every unit of the credit reaches the
  escrow; and the locker alone (as the executor): same growth as the control, principal not net of the credit,
  residue + credit to the executor, `CreditReturned` exact, locker empty. Every test also asserts the locker, the
  executor (quote) and the PositionManager hold nothing. Arc fork: `test_IAR1_fork_creditResolvedByTheLockerOnArc`
  (same method on Arc's PoolManager, through Arc's **real** PositionManager `0x6049…f82b`, block 23,926,200).
  **The method reproduces the freeze on ia-base:** run against ia-base's `src`, the three unit tests that crank fail
  because the crank does not execute, and the Arc test fails with `DeltaNotNegative(0x3600…0000)` (USDC) from Arc's
  PositionManager, the PoC's exact revert (Results).
- **Disclosure.** Commit 1's version of the Arc fork PoC asserted 5 of 5 later LIQUIDITY cranks *execute*; `make ci`
  does not run fork suites, so this surfaced only in commit 2's fork run: on Arc 3 of the 5 legitimately skip (one
  100-USDC round per window). Commit 2 corrects the assertion to "none of the 5 reverts, and they execute" (2 executed),
  which is the regression property (the PoC had 5 of 5 revert). History not rewritten.

### 1(c) — `LiquidityAdded` reports the principal (IA3-002)

- **Diff.** `_addLiquidity` takes `quoteAdded` / `tokensAdded` from the locker's measured principal (`used0/used1` in
  pool orientation), capped at what was handed in, instead of "handed in minus what came back" (which counted a
  credit as un-added). The quote that came back is refunded whole, per 1(b).
- **Tests.** `IAR1LockerCredit` asserts the event equals the undonated control under a quote credit and under a
  token credit; the flipped `test_IA3_002_…` asserts the small donation is refused and the crank reports and books
  exactly the control.

### 1(d) — full-line invariant handler

- **Diff.** `DonationProbe` (in `ArgusV6FullLineInvariant.t.sol`): a donation of up to 1e24 of each currency to one
  of the five launch pools; if the PoolManager ever accepts one, its callback reverts `Donated()` so nothing is paid
  and the probe counts it. I-12 now also asserts `crankRevertsDelta == 0` (a crank revert carrying
  `DeltaNotNegative`, counted from the revert data in `actCrank`) and `donor.accepted() == 0`. `afterInvariant` logs
  the attempts.
- **Chosen.** The probe is a **second invariant target** restricted by `targetSelector` to `donate` (the fuzzer must
  not call its `unlockCallback`, `fail-on-revert` is on), not a `FullLineHandler` action: every variant that added
  the action to `FullLineHandler` hit a solc internal compiler error (`Assembly exception for bytecode`, via-IR), while
  the same code as a separate target compiles. Consequence: probe calls are not wrapped in the fixture's `action()`
  modifier (I-7 accrual and the I-12 reference step are not re-checked around them); a refused donation changes no
  state, so nothing is missed while layer 1 holds. Question 5.

### 2 — IA1-002: at most one current-price pool per route

- **Diff.** `setPricePools` counts current-price-only entries and reverts `TooManyCurrentPricePools(count)` (new error
  in `IArgusV6QuoteRegistry`) above one, after the existing `PrimaryMustBeTwap`. With one TWAP primary and at most one
  current-price pool, a 3-pool route always has two TWAPs, so the median lies between two TWAPs. `_tokenPrice` is
  unchanged (the brief asked for the setter; the read-time "fewer TWAPs than current-price pools" refusal IA1
  suggested is unreachable now that no stored route can hold two). Registry +65 bytes.
- **Test.** Flipped `test_IA1_002_…`: the TWAP + two v4 route is refused in both orders of the v4 entries; TWAP + one
  v4 still refuses the in-transaction move; two TWAPs + one v4 is accepted and prices at the TWAP. The committed P7
  config has no route this refuses (IA1-002's check of `portal9-deploy-config.json`).

### 3 — IA1-003: `isReserved(token, 0)` false for a non-launch

- **Diff.** `ArgusV6Portal.isReserved` returns false first for `addr == address(0)`. For a real launch zero was
  already false; every caller refuses zero itself (`_checkPayee` in the Portal and the CreatorRegistry) or already got
  false (the snipe-list check, which runs with the in-flight launch's parts recorded; the desk's `msg.sender` is never
  zero), so no caller's behaviour changes. Portal 22,259 → 22,279 bytes (+20; margin 1,721).
- **Test.** New `test/ia/IAR1Reserved.t.sol`: zero is not reserved for any non-launch (fuzz, 512 runs; fails on
  ia-base); for a real launch, zero is not reserved and its token, hook, escrow and locker still are, for itself and
  line-wide.

### 4 — IA1-004: TWAP readers' rounding (NatSpec only)

- **Diff.** `ArgusV6TwapReaderBase`'s NatSpec: flooring the mean tick rounds a token0 quote's USD price down and a
  token1 quote's **up** by under one tick (< 1 bp); consumers that round against the user treat that as within their
  rounding. The v3 and Aero Lite readers point to it. `ArgusV6PriceMath`'s "rounds down" line is a library outside my
  files (question 7).

### 5 — IA3-007: stale PROVISIONAL comments

- **Diff.** The executor's and `IArgusV6LaneExecutor`'s NatSpec say every crank parameter is DECIDED (v2.17 §6.14);
  the interface names `bucketLevelsNow`. The `PLACEHOLDER` notes on the lock vault stay (R-LV-1 is still open; IA3-008
  is carried to G5). `src/libraries/ArgusV6Fees.sol:19-34`, also cited by IA3-007, still says PROVISIONAL: it is not
  in W1's files (question 7).

### Mutation lists

`tools/mutate/mutants/`: new `hook.json` (H1–H3) and `locker.json` (K1–K8); `executor.json` +X30–X34,
`quoteregistry.json` +Q19–Q20, `portal.json` +P26; the new test files added to each list's test set.
`make mutate-check`: 13 lists, 211 mutants, all valid. Two candidate mutants were left out as equivalent by
construction, not listed: swapping the poke's `DECREASE_LIQUIDITY` for a 0-liquidity `INCREASE_LIQUIDITY` (same
effect: both poke without calling a hook), and dropping the executor's `min(quoteAdded, quoteHave)` cap (the add is
sized from `quoteHave − 1`, so the principal never exceeds it).

## Results

| Run | Result | Time |
|---|---|---|
| `make ci`, commit 1 … 8 | 490, 494, 494, 494, 494, 496, 496, 496 tests; 0 failed; size gate OK | 4:15, 4:47, 10:33, 2:56, 2:56, 16:49, 13:26, 12:29 (wall, incl. build) |
| `make ci-fork` (HEAD) | first run: 112 passed, 11 failed, **all 11 HTTP 429** from the public RPC; rerun throttled (`forge test --match-path 'test/*/fork/*' --threads 1 --rpc-url $ARC_RPC_URL --fork-retries 10 --fork-retry-backoff 3000`): **123/123** | 9:27; rerun 5:04 |
| Full-line invariants, `FOUNDRY_PROFILE=ci` (512 × 500) | **18/18 pass**, 512 runs × 256,000 calls each, 0 reverts; I-12 incl. the new checks. `afterInvariant` (last run): 24 crank calls, 24 donation attempts, all refused | 18:34 (suite 1,111.6 s) |
| `make mutate TARGET=hook` | 3/3 killed | 5:40 |
| `make mutate TARGET=locker` | 8/8 killed | 13:46 |
| `make mutate TARGET=quoteregistry` | 20/20 killed | 15:27 |
| `make mutate TARGET=executor` | 34/34 killed | 53:21 |
| `make mutate TARGET=portal ONLY=P26` (needs `ARC_RPC_URL`: the list includes a fork suite) | 1/1 killed | 2:49 |

No survivor to close. (The executor list ran 34/34 including X1–X29 against the new code.)

**Flipped PoCs and new tests against ia-base's `src`.** Run in an export of `origin/portal9/ia-base` (`git archive`,
no git state written), with only the test files copied in (the locker-alone test, which needs v2.24 symbols, removed
from the copy). Each fails at its fixed-behaviour assertion:

| Test | On ia-base |
|---|---|
| `test_IA1_001_donationBricksLiquidityCrank` | FAIL: next call did not revert as expected (the donation succeeds) |
| `test_IA1_002_twoCurrentPricePoolsOutvoteTheTwap` | FAIL: next call did not revert as expected (the 3-pool route is accepted) |
| `test_IA3_001_donationFreezesLiquidityLane` | FAIL: the donation is refused |
| `test_IA3_002_smallDonationMisreportedAndBookedToLiquidity` | FAIL: the donation is refused |
| `test_IA3_001_fork_donationFreezesLiquidityLane` (Arc) | FAIL: expected the donation to revert |
| `testFuzz_IAR1_zeroNotReservedForANonLaunch` | FAIL: zero is not reserved for a non-launch |
| `test_IAR1_b_quoteCreditReturnedToLiquidityLane` | FAIL: the LIQUIDITY crank executes despite the credit |
| `test_IAR1_b_tokenCreditJoinsTheResidue` | FAIL: the LIQUIDITY crank executes despite the credit |
| `test_IAR1_b_creditAboveDrawnPaidAsIncome` | FAIL: the LIQUIDITY crank executes |
| `test_IAR1_fork_creditResolvedByTheLockerOnArc` (Arc) | FAIL: `DeltaNotNegative(0x3600000000000000000000000000000000000000)` |

**Sizes (runtime bytes, before → after, margin to 24,000).** Only these changed:

| Contract | Before | After | Δ | Margin |
|---|---|---|---|---|
| ArgusV6PartsFactory | 22,376 | 22,983 | +607 | **1,017** |
| ArgusV6Portal | 22,259 | 22,279 | +20 | 1,721 |
| ArgusV6LaneExecutor | 19,898 | 20,011 | +113 | 3,989 |
| ArgusV6HookFactory | 18,251 | 18,350 | +99 | 5,650 |
| ArgusV6TaxHook | 15,326 | 15,425 | +99 | 8,575 |
| ArgusV6QuoteRegistry | 13,623 | 13,688 | +65 | 10,312 |
| ArgusV6Locker | 5,032 | 5,639 | +607 | 18,361 |

PartsFactory embeds the escrow's and the locker's creation code, so it grows with the locker byte for byte
(question 3).

**Gas (unit full line).** §9.2 launch gas (`test/p1d/ArgusV6Portal.t.sol::test_launchGas`, `…WithPermit`):

| Launch | Before | After | Δ | Budget |
|---|---|---|---|---|
| typical (WALLET, opening buy) | 10,997,793 | 11,140,586 | +142,793 | ≤ 12M (margin 859,414) |
| worst (25 snipes, 10-leg split, opening buy) | 12,343,372 | 12,487,627 | +144,255 | ≤ 15M |
| `launchWithPermit` typical | 11,051,926 | 11,194,719 | +142,793 | ≤ 12M |
| `launchWithPermit` worst | 12,538,254 | 12,682,509 | +144,255 | ≤ 15M |

The launch delta is code deposit: +706 deployed bytes (locker +607, hook +99) × 200 gas = 141,200, plus init code.

Per-swap and crank (`test/ia/IAR1Gas.t.sol`, the same file run on ia-base and HEAD; USDC launch, 4 trade rounds):

| Call | Before | After | Δ |
|---|---|---|---|
| public buy, 100 USDC exact-in | 90,123 | 90,123 | 0 |
| public sell, exact-in | 90,431 | 90,431 | 0 |
| `crankLiquidity` (executed) | 686,132 | 659,536 | **−26,596** |
| `crank` (BUY + LIQUIDITY) | 1,082,326 | 1,055,930 | −26,396 |
| `crankBuy` | 504,795 | 504,817 | +22 |

The poke adds a 0-delta `modifyLiquidity` (its cold reads are shared with the add that follows), but the residue now
goes from the PositionManager straight to the executor, which removes two token transfers; net, the LIQUIDITY crank is
cheaper. Swap gas is unchanged (no swap path changed; the hook's new bit is checked only on `donate`).

## Questions

1. **A launch-token credit joins the executor's residue** for that launch (R-EX-4), not the escrow: the escrow's
   lanes hold quote, and `refundBudget` moves quote only. It is the LIQUIDITY lane's tokens, never sold, offered to the
   next add (tested). So "the executor ends every call holding nothing" holds for quote; for launch tokens it holds
   what R-EX-4 already lets it hold. Confirm, or name another home (e.g. 0x…dEaD).
2. **A quote credit above `drawn[LIQUIDITY]`** is paid to the escrow as plain income (split under R-ESC-9 like any
   donation) rather than reverting the crank on `RefundExceedsDrawn`. Reachable only if a fee accrues at all, i.e. only
   if layer 1 fails. Confirm. Related: the refund is now "everything the add returned", so a stray balance someone sent
   to the shared PositionManager before a crank is refunded into the LIQUIDITY lane too (before, strays were capped at
   the quote handed in). It is the sender's loss either way; anyone can SWEEP POSM strays today.
3. **PartsFactory margin 1,624 → 1,017 bytes.** It embeds the escrow's creation code as well as the locker's, so any
   escrow growth in W2's fixes (IA2-001 and the IA2 Info items touch escrow-adjacent code) adds byte for byte. IA-M
   must re-run the size gate on the merged tree; if W2's escrow grows by more than ~1,000 bytes, PartsFactory crosses
   24,000.
4. **The spec body.** At the post-verify bump: R-HOOK-1 becomes 0x28EC (BEFORE_DONATE, and `beforeDonate` refuses);
   R-LCK-1's "no fee-collection path to anyone" should read "no fee collection except the add's own credit, returned
   to the LIQUIDITY lane in the same call"; R-EX-5 could list `CreditReturned` (locker event, emitted only on a
   credit). Do you want `LiquidityAdded` to carry the credit instead? That changes the indexer-facing event.
5. **The donate action is a second invariant target** (`DonationProbe`), not a `FullLineHandler` function, because of
   a solc internal compiler error (via-IR) whenever the handler grew that function. Its calls bypass the fixture's
   `action()` checks; acceptable while donations are refused. Confirm, or ask IA-V to try a solc patch release.
6. **`test/p4a/mocks/MockPositionManager.sol`** was changed (not in my list): it must run the locker's new actions.
   Confirm it is acceptable for IA-V to review as part of this branch.
7. **Stale text outside my files, left for their owners.** `0x28CC` in NatSpec: `src/factories/ArgusV6HookFactory.sol:13`,
   `src/interfaces/IArgusV6Factories.sol:90`, `src/types/ArgusV6Types.sol:88`; PROVISIONAL in
   `src/libraries/ArgusV6Fees.sol:19-34` (IA3-007's other half); "rounds down" in `src/libraries/ArgusV6PriceMath.sol:8`
   (IA1-004's other half). NatSpec only, but each changes the metadata hash of everything that imports it. Who takes
   them, and before the audit tag?
8. **Addresses move.** Every hook salt is re-mined for 0x28EC, and every locker's creation code changed, so every
   predicted hook and locker address differs from ia-base; the committed anvil rehearsal and any front-end fixture
   salts are stale (W3 regenerates the rehearsal at the P7-prep re-run, per IA3-003).
9. **`make ci-fork` and the public RPC.** The unthrottled run lost 11 tests to HTTP 429; the throttled rerun passed
   123/123. Should `make ci-fork` (W3's Makefile) pass `--threads 1` / fork retries, or is a keyed RPC the answer for
   IA-V?

## IA-R1b

Short follow-up on `portal9/ia-fix-1` (on top of `4909a476`). NatSpec and doc text only; no logic changed.

**M's answers to the questions above.**

1. Confirmed: a launch-token credit joins the executor's residue under R-EX-4.
2. Confirmed: quote above `drawn[LIQUIDITY]` goes to the escrow as income. Strays at the shared POSM refunded into
   the LIQUIDITY lane are accepted (the sender's loss; SWEEP exists).
3. Fine; IA-M re-measures the size gate on the merged tree.
4. `LiquidityAdded` stays unchanged; `CreditReturned` stays a separate event.
5. `DonationProbe` as a second invariant target is accepted; no solc patch hunt (toolchain frozen).
6. The `MockPositionManager` change is accepted; IA-V reviews it with this branch.
7. Taken here (below).
8. Noted; the P7-prep re-run regenerates the rehearsal and the fixture salts.
9. IA-V uses a keyed RPC; W3 adds the throttle to `make ci-fork`.

**Edits (question 7).**

- `0x28CC` → `0x28EC`, with BEFORE_DONATE named (v2.24, IA1-001): `src/factories/ArgusV6HookFactory.sol:13`,
  `src/interfaces/IArgusV6Factories.sol:90`, `src/types/ArgusV6Types.sol:88`.
- `src/libraries/ArgusV6Fees.sol`: the crank-constant block and its five per-constant notes say DECIDED (v2.17
  §6.14: P4 reproduced the fork results in R10-R10c), as IA3-007 did for the executor.
- `src/libraries/ArgusV6PriceMath.sol:8`: "Rounds down (truncates)" replaced with IA1-004's wording: each `mulDiv`
  truncates, but a TWAP reader's floored mean tick raises a token1 quote's USD price by under one tick (< 1 bp);
  pointer to `ArgusV6TwapReaderBase`.
- Whole-tree grep (`src`, `script`, `test`, `docs/portal9` minus the PRD copies and `*_FINDINGS.md`) for
  `0x28CC`/`0x28cc`, current text fixed: `test/p1b/fork/ArgusV6P1bFork.t.sol:306` (comment), `docs/portal9/REQUIREMENTS.md`
  R-HOOK-1 row, `docs/portal9/audit/INVARIANT_COVERAGE.md:191` (the test was renamed `…Carries0x28EC` in IA-R1).
  Left on purpose: dated reports (P1C, P1D1, P1D2), `IA_SCOPE.md` (describes ia-base, where 0x28CC was true),
  `audit/mutation/SUMMARY.md` (tool output of a past run; IA-M regenerates it), the IA1/IA3/IAR1 tests (they name
  0x28CC as the old value), `address(0x28CC)` as a mock hook in the QuoteRegistry and Zap tests, and the deploy logs
  (substring matches inside hashes and the WETH address `0x128cC4…`). `script/` has none.

**Checks.**

| Run | Result | Time |
|---|---|---|
| `make ci`, `ARC_RPC_URL` unset | 496 tests, 0 failed; size gate OK (75 gated); reqs 107/107 | 17:23 (wall, incl. build) |

**Sizes.** Built `4909a476`'s `src` in a scratch copy and compared artifacts. No runtime or init size changed. Of 74
`src/` contracts, 51 are byte-identical, 20 differ only in their trailing metadata, and 3 (HookFactory, TokenFactory,
PartsFactory) differ in exactly 64 bytes, all inside CBOR metadata blobs: their own hash and the hash in the child
creation code they embed. Margins to 24,000: **PartsFactory 22,983 → 1,017**, **Portal 22,279 → 1,721** (unchanged
from IA-R1). No mutation or fork run: nothing but comments changed.

## IA-F1

Closes IA-V-B's N1, N2, N3, N5, N7 and N8 (all Info) and IA-V-A's V-A-04 (test A5). Branch `portal9/iaf-1`, worktree
`argus-portal9`, from `75feed18` (= `origin/portal9/ia-fixed` after `git fetch`; both checked). The edits were drafted
in an earlier session as a patch (5 files, +415/−32, never compiled); applied cleanly, `forge clean`, then built.
No solc ICE. The split `IAR1LockerCredit` carries `using StateLibrary for IPoolManager` in both contracts (the earlier
build failure). One fix on top: `_expectCreditReturnedTo` made `view` (a mutability warning, fatal under `-D warnings`).
Not pushed. Not edited: the token, RewardAccounting, `script/`, `tools/deploy-config`, `AUDIT_CHANGELOG.md`,
`AUDIT_TEST_INDEX.md`.

**Commits.**

| # | Commit | Item |
|---|---|---|
| 1 | `1fcb66df` | N1, N2 (CreditProbe + three IAVB tests), A5, N5, N8 (K9) |
| 2 | `0f213a61` | N3: `IAR1Gas` isolated |
| 3 | (this) | this section |

**Items.**

1. **N1.** `DonationProbe` compares the revert data with the exact
   `WrappedError(hook, beforeDonate.selector, DonationRefused(), HookCallFailed())`; anything else is `refusedOther`,
   and `invariant_I_12_laneExecutor` asserts `donor.refusedOther() == 0`. So `accepted == 0` cannot hold because the
   probe hits the wrong pool.
2. **CreditProbe (N2).** A second invariant target (only `credit` fuzzed). It raises one launch's
   `feeGrowthGlobal{0,1}X128` by `vm.store`, so the launch's own position accrues exactly `f`, and funds the PoolManager
   with `f`. Quote side: minted (basket through `mint`). Token side: paid by a fixture trader. `actCrank` now checks
   R-ESC-1 across every crank: receipts move by exactly `max(0, C − spent − quoteAdded − drawn₀)` (the quote credit
   above what the refund can absorb is income, R-ESC-9) and by nothing otherwise; `totalAccruedRaw` unchanged.
   `invariant_I_3_escrowsSolvent` asserts `receiptsBad == 0`. I-7 skips only the one launch whose receipts a credit's
   income raised in that one action, which `actCrank` checks exactly. No solc ICE: no unit-fuzz fallback needed.
3. **A5 (V-A-04).** `assertEq(token.inflowTotal(), 0)` for all five launch tokens at the start of every handler call:
   in the `action` modifier (every `act*`, so every `FullLineHandler` selector) and first thing in both probes. With
   `fail-on-revert = true` a failed check fails the run.
4. **Tests** in `test/ia/IAR1LockerCredit.t.sol` (helpers and the three credit cases moved to an abstract
   `IAR1LockerCreditBase`; the IA-R1 test names and contract `IAR1LockerCreditTest` are unchanged):
   - `test_IAVB_creditPreservesReceipts`: (a) a quote credit of 2 × quoteAdded leaves `receipts()` unchanged, raises
     only the LIQUIDITY budget, by C; BURN and LOCK budgets and draws unchanged. (b) A credit above everything drawn
     raises `receipts()` by exactly `C − swapped − quoteAdded − d₀`, and `drawn[LIQUIDITY] = 0`. I-3 after both.
   - `test_IAVB_creditQuoteIsToken1`: a USDC launch salted so the token sorts below USDC; asserts `q0 == false` (and
     `tokenIsToken0`) first, then the three IA-R1 credit cases.
   - `test_IAVB_creditMovesNoInflow`: new contract `IAR1LockerCreditIsolatedTest` (`isolate = true`). A wrapper
     cranks, then reads `inflowTotal()` and `inflowOf(locker | executor | PositionManager)` in the same transaction:
     all 0, with one `CreditReturned` (credit in both currencies). Control first: a public buy into the wrapper shows
     inflow in its own transaction and 0 at the next one (the suite really is isolated).
5. **N8.** Mutant K9 in `locker.json`: the poke's `uint256(0)` → `uint256(1)`. Killed (below).
6. **N5.** `IArgusV6TaxHook.sol:93` PROVISIONAL → DECIDED (E1a, DEC-1; v2.17 §6.14), NatSpec only. `MockPositionManager`:
   the comment no longer says via-IR is unused (the line is via-IR, frozen v2.13; the mock is used by the p4a/p4c
   suites only, kept for `liquidityBoostBps` / `forceOwner`); `_settle(OPEN_DELTA)` reverts `DeltaNotNegative` on a
   credit, as the real `_getFullDebt`; `_decrease` reverts `NotApproved` unless the caller owns the position
   (approvals not modelled). **Nothing broke:** p4a/p4c 45/45, `make ci` 542/542.
7. **N3.** `test/ia/IAR1Gas.t.sol::test_IAR1_gas_swapAndCranks`, same tree, both ways:

   | Measurement | As is (warm, one transaction) | Isolated (per transaction) |
   |---|---|---|
   | public buy, 100 USDC exact-in | 76,998 | 202,624 |
   | public sell, exact-in | 76,722 | 201,539 |
   | `crankLiquidity` (executed) | 661,890 | 671,838 |
   | `crank` (BUY + LIQUIDITY) | 1,059,710 | 1,000,977 |
   | `crankBuy` (executed) | 506,564 | 550,496 |

   **Committed: isolated**, labelled in the NatSpec. Isolated figures include intrinsic gas and cold access per call;
   they are what a chain pays, and the only mode in which W2's transient ledger behaves as on chain. IA-R1's −26,596
   crank delta was a warm, as-is figure and is not comparable with the isolated column.
8. **N7.** No change. `address(0)` on a snipe list is accepted after IA1-003; it can never equal `tx.origin`, so the
   entry is inert. Recorded here only.

**Checks.**

| Run | Result | Time |
|---|---|---|
| `env -u ARC_RPC_URL make ci` at `0f213a61` | 542 tests, 0 failed; size gate OK (75 gated); reqs 107/107; audit-index 238 rows, 0 misses | 4:12 wall (warm build) |
| `FOUNDRY_PROFILE=ci make fullline-invariants` | 18/18, 512 × 500 each, **0 reverts** on every selector incl. `CreditProbe.credit` (10,062 calls) and `DonationProbe.donate` (10,325) | 22:04 |
| Fork, `--threads 1`, `ARC_RPC_URL=https://5042.rpc.thirdweb.com` (read-only) | `test/p4a/fork` 8/8, `test/fullline/fork` 4/4 | 3:01 |

ci-profile invariant logs (last run of each of the 18 tests, depth 500): quote credits planted 16–18, launch-token
credits 8–14, cranks that resolved a credit (`CreditReturned`) 4–6, of which 2–4 booked escrow income (both R-ESC-1
branches reached), crank groups executed 13–19, donation attempts 21 (all `DonationRefused`, `refusedOther = 0`),
500/500 handler calls past the A5 boundary. The default profile (32 × 100) logged 0 credit-resolving cranks in its last
run: the default-profile run is a smoke test for the credit path, the ci profile is the evidence.

**Sizes.** PartsFactory **22,992 → 1,008** margin, Portal 22,279 → 1,721 (`make ci` size table; no `src` bytecode
changed in IA-F1, the interface edit is NatSpec).

**Launch gas** (merged tree, isolated suites; rule: typical ≤ 12.5M hard / 12M target, worst ≤ 15M):

| Figure | Gas | Margin |
|---|---|---|
| Typical max: `test_fullLine_e2e_basketQuote`, SPLIT(10) `launchWithPermit` | 11,930,003 | 69,997 under 12M target; 569,997 under 12.5M |
| `test/p1d` `test_launchGas` typical / worst | 11,477,275 / 12,904,144 | |
| `test/p1d` `test_launchGasWithPermit` typical / worst | 11,485,044 / 12,972,834 | |
| Worst, unit (`test_fullLine_gas_worstCase`) max | 13,049,251 | 1,950,749 under 15M |
| Worst, fork (`test_fork_fullLine_gas_worstCase`) max | 13,154,905 | 1,845,095 under 15M |

IA-V-B's N4 estimate (≈ 11.92M) is confirmed by measurement: 11,930,003, inside both the 12M target and the 12.5M limit.

**Mutants** (`make mutate`, default 32 × 100 invariant override, 2 jobs):

| Target | Result |
|---|---|
| locker | 9/9 killed. **K9 killed** by `test_IAR1_b_lockerResolvesBothSigns`, `test_IAR1_b_tokenCreditJoinsTheResidue`, `test_IAVB_creditQuoteIsToken1`, `test_R_EX_4_liquiditySamePositionAllOrderingsDecimals`, `test_R_EX_4_openingPricePairsAtPlannedPrice`, `test_R_LV_1_pendingLockNotUsedByLiquidity` (unit tests, not fuzz-only) |
| hook | 3/3 killed (none fuzz-only) |
| executor | 34/34 killed. X20 is killed by fuzz only (`testFuzz_I_12_perGroupLevels`, seed `0x31e859df…af3575d`); every other kill includes a unit test |

**For IA-M2 (audit index; not edited here).** No row misses. Not yet indexed: `IAR1LockerCreditTest::test_IAVB_creditPreservesReceipts`,
`IAR1LockerCreditTest::test_IAVB_creditQuoteIsToken1`, `IAR1LockerCreditIsolatedTest::test_IAVB_creditMovesNoInflow`
(new contract), and the full-line `CreditProbe` / `refusedOther` / A5 checks inside `invariant_I_3` and `invariant_I_12`.
`IAR1Gas` is now isolated.

**Questions.**

1. N3: is the isolated `IAR1Gas` column the one the record should carry from now on? The warm IA-R1 column stays in
   the IA-R1 section as measured then.
2. CreditProbe pays launch-token credits out of a fixture trader's balance (the token's supply is fixed, so there is
   no mint). The transfer is trader → PoolManager, eligible → excluded: it adds no inflow, and it lowers eligible supply
   as any transfer to an excluded account does. All 18 invariants hold at 512 × 500 with it. The alternative is `deal`
   to the PoolManager, which would break the token's supply accounting, so I kept the transfer. Confirm.
