# What a stale reward config costs on Arc 5042

> 🔴 **CORRECTION 2026-09-07 - THE COOLED FIGURES BELOW DO NOT REPRODUCE, AND THE RIG IS NOT THE
> PROBLEM.** Re-run at this commit, against the same pin, under forge 1.5.1-stable (`b0a9dd9`), the
> rig prints a surcharge of **29,519** and not the **37,919** recorded here - at 2, 50 and 200 holders
> and at both pins, so `test_Z1` and `test_M3` still hold, just at the other value. Every arm moves:
> the w2w pair is 10,097 / 39,616 here against 15,697 / 53,616 below, and `test_M2`'s worst case is
> 38,458 against 41,258. The `test_C1` control - a funded tracker costs **85,517** more - reproduces
> **exactly**.
>
> **The instrument is sound and nothing in it needs changing.** Every assertion in
> `test/fork/MeasureStaleConfigCost.t.sol` is relational or loosely bounded, it passes on both
> binaries, and its self-checks still pass. What does not reproduce is this document's **prose**, which
> quotes digits from readings taken through `vm.cool`. A second, independent fixture
> (`AuditHookedPortalStrandedCostTest`, no code in common with this rig) agrees with it **to the gas on
> whichever binary measures them both**: 37,919 there, 29,519 here. The surcharge is therefore a real
> property of `ArgusV4LaunchToken._update`; the integer it takes is a property of the toolchain as
> well. See `ARGUS_V4_PORTAL_CEILING_EVIDENCE.md` §1.3 and `STRANDED_SINCE_GAS_CORRECTION.md` §2.
> Figures below are left standing rather than replaced.


**Branch** `measure/stale-config-cost`, cut from `origin/arc-chain` at `21da575`.
**Chain** Arc mainnet 5042, forked at blocks 19,370,000 and 19,120,000.
**Date** 2026-09-06.
**Nothing was broadcast, on any network.** No file under `src/` was changed.

Everything below is a number this round produced. Where a figure was handed to
this round rather than measured by it, it is labelled and its source named.

---

## 0. THE ANSWER, IN ONE PARAGRAPH, FOR SOMEONE WHO WILL NOT READ THE REST

A creator who once turned rewards on and never turned them off launches a second
token that silently gets a rewards contract, and **nothing ever puts money in it.**
Every transfer of that token then costs about **twice** what it should — a
wallet-to-wallet transfer goes from 37,365 gas to 75,285, a buy or a sell from
37,365 to 67,623 — and at the fee Arc was actually charging on the day this was
measured, twice the gas is **an extra $0.00076** on a transfer and **$0.00061** on a
trade. A token doing a thousand transfers a day accumulates about **$280 a year**
of it, paid not by the creator and not by the pad but by every holder, a fraction of
a cent at a time. **That is a rounding error, and it is not the reason to care.**
The reason to care is that the token then tells everyone it has a rewards
programme: `rewardTracker()` returns a live address, `rewardMode()` says `QUOTE`,
the tracker publishes what asset it pays in and to what precision, and it emits a
share-update event on every single transfer forever — while nothing has ever been
deposited and every holder is owed nothing. **And there is no setter anywhere on the
token that can switch any of it off**, so a token launched this way carries both the
advertisement and the tax for the rest of its life. That last fact settles the
recommendation, because it splits the problem in two. **Ship the front-end fix: it
is the right fix for the gas, the money at stake does not justify touching a frozen
audited contract, and it closes the case completely for every launch that has not
happened yet.** Then decide separately, as a product question and not an
engineering one, whether the pad is willing to have live tokens whose own on-chain
answers say they pay rewards that will never arrive — because **no interface change
reaches the ones already out there.** Today that exposure is bounded by something
that is true and is not a defence: nothing on this line funds *any* reward tracker,
so a correctly configured launch is in the same position. **The day something does,
correct launches start paying and stale ones do not, and the difference becomes
visible to holders.** That is when the second question has to have an answer.

---

## 1. THE STATE BEING MEASURED, AND THAT IT IS REAL

`ArgusV4LaunchConfig` stores a reward mode per creator and it persists. Its own
natspec says so and calls the persistence deliberate:

> A config PERSISTS: a creator who launches twice and changes nothing gets the
> same reward mode both times. That is deliberate — the alternative is a
> single-use config that silently reverts to defaults on a second launch, which is
> a worse surprise than a remembered choice.
> — `src/ArgusV4LaunchConfig.sol`

The frozen `ArgusV4Portal` carries no reward argument at all, so nothing on the
launch path can contradict the registry. `ArgusV4LaunchToken._wireRewards` reads
the mode, sees it is not `NONE`, and clones a tracker. From then on `_update`
calls `_trySetShare` on **both** parties of every transfer.

`test_S0_aStaleConfigSurvivesIntoALaterLaunch` drives this through the **real**
Portal on the fork: launch one writes `QUOTE`, then 180 days pass, then launch two
touches the registry not at all and comes back with its own live tracker and
`rewardMode() == QUOTE`. The same test carries its negative control — a third
launch after the creator rewrites the entry to `NONE` comes back with
`address(0)` — so "the tracker is non-zero" is a measurement and not a property of
every launch.

**The hooked line refuses the opposite case and only the opposite case.**
`ArgusV4HookedPortal` on `verify/v4-hooked-portal` reverts on

```solidity
if (p.dividendBps != 0 && IArgusV4LaunchTokenView(b.token).rewardTracker() == address(0))
    revert InvalidConfig();
```

`dividendBps == 0` with a tracker present passes that check untouched, because the
check does not look at it. Read from `git show verify/v4-hooked-portal:…`, not
from a description of it.

