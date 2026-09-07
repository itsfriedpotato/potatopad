# PASS — every code claim reproduces, and what fails is prose: a natspec that still describes the deleted mechanism, a gate transcript that is red today, a near-miss story that does not reproduce, and one sentence that calls a choice a constraint

**Target:** `rework/v4-hooked-splitter-3` @ `76804bead62e42036b6956376a1b0bbc6706d2a7`
**Verified on:** `verify/v4-hooked-splitter-3`, cut from that commit, on a COLD clone (`lib/` was empty; `make setup` installed the pinned forge-std and OZ 5.6.1).
**Answers:** `ARGUS_V4_HOOKED_SPLITTER_REWORK_3.md`, against `AUDIT_V4_SPLITTER_REWORK_2.md` @ `046582a`.
**Chain:** Arc mainnet 5042, fork pin 19,370,000, every fork run at `-j 4`. **Nothing broadcast, on any network.**
**No `src/` file was modified.** `git status --porcelain -- contracts-ark/src` is empty at the end of this round. Three test files were added: `test/fork/VerifyHostileLocker.t.sol`, `VerifyA1Sweep.t.sol`, `VerifyF6Sweep.t.sol`.

Every number below was produced by this round. Where the rework's report is quoted it is quoted to be
checked. **Every instrument I added was first shown RED — against a build with bound 2 deleted,
against a build with bound 1 deleted, against `f3969f8`, and against `d9ebb4f` where it must detect a
presence — before any of its green results was believed.** All contract mutations were made in
detached worktrees, which have been removed; the working tree's `src/` was never written.

---

## 0. VERDICT

| Claim | Verdict |
|---|---|
| **1 — A-1 CLOSED** | ✅ **CONFIRMED**, and extended past what the rework measured. Two things inside it do not hold: the ⚠️ account of its own near-miss is **REFUTED** (§1.3), and the function's natspec still documents the deleted mechanism (§1.7). One scope caveat, §1.5. |
| **2 — F-2 bounded not closed; fee-accrual REFUTED and removed; tick on the quote leg** | ✅ **CONFIRMED** on every measurement. 🔴 **WEAKER THAN STATED** on one sentence: the sell leg is *not* unanchorable, it is *unattractive* to anchor. |
| **3 — the zero-in-range-liquidity path CLOSED** | ✅ **CONFIRMED**, and stronger than claimed — I measured the closure at six offsets, not one. |
| **4 — the gates** | ✅ unit 576 · fork 504 · mutants 44/44 · census 0 · `make verify` exit 0 · `ArgusV4TaxHook` and `ArgusV4HookedPortal` untouched. 🔴 **REFUTED: "ten frozen contracts byte-identical" is 9/10 today and the gate EXITS 1.** The cause is external to this branch. |

**Nothing I found is a defect in the shipped contract.** The A-1 fix is correct, both of its bounds
are load-bearing and non-redundant, and I could not break either one. What I did find is
**(a)** a natspec in `src/` that still documents the mechanism this round deleted (§1.7),
**(b)** a gate the report shows green that is red today (§6),
**(c)** a narrative about the round's own near-miss that does not reproduce (§1.3),
**(d)** a framing that presents a design choice as a constraint (§2.3), and
**(e)** five instrument observations (§5).
**(a)** and **(b)** should both be corrected before this goes to an external auditor: one is the
first thing a reader of `_deliverPrincipal` will see, and the other is a gate the auditor will run
and find red.

---

### 🔵 WHAT THE INTEGRATION INTO `arc-chain` DID ABOUT EACH OF THESE

This section is the integrator's, not the verifier's. Nothing below rewrites a finding above; it
records the disposition, so that a reader of this document does not go looking for a defect that is
gone.

| finding | disposition |
|---|---|
| **(a)** §1.7 — `_deliverPrincipal`'s natspec documents the deleted mechanism | **FIXED IN SOURCE.** The three false sentences are deleted rather than rewritten, and the header now points at the inline A-1 block that was already correct. Deleting was preferred to restating because the inline block is the account, and two accounts of one mechanism is how this drifted in the first place. |
| **(b)** §6 — the frozen gate compares against a moving ref and is red | **FIXED IN THE TOOL AND IN THE REPORT.** `audit-frozen-bytecode.sh` pins its baseline to a commit, overridable by `FROZEN_BASE`, and prints the two hashes it compared. The rework report's `10/10` transcript is deleted and no replacement transcript is invented. |
| **(c)** §1.3 — the near-miss account does not reproduce | **DELETED FROM THE REPORT.** Replaced by what is actually established: the control is live, and §1.2 of this document is the run that proves it fires. No new causal story is offered, because none can be supported. |
| **(d)** §2.3 — the sell-leg residual is a choice presented as a constraint | **CORRECTED IN SOURCE AND REPORT.** Both now name `depth0` at `sqrtLowerX96` and the audit's §13 supply cap as real immutable alternatives, and give the true reason for rejecting them: looser than spot by a ratio that grows without limit as a launch succeeds. Corrected rather than deleted, because the premise reproduces and only the inference failed. |
| **(e)** §5 — five instrument observations | **RECORDED, NOT ACTED ON.** All five are transcribed into the rework report's §5 so they are visible from the document a reader starts at. Changing a `mustPass`, a `mustSay` or adding a bound-1 mutant is changing an instrument, which is a successor round's call and not an integration's. |
| §5.4 — "`MS9` was repointed" is false | **DELETED FROM THE REPORT.** `MR7`'s half of the sentence stays. |
| §6 housekeeping — "an earlier round" left the 261 artifacts | **CORRECTED** in `.gitignore` and in the rework report's §7: this round's own `8ce2e91` committed them and its `650def8` removed them. |
| §4 / rework §8 — F-6 / A-7 at −50 was deferred | **CLOSED,** by `VerifyF6Sweep.t.sol` in this branch. The rework report's deferral now points at that file instead of saying nobody looked. |

