# Remediation — ArgusV4RewardTracker `strandedSince`, and the instrument that can see it

**Branch:** `remediate/v4-launch-token`, branched from `origin/feat/v4-launch-token` (`3afb40c0ebd6d2a47cb0a09e9cd111a5fc393106`).
**Audit remediated:** `contracts-ark/AUDIT_V4_LAUNCH_TOKEN.md` on `audit/v4-launch-token` (`111a12191bae21c38477482a5dffba3fdbf2bebf`).
**Merged in:** `origin/arc-chain` (`4776699d7310a10cf2d3e248b434931948fb200c`).
**Chain:** Arc mainnet, chain id **5042** (`cast chain-id`), RPC `https://rpc.arc-scan.org`.
**Fork pin:** block **19,370,000**, hash `0x1318924bb5473a04c262c2080a8d135122af7dde365c79316285d2d5143cbe68` — verified with `cast block 19370000 --field hash`, matches the brief. Chain head at the time of this work: **19,400,550** (the audit saw 19,392,929).
**Nothing was pushed. No transaction was sent. Every RPC call was read-only.**

Every number below states the tree it came from. Three trees are involved and they are
not interchangeable:

| tag | tree |
|---|---|
| **SUBJECT** | `3afb40c` — the branch under audit, before the merge and before the fix |
| **MERGED** | `95b46e0` — SUBJECT with `origin/arc-chain` merged in, no fix, no audit artifacts |
| **FIXED** | `c227c5f` — the committed head of this branch |

---

## 0. The `arc-chain` merge, first, and what it changed

`git merge origin/arc-chain` → merge commit `95b46e0`. **Twelve commits, 37 files,
+8,177 / −262. Zero conflicts, and that is a measurement rather than luck:** the file
sets are disjoint. `comm -12` over the two change lists (`1bee81a..HEAD` and
`1bee81a..origin/arc-chain`) is **empty** — the subject added seven files, none of which
`arc-chain` touched.

Four things changed that bear on this work.

**(1) PR #6 merged, so three of this branch's citations expired.** `9e803d8 Merge pull
request #6 from iRedFox/close/stranded-since` remediated `ArgusDividendTracker.sol`. The
subject's natspec said the v3 defect was "**Verified still live** … the only writes are
`:724` (clear) and `:737` (set)". On SUBJECT that was exact. On MERGED both halves are
false, and I verified each:

| claim | on SUBJECT | on MERGED |
|---|---|---|
| line 724 is the clear | exact | **blank line** |
| line 737 is the set | exact | **a comment**: `// move - so an indexer reconstructing entitlements from events treats` |
| "`_withdrawFor`, `claim` and `claimTo` never touch it" | true | **false** — `_clearStranded` now has **five** call sites (`:803`, `:869`, `:975`, `:1027`, `:1179`) |
| "still carries the defect" | true | **false** |

Disposed of in §5, F-4.

**(2) `fs_permissions` widened, and it immediately killed an audit test.**
`foundry.toml:29` went from `[{access="read", path="./out"}]` to adding `./src`. The
auditor's `test_A5_aSourceReadingCensusIsRefusedOnThisBranch` asserted the refusal, so on
MERGED it fails: `src/ is readable after all`. **That is the merge doing its job.** The
test was rewritten to pin the opposite — `src/` must stay readable, because the ordering
instrument's Solidity counterpart depends on it — and it is shown red under a mutant that
narrows the permission back (§4, case M6).

**(3) `ArgusDividendTracker.sol` changed under this branch without this branch touching
it**, `54b86fa5a921f8d1` → `5925559db507080b`. Proven in §7 to be byte-identical to
`origin/arc-chain`, i.e. entirely the merge's doing.

**(4) The unit suite grew from 454 to 513** — arc-chain's remediation suites. §6.

---

## 1. The defect, and which of the two fix shapes was taken

### 1.1 Reproduced first, on MERGED, before anything was changed

`forge test --match-contract 'AuditP4$'` — all four of the auditor's demonstrations pass,
i.e. all four defect claims reproduce:

```
[PASS] test_A1_aFailedPayoutErasesTheStrandedMarker
         strandedSince before the failed payout : 1
         strandedSince after  the failed payout : 0
[PASS] test_A2_theGraceWindowCanBeResetForever
         years of griefing            : 10
         redistributed after all that : 0
[PASS] test_A3_control_withoutTheGriefingCallsItDoesRedistribute
         control redistributed : 49999999
[PASS] test_A4_anHonestKeeperResetsTheWindowByAccident
```

### 1.2 The change

Three lines moved in `ArgusV4RewardTracker.sol`. Nothing added, nothing deleted.

```solidity
         pending[user] = 0;
         totalPaid += amount;
         accountedBalance -= amount;
-        _clearStranded(user);

         if (_transfer(payoutAsset, destination, amount)) {
+            _clearStranded(user);
             emit Paid(user, destination, amount);
             return amount;
         }
```

and the same move in `claim` and `claimTo`, where the clear now follows
`if (!_transfer(...)) revert PayoutFailed();`. `reclaimStranded` already had it right.

### 1.3 The two shapes, argued

**Shape A — restore the marker in the park branch.** Read `strandedSince[user]` into
memory before the clear; write it back beside `pending`, `totalPaid` and
`accountedBalance` on failure.

**Shape B — clear only after a successful send.** Taken.