**One measurement covers both lines.** The three files that carry the whole of
this cost are byte-identical on `arc-chain` and on `verify/v4-hooked-portal`:

| file | sha256 of the blob, **identical on both refs** |
|---|---|
| `src/ArgusV4LaunchConfig.sol` | `a8f3e58b72b214f9…` |
| `src/ArgusV4LaunchToken.sol` | `ae168e3c50c77ce3…` |
| `src/ArgusV4RewardTracker.sol` | `5a55cd29e9d1a156…` |

Taken with `git show <ref>:contracts-ark/src/<file> | shasum -a 256` on each ref and
compared, so it is a comparison of the two branches' actual content rather than of
two descriptions of it.

`test_Z2_theCostBearingSourcesHashToTheRecordedValues` then pins the same three
files a second way — **keccak256 of the bytes on disk**, checked at run time against
constants recorded in the test — so any later edit to any of them turns this
document's cross-branch claim red instead of letting it expire quietly. The two hash
functions differ deliberately: the table above is what `git` can compare across
refs, and the test needs what Solidity can compute in-process.

---

## 2. HOW THE GAS WAS MEASURED, AND WHAT THE NUMBER IS NOT

Every arm runs through one function, `_measure`, which:

1. `vm.cool`s the token **and** the tracker — marking the accounts and all their
   storage slots cold, which is how a fresh transaction finds them;
2. re-warms **only the token account**, with an `EXTCODESIZE`, because a real
   transaction's `tx.to` is pre-warmed by EIP-2929 and its storage is not, and the
   tracker — which the transaction never names — is cold;
3. meters one `transfer` with a `gasleft()` delta.

**The figure is execution only.** It excludes the 21,000 intrinsic and the
calldata bytes. Those are identical in every arm, so including them would only
dilute the percentages; §5 adds them back where the question is what a user pays.

Three properties of the rig are asserted rather than assumed:

- `test_C3_theRigIsDeterministic` — the same measurement twice must return the
  **same integer**. It does.
- `test_Z1_gasDoesNotDependOnTheBlock` — the whole measurement re-run at a pin
  250,000 blocks earlier must give the identical delta. It does: 37,919 at both.
- `test_S1_theRigsTokenIsWiredLikeAPortalLaunch` — the clone-and-initialize
  shortcut the gas rig uses produces the same mode, payout asset, venue, decimals
  and dust filter as a token born through the real Portal.

One harness defect was found by its own failure and is recorded because it looked
exactly like a refuted premise: `p.launch(..., _salt(p))` spends the `vm.prank` on
the salt's `predictToken` call, because Solidity evaluates arguments first, so the
launch ran as the **test contract** and came back with no tracker. The symptom of a
broken rig was "the finding does not reproduce."

---

## 3. THE GAS TABLE

Arc 5042 at block 19,370,000. Same amounts, same participants, same block; the two
arms differ by the reward tracker and by nothing else.

| # | shape | no tracker | stale tracker | delta | delta as % of the no-tracker cost |
|---|---|---|---|---|---|
| 1 | buy — venue → holder, first touch | 32,797 | 80,155 | **+47,358** | +144.4% |
| 2 | buy — venue → established holder | 15,697 | 45,955 | **+30,258** | +192.8% |
| 3 | sell — holder → venue | 15,697 | 45,955 | **+30,258** | +192.8% |
| 4 | wallet→wallet, recipient first touch | 32,797 | 87,816 | **+55,019** | +167.8% |
| 5 | wallet→wallet, both established | 15,697 | 53,617 | **+37,920** | +241.6% |

### 3.1 Both legs — and the brief's "common case" is the uncommon one

`_update` calls `setShare` on `from` **and** on `to`, so a transfer between two
tracked holders pays twice. That is shape 5, and it is the most expensive row.

But **a buy and a sell each pay one working leg, not two**, and they are the shapes
a launchpad token actually sees. A v4 swap settles the ERC-20 out of or into the
PoolManager, and this token exempts the PoolManager, so one of the two `setShare`
calls hits `_excluded[user]` and returns before it does any accounting. The brief's
premise — "the common case is both" — is true for wallet-to-wallet transfers and
false for trades. Both numbers are in the table because the mix is a property of
the token, not of the code.

Rows 2 and 3 are identical to the gas. That is the exemption doing its work
symmetrically: which side is the venue does not change the arithmetic.

**Read the table as a per-hop price, not as a per-swap one.** Rows 2 and 3 model a
swap that settles the ERC-20 **directly** against the PoolManager, which is what
this repository's own swap fixtures do and what a v4 router's `SETTLE`/`TAKE` pair
does when it moves the token straight between the trader and the venue. A route
that takes custody in an intermediate contract performs *two* ERC-20 transfers
instead of one, and the first of them — trader to router, neither exempt — is a row
5, not a row 2. This round did **not** measure a swap through
`UniversalRouter`, so the honest statement is the invariant rather than a
per-swap total: **every hop between two non-exempt parties costs +37,920, every
hop with the venue on one side costs +30,258, and the number of hops is a property
of the route.**

### 3.2 What the legs decompose into

`test_M2_actualConsumptionAgainstTheCap` calls `setShare` directly, as the token,
so the legs can be priced separately from ERC-20's own `_update`:

| leg | gas |
|---|---|
| first-time holder (three cold slots) | **41,258** |
| established holder | **24,155** |
| excluded / below the dust filter — early out | **7,694** |

Those reconcile with the table, and the direction of the residual is the same in
both cases: **summing two direct measurements always OVERSTATES a two-leg
transfer**, because each direct measurement pays the cold tracker account and the
tracker's shared cold slots — `token`, `minimumShareBalance`, `accPerShareX128`,
`totalShares` — while inside a real transfer the second call pays none of them
again.