**Verified after all of it, on `arc-chain`:** `forge build` clean, 578 unit and 764 fork tests
passing at `-j 1` with zero failures, `MA1 MA2 MB1 MB2 MR7 MS9` all 6/6 with a clean restore, and
`ArgusV4HookedPortal` unchanged at 23,603 bytes.

| | rework 3 claims | measured here |
|---|---|---|
| unit | 576 | **576 passed, 0 failed** |
| fork | 504 | **504 passed, 0 failed** (`-j 4`, 22.3 s, **zero 429s**) |
| mutants | 44/44, clean restore | **44/44 cases proved the guard**, `FINAL: git reports no tracked file modified` |
| census | 0 violations | **TOTAL VIOLATIONS: 0**, `contracts: 14`, `UNTESTED: 41 of 142` |
| `make verify` | exit 0 | **exit 0** |
| ten frozen contracts | 10/10 identical | 🔴 **9/10, script exit 1** — §6 below |
| `ArgusV4TaxHook` | byte-identical | **identical** to `df5ddbb` and `7dbed1b`, `ba747ce3ff55c0eeec5b9641` |
| `ArgusV4HookedPortal` | untouched | **source identical** `f3969f8 → 76804be`, `8b028785cdb513c3f306941a` |

With my three files added the fork suite is **514 passed, 0 failed**.

---

## 1. 🔴 CLAIM 1 — A-1. **CONFIRMED.** I ATTACKED BOTH BOUNDS AND COULD NOT BREAK EITHER.

### 1.1 The reproduction, run here rather than accepted

`tools/hooked-splitter/prove-immutable-anchor.sh` run by me, **pinned explicitly to `f3969f8`**
(`PRE=f3969f8`, because the script's default `origin/rework/v4-hooked-splitter-2` now resolves to
`c77accf` — a commit whose only difference from `f3969f8` is a markdown file, `src/` byte-identical,
so the default is equivalent but is not the commit the report names):

```
== rework-2 worktree at f3969f8 ==
[FAIL: the crank processed a token leg it could not net: 5346064895550979455076792 != 0]  test_R5
[FAIL: the parked token principal is not the residue the locker returned:
       48942321483993124858794 != 445199672522668162568]                                  test_A1
[FAIL: the buy-side cap moved when the attacker moved the price: 14680720 != 13888720]     test_S1
== CONTROL: the same tests against the REWORK-3 contract ==
[PASS] test_R5   [PASS] test_A1   [PASS] test_S1
PROVEN: RED on f3969f8, GREEN on rework 3.
```

The wei identity checks out exactly:

```
harvest 48,497,121,811,470,456,696,226
residue      445,199,672,522,668,162,568
sum     48,942,321,483,993,124,858,794  ==  parked on f3969f8   ✅ EXACT
```

### 1.2 🔴 THE `used > 0` CONTROL IS PRESENT **AND IT FIRES.** I made it fire.

The brief is right that this control is the only thing between the detector and a false pass, so I
did not take its presence as evidence. I installed a `ProvingLocker` into `test_A1` in a detached
worktree — a locker that **forwards twice** (announcing a real 1e23 harvest and then the whole
offer), parks, and **consumes nothing** — which is precisely the degenerate state where
`parked == residue` holds for a reason that distinguishes nothing:

```
add outcome: PrincipalAdded no
token leg: forwards 2  harvest 100000000000000000000000
           residue 1406078146035654417336202  PARKED 1406078146035654417336202  used 0
[FAIL: CONTROL: the add consumed no token, so a parked==offered run proves nothing: 0 <= 0]
```

**The control is live.** It is reached before the equality assertion and it stops exactly the class
of false pass the rework says it stopped.

### 1.3 🔴 BUT THE ⚠️ ACCOUNT OF THE NEAR-MISS IS **REFUTED — IT DOES NOT REPRODUCE**

§2 states: *"The first fixture used `[5000, 0, 0, 5000]`. The principal add **reverted** there
(`PrincipalAddFailed`), the whole offer came back, and `parked == residue` held for the degenerate
reason that nothing was consumed … The `assertGt(used, 0)` control failed and the fixture was
changed."*

I set the shipped `test_A1` back to `[5000, 0, 0, 5000]`, changing nothing else, and ran it on both
trees:

| | `f3969f8` | `76804be` |
|---|---|---|
| add outcome | `PrincipalAdded yes` | `PrincipalAdded yes` |
| `used` (token) | 777,252,271,344,023,660,155,331 | 891,555,420,597,984,686,522,058 |
| harvest | 48,661,737,770,450,353,318,827 | 48,661,737,770,450,353,318,827 |
| residue | 28,499,350,025,455,128,334 | 105,594,246,335,563,577,129 |
| parked | **48,690,237,120,475,808,447,161** | 105,594,246,335,563,577,129 |
| verdict | **RED** | **GREEN** |

**The add does not revert at that allocation on either tree, `used` is nowhere near zero, and the
detector works fine there** — `48,661,737,770,450,353,318,827 + 28,499,350,025,455,128,334 =
48,690,237,120,475,808,447,161`, harvest + residue to the wei. Removing `_prime(L)` does not produce
the described state either. Whatever made the first version degenerate, **it was not the allocation**,
and the report attributes the near-miss to the wrong variable.

Why this matters and why it is not fatal: the control is real and I proved it fires (§1.2), so the
conclusion holds. But a reader cannot use §2's ⚠️ box to tell what makes this detector degenerate,
and therefore cannot tell whether the shipped fixture is safe from the same failure. **The box should
be corrected or removed.**

### 1.4 🔴 ATTACKING THE TWO BOUNDS — MY OWN HOSTILE LOCKER, SEVEN SHAPES

