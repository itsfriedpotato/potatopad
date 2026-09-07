# Independent adversarial audit — `strandedSince` fix (`f7af48e`)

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


**Subject:** `src/ArgusDividendTracker.sol` on `fix/stranded-since` (`f7af48e`), against its parent
`f4fa945`.
**Claim documents under audit:** `contracts-ark/STRANDED_SINCE_FIX.md` (the fix report) and
`contracts-ark/STRANDED_SINCE_MEASUREMENT.md` (the measurement it rests on).
**Auditor branch:** `audit/stranded-since-fix`, cut from `f7af48e`.
**Chain:** Arc mainnet 5042, read-only, `https://rpc.arc-scan.org`. Nothing was deployed; no
transaction was sent.
**Toolchain:** forge 1.7.1, solc 0.8.24, cancun, optimizer 200 — the repo's own `foundry.toml`.

`src/` was modified only transiently, for mutation testing, and restored after every mutant by a
harness that refuses to proceed on a failed restore. §G proves every file under `src/` is
byte-identical to `fix/stranded-since`.

---

## 0. Verdict

**The code change is correct and I could not break it.** The load-bearing ordering decision holds
under every attack I constructed. `claimTo` cannot be used by a third party to clear another
holder's marker. The fold's clear is inert exactly as claimed, and its inertness premise is
defended by tests that predate the fix. The storage layout is byte-identical across all 17 layout
entries. The live premise — no clone exists, the deployed implementation predates the feature —
holds at a head the report never saw, verified by two routes it did not use.

**What is wrong is the machinery the change built to keep itself true, and several of its
numbers.** The commit's stated purpose is to stop a fourth false natspec sentence, and its named
mechanism for that is one test that the source claims enumerates every condition-ending path. It
does not: it is a hardcoded list of seven blocks, and a seventh payout path added without a clear
leaves all **419 unit tests green** with the original defect fully restored (**F-1**, constructed
and run). Separately, the entire `StrandedCleared` event and reason-code apparatus — the fix's only
off-chain-visible artefact, and the subject of twenty lines of natspec about why the three reasons
must be distinguished — has **zero** test coverage, and a mutant that swaps the reason codes
survives all 419 tests (**F-2**).

None of the findings blocks the change. **F-1 blocks the claim the change makes about itself**, and
it should be fixed before the sentence is relied on by whoever ports this to v4.

Nine findings, ranked in §1. Five things I constructed that found nothing are in §F, with what each
would have caught.

---

## 1. Findings, ranked

| # | severity | finding | §|
|---|---|---|---|
| **F-1** | **High (claim, not code)** | The completeness claim is false. `test_fix_docstring_everyPathThatEndsTheConditionClearsTheMarker` is a hardcoded list; the natspec that names it says a seventh payout path added later "fails that test". It does not — 419/419 green with the defect reintroduced. | A.3 |
| **F-2** | **Medium** | The `StrandedCleared` event and its three reason codes have zero test coverage. Swapping the reason codes survives 419 tests; deleting the emit is caught only by an unrelated gas probe's subtraction underflowing. | D.4 |
| **F-3** | **Medium** | The shipped source calls the *retracted arithmetic estimate* "measured", twice, in the commit whose §5 exists to draw that distinction. | E.3 |
| **F-4** | **Medium-low** | The gas headline understates the reachable ceiling. Measured ceiling for a 200-batch is ~~**18,114,739 (60.4% of a block)**~~ **17,554,739 to 18,114,739 (58.5-60.4%)**, not 16,606,195 (55.4%); the fix's delta there is **+8.11%**, not +2.78%. The "790 gas" clear cost is a same-transaction dirty-slot artefact — production cost is **4,550**. | C.1 |
| **F-5** | **Medium-low** | The mutant set is thinner than "M2 and M5 are the load-bearing ones" implies. Five sibling mutants in exactly those two classes survive all 419 tests. | D.3, D.4 |
| **F-6** | **Low** | The natspec's "anything payable at 30k is payable at full gas" is a false universal. Counter-example constructed and run. | A.1 |
| **F-7** | **Low** | "The sequences each test drives are byte-for-byte unchanged" is inaccurate for two of the five flipped controls; both gained new driving steps. | D.1 |
| **F-8** | **Low** | The honest pre-fix red count is **11**, not the report's 10 and not the headline 12. One of the two tests it self-flags as premise-only still fails pre-fix on a substantive assertion. | D.2 |
| **F-9** | **Info** | The "assignment-count scan" whose blindness the report reports as a finding does not exist as an instrument — on any branch, in any language. Its verdict is nonetheless correct; I wrote the instrument and reproduced its transcript exactly. | E.4 |
| **F-10** | **Info, pre-existing, out of scope** | `claimTo` lets anyone drain a permissionlessly-drivable contract holder. Predates this change. | B.1 |

---

## A. The ordering

### A.1 Can the send succeed and the clear not run?

**No.** Five routes attacked; none produces a persisted send without its clear.

**(a) A revert after the send.** There is no code between the send and the clear at any of the five
sites. `claim:705→712`, `claimTo:744→778`, `reclaimStranded:876→884`, `_withdrawFor:1038→1076`.
The one site with intervening code is the fold (`:912 pending -=`, `:915 _exclude`, `:936 clear`),
and there the "send" already failed, so there is nothing to persist. `_exclude` can only revert on
a `totalShares` underflow, which would unwind the whole transaction.

**(b) Out-of-gas in the tail.** This is the interesting one, because `_withdrawFor` does not revert
on payout failure — so if partial commitment were possible anywhere, it would be here. It is not:
the send and the clear are in one EVM frame, and an OOG after the send unwinds the send. Proved
rather than argued, by sweep: `test_auditA3_noGasLevelPersistsASendWithoutItsClear` walks the gas
supplied to `distributeDividend([markedHolder])` from 20,000 to 300,000 in 2,000-gas steps and at
**every** level asserts `valueMoved == markerCleared`. Measured boundary: highest failing level
**38,000**, lowest succeeding level **40,000**. No level in between or outside produces a split.

