# `strandedSince` — the fix

> 🔴 **CORRECTION 2026-09-07 - THE CEILING FIGURES BELOW ARE TOOLCHAIN-DEPENDENT.**
> `18,114,739` (the marked ceiling), `+1,359,022`, `+8.111%`, `60.38%` and the `4,541`-gas clear are
> real readings that do not reproduce on forge 1.5.1-stable, which prints **17,554,739** and **1,741**
> from identical source at the same pinned solc. The whole gap is one number multiplied out:
> `(4,541 - 1,741) x 200 = 560,000`. The *unmarked* arms in the same suite - `17,408,189` and
> `17,204,382` - reproduce **to the gas**, and the cold-EOA route (`16,606,195`, `+449,622`, `+2.783%`)
> uses no `vm.cool` and reproduces exactly, so **no conclusion of this round changes**: only the
> precision claimed for the marked ceiling does. Cause, evidence and scope in
> **`STRANDED_SINCE_GAS_CORRECTION.md`**. Figures below are left standing rather than replaced,
> because the record is worth more with its correction beside it than quietly amended.


**Branch:** `fix/stranded-since`, cut from `measure/stranded-since` (`f4fa945`).
**Fixes:** the defect established in [`STRANDED_SINCE_MEASUREMENT.md`](./STRANDED_SINCE_MEASUREMENT.md).
**Chain touched:** none. Read-only RPC (`https://rpc.arc-scan.org`) was used to re-verify the
measurement's premise and for the fork suite. No transaction was sent, nothing was deployed.

> 🔴 **CORRECTED 2026-09-05 ON `remediate/stranded-since`, AFTER AN INDEPENDENT ADVERSARIAL AUDIT**
> ([`AUDIT_STRANDED_SINCE_FIX.md`](./AUDIT_STRANDED_SINCE_FIX.md), branch `audit/stranded-since-fix`).
> The audit's verdict on the CODE was that it is correct and could not be broken. Its findings were
> against this document's machinery and several of its numbers. **Eleven passages below are corrected
> in place and marked `CORRECTED (F-n)`, plus the summary table and the corrections list in §9.
> Nothing has been deleted; superseded sentences are struck through, not removed.** The full
> finding-by-finding account, with the red-then-green proof for every test added and the route to
> every corrected number, is in [`STRANDED_SINCE_REMEDIATION.md`](./STRANDED_SINCE_REMEDIATION.md).

---

## SUMMARY

`strandedSince[u]` was cleared in exactly one place — inside `reclaimStranded`'s payout branch. Five
other paths end the condition the marker asserts, and none of them cleared it. A holder paid in full
through `claim`, `claimTo`, `withdrawDividends`, `withdrawDividendsFor` or `distributeDividend` kept a
live marker, silently spent the rest of its 30-day grace window while healthy and paid, and could then
lose its entire settled balance to a **single** later failure — plus permanent exclusion from every
future dividend, with no owner and no upgrade path to undo it.

The clear now routes through one internal function, `_clearStranded`, called from **five** sites. The
marker's natspec, which asserted the fixed behaviour while the code did the broken thing, is rewritten,
carries its own history, and now names the test that proves it.

| | before | after |
|---|---|---|
| assignment sites for `strandedSince` | 1 set, 1 clear | 1 set, 1 clear *(unchanged — see §7)* |
| **paths that end the condition and clear it** | **1 of 6** | **6 of 6, plus the fold** |
| unit tests | 398 | **419** (+20 new, +1 gas probe) |
| unit suite | green | **green** |
| fork suite vs live Arc 5042 | 266 green | **266 green** |
| `distributeDividend(200)` gas, 200 cold EOAs | 16,156,573 | **16,606,195** (+449,622, **+2.783%**) |
| the same, at the REACHABLE CEILING *(added F-4)* | 16,755,717 | ~~**18,114,739** (+1,359,022, **+8.111%**) — **60.4% of a 30M block**~~ **17,554,739 to 18,114,739** (+799,022 to +1,359,022, **+4.77% to +8.111%**) — **58.5% to 60.4% of a 30M block** |
| storage layout | 17 entries in 14 slots *(corrected F-3/E.1: "17 slots" was a mislabel)* | **byte-identical** |

**Nobody was harmed and nobody could have been.** That is unchanged from the measurement and was
re-verified independently for this run — see §0. This is a pre-deployment fix, not an incident response.

---

## 0. The premise, re-verified live rather than inherited

The measurement pinned block 19,325,000. This run re-read the chain at head **19,349,533**
(`0x1273a1d`), 24,533 blocks later, and re-ran the two calls that carry the whole "nobody is exposed"
conclusion against the deployed implementation `0xE12D948844dEb5D87A5185d8499224c2592d4AC3`:

```
eth_chainId                       -> 0x13b2   (5042, Arc mainnet)
HELD_FLUSH_MAX_WAIT()  CONTROL    -> 604800   (7 days — the deployed impl answers)
strandedSince(0x…01)              -> execution reverted
STRANDED_GRACE()                  -> execution reverted
```

The control answers and the targets revert, at a head the measurement never saw. The deployed code
still does not contain this feature, so the defect still has zero live exposure.

**One correction to the brief, on a number rather than on the direction.** The brief says *"every fork
test in the repo launches with `dividendBps > 0`, the condition that makes it live."* Measured across
`test/fork/`: **9 of 12** launch configurations set it above zero (8 × 5,000, 1 × 3,334); **3** set it
to zero, and one of those three (`ArgusShadowLaunch.t.sol:882`) is deliberately mirroring the live
ARGUS launch config. So the claim's direction holds — the dividend-bearing configuration is the one the
suite treats as normal, and it is the majority — but "every" is wrong, and the three zero-dividend
launches are the ones that mirror what is actually deployed today.

---

## 1. The four hazards, each reproduced as a test before the fix was written

All four are from §4 of the measurement. Every test named here lives in
`test/unit/ArgusStrandedSinceFix.t.sol` and was written and run **against the unfixed source** before a
line of `src/` changed.

They split into two kinds, and conflating them is how a green suite stops meaning anything:

- **Defect tests** — red against `f4fa945`, green after. Their red run *is* the evidence.
- **Hazard guards** — green on *both* sides, because they guard against damage a careless fix would do
  rather than against the defect. **A test that is green on both sides proves nothing on its own**, so
  each is additionally proven by a mutant in §4.

### 1.1 Hazard §4.1 — `claimTo` pays `destination`, not the holder

`claimTo`'s entire reason for existing is that `msg.sender` **cannot receive**. So a patch that clears
the marker because "the payout succeeded" clears it on exactly the population the marker's literal
sentence is true for.

The clear is still correct here, but it rests on a **different fact**: the caller demonstrably *made an
outbound call*, and the class `reclaimStranded` serves is a contract that can neither call nor receive.
Three tests pin that distinction, driven against `CallingButUnreceivableHolder` — a fixture whose
`receive()` **always** reverts and which can still call:

| test | what it holds down |
|---|---|
| `test_hazard41_theClearMeansCouldCall_notCouldReceive` | after the clear the holder is **still unreceivable**: the next probe fails and stamps a *fresh* marker rather than treating it as payable. The clear asserted nothing about payability. |
| `test_hazard41_claimToDoesNotTouchTheDestinationsMarker` | `destination` did not call anything — it was *named* by somebody else — so its own marker is untouched. |
| `test_hazard41_theTrulyStuckClassIsUnreachableByAnyoneElsesClaimTo` | a `DeafHolderFix` (no `receive`, no outbound call) keeps its marker through everyone else's `claimTo` and is still folded on schedule. This is the population `reclaimStranded` actually serves. |

The future failure §4.1 names — a relayed or signature-authorised `claimTo`, which makes `msg.sender`
somebody other than the holder and evaporates the evidence while the clearing line stays — is written
into the source comment at the clear site, and the first test above is positioned on that seam.

### 1.2 Hazard §4.5 — a pre-call clear survives a failed payout

`_withdrawFor` does **not** revert on failure; it restores `pending` and returns 0. A clear placed
before the send therefore outlives a failed payout, and the sequence is self-sustaining: a daily keeper
clears the marker every day, `reclaimStranded` re-stamps, the window never elapses, finding M-2 is fully
re-opened by a patch whose stated purpose was to make the marker *more* accurate.

| test | what it holds down |
|---|---|
| `test_hazard45_aFailedBatchPayoutLeavesTheMarkerExactlyWhereItWas` | one failed batch leaves the timestamp byte-identical |
| `test_hazard45_aDailyKeeperCannotHoldTheWindowOpenForever` | **the full sequence**: 31 daily batches against a permanently-down holder, then `reclaimStranded` must still fold |

### 1.3 Hazard §4.6 — the redistribution accounting

The fold counts the value as neither deposited nor paid (it arrived as a deposit; nothing left the
contract), so `unfundedNative18()` — computed from exactly those two fields against the live balance —
would start reporting a shortfall that does not exist if a marker fix wrote either.

| test | what it holds down |
|---|---|
| `test_hazard46_theFoldWritesNoAccountingField` | `totalDeposited`, `totalPaid`, the contract balance and `unfunded` all unchanged across a fold |
| `test_hazard46_conservationAcrossTheFixedLifecycle` | value in == value out + balance across probe → clear → deposit → fold, over three holders |

### 1.4 Hazard — retry after a failed transfer, and re-entrancy

| test | what it holds down |
|---|---|
| `test_retry_aFailedPayoutThenASuccessfulOnePaysAndClears` | a failed transfer parks the balance and moves nothing; the later successful retry pays *and* clears |
| `test_reentrancy_everyPayoutPathIsRejectedFromInsideTheCallback` | all **six** payout entry points re-entered from inside the recipient's `receive()`, all six rejected, the outer payout still lands, nobody is paid twice |
| `test_reentrancy_theMarkerStillClearsExactlyOnce` | the clear is correct even when the recipient spends its callback attacking the contract |

Re-entrancy is what makes the *post*-call placement safe, so it is tested by actually re-entering rather
than by reading the modifier list.

### 1.5 Sub-hazards §4.3 and §4.4

- **§4.3 — the failure branch must keep writing nothing.** A stipend failure is routine for any contract
  with a non-trivial `receive()` and is evidence of nothing at all; stamping there lets a permissionless
  batch, run twice a month apart, fold a holder `claim` pays without complaint.
  `test_hazard43_aFailedBatchPayoutDoesNotStampAMarkerEither` drives exactly that attack and asserts the
  holder is *paid* by the full-gas probe instead.
- **§4.4 — key the clear on the event, not the state.**
  `test_hazard44_theZeroedPendingInsideAFailedPayoutIsNotAClearingEvent`.
  **Stated honestly: this is the same instrument as §4.5, aimed at the intermediate state rather than at
  the ordering.** There is no partial-withdrawal path in this contract, so the only place a state-keyed
  rule (`clear when pending == 0`) diverges from an event-keyed one is `_withdrawFor`, where `pending` is
  zeroed before the send and restored after a failure. Mutant M6 confirms it: the state-keyed mutant kills
  the identical five tests as the ordering mutant M1. It is recorded as one instrument rather than dressed
  up as two.

---

## 2. The fix

`src/ArgusDividendTracker.sol` only. **No other file in `src/` was touched.** No new storage.

### 2.1 One clear, five call sites

```solidity
function _clearStranded(address user, uint8 reason) internal {
    if (strandedSince[user] == 0) return;
    strandedSince[user] = 0;
    emit StrandedCleared(user, reason);
}
```

| site | line | reason code | evidence it rests on |
|---|---|---|---|
| `claim` | `:712` | `CLEAR_PAID_OWN_ADDRESS` | a full-gas payout to the holder's own address succeeded — the *identical* probe `reclaimStranded` clears on, same gas, same address |
| `claimTo` | `:778` | `CLEAR_CALLER_COULD_CALL` | the holder itself made an outbound call, so it is not in the stranded class. **Not** "the payout succeeded" — see §1.1 |
| `reclaimStranded`, payout branch | `:884` | `CLEAR_PAID_OWN_ADDRESS` | was the only clear in the contract; routed through the helper so it cannot drift from the other four |
| `reclaimStranded`, fold branch | `:936` | `CLEAR_REDISTRIBUTED` | §2.3 |
| `_withdrawFor`, success branch | `:1076` | `CLEAR_PAID_OWN_ADDRESS` | a payout to the holder's own address succeeded **at a 30,000-gas stipend** — strictly stronger evidence than the full-gas probe, since anything payable at 30k is payable at full gas |

The single set site is unchanged at `:897`.

**Every call is after the external send, never before.** For `claim` and `claimTo` the two are equivalent
(both revert on failure); for `_withdrawFor` they are not, and one rule across all three sites is what
stops the difference being re-introduced by someone editing only one of them.

### 2.2 The reason codes and the new event

`StrandedProbed` opened a state machine that had no closing event: the only clear was a silent `SSTORE`,
so an indexer that credited a marker from `StrandedProbed` could never see it go away and would show a
holder as stranded forever. Since the entire point of this marker is that it is watched off chain — the
measurement scanned the whole of Arc for exactly these topics — the clear is now as visible as the set.

`reason` is emitted rather than inferred **because the three carry different evidence**, and an indexer
that treated them alike would repeat this contract's own mistake.

**CORRECTED (F-4).** The clear's cost was quoted here as **790 gas**. That figure is an artefact of
the probe's shape: `test_measure_theClearItselfOnAMarkedHolder` stamps the marker with
`reclaimStranded` and clears it in the **same** Foundry transaction, so under EIP-2200 the slot is
*dirty* and writing it back to its transaction-original zero is priced at ~100 gas. In production the
stamp and the clear are always in different transactions and the slot is clean, cold and non-zero.
Re-measured on that shape in `test_ceiling_d_theClearOnACleanColdSlot`: ~~**4,541 gas**~~ **1,741 to 4,541 gas** — 2.2x to 5.75x the
figure this paragraph carried. It cross-checks against the 200-holder derivation to eleven gas
((18,114,739 − 17,204,382)/200 = 4,552). Still only on holders that actually have a marker.