**What re-enters, measured.** This is the fact that decides it. `setShare` is
deliberately **not** `nonReentrant` — its own natspec says so: *"This is deliberately NOT
solved with a reentrancy guard: blocking the callback would make the token's own
`_update` revert and take the payout with it."* In `IN_KIND` mode `payoutAsset ==
address(this)`, so `_transfer` calls the launch token, whose `_update` calls
`tracker.setShare` for both parties. **The tracker is re-entered during its own send.**

- **If `_transfer` reenters and the sub-call REVERTS**, the EVM rolls back everything the
  callee did. Both shapes end in the same state; Shape A's manual restore writes a value
  that already holds.
- **If `_transfer` reenters and then returns `false` WITHOUT reverting** — the case
  `_transfer` is explicitly written for (*"one that returns `false` is a failure that did
  not revert"*) — the callee's writes to the tracker **persist**, because nothing
  reverted. Under Shape A the function then writes a marker value it snapshotted *before*
  the callback, clobbering whatever the reentrant `setShare`/`_settle` left. Under Shape B
  it writes nothing at all, so anything legitimately established during the call stands.

  Being honest about reach: with the shipped `ArgusV4LaunchToken` (plain OZ `ERC20`, which
  reverts rather than returning `false`) this is not a live exploit. It is a statement
  about which shape depends on the callee's revert semantics. Shape B does not.

**Under a partial failure**, the same asymmetry, sharper: Shape A's correctness rests on
"no other code writes `strandedSince[user]` between the snapshot and the restore." That is
true today only because every marker writer is behind `nonReentrant` — an invariant living
in four other functions. Shape B has no such premise.

**Two further reasons, and the second is the one I would lead with.**

1. Shape A is *a hand-written rollback*, and a hand-written rollback is exactly what
   produced this defect: the park branch listed three fields, a fourth was added above the
   send, and nobody extended the list. Shape A makes the list four long and re-arms the
   same footgun for field five. Shape B removes a member from the list instead.
2. **`_payOrPark` IS `claim` with the revert replaced by a park.** That single edit is what
   turned a safe ordering into a money defect. Leaving `claim` and `claimTo` clearing
   *before* their send — safe, but only because they revert — leaves the trap loaded for
   whoever makes that edit next. So the clear was moved in **all three**, and the ordering
   rule is now unconditional in the contract: *the clear is after the send, everywhere, no
   exception to remember.* The two reverting paths gain nothing functionally; they gain
   that there is no longer a correct-looking pattern to copy from.

Cost of Shape B: none. Gas is unchanged on the success path and one `SSTORE` cheaper on the
park path (Shape A would clear then re-set).

### 1.4 The four demonstrations, flipped

Same tests, same setup, same controls, inverted expectations. Tree: FIXED.

| | before (SUBJECT/MERGED) | after (FIXED) |
|---|---|---|
| **A-1** marker across a payout that moved nothing | `1 → 0` | **`1 → 1`** |
| **A-2** 122 permissionless calls / 10 simulated years, then `reclaimStranded` | redistributed **0** | redistributed **49,999,999** |
| **A-3** control, same elapsed time, no griefing | redistributed **49,999,999** | **49,999,999** (unchanged) |
| **A-4** honest keeper's `distribute([blocked, alice])`, `paidCount == 1` | marker wiped | **marker intact** |

A-2 now returns **exactly** A-3's number. The ten years of griefing make no difference at
all — not a smaller difference, none.

### 1.5 The second-order harm, verified and closed

**`_exclude` is reachable from `reclaimStranded` and nowhere else.** Measured, not taken
from the audit: `grep -n "_exclude("` over `src/` returns exactly two hits in this
contract — the definition, and one call, inside `reclaimStranded`. `initialize`'s exclusion
writes are direct writes to `_excluded`, once, at launch. So while the fold can be held off,
a permanently-unpayable holder never leaves `totalShares`.

> 🔧 **CORRECTED 2026-09-06 — THREE STALE LINE NUMBERS REMOVED, AND THIS IS THE
> STALE-CITATION CLASS REAPPEARING IN THIS RECORD'S OWN NEW WORK.** This paragraph cited
> `:417` for the definition, `:765` for the call and `:323-329` for the `initialize` writes,
> and attached the word "measured" to them. At the shipping commit `:417` is **blank**,
> `:765` is a **comment**, and `:323-329` are **natspec**; the real sites are `:455`, `:822`
> and `:361-365`. The numbers were correct when written and drifted as the natspec around
> them grew in the commits that followed. **F-4 case 1 established the rule for a file you
> do not own; this is the same rule for one you do — a citation into a file you own has an
> expiry date too, because you keep editing it.** The same two numbers were copied into
> `test/unit/AuditV4LaunchToken.t.sol` and are corrected there. Nothing on this branch could
> see either: `test_R3` was scoped to the v3 tracker. `RemediateNatspec.test_R4` is now that
> guard, and `prove-tests-go-red.mjs` case **M9c** shows it red. **The substance is
> unchanged and was re-derived: exactly one call site, inside `reclaimStranded`.**

`test_A6_afterTheFoldTheUnpayableHolderStopsDilutingEveryoneElse` drives the whole chain on
FIXED, asserting the premise first so the "after" number is a change and not a constant:

```
alice's cut of 100e6 WHILE the holder dilutes : 50000000
alice's cut of 100e6 AFTER  the fold          : 100000000
```

and `isExcluded(holder)` is true, `shareOf(holder)` is 0. **The fix does let a permanently
unpayable holder be excluded eventually.**

### 1.6 The Arc blocklist claim in the park branch — checked, and it survives

The brief asked me to verify the park branch's comment: *"the quote asset is a view onto
the native balance and the node enforces a sanctions blocklist BELOW the EVM on native
movement, so a payout to a blocked holder fails however this is written."*

I nearly filed this as a seventh false sentence. This repo's own frozen sources say **Arc
has two blocklists** (`ArgusDividendTracker.sol:1132-1135`): a **contract-level** one that
`0x3600` checks on `transferFrom`'s **spender**, and a **node-level** one on **native value
transfers**. And `ArgusTaxToken.sol:675-677` says *"`0x3600`'s `transfer` does NOT consult
it, while `transferFrom` DOES, and it checks the SPENDER."* The v4 tracker pays with
`IERC20.transfer` on `0x3600`, so the spender-keyed check plainly does not apply.

**But the comment claims the other blocklist, and that one does apply**, because
`ArgusUnits.sol` records that the `0x3600` view and the native balance are *the same
balance* — *"an ERC-20 `transfer` moves the native balance"*. I reproduced that relationship
independently at the pin on an address `ArgusUnits` does not cite:

```
PoolManager native balance   : 23222231224227402885611
PoolManager 0x3600 balanceOf : 23222231224          (= floor(native / 1e12))
0x3600 decimals()            : 6
```

**Verdict: the comment is coherent with the repo's own measured account of Arc, names the
correct one of the two blocklists, and I found nothing contradicting it.**

**What is NOT measured, by me or by the repo.** Neither of us has observed the node-level
blocklist. `ArgusDividendTracker.sol:1139-1141` says so itself: *"Nothing on a fork
reproduces the node-level rule … it is not evidence about the blocklist itself."* Two
consequences worth stating plainly:

- **F-1's severity is conditional on an unmeasured chain property.** Absent a chain-level
  refusal, the park branch is unreachable under correct accounting: in `QUOTE` mode the only
  failure source is `0x3600`, and in `IN_KIND` mode it is the launch token itself, a plain
  OZ `ERC20`. The audit said the *frequency* was unmeasured (its H.4 item 2); the sharper
  statement is that **reachability itself rests on it**.
- **The correctness of the fix does not.** Any non-reverting payout failure reaches the park
  branch, and the fix costs nothing.

One more measured fact, offered as context rather than as a finding: **`0x3600` carries
1,798 bytes of code at the pin**, and the selectors are a transparent upgradeable proxy
(`3659cfe6` `upgradeTo`, `4f1ef286` `upgradeToAndCall`, `5c60da1b` `implementation`,
`8f283970` `changeAdmin`, `f851a440` `admin`). Its EIP-1967 implementation and admin slots
are **both zero**, so its behaviour is not readable from its own storage and is
node-implemented. I did not chase this further. It is the reason a fix that is robust to
*any* failure shape is worth more here than one tuned to an assumed one.

---

## 2. The instrument — the real deliverable

`contracts-ark/tools/remediate-v4-token/ordering-census.mjs`.

### 2.1 Why the auditor's was adopted-in-idea and beaten-in-fact

The auditor's `marker-path-census.mjs` finds F-1 and classifies the other three sites
correctly, and this is built on its idea. Four things it does not do, each a way the next
instance hides — all four verified by reading it, not inferred:

1. **It is told the answer.** `clearFn` and `sendFn` are `argv`. It cannot be pointed at a
   tree; only at a file whose two function names you already know.
2. **Its revert test is proximity**: `reverts.some(r => r > s && r - s < 200)` — any revert
   within 200 bytes after any send, computed function-wide. A function with one reverting
   send and one parking send is misclassified, and moving a comment can change the answer.
3. **It models only `.call{value:}`.** Both trackers here actually send from inline
   assembly, which is why three sites in the remediated sibling came back `??`
   unclassified — the audit says so in its §A.1.
4. **It only asks about the marker.** The general property is not *where is the clear* but
   *is every field committed before a non-reverting send restored when it fails*. The
   marker is one of four fields; the defect would have been equally real on any of them.

### 2.2 What this one does

**Two rules, catching opposite defects** — which is the point, because instances 4/5 and
instance 6 are inverses.

- **RULE 1 (ordering / restoration) — instance six.** For every function containing an
  external send whose failure path *continues* rather than reverting, every state variable
  in the **commit block** must be written again on the failure path. Needs no marker
  identified.
- **RULE 2 (completeness) — instances four and five.** Every function that sends and clears
  at least one marker must clear **all** markers.

Everything is discovered from the AST: contracts (10 found under `src/`, listed by nobody),
sends, failure paths, and markers. Writes are followed **transitively through internal
calls** — without which the instrument never reaches `claim`, `claimTo`, `_payOrPark` or
`reclaimStranded` at all, since every one of them sends *through* `_transfer` and the defect
is in the caller.

**Three defects in my own first draft, each fixed and each recorded because the fix is the
interesting part:**

- **It recommended a bug.** RULE 1 as first written — *every* field written before the send
  must be restored — reported `ArgusDividendTracker._withdrawFor` for not restoring
  `_debtX128`. Restoring it would **double-credit the holder**: `_settle` advanced it long
  before the send, and the park branch restores `pending` to include that accrual. Scope
  narrowed to the **commit block**: the maximal run of consecutive statements immediately
  before the send, skipping local-only statements and stopping at the first control-flow
  statement. In both trackers that is exactly `pending = 0; totalPaid += a;
  accountedBalance -= a; [_clearStranded]`, and it excludes `_settle` because an
  `if (amount == 0) return 0;` sits between them.
- **Polarity was pattern-matched, not counted.** A top-level-`!` test reported
  `ArgusV4RewardTracker.deposit` as never checking its send; `deposit` checks it with
  `if (!ok || (ret.length != 0 && !abi.decode(ret,(bool))))`. Now the `!` operators between
  the condition root and the success indicator are **counted**; odd means condition-true is
  the failure branch.
- **Marker discovery was "anything ever assigned zero"**, which yielded five markers and
  **29 false positives**. Now three conditions — `mapping(address => …)`, written on a send
  **failure** path, and cleared by a sending function **outside** every failure path — each
  carrying one of the false positives it kills (`heldPayout`/`heldSince` are scalars;
  `_share` is zeroed only inside `_exclude`, which is reachable only on
  `reclaimStranded`'s failure path). It now discovers exactly `{pending, strandedSince}`.

### 2.3 The output on FIXED

```
  contracts     : 10   (DISCOVERED, not listed)

  ArgusV4RewardTracker   (src/ArgusV4RewardTracker.sol)
    markers discovered: pending, strandedSince
    ok  R1  deposit           lowlevel:call   SAFE (failure reverts; the EVM rolls the writes back)
    ok  R1  withdraw          via:_payOrPark  UNTESTED (low-level send whose success is never read)
    ok  R1  withdrawFor       via:_payOrPark  UNTESTED (low-level send whose success is never read)
    ok  R1  claim             via:_transfer   SAFE (failure reverts; the EVM rolls the writes back)
    ok  R1  claimTo           via:_transfer   SAFE (failure reverts; the EVM rolls the writes back)
    ok  R1  distribute        via:_payOrPark  SAFE (parks, and nothing was committed before the send)
    ok  R1  _payOrPark        via:_transfer   SAFE (parks, and every field committed before the send is restored)
    ok  R1  _transfer         yul:call        SAFE (parks, and nothing was committed before the send)
    ok  R1  reclaimStranded   via:_transfer   SAFE (parks, and every field committed before the send is restored)

  TOTAL VIOLATIONS: 0