**(c) Reentrancy through the send reaching a different clear site.** All five clear sites sit inside
functions carrying `nonReentrant` (`claim`, `claimTo`, `reclaimStranded`, and `_withdrawFor`'s three
external entrypoints `withdrawDividends`, `withdrawDividendsFor`, `distributeDividend`). OZ 5.6.1's
guard is a single ERC-7201 namespaced slot shared by all of them, so re-entry into any second site
reverts. Verified by reading `lib/openzeppelin-contracts/contracts/utils/ReentrancyGuard.sol:88–105`
rather than by reading the modifier list.

Two external functions are **not** guarded — `deposit()` and `syncPool()` — and neither the fix's
tests nor its report tries them. I did:
`test_auditA2_reentryIntoUnguardedDepositDuringAFullGasPayout` re-enters both from inside a
full-gas `claim` payout. Both succeed (`depositOk == true`, `syncOk == true`). Neither touches
`strandedSince`; the clear still runs; the re-entrant depositor is simply credited its own pro-rata
slice back (measured: 0.5 ETH of a 1 ETH donation at a 50% share). **No finding — but the
reentrancy claim in §1.4 of the report rests on a fixture that never tried these two.** See F-6's
neighbour in §D.4.

**(d) A partial send.** Not expressible. Every payout is a single `call` with the full
`amountNative18`; there is no partial-withdrawal path in the contract. `withdrawableDividendOf` is
a view; `pending[user]` is zeroed before the send and restored in full on failure.

**(e) A recipient that consumes the stipend and returns success.** Constructed
(`StipendBurner`, `GasCliffBurner`). The clear runs normally — the stipend bounds what the *callee*
spends, and the caller's remaining gas is untouched by how the callee spent its budget. Measured in
§C.

### A.2 Paths that end the condition and do not clear

I enumerated independently, from the source, before reading the report's count.

Every write to `pending` is at `:474` (`_settle`), `:702` (`claim`), `:741` (`claimTo`), `:856`,
`:893`, `:912` (`reclaimStranded`), `:1001`, `:1058` (`_withdrawFor`). Every value-bearing external
call is at `:705`, `:744`, `:876`, `:1038` — four, and no `transfer`, `send` or `selfdestruct`
anywhere. So the complete set of paths that can end the condition is:

| # | path | reaches | clears at |
|---|---|---|---|
| 1 | `claim(u)` | `u`'s own address, full gas | `:712` |
| 2 | `claimTo(dest)` called by `u` | `u` demonstrably called | `:778` |
| 3 | `withdrawDividends()` by `u` | `u`'s own address, 30k stipend | `:1076` |
| 4 | `withdrawDividendsFor(u)` | same | `:1076` |
| 5 | `distributeDividend([…u…])` | same | `:1076` |
| 6 | `reclaimStranded(u)`, payout branch | `u`'s own address, full gas | `:884` |
| 7 | `reclaimStranded(u)`, fold branch | the balance is retired | `:936` |

**Seven paths, five call sites** (3, 4 and 5 fan into one `_withdrawFor` site). I found no eighth.
Candidates I checked and rejected: `_exclude` via `syncPool`/`_syncPool` (removes the share, does
not pay anyone, `pending` survives); `setShare` dropping a holder under `minimumShareBalance` (same);
the fold's `remaining == 0` branch (same function, already clears); `receive()` (inbound only).

**Reconciliation with the report.** The summary table says "before **1 of 6**, after **6 of 6**,
plus the fold" — six payout paths plus the fold, denominator excluding the fold on both sides. The
commit message says "five sites". The natspec says a **seventh payout path** added later would fail
the test. All three are internally consistent with my count of 7 paths / 5 sites. **There is no
discrepancy to reconcile in the counting.** There is one in the test's own comment: the docstring on
`test_fix_docstring_everyPathThatEndsTheConditionClearsTheMarker` says it enumerates *"the five
payout exits plus the fold"* while its body enumerates **six** payout exits plus the fold. A
miscount inside the test that the source names as the proof of a count.

### A.3 F-1 — the completeness claim is false

`src/ArgusDividendTracker.sol:249–255` states:

> PROVED BY: … `test_fix_docstring_everyPathThatEndsTheConditionClearsTheMarker`, **which enumerates
> every path in this contract that can end the condition** and asserts each one clears. **A seventh
> payout path added later without a clear fails that test.**

and §8 of the report repeats it: *"it walks all seven paths in one test and asserts each clears, so
a seventh payout path added later without a clear fails it."*

**The test is a hardcoded list of seven `{ … }` blocks** (`ArgusStrandedSinceFix.t.sol:330–402`).
It performs no ABI reflection, no selector enumeration, no bytecode or AST scan, and no invariant
fuzz over entrypoints. It has no mechanism by which an eighth path could enter its field of view.

**Reproduction.** Transiently added to `src/ArgusDividendTracker.sol` one function, shaped exactly
like `claim` — full-gas payout to the holder's own address, `nonReentrant`, reverts on failure —
with the `_clearStranded` line omitted, which is precisely the shape the next author would produce:

```solidity
function claimAll(address user) external nonReentrant returns (uint256 amountNative18) {
    if (user == address(0)) revert ArgusErrors.ZeroAddress();
    _settle(user);
    amountNative18 = pending[user];
    if (amountNative18 == 0) revert NothingToClaim();
    pending[user] = 0;
    totalPaidNative18 += amountNative18;
    (bool ok,) = user.call{value: amountNative18}("");
    if (!ok) revert PayoutFailed();
    emit Claimed(user, msg.sender, amountNative18);
}
```

Result:

```
Ran 20 test suites in 7.42s: 419 tests passed, 0 failed, 0 skipped (419 total tests)
```

**419 of 419 green.** The three stranded suites: 50 of 50 green. `src/` restored and hash-verified.

**Consequence.** A holder paid in full through `claimAll` keeps a live marker, spends the rest of
its grace window while healthy and paid, and loses its entire settled balance plus permanent
exclusion to one later failure — the exact defect this commit closed — and every gate in the repo
says green.

**Severity.** No money is at risk today; the eighth path does not exist. But the commit's stated
deliverable is *"the convention offered against a fourth instance in this program, since all three
were false the same way: a property asserted about code that no test ever checked."* The sentence
written to prevent a fourth instance **is** the fourth instance: a property asserted about a test
that nothing checks. It is also the sentence a v4 port will read first
(`ARC_V4_NOTES.md:110–114` names this contract `[BLOCKED]` on exactly this defect class).