`test_R6`'s `LyingLocker` drives exactly one shape: take everything, report `type(uint128).max`.
That report is clamped by **bound 1** (never more than offered) before **bound 2** (never more than
held unspoken-for) is ever consulted, so the repo's own instrument does not test bound 2 in
isolation. `test/fork/VerifyHostileLocker.t.sol` drives seven shapes, including ones that make bound
1 inert:

| mode | shape | balQ / accQ after | parked (token) | solvent | froze |
|---|---|---|---|---|---|
| 0 | take all, report `uint128.max` (their shape) | 0 / 0 | 0 | ✅ | no |
| 1 | take all, report **zero** | 0 / 0 | 0 | ✅ | no |
| 2 | take all, report **the offer** — bound 1 inert | 0 / 0 | 0 | ✅ | no |
| 3 | give it all back, report **2× the offer** | 1,258,344 / 1,258,344 | 5.928e24 | ✅ | no |
| 4 | give it all back, report honestly (**control**) | 1,258,344 / 1,258,344 | 5.928e24 | ✅ | no |
| 5 | take all, give back **half**, report the offer | 629,172 / 629,172 | 2.964e24 | ✅ | no |
| 6 | forward a fake harvest, report **harvest + residue** | 1,258,344 / 1,258,344 | 5.928e24 | ✅ | no |

Mode 3 lands on **exactly** mode 4's numbers: a 2× over-report is fully neutralised to the honest
outcome. Mode 5 parks exactly the half that came back. Mode 6's 1e24 fake harvest stayed
**unaccounted** (`balT 6.928e24` vs `accT 5.928e24`) rather than being parked.

**And the instrument is proven falsifiable.** Run unchanged against a build with **bound 2 deleted**:

```
[FAIL: INSOLVENT on the quote leg: 0 < 1258344]        test_HL0   (their LyingLocker shape)
[FAIL: INSOLVENT on the quote leg: 0 < 1258344]        test_HL2   (bound 1 inert - bound 2 alone)
[FAIL: INSOLVENT on the quote leg: 629172 < 1258344]   test_HL5
```

and `test_R6` goes red there too, on `INSOLVENT` — **MA2's claim independently confirmed.**

Run against a build with **bound 1 deleted** instead, one different test fails:

```
[FAIL: panic: arithmetic underflow or overflow (0x11)] test_HL6
```

That is `emit PrincipalDelivered(quote6 - rQuote6, token18 - rToken18, added)` underflowing. It sits
**inside the `try`'s success branch, not the `catch`**, so the revert takes the whole `distribute()`
with it — a permanent crank DoS, not a mis-park.

🟢 **CONCLUSION: the two bounds are complementary and NEITHER IS REDUNDANT.** Bound 2 is exactly the
solvency invariant `accounted ≤ balance` and cannot be beaten by any report, because it clamps to the
free balance by construction. Bound 1 independently prevents a revert-DoS. The rework does not
distinguish the two failure modes and there is **no mutant that isolates bound 1** — `MA1` removes
both together, so the underflow-DoS is covered in aggregate but never attributed.

### 1.5 🔴 THE SCOPE CAVEAT — THE BOUNDS PRESERVE SOLVENCY, NOT THE A-1 PROPERTY

§2 says *"A lying locker now mis-parks; it cannot make the splitter insolvent."* That is exactly
true. It is also easy to read as "A-1 cannot come back". **It can.**

`test_HL7` installs a locker that consumes half, forwards a small harvest and the residue, and
reports **their sum** — rework 2's arithmetic, expressed as a report instead of as a balance delta.
While `harvest + residue ≤ offer`, bound 1 does not bind; while both were really forwarded, bound 2
does not bind either:

```
arrivals 5,346,064,895,550,979,455,076,792   planted harvest 100,000,000,000,000,000,000,000
PARKED   3,064,154,838,031,043,818,150,021
balT     3,064,154,838,031,043,818,150,021   accT 3,064,154,838,031,043,818,150,021   (solvent)

true residue (offer/2) 2,964,154,838,031,043,818,150,020
+ planted harvest        100,000,000,000,000,000,000,000
= 3,064,154,838,031,043,818,150,020   vs parked 3,064,154,838,031,043,818,150,021   (1 wei rounding)
```

**A-1 reproduced through the report, with both bounds holding.** The whole planted harvest became
principal.

**Reachability is nil today and I checked why, from the code rather than from the report:**
`ArgusV4HookedPortal.sol:487` does `b.locker = Clones.clone(lockerImpl)` where `lockerImpl` is an
`immutable` set in the Portal's constructor; the splitter's `locker` is written once in `initialize`
(`:622`) and has **no setter**. So a hostile locker is not reachable through the shipped Portal at
all, and `test_R6`/`test_HL*` reach it only by `vm.store`. **The correct statement is therefore that
the A-1 fix's correctness is a property of the frozen locker, not of the splitter** — and the two
bounds do not substitute for it.

I verified the two facts that correctness rests on, from source:

- `ArgusV4HookedLocker.sol:570` — `residueQuote6 = IERC20(quoteAsset).balanceOf(address(this))`,
  taken after `_increase` (`:568`) and before the final `_forward()` (`:575`), on a locker whose
  step-1 `_forward()` (`:559`) sends its **whole** balance (`:437`–`:451`). **The report is a balance
  read, and it equals the third-step forward exactly.** ✅
- `ArgusV4LaunchToken` has **no transfer tax** — its own header records the tax as *absent*, not
  disabled, and `_update` moves balances only. So "amount the locker sent" equals "amount the
  splitter received". ✅ Had the token taxed transfers, the report would exceed the receipt and the
  splitter would over-park, bounded only by `free`.

