# `ArgusV4HookedPortal` — remediation of the independent audit

**Target:** `contracts-ark/src/ArgusV4HookedPortal.sol` on `feat/v4-hooked-line`, remediating
`AUDIT_V4_HOOKED_PORTAL.md` (audited at `7dbed1b` on `audit/v4-hooked-portal` @ `f7da92d`).
Arc mainnet **5042**. The audit commit is cherry-picked onto this branch as **`74c6632`**, so every
claim below can be read against the evidence that produced it rather than against a summary of it.

**Nothing was broadcast, on any network, at any point.**

---

## 0. WHAT SHIPPED

The audit's verdict was **DOES NOT BLOCK the merge**, with **three findings blocking a mainnet
deploy: F-3, F-5 and F-2** — all three constructor-argument silence, none of them fixable after the
transaction that deploys the Portal. **All three are closed.** So are F-1, F-4, F-6, F-7, F-9 and
the shared-build-directory instrument finding.

**F-10 is closed as far as it can be and no further, and the row below says so rather than saying
"closed":** 16 of the Portal's 18 refusals are now shown to fire, against 3 before. Of the two that
remain, one (`SeedFailed`) is measured to be shadowed by Uniswap's own settlement and the other
(`NotSingleSided`) is unreachable without substituting the PositionManager. Neither is asserted
unreachable — §3 records what was run.

| # | audit severity | finding | status |
|---|---|---|---|
| **F-3** | **HIGH** | `quoteAsset` an unverified deploy-time immutable; a miswiring is perfectly silent | **CLOSED** — pinned to `ArgusUnits.USDC`, plus a `tokenImpl` cross-check |
| **F-5** | **HIGH** | the three clone implementations never checked for code | **CLOSED** — three checks, three separate controls |
| **F-2** | **MEDIUM** | `treasuryBps` accepts 0 and 10000, permanently | **CLOSED** — bounded to `[1, 1000]` |
| **F-1** | **MEDIUM** | the Portal sells a `dividendBps` it could prove unpayable | **CLOSED** — refused at launch |
| **F-10** | **MEDIUM** | 3 of 18 refusals exercised; the four position checks never red | **16 of 18 now shown to FIRE**; the other two measured, not assumed |
| **F-7** | **LOW** | "verbatim, comments included" false; parity test covers 2 of 3 | **CLOSED** — verbatim verified token-for-token; third function fuzzed |
| **F-8** | **LOW** | the Portal is at 86.3% of EIP-170 | **NOT A DEFECT** — measured throughout; see §2 |
| **F-9** | **LOW** | the mining ceiling is unstated and the spike's "worst case" is a sample max | **CLOSED** — `SPIKE_V4_TAX_HOOK.md` §6 corrected |
| **F-4** | **LOW** | `MAX_SALT_TRIES`/`LaunchGriefed` inert on the launch path | **CLOSED** — loop deleted, refusal named and reachable |
| **F-6** | **INFO** | `HookSaltInvalid` unreachable, `n = 0` | **CLOSED** — made reachable and shown red |
| **I-1** | instrument | the mutation harness shares `out/` and `cache/` | **CLOSED** — two lines |
| **I-3** | instrument | `make verify` is narrower than its name | **NOT FIXED** — §4.3 |

---

## 1. BASELINES — REPRODUCED BEFORE ANYTHING CHANGED, AND ONE THAT DID NOT