**What would satisfy the claim as written.** Something that fails when a path is added, not when a
listed path regresses — e.g. a test that reads the compiled ABI, collects every non-view external
function, and asserts each one either appears in an allowlist or contains no value-bearing call; or
a bytecode-level assertion that every `CALL` with non-zero value in the runtime is followed by the
`_clearStranded` jump target. Not proposed as a fix (none applied); stated so the finding is
actionable.

---

## B. `claimTo` clears on weaker evidence

### B.1 Can a third party clear a genuinely stranded holder's marker?

**No, and the reason is structural rather than incidental.** `claimTo` reads `_settle(msg.sender)`,
`pending[msg.sender]`, `pending[msg.sender] = 0` and `_clearStranded(msg.sender, …)` — four
references, one address, `msg.sender` throughout (`:735–778`). There is no address parameter
naming the holder; `destination` only receives value. A third party calling `claimTo` clears its
own marker, which it does not have.

Constructed and run: `test_auditB1_thirdPartyCannotClearAnothersMarkerViaClaimTo` gives a `Deaf`
holder a marker, then has an unrelated attacker call `claimTo(sink)`. The victim's marker is
byte-identical afterwards. **Passes.** The new-defect hypothesis the brief pointed at is refused.

The seam the report documents at the site is the real one and it is correctly located: a relayed or
signature-authorised `claimTo` would make `msg.sender` somebody other than the holder, and the
clearing line would then rest on nothing. The report is honest that
`test_hazard41_theClearMeansCouldCall_notCouldReceive` is a *positioned* guard, not an enforcement:
it asserts a property of today's `claimTo` and would not automatically fail if a relayer were added.
I confirm that reading — it would pass unchanged against a relayed `claimTo`, because it drives the
holder directly.

**F-10, pre-existing and out of scope.** A holder that *anyone* can drive — a permissionless
`execute(target, data)` helper, a relayer, an aggregator — can be made to call `claimTo(attacker)`
by a stranger, and its dividends leave. Constructed:
`test_auditB2_aDrivableHolderIsDrainableByAnyone` sends the victim's entire owed balance to an
attacker-controlled sink. **Passes.** The marker clear that follows is *correct* by the fix's own
argument (the holder demonstrably can call), so this is not a defect the fix introduced; `claimTo`
has this property at `f4fa945` too. Recorded because it is the sharpest thing in the neighbourhood
and because the "it could call" evidence is satisfied by a call the holder did not choose to make.

### B.2 The fold's third, separately-argued reason

The argument (`:917–935`, report §2.3): the fold's clear is measured inert today, and its value is
that *"the day anybody makes exclusion reversible, a STALE marker arms an immediate, grace-free
re-fold, while a cleared one gives the re-included holder the full `STRANDED_GRACE` it is owed.
Clearing is the safe direction."*

**I tried to break the inertness claim and could not.** `test_auditB3_theFoldIsInertUnderEveryReEntryRoute`
folds a `Deaf` holder and then attacks the resulting state from every route that writes `pending`:
`setShare` above the floor, twice; two fresh deposits; `syncPool`. Afterwards `shareOf == 0`,
`pending == 0`, `withdrawableDividendOf == 0`, `isExcluded == true`, and `reclaimStranded` reverts
`NothingToClaim`. **Passes.** The mechanism is `setShare:361` computing
`newShare = (_excluded[user] || …) ? 0 : balance` and then short-circuiting at `:369` on
`newShare == oldShare`, so `_settle` is never reached — the report's stated mechanism, confirmed.

**And the premise is genuinely defended, which the report undersells.** Mutant **A-M7** removes the
`_excluded[user]` term from `setShare`'s share computation — the exact half of the inertness
argument that is a property of a *different* function. It is **killed** by two tests that predate
this commit (`test_Pool_IsExcludedLazilyWithoutAnyoneCallingSync`,
`test_SetShare_ExcludedAddressesNeverAccrue`). The report calls that property one "holding by luck
rather than by design"; measured, it holds by two direct tests.

**Where the argument does not survive contact: "clearing is the safe direction" is asymmetric and
is stated as if it were not.** Take the hypothetical the argument is built on — exclusion becomes
reversible — and run it against a holder that is genuinely, permanently unpayable (the population
`reclaimStranded` exists for). With the marker **cleared**, re-inclusion gives that holder a full
fresh 30-day window during which it re-enters the denominator and diverts a fixed fraction of every
deposit into the same hole that finding M-2 was raised to close, and a keeper must wait out two
probes a month apart to fold it again. With the marker **stale**, it is folded on the next probe.
Clearing is safe *for the holder* and costly *for everyone else*; the report presents only the first
half. This does not make the choice wrong — a re-included holder that has become payable is paid by
the first probe and never reaches the window at all — but the sentence should carry the trade.

**One thing I checked and found sound:** the fold does not violate the natspec's own invariant. The
iff names "`u`'s balance being folded away by `reclaimStranded`" as one of the three breaking
events, so `strandedSince == 0` on a demonstrably-unpayable, excluded holder is exactly what the
invariant licenses. I tried to catch it self-contradicting here and it does not.

---

## C. The gas cliff

### C.1 F-4 — measured cost curve and the block-fit point

**Method.** Foundry executes a whole test body in one transaction context, so every slot a set-up
loop touches is warm when the measurement runs. Both the fix's probe and my first attempt were
distorted by this. All figures below re-cool every touched account and the tracker with `vm.cool`
immediately before measuring, which is the state a real transaction starts in.

The report's own probe reproduces exactly on my machine:

```
MEASURED distributeDividend(200) gas: 16606195   (per holder 83030)
PRE-FIX  distributeDividend(200) gas: 16156573
DELTA total 449622   per holder 2248   +2.782%   share of a 30M block 55.353%
```

**But its 200 recipients are cold, code-less EOAs — the cheapest recipient the function can have.**
They consume none of the 30,000-gas stipend, and its `_share`/`totalShares` slots are left warm by
the set-up loop. Measured against reachable recipients:

| batch of 200, first payout | gas | per holder | share of a 30M Arc block |
|---|---|---|---|
| cold EOAs — **the fix's probe** | 16,606,195 | 83,030 | 55.35% |
| cold EOAs, re-cooled (mine) | 17,408,191 | 87,041 | 58.03% |
| contracts that burn the whole stipend | 17,204,382 | 86,021 | 57.35% |
| **the same, each carrying a live marker — the ceiling** | ~~**18,114,739**~~ **17,554,739-18,114,739** | ~~**90,573**~~ **87,773-90,573** | ~~**60.38%**~~ **58.52-60.38%** |