One residual, disclosed rather than found: on the failure path the locker's `_forward` emits
`ForwardFailed` and **keeps** the residue while still having reported it. Rework 2's balance delta
parked 0 there; rework 3 parks `min(report, free)`. `_transfer` is a full-gas call and the splitter's
`receive()` is empty (`:1750`), so reachability is very low — but the exposure is **new**.

### 1.6 🟢 AND I SWEPT THE AXIS THE AUDIT SAID IT DID NOT

The audit's §15 lists as unmeasured: *"The quote-side magnitude of A-1 in general … I did not sweep
the allocation axis to bound it."* `test/fork/VerifyA1Sweep.t.sol` does. Eight rows, asserting
`parked == residue` on **both** legs:

| allocation | tax | token harvest | token residue = **parked** | quote harvest | quote residue = **parked** |
|---|---|---|---|---|---|
| `[2000,0,0,8000]` | 500 | 48,497,121,811,470,456,696,226 | 991,796,191,504,157,341,731 | 520,347 | 2,529 |
| `[5000,0,0,5000]` | 500 | 48,661,737,770,450,353,318,827 | 105,594,246,335,563,577,129 | 503,402 | 16,080 |
| `[0,0,0,10000]` | 500 | 48,387,600,731,134,620,247,363 | 1,726,106,117,541,269,026,625,704 | 531,486 | 715,015 |
| `[2500,2500,2500,2500]` ‡ | 500 | 48,507,116,520,666,937,210,437 | 588,715,346,429,729,437,598 | 519,313 | 3,678 |
| `[0,5000,0,5000]` | 500 | 48,352,749,985,777,214,166,241 | 851,559,747,564,459,626,137,929 | 535,025 | 354,895 |
| `[7500,0,0,2500]` | 500 | 50,588,627,587,238,032,823,231 | 244,795,273,231,969,556,158,114 | 499,999 | 111,519 |
| `[2000,0,0,8000]` | 0 | *(no forwards — no add)* | — | — | — |
| `[2000,0,0,8000]` | 900 | 46,554,287,216,755,518,298,549 | 1,260,935,112,959,256,052,386 | 518,743 | 36,574 |

**‡ THE FOURTH ROW MOVED ON INTEGRATION INTO `arc-chain`, AND ONLY THE FOURTH.** It is the one row
that sells a `dividendBps`, and that Portal refuses a launch selling one against a token with no
reward tracker — `InvalidConfig()`, so that the permanent `FeeConfigured` event cannot advertise a
share to holders which reaches nobody. This sweep was written on a tree without that guard, so the
row reverted at launch and took the whole test with it. The row now sets `RewardMode.QUOTE` for
itself and reverts the registry along with the rest of its state, which **satisfies the guard rather
than evading it**; zeroing the dividend instead would have collapsed the row onto one of the other
seven and measured the allocation axis one point less widely. Measured on `arc-chain`, this row now
reads **token harvest 48,644,253,244,404,749,737,110, token residue = parked
80,414,908,084,937,637,094, quote harvest 505,184, quote residue = parked 7,155** — different
because the dividend leg is now actually funded, and `parked == residue` on both legs regardless,
which is the only thing the row asserts. **The other seven rows reproduce this table to the wei.**

**Parked equals the second forward on every leg of every row, exactly.** Two consequences:

1. **A-1 is closed on the quote leg too**, across the allocation axis, which no prior round measured.
2. **The solvency clamp never binds on the honest path.** It is `min(report, balance − accounted)`,
   so had it ever bound, the splitter would have UNDER-parked and liquidity-allocated money would be
   re-split as revenue — A-1 in the other direction, and the recursion `test_Q2` exists to prevent.
   Equality on 14 legs is what says it does not.

The sweep goes **RED on `f3969f8`** with `48942321483993124858794 != 445199672522668162568`, so it
is not a test that cannot fail. *(Its first version had a real defect that its own control caught:
counters incremented inside a `vm.snapshotState`/`revertToState` row are rolled back with the
storage, so both controls read zero. Fixed by returning the flags in memory — the same trap
`test_S1` documents at its own `baseSpent`.)*

### 1.7 🔴 THE FUNCTION'S OWN NATSPEC STILL DESCRIBES THE MECHANISM THAT WAS DELETED

The header comment immediately above `_deliverPrincipal` was not updated with its body. At
`src/ArgusV4HookedSplitter.sol:1464`–`:1477`, still in the tree at `76804be`:

```
:1464   🔴 THE RESIDUE IS MEASURED, NOT REPORTED. C-2 - a delta is an
:1465   instruction, only a balance is a receipt - ...
...
:1474   What is parked is now `balanceAfter - balanceBefore` on each leg,
:1475   bounded above by what was offered. The locker's report is used for
:1476   nothing but the {PrincipalDelivered} event's `liquidityAdded`, which
:1477   is a v4 quantity this contract cannot measure for itself.
```

**All three statements are now false of the code three lines below them.** The residue *is* reported,
not measured; `balanceAfter − balanceBefore` was deleted; and the locker's report is the park itself,
not merely the event's `liquidityAdded`. The correct account exists — it is the inline `🔴🔴 A-1`
block inside the function — so a reader gets the deleted design and the shipped design one after the
other, in that order, on the single function this entire round is about.