**CORRECTED (F-2).** This paragraph, and the twenty lines of natspec it summarises, argued that the
three reasons must be distinguished — and **nothing tested any of it**. A mutant that swapped the
reason codes (`claimTo` emitting `CLEAR_PAID_OWN_ADDRESS`, the fold emitting
`CLEAR_CALLER_COULD_CALL`) survived all 419 tests, and deleting the `emit` outright was caught only
by this section's own gas probe panicking on an arithmetic underflow. Six tests now assert the event
and its reason at every site, in `ArgusStrandedSinceRemediationTest`; the reason-swap and
emit-deletion mutants each go red on them by name.

### 2.3 The fold branch, and why it clears

§3.4 of the measurement found a second stale state: the fold did not clear either. It measured that one
**inert** — `_exclude` pins the share at zero, `setShare` short-circuits on `_excluded`, so nothing can
accrue to `pending` again and `reclaimStranded` can never get past its `NothingToClaim` guard for that
address — and reported it as an observation rather than a finding. That reading is still correct and is
still asserted in `test_theMarkerNoLongerSurvivesRedistribution`.

It is cleared anyway, and the source says why in the branch itself, because the tempting justification is
the wrong one:

- **Not** "the clear fires because `pending` reached zero." That is a *state*-keyed rule, and this is the
  one branch where the holder has been **proven** unpayable — clearing there for that reason is backwards,
  which is precisely §4.4's warning.
- The reason is that a stale marker arms an immediate, grace-free re-fold **the day anybody makes
  exclusion reversible**, whereas a cleared one gives a re-included holder the full window it is owed.
  Clearing is the safe direction and costs one warm `SSTORE` on a slot this branch has already read.

§4.6 offered two acceptable outcomes — clear it in the fold, or record explicitly that exclusion is
permanent and the staleness is deliberate. This takes the first, and keeps the inertness assertions,
because those assertions are the only thing that was keeping the staleness harmless: a property of a
*different* function, holding by luck rather than by design.

### 2.4 What was deliberately not done

- **`destination`'s marker in `claimTo` is not cleared.** A successful full-gas send to `destination` *is*
  valid evidence that `destination` is payable, so clearing would not be *wrong* — it is out of scope, it
  costs a cold `SLOAD` on the wrong address, and it draws a conclusion about an address that did not act.
  Recorded as a scope boundary, not as a claim that the alternative is unsound.
- **No accounting field is written anywhere.** §4.6.
- **`_exclude` does not clear.** It is also reached from `_syncPool` for the main pool, which never had a
  marker, so putting the clear there would be a write on a path with nothing to do with the condition.

---

## 3. Red/green

### 3.1 RED — `test/unit/ArgusStrandedSinceFix.t.sol` against `f4fa945`, before any `src/` change

```
Ran 20 tests for test/unit/ArgusStrandedSinceFix.t.sol:ArgusStrandedSinceFixTest
[FAIL: a paid, healthy holder was folded on a single later failure: 100000000000000000000 != 0] test_fix_aPaidHolderGetsItsFullWindowBackAndIsNotFolded()
[FAIL: distributeDividend did not clear the marker: 1 != 0]      test_fix_batchPayoutClearsTheMarker()
[FAIL: claim did not clear the marker: 1 != 0]                   test_fix_claimClearsTheMarker()
[FAIL: claimTo did not clear the caller's marker: 1 != 0]        test_fix_claimToClearsTheCallersMarker()
[FAIL: path 1 claim: 1 != 0]                                     test_fix_docstring_everyPathThatEndsTheConditionClearsTheMarker()
[FAIL: the fold left a stale marker behind: 1 != 0]              test_fix_theFoldClearsTheMarkerToo()
[FAIL: withdrawDividends did not clear the marker: 1 != 0]       test_fix_withdrawDividendsClearsTheMarker()
[FAIL: withdrawDividendsFor did not clear the marker: 1 != 0]    test_fix_withdrawDividendsForClearsTheMarker()
[FAIL: premise: the caller's marker was not cleared: 1 != 0]     test_hazard41_claimToDoesNotTouchTheDestinationsMarker()
[FAIL: premise: the caller's marker was not cleared: 1 != 0]     test_hazard41_theClearMeansCouldCall_notCouldReceive()
[PASS]                                                           test_hazard41_theTrulyStuckClassIsUnreachableByAnyoneElsesClaimTo()
[PASS]                                                           test_hazard43_aFailedBatchPayoutDoesNotStampAMarkerEither()
[PASS]                                                           test_hazard44_theZeroedPendingInsideAFailedPayoutIsNotAClearingEvent()
[PASS]                                                           test_hazard45_aDailyKeeperCannotHoldTheWindowOpenForever()
[PASS]                                                           test_hazard45_aFailedBatchPayoutLeavesTheMarkerExactlyWhereItWas()
[PASS]                                                           test_hazard46_conservationAcrossTheFixedLifecycle()
[PASS]                                                           test_hazard46_theFoldWritesNoAccountingField()
[PASS]                                                           test_reentrancy_everyPayoutPathIsRejectedFromInsideTheCallback()
[FAIL: the marker survived a re-entrant claim: 1 != 0]           test_reentrancy_theMarkerStillClearsExactlyOnce()
[FAIL: the retry did not clear the marker: 1 != 0]               test_retry_aFailedPayoutThenASuccessfulOnePaysAndClears()
Suite result: FAILED. 8 passed; 12 failed; 0 skipped
```

**Read that 12 carefully rather than as a headline.** Ten of the twelve assert the defect directly.
**Two — `test_hazard41_claimToDoesNotTouchTheDestinationsMarker` and
`test_hazard41_theClearMeansCouldCall_notCouldReceive` — are red only because their *premise line* needs
the fix to exist** (`assertEq(strandedSince, 0, "premise: the caller's marker was not cleared")` cannot
hold before there is a `claimTo` clear to observe). Their red run is **not** evidence about the defect.
Their evidence is mutants M2 and M8 in §4, and this is flagged here rather than folded into a count of 12.

**CORRECTED (F-8): the honest red count is 11, not the 10 this paragraph implies.** The claim that
*both* are premise-only was asserted, not checked. Re-derived by deleting the two
`assertEq(strandedSince, 0, "premise: the caller's marker was not cleared")` lines in a clean
`f4fa945` worktree and re-running the pair:

```
[PASS]                              test_hazard41_claimToDoesNotTouchTheDestinationsMarker
[FAIL: the marker did not restart]  test_hazard41_theClearMeansCouldCall_notCouldReceive
```

`claimToDoesNotTouchTheDestinationsMarker` is genuinely premise-only. **`theClearMeansCouldCall_notCouldReceive`
is not**: its later `assertTrue(second > firstStamp, "the marker did not restart")` fails pre-fix on
its own merits, because with the marker never cleared the second probe finds `since != 0`, takes the
`block.timestamp < readyAt` branch and returns without re-stamping. That is a substantive statement
about the defect. A document whose first line here is *"read that 12 carefully rather than as a
headline"* should have carried the 11.

The eight that pass are the hazard guards. They are supposed to pass here. That is what makes them guards.

### 3.2 GREEN — after the fix

```
Ran 20 tests for test/unit/ArgusStrandedSinceFix.t.sol:ArgusStrandedSinceFixTest
Suite result: ok. 20 passed; 0 failed; 0 skipped
```