The delta against the pre-fix source, measured on the same instrument in a `f4fa945` worktree:

| | pre-fix | post-fix | delta |
|---|---|---|---|
| 200 stipend-burners, unmarked | 16,754,760 | 17,204,382 | **+449,622 (+2.68%)** |
| 200 stipend-burners, marked (ceiling) | 16,755,717 | ~~18,114,739~~ **17,554,739-18,114,739** | ~~**+1,359,022 (+8.11%)**~~ **+799,022 to +1,359,022 (+4.77% to +8.11%)** |

The unmarked delta is **exactly** the report's +449,622 — a clean independent cross-check of its
headline number. The marked case is nowhere in either document, and it is the case the fix
introduces.

**The "790 gas" figure is an artefact of the probe's shape.**
`test_measure_theClearItselfOnAMarkedHolder` stamps the marker with `reclaimStranded` and clears it
in the **same** Foundry transaction. Under EIP-2200 the slot is then *dirty*, and writing it back to
its transaction-original value of zero costs ~100 gas. In production the stamp and the clear are
always in different transactions, so the slot is clean and non-zero. Measured side by side in
`test_auditC2c_theClearCostsFarMoreOnACleanSlot`:

```
(i)  dirty slot, stamped in the same tx : 36,370   (the report's shape)
(ii) clean cold slot, marked            : 60,488
(ii) clean cold slot, UNMARKED control  : 55,938
(ii) cost of the clear, production shape:  4,550
```

**4,550 gas, not 790 — a 5.8× understatement**, and it agrees with the 200-holder derivation to
within two gas ((18,114,739 − 17,204,382)/200 = 4,552). The report's justification for not
multiplying by 200 — *"a batch of 200 marked holders is not a state the chain can be in"* — is also
**false as written**: 200 marked holders is reachable for well under a dollar, and the contract's
own `_withdrawFor` comment describes deploying forty such contracts for the memory-expansion
attack. The *conclusion* it supports nevertheless holds, for a reason the report does not give: a
prior `reclaimStranded` that set the marker also pre-writes `pending` and `_debtX128`, which makes
the later batch **cheaper**, so the marker cost and the first-payout cost do not fully stack in
practice. The 18.1M ceiling above forces them to stack by writing the marker with `vm.store`.

**The cliff, measured rather than extrapolated.** `MAX_BATCH` was raised to 5,000 by a transient
mutant and batch size swept in steps of 5:

| recipient shape | largest batch that fits 30M | first that does not | at |
|---|---|---|---|
| cold EOAs, **post-fix** | **345** (29,998,769 gas — 1,231 gas of margin) | 350 | 30,433,334 |
| cold EOAs, **pre-fix** | **350** | 355 | — |
| worst case, **post-fix** | **330** | 335 | 30,316,721 |
| worst case, **pre-fix** | **≥345** (no overflow found up to 345) | — | — |

**The fix moved the cliff closer, and the report does not say so:** by 5 holders in the typical
case (350 → 345, −1.4%) and by at least 15 in the worst case (≥345 → 330, ≥−4.3%).

**None of this threatens anything**, and that is the point of reporting it precisely.
`MAX_BATCH = 200` is a hard ceiling — `test_auditC3_theBatchIsBoundedAt200` confirms a 201-entry
array reverts `BatchTooLarge` — so `distributeDividend` cannot reach the cliff by any route. The
margin is 1.65× at the measured worst case. What the report should have said is that its "44.6% of
it to spare" is really **39.6%** at the reachable ceiling, and that the ceiling moved.

### C.2 Is the holder set bounded?

**The holder set is unbounded; the batch is not.** `setShare` is called by the token on every taxed
trade and there is no cap on distinct holders. But `distributeDividend` reverts above 200
(`:975–976`), so a keeper covering N holders issues `ceil(N/200)` transactions, each of which fits.
There is no holder count at which the batch stops fitting, because the batch cannot grow.

### C.3 Can the fold become permanently unexecutable?

**No.** `reclaimStranded` is O(1) in the holder set: one settle, one full-gas call, one `_exclude`
(itself O(1)), one accumulator write. Measured with 301 holders present:
`test_auditC4_theFoldIsConstantCostInTheHolderSet` → **59,482 gas**. There is no path where the
fold becomes unexecutable and balances are stuck for a gas reason.

---

## D. The tests that changed sides

### D.1 The five flipped controls, individually

Checked by diffing `f4fa945..f7af48e` on `test/unit/ArgusStrandedSinceStale.t.sol` and reading each
body, not by trusting the name map.

| # | old → new | driving sequence | expectation | verdict |
|---|---|---|---|---|
| 1 | `queryA_control_paidInFullByClaimKeepsALiveMarker` → `queryA_afterTheFix_claimClearsTheMarkerItUsedToLeaveLive` | unchanged | `== stampedAt` → `== 0`, plus an added `stampedAt != 0` premise | **honest** — the behaviour changed, the assertion follows it, and the change is *strengthened* not weakened |
| 2 | `queryA_control_claimToAlsoKeepsALiveMarker` → `queryA_afterTheFix_claimToClearsTheMarkerItUsedToLeaveLive` | unchanged | same shape | **honest** |
| 3 | `queryA_control_batchPayoutAlsoKeepsALiveMarker` → `queryA_afterTheFix_aHolderTheBatchNeverPaidStillKeepsItsMarker` | unchanged | **unchanged** — renamed only | **honest**, and the most useful of the seven: it still passes because its `Vault` fixture costs more than the 30k stipend, so the batch parks rather than pays. The caveat was in the original test, and the fix confirms it from the other side |
| 4 | `queryB_control_theStaleMarkerKeepsCountingFromTheOldFailure` → `queryB_afterTheFix_theWindowRestartsAtTheClaim` | **changed** — a fresh `setDown(true)` + deposit + `reclaimStranded` probe appended | `== stampedAt` → `== 0`, plus a new 30-day-window assertion | **honest but mis-described** — see F-7 |
| 5 | `queryC_control_oneLaterFailureFoldsEverythingWithNoGrace` → `queryC_afterTheFix_aPaidHolderIsNotFoldedByOneLaterFailure` | **changed** — the trailing `_share(v,100e18); assertEq(shareOf,0,"exclusion was not permanent")` pair removed, a fresh-window assertion added | all four fold assertions inverted | **honest but mis-described** — see F-7 |
| 6 | `theMarkerSurvivesRedistributionButIsInert` → `theMarkerNoLongerSurvivesRedistribution` | unchanged | `!= 0` → `== 0`; **the inertness assertions are kept** | **honest** |