| claim | reproduced at `3ab6929` | evidence |
|---|---|---|
| unit **576 passed, 0 failed** | ✅ 576 / 0, 39 suites | `forge test --no-match-path 'test/fork/*'` |
| fork **462 passed, 0 failed** | ✅ 462 (484 with the audit's 22, of which **2 fail** — below) | `forge test --match-path 'test/fork/*'` |
| census **TOTAL VIOLATIONS: 0** | ✅ 0, exit 0, pins 14 / 41 hold | `make census` |
| mutants **31/31** | ✅ 31/31, tree pristine, exit 0 | `node tools/hooked-line/prove-hooked-mutants.mjs` |
| restore-safety **3/3 traps** | ✅ crash / SIGINT / exit all RESTORED, correct trap named, control fires | `tools/hooked-line/prove-restore-safety.sh` |
| **`make verify` exit 0** | ✅ exit 0 | `make verify` |

### 1.1 🔴 THE FIRST FINDING IS THAT TWO OF THE AUDIT'S OWN TESTS DO NOT REPRODUCE HERE

The audit ran at `7dbed1b`. This branch is at `3ab6929`, one commit later — **the value-model
rework**. Cherry-picking the audit forward and running it produces **482 passed, 2 failed**:

```
[FAIL: CONTROL: the creator bucket paid normally, so the split ran: 0 != 352139943577765330776709]
    test_F1_dividendBpsWithNoLaunchConfigIsAcceptedAndSilentlyRerouted()
[FAIL: CONTROL: the creator was paid, so money did move: 0 <= 0]
    test_F2_treasuryBpsZeroDeploysAndTheTreasuryIsPaidNothingForever()
```

**Both failures are on the CONTROL arm, not on the finding.** Both controls assert the creator was
paid in the **launched token**. Under the per-leg model the audit measured, they were. Under the
value model this branch shipped — *"the slider allocates value, and each bucket is paid in the
currency it needs"* — the creator is paid in **quote**, and their token leg is zero by design. The
findings are untouched; the instruments were stale by one commit.

**This matters beyond bookkeeping: a remediation that had run the audit's tests without reading the
failures would have recorded "2 pre-existing failures" and moved on.** Both were rewritten against
the value model, and both now assert the remediated behaviour.

**One audit observation is superseded the same way.** F-1 notes, out of scope, that the splitter's
disclosure event carries `DIVIDEND_ASSET_MISMATCH` in the no-tracker state, *"which is factually the
wrong reason"*. At `3ab6929` the splitter already emits `REASON_NO_REWARD_TRACKER`. The observation
was true at `7dbed1b` and the rework closed it independently.

---

## 2. THE SIZE BUDGET — AND THE PREMISE IT REFUTED

The instruction for this round was that the Portal sits at 86.3% of EIP-170 because it embeds the
hook's creation code, that **every fix below adds bytes**, and that if the fixes did not fit the
right move was to stop and report rather than drop a check.

**That premise is false, and measuring it first is what made the round cheap.** EIP-170 bounds
**runtime** code. Constructor logic is in the **creation** code and is discarded on deploy. Three of
the four blocking fixes — F-2, F-3 and F-5 — are constructor checks, so **they cost zero runtime
bytes.**

Measured after every change, in the order applied:

| step | runtime B | headroom B | % of EIP-170 | creation B |
|---|---|---|---|---|
| baseline `3ab6929` | **21,372** | 3,204 | 87.0% | 22,723 |
| + **F-2** treasuryBps bound | 21,372 | 3,204 | 87.0% | — |
| + **F-5** three code checks | 21,372 | 3,204 | 87.0% | — |
| + **F-3** quote pin + cross-check | 21,372 | 3,204 | 87.0% | 23,015 |
| + **F-1** dividend refusal | 21,559 | 3,017 | 87.7% | 23,202 |
| + **F-4** loop out, named refusal in | 21,570 | 3,006 | 87.8% | 23,213 |
| + **F-6** `_hookInitCode` virtual | 21,570 | 3,006 | 87.8% | 23,213 |
| + **F-7** comments restored | **21,570** | **3,006** | **87.8%** | **23,213** |

**Net: +198 runtime bytes**, all of it F-1 (+187) and F-4 (+11). Creation code is **23,213 B, 47.2%
of EIP-3860's 49,152-byte initcode limit** — the limit that *does* bound a constructor, and it is
not close. `via_ir` was never reached for and no check was dropped.

**A correction to the audit's own figure, which is not a defect in it.** F-8 records 21,200 B /
86.3% at `7dbed1b`. The Portal was **21,372 B / 87.0%** before this round touched it: the value-model
rework added 172 B to the Portal (`bindRange` and the `stateView` field on `SplitterConfig`). The
audit's number was right for the commit it audited.

**F-8's actual warning stands and is not addressed by anything here:** every byte added to the hook
is a byte added to the Portal, the hook can never be fixed in place, and a hook ~3 KB larger than
this one produces a Portal that cannot be deployed at all.

---

## 3. FIX PER FINDING, WITH EVIDENCE

Every guard added below has a mutant that removes it and a test that goes red when it does — red
first, restore, green — and every refusal has a control proving the same fixture succeeds when the
refused condition is absent.

### F-3 (HIGH) — the quote asset is pinned, and the pin is proven against a *plausible* wrong asset

```solidity
if (quoteAsset_ != ArgusUnits.USDC) revert InvalidConfig();
if (IArgusV4LaunchTokenView(tokenImpl_).quoteAsset() != quoteAsset_) revert InvalidConfig();
```

**Why the address pin and not a decimals check.** The audit offered both. The deciding test is
`test_F3b_aSixDecimalImpostorIsAlsoRefused`: a **6-decimal** ERC-20 with a working surface, named
"USD Coin"/"USDC", indistinguishable from Arc's `0x3600` view on every property except its address —
exactly what a deploy script holds when someone pastes another chain's USDC address. **A
`decimals() == 6` check accepts it.** The pin refuses it.

**What the pin costs in flexibility, stated plainly.** This Portal can now quote only against Arc's
`0x3600` ERC-20 view of the native balance. That is not a capability given up, because the line could
not have used anything else: `startFdvUsdc6` is 6-decimal by name and by arithmetic; `ArgusUnits.SCALE`
exists solely because the quote asset *is* the gas token at two decimal scales; and the splitter pays
creators and the treasury by moving a **native** balance that only `0x3600` mirrors. A different
quote asset does not produce a different line, it produces a broken one. **A genuine non-USDC line is
a different Portal.** The parameter is kept, rather than deleted in favour of the constant, so the
refusal is visible in the ABI and can be shown to fire.

**The second check catches a miswiring the pin cannot see** — a `tokenImpl` compiled against a
different quote, with `quoteAsset_` itself correct. `ArgusV4LaunchToken.quoteAsset` is an immutable on
the *implementation*, so every clone reports it and it is readable at construction
(`test_F3c_aTokenImplOnADifferentQuoteIsRefused`).

| test | asserts |
|---|---|
| `test_F3_aWrongQuoteAssetIsRefusedAtConstruction` | the audit's 18-decimal `WrongQuote` is refused |
| `test_F3b_aSixDecimalImpostorIsAlsoRefused` | **the wrong-but-plausible asset is refused** |
| `test_F3c_aTokenImplOnADifferentQuoteIsRefused` | a miswired `tokenImpl` is refused |
| **`test_F3d_aConsistentlyMiswiredLineIsRefusedByThePinAlone`** | **both sides on the impostor — the cross-check agrees and only the pin refuses** |
| `test_F3_control_theCorrectQuoteConstructsAndLaunches` | the correct wiring still constructs *and launches* |

🔴 **`test_F3d` exists because the mutation harness said the other two did not need the pin**, and it
is the one that isolates it. See §6.1. It is also the more realistic deployment error: a whole line
stood up against the wrong address, internally consistent — which is exactly the launch the audit
measured succeeding with every post-condition passing.

Mutants **MP4** (pin removed) and **MP5** (cross-check removed) each turn the matching tests red and
hold the control green.

### F-5 (HIGH) — three code checks, three *separate* controls

```solidity
if (tokenImpl_.code.length == 0 || lockerImpl_.code.length == 0
        || splitterImpl_.code.length == 0) revert InvalidConfig();
```

The audit's instruction was to prove each fires independently. Each test leaves **exactly one**
implementation codeless and the other two real — a single test with all three empty would pass
against a constructor that checked any one of them.

| test | codeless slot |
|---|---|
| `test_F5_aCodelessLockerImplIsRefusedAtConstruction` | `lockerImpl` |
| `test_F5b_aCodelessSplitterImplIsRefusedAtConstruction` | `splitterImpl` |
| `test_F5c_aCodelessTokenImplIsRefusedAtConstruction` | `tokenImpl` |
| `test_F5_control_allThreeRealImplsConstructAndLaunch` | none — launches, and the locker answers `positionId()` with 32 bytes |

`tokenImpl` was already loud before this round, and the audit was careful about **why**: not because
anything checked it, but because `_mintCurve` happens to read `balanceOf` back and empty returndata
cannot be decoded. It reverted deep inside `launch`, unnamed, after four contracts had been deployed,
and would stop being loud the day that read moved. It is now refused by name before anything exists.

**`test_F5d_theCheckIsCodePresenceNotIdentity` states what the fix does not buy:** a live-but-wrong
implementation is still accepted. Only the `tokenImpl.quoteAsset()` cross-check says anything about
what an implementation *is* — and §3's `test_I6` shows a live, plausible, dishonest `tokenImpl`
getting past every constructor check and being caught by the supply anchor instead.

Mutant **MP6** removes all three checks; both codeless tests go red, the all-real control stays green.

### F-2 (MEDIUM) — the bound is `[1, 1000]`, and **0 is not legal**

```solidity
if (treasuryBps_ == 0 || treasuryBps_ > 1_000) revert InvalidConfig();
```

**Is `0` still legal? No, and the reasoning is the audit's own.** `.env.example` in this repository
already wrote the warning down for the v3 line: *"You would get a Portal whose treasury takes
nothing, forever, with no setter and no error at any point."* A protocol share of nothing is never
what was meant, it is unrecoverable without a redeploy of the whole line, and refusing it costs one
comparison. `10000` is refused for the mirror reason: the creator's entire four-way slider becomes
arithmetically dead while `FeeConfigured` goes on advertising it.

**1000 is a ceiling, not a pin.** The specification's flat 10/90 is the maximum; a promotional line
may take less. `test_F2c_theBoundIsExactlyOneToOneThousand` asserts both edges — 1 and 1000 legal,
1001 refused — because a bound asserted only at 0 and 10000 is satisfied by any narrowing at all.
`test_F2_control_theTreasuryIsReallyPaidAtTheSpecValue` is the end-to-end arm: a real trade, a real
`distribute()`, and **both** destinations paid.

Mutant **MP3** reverts the bound to the pre-remediation `<= BPS`; all three F-2 tests go red.

### F-1 (MEDIUM) — a launch may not sell a dividend nothing can pay

```solidity
if (p.dividendBps != 0
        && IArgusV4LaunchTokenView(b.token).rewardTracker() == address(0)) revert InvalidConfig();
```

Placed after the token is initialized and before the splitter is — the tracker is cloned inside that
`initialize`, so the answer is in the same transaction. The frozen Portal cannot make this check
because it holds no reference to the registry (`test_F1b`, unchanged and still true); **this Portal
does not need one, because it asks the token.**

**It reverts rather than folding.** Nothing permanent exists yet — the revert unwinds the splitter
clone, the hook, the locker and the token — and the creator's remedy is the one transaction to
`ArgusV4LaunchConfig` they were always meant to make. Folding, or emitting the folded numbers, would
still rewrite the creator's stated intent without an error.

| test | asserts |
|---|---|
| `test_F1_dividendBpsWithNoLaunchConfigIsNowRefused` | the default-state creator's dividend launch is refused |
| `test_F1c_theRefusalStartsAtOneBasisPointOfDividend` | it is `!= 0`, not a threshold |
| `test_F1_control_theSameLaunchWithoutADividendSucceeds` | same creator, same state, dividend 0 — launches |
| `test_F1_control_theSameDividendLaunchesOnceATrackerExists` | same dividend, tracker present — launches, splitter keeps the 3000 |

The two controls matter more than usual here: without them the refusal is equally consistent with
`launch` being broken for every unconfigured creator, which would be a far larger bug.

#### 🔴 THIS FIX CHANGES A PREMISE OF THE SPLITTER'S IN-FLIGHT AUDIT

`ArgusV4HookedSplitter` is under independent audit against `3ab6929` and was not touched. But the
state its no-tracker fold handles — `dividendBps != 0` with `rewardTracker == address(0)` — **is no
longer reachable through this Portal at all.** The fold has moved from "the behaviour of a legal
launch" to "defence in depth against a configuration this Portal cannot produce", which is exactly
the standing of `HookSaltInvalid`.

The fold was **not** deleted: the splitter's `initialize` is permissionless and this is not the only
contract that may ever drive it. What changed is the test. `test_D4_underRewardModeNoneTheDividend
AllocationFoldsAndSaysSo` no longer reaches the state through a launch; it clones and initializes a
splitter itself (which makes the test that splitter's `portal`), binds a real range, reads a real
spot price off the live pool, and drives `_weights` directly.

**What that costs, stated in the test as well as here:** the fold is no longer measured through a
`distribute()` that moves money, so the `DividendRerouted` **event** is no longer asserted — only the
`reason` that event carries, returned by the function that decides it. One layer down from where it
was, and the deepest layer still reachable. Mutant **MS6** still kills it.

Mutant **MP7** removes the Portal's refusal; both F-1 refusal tests go red, the control stays green.

### F-4 (LOW) — the loop was inert, **and it made the view lie**

The audit found `LaunchGriefed` unreachable because a repeated salt dies at the splitter clone in
step 1, long before the grind in step 4. Its `test_F4b` also recorded the more interesting half:
after a launch, `predictToken` **skipped to candidate 1 and answered with an address**, while no
launch could ever produce it. A front end asking "what will my token's address be?" was told an
address for a launch that would revert.

Two changes:

1. **The loop is gone.** `_grindSalt` computes the single candidate and refuses if it is occupied or
   its pool exists. Both predicates are kept as refusals — H-3's reason for the second still holds —
   but neither is a `continue`. `MAX_SALT_TRIES` is deleted rather than left as a constant governing
   nothing.
2. **A repeated salt now gets the Portal's own error**, checked on the deterministic splitter address
   before anything is deployed, instead of OpenZeppelin's bare `Errors.FailedDeployment` from inside
   `cloneDeterministic`.

| test | asserts |
|---|---|
| `test_F4_secondLaunchOnTheSameSaltIsRefusedWithThePortalsOwnError` | `LaunchGriefed`, not `FailedDeployment` |
| `test_F4b_theViewRefusesAConsumedSaltInsteadOfSkippingPastIt` | the view refuses instead of skipping |
| `test_F4c_theViewAndTheLaunchAgreeOnConsumedAndFreshSalts` | **the property**: both refuse a consumed salt, both answer a fresh one, same address |
| `test_F4_control_aSecondLaunchOnAFRESHSaltStillSucceeds` | the Portal is not simply unusable after one launch |

**A measured consequence, reported rather than hidden:** a caller scanning salts for a property must
now handle the refusal. Three test helpers were changed to `try`/`catch`, and a front end doing the
same scan will need the same. That is the cost of the view and the launch agreeing.

Mutants **MP8** (splitter pre-check removed) and **MP9** (occupancy refusal turned back into the old
skip) each turn the matching test red.

### F-6 (INFO) — `HookSaltInvalid` is reachable now, and it fires

`_hookInitCode` is `internal virtual` — **measured at +0 runtime bytes**, because nothing overrides
it in production and the call is still resolved at compile time. A test harness overrides it with the
init code of `NoSelfCheckHook`, a hook with no constructor self-assertion, which deploys happily at an
address with the wrong bits. `test_H5` then asserts the exact revert, **with the produced address and
mask as arguments**.

The check was kept rather than deleted because its natspec's reason is real — it catches a hook whose
constructor no longer performs its own check — and a declared error nothing can raise is a claim
about behaviour rather than behaviour. `test_H5_control_anOnTargetSaltPassesTheMaskCheck` proves the
Portal is refusing the **salt** and not the substituted hook.

### F-7 (LOW) — verbatim including comments, and the third function is now fuzzed

The seventeen dropped lines on `_sqrtPriceX96FromFdv` and the two on `_liquidityForWholeSupply` are
restored from `ArgusV4Portal`. **Verified rather than eyeballed:** each function is extracted from
both files and compared, whitespace-normalised, *including* comments:

```
_liquidityForWholeSupply     VERBATIM INCLUDING COMMENTS: True
_sqrtPriceX96FromFdv         VERBATIM INCLUDING COMMENTS: True
_alignToSpacing              VERBATIM INCLUDING COMMENTS: True
```

The first run of that comparison said `False` for `_sqrtPriceX96FromFdv` — one line short, the
`// casting to 'uint160' is safe…` note above the lint pragma. H-4's claim is true now; it was not
before, and it was not true after the first attempt to make it true either.

**The differential now covers all three.** `testFuzz_M4b_bothPortalsPriceEverySupplyAndFdvIdentically`
drives both Portals' `launch` over swept `supply` and `startFdvUsdc6`, which is the only route to a
function that is `private` in both contracts and takes a `Built memory` whose type differs between
them. **The run count is 12 and that is a real limit, stated rather than hidden:** each run mines a
hook salt and performs two real launches against a forked Arc, so the default 512 would make one test
dominate the suite. Twelve points beat one; they are not a sweep.

🔴 **AND ITS RESOLUTION IS ONE TICK, WHICH THE MUTATION HARNESS ESTABLISHED RATHER THAN REVIEW.**
`MP13` was first written as `sqrtPriceX96 + 1` and came back **WEAK — the fuzz stayed green.** It is
correct that it stayed green: the differential compares the opening **tick**, and one tick is a
factor of `1.0001**0.5` in `sqrtPriceX96` — at this fixture's magnitudes roughly `5e24` raw units, so
a `+1` perturbation sits about twenty-four orders of magnitude below anything the comparison can
see. **A sub-tick divergence between the two copies would not be caught by this test, and cannot be,
because a tick is all `launch` exposes.** `MP13` now perturbs the `Q128` shift — `<< 32` to `<< 31`,
the exact class the seventeen restored comment lines warn about — and the fuzz goes red. The limit is
inherited from `test_M4`, which compares the same quantity, and it is stated here because it was not
stated before.

### F-9 (LOW) — the mining ceiling, corrected in the spike document

`SPIKE_V4_TAX_HOOK.md` §6 said *"worst case across 20 runs was 57,198 tries"*. The paragraph makes
exactly the right argument about the **mean** and then leaves the **maximum** to be misread, and it
has been. A correction block is added in place, labelled as a correction, and the log line is
annotated where it is printed.

**Independently measured here, reproducing the audit exactly** (`test_G1`, n = 48, a fresh miner per
sample over varying creator, salt and `taxBps`): **min 72, mean 18,630, max 114,482**, 3 of 48 over
50,000 tries.

**The arithmetic is sharper than the sample.** For a geometric variable with `p = 2**-14`:

- `P(X > 57,198) = 3.05%` — a front end capping there **abandons about one launch in thirty-three**;
- the **expected** maximum of 20 draws is `(ln 20 + γ)/-ln(1-p) ≈ 58,537` — so **57,198 is not an
  unlucky outlier, it is almost exactly the typical maximum of twenty draws.** Reading it as a worst
  case reads a mid-point as an upper bound;
- for a 1-in-10,000 miss rate the ceiling is `ln(1e-4)/ln(1-p) = 150,898` — **about 151,000 tries**,
  still tens of milliseconds.

The correction also records what does *not* change: the cost is independent of which permissions are
wanted (all fourteen flags compared with `!=`), so §6's numbers, measured against `0x00CC`, apply to
the shipped hook's `0x2044`; and the failure mode at any ceiling is honest, because there is no
fallback anywhere.

### F-10 (MEDIUM) — 3 of 18 refusals exercised, now 16 shown to fire

**The count is of refusals SHOWN TO FIRE, and the distinction is not pedantry.** A grep for each
error name across the test tree returns **17 of 18** — because `test_J2` names `SeedFailed` in an
assertion that the revert it sees is *not* that error. Counted that way, a refusal nothing can raise
scores the same as one that has been red. The three columns are therefore kept apart: **16 shown to
fire, 1 (`SeedFailed`) asserted not to fire, 1 (`NotSingleSided`) not referenced at all.**

| refusal | before | now |
|---|---|---|
| `TaxTooHigh`, `InvalidAllocation`, `HookDeployFailed` | ✅ | ✅ |
| `InvalidConfig` | ✗ | ✅ F-1/F-2/F-3/F-5 |
| `PositionNotDelivered` | ✗ | ✅ `test_H1` |
| `PositionPoolMismatch` | ✗ | ✅ `test_H2` (wrong hook) **and** `test_H2b` (wrong token) |
| `PositionRangeMismatch` | ✗ | ✅ `test_H3` |
| `PositionLiquidityMismatch` | ✗ | ✅ `test_H4` |
| `HookSaltInvalid` | ✗ | ✅ `test_H5` |
| `LaunchGriefed` | ✗ | ✅ `test_F4` |
| `SupplyTooLarge` | ✗ | ✅ `test_I1` + a control pinning the bound at exactly `int128.max` |
| `PriceOutOfRange` | ✗ | ✅ `test_I2` |
| `TickRangeInvalid` | ✗ | ✅ `test_I3` |
| `LiquidityOverflow` | ✗ | ✅ `test_I4` |
| `SupplyNotAnchored` | ✗ | ✅ `test_I6` |
| `PoolMispriced` | ✗ | ✅ `test_J1` |
| `SeedFailed` | ✗ | ✗ — **measured shadowed**, `test_J2` |
| `NotSingleSided` | ✗ | ✗ — **derived unreachable**, below |

**The four position checks are the ones the audit named**, and they are driven from a `Built` that a
real launch produced, with exactly **one field perturbed**, against a control
(`test_H0_control_theRealPositionPassesEveryCheck`) that runs first and passes unperturbed.
`PositionPoolMismatch` is perturbed **twice** — once on the hook and once on the token — because it is
the only assertion anywhere that the position landed behind *this launch's* hook, and a check that
only ever saw one of its inputs move is half-measured. Mutants **MP10**, **MP11** and **MP12** delete
three of the four and turn the matching tests red while the control holds.

#### 🔴 `TickRangeInvalid` was nearly reported as unreachable, and the search was the defect

A sweep of 120 supplies × 180 FDVs × both orientations, run against this contract's own integer
arithmetic, put the **highest reachable aligned tick at 887,000 — exactly 200 short of
`MAX_USABLE_TICK`** — and produced a tidy, wrong conclusion: *"bounded away by `SupplyTooLarge` and
the ratio guard."*

**The grid was too coarse.** It carried mantissas 1/2/3/5/7/9 only, and the band that reaches the
boundary is about **1.4% wide in FDV**. Re-derived properly, the first FDV whose aligned tick reaches
887,200 at `supply = 1` is `334,600,000,000,000,011,050,620,075,186,302,484,480`, from a raw tick of
887,104.3 that rounds **up** into the refusal. Confirmed on chain. `LiquidityOverflow` sits in the
same neighbourhood and was found the same way.

*"I searched and found nothing" is a statement about the search.* Both inputs are recorded in the
tests so the derivation does not have to be repeated.

#### The two that remain, measured rather than asserted

- **`SeedFailed` is shadowed by Uniswap's own settlement.** The reachable branch needs a token that
  reports success while moving less than it was told to. `test_J2` builds one (delivers 90%) and
  measures what actually happens: v4 settles by measuring its **own** balance change, so the short
  delivery leaves the currency delta unpaid and `modifyLiquidities` reverts first. The test asserts
  the launch is refused **and that the refusal is not `SeedFailed`** — so if that ever changes, the
  test says so. The zero-liquidity branch was swept over the same grid and reached zero times.
- **`NotSingleSided` needs a substituted PositionManager.** It fires when the mint consumes quote,
  which the range makes impossible: the position is entirely on one side of spot by construction.
  Reaching it means mocking `nextTokenId`, `modifyLiquidities`, `ownerOf`,
  `getPoolAndPositionInfo` and `getPositionLiquidity` — at which point `_verifyPosition` is measuring
  the mock rather than the Portal's relationship to Arc. **Not attempted, and that is a judgement,
  not an oversight.**

`PoolMispriced` was reachable and is now covered: `test_J1` uses a one-function PoolManager that
returns a tick one off the one it was asked for, with a StateView pointing at it so the constructor's
cross-check is *satisfied* rather than evaded. The launch dies inside `_openPool`, before any position
exists, so nothing downstream is measured against a mock — and
`test_J1_control_zeroSkewPassesTheTickCheck` proves an **agreeing** mock is not called mispriced.

### I-1 — the shared build directory

Both independent audits found it. The mutation harness now sets `FOUNDRY_OUT=out-mutants` and
`FOUNDRY_CACHE_PATH=cache-mutants`, both gitignored, so a killed run cannot leave an artifact where
the ordinary suite reads one.

**The window described accurately, which is narrower than the framing this round was handed.** It is
real — a killed run leaves an artifact that `git status`, the source and a diff all call clean — and
it is **bounded and self-healing**: foundry keys its cache on source *content hash*, so the next
compile of that file rewrites the artifact. It is not true that "only a failing test dissents":
**`forge build` dissents.** The one tool here that reads `out/` without compiling is the ordering
census, and it runs `forge build --ast --force` first, so it was never exposed. **Nothing was ever
measured wrong because of this.** It is fixed because it is two lines, not because it blocked
anything.

---

## 4. WHAT I DID NOT FIX

1. **`NotSingleSided` and `SeedFailed` remain unexercised** — 16 of 18, not 18 of 18. Reasoning above.
2. **`ArgusV4TaxHook.sol:510`** claims *"the splitter has no `receive()`"* when it has had one since
   `7dbed1b` — a wrong reason in a comment on a frozen contract. **Recorded for the close round**, as
   instructed, where the hash can be re-verified. The hook is byte-identical here (`sha256`
   `246bc14b…`, and `git diff --exit-code` clean).
3. **I-3 — `make verify` is narrower than its name (§4.3).** `verify: census test`, and `test` excludes
   `test/fork/*`, so `make verify` exit 0 says nothing about the money path: every launch, swap and
   distribution on this line is a fork test. Widening it changes what "verify" means for ten
   contracts and three lines, including the frozen ones behind PR #9. **That is a repo-wide decision,
   not this round's**, and the reproduce block below names the commands the target does not run.
4. **F-8's structural warning.** The Portal is at 87.8% because it embeds the hook. Nothing here
   changes that, and no change to this Portal can — a smaller hook is the only lever.
5. **The audit's §9 list of what it did not measure** is not re-opened: no Arc-gas measurement, no
   multi-position or long-run behaviour, nothing about `ark-web`.

---

## 5. AUDIT AND BRIEF CLAIMS THIS ROUND REFUTED, WITH THE MEASUREMENT

| claim | source | measurement |
|---|---|---|
| "Every fix below ADDS bytes … if the fixes do not fit, STOP" | this round's brief | **Three of the four blockers cost 0 runtime bytes.** Constructor code is not runtime code. Net +198 B, headroom 3,006 B |
| "the Portal … sits at 86.3% of EIP-170" | audit F-8 | 86.3% at `7dbed1b`; **87.0% at `3ab6929`** before this round, +172 B from the value-model rework |
| the splitter's no-tracker reason is `DIVIDEND_ASSET_MISMATCH` | audit F-1, out of scope | superseded at `3ab6929` — it is `REASON_NO_REWARD_TRACKER` |
| "only a failing test dissents" (shared `out/`) | this round's brief, quoting the earlier framing | **`forge build` dissents** — foundry keys on content hash; the census forces `--force` and was never exposed |
| `TickRangeInvalid` is bounded away by `SupplyTooLarge` | **my own first conclusion** | false — the grid was too coarse; it is reachable and is now tested |

---

## 6. MY OWN INSTRUMENT DEFECTS, ALL CAUGHT BY CONTROLS

The rework round caught six of its ten instrument defects in tests it had just written. This round
caught four, and none of them by review.

1. **`vm.expectRevert` bound to the wrong call.** The audit's `_portalWith` helper deploys three
   contracts of its own before the Portal, and `expectRevert` binds to the **next** call — so every
   constructor-refusal test failed with *"next call did not revert as expected"* **while the
   constructor was refusing correctly**. Six tests, all green-looking logic, all measuring nothing.
   Fixed by splitting `_impls()` from `_newPortal()` so the expectation binds to the Portal alone.
2. **A mock whose dishonesty was invisible to the clone that used it.** `DishonestTokenImpl` carried
   its mode in **storage** with a setter. The Portal *clones* `tokenImpl`, and a clone gets fresh
   storage, so the mode read back as 0 and the mock launched honestly — reported as *"next call did
   not revert as expected"*, which reads exactly like `SupplyNotAnchored` being unreachable. **The
   tell was that the control passed identically.** The mode is now an `immutable`, which lives in the
   implementation's runtime code — the same property `ArgusV4LaunchToken` records for `quoteAsset` and
   the same property F-3's cross-check depends on.
3. **An assertion about state that no longer existed.** `test_H5_control` ended with
   `assertGt(predicted.code.length, 0)` after a launch that reverts — the CREATE2 is rolled back with
   everything else. It read `0 <= 0`. Removed rather than weakened, with the reason in the test.
4. **The verbatim comparison was wrong on its first pass** — one line short on
   `_sqrtPriceX96FromFdv`. Had it been run once and believed, F-7 would have been reported closed
   while it was not.

### 6.1 🔴 THREE OF MY OWN ELEVEN NEW MUTANTS CAME BACK WEAK, AND EACH WAS A REAL DEFECT

The first full run scored **39/42**. Every one of the three was a defect in *this round's own new
work*, and none was found by reading it.

- **`MP4` — two checks sharing one selector, exactly the class this file already documents.**
  Removing the `quoteAsset` pin left `test_F3` and `test_F3b` **green**, because both build
  `tokenImpl` on USDC while pointing the Portal at a wrong asset — so the *second* F-3 check, the
  `tokenImpl` cross-check, caught them, and the two checks both revert `InvalidConfig` so nothing
  could tell which fired. `MP2` on this same line documents precisely this hazard for the allocation
  checks. **Neither test needed the pin, and both would have shipped as its proof.** Closed by
  `test_F3d`, where both sides name the impostor so the cross-check agrees and only the pin can
  refuse.
- **`MP9` — a `mustPass` that had no business passing.** `test_F4c` asserts the view and the launch
  *agree*; restoring the old skip breaks exactly that, so it belongs in `mustFail`. Listing it as
  `mustPass` asserted the opposite of the property the test is named for.
- **`MP13` — a mutation below the instrument's resolution**, described above.

**These three are the reason the harness exists.** A remediation that added eleven guards and eleven
mutants, and reported 42/42 without looking, would have shipped one guard whose only proof did not
need it.

### 6.2 A gap in an instrument that is otherwise good

Stopping the mutation harness with a hard
kill left the **frozen** `ArgusV4TaxHook.sol` mutated on disk with a `.mutbak` beside it.
`prove-restore-safety.sh` proves restoration under an uncaught exception, SIGINT and `process.exit` —
**it does not, and cannot, cover SIGKILL.** The file was restored from its own backup and verified
byte-identical (`sha256 246bc14b…`, matching the prover's own pristine hash, and `git diff
--exit-code` clean). Recorded because the next person to kill that harness will not know to check.

---

## 7. THE TEN FROZEN CONTRACTS ARE UNTOUCHED — MEASURED, WITH A FIRING CONTROL

A separate `git worktree` at `origin/arc-chain` (`637207a`), with its own `out/` and `cache/`, built
independently. **Creation bytecode, deployed bytecode and the solc metadata object** compared for all
ten:

```
contract                   creation   deployed   metadata
ArgusDividendTracker           SAME       SAME       SAME
ArgusFeeLocker                 SAME       SAME       SAME
ArgusPortal                    SAME       SAME       SAME
ArgusTaxProcessor              SAME       SAME       SAME
ArgusTaxToken                  SAME       SAME       SAME
ArgusV4FeeLocker               SAME       SAME       SAME
ArgusV4LaunchConfig            SAME       SAME       SAME
ArgusV4LaunchToken             SAME       SAME       SAME
ArgusV4Portal                  SAME       SAME       SAME
ArgusV4RewardTracker           SAME       SAME       SAME

ALL TEN IDENTICAL across creation, deployed and metadata
```

**Positive control.** Appending one comment line to `ArgusV4Portal.sol` in the baseline worktree and
rebuilding moved that contract to `DIFFERENT` on **all three** artifacts while the other nine stayed
`SAME`; the comparison exited non-zero. The control was reverted, the worktree rebuilt, and all ten
returned to `SAME`. **The ten identicals are therefore a measurement and not an assertion.**

`ArgusV4TaxHook.sol` (frozen this round for its own audit at `df5ddbb`) and
`ArgusV4HookedSplitter.sol` / `ArgusV4HookedLocker.sol` (under independent audit against `3ab6929`)
were not modified: `git diff` against `HEAD~1` touches `src/ArgusV4HookedPortal.sol` and nothing else
under `src/`.

---

## 8. GATE

| | baseline `3ab6929` | now | |
|---|---|---|---|
| unit | 576 / 0 | **576 / 0** | unchanged |
| fork | 462 / 0 | **516 / 0** | +54 |
| census | 0 violations, exit 0 | **0 violations, exit 0** | pins 14 / 41 unchanged |
| mutants | 31 / 31 | **42 / 42** | +11 for the new guards; **39/42 on the first run** — §6.1 |
| restore-safety | 3 / 3, control fires | **3 / 3, control fires** | |
| `make verify` | exit 0 | **exit 0** | |
| Portal runtime | 21,372 B (87.0%) | **21,570 B (87.8%)** | +198 B, headroom 3,006 |
| refusals shown to FIRE | 3 / 18 | **16 / 18** | 1 asserted *not* to fire, 1 unreferenced |

### ⚠️ THE FORK SUITE IS RPC-DEPENDENT, AND ONE RUN IN FIVE HERE WAS NOT GREEN

Measured on the committed tree, `930c4da`, with no code changing between runs: **five runs, four at
516 / 0, and one reporting 7 failed with only 495 of 516 tests RUNNING AT ALL.** Twenty-one tests
never executing points at suites failing in `setUp` — i.e. failing to fork — rather than at
assertions failing.

**Reported rather than smoothed over, and reported at the level of confidence it deserves: the error
text was not captured on the one bad run, so "the public endpoint flaked" is the likeliest reading
and not a measured one.** What IS measured is that the same commit produced 516 / 0 on four
consecutive runs before and after it. A reviewer who sees a red fork run should re-run before
reading anything into it, and should not read a green one as proof the endpoint is reliable.

This is the same endpoint dependence the audit's §9 and `AUDIT_V4_HOOKED_PORTAL.md` §1 already sit
on, and it is not introduced by this round.

---

## 9. REPRODUCE

```
git checkout feat/v4-hooked-line
cd contracts-ark
export ARC_RPC_URL=https://rpc.arc-scan.org

make verify                                                    # census 0 violations, 576 unit, exit 0
forge test --match-path 'test/fork/*'                          # 516 passed
forge test --match-path 'test/fork/AuditV4HookedPortal.t.sol'  # the audit's file, remediated
forge test --match-contract AuditHookedPortalMiningTest -vv    # F-9's distribution, F-8's size
tools/hooked-line/prove-restore-safety.sh                      # BEFORE the mutants
node tools/hooked-line/prove-hooked-mutants.mjs                # 42/42, into out-mutants/
```

**Contract size:** read `deployedBytecode.object` for `ArgusV4HookedPortal` out of `out/` and compare
against 24,576.

**Byte-identity re-check:** `git worktree add <dir> origin/arc-chain`, copy `remappings.txt`, symlink
`lib/`, `forge build --skip 'test/**'`, then compare `bytecode.object`, `deployedBytecode.object` and
`metadata` for the ten pre-existing contracts between the two `out/` directories. **Perturb one
baseline source with a comment and confirm the comparison fires before believing it.**

---

*Remediated at `3ab6929` + the cherry-picked audit `74c6632`. `ArgusV4TaxHook`,
`ArgusV4HookedSplitter` and `ArgusV4HookedLocker` were not modified. Nothing was broadcast.*