| shape | sum of its legs, measured separately | measured as one transfer | overstatement |
|---|---|---|---|
| 2 — one established leg + one early-out | 24,155 + 7,694 = 31,849 | 30,258 | 1,591 |
| 5 — two established legs | 24,155 × 2 = 48,310 | 37,920 | 10,390 |

The gap is larger for shape 5 because both of its legs reach the share accounting,
so the second one skips more already-warm state than an early-out leg does.

---

## 4. THE CONTROLS

**A zero from an instrument that cannot see a difference is not evidence.** Three
controls, each stating the verdict it must produce before it runs.

### Control 1 — a funded tracker. The brief's prediction was wrong, and the miss is useful.

The brief expected a funded tracker to cost the **same** as an unfundable one, on
the reasoning that the waste is in the sync and not in the payout. Measured, on the
same shape (wallet→wallet, both established):

| | gas |
|---|---|
| unfundable tracker | 53,613 |
| funded tracker | **139,130** |
| difference | **+85,517** |

It cannot be the same, and one branch is why. `_settle` returns on its first line
while `_debtX128[user] == accPerShareX128` — which, for a tracker nothing has ever
funded, is `0 == 0` for every holder forever. Fund it once and `accPerShareX128`
moves, so every settling leg additionally **writes** `_debtX128` and `pending`: two
cold `SSTORE`s per leg, four per transfer, which is ~88,400 gas at 22,100 each and
matches the 85,517 measured.

This is a better control than the one asked for, not a failed one. It shows the rig
separating two states it was not built to separate, and the direction is the useful
one: **the number in §3 is a floor.** Any tracker that anybody ever sends a dollar
to costs strictly more per transfer than the one measured here.

### Control 2 — three states the rig must rank

A transfer whose amounts leave both parties below `minimumShareBalance` still makes
both external calls; `setShare` computes `newShare == oldShare == 0` and returns
before the settle. So this isolates call overhead from share accounting:

| state | gas |
|---|---|
| no tracker at all | 15,694 |
| tracker, both legs early-out | 34,665 |
| tracker, both legs settle | 53,616 |

**Two swallowed `try`/`catch` calls that do nothing at all still cost 18,971 gas**
per transfer. An instrument that could not separate three states it was pointed at
could not be trusted to have separated two.

### Control 3 — repeatability

Two identical measurements return the identical integer.

---

## 5. WHAT IT COSTS IN MONEY

Arc's gas token **is** USDC, so a gas figure converts to dollars with one
multiplication and no price feed. `block.basefee` read from three headers spanning
420,000 blocks — 19,120,000, 19,370,000 and the live head 19,540,924 — is
**20,000,000,000 wei at all three**, i.e. a flat floor rather than a market
reading. Native is 18 decimals and the `0x3600` ERC-20 view is 6, so the scale is
`1e12` and one gas costs `20e9 / 1e12 = 0.02` micro-USDC, or **$0.00000002**.

A whole transaction is `21,000 + calldata + execution`. For
`transfer(address,uint256)` with an ordinary address the calldata is ≈668 gas.

| shape | total tx, no tracker | total tx, stale tracker | ratio | extra, in dollars |
|---|---|---|---|---|
| wallet→wallet, both established | 37,365 | **75,285** | **2.02×** | **$0.00076** |
| buy or sell | 37,365 | 67,623 | 1.81× | $0.00061 |
| wallet→wallet, recipient first touch | 54,465 | 109,484 | 2.01× | $0.00110 |

At 1,000 transfers a day a token accrues about **$277 a year** of pure waste; at
100 a day, about **$28**. Nobody pays that as a bill — **it is paid by holders, a
fraction of a cent at a time, and it is invisible to all of them.**

**These are floors, twice over.** They price the base fee only, so a real
transaction paying a priority tip pays proportionally more; and §4's control shows
that a tracker anybody ever funds costs more per transfer than this one. Both
scale the multiplier's *effect*, not the multiplier — the ratios in the table are
properties of the code and do not move with the fee.

---

## 6. HOLDER-COUNT SCALING: FLAT

`setShare` touches four storage slots and iterates over nothing, so flat is the
expected answer — which is exactly why it was measured rather than argued. The
steady-state shape, on one token, as the population grows around it:

| holders | stale tracker | no tracker | **delta** |
|---|---|---|---|
| 2 | 53,616 | 15,697 | **37,919** |
| 50 | 53,617 | 15,698 | **37,919** |
| 200 | 53,618 | 15,699 | **37,919** |

The delta is identical to the gas at all three sizes; `test_M3_holderCountScaling`
asserts the equality rather than eyeballing it. The 1–2 gas drift in the absolute
columns appears in the **no-tracker** arm too, so it is not the tracker, and it
cancels exactly.

**This is a per-transfer tax, not a per-holder one.** A token with 200,000 holders
pays the same 37,919 on a transfer as a token with two. Nothing gets worse as a
launch succeeds — and nothing gets better either.

---

## 7. COLD VERSUS WARM: EACH HOLDER PAYS THE BIG ONE ONCE

"Cold" here means the holder's share slot is being written from zero for the first
time — a 22,100-gas `SSTORE` — against a subsequent write to a non-zero slot at
5,000. Every slot is EIP-2929-cold at the start of any real transaction; `vm.cool`
guarantees that in every arm.

| | first touch | subsequent | the one-off premium |
|---|---|---|---|
| one leg (buy) | +47,358 | +30,258 | **+17,100** |
| two legs (wallet→wallet) | +55,019 | +37,920 | **+17,099** |
| `setShare` alone | 41,258 | 24,155 | +17,103 |