**None of the five is a test edited to match code.** Every flip corresponds to a behaviour change I
independently confirmed by running the pre-fix source, and four of the six *gained* assertions.
`test_queryC_negativeControl_aCleanHolderGetsItsFullWindow` is untouched on both sides, as a
negative control should be.

**F-7.** The report states: *"The sequences each test drives are byte-for-byte unchanged — only the
expectations moved."* That is true of four of the six and **false of `queryB` and `queryC`**, which
both gained new driving steps (a fresh outage, a fresh deposit and a fresh `reclaimStranded` probe).
The additions strengthen the tests, so the error is in the description rather than in the work — but
"byte-for-byte unchanged" is exactly the kind of sentence an auditor is meant to check, and it does
not hold.

**One deleted assertion, checked for orphaned coverage.** `queryC` dropped
`_share(v, 100e18); assertEq(shareOf, 0, "exclusion was not permanent")`. Grepping the whole test
tree, no test now makes that assertion in that form. It is nevertheless still covered, indirectly
and in the same file: `test_theMarkerNoLongerSurvivesRedistribution` pushes a fresh share after a
fold and asserts `withdrawableDividendOf == 0`, which is non-zero if the share is restored (the
holder's `_debtX128` is stale by the fold's own accumulator bump). **Not a coverage regression.**

### D.2 F-8 — the red count: eleven, not twelve, and not ten

Ran the fix's test file against `f4fa945` in a clean worktree. **12 failed, 8 passed** — matching
the report's transcript test-for-test and message-for-message.

The report self-flags two of the twelve as *"red only because their premise line needs the fix to
exist"* and puts the honest count at ten. I checked that claim rather than accepting it, by removing
the two `assertEq(strandedSince, 0, "premise: …")` lines in the pre-fix worktree and re-running:

```
[PASS] test_hazard41_claimToDoesNotTouchTheDestinationsMarker
[FAIL: the marker did not restart] test_hazard41_theClearMeansCouldCall_notCouldReceive
```

`claimToDoesNotTouchTheDestinationsMarker` is genuinely premise-only. **`theClearMeansCouldCall_notCouldReceive`
is not.** Its later assertion `assertTrue(second > firstStamp, "the marker did not restart")` fails
pre-fix on its own merits: with the marker never cleared, the second probe finds `since != 0`,
takes the `block.timestamp < readyAt` branch and returns without re-stamping, so
`second == firstStamp`. That is a substantive statement about the defect — *a stale marker means
the next probe does not restart the window* — and it is one of the more valuable ones in the file.

**The honest red count is 11.** The report under-counts its own evidence by one. The direction is
conservative, which is the right direction to be wrong in, but a document whose §3.1 opens *"read
that 12 carefully rather than as a headline"* should have the 11.

### D.3 The ten mutants, re-derived

All ten re-implemented from the report's descriptions without looking at any patch, applied one at a
time to the fixed source, the three stranded suites run, source restored and hash-checked after
each. **All ten killed.**

| # | report's kill count | mine | agreement |
|---|---|---|---|
| M1 pre-call clear | 5 | **5** — same five test names | ✓ |
| M2 cross-address `claimTo` clear | 1 | **1** | ✓ |
| M3 stamp in the failure branch | 2 | **1** conditional / **2** unconditional | ✓ once the mutant is built the same way |
| M4 fold bumps `totalPaidNative18` | 3 (one new + two pre-existing) | **3**, same three | ✓ |
| M5 `claim` drops `nonReentrant` | 1 | **1** | ✓ |
| M6 state-keyed clear | 5, identical set to M1 | **5, identical set to M1** | ✓ |
| M7 delete `claim`'s clear | 7 | **7** | ✓ |
| M8 delete `claimTo`'s clear | 5 | **5** | ✓ |
| M9 delete `_withdrawFor`'s clear | 5 | **5** | ✓ |
| M10 delete the fold's clear | 3 | **3** | ✓ |

The only divergence is M3, and it is in my construction, not in the fix: writing
`if (strandedSince[user] == 0) strandedSince[user] = …` kills one test; writing
`strandedSince[user] = …` unconditionally kills two, because repeated daily batches then keep
pushing the window out and `test_hazard45_aDailyKeeperCannotHoldTheWindowOpenForever` fires
(`2678401 != 1`). The report's M3 is the unconditional one. **Every mutant claim in the report is
reproducible.**

**M2 and M5 are genuinely single-test kills, and those tests are not dead.** M2 →
`test_hazard41_claimToDoesNotTouchTheDestinationsMarker` fails with *"claimTo cleared a third
party's marker: 0 != 1"* — the assertion fires on the mutated behaviour, not on a premise. M5 →
`test_reentrancy_everyPayoutPathIsRejectedFromInsideTheCallback` fails `3 != 6`, and the arithmetic
checks out: without the outer guard, `claim`, `claimTo` and `reclaimStranded` still revert
`NothingToClaim` (3 rejections) while the three `_withdrawFor` paths return 0 harmlessly and read as
accepted. Both tests are load-bearing for the mutant they catch.

### D.4 F-2 and F-5 — mutants nothing catches

The brief asked for an eleventh mutant of M2's and M5's classes that nothing catches. There are
**five**, plus the eighth-path mutant of §A.3. All were run against the **full 419-test unit suite**,
not just the three stranded suites.