Full unit suite, no RPC: **419 passed, 0 failed** across 20 suites.
Full fork suite against live Arc 5042: **266 passed, 0 failed** across 48 suites, 191s.

### 3.3 The measurement's own controls, which the measurement said would fail

`STRANDED_SINCE_MEASUREMENT.md` records of `test/unit/ArgusStrandedSinceStale.t.sol`: *"They assert the
defect. If a fix lands, they are expected to fail, and that failure is the fix's evidence."* It happened,
and **five of the seven** failed on the first run after the fix:

```
[FAIL: QUERY (a) STATE NOT REACHED: 0 != 1]  test_queryA_control_claimToAlsoKeepsALiveMarker()
[FAIL: QUERY (a) STATE NOT REACHED: 0 != 1]  test_queryA_control_paidInFullByClaimKeepsALiveMarker()
[FAIL: marker moved: 0 != 1]                 test_queryB_control_theStaleMarkerKeepsCountingFromTheOldFailure()
[FAIL: QUERY (c) STATE NOT REACHED: no fold occurred: 0 != 100000000000000000000]
                                             test_queryC_control_oneLaterFailureFoldsEverythingWithNoGrace()
[FAIL: marker was cleared after all]         test_theMarkerSurvivesRedistributionButIsInert()
Suite result: FAILED. 2 passed; 5 failed
```

**This is the fix's primary independent evidence** — a suite written by the measurement, with no
knowledge of how the fix would be implemented, predicting its own failure and then failing exactly there.

**The two that still pass are the interesting ones.**
`test_queryA_control_batchPayoutAlsoKeepsALiveMarker` was *always* keeping its marker for a reason
independent of the defect: the fixture's `receive()` costs more than the 30k stipend, so
`distributeDividend` **parks** it rather than paying it, and a payout that never happened clears nothing.
The original author wrote that caveat into the test at the time so the control would not be read as
proving more than it did. **The fix has now confirmed that caveat from the other side** — it is the one
query-(a) control the fix does not touch, and the claim its old name made is now asserted properly, against
a holder the stipend can actually reach, in `test_fix_batchPayoutClearsTheMarker`.
`test_queryC_negativeControl_aCleanHolderGetsItsFullWindow` passes unchanged on both sides, as a negative
control should.

**What was done with those five.** They were **renamed and flipped in place, not deleted**: the state each
one constructs is now unreachable, so a test still named for it would be a false name — which is the same
class of error this fix exists to remove, and it would be poor to introduce one while removing another. A
name map is in the file header, because `STRANDED_SINCE_MEASUREMENT.md` is a pinned record that cites the
old names in §§3.1, 3.2, 3.3 and 3.4; **that document was not edited** *(no longer true as of
`remediate/stranded-since`: it has since gained a dated correction addendum for its §4.2 gas
estimate — see F-4. Nothing in it was rewritten and every citation still resolves.)*

~~The sequences each test drives are byte-for-byte unchanged — only the expectations moved.~~
**CORRECTED (F-7).** That is true of four of the six and false of two, in opposite directions, and
the difference was checked by diffing the bodies rather than by trusting the name map:

| test | what changed in its driving sequence |
|---|---|
| `queryB` → `theWindowRestartsAtTheClaim` | **three steps ADDED** — `v.setDown(true)`, a fresh `_deposit(200 ether)`, and a fresh `reclaimStranded` probe |
| `queryC` → `aPaidHolderIsNotFoldedByOneLaterFailure` | **one step REMOVED** — the trailing `_share(v, 100e18)` that fed the deleted `"exclusion was not permanent"` assertion |
| the other four | unchanged |

Both changes strengthen or neutrally trim the tests, so the error is in the description rather than
in the work — but "byte-for-byte unchanged" is exactly the kind of sentence an audit is meant to
check, and it does not hold. **Reporting the margin on the audit as well: its F-7 says both tests
"gained new driving steps". `queryC` gained none — it lost one.** The audit's own §D.1 table records
the removal correctly; only its summary sentence overreaches. `queryC`'s in-file comment made the
same claim and has been corrected in place.

**No orphaned coverage from the deletion.** Grepping the whole test tree, no test now makes
`assertEq(shareOf, 0, "exclusion was not permanent")` in that form; it is still covered indirectly in
the same file by `test_theMarkerNoLongerSurvivesRedistribution`, which pushes a fresh share after a
fold and asserts `withdrawableDividendOf == 0` — non-zero if the share is restored.

### 3.4 The two tests the brief said not to delete

`test_reclaim_aHolderThatRecoversInsideTheWindowIsPaidNotRobbed` and
`test_reclaim_aClearedMarkerRestartsTheWindow` in `test/unit/ArgusStrandedValue.t.sol` are **untouched and
green**, along with the other 21 tests in that suite. They route recovery through `reclaimStranded` itself,
which is the one path that already cleared, so the fix does not disturb them — which is exactly the blind
spot §3.5 of the measurement identified, and the reason they could be green while the contract was wrong.

---

## 4. Mutants — why the eight green-on-both-sides tests are believed

A guard that is green before and after proves nothing until something makes it red. Ten mutants were
applied to the fixed source one at a time, the three stranded suites run, and the source restored.
**All ten were killed.** Distinct tests turned red per mutant:

| # | mutant | killed by |
|---|---|---|
| **M1** | `_withdrawFor`: clear **before** the send instead of after (§4.5 ordering) | 5 — `hazard45_aDailyKeeperCannotHoldTheWindowOpenForever`, `hazard45_aFailedBatchPayoutLeavesTheMarkerExactlyWhereItWas`, `hazard44_theZeroedPendingInsideAFailedPayoutIsNotAClearingEvent`, `retry_aFailedPayoutThenASuccessfulOnePaysAndClears`, `queryA_afterTheFix_aHolderTheBatchNeverPaidStillKeepsItsMarker` |
| **M2** | `claimTo`: also clear the **destination's** marker (§4.1 cross-address) | **1** — `hazard41_claimToDoesNotTouchTheDestinationsMarker` |
| **M3** | `_withdrawFor`: **stamp** a marker in the failure branch (§4.3) | 2 — `hazard43_aFailedBatchPayoutDoesNotStampAMarkerEither`, `hazard45_aDailyKeeperCannotHoldTheWindowOpenForever` |
| **M4** | the fold: bump `totalPaidNative18` (§4.6 accounting) | 3 — `hazard46_theFoldWritesNoAccountingField`, **and two pre-existing tests**: `reclaim_createsNoValueAndDestroysNone`, `reclaim_recoversStrandedValueToTheRemainingHolders` |
| **M5** | `claim`: drop `nonReentrant` | **1** — `reentrancy_everyPayoutPathIsRejectedFromInsideTheCallback` |
| **M6** | `_withdrawFor`: key the clear on **state** (`pending == 0`) not the event (§4.4) | 5 — identical set to M1 |
| **M7** | `claim`: delete its clear | 7 |
| **M8** | `claimTo`: delete its clear | 5 — including both §4.1 guards |
| **M9** | `_withdrawFor`: delete its clear | 5 |
| **M10** | the fold: delete its clear | 3 |

Three of those rows are worth reading rather than counting:

- **M4 was caught by two tests that already existed.** The repo's own conservation tests guard the fold's
  accounting, so `test_hazard46_theFoldWritesNoAccountingField` is a second instrument on a property that
  was already defended — honest to say, rather than claiming the new test is what stands between the code
  and that mutant.
- **M2 and M5 were each caught by exactly one test.** For the cross-address `claimTo` clear and for
  `claim`'s re-entrancy guard, the new test *is* the only thing standing there. Those two are the
  load-bearing ones.
  **CORRECTED (F-5): that was true of those two MUTANTS and false of their CLASSES.** Five sibling
  mutants in exactly those two classes survived all 419 tests — `claim` and `_withdrawFor` each *also*
  clearing `msg.sender`'s marker (M2's cross-address class), `nonReentrant` dropped from `claimTo`
  and from `reclaimStranded` (M5's class), and the reason-code swap. The reentrancy test cannot see
  the last two by construction: both revert `NothingToClaim` with or without their guard, because
  `pending` is zeroed before every send, so a rejection count reads them as rejected either way. All
  five are now killed, four of them by tests that assert *which error* rejected the re-entry or
  *whose* marker moved, in `ArgusStrandedSinceRemediationTest`. **The honest statement the original
  bullet should have made: this contract's reentrancy safety rests on its effects ordering, and the
  guard is a second line.**
- **M6 killed the identical five tests as M1**, which is the measured confirmation of §1.5: with no partial
  withdrawal in this contract, the state-keyed and pre-call formulations are the same mistake.

M7–M10 are site-attribution mutants: deleting one clear at a time confirms each group-1 test fails for
*its own* site rather than passing on somebody else's.

---

## 5. Gas, measured — and the margin on the estimate

§4.2 of the measurement projected the cost arithmetically at 200 cold `SLOAD`s = 420,000 gas, **+2.59%**.
`test/unit/ArgusBatchGasProbe.t.sol` now **measures** it instead of projecting it, against a pinned
pre-fix constant:

| | gas |
|---|---|
| `distributeDividend(200)` at `f4fa945` (pinned in the test as `PRE_FIX_BATCH_200_GAS`) | 16,156,573 |
| `distributeDividend(200)` with the fix | **16,606,195** |
| **delta** | **+449,622** — 2,248/holder, **+2.783%** |
| the arithmetic-only estimate | +420,000, +2.59% |
| share of Arc's 30M block limit | 53.86% → **55.35%** |

**Report the margin: the projection was 29,622 gas low — 6.6% under-count on the delta** (0.18% of the
total). The gap is the internal call itself: a `JUMP`/`JUMPDEST` pair, the stack traffic and the `uint8`
push, ~148 gas per holder that opcode-price arithmetic does not see. Worth knowing for **every other
hand-computed gas argument in this repo**: arithmetic over opcode prices systematically under-counts a
helper call.

**CORRECTED (F-4): "44.6% of it to spare" is the figure for the CHEAPEST recipient, not the reachable
one.** The probe above pays **200 cold, code-less EOAs** — a recipient that consumes none of the
30,000-gas stipend — and Foundry runs a whole test body in one transaction context, so the `_share`
and `totalShares` slots its set-up loop wrote are still *warm* when it measures. Both effects push the
same way. Re-measured in `test/unit/ArgusBatchGasCeiling.t.sol`, with every touched account and the
tracker re-cooled by `vm.cool` immediately before each run, and against the same instrument in a
`f4fa945` worktree:

| batch of 200, first payout | pre-fix | post-fix | delta | post-fix share of a 30M Arc block |
|---|---|---|---|---|
| cold EOAs — **the probe above** | 16,156,573 | 16,606,195 | +449,622 (+2.783%) | 55.35% |
| cold EOAs, re-cooled | 16,958,567 | 17,408,189 | +449,622 (+2.651%) | 58.03% |
| contract recipients that burn the whole stipend | 16,754,760 | 17,204,382 | +449,622 (+2.683%) | 57.35% |
| **the same, each carrying a live marker — the CEILING** | **16,755,717** | **18,114,739** | **+1,359,022 (+8.111%)** | **60.38%** |

So the margin at the reachable ceiling is **39.6% of a block, not 44.6%**, and the fix's delta there
is **+8.111%, not +2.783%**. The +449,622 delta reproduces to the gas across three independent
recipient shapes, which is a clean cross-check of the headline; the marked case is the one the fix
introduces and it was in neither document.

**And the cliff moved, which neither document said.** Measured, not extrapolated, by transiently
raising `MAX_BATCH` to 5,000 and sweeping the batch size in steps of five (transcript in the
remediation report):

| recipient shape | pre-fix: largest batch that fits 30M | post-fix | move |
|---|---|---|---|
| cold EOAs (typical) | **350** | **345** (first overflow 350, at 30,433,334) | −5, −1.4% |
| stipend-burning contracts, marked (worst case) | **355** | **330** (first overflow 335, at 30,321,524) | −25, −7.0% |

**`MAX_BATCH = 200` is what makes all of this non-binding**, and it is a hard revert, not a
convention: `test_auditC3_theBatchIsBoundedAt200` and `test_ceiling_e_theBlockFitCliff` both confirm a
201-entry array reverts `BatchTooLarge`, so `distributeDividend` cannot reach the cliff by any route.
The margin at the measured worst case is 330/200 = **1.65×**. *(Reporting the margin against the
audit too: it bounded the pre-fix worst case at "≥345, no overflow found up to 345" because its sweep
capped at 345. Sweeping to 600 finds 355, so the fix moved that cliff by 25 rather than by "at least
15".)*

**The measurement's conclusion survives the correction.** A full 200-batch still fits in an Arc block
with 39.6% of it to spare at the reachable ceiling, so the docstring's objection was a cost and not a wall — but it is now argued
on a measured number that is asserted in a test, with a band tight enough to catch the failure that
matters (a clear that costs an `SSTORE` per holder rather than an `SLOAD` would be 20,000 × 200 and blow
straight through it), and loose enough to survive a solc patch release.

**The clear itself, measured against its own control** — the identical holder, share and amount with no
marker:

| | gas |
|---|---|
| `distributeDividend(1)` paying a **marked** holder | 36,428 |
| `distributeDividend(1)` paying an **unmarked** control | 35,638 |
| **cost of the clear** (`SSTORE` non-zero→zero, refund-eligible, + event) | **790** |

~~That case is measured separately and deliberately *not* multiplied by 200: a marker can only exist on a
**contract** that has already failed a full-gas probe (`reclaimStranded` reverts `NotAContract` on an
EOA), so a batch of 200 marked holders is not a state the chain can be in, and quoting 200 × the `SSTORE`
price would be scaremongering.~~

**CORRECTED (F-4). The premise is false as written and the conclusion survives for a different
reason.** 200 marked holders *is* a state the chain can be in: the marker requires only a contract
that fails a full-gas probe, and this contract's own `_withdrawFor` comment describes deploying forty
such contracts for the memory-expansion attack — deploying 200 costs well under a dollar. What
actually stops the two costs stacking in practice is that a prior `reclaimStranded` — the only way a
marker is ever set — *also* pre-writes `pending` and `_debtX128`, which makes the later batch
**cheaper**. The 18,114,739 ceiling in the table above forces them to stack anyway, by writing the
marker with `vm.store`, and is therefore an upper bound rather than a typical case. The number is
55.9% → 60.4% of a block. It should have been in this document.

**One thing in the favourable direction that neither document said:** every `_clearStranded` on a
marked holder issues an EIP-3529 `SSTORE`-clear refund of 4,800 gas, capped at gasUsed/5. Every gas
figure in both documents and in the audit is a `gasleft()` delta, which does not see refunds, so the
*billed* cost of a marked batch is lower than any number quoted here.

---

## 6. Storage layout — unchanged, and proven

This is an EIP-1167 clone target with nothing `immutable`; every config value lives in storage. A layout
change would be far worse than the defect. Two clean builds, `f4fa945` and the fix, compared on
`(label, slot, offset, type)` for every slot plus the full type table:

```
slots before: 17   after: 17
LAYOUT IDENTICAL: True | TYPES IDENTICAL: True
```

`strandedSince` stays at slot 10. The fix adds one internal function, one event and three `constant`s —
none of which occupy storage.

**CORRECTED (F-3/E.1): "17 slots" is 17 layout ENTRIES occupying 14 slots (0–13)** — slots 0 and 1 are
packed (`token`+`minimumShareBalance`; `taxProcessor`+`_initialized`+`heldSince`). Harmless mislabel,
repeated in the commit message. Re-verified on this branch against clean builds of both `f7af48e` and
`f4fa945`, comparing `(slot, offset, type, label)` for all 17 entries **and** the full `types`
dictionary: all three normalise to the same SHA-256, `bfc56c07134a76e4…`.

**Three things a clone target should have on the record that this section did not carry:**

- **Runtime size 7,392 → 7,616 bytes (+224).** EIP-170 headroom after: 16,960 bytes.
- **The ABI gained three selectors** — `CLEAR_PAID_OWN_ADDRESS()`, `CLEAR_CALLER_COULD_CALL()`,
  `CLEAR_REDISTRIBUTED()` — plus one event. **None removed, no existing selector changed.** That
  surface is now pinned mechanically against the compiled artifact by
  `test_fix_docstring_theExternalSurfaceIsCensused`, so the next addition cannot go unrecorded.
- **The layout is stable only because OpenZeppelin 5.6.1's `ReentrancyGuard` uses an ERC-7201
  namespaced slot.** If this repo ever pins an older OZ whose `_status` is a sequential `uint256`,
  every variable here shifts by one slot and every existing clone is silently corrupted — and
  `forge inspect` on *this* file would show nothing changed. On an EIP-1167 clone target with nothing
  `immutable`, that is a larger layout hazard than anything in this diff. Named here so it is on the
  record; not otherwise addressed.

**On this remediation branch specifically:** `src/ArgusDividendTracker.sol` changed only in comments,
and that is proven rather than asserted — its runtime **executable body is byte-identical** to
`f7af48e`'s (7,563 bytes both sides; only the 32-byte CBOR/IPFS metadata hash differs, as it must
when the source text changes). Every other file under `src/` is byte-identical by SHA-256.

---

## 7. Pattern count in `src/`, re-checked — and a defect found in the measurement's own instrument

Re-running the inventory: **100 mutable state-variable declarations across the six `src/` contracts**
(the scan deliberately over-collects, so struct fields are in that number), with every assignment site
per candidate marker classified set vs clear.

| marker | file | set | clear | verdict after the fix |
|---|---|---|---|---|
| **`strandedSince`** | ArgusDividendTracker | 1 (`:897`) | 1 (`:508`), reached from **5** call sites | **RESOLVED** — all 6 condition-ending paths plus the fold now clear |
| `heldSince` | ArgusDividendTracker | 2 (`:556`, `:943`) | 2 (`:571`, `:635`) | correctly paired — each clear sits adjacent to a `heldNative18 = 0` |
| `_expectedPoolCallback` | ArgusPortal | 1 (`:728`) | 1 (`:736`) | correctly paired |
| `_expectedPoolCallback` | ArgusTaxToken | 1 (`:642`) | 1 (`:649`) | correctly paired |
| `_excluded` | ArgusDividendTracker | 6 | 0 | not an instance — permanent by design, documented as the price of closing M-2's compounding half |
| `_initialized` ×5, `graduated` | all | one-way latches | 0 | not an instance — no condition to end |
| `mainPool`, `totalSupplyCache`, `positionId`, `quoteIsToken0`, `tokenIsToken0`, `dividendTracker`, `launchedAt` | all | write-once | 0 | not an instance — caches of immutable facts |
| `taxExpiry` | ArgusTaxToken | 1 (`:229`) | 0 | not an instance — a deadline compared against, never an active/inactive condition |
| `pending`, `claimable`, the four buckets | all | balances | — | not an instance |

**Count of the pattern in `src/`: zero.** That count is worth something only because the scan returns
non-trivial negatives — it found three correctly-paired markers, one of them (`heldSince`) in the *same
contract*, four slots away, with the identical `uint64`-timestamp shape and the same zero-means-inactive
convention, and it found the permanently-unpaired-by-design `_excluded` at 6 set / 0 clear. It
discriminates.

### 7.1 The instrument that could not see the defect

**CORRECTED (F-9): when this section was written, "the assignment-count scan" did not exist.** There
was no such program on any branch in any language — the pattern table in
`STRANDED_SINCE_MEASUREMENT.md` is a HAND inventory introduced with *"Every mutable state variable in
`src/` was inventoried"*, and this section retro-named it an instrument and reported a defect in it as
though a program had been run. That is the same "called measured, was inferred" error as F-3, one
section away from a paragraph about that exact error. The audit found it and reproduced the
transcript by writing the instrument itself.

**The instrument now exists and ships:** `tools/measure/marker-assignment-scan.mjs`. The transcript
below is its real output, so the claim can be re-run rather than quoted. **Its verdict was correct all
along.**

**Two clauses this transcript needed and did not have (V-4).** *(i)* **The line numbers are
`f7af48e`'s and they move whenever a comment above them moves.** Every later commit on this chain adds
comment lines to the natspec, so the same instrument on the same logical code prints `(545, 'CLEAR'),
(934, 'SET')` at `09c0b82` and **`(599, 'CLEAR'), (988, 'SET')` on `close/stranded-since`**. Re-derived
there, not copied. Only the *pair* — one CLEAR, one SET — is the claim; the integers are not.
*(ii)* **The `DEFECTIVE` / `FIXED` labels come from the program's optional third `[label]` argument,
which the quoted command line omits** — without it the tag printed is the file path. The controls
re-derive on this branch too, at their own shifted lines: `heldSince` **2 SET / 2 CLEAR**
(`:647`, `:662`, `:726`, `:1034`) and `_excluded` **6 SET / 0 CLEAR**.

```
$ node tools/measure/marker-assignment-scan.mjs src/ArgusDividendTracker.sol strandedSince
```

**The assignment-count scan reads identically on the broken and the fixed source**, and this was measured
rather than assumed:

```
DEFECTIVE f4fa945: 2 assignment sites -> [(724, 'CLEAR'), (737, 'SET')]
FIXED:             2 assignment sites -> [(508, 'CLEAR'), (897, 'SET')]
```

Its positive controls fire, which is what makes the negative mean anything: on `heldSince` — a
scalar, four slots away in the same file — it returns `2 SET / 2 CLEAR` at `:556`, `:571`, `:635`,
`:943`, and on `_excluded` it returns `6 SET / 0 CLEAR`, both matching the hand table below exactly.

One set, one clear, in both. A "set sites vs clear sites" table **cannot detect this defect class at
all** — which means the measurement's own pattern table carried its `strandedSince` verdict in its prose
("5 paths end the condition without clearing"), not in its counts. Anyone re-running that scan on another
contract in this program and reading the columns would get a clean bill of health from an instrument that
is blind to the thing being looked for.

**The count that carries the verdict is: how many paths can END the condition, versus how many clear.**
For `strandedSince` that is now 6 of 6 plus the fold. ~~and it is machine-checked by
`test_fix_docstring_everyPathThatEndsTheConditionClearsTheMarker` rather than by a grep.~~
**CORRECTED (F-1): that test was NOT machine-checking it** — it is a hardcoded list of seven blocks,
and an eighth path added without a clear left all 419 tests green. It is machine-checked now, by two
further tests; see §8. Every other marker in the table above was re-checked by hand against that
stronger question, not against the counts, and that is still a hand check.

**What else in this program cited a verdict from that scan — the sweep, and its width.** Because the
scan was prose, the answer is bounded and can be stated exactly. Searched, case-insensitively, for
`assignment[- ]count`, `assignment site`, `pattern[- ]count`, `pattern table`, `set sites`,
`clear sites`, `set vs clear`, `1 set, 1 clear`, `state-variable declarations` and `inventoried`,
across **665 files of every type** in the working tree (`lib/`, `out/`, `cache/`, `.git/`,
`node_modules/` and `__pycache__` excluded; 42 of them markdown) and separately with `git grep` over
**all 41 local and remote refs** covering 502 reachable commits.

**Hits: `STRANDED_SINCE_MEASUREMENT.md`, this document, and the audit report — and nothing else.**
The only other match anywhere is `src/ArgusDividendTracker.sol:478`, prose about `_clearStranded`'s
*call* sites, which is not a scan verdict. No other audit or spike in this program
(`AUDIT_HOOK_PERMANENCE.md`, `AUDIT-MAINNET.md`, `V4_FEE_LOCKER_REPORT.md`,
`V4_FEE_LOCKER_REMEDIATION.md`, `SPIKE_*.md`, `VERIFICATION.md`, `CHECKUP.md`) carries a verdict of
this shape. **Nothing else is contaminated.**

---

## 8. The docstring — and making a fourth instance harder

The old natspec on `strandedSince` said the marker is *"cleared the moment a later full-gas attempt
succeeds."* That was false of the code beneath it from `71599e8` (2026-09-03) until this commit. Changing
the code and leaving the sentence would merely relocate the error: the next reader inherits the same wrong
model, and the two green tests in §3.4 were written *from* it.

The rewritten natspec does four things:

1. **States the invariant so it can be falsified** — an *unbroken interval of demonstrated
   unreachability*, with the three events that break it named explicitly.
2. **Names the test that proves it**, and states the convention that naming is meant to establish:
   *in this file an invariant sentence names the test that proves it; a sentence with no named test is a
   claim, not an invariant, and should be read as one.* That is the answer to "this is the third contract
   in this program with a false natspec sentence, write it so a fourth is harder" — all three were false
   the same way, a property asserted about code that no test ever checked, in a comment nobody re-read
   when the code around it grew. A named test is the only thing that fails when the code moves.
3. **Carries its own history** — what the sentence used to say, that it was false, from which commit,
   what the consequence was, and that nobody was harmed because the deployed implementation predates the
   feature.
4. **Retires the gas objection onto a measured number** rather than deleting it, and keeps the half of it
   that survived: `_withdrawFor`'s *failure* branch must still write nothing (§4.3).

~~`test_fix_docstring_everyPathThatEndsTheConditionClearsTheMarker` is the machinery, not the decoration:
it walks all seven paths in one test and asserts each clears, so a seventh payout path added later
without a clear fails it.~~

🔴 **CORRECTED (F-1) — THIS WAS THE FOURTH INSTANCE, INSIDE THE COMMIT WRITTEN TO PREVENT ONE.** That
test is a hardcoded list of seven `{ … }` blocks. It performs no ABI reflection, no selector
enumeration, no bytecode or source scan and no invariant fuzz over entrypoints, so it has **no
mechanism by which an eighth path could enter its field of view**. The audit added a `claimAll`
shaped exactly like `claim` — full gas, holder's own address, `nonReentrant`, reverts on failure —
with only the `_clearStranded` line omitted, which is precisely the shape the next author produces,
and got **419 of 419 green with the original defect fully restored**. The sentence written to stop a
fourth false natspec *was* the fourth: a property asserted about a test that nothing checked.

**What it is now.** Two further tests, in the same file, that fail on an ADDITION rather than on a
regression:

| test | mechanism | catches |
|---|---|---|
| `test_fix_docstring_everyPathThatEndsTheConditionClearsTheMarker` | drives all seven paths | a LISTED path regressing |
| `test_fix_docstring_theExternalSurfaceIsCensused` | reads `methodIdentifiers` from the **compiled artifact** and pins all 37 externally callable signatures against a table that classifies each as condition-ending or not | any external function ADDED or removed — value-bearing or not |
| `test_fix_docstring_everyValueBearingCallSiteAlsoClears` | reads `src/ArgusDividendTracker.sol` and asserts every function containing an outbound value call (`.call{value:` **and** the two assembly `call(…)` sites) also calls `_clearStranded`; also asserts `.transfer(`, `.send(`, `delegatecall` and `selfdestruct` appear nowhere | a payout added inside an EXISTING function, which changes no selector and which the census is blind to by construction |

Both were shown red before they were believed, against two different constructions, and the two
mutants demonstrate that the pair is not one test wearing two names — the census alone misses the
internal-helper payout, and the scan alone would miss a new external function that pays through an
existing helper:

```
mutant: the audit's eighth path (`claimAll`, external, value call, no clear)
  [FAIL: an EXTERNAL FUNCTION WAS ADDED and is not classified: claimAll(address) …]  theExternalSurfaceIsCensused
  [FAIL: `claimAll` makes an outbound VALUE CALL and never calls _clearStranded]      everyValueBearingCallSiteAlsoClears
  -> 419 passed, 2 failed

mutant: a payout added as an INTERNAL helper reached from `syncPool()` (no new selector)
  [PASS]                                                                              theExternalSurfaceIsCensused
  [FAIL: `_sweepTo` makes an outbound VALUE CALL and never calls _clearStranded]       everyValueBearingCallSiteAlsoClears
```

**What none of the three catches — CORRECTED on `close/stranded-since`, because the sentence that
stood here was wrong in both directions.** It said a second value call inside a function that already
clears was the residual. It is not: the scan's site count goes 4 → 5 and the test fails
*"the number of outbound value-call sites in this file changed"* (demonstrated red). And the scan was
**far weaker than this paragraph claimed** — it matched two literal binding forms, `.call{value:` and
`:= call(`, so of eight spellings of one identical defect it caught **two**. Six took 455 of 455 green
with the marker never cleared, and two of those six contained no assembly at all
(`user.call{gas: gasleft(), value: v}("")` and the same options spread over three lines).

The scan now matches the **call opcode** rather than a binding form, refuses by name the two shapes a
line-based matcher cannot model, and pins the inheritance list; all eight spellings are red. **The
residual that remains is PATH-INSENSITIVITY**, which no lexical scan can close: a helper whose clear
sits behind a `bool` parameter, passed `true` from `claim` and `false` from a hidden internal path,
holds every count and set equality the file asserts and takes the full suite green. Both batteries are
committed — `tools/mutate/mutants/payout_shape.py` and `tools/mutate/mutants/path_insensitive_clear.py`
— so the residual has a runnable instrument rather than a sentence. Full account: §1 of
`STRANDED_SINCE_CLOSE.md`.

Mutants M7–M10 each turn the first of the three red, so it is not passing by accident.

---

## 9. Corrections and open items

**Corrections made in this document:**

1. The brief's *"every fork test in the repo launches with `dividendBps > 0`"* — measured **9 of 12**, not
   every; three launch at zero, one of them deliberately mirroring the live ARGUS config (§0).
2. The measurement's §4.2 arithmetic estimate of the batch cost was **6.6% low on the delta**; measured
   +2.783%, not +2.59% (§5). Its conclusion is unaffected.
3. The measurement's pattern-count instrument **cannot detect this defect class**; its `strandedSince`
   verdict came from prose, not from its own columns (§7.1).
4. Of the 12 tests red before the fix, **two are red for a premise reason and are not evidence about the
   defect** (§3.1). ~~Two.~~ **ONE — see correction 5.**

**Corrections made on `remediate/stranded-since` (2026-09-05), after the independent audit. Nothing
in this document was deleted; each is marked in place.**

5. **F-8** — the honest pre-fix red count is **11**, not the 10 implied by §3.1. Only one of the two
   flagged tests is genuinely premise-only; re-derived against `f4fa945` rather than accepted.
6. **F-1** — §8's completeness claim, and the natspec sentence it quotes, were **false**. Two
   enumerating tests now make them true; both shown red against the audit's own eighth-path
   construction (§8).
7. **F-2** — the `StrandedCleared` event and its three reason codes had **zero** coverage. Six tests
   added; the reason-swap and emit-deletion mutants now go red by name rather than via an unrelated
   gas probe's subtraction underflowing (§2.2).
8. **F-3** — the shipped source called the retracted 420,000 / +2.60% arithmetic estimate "measured",
   twice, in the commit whose §5 exists to draw that distinction. Both sites now carry measured
   figures.
9. **F-4** — the gas headline understated the reachable ceiling: **18,114,739 (60.4% of a block)**,
   delta **+8.111%**, clear cost **4,541** not 790, and the cliff moved 350→345 typical / 355→330
   worst case (§5).
10. **F-5** — five sibling mutants in the two classes called "load-bearing" survived all 419 tests.
    All five are now killed (§4).
11. **F-6** — the natspec's *"anything payable at 30k is payable at full gas"* was a false universal.
    Narrowed at the site, counter-example constructed and run.
12. **F-7** — *"the sequences each test drives are byte-for-byte unchanged"* was false of two of the
    six (§3.3).
13. **F-9** — the "assignment-count scan" did not exist as a program. It does now, and ships; the
    sweep for other uses of its verdicts found none (§7.1).

**Open, and none of it is in scope here:**

- **`test_hazard41_theClearMeansCouldCall_notCouldReceive` is a *positioned* guard, not a proof about code
  that does not exist.** If a relayed or signature-authorised `claimTo` is ever added, that test will not
  automatically fail — it asserts a property of today's `claimTo`. The seam is documented at the clear
  site so the next author meets the argument; that is a comment plus a test, not an enforcement.
- **The §3.4 fold-marker fix guards a future that does not exist.** Exclusion is permanent today and there
  is no path to reverse it, so this half of the change is unreachable-by-construction and its value is
  entirely in not arming a hazard for whoever makes exclusion reversible.
- **Nothing here is exercised on chain.** Every assertion in this document is a local-chain or
  static-analysis measurement plus a green fork suite. `nextRoundId`-equivalent for this contract is zero:
  no `ArgusDividendTracker` clone has ever existed on Arc, so no path in this file has ever run against
  real value. That is unchanged by the fix and is the honest bound on all of it.
- **F-10, pre-existing, out of scope, LOGGED HERE SO IT IS NOT LOST.** `claimTo` lets **anyone** drain
  a holder that anyone can drive. A permissionless `execute(target, data)` helper, a relayer or an
  aggregator holding a share can be made to call `claimTo(attacker)` by a stranger, and its dividends
  leave. Demonstrated in `test_auditB2_aDrivableHolderIsDrainableByAnyone`, which sends the victim's
  entire owed balance to an attacker-controlled sink. **This predates this change** — `claimTo` has
  the property at `f4fa945` too — and the marker clear that follows is *correct* by the fix's own
  argument, since the holder demonstrably can call. It is recorded, not fixed: it is a property of
  `claimTo`'s design, not of the marker, and it is out of scope for a remediation whose only
  production edit is comments. **Whoever ports this to v4 should decide it deliberately.**
- **`deposit()` and `syncPool()` are re-enterable during every full-gas payout**, and neither the
  fix's reentrancy fixture nor its §1.4 tries them. Constructed and run by the audit
  (`test_auditA2_reentryIntoUnguardedDepositDuringAFullGasPayout`): both succeed, neither touches
  `strandedSince`, the clear still runs, and the re-entrant depositor is simply credited its own
  pro-rata slice back. **Harmless, measured** — but §1.4's "all six payout entry points rejected" is
  not a statement about the whole external surface, and it read like one.
- ~~**`MAX_BATCH`'s own natspec says "Measured worst case is ~85k gas per holder".** Measured here:
  **90,573**. Pre-existing, untouched by either commit, recorded because §5 now measures it.~~
  **CLOSED on `close/stranded-since`.** Leaving a figure below the measured worst case under the word
  *"Measured"* in shipped source is F-3's exact shape, and this is the file that has already carried
  three false natspec sentences; "pre-existing and disclosed" stops being a reason the second time a
  verification pass has to write it down. The natspec now reads **90,573 per holder / 18,114,739 for a
  full 200 / 60.38% of an Arc block**, names `{ArgusBatchGasCeilingTest}` as the instrument, gives the
  cheap end (16,606,195 for 200 cold EOAs, `{ArgusBatchGasProbeTest}`) so the range is visible, and
  records what it used to say. Comment-only, as with everything else in `src/` on this chain.
- **The v4 item stands.** `../ARC_V4_NOTES.md:110-114` records the tracker as `[BLOCKED]` for a
  holder-rewards token line on v4, on the grounds of this exact defect. That blocker's stated *reason* is
  now resolved; whether the tracker ports to v4 at all is a separate question (`mainPool()` expects a
  per-pair pool address and v4 holds balances in a PoolManager singleton), and that question is untouched
  here.