A token's holders each pay the cold one **exactly once**, on the transfer that first
makes them a holder — about **$0.00034** — and the warm one on every transfer
after. For a token that ever reaches 10,000 holders the entire one-time component is
about **$3.40 in total**, which is the least interesting number in this document
and is here so nobody has to wonder about it.

---

## 8. IS 120,000 A CAP THAT IS APPROACHED, OR A BUDGET BARELY TOUCHED?

**Barely touched.** `SHARE_SYNC_GAS` is 120,000 and the worst case measured against
it is **41,258 — 34.4% of the cap, with 2.9× headroom.** The ordinary case is
24,155, or 20.1%.

This matters to the decision, because the cap is the number in the brief and it is
**not** the number being spent. A reader who reasons "two legs at `SHARE_SYNC_GAS`"
gets 240,000 gas a transfer and a figure six times too large. The tax is real; it is
one sixth of the scariest available reading of it.

It also means the cap is not the thing to change. `SHARE_SYNC_GAS` is sized
correctly — the existing `test_G1_shareSyncGasClearsTheMeasuredWorstCase` already
holds it to its purpose — and lowering it would not save a wei, because gas
forwarded and not used is not charged.

---

## 9. GAS IS NOT THE WHOLE COST

A stale tracker is a real deployed contract with real state, and it says things.

### 9.1 The token's own view surface advertises a rewards programme

`test_N1_theViewSurfaceSaysThereAreRewards` reads the five things a front end, an
explorer or this repository's own `tools/keeper/lib/discover.mjs` would use to
decide whether a launch has rewards. **All five answer yes:**

| read | answer on a stale-config token |
|---|---|
| `token.rewardTracker()` | a real, live address |
| `token.rewardMode()` | `QUOTE` |
| `tracker.payoutAsset()` | `0x3600…` — Arc USDC |
| `tracker.payoutDecimals()` | `6` |
| `tracker.totalShares()` | the whole circulating supply |

The reads that tell the truth are the ones nobody puts on a launch card:
`totalDeposited() == 0`, `accPerShareX128() == 0`, and `withdrawableOf(holder) == 0`
for every holder. **The lie is not in any single value — every value is correct.
It is in which values a reader naturally consults.**

### 9.2 It emits an event stream that reads as a live programme

`RewardTrackerCreated(tracker, mode, payoutAsset)` fires on the launch, and that is
the event an indexer keys a launch's "has rewards" flag on. `ShareUpdated` then
fires **on every transfer, forever** — a heartbeat that makes the programme look
active. Neither event carries a field that could distinguish this tracker from a
funded one; that difference lives only in `totalDeposited`, which is a read nobody
makes because nothing suggests it is needed. `test_N2` drives both.

### 9.3 `distribute()` is callable, succeeds, and pays nobody

The permissionless keeper path does **not** revert, which is the problem — a revert
would be a signal. It returns `paidCount == 0`, having spent 43,419 gas on a batch
that was never going to pay anyone. The two entry points that *do* refuse are the
contrast: `claim()` reverts `NothingToClaim` and `syncDeposit()` reverts
`NothingDeposited`. **Only the batch path is silent.** `test_N3`.

**The keeper itself is not fooled, and that is worth saying rather than implying.**
`tools/keeper/lib/plan.mjs` reaches `pay.length == 0` and reports `act: false`,
`"no holder is owed anything"`, so it will not send a pointless transaction. What it
does still pay is the holder enumeration on every pass, per token, forever — and it
will keep reporting the launch as having a tracker, which to an operator reads as a
rewards programme.

### 9.4 There is no off switch, and that is what decides the recommendation

`test_N4_nothingCanTurnItOffAfterTheLaunch` enumerates the token's **entire**
external surface from the compiler's own `methodIdentifiers` — not from a list
somebody typed — and finds **20 entry points, of which exactly 4 change state:**
`approve`, `transfer`, `transferFrom`, and the one-shot `initialize`. There is no
setter for `rewardTracker`, none for `rewardMode`, and nothing on the tracker that
can make the token stop calling it.

So:

- **a front-end fix is complete for launches that have not happened yet;**
- **it reaches none of the tokens already launched, because nothing on chain can.**

The test is written so that a setter added later makes it go red and the finding is
re-examined, rather than the finding quietly expiring.

### 9.5 What the launch itself costs

`test_S2_launchGasWithAndWithoutTheStaleTracker`, frozen `ArgusV4Portal`, Arc 5042:

| | gas |
|---|---|
| `RewardMode.NONE` | 1,180,117 |
| stale `QUOTE` | **1,494,296** |
| one-off cost of cloning and initializing an unfundable tracker | **+314,179 (+26.6%)** |

Against Arc's 30,000,000-gas block limit a stale launch is **5.0% of a block**, so a
launch still fits with a wide margin. The one-off premium costs the creator
**$0.0063**, paid once.

**And that number is the argument for why the launch is not where the cost lives.**
314,179 gas is only **8.3 transfers' worth** of the steady-state tax, so a token
passes its entire launch premium after **nine wallet-to-wallet transfers** — and
then keeps paying, forever, with no way to stop. The one-off is a rounding error on
a rounding error; the recurring cost is the whole of the gas finding, and §9.1–9.4
are the whole of the rest.

---

## 10. THE RECOMMENDATION, STATED PLAINLY