| mutant | class | result |
|---|---|---|
| **A-M2** — swap the reason codes: `claimTo` emits `CLEAR_PAID_OWN_ADDRESS`, the fold emits `CLEAR_CALLER_COULD_CALL` | M2's | **survives 419/419** |
| **A-M3** — `claim` *also* clears `msg.sender`'s marker | M2's (cross-address) | **survives 419/419** |
| **A-M4** — `_withdrawFor` *also* clears `msg.sender`'s marker | M2's (cross-address) | **survives 419/419** |
| **A-M5** — drop `nonReentrant` from `claimTo` only | M5's | **survives 419/419** |
| **A-M8** — drop `nonReentrant` from `reclaimStranded` only | M5's | **survives 419/419** |
| A-M6 — drop `nonReentrant` from `distributeDividend` only | M5's | killed (`5 != 6`) |
| A-M1 — delete the `emit StrandedCleared` | — | killed **only** by `test_measure_theClearItselfOnAMarkedHolder` panicking on `arithmetic underflow`, because removing the event made the "marked" case cheaper than the unmarked control. Nothing asserts the event |
| A-M7 — `setShare` stops short-circuiting on `_excluded` | the fold's inertness premise | killed by two pre-existing tests — see §B.2 |

**F-2 — the event and reason codes are entirely untested.** Grep across `test/`:

```
$ grep -rn "StrandedCleared|CLEAR_PAID_OWN_ADDRESS|CLEAR_CALLER_COULD_CALL|CLEAR_REDISTRIBUTED" test/
(no matches)
```

Not one test uses `vm.expectEmit`, asserts a topic, or references any of the three constants. The
commit adds three public constants (three new ABI selectors), one indexed event, and roughly twenty
lines of natspec arguing that *"`reason` is emitted rather than inferred because the three carry
DIFFERENT evidence and an indexer that treats them alike would repeat this contract's own
mistake."* A-M2 makes the contract do precisely that — report a `claimTo` clear as a proof of
payability, and a fold as a proof the holder could call — and all 419 tests stay green.

This matters more than an untested getter would. The report's own §2.2 argues the event exists
because *"the entire point of this marker is that it is watched off chain"* and the clear must be
*"as visible as the set"*. The visibility is the deliverable, and it is the one part of the change
with no instrument on it. It is the same error class as F-1 and as the false natspec the commit
exists to remove: a property asserted in a comment that no test checks. **Third instance inside one
commit.**

**F-5 — the "load-bearing" framing is thinner than stated.** The report singles out M2 and M5
because each is caught by exactly one test. That is true of those two specific mutants and false of
their classes. In M2's class, two sibling cross-address clears survive everything. In M5's class,
the reentrancy test can only detect a missing guard on a function it either re-enters *from* or
whose behaviour changes revert→success when re-entered — so it covers `claim` and the three
`_withdrawFor` paths, and is structurally blind to `claimTo` and `reclaimStranded`, which revert
`NothingToClaim` with or without the guard. The test's name is
`test_reentrancy_everyPayoutPathIsRejectedFromInsideTheCallback`; it discriminates on **four of the
six**. Its fixture also never tries `deposit()` or `syncPool()`, the two external functions that are
genuinely unguarded (§A.1(c)).

To be fair to the change: none of the five survivors is exploitable in the shipped contract. A-M3
and A-M4 clear a marker on an address that demonstrably made a call, which is the same evidence
`claimTo` clears on. A-M5 and A-M8 remove a guard whose work is already done by
checks-effects-interactions — `pending` is zeroed before every send, so a re-entrant claim finds
nothing. That is worth stating plainly: **the contract's reentrancy safety rests on its effects
ordering, and the guard is a second line.** The findings are about the instruments, not the code.

---

## E. Clone-target and live-state claims

### E.1 Storage layout across 17 entries

Verified by my own route: a clean `f4fa945` worktree built from scratch, `forge inspect
storageLayout --json` on both, compared on `(slot, offset, type, label)` for every entry **and** on
the full `types` dictionary.

```
before entries: 17   after entries: 17
IDENTICAL          types identical: True
normalised sha256 both sides: ecc390a80f4561f9…
```

`strandedSince` stays at slot 10. The change adds three `constant`s (no storage), one event (no
storage) and one `internal` function (no storage).

Two things the report does not mention that a clone target should have on the record:

- **Runtime size 7,392 → 7,616 bytes (+224).** EIP-170 headroom after: 16,960 bytes. No risk.
- **ABI delta:** three functions added (`CLEAR_PAID_OWN_ADDRESS()`, `CLEAR_CALLER_COULD_CALL()`,
  `CLEAR_REDISTRIBUTED()`), one event added (`StrandedCleared(address,uint8)`), **none removed and
  no existing selector changed**. Checked mechanically against both artefacts.
- **The clone-safety comment at `:36–38` is true.** OZ 5.6.1's `ReentrancyGuard` reverts only on
  `_reentrancyGuardEntered()`, i.e. `value == ENTERED`, so an unconstructed slot of 0 reads as
  not-entered (`ReentrancyGuard.sol:88–92, 111–114`). It also uses an ERC-7201 namespaced slot, so
  it contributes nothing to the sequential layout — which is why `token` sits at slot 0.

Minor: "17 slots" is 17 layout **entries** occupying **14** slots (0–13); slots 0 and 1 are packed.
The report and commit message both say "17 slots". Harmless mislabel.

### E.2 The live premise at head

Re-verified at head **19,354,370** — 4,837 blocks past the report's 19,349,533 — and by two routes
the report did not use.

**Route 1, the bytecode itself** (the report used `eth_call` probing). `eth_getCode` on the
implementation `0xE12D948844dEb5D87A5185d8499224c2592d4AC3`: **5,890 runtime bytes**, against
7,392 compiled at `f4fa945` and 7,616 at `f7af48e`. Selector presence in the deployed runtime:

```
0x8d1305a5  strandedSince(address)         absent
0x399685e6  STRANDED_GRACE()               absent
0x935e6d00  reclaimStranded(address)       absent
0x1c8a1fd3  CLEAR_PAID_OWN_ADDRESS()       absent
0xa262f5f8  claimTo(address)               PRESENT   <- control
0x1e83409a  claim(address)                 PRESENT   <- control
0xac04cc40  distributeDividend(address[])  PRESENT   <- control
0x950bff9f  MAX_BATCH()                    PRESENT   <- control
0x26fda72d  HELD_FLUSH_MAX_WAIT()          PRESENT   <- control
```

The deployed implementation predates the **entire** `reclaimStranded` feature, not just this patch.