This is the stale-citation class the repo already funds a detector for (`foundry.toml` grants
`fs_permissions` on `./src` and `./test` so `RemediateNatspec` can read the branch's own sources).
That detector matches citations, not prose, so nothing on the branch can see this.

---

## 2. 🔴 CLAIM 2 — THE TICK. CONFIRMED ON THE MEASUREMENTS, **WEAKER THAN STATED** ON ONE SENTENCE.

### 2.1 The range really does run to an extreme tick — confirmed from the code

- `ArgusV4Portal.sol:372-373` — `MIN_USABLE_TICK = -887_200`, `MAX_USABLE_TICK = 887_200`.
- `ArgusV4HookedPortal.sol:598-599` — `(b.tickLower, b.tickUpper) = b.tokenIsToken0 ? (b.tickStart,
  MAX_USABLE_TICK) : (MIN_USABLE_TICK, b.tickStart)`. One end is the launch price; the other is the
  extreme usable tick. ✅
- `ArgusV4HookedSplitter.bindRange` (`:672`) is `msg.sender != portal` → revert, one-shot on
  `rangeBound`, and is the **only** writer of `tickLower`/`tickUpper`/`sqrtLowerX96`/`sqrtUpperX96`
  (`:440`–`:445`). `test_S2` drives the Portal, a stranger and the creator all reverting. ✅

### 2.2 The ladder, reproduced

`test_N7`, buy leg — **the cap does not move while the denominator inflates 1.912×**:

| buy-side front-run | quote depth | cap absolute | cap ×1000 |
|---|---|---|---|
| baseline | 2,777,744,058 | 12,403,720 | 1000 |
| 16× honest | ×1.057 | **12,403,720** | **1000** |
| 64× honest | ×1.228 | **12,403,720** | **1000** |
| 256× honest | **×1.912** | **12,403,720** | **1000** |

`quote-side depth AT tickLower 2,480,744,058` against `AT SPOT 2,777,744,058` = **0.893×**, exactly
the claimed cost. ✅ And `test_N1`, sell leg: 16× → cap ×1.057, **64× and 256× → depth 0, cap 0**, the
price having left the range and the refusal firing. ✅ All figures match §4.2 to the digit.

`test_S1` asserts `assertEq(spent, baseSpent)` at every rung — the **same absolute number**, not
merely a smaller one — with controls that the baseline netted, that the baseline cap is non-zero, and
that all three rungs moved the price. That is a sound assertion. ⚠️ It does **not** assert that the
denominator inflated; that half lives only in `test_N7`'s logs. If a future change made the front-run
stop inflating depth, `test_S1` would still pass and the property would be vacuous.

### 2.3 🔴 THE SELL LEG IS NOT UNANCHORABLE. IT IS UNATTRACTIVE TO ANCHOR, WHICH IS DIFFERENT.

The source comment (`:1112`–`:1122`) and §4.2 argue: the sell leg's **conservative** anchor is the
extreme tick, that prices at zero, therefore anchoring "would cap every sale at nothing, for ever, on
a contract with no owner", therefore spot is kept. **The premise is true — I measured it** (`test_N2`,
`token-side depth AT tickUpper : 0` against `8.93e26` at spot). The conclusion is drawn over the
conservative end only.

**The same test prints the other end, and it is neither vacuous nor mutable:**

```
token-side depth AT SPOT      : 893,078,702,088,980,410,644,294,571
token-side depth AT tickLower : 999,999,999,999,999,999,745,830,431      <- 1.119x spot
token-side depth AT tickUpper : 0
```

`depth0 = L·Q96/sqrtP` is **maximised at the lowest in-range price**, so `depth0(L, sqrtLowerX96)` is
(a) immutable — a function of the bound tick and of the position's own liquidity, which only ever
grows; (b) non-vacuous — 1.119× spot on this fixture; and (c) **exactly the ceiling the attacker can
already reach**, because pushing spot below `tickLower` leaves the range and `_refuse` fires. So a
sell-leg anchor at `sqrtLowerX96` would remove the attacker's axis on that leg too, with the *same
worst case* the contract already permits.

**Why it is still probably the wrong choice, which is the argument the rework should have made and
did not:** that anchor is *looser* than spot, by `sqrtP_spot / sqrtStart`, and that ratio grows
without limit as a launch succeeds. A launch whose price has risen 100× would carry a permanently
10×-oversized sell-side netting cap. The buy leg's anchor costs 0.893× (tighter); the sell leg's
would cost 1.119× and rising (looser). **That is a real reason to reject it. "It would be vacuous" is
not, because the vacuous end is not the only immutable end.**

The audit it answers also proposed a second oracle-free, immutable denominator for this leg — §13's
token-unit cap against `totalSupply`, measured there at 999,999 ppm of supply at launch and 2.28×
loose after 3,200 USDC of buying. **§8's "the token-in leg's cap denominator is still spot-anchored"
engages neither alternative.**

⇒ **Verdict: the tick claim is CONFIRMED; the claim that the sell-leg residual is a CONSTRAINT is
WEAKER THAN STATED. It is a choice, and the client is entitled to see the two rejected options and
the reason.**

### 2.4 The fee-accrual refutation — CONFIRMED, and it is the strongest work in this branch

**Removed from the source, completely.** `escrowMark`, `SWAP_CREDIT_MULTIPLE`, `swapCreditPpm`,
`_mintablePpm` return **zero hits** anywhere in the repo outside `lib/`, `out/` and `cache/`. The
splitter diff `f3969f8 → 76804be` is 187 lines and every one is A-1, `_refuse` or the anchor. No dead
constant, no orphaned state. ✅

**The instrument survived and it fires.** `test_N6` keeps all three arms — hold-only, third-party,
and the attribution control in which the attacker never cranks — plus
`assertGt(trips, 0, "CONTROL: the third party never traded, so no credit was supplied")`. `test_N8`
keeps the volume ladder. ✅

**I reproduced the refutation independently at `8ce2e91`, where the construction lived:**

| k | hold-only | + third-party | attribution control | crank-attributable |
|---|---|---|---|---|
| 6 | 1 fill, −101 ppm | **6 fills, +313 ppm** | 0 fills, −276 ppm | **+589 ppm** |
| 12 | 1 fill, −101 ppm | **12 fills, +849 ppm** | 0 fills, −353 ppm | **+1,202 ppm** |
| 25 | 1 fill, −101 ppm | **25 fills, +2,037 ppm** | 0 fills, −517 ppm | **+2,554 ppm** |