**On the gas alone: wasteful, fix it in the UI.** The client's decision was made on
an unmeasured estimate and the measurement supports it. Roughly doubling the gas of
a transfer sounds severe and is not: on Arc it is six ten-thousandths of a cent a
transfer, a few hundred dollars a year for a token doing a thousand transfers a
day, spread across every holder so thinly that none of them can perceive it. That
does not justify changing a frozen, audited contract, and it does not justify a
3–4 window engineering programme. A front-end change that refuses to let a creator
launch while their stored reward mode disagrees with what the launch form says — or
that simply writes the registry entry on every launch — costs a fraction of that
and closes the case completely for every future launch.

**On the disclosure: not settled by a UI fix, and it is a product decision.** The
part the front end cannot reach is that a token launched this way tells the chain it
pays rewards. That is a statement about a live token made by the token itself, it
cannot be retracted, and the class of harm is a creator or a holder relying on it.
Today the exposure is bounded by a fact that is true and is not a defence:
**nothing on the v4 line funds any tracker at all**, so a *correctly* configured
`QUOTE` launch is in the same position as a stale one until something is built to
fund it. Re-measured here rather than taken from `tools/keeper/lib/plan.mjs`, which
also says it: grepping every contract under `src/` for a call to
`ArgusV4RewardTracker.deposit` or `.syncDeposit` returns **nothing** — the only two
functions any contract in this repository ever calls on a v4 tracker are
`initialize` (once, from the token) and `setShare` (from `_update`). The same grep
finds both of those, which is the control: it can see a call when one exists, so its
zero is a finding rather than a silence.

**The day a funding path ships, that changes: correct launches start paying and
stale ones do not, and the difference between them becomes visible to holders.** That is the moment the disclosure question becomes real, and it is a
decision about what the pad is willing to have live on chain, not an engineering
finding.

**What this round is not doing.** No contract change is proposed and none was made.
If the answer to §10's second paragraph is "no, we will not have tokens that
advertise rewards they cannot pay," the fix is in `ArgusV4LaunchToken` or in the
hooked Portal, both of which are frozen or under review elsewhere, and that is the
client's call.

---

## 11. THE THREE HOUSEKEEPING ITEMS

### 11.1 `-j 4` as the fork-test default — LANDED, AND JUSTIFIED BY A DIFFERENT MEASUREMENT THAN THE ONE HANDED OVER

**Landed** in `Makefile`'s `test-fork` target with the numbers below in a comment
beside it. There is nowhere else to land it: this repository has **no CI runner** —
`.github/` holds a `CODEOWNERS` and a pull-request template and nothing else, and
no workflow file exists outside vendored `lib/`.

The instruction was to reproduce the finding first, because a number about to be
pinned into a build should be the pinner's own. **The inherited finding did not
reproduce — and a different measurement justifies the flag anyway.** Both halves of
that are below, because a reader who is told only the second half will delete the
flag the first time they see the default run green, and a reader told only the first
half will delete the flag outright.

What was handed over: *"at foundry's default parallelism (10 here) three runs gave
495, 506 and 509 of 516 with 8, 11 and 2 failures; at `-j 1` and `-j 4` it is
516/516 with zero… `-j 4` is green AND the fastest configuration measured — 50 s
against 65–101 s for the default."*

What this tree measured, on `arc-chain`, macOS, 10 logical cores. The suite grew
from 446 to 463 fork tests during the round as this file's own tests were added, so
each row carries the count it actually ran:

| condition | runs | result | wall clock |
|---|---|---|---|
| warm RPC cache, default parallelism | 6 | **all green** — 446/446 ×3, then 461/461 ×3 | 15–28 s |
| warm RPC cache, `-j 4` | 3 | all green — 461/461 ×3 | 21–38 s |
| RPC cache bypassed, default parallelism | 1 | **218 rate-limit responses; 204 passed, 110 failed, and 147 of the 462 never ran at all** because their suite died in `setUp` | 615.6 s |
| RPC cache bypassed, `-j 4` | 2 | **9 rate-limit responses; 459 passed, 3 failed, all 462 ran** | 1,404.0 s |

The final warm `-j 4` run, on the delivered tree, is **463/463 in 36.6 s**.

So **on a warm cache** the default is not flaky (0 failures in 6 runs) and `-j 4` is
not faster — it is about 50% slower at the median. The inherited claim is refuted on
its own terms.

**But bypassing the cache reverses the verdict, and that is the finding.** Under the
condition that actually breaks this gate — a fresh clone, a new machine, a runner
with no `~/.foundry/cache/rpc/5042` — the two configurations are not close:

| | rate-limit responses | outcome | wall clock |
|---|---|---|---|
| default parallelism | 218 | 204 passed, **110 failed**, and **147 of the 462 never ran at all** because their suite died in `setUp` | 615.6 s |
| `-j 4` | 9 | **459 passed, 3 failed, all 462 ran** | 1,404.0 s |

**`-j 4` turns 110 failures into 3 and 68% coverage into 100%.** It costs 2.3× the
wall clock, and part of the default's speed advantage is that a third of its tests
never executed. All three `-j 4` failures were themselves 429s, in three different
suites — the failure mode is uniform, not a suite-specific bug.

**So the flag is justified, and neither for the reason it was handed over with nor
in the condition that was tested.** It does nothing on a warm cache and it is close
to the whole difference on a cold one. That is a materially better sentence to put
in a Makefile than "it fixes the flake", because it tells the next person *when* to
expect it to matter.

**The failure mode is the endpoint, not the harness.** It reproduces on demand with
`--no-storage-caching`, which forces every `SLOAD` to the network without touching
the shared cache other clones are using:

```
HTTP 429 ... {"reason":"edge_rate_limited","retry_after_seconds":1,"scope":"client"}
```