```

and on the remediated v3 sibling, which the merge brought in — markers discovered
identically, `_withdrawFor` and `reclaimStranded` both `SAFE (parks, and every field
committed before the send is restored)`, **0 violations**.

### 2.4 The instrument proved, not the fix

`node tools/remediate-v4-token/prove-ordering-census.mjs` — **7/7**. Every case applies a
transient `src/` mutation, rebuilds, runs the census, and re-verifies the sha256 of every
mutated file afterwards.

| case | required | got | |
|---|---|---|---|
| BASE | GREEN | GREEN | the committed tree |
| **M1** | RED | RED | **the shipped defect**: `_payOrPark [RULE 1] strandedSince is NOT restored on the failure path` |
| **M2** | RED | RED | **the inverse defect**: `_payOrPark` pays and never clears → `[RULE 2] never clears strandedSince` |
| **M2b** | RED | RED | **instances four and five as they really shipped** — the pre-remediation `ArgusDividendTracker.sol` from the merge base `1bee81a`, not a synthesised stand-in → `withdrawDividends [RULE 2] never clears strandedSince` |
| **M3** | RED | RED | **a new function** that commits a field before a send and forgets it → `sweepTo [RULE 1] totalPaid is NOT restored` |
| **M4** | GREEN | GREEN | comment-only edit |
| **M5** | GREEN | GREEN | whitespace-only edit |

M2b is stronger than the brief asked for: the historical control is the real code, and it
required scoping the harness build to `--skip test/**`, because arc-chain's remediation
suite references `CLEAR_PAID_OWN_ADDRESS`, which the pre-remediation tracker does not have.
Building the test tree would have made an unrelated *test* compile failure look like an
instrument result.

### 2.5 It runs over every tracker in the tree — and one honest qualification about "CI"

The census takes no filename. It walks `out/`, keeps every artifact whose `absolutePath`
starts with `src/`, and analyses every `ContractDefinition` in it: **10 contracts**, the two
trackers among them. `make census` runs it with `--expect-contracts 10`.

**That guard is not decoration and it has already fired in anger.** A plain `forge build`
**strips the AST out of every artifact it rewrites**, and an incremental `--ast` build will
not put it back for a source that has not changed. Mid-session the census saw 9 contracts
instead of 10 and **refused to report**, rather than returning a clean run over a smaller
population. Both harnesses now force a full `--ast` build and leave the tree consistent.

🔴 **The qualification: this repository has no CI runner at all.** `find` over the whole
tree returns **zero** `.yml`/`.yaml` files outside vendored `lib/` — with a positive
control confirming the same `find` does see them inside `lib/`. `.github/` holds only
`CODEOWNERS` and a PR template. So "it runs in CI" means **`make census` / `make verify`,
when a person types it**. Wiring an actual runner is outside what this branch may change,
and it is named here as unmeasured-because-absent rather than implied.

### 2.6 No seventh sentence

Every natspec claim about P-4 either names the test that enforces it or was deleted and
replaced with the true bound. Three tests hold the documentation itself, each shown red:

- `test_R1_theDeparturesAreFiveAndTheHeaderSaysFive` — counts distinct `P-N` tags in the
  file and matches them against the header's spelled numeral. Red under **M7** (header put
  back to FOUR) and **M8** (a sixth departure added).
- `test_R2` — the in-run control: the scan can see `P-5` (present) and not `P-6` (absent).
- `test_R3_theTrackerCitesNoLineNumberAtAll` — **no line-number citation of any kind
  appears in the tracker source**, not even a currently-correct one. Red under **M9** and
  **M9b**. This test caught me: my own replacement prose still contained the literal
  `:724`/`:737` while explaining that they should not be cited.

> 🔧 **CORRECTED 2026-09-06 — THE SENTENCE ABOVE WAS UNIVERSAL AND THE TEST WAS FOUR
> STRINGS.** As shipped, `test_R3` checked for the absence of exactly `:724`, `:737`, `:599`
> and `:988`. An independent close pass walked **`:803`** — a real, current `_clearStranded`
> call site in `ArgusDividendTracker.sol` — straight past it, green. The claim was
> "no line number … appears in this file any more"; the instrument was a blacklist, and the
> margin between them was the finding. **The test is now the claim**: it scans for a `:`
> followed by a digit anywhere in the file and requires zero, which subsumes the four
> literals, `:803`, and every line number in every file. It is renamed to say what it does.
> Measured before the rule was written: the count was already **0**, so this pins a property
> the file has rather than demanding a change. New prover case **M9b** plants `:803`
> specifically — M9 only ever proved the test could catch a citation it had been told about.

- `test_R4_noBranchOwnedFileCitesALineNumberIntoTheTracker` — 🔧 **ADDED 2026-09-06.** No
  file this branch owns cites a line number into `ArgusV4RewardTracker.sol`. This is the
  hole `test_R3` is structurally blind to (§1.5), and it went **red on the shipped tree**
  before the citation in `AuditV4LaunchToken.t.sol` was removed. Red under **M9c**.
  `foundry.toml` gained read access to `./test` for it: a guard on the branch's own test
  sources cannot work while a test cannot read the tree it lives in.

- `test_R5_control_bothCitationDetectorsFireOnAPlantedCitation` — 🔧 **ADDED 2026-09-06.**
  In-run positive control for both scans, including on `:803` itself, plus a negative case
  (`a:b`, `1 : 2`) so the detector is not simply saturating on colons. **It caught the same
  trap the R3 note above records, one generation later:** the first draft of `test_R4`'s own
  natspec and control string contained a live citation into the tracker and the test failed
  on itself. Both are now assembled from fragments at run time.

---

## 3. The five other findings, one by one

### F-2 — permissionless `syncDeposit` timing. **PRICED. No code change; the funding brief changes.**

The audit reproduced the mechanism and named the profitability model **unmeasured** (its
H.4 item 7). That is the number blocking the client decision, so it is measured.

**Who can dilute whom.** Anyone who is not yet a holder, against every current holder, on
any balance sitting in the tracker unaccounted. Reproduced across the whole range rather
than at the single 50% point — deposit 1,000e6, tree FIXED:

| raider share | raider takes | honest takes |
|---|---|---|
| 1% | 9,999,999 | 989,999,999 |
| 5% | 49,999,999 | 949,999,999 |
| 25% | 249,999,999 | 749,999,999 |
| 50% | 499,999,999 | 499,999,999 |
| 90% | 899,999,999 | 99,999,999 |

**At what cost — and the answer has a shape worth reading twice.** The gain is exactly
`f · D` for share fraction `f` (asserted one-sided, to 1 bps of accumulator truncation, at
every rung). Acquiring and later disposing of `f` of supply costs the round trip on a
position worth `f · V`, so at least `c · f · V`. The raid pays when

```
f · D  >  c · f · V      ⟺      D  >  c · V
```

**and the share fraction cancels.** The threshold does not depend on how much the raider
buys — only on the deposit measured against fully-diluted value. The Argus v4 line pools at
`POOL_FEE = 10_000` (**1%**, verified as a real constant used in the pool key at
`ArgusV4Portal.sol:655` and `:990`, not a comment), so a round trip is **2% before price
impact**. **A pre-positioned deposit exceeding roughly 2% of FDV is profitable to raid**,
at any position size. `c` is a pool parameter and is stated as a model, not measured here.

**What bounds it — and it costs nothing.** `deposit()` pulls and distributes **in the same
call**, so there is no window: measured on FIXED, a raider positioning after a `deposit()`
takes **0** and the honest holder takes the full 1,000e6. So the fix for both funding
options in the report's §5 is not new machinery — **fund through `deposit()`, never by a
plain transfer followed by `syncDeposit()`**. A router must `approve` + `deposit` in one
transaction. The deposit transaction itself remains sandwichable in the mempool; that is a
race, not a standing invitation.

**What "snapshot shares at deposit time" would cost — the question the brief asked.**
Nothing, for `deposit()`, which already does it. And `syncDeposit` **cannot be removed**,
for a chain reason rather than a design one: on Arc a plain ERC-20 transfer of the quote
asset moves the balance below the EVM with **no call to the recipient**, so the tracker
cannot observe arrival. Measured: after a plain `quote.transfer` into the tracker, its
balance is 1,000e6 while `accountedBalance` and `totalDeposited` are both **0** — no code
ran. The exposure is therefore not removable by making the contract cleverer; it is
removable only by not using that funding path.

### F-3 — an unfunded rewards launch taxes every transfer forever. **DECIDED: do not make it inert.**

**The surcharge reproduces exactly.** Independent harness, tree FIXED:

| | audit | this remediation |
|---|---|---|
| transfer WITH a tracker | 61,466 | 61,412 |
| transfer WITHOUT (`RewardMode.NONE`) | 26,047 | 25,993 |
| **permanent surcharge** | **35,419** | **35,419** |
| ratio | 2.36× | 2.36× |

The absolute costs differ by 54 gas between harnesses; **the surcharge is identical to the
unit.** Worth saying because it is the opposite of the F-6 pattern: this number is
harness-independent, and the two harness-dependent ones are the levels.

**Decision: an unfunded launch should NOT be made inert.** 🔧 **This heading used to end
"and the reason is measured, not argued", and `test_F3b` was offered as the measurement. It
is not one.** `test_F3b`'s only zero-share address **also holds zero tokens**, so what it
demonstrates is "no tokens, no share" — true under any design, *including the one the
decision rejects*. The harm the decision is actually about — a holder who acquired tokens
while the tracker was unfunded and never traded again — is instantiated nowhere in it. An
independent close pass then instantiated it: the inert design was applied transiently to
`src/` and driven end to end, and the holder who bought **while unfunded** held exactly half
the supply, carried share **0**, and earned **0** of a later 1,000e6 deposit, while the
holder who bought **after** the first deposit took **1,999,999,999** — the early holder's
half going to whoever happened to trade after activation. `setShare` was separately
confirmed gated (`if (msg.sender != token) revert OnlyToken()`), so no backfill exists.
**The decision survives intact and is now carried by evidence that instantiates the harm.
Only the word "measured" was doing work its test could not — and that probe was transient
and is NOT shipped, so as of this record the decision rests on the argument below plus one
un-shipped measurement, which is exactly what the heading may claim and no more.** The obvious saving is to skip `_trySetShare` while the tracker holds nothing and
switch it on at the first deposit. That is a rewards-distribution bug wearing an
optimisation's clothes, because **a holder's share exists only because a transfer created
it** — `setShare` is reachable only from `_update`.
`test_F3b_aShareExistsOnlyBecauseATransferCreatedIt` measures both directions in one run: an
address a transfer touched has `shareOf == balanceOf` and earns the whole deposit
(999,999,999); an address it never touched has share 0 and earns **0**. Under an
inert-until-funded design, every holder who acquired tokens during the unfunded period and
does not trade again would carry share 0 forever, `totalShares` would omit them, and the
first deposit would be divided among whoever happened to move tokens after activation.
**There is no on-chain backfill: the contract cannot enumerate holders.**

So the audit's conclusion stands and is now costed: the 35,419 belongs in front of the
client beside the three options, and it makes option (c) — rewards on the hooked line only
— the one that does not tax every holder for nothing. The alternative fix is unsafe.

### F-4 — documentation accurate today, false on merge. **FIXED, all three cases.**

1. **The v3 citations.** Corrected *after* merging, not before — §0 shows the four claims
   and what each became. **No line number into that file is cited any more, including the
   currently-correct `:599`/`:988`**, because this branch does not own the file and a merge
   takes its version silently. The property is stated instead ("`_clearStranded` now has
   five call sites") and `test_R3` enforces the absence.
2. **"FOUR deliberate departures."** Header corrected to **FIVE**, with the reason recorded
   inline, and `test_R1` now fails if the header's numeral and the code's `P-N` count ever
   disagree in either direction.
3. **D1's margin credited to a mutant that never reaches it.** 🔧 **Re-run 2026-09-06 rather
   than read**: R12 was applied transiently to the shipped source and `test_D1` alone was
   run — `[FAIL: panic: arithmetic underflow or overflow (0x11)]`, before any comparison, and that the payout-side mutant `F2` (which divides, so
   cannot overflow) makes D1 fail on the number. **No code change is warranted** — D1 is a
   good test and R12 is a real kill. What was wrong is a sentence in
   `V4_LAUNCH_TOKEN_REPORT.md` §6, which is the subject's own report and is not modified by
   this branch. Recorded here as the correction; it is one line for whoever edits that
   report. 🔧 **That edit was made on 2026-09-06 — §6 and the §7 mutation table now both
   carry it.**

### F-5 — the value-moving external surface is not censused. **CLOSED, in two layers.**

`test/unit/RemediateExternalSurface.t.sol` reads `methodIdentifiers` from the **compiled
artifact** — what the chain will actually expose, so a function added behind a modifier or
by inheritance still appears — and pins all three new contracts: **35 / 20 / 3 selectors**.
`test_S2` separately pins the six value-moving functions (`claim`, `claimTo`, `distribute`,
`withdraw`, `withdrawFor`, `reclaimStranded`).

`test_S0` is an in-run positive control proving the comparator detects both a function that
appeared and one that vanished. Under mutant **M3** — EV5's exact shape, a `sweepTo` that
pays — S1 and S2 both go red (`the external surface WIDENED`, `a new payout surface
appeared`) while S0, S3 and S4 stay green.

**Two layers, and neither subsumes the other.** This test makes a *widened* surface loud;
the ordering census makes a *misbehaving* one loud — the same `sweepTo` trips RULE 1
(`totalPaid is NOT restored`). A new payout path that restores correctly is invisible to the
census and visible here; one that is correctly declared but commits a field early is the
reverse.

### F-6 — single-harness numbers presented as properties. **RELABELLED.**

| number | status |
|---|---|
| residue **254,169,568** / **250,239,775** wei | **one point in the launch envelope, not a property.** The audit measured 54,672,626 at FDV 50,000e6 — a 4.648× move. Pin 19,370,000, supply 1e27, FDV 2,500e6. What generalises is R3: the residue goes to `DEAD` and `totalSupply()` does not fall. |
| stipend **"IN_KIND > 60,000"** | **a harness observation, and the margin is thin.** Report 71,826; audit 61,118 — a 17% spread on the same quantity, the lower sitting **1.8%** above the threshold the argument turns on. Reason 1 (the threat class cannot be expressed against either payout asset) is what carries the deletion. Not re-measured here; the audit's figure is accepted and relabelled. |
| **35,419** surcharge (F-3) | **harness-independent** — reproduced to the unit across two harnesses whose absolute levels differ by 54 gas. Stated with both. |
| **24 / 1 / 0** mutation table | **unit tests only** (`V4LaunchTokenSeamTest\|V4RewardTrackerTest`). No mutant is scored against the fork suite. Unchanged limit, restated. |
| **12** claim recipients / **0** p2p transfers | window 1,948,056–19,370,000, PoolManager `0x8366a39c…40951`, pin 19,370,000. §4. |

---

## 4. The two corrections to the record — re-derived independently

`tools/remediate-v4-token/census-6909-independent.mjs`, written for this remediation. Same
window and the same one-sweep design as the audit's, but three things differ, and each
buys something:

- **The topic0s are recomputed** from the signature strings by a pure-JS keccak-256
  implementation, then asserted against literals I obtained separately from `cast keccak`,
  so a mistyped hash is a start-up failure. (The implementation validates itself: it also
  reproduces `keccak256("") = 0xc5d2…a470`.)
- **Recipients are counted both ways in one pass**, so the 12-vs-13 question is settled by
  construction rather than by argument about a definition.
- **The "zero peer-to-peer" claim gets its own control**, because the audit's control
  (`Initialize == 280`) proves the sweep *fetched* the ranges — it does not prove the
  classifier's p2p branch can fire.

```
  window            : 1948056 .. 19370000  (1743 ranges of 10000)
  eth_getLogs calls : 1992

  ERC-6909 Transfer events        : 575
    mints  (from == 0)            : 556
    burns  (to   == 0)            : 19
    both at once                  : 0
  >>> PEER-TO-PEER (from!=0 && to!=0) : 0
  accounting check  mints+burns-both+p2p == transfers : OK

  distinct RECIPIENTS incl address(0) : 13
  distinct RECIPIENTS excl address(0) : 12
  distinct currency ids               : 8

  non-zero claim holders (replayed)   : 12
  (owner,id) pairs replayed non-zero  : 19
  ...CONFIRMED by balanceOf at pin    : 19
  ...DISAGREEING with the chain       : 0

  POSITIVE CONTROL 1 (RPC/coverage)   : Initialize = 280, other logs = 5078
  POSITIVE CONTROL 2 (CLASSIFIER)     : p2p counter on a synthetic p2p log : 1  FIRES
                                        ...and not miscounted: mints=0 burns=0
```

**Correction 1 — the recipients are 12, not 13. Confirmed, and the disagreement is now
arithmetic rather than definitional:** including `address(0)` gives **13**, excluding it
gives **12**, and `address(0)` is confirmed present among recipients (19 burns). The
report's 13 counts the burn sink as a claim holder. **12 is right, and addresses are not
people.**

**Correction 2 — there have been zero peer-to-peer claim transfers, ever. Confirmed, and
now with a control that makes the zero a measurement:** the p2p branch of the *same*
`classify()` fires on a synthetic p2p log and is not miscounted as a mint or burn. The
control is synthetic and labelled so — no real p2p log exists to test against, which *is*
the finding.

**I also closed something the audit named as unmeasured** (its H.4 item 5): its 12 non-zero
holders came from replaying mints and burns. Here all **19 `(owner, id)` pairs** the replay
calls non-zero were re-read with `eth_call` to `PoolManager.balanceOf(owner, id)` **at the
pin**: **19 confirmed, 0 disagreeing.** The replay and the chain agree exactly.

### What correction 2 changes in practice — the part that matters

The exclusion finding's subjects are not a population of 12 independent parties who hold
transferable positions. **Every one of the 575 6909 Transfer events on this PoolManager is a
mint or a burn**, so an Arc claim is a settlement convenience *inside a single transaction*
and has never once been moved between addresses. Three consequences:

1. **The exclusion's practical bite is smaller than "12 claim holders" suggests.** The 12
   are counterparties that transiently held a claim during settlement, not a standing class
   of shareholders sitting outside the reward denominator.
2. **But the §D.2 mechanism is untouched**, and this is where a smaller number does *not*
   mean a smaller problem. F-1's second-order harm is about an address stuck in
   `totalShares` **forever**. n=12 with zero mobility means the set of addresses that could
   ever be in that position is small, well-defined, and consists of settlement
   infrastructure — which is *more* likely to be a contract, and `reclaimStranded` refuses
   EOAs (`if (user.code.length == 0) revert NotAContract()`). The affected population is
   narrow and precisely the kind of address the stranded path exists for.
3. **It weakens any argument that rests on claim holders trading.** Nothing about the
   exclusion can be justified or dismissed by appeal to a secondary market in claims,
   because there is no such market. Zero, over the PoolManager's entire life.

---

## 5. Every test added or changed, shown red for the right reason

`node tools/remediate-v4-token/prove-tests-go-red.mjs` — **10/10**. Each case asserts the
named tests **fail**, that at least one fails on the assertion naming the property, and
that the tests that must not move **stay green in the same run**.

| mutant | red | green in the same run |
|---|---|---|
| **M1** the shipped defect restored | A-1, A-2, A-4, A-6 | A-3 (control) |
| **M3** a `sweepTo` payout added | S1, S2 | S0, S3, S4 |
| **M7** header put back to FOUR | R1, R2 | R3 |
| **M8** a sixth departure added | R1, R2 | R3 |
| **M9** a line citation reintroduced | R3 | R1 |
| **MF1** `deposit()` stops distributing in-call | F2c | — |
| **MF2** the accumulator halves | F2a, F2b | — |
| **MF3** the token stops syncing shares | F3a, F3b | — |
| **MF4** `_settle` credits double | F4 | F3b |
| **M6** `fs_permissions` narrowed back | A5 | — |

**Four things this harness caught in my own work**, all recorded rather than quietly fixed:

- **`test_F3a` asserted only `gWith > gWithout`.** With the share sync disabled, the wired
  token still pays one `SLOAD`, so the inequality stayed green while the finding had
  evaporated. Now the **surcharge** is pinned (`> 10,000`), because the surcharge is the
  measured quantity.
- **`test_F2b` failed on my own integer truncation** (499 vs 500 bps), not on the code. Now
  one-sided with 1 bps tolerance, so a raider taking *more* than its fraction still fails.
- 🔴 **A mutant that would not go red found a real gap.** Mutating `_settle`'s `>> 128`
  changed nothing, because **`withdrawableOf` does not call `_settle` — being a `view`, it
  re-implements the same arithmetic on its own line.** The amount the contract advertises
  and the amount it pays are computed in two places and **no test asserted they agree**;
  a mutation to either was invisible to every test reading the other. Closed by
  `test_F4_theAdvertisedAmountEqualsTheAmountActuallyPaid`, which drives a holder with
  *unsettled* accrual — the only state where they can differ — and asserts the view against
  what `claim()` actually transfers (388,888,888 all three ways). Red under **MF4**.
- **My harness leaked a `.mutbak`** when `apply()` threw between backup and edit, which made
  four later cases report `REFUSING` — one stale file reading as four defects. `apply()`
  now undoes its own backups on failure, and both harnesses **fail fast** on a stale backup
  at start-up.

---

## 6. Suite counts

All from clean checkouts of committed trees, `--threads 1`, `ARC_RPC_URL=https://rpc.arc-scan.org`.

| tree | unit suites | unit tests | result |
|---|---|---|---|
| **SUBJECT** `3afb40c` | 22 | **454** | 454 pass |
| **MERGED** `95b46e0` | 26 | **513** | 513 pass |
| MERGED + audit artifacts `382368e` | 33 | 531 | 530 pass, **1 fail** — `test_A5`, invalidated by the merge (§0) |
| **FIXED** `c227c5f` | 37 | **546** | **546 pass, 0 fail, 0 skipped** |

| other gates on FIXED (clean checkout `c227c5f`) | result |
|---|---|
| fork suite, all of it, single-threaded at the pin | **380 pass, 0 fail** across 77 suites |
| `make census` (`--expect-contracts 10`) | **0 violations**, exit 0 |
| `prove-ordering-census.mjs` | **7/7** |
| `prove-tests-go-red.mjs` | **10/10** |
| `node tools/v4-token/mutate.mjs` | **KILLED 24 · SURVIVED 1 · NOT_APPLIED 0 of 25** |

**The audit did not run the fork suite end to end** (its H.3 says so, and gives the reason).
It was run here, entirely, single-threaded, and it is green.

🔴 **The fix silently unmeasured two of the subject's own mutants, and the subject's harness
caught it.** `R1-pending-zeroed-after-the-transfer` and `R9-accounted-balance-not-debited`
both anchor on text spanning the `_clearStranded` line the fix moved, so both became
`NOT_APPLIED` — first run after the fix was `KILLED 23 · SURVIVED 0 · NOT_APPLIED 2`. The
harness refused to score them and printed *"NOT_APPLIED mutants measure NOTHING."* Both were
re-anchored (mutations unchanged, only the surrounding lines), restoring **24 / 1 / 0** with
R1 the sole expected survivor. **A remediation that moves lines can silently disarm a
mutation table, and only the table's own discipline says so.**

---

## 7. Provenance — sha256, which changed and which did not

`shasum -a 256`, first 16 hex, worktree vs `origin/feat/v4-launch-token` (`3afb40c`). All 17
sources under `src/`:

```
src/ArgusDividendTracker.sol        5925559db507080b  vs 54b86fa5a921f8d1  *** CHANGED ***
src/ArgusV4RewardTracker.sol        5a55cd29e9d1a156  vs 898c16f089ee7fd5  *** CHANGED ***
src/ArgusFeeLocker.sol              83cba59e8dd83854  MATCH
src/ArgusPortal.sol                 082a57a14be983ac  MATCH
src/ArgusTaxProcessor.sol           b6081b2e66c9fecc  MATCH
src/ArgusTaxToken.sol               7ca2a748ed988d62  MATCH
src/ArgusV4FeeLocker.sol            05a09afaa942d076  MATCH
src/ArgusV4LaunchConfig.sol         a8f3e58b72b214f9  MATCH
src/ArgusV4LaunchToken.sol          ae168e3c50c77ce3  MATCH
src/ArgusV4Portal.sol               816cc636995f8fb7  MATCH
src/interfaces/*.sol  (4 files)     MATCH
src/libraries/*.sol   (2 files)     MATCH
src/types/ArgusTypes.sol            6ecbf64b93f96310  MATCH
                                    files compared: 17   MISMATCHES: 2
```

**Exactly one production file was changed by this remediation: `ArgusV4RewardTracker.sol`.**

**`ArgusDividendTracker.sol` was changed by the merge, not by me**, and that is provable
rather than asserted:

```
worktree         : 5925559db507080b
origin/arc-chain : 5925559db507080b   <- identical
3afb40c          : 54b86fa5a921f8d1
```

**The files the brief forbids touching are byte-identical:**

```
src/ArgusV4Portal.sol                  816cc636995f8fb7  MATCH
src/ArgusV4FeeLocker.sol               05a09afaa942d076  MATCH
src/ArgusTaxToken.sol                  7ca2a748ed988d62  MATCH
src/ArgusPortal.sol                    082a57a14be983ac  MATCH
test/utils/ArgusV4LaunchTokenMock.sol  a306a4d14e2998ae  MATCH
```

**`ArgusV4LaunchToken.sol` and `ArgusV4LaunchConfig.sol` were permitted to change and did
not need to.** F-3's decision was *not* to add machinery to the token, and F-2's answer is
a funding-path instruction rather than a code change.

`src/` was mutated transiently **16** times across the two proof harnesses (6 of the census harness's 7 cases carry an edit; all 10 of the test harness's do), plus 25 more by the subject's own mutation harness. Every one ran
through an `apply()` that refuses to start if a backup exists and undoes itself on failure,
and every case re-verifies the sha256 of every mutated file before continuing —
`src/ verified byte-identical after every case`. No `.mutbak` remains
(`find . -name "*.mutbak" -not -path "./lib/*"` → empty).

---

## 8. What I could not measure, named as unmeasured

1. **Arc's node-level blocklist.** Not emulable on a fork; the repo says so itself. F-1's
   reproduction models an unpayable holder with an asset returning `false`, which exercises
   the branch faithfully and is **not evidence about the blocklist**. §1.6 — and the sharper
   consequence, that the park branch's *reachability* rests on it, is stated there.
2. **`0x3600`'s failure semantics.** It has 1,798 bytes of proxy-shaped code whose EIP-1967
   slots are zero, so its behaviour is node-implemented and not readable from source. I did
   not determine whether its `transfer` reverts or returns `false` on a refusal. The fix is
   correct under both.
3. **F-2's cost rate `c`.** The gain side is measured exactly; the cost side is a model over
   a pool fee (verified as 1%) plus impact. The 2%-of-FDV threshold is arithmetic on that
   model, **not a measured profit**.
4. **The stipend's 60,000 margin was not re-measured.** The audit's 61,118 is accepted and
   relabelled (F-6). Two harnesses already disagree by 17%; a third number would not settle
   it.
5. **Nothing is deployed.** Every Portal, locker, token and tracker in these tests is
   deployed fresh on a fork at one pin. "It launches" is a statement about block 19,370,000.
6. **The `heldPayout` bank is still not entered** by the audit's solvency invariants, so
   B-INV2's coverage of it remains unproven. I did not extend that suite; §B.3's stated
   limit stands.
7. **No mutant is scored against the fork suite.** Unchanged from the audit. The fork suite
   now runs green end to end, which is coverage, not mutation coverage.
8. **This repo has no CI runner** (§2.5), so nothing runs any of this automatically.
9. ~~**`V4_LAUNCH_TOKEN_REPORT.md` is not modified by this branch.**~~ 🔧 **SUPERSEDED
   2026-09-06.** It is now corrected, in place and marked, by a separate correction pass —
   because shipping it uncorrected beside two documents saying it was wrong is worse than
   shipping the defect alone: it tells the client we knew. **Eleven corrections across
   fifteen textual sites, of which the audit and the verification between them had flagged
   seven and a sweep of the rest of the document found four more** — plus one claim swept
   and HELD. See `ARGUS_V4_LAUNCH_TOKEN_CORRECTION.md`.
10. **The auditor's `test_A5` was rewritten rather than deleted**, and the original wording
    survives only in this branch's history at `382368e`.

---

## Bottom line

`_payOrPark` cleared `strandedSince` before a send that does not revert, and did not restore
it when the send failed. **Three lines moved; the four demonstrations invert, and the
griefing that used to redistribute 0 over ten simulated years now redistributes exactly what
the control does.** The second-order harm — an unpayable holder diluting everyone forever
through the only post-launch exclusion path — is closed, and measured closed.

**The instrument is the part that should outlive the fix.** Five previous instruments
measured set membership and every one of them is green on this defect. This one asks, **for
the commit block — the run of statements immediately before the send, stopping at the first
control-flow statement — and on the 60 of 76 paths where it can find a failure branch to
read at all**, where the write sits relative to the send and whether the park branch is a
complete inverse of what was committed before it. It discovers its own contracts, sends and
markers, it goes red on the shipped defect, on the inverse defect, on the real
pre-remediation v3 tracker, and on a new function that forgets a field; it does not move for
comments or whitespace; and it refuses to report at all if it can see fewer contracts than it
should — which it already did once, in this session, for real.

> 🔧 **CORRECTED 2026-09-06. The sentence above used to read "This one asks where inside a
> function the write sits relative to the send", with no scope on it, while §2.2 states the
> commit-block scope and nothing anywhere stated that 16 paths are passed unexamined. The
> body carried the condition and the summary dropped it — the pattern this engagement has
> now hit five times, in the record whose own §2 is about instruments.** Both halves of the
> condition are load-bearing, and each was demonstrated by an adversarial mutant on a branch
> where the shipped code is correct:
>
> - **Outside the commit block.** Move `_clearStranded(user)` one statement UP, above the
>   `if (amount == 0) return 0;`, and the defect is rebuilt exactly — a failed payout erases
>   the marker, ten years of griefing block the fold, an honest keeper does it by accident —
>   and `make census` reports **zero violations and exits 0**. The instrument is behaving to
>   its specification. The summary was not describing that specification.
> - **`UNTESTED` counted as `ok`, 16 of 76 paths, and they are not obscure ones:** both
>   permissionless payout entry points on EACH tracker, **all four `collect` paths on both
>   fee lockers — the fee harvest** — plus `_splitQuote` ×4, `launch` via `_devBuy`,
>   `dispatch` via `_push` and `swapBack` ×2. Move the identical money defect out of
>   `_payOrPark` and into `withdrawFor` and the census is **green, exits 0, and prints
>   `withdrawFor … ok … UNTESTED`.**
>
> **What changed in the instrument, and what deliberately did not.** `UNTESTED` is now
> printed as its own line, the paths are listed, a verdict tally is printed, and
> `--expect-untested 16` pins the count exactly in both directions — the same shape as
> `--expect-contracts`, which has already fired in anger here. **It is NOT a per-row hard
> failure, and that is a decision rather than an omission:** `UNTESTED` is a statement about
> the instrument's REACH, not about the code — a caller that sends through an internal
> helper has no failure branch of its own to compare against — so there is no edit to
> `ArgusV4FeeLocker.collect` that would clear it. Failing the build on it would report the
> instrument's blind spot as the code's defect, would be red on the shipped and correct tree,
> and would teach every reviewer to type past the one gate this branch ships.
>
> **And the pin does NOT close the `withdrawFor` case.** `withdrawFor` was already among the
> 16, so the count does not move and the census still exits 0. **Closing that needs the
> failure path followed transitively through the internal call — the callee's `if (!ok)`
> treated as the caller's — which is a real extension of the analysis and is not in this
> pass.** Until it exists those 16 rows are carried by the behavioural layer (`AuditP4`) and
> by a direct read of the ordering by line number, and the census now says so itself. **The
> two-layer claim is true; the one-layer summary was not.**

Three of my own instruments were wrong first, and each was caught by a control rather than by
review: the census's first RULE 1 **recommended a bug**, a mutant that **would not go red**
uncovered that `withdrawableOf` and `_settle` compute the same number in two places with
nothing asserting they agree, and a leaked backup file made one defect read as four. The fix
also silently unmeasured two of the subject's own mutants, and only that harness's
`NOT_APPLIED` discipline said so.