**All nine numbers match §4.1 to the digit, and it is one fill per crank exactly.** `test_N8` at
`8ce2e91`: a **5 USDC** round trip (1,800 ppm of quote depth) takes k=12 from **1 fill to 12**, and
the campaign crosses into profit at **25 USDC** (`+43 ppm`). ✅ Both claims reproduce.

On the **shipped** tree the same instrument reports the sound behaviour — third-party volume buys
nothing (`fills 2` at k=12 from 0 through 200 USDC), and the attribution control returns the
identical −276 / −353 / −517 ppm on both trees, which is a useful cross-check that the control is
independent of the construction.

### 2.5 §4.3's residual

I did not re-derive the saturation ladder; the audit measured it and the rework does not dispute it.
§4.3 states the residual plainly and correctly — *one displacement, held indefinitely, yields
`SWAP_CAP_PPM` of depth per window without limit* — and §4.4's rule ("a bound is only a bound if it is
denominated in something the attacker must personally supply") is, in my view, the correct
generalisation. **F-2 remains open and the report says so.**

---

## 3. ✅ CLAIM 3 — THE ZERO-LIQUIDITY PATH. CONFIRMED, AND STRONGER THAN CLAIMED.

`test_R5` reproduced RED on `f3969f8`:
`the crank processed a token leg it could not net: 5,346,064,895,550,979,455,076,792 != 0`. ✅

The instrument corrections are real and I read them in the diff: `if (liq != 0) return;` is **gone**,
replaced by `assertEq(liq, 0, "the zero-in-range-liquidity state was not reached…")`; the old
`assertGt(q + t, 0)` liveness check is replaced by `assertEq(q, 0)`, `assertEq(t, 0)` and
`_assertNothingMoved`, which checks **eight** balances — treasury quote and token, creator, the burn
address, both splitter legs, and both `accounted` figures. It asserts the allocation, not liveness. ✅