Cloudflare, on `rpc.arc-scan.org`, with `scope: client`. The brief's headline —
*"it is THE HARNESS, NOT THE ENDPOINT"* — is the opposite of what the endpoint
itself says, and `-j 4` helps precisely by asking the endpoint for less.

**One observation shows why `-j` cannot be the whole answer.** Midway through this
round a `-j 1` run of a single test file was rate-limited — because a *different*
`forge` process was consuming the client's rate budget at the time. `scope: client`
is per client, across processes; `-j` bounds concurrency inside one process and can
say nothing about a second one. **Two clones running fork tests at once will still
429 each other however this flag is set.**

**Stated limit.** The warm-cache rows are 6 and 3 runs; **the cold-cache rows are one
summary-bearing run each.** A second cold `-j 4` run produced 109 rate-limit
responses against this one's 9, so the *rate-limit count* varies a great deal
between runs even at fixed settings — it was stopped before printing a summary, so
its pass/fail is not known. The 110-versus-3 ranking rests on one run per
configuration and is reported as such.

### 11.2 `tools/lib/private-artifacts.mjs` on `arc-chain` — LANDED, PROVED 5/5

Both files brought over from `origin/audit/v4-tax-hook` **byte-identical** — checked
by hashing the blob on that ref against the file on disk, not by inspection:

- `contracts-ark/tools/lib/private-artifacts.mjs`
- `contracts-ark/tools/lib/prove-private-artifacts.mjs`

The prover runs green here on first try: **5/5, including the two controls that
matter** — that the refusal branch actually refuses when the private directory
resolves to the repo's own, and that the "repo `out/` untouched" fingerprint can
*see* a write, so its green is not vacuous.

Two changes were made **around** the files, neither to them:

**It is now exercised, not merely present.** `prove-private-artifacts.mjs` is wired
into `make prove`, first, ahead of the two census provers. A module that nothing
runs is a module whose green is a guess.

**`.gitignore` gained a pattern, not a list.** `out-*/` and `cache-*/`. The
directory names this module produces are `out-<stem>/` and `cache-<stem>/`, and the
existing `out/` and `cache/` rules do **not** match them — `out/` matches a
directory called `out` and nothing else. The reason for a pattern rather than the
enumerated list the audit branch used is measured rather than tidy: **`out-mutants/`
and `cache-mutants/` were already sitting untracked in this working tree** when the
line was written, residue from a harness on another branch that already used the
convention. An enumerated list has to be extended by whoever adds the next harness,
which is precisely the person who will not think of it.

Verified in both directions afterwards: `out-mutants` and `cache-mutants` are now
ignored, `out` and `cache` still are, and `tools/lib/private-artifacts.mjs` is not
— the last one matters because `/lib/` in this file is anchored. It was anchored on
2026-09-06 to stop it swallowing `tools/keeper/lib/`, and the same anchor is what
makes `tools/lib/` committable today; an unanchored `lib/` would have silently
dropped both files from `git add` without saying so.

**No harness on `arc-chain` adopts it yet.** That is deliberate and is the scope
that was asked for: the module is the substrate, and converting
`tools/v4-portal/mutate.mjs`, `tools/v4-token/mutate.mjs` or
`tools/audit-v4-token/mutate.sh` to use it changes what those harnesses do and is a
separate decision. **Note the adoption caveat carried in the module's own header and
not repeated by this round from memory: seven tests in this repo read artifacts with
`vm.readFile("out/…")` against a `fs_permissions` entry pinned to the literal
`./out`, so a harness adopting the isolation must compare a mutated run against a
pristine baseline taken in the same conditions rather than assert an absolute
"0 failed".**

### 11.3 A gas assertion — NOT ADDED, AND THE ARITHMETIC IS WHY

**First, a correction to the premise.** *"Nothing in the suite asserts gas"* is not
quite true. `test_G1_shareSyncGasClearsTheMeasuredWorstCase` asserts
`assertLt(oneSync, 120_000)`; `KeeperEconomics.t.sol:386` asserts a tracker costs
more than no tracker; `SpikeV4HookTake.t.sol:1257` asserts a plain token is cheaper
than a taxed one. What is absent is not a gas assertion but a **drift detector** —
and the distinction matters, because those three are the shape that works and a
drift detector is the shape that does not.

**Why a hard number with a tolerance is the wrong instrument here, from the brief's
own figures.** The incident cited is a hooked launch at 2,451,577 against 2,397,761
in an earlier report: **+53,816 total, of which +50,537 came from the value-model
rework — an intended change — and only +3,279 from the Portal remediation.** So:

- a tolerance tight enough to catch the +3,279 (0.14%) fires on the +50,537 too,
  and fires on every future intended change, which is a false alarm **by
  construction** — the gate cannot distinguish intent, and 94% of the observed drift
  was intended;
- a tolerance loose enough not to fire on the +50,537 (needs >2.2%) misses the
  +3,279 completely.

**No tolerance separates them.** A gate that cries wolf gets deleted, and the brief
says so; a gate that never fires is decoration. Both failure modes are reachable
from this data and neither is worth landing.

**What was added instead — assertions on the SHAPE, which survive refactoring and
fail on structure.** `test_M1_theGasTable` asserts that every shape costs more with
a tracker than without, and that a wallet-to-wallet transfer costs strictly more
than a buy or a sell — which is the claim *"`_update` syncs `from` AND `to`"*
expressed as a comparison rather than as a reading of the source. A refactor moves
both arms together and these stay green; a leg that disappears or appears makes them
red. `test_S2` does the same for a launch, with the one bound on a launch's gas that
is anchored to a consequence rather than to taste: **it must fit in Arc's
30,000,000-gas block.**