**Route 2, the launch registry** (the report inferred from the token config). Portal
`0x0F1C…587A` `tokenCount()` = **1**; the retired Ark Portal `0x3119…5756` = **0**. The one token
is `ARGUS` at `0xeCe5cA8bf9220718E5727754026757512212cb3c`. Its `dividendTracker()` is
`address(0)`; its processor `0x863a…6d61` reports `dividendBps() = 0` and
`dividendTracker() = 0x…dEaD`. **No `ArgusDividendTracker` clone exists on Arc.** n = 0.

The report's `eth_call` probes re-run and reproduce: `chainId` 0x13b2 (5042),
`HELD_FLUSH_MAX_WAIT()` → 604800, `STRANDED_GRACE()` and `strandedSince(0x…01)` both revert. I add
a second control it did not use: `MAX_BATCH()` → 200.

**Premise confirmed. Nobody was harmed and nobody could have been.**

### E.3 Both documents audited against the code

**Verified true, by re-running or re-reading:**

- 419 unit tests green, 20 suites. Reproduced.
- 266 fork tests green, 48 suites, against live Arc 5042, single-threaded. Reproduced (67.7s).
- `distributeDividend(200)` = 16,606,195 gas, delta +449,622, +2.78%, 55.35% of a block. Reproduced
  exactly; the delta cross-checks against my independent cold-baseline measurement to the gas.
- Storage layout 17 entries, identical, types identical. Reproduced by an independent build.
- The correction to the brief: **9 of 12** fork launch configurations set `dividendBps > 0` —
  8 × `5_000`, 1 × `3_334` (`ArgusShadowCrank.t.sol:773`), 3 × `0`. Counted; exact.
- The measurement's §4.2 arithmetic estimate was 420,000 / +2.59% against a measured +449,622 /
  +2.78%. The 6.6% under-count on the delta is arithmetically right.
- §3.4: `test_reclaim_aHolderThatRecoversInsideTheWindowIsPaidNotRobbed` and
  `test_reclaim_aClearedMarkerRestartsTheWindow` untouched and green "along with the other 21 tests
  in that suite" — `ArgusStrandedValue.t.sol` has exactly 23 tests and is not in the commit's diff.
- §7.1's transcript. Reproduced character-for-character including line numbers — see E.4.
- §9's open item that `ARC_V4_NOTES.md:110–114` still records the tracker `[BLOCKED]` on this
  defect. Confirmed still stale; correctly declared open rather than quietly fixed.

**F-3 — called measured, was inferred, and it is in the shipped source.** `src/ArgusDividendTracker.sol:280–283`:

> THE OLD DEV NOTE ALSO CARRIED A GAS ARGUMENT … **Measured, rather than asserted:** a full
> 200-holder batch of cold addresses costs 16,156,573 gas, and the 200 cold `SLOAD`s a marker check
> adds cost **420,000 — +2.60%**, taking a full batch from **53.9% to 55.3%** of Arc's 30M block
> limit.

and again at `:1071`:

> The cost is one cold `SLOAD` per paid holder, **measured at +2.60%** on a full 200-holder batch.

**420,000 / +2.60% is the arithmetic estimate** — the very number the report's §5 identifies as
6.6% low and §9 records as correction #2. The measured figures from the commit's own probe are
+449,622, **+2.783%**, and 53.86% → **55.35%**. So the natspec paragraph that opens *"Measured,
rather than asserted"* quotes the un-measured number, and the `_withdrawFor` comment attaches the
word "measured" to it directly. The report is right about the distinction in prose and shipped the
wrong side of it in code. Same class as F-1: the sentence written to fix the problem carries the
problem.

**Other inaccuracies and overstatements:**

- **"a batch of 200 marked holders is not a state the chain can be in"** (`ArgusBatchGasProbe.t.sol`
  comment, echoed in report §5). False — it is reachable for under a dollar, by the same forty-cheap-
  contracts construction the contract's own `_withdrawFor` comment describes. The conclusion
  survives for a different reason (§C.1).
- **`MAX_BATCH`'s natspec: "Measured worst case is ~85k gas per holder"** (`:43`). Pre-existing, and
  now low: the measured worst case is **90,573**. Not touched by this commit; recorded because §C
  measured it.
- **"anything payable at 30k is payable at full gas"** — F-6, §A.1 below.
- **"The sequences each test drives are byte-for-byte unchanged"** — F-7, §D.1.
- **"two of the twelve are red only because their premise needs the fix"** — F-8, §D.2.
- **"17 slots"** — 17 entries, 14 slots.

**True and important, and mentioned by neither document:**

1. **The reentrancy guard's namespaced slot is why the layout is stable at all.** If this repo ever
   pins an older OpenZeppelin whose `ReentrancyGuard._status` is a sequential `uint256`, every
   variable in this contract shifts by one slot and every existing clone is silently corrupted. On
   an EIP-1167 clone target with nothing `immutable`, that is a bigger layout hazard than anything
   in this diff, and it is invisible in `forge inspect` output because it looks like nothing
   changed in *this* file. Neither document names the dependency.
2. **`deposit()` and `syncPool()` are re-enterable during every full-gas payout**, constructed and
   run (§A.1(c)). Harmless today — measured — but the report's §1.4 presents "all six payout entry
   points rejected" as establishing that post-call placement is safe, and the six are not the whole
   external surface.
3. **The ABI gained three selectors.** Small, but this is a clone target that other contracts and
   an indexer bind against, and no document records it.
4. **The clear is refund-eligible.** Each `_clearStranded` on a marked holder issues an
   EIP-3529 SSTORE-clear refund of 4,800 gas, capped at gasUsed/5. Every gas figure in both
   documents (and in this audit) is measured with `gasleft()` deltas, which do not see refunds, so
   the *billed* cost of a marked batch is lower than any number quoted. The direction is favourable
   and nobody says so.

### E.4 F-9 — the blind instrument, and what else it was used for

**The claim is correct.** I wrote the instrument myself — twelve lines classifying every line
containing `strandedSince[…] =` as SET or CLEAR — and ran it on both sources:

```
DEFECTIVE f4fa945: 2 assignment sites -> [(724, 'CLEAR'), (737, 'SET')]
FIXED    f7af48e: 2 assignment sites -> [(508, 'CLEAR'), (897, 'SET')]
```

Character-for-character identical to §7.1's transcript, line numbers included. One set, one clear,
before and after. **A set-sites-versus-clear-sites table cannot detect this defect class**, exactly
as reported.