**And I swept the offset the rework only tested at one point.** `test/fork/VerifyF6Sweep.t.sol`
(derived from the audit's `AuditF6Sweep`, extended to report the allocation):

| ticks below range | `76804be` | `f3969f8` |
|---|---|---|
| −50 | liq 0 · no swap · **processed 0/0, creator +0, treasury +0** | liq 0 · no swap · **processed 0 / 5,346,064,895,550,979,455,076,792 · creator +0 · treasury token +534,606,489,555,097,945,507,679** |
| −100 | same, all zero | same as above |
| −200 | same, all zero | same as above |
| −300 | same, all zero | same as above |
| −390 | same, all zero | same as above |
| −400 | same, all zero | same as above |

🟢 **The misallocation on `f3969f8` was offset-INDEPENDENT — identical at all six offsets — and so is
its closure.** The rework measured one offset and claimed one offset; the property is broader than
it claimed.

**Positive control (§2 sub-rule 2), because "no swap anywhere" from a blind instrument is worth
nothing.** The same file on `d9ebb4f` reproduces the audit's A-7 table to the digit:

```
−50   NETTED spent 43,734,547  got 17,153,919,312,484,773,052,357,482  capped N
−100  spent 37,368,983    −200  spent 24,685,497    −300  spent 12,065,267
−390  spent    760,883    −400  spent 0
```

**My instrument can detect a presence, so the absence on both rework trees is a finding.** ✅
*(Note also visible there: on `d9ebb4f` the creator was paid 0 at every offset too, so this
misallocation predates rework 2 rather than being introduced by it.)*

---

## 4. ✅ PRIORITY 5 — THE F-6 / A-7 DEFERRAL IS HONEST, AND I CLOSED IT

The rework defers, on the ground that *"`_refuse` changes what happens once the refusal fires, and it
does **not** change where the refusal fires."*

**Verified, and I measured at −50 rather than reasoning about it.** In-range liquidity is `0` at
every offset from −50 to −400 on both trees, so `_capPlan`'s **first** refusal (`c.liquidity == 0`)
fires before the depth branch is reached, and the anchoring change cannot move it. The second branch
(`depth == 0`) is now evaluated at `sqrtUpperX96`/`sqrtLowerX96` on the buy leg rather than at spot —
so it is *less* price-sensitive than before, not more.

**The rework's changes did not move that number in either direction, and the deferral is not
concealing a regression.** The A-7 item that genuinely remains is the audit's original one — the
acceptance test still parks at `tickStart − 400` — and it no longer matters for *this* assertion,
because the misallocation `test_R5` now asserts is present at −400 too (§3).

---

## 5. THE INSTRUMENTS — 44/44 RE-RUN, AND FIVE OBSERVATIONS

**`node tools/hooked-line/prove-hooked-mutants.mjs`, run alone by me, after
`prove-restore-safety.sh` (exit 0, crash/signal/exit all RESTORED, control fires):**

```
44/44 cases proved the guard.
FINAL: git reports no tracked file modified.
```

Zero 429s. All four new mutants went red on their named test and held their control green.
The set delta is exactly as claimed — added `MA1 MA2 MB1 MB2`, removed `MR8`, 41 → 44 — and I read
each mutant's edit: `MA1` faithfully restores the balance delta, `MB1` puts the denominator back on
spot, `MB2` makes `_refuse` stop carrying, `MA2` deletes the solvency clamp. All four are targeted
and real.

🟢 **The self-reported `--match-contract` defect is genuinely fixed, checked independently.** I
parsed all 44 mutants, resolved every `mustPass` test name to the contract(s) that declare it, and
compared against each mutant's declared `contract`: **0 unreachable controls out of 44.**

Five residual observations, none of them blocking:

1. 🔴 **No mutant isolates bound 1.** `MA1` removes bound 1 and bound 2 together. The distinct
   failure mode of removing bound 1 alone — an arithmetic-underflow revert inside `PrincipalDelivered`
   that takes the whole crank down (§1.4) — is covered in aggregate but never attributed.
2. ⚠️ **`MA1` and `MB1` name `test_S2` as their `mustPass`.** `test_S2` exercises only `bindRange`'s
   access control; neither mutation is on its path, so it is *structurally insensitive* to them. It
   confirms the harness ran, not that the mutation was targeted. The fix for "a control that cannot
   execute" chose a control that cannot react.
3. ⚠️ **`MB2`'s `mustSay` lists four alternative messages.** Any one satisfies it, which is weaker
   attribution than the single message the other mutants use.
4. ⚠️ **§5's "`MS9` [was repointed] at the renamed local" is false.** `MS9` is byte-identical between
   `f3969f8` and `76804be`. Only `MR7` changed (correctly repointed at `_refuse`).
5. 🔴 **`test_Q2`'s corrected numerator is structurally zero wherever principal is delivered.**
   `prove-q2-numerator.sh` exits 0 and the rows are byte-identical on both trees — the
   "verdict-preserving" claim is CONFIRMED. But the new `gen2` is the unaccounted-value delta across
   `ArgusV4HookedLocker.collect()` alone, and a principal add's **step-1 harvest has already swept
   those fees** before the test's `collect()` runs. Hence `gen2 = 0` at liqBps 2500 / 5000 / 7500 /
   10000 and `174,965` only at liqBps **0** — the one allocation where no principal is delivered and
   the liquidity recursion cannot occur by construction. So the recursion bar
   (`ratio < 10,000 ppm`) is meaningfully exercised at **one of five rows, and it is the wrong row**.
   The test's second assertion (the 10% treasury-cut band) is exercised at all five and is fine.
   *This is F-5's shape reappearing in the half of the fraction the correction touched.*

---

## 6. 🔴 THE FROZEN SEAM — **REFUTED AS STATED. THE GATE IS RED TODAY AND THE REPORT SHOWS IT GREEN.**

§6 prints `== TEN FROZEN CONTRACTS: vs origin/arc-chain ==   10/10 identical`. Run today:

```
$ bash tools/hooked-splitter/audit-frozen-bytecode.sh ; echo $?
== TEN FROZEN CONTRACTS: audit branch (3ab6929) vs origin/arc-chain ==
*** MOVED  ArgusV4Portal            f32a2d926d867eaec05039d3 -> d1ae7832afae53571ad29e6d
IDENTICAL  (the other nine)
  9/10 identical
1
```

**The cause is external to this branch, and I established that before reporting it.** Source hash of
`ArgusV4Portal.sol`:

```
637207a (merge-base)   816cc636995f8fb7fc7be8c3
d9ebb4f                816cc636995f8fb7fc7be8c3
f3969f8                816cc636995f8fb7fc7be8c3
76804be  (this branch) 816cc636995f8fb7fc7be8c3
origin/arc-chain       d871530ef316694510a4125f   <- MOVED
```

`origin/arc-chain` gained four commits touching that file, all dated **2026-09-06**, the same day as
this branch's tip: `7005d92`, `5efe9c0`, `8b180f3`, `f4a3889` — the creator's dev buy. **This branch
did not touch a frozen contract.** But the gate as written compares against a **moving ref**, so its
verdict is a function of when it was run, and it is presented as a property of the branch.

**A client auditor running §9's reproduce block will get `9/10` and exit 1, and nothing in the report
tells them whether that means the branch broke a frozen contract or the baseline moved.** That is the
highest-value correction to make **to the report**; §1.7 is the highest-value correction to the
**source**. The honest fix here is to pin the baseline to a commit rather than to `origin/arc-chain`,
and to say so.

Everything else on the seam is confirmed **by source hash**, which is what the brief asked for:

```
f3969f8 -> 76804be
IDENTICAL   ArgusV4HookedPortal      8b028785cdb513c3f306941a
IDENTICAL   ArgusV4HookedLocker      6bd10bceee368c80139449fb
IDENTICAL   ArgusV4TaxHook           246bc14bcebcd57405e50fb1   (= df5ddbb = 7dbed1b)
*** MOVED   ArgusV4HookedSplitter    8295e817c2fd4e1d8a2dc356 -> 057e3f67ae19afed1721a115
```

**"Contracts changed: `ArgusV4HookedSplitter.sol` and nothing else" is CONFIRMED at source-hash
level. `ArgusV4HookedPortal` is untouched.** ✅ Both positive controls in the script fire.

⚠️ **Housekeeping (§7) is misdescribed.** The 261 build artifacts were not left by "an earlier round"
as `.gitignore`'s new comment says — they were committed by **this round's own `8ce2e91`** and removed
by its own `650def8`. Net effect on the branch is zero; `git diff --diff-filter=D f3969f8 76804be`
returns nothing.

---

## 7. §1's TWO SELF-CORRECTIONS — BOTH CHECKED

`test_M4` run by me on `f3969f8`:

```
gap blocks: 1     k=4  swaps 1  cumulative victim ppm  5049  attacker ppm -101
gap blocks: 32    k=4  swaps 4  cumulative victim ppm 20348  attacker ppm  194
gap blocks: 256   k=4  swaps 4  cumulative victim ppm 20348  attacker ppm  194
gap blocks: 1024  k=4  swaps 4  cumulative victim ppm 20348  attacker ppm  194
```

✅ **CONFIRMED** — the gap-1 row is `5049 / −101` with one swap, as §1 says and as the audit's A-5
said. The inversion-scope correction (four assertions and one deleted-and-replaced control, not
three) agrees with the audit's own §9.2 and I did not re-derive it.

---

## 8. WHAT I DID NOT MEASURE

- **The saturation ladder and the live-Arc arbitrage rate.** Not reproduced; the audit measured them
  and the rework does not dispute them. §4.3's residual rests on the auditor's figures, labelled as
  testimony there and here.
- **F-3.** Untouched by this round and by this verification.
- **A remediation for anything.** No `src/` file was modified. The bound-1 and bound-2 deletions were
  made only in detached worktrees, to falsify my own instruments, and the worktrees are removed.
- **Gas.** No gas figure is quoted. Fork gas diverges 2.67× per the shim caveat.
- **The `ForwardFailed` path driven end to end.** I identified it from source (§1.5) and reasoned
  about reachability; I did not construct a locker forward failure on chain.
- **Whether `test_Q2`'s corrected numerator reads zero on `d9ebb4f` too.** My §5.5 reading is from the
  mechanism (step-1 harvest sweeps before `collect()`) plus the harvest figures in §1.6, not from a
  run on that tree.
- **One pool, one pin, one fee tier**, unchanged from all three prior rounds. Everything is Arc 5042
  at 19,370,000.
- **The shim.** Every ppm figure here runs through `ArcNativeUsdcShim`. The conclusions that survive
  the shim being wrong are the *identities and comparisons*: A-1's `parked == residue` on 14 legs,
  `test_S1`'s cap equality, mode 7's `parked = residue + harvest`, the fills-per-crank counts, and
  every source hash. The absolute ppm figures would not.

**Endpoint conditions.** `rpc.arc-scan.org` rate-limited a bare `curl` on my second request before any
test ran, so the warning is real. **No fork run in this round hit a 429** — the full suite, the
mutation harness, all four provers and all of my own files came back clean at `-j 4`.

---

## 9. WHAT A CLIENT AUDITOR SHOULD LOOK AT FIRST

Ranked by where I think the remaining risk actually sits, not by what was hardest to check.

**1. 🔴 The A-1 fix moved the trust boundary, and the two bounds do not cover where it moved.**
Rework 2's balance delta was wrong but locker-agnostic. Rework 3's report-read is right *because of
two properties of other contracts*: the frozen locker's residue is a balance read taken between
`_increase` and the final forward, and the launch token does not tax transfers. I verified both, and
both hold. **Neither is checked by the splitter, and neither bound would catch their loss.** Bound 1
prevents a revert-DoS, bound 2 preserves `accounted ≤ balance`; §1.5 shows a locker that satisfies
both and reproduces A-1 exactly. Reachability through the shipped Portal is nil — `lockerImpl` is
`immutable` and cloned — so this is not a live defect. **It is the assumption the design now rests on,
and it should be written down as one.** Read `_deliverPrincipal` against `ArgusV4HookedLocker:556-576`
side by side; that pairing is the fix.

**2. 🔴 `_deliverPrincipal`'s own natspec still describes the mechanism that was just deleted.**
Directly above the new code, `:1464`–`:1477` reads *"🔴 THE RESIDUE IS MEASURED, NOT REPORTED"*, *"What
is parked is now `balanceAfter − balanceBefore` on each leg"*, and *"The locker's report is used for
nothing but the `PrincipalDelivered` event's `liquidityAdded`."* **All three sentences are now false**,
and they are the first thing a reader of that function sees; the correct account is in the inline
block below them. On a line whose own `foundry.toml` funds a stale-citation detector, this is the
highest-value five-minute fix in the source, and — with the frozen-seam transcript in §6, which is
the same fix applied to the report — one of the two things here I would call a must-fix before
handoff.

**3. 🔴 The sell-leg residual is a choice presented as a constraint.** §2.3. The buy leg is anchored
and the sell leg is not, and the stated reason — anchoring would be vacuous — is true only of the
range's upper end. `depth0` at `sqrtLowerX96` is immutable, is 1.119× spot on the measured fixture,
and is exactly the ceiling an attacker can already reach; the audit's §13 supply-denominated cap is a
second option. Both are worse than spot for a *successful* launch, which is a good reason to reject
them — **but the client is currently being asked to accept a residual without being shown that the
alternatives were considered.**

**4. 🔴 F-2 is open, and §4.3 is the paragraph to read.** Nothing in this round changed the attacker's
**total**. The anchor removes one axis on one leg; the window is a schedule; the fee-accrual credit
was refuted by measurement and correctly deleted. §4.4's rule is the right lens: *who has to pay for
the units, and can anyone else pay instead?* Every bound tried so far has been denominated in
something free — blocks, depth, or other people's fee volume. **This is the open design problem, and
it is not an implementation defect.**

**5. ⚠️ The frozen-seam gate compares against a moving ref and is red today.** §6. Not a branch
defect — arc-chain's dev buy moved `ArgusV4Portal.sol` on the same day — but an auditor following §9's
reproduce block will hit `9/10` and exit 1. Pin the baseline before handoff.

**6. ⚠️ Two instruments are weaker than their labels.** `test_Q2`'s recursion bar is now exercised at
one of five rows, and it is the row where principal is never delivered (§5.5); `test_S1` asserts the
cap did not move but never asserts the denominator did (§2.2). Both are disclosed ladders rather than
hidden failures, and neither hides a contract defect — but both are the kind of instrument this line
has repeatedly found reporting success for not having measured anything.

**And the thing that is genuinely well done, said plainly.** The fee-accrual budget was built in full,
measured against a third party, refuted by its own attribution control, and deleted — with the
instrument kept and every number reproducing here to the digit. A round that ships a *negative*
result about its own work, with the harness that produced it left in the tree for the next round, is
the strongest signal in this branch. `test_N6` and `test_N8` are the most valuable artifacts on it,
and §4.4 is the sentence a successor round should be held to.