**What should watch the absolute numbers instead: a committed snapshot that shows up
in a diff.** Foundry ships it — `forge snapshot --check` and `forge snapshot --diff`,
both with a `--tolerance`. The right shape is a snapshot file in the repository, so
a launch moving from 2,397,761 to 2,451,577 appears as `+53,816` **in the pull
request diff**, where a human who knows whether the change was intended is already
looking. That converts drift from invisible into reviewed, without asking a machine
to judge intent. **Half of it was measured here rather than
asserted.** `forge snapshot --no-match-path 'test/fork/*'` run twice back to back
produces **547 entries, byte-identical between the two runs** — including the fuzz
suites, whose seed is deterministic. So the unit half of this suite is stable enough
to commit and to gate on today. **The fork half was not measured**, and that is the
reason this round did not land the file: a snapshot over `test/fork/*` is only as
reproducible as the RPC endpoint §11.1 has just finished describing as a rate
limiter, and establishing whether it is stable enough to gate
on is its own measurement, not a line in a Makefile. **The launch figure the brief
is worried about lives in the fork half**, so a unit-only snapshot would not have
caught the incident it cites — which is why this is a recommendation with a named
next step rather than a change.

---

## 12. WHAT WAS RUN, AND WHAT IS NOT COVERED

### 12.1 Gates, reproduced on this branch

| gate | before this round | after |
|---|---|---|
| `forge test --no-match-path 'test/fork/*'` | 548 passed, 0 failed, 37 suites | **548 passed, 0 failed, 37 suites** (no unit test was added) |
| `forge test --match-path 'test/fork/*' -j 4` | 446 passed, 0 failed, 88 suites | **463 passed, 0 failed, 93 suites** |
| `make census` | — | **TOTAL VIOLATIONS: 0**, 16 of 76 UNTESTED — both pins unmoved |
| `make verify` | — | **exit 0** |
| `make prove` | 7/7 + 12/12 | **5/5 + 7/7 + 12/12, exit 0** |
| `node tools/lib/prove-private-artifacts.mjs` | not present | **5/5** |
| `node tools/measure-stale-config/prove-shape-assertions.mjs` | not present | **4/4 mutants died where predicted, 3/3 restore checks** |

**The baselines this round was handed were for a different branch.** "unit 576,
fork 516" are `verify/v4-hooked-portal`'s numbers; `arc-chain` at `21da575` has
**548 unit and 446 fork**, because the hooked line — five commits — is not on it.
Both were re-measured here rather than assumed, which is the only reason the
discrepancy is in this document rather than in a claim.

### 12.2 Limits, stated

- **The gas figures exclude the 21,000 intrinsic and the calldata**, except in §5
  where they are added back explicitly with the calldata assumption named.
- **`_measure` warms the token account and leaves the tracker cold.** That is the
  warmth model of a real transaction, but it is a model: the rig calls `transfer`
  through a `CALL` from a test contract, where a real transaction dispatches into
  the token directly. The overhead is ~100 gas and it is identical in both arms, so
  it cancels in every delta and is a rounding error in every absolute.
- **The rig has a position-dependent jitter of up to 4 gas**, measured rather than
  assumed. `test_C4` takes four readings in the order QUOTE, IN_KIND, IN_KIND, QUOTE:
  the two IN_KIND readings agree exactly and the two QUOTE readings do not
  (53,613 and 53,617), so the pairing by mode dissolves and the pairing by position
  does not. **The reward mode does not change the per-transfer cost** — the tracker's
  P-1 holds — and the residual belongs to the caller's memory expansion. Four gas is
  0.01% of the smallest delta in §3 and changes no figure here, but it is the reason
  the relational assertions carry a margin (§13) and the reason §6's absolute columns
  drift by 1–2 gas in both arms.
- **One fee reading, at a floor.** 20 gwei at three headers 420,000 blocks apart
  looks like a fixed floor rather than a market, but this round did not establish
  that it is one. If Arc's fees ever rise, the multiplier in §3 is unchanged and
  every dollar figure in §5 scales with them.
- **Rows 2 and 3 model a swap that settles directly against the venue.** A route
  that takes custody in an intermediate contract performs more than one ERC-20
  transfer, and the extra hops are priced as row 5, not row 2. No swap through
  `UniversalRouter` was measured. §3.1 states the table as a per-hop price for this
  reason.
- **The measurement is of the token and the tracker, not of the hooked splitter** —
  but the one question that mattered was answered by reading it. §1 shows the three
  cost-bearing files are byte-identical across both lines, so the transfer numbers
  carry over unchanged. What could **not** be assumed is whether the hooked splitter
  misroutes or strands value when it finds a tracker at `dividendBps == 0`, so
  `ArgusV4HookedSplitter._weights` was read on `verify/v4-hooked-portal` (with
  `git show`, without touching the branch): **the whole tracker branch sits inside
  `if (div != 0)`, so at `dividendBps == 0` nothing is routed to the tracker at
  all.** It receives nothing, and no value is stranded or misdirected. **That
  matters to the verdict and it points the same way as everything else in this
  document: the defect is waste and disclosure, not loss.**
- **`src/` is unchanged in the delivered tree**, and the mutants in §13 were
  transient. See §13 for the restore evidence rather than taking that on trust;
  `git diff origin/arc-chain HEAD -- contracts-ark/src/` is empty.
- **An operational note, because it is the class this repository has been bitten by
  before.** A stale, empty `.git/index.lock` from 18:44 blocked the first `git add`
  of this round. It was **verified unowned before being removed** — `lsof` reported
  no holder, no `git` process was running in this clone, and the file was an hour
  old and zero bytes — and `git fsck --connectivity-only` was clean afterwards, with
  the index intact and `HEAD` unchanged. Removing it is what git's own error message
  instructs in exactly that state; it is recorded here because "I deleted a lock
  file" should never be an undisclosed step.