**But the instrument does not exist.** Searched `tools/measure/` (13 files, all present and all
RPC- or bytecode-oriented), the whole repository for any `.mjs`/`.js`/`.py`/`.sh`/`.ts` containing
`assignment site` or an `'SET'`/`'CLEAR'` classifier, and `git log --all --diff-filter=A` for any
file ever added whose name suggests a marker or pattern scan. **No matches anywhere, on any
branch.** The measurement's own Appendix — which lists every instrument by filename — does not
include it. The measurement's "Pattern count" section is a hand-built table introduced with *"Every
mutable state variable in `src/` was inventoried"*, and the fix report retro-names it "the
assignment-count scan" and "the measurement's pattern-count instrument", then reports a defect in
it as though a program had been run.

So §7.1 is right about the blindness and wrong about the object: it diagnoses an instrument that is
prose. That is the same "called measured, was inferred" pattern as F-3, one section away from a
paragraph about that exact pattern.

**What else its verdicts were used for.** Because it is prose rather than code, the answer is
bounded and I can state it exactly: its verdicts appear in **two places only** — the measurement's
"Pattern count" table and the fix report's §7 table. I searched every `.md` in the repository for
`set sites`, `clear sites`, `assignment site`, `pattern count` and `pattern table`; outside the two
`STRANDED_SINCE_*` documents there are **zero** occurrences. No other audit in this program
(`AUDIT_HOOK_PERMANENCE.md`, `AUDIT-MAINNET.md`, `V4_FEE_LOCKER_REPORT.md`,
`V4_FEE_LOCKER_REMEDIATION.md`, `SPIKE_*.md`, `VERIFICATION.md`, `CHECKUP.md`) carries a verdict
of this shape. **Nothing else is contaminated.** The report's own remedy — that the count which
carries the verdict is paths-that-end-the-condition versus paths-that-clear — is the right one, and
F-1 is that it is not actually machine-checked.

---

## F. What I constructed that found nothing

Five constructions returned clean. Each is listed with what it would have caught, so the negatives
mean something.

1. **The ordering-atomicity sweep** (§A.1(b)). 141 gas levels from 20,000 to 300,000, asserting
   `valueMoved == markerCleared` at each. Would have caught any split commitment — a send that
   persists while its clear is skipped. Boundary found at 38,000/40,000; no split at any level.
2. **Re-entry into the unguarded surface** (§A.1(c)). `deposit()` and `syncPool()` re-entered from
   inside a full-gas payout callback. Both are genuinely re-enterable — that part is a real
   measurement, not a null — and neither touches `strandedSince`, corrupts the accumulator, or
   prevents the clear. Would have caught a cross-function path to a second clear site, or an
   accumulator advance that stranded the payee.
3. **Third-party marker clearing via `claimTo`** (§B.1). The brief's leading hypothesis. Would have
   caught an address parameter, an operator mapping, or any route by which `msg.sender` and the
   cleared address diverge. They do not diverge: four references, one address, and a stranger's
   `claimTo` leaves the victim's marker byte-identical.
4. **The fold's inertness, attacked from every writer of `pending`** (§B.2). `setShare` twice above
   the floor, two deposits, `syncPool`. Would have caught any route by which a folded, excluded
   holder re-accrues and the now-cleared marker becomes live. None exists, and mutant A-M7 shows the
   premise is defended by two pre-existing tests rather than by luck.
5. **The under-funding route to a false stranding.** If `address(this).balance` could fall below
   `sum(pending)`, a full-gas payout to a perfectly healthy holder would fail for a reason that has
   nothing to do with the holder, and the marker's "could not be reached by ANY route" would be
   false of it. Traced every writer: `_deposit` is reachable only from `deposit() payable` with
   `msg.value`, so accounting and balance move together; the X128 truncation strands wei *in* the
   contract, over-funding it; `receive()` accepts unaccounted value, over-funding it; the fold's
   `-=`/`+=` pairs are exact. `unfundedNative18()` is unreachably non-zero. Clean.

**Why I believe the surface is clean rather than that I stopped looking.** The change is 226 lines
in one file, all of it comment except one four-line internal function and five call sites, and I
enumerated the complete set of `pending` writers (8), value-bearing external calls (4) and
`strandedSince` references (5) from the source before reading either document. Every attack above
was run as executable Foundry tests against the real contract, not reasoned. The ordering question
in particular has only one degree of freedom — before or after the send — and the choice made is
the one that survives `_withdrawFor` not reverting. My twelve adversarial tests are in
`test/unit/AuditStrandedSinceAdversarial.t.sol`, written from the source and sharing no fixture,
helper or assertion with the fix's own suite.

---

## G. Provenance: `src/` unchanged

Every file under `src/` compared, by SHA-256 of content, against `git show fix/stranded-since:<path>`:

```
MATCH  src/ArgusDividendTracker.sol          MATCH  src/interfaces/IArgusTaxProcessor.sol
MATCH  src/ArgusFeeLocker.sol                MATCH  src/interfaces/IArgusTaxToken.sol
MATCH  src/ArgusPortal.sol                   MATCH  src/interfaces/IUniswapV3.sol
MATCH  src/ArgusTaxProcessor.sol             MATCH  src/libraries/ArgusUnits.sol
MATCH  src/ArgusTaxToken.sol                 MATCH  src/libraries/TickMath.sol
MATCH  src/ArgusV4FeeLocker.sol              MATCH  src/types/ArgusTypes.sol
MATCH  src/interfaces/IArgusDividendTracker.sol
```

13 of 13 match. `git status contracts-ark/src` is empty.
`shasum -a 256 src/ArgusDividendTracker.sol` =
`82d36e76f36c4bfe27ec15910d3c45d56f586f8ad5738e6cac78bc2962979dab`, the value taken before any
mutant ran. Every mutation went through a harness that restores from a pristine copy and aborts on
a failed restore or a no-op mutation; 19 mutants were applied and 19 restores verified.

**The only file this audit commits is this report.** Its evidence,
`contracts-ark/test/unit/AuditStrandedSinceAdversarial.t.sol` — 15 tests, written from the source,
sharing no fixture, helper or assertion with the fix's own suite — is left in the working tree
**untracked**, so the branch's committed diff is one markdown file. With it present the unit suite
is 434 green (419 + 15). Nothing was pushed.