---

## 13. THE ASSERTIONS WERE SHOWN TO FAIL

A measurement's numbers speak for themselves, but this file also carries
assertions, and **an assertion nobody has ever seen fail is a claim about the code
that is really a claim about nothing.** So each one was driven red on purpose.

`tools/measure-stale-config/prove-shape-assertions.mjs` applies four transient
mutations to `src/ArgusV4LaunchToken.sol`, each **naming the test and the failure
message it must produce before it runs**, and treats a mutation that leaves the
suite green as a failure of the prover rather than as a curiosity.

| mutant | what it does | must go red | with |
|---|---|---|---|
| M1 | deletes the recipient leg from `_update` | `test_M1_theGasTable` | *"the second leg is missing"* (w2w vs a sell) |
| M2 | deletes the sender leg from `_update` | `test_M1_theGasTable` | *"w2w does not cost more than a buy"* |
| M3 | a stale config no longer clones a tracker | `test_S0` | *"launch 1 has no tracker"* |
| M4 | `RewardMode.NONE` clones a tracker too | `setUp` | *"the NONE arm cloned a tracker"* |

**Writing the prediction down first was not ceremony — it caught two of them.**
M2's obvious prediction is *"shape 3 shows no cost"*, and it is wrong: with the
sender leg gone a sell still makes the recipient call, which early-outs on the
exempt venue for ~9,000 gas, so `assertGt(s3, n3)` stays green. What actually
cannot stay green is the comparison against a **buy** — both shapes collapse to one
established-holder leg and their deltas become equal. And M4's obvious mutation,
letting `NONE` fall through, reverts the launch outright, because the tracker
**refuses** `initialize` with `RewardMode.NONE`; that would have proved only that
the tracker's own guard works. Promoting `NONE` to `QUOTE` instead produces the
state the control is actually guarding against. **Both are cases where a green
result would have looked like a passing test.**

**Result: 4/4 mutants died where predicted, 3/3 restore checks passed.** But the
first run did not look like that, and **what it found were two defects in this
round's own instruments, not in the contract.**

**Defect 1 — an assertion that could not fail.** M2 survived
`test_M1_theGasTable` entirely. The assertion was
`assertGt(s5 - n5, s2 - n2, …)`, and deleting a leg does not INVERT those two
quantities, it makes them EQUAL — both shapes collapse to one established-holder
leg. So the assertion passed on 1–4 gas of jitter, which `test_C4` had already
measured. **A bare `assertGt` between two quantities that a defect makes equal is a
dead instrument, and only the mutation found it.** Both relational assertions now
carry a margin: `assertGt(s5 - n5, (s3 - n3) + 3_000, …)`. **3,000 is chosen between
two measured quantities rather than by taste** — it is 750× the rig's 4-gas jitter
and sits 2.5× below the real margin of 7,662 — so it separates "a second leg is
there" from "it is not" without pinning what a leg costs.

The mutation was still caught, by `test_N2`'s `vm.expectEmit` on `ShareUpdated`,
which is an exact check and a stronger one. **That near-miss is the point: the test
named for the property let it through, and an unrelated test caught it.**

**Defect 2 — the prover itself had a check that a PASSING test satisfied.** It
scored `mustFail` with `output.includes(testName)`, and forge prints the test name
on its `[PASS]` lines too. So the prover reported `test:true` for a test that had
passed, and only reported M2 as a miss because the message did not match. Had the
message been a substring of anything else in the output, **a surviving mutant would
have been scored as killed.** The check now requires the name on a `[FAIL` line.

**Both are the same class as the two S120 mutants that passed with the footgun
restored, and both were found the same way: by a mutation, not by review.**

One interaction worth recording: **`test_Z2` goes red on all four mutants**, because
it pins the hash of `ArgusV4LaunchToken.sol` and every mutation changes that file.
That is the source pin working, but it means Z2 can never be the discriminator — the
prover names the test it expects and ignores the rest for exactly this reason.

### 13.1 Restore safety: two layers, and which one fired

**Layer 1, separate build paths.** Every `forge` call in the prover runs under the
`tools/lib/private-artifacts.mjs` landed in §11.2, so a mutant compiles into
`out-stale-mutants/` and never into the repo's `out/`. **This is the layer that
survives `SIGKILL`, because it is not a handler that has to run — it is where the
bytes go.** A trap cannot answer `SIGKILL`; a directory does not have to. The
prover asserts it held: `R3`, the repo's `out/` fingerprint, unchanged.

**Layer 2, the trap.** `finally` plus `SIGINT`/`SIGTERM`/`SIGHUP`/`uncaughtException`
handlers, each restoring from the backup and **printing which one fired**, so the
exit path is in the transcript rather than inferred.

**The backup is deliberately NOT gitignored.** If the process dies in a way neither
layer catches, the tree is left with a mutated source *and* a stray
`src/ArgusV4LaunchToken.sol.mutbak` beside it — two loud lines in `git status`
instead of one quiet one. Hiding the backup would make the failure quieter, which is
backwards.

Two independent restore checks, because they answer different questions: **R1**
hashes the file against its backup (did this script put it back?) and **R2** runs
`git diff --quiet -- src/` (did anything else move?).

**It is not wired into `make prove`,** and that is deliberate: `make prove` needs no
RPC today, and this prover runs fork tests. Run it by hand:

```
node tools/measure-stale-config/prove-shape-assertions.mjs
```
