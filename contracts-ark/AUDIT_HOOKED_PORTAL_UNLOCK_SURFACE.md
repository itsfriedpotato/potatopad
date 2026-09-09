# C-7, AIMED AT THE PORTAL

**Subject:** `ArgusV4HookedPortal.unlockCallback` — the one entry point on the shipping
Portal a stranger can call directly, and the one whose refusal had never been shown to fail.

**Branch:** `audit/hooked-portal-unlock-surface`, off `origin/arc-chain` (`8cf43c3`).
**Date:** 2026-09-07. **Chain:** Arc mainnet 5042.
**Contract changes: NONE.** `git diff origin/arc-chain -- src/` is empty; this branch does
not move the Portal's EIP-170 headroom, which is **252 bytes (1.0%)** for the tree at
`daaa586`.

> 🔴 **THIS LINE READ "450 bytes (1.8%)" UNTIL 2026-09-08, AND 450 IS A REAL MEASUREMENT OF
> THE WRONG CONTRACT.** Three different Portals carry three different numbers, and the
> original line named none of them: the tree **252 B**, the LIVE Portal
> `0x7A17Ab0106C46C0be30623F3EB7F299CC0058338` **374 B**, and the superseded first deploy
> `0x056B278ebB887561249bb05315CEbbb1736CEadF` **450 B** — which `DEPLOYED.md:190` had
> already marked *"IS NOT THE LIVE PORTAL"*. All three re-measured 2026-09-08 (`forge build
> --sizes`, and `cast code` against Arc mainnet for the two deployed ones). Every headroom
> figure in this repository should name its subject; this one did not, so it aged into a
> false statement about a contract nobody had looked at.

---

## 0. THE HEADLINE, AND IT IS WORSE THAN THE BRIEF ASSUMED

The brief said the hooked Portal's `unlockCallback` guard has a test but no mutant.
Measured on `origin/arc-chain` before anything was written, by deleting each half of

```solidity
if (msg.sender != address(poolManager) || !_reentrancyGuardEntered()) {
    revert UnexpectedCallback();
}
```

and running the entire tree:

| mutation | 579 unit | 885 fork | verdict |
|---|---|---|---|
| `msg.sender == poolManager` half deleted | **579 passed** | **885 passed** | **SURVIVED EVERYTHING** |
| `_reentrancyGuardEntered()` half deleted | 579 passed | 884 passed, **1 failed** | killed by one FORK test |

**The sender half was tested by nothing, on either side.** It did not lack a mutant; it
lacked a test. Both of the Portal's existing callback tests
(`test_D2_aStrangerCannotCallUnlockCallback`, `test_D2_control_evenThePoolManagerIsRefused-
OutsideALaunch`) call in with **neither** condition holding — a cell both halves refuse —
so neither half was ever exercised alone.

Two further facts about the one kill that did exist:

1. **It does not run in `make verify`.** `verify: anchors census test`, and `test` is
   `forge test --no-match-path 'test/fork/*'`. The killer is a fork test. **Under the
   command the Makefile tells a reviewer to run, both halves survived.**
2. **It was borrowed from the venue.** It fails on `0x54e3ca0d` = `ManagerLocked()` —
   Arc's real PoolManager refusing a swap outside a lock — not on the Portal refusing a
   caller. The guard's own refusal was never the thing under test.

---

## 1. WHAT SHIPPED

| file | status | runs in `make verify` |
|---|---|---|
| `test/unit/HookedPortalUnlockSurface.t.sol` | new, 13 tests | **yes** |
| `test/fork/AuditHookedPortalUnlockRoute.t.sol` | new, 7 tests | no (fork, by necessity) |
| `tools/v4-portal/prove-hooked-portal-surface.mjs` | new, 7 cases | no (on demand) |
| `tools/v4-portal/mutate-hooked-devbuy.mjs` | +3 mutants (M31h/M32h/M33h) | anchors only |

Suite totals: unit **579 → 592**, fork **885 → 892**. All green.
Mutant anchors **157 → 160**, `node tools/hooked-line/prove-mutant-anchors.mjs`
reports *all 160 anchors occur exactly once*, and its `--self-test` fires on rot,
ambiguity and CRLF.

---

## 2. ITEM 4 FIRST, BECAUSE IT DECIDED THE SHAPE OF ITEMS 1–3

> *`test/fork/ArgusV4HookedSurface.t.sol` is a FORK test and `make verify` runs
> `--no-match-path 'test/fork/*'`. Decide whether your new Portal pin should be a unit
> test, and say why either way.*

**Checked, and confirmed: the hook's own 19-signature C-7 pin does not run in `make verify`.**
So does its behavioural probe, and so does every existing test of the Portal's callback guard.

**The new Portal pin is a UNIT test.** Three reasons, in order of weight:

1. **The measurement in §0 says the fork lane is where guards go to rot here.** The one
   surviving kill lived in the fork lane and was invisible to the reviewer's command. Putting
   the Portal's pin in the same lane would reproduce the exact defect being fixed.
2. **Nothing in the pin needs a chain.** The surface pin reads `methodIdentifiers` from the
   compiled artifact. The guard tests need a Portal, a PoolManager and a reentrancy flag —
   all of which a double and `vm.store` supply. The precedent already exists in this repo:
   `test/unit/RemediateExternalSurface.t.sol` pins three contracts' surfaces this way and
   runs in `verify` today.
3. **It is 170 ms.** The fork suite is 83 s and needs an endpoint that rate-limits.

**What genuinely could not be a unit test, and is therefore a fork test:** item 3's hunt.
Condition (c) is a claim about *reachability on a real chain* — a real v4 PoolManager, a real
mined hook, a real price ceiling producing real change. A double asked "is there a route?"
answers about the double.

**Verified rather than assumed:** `make census` runs `forge build --ast --force --skip
'test/**'`, which removes the test artifacts the surface pin reads. Running that build and
then the suite: all 13 still pass, because `forge test` rebuilds them. The pin is safe in
`verify`'s ordering.

---

## 3. ITEM 1 — THE C-7-SHAPED INSTRUMENT

### 3.1 The surface pin — `HookedPortalSurfacePin`, 4 tests

`ArgusV4HookedPortal` exposed **31 signatures** when this was written and exposes **32** at
`daaa586`, pinned by set-equality in both directions
(the hook's C-1 does count + membership; this reuses the stronger `_diff` comparator from
`RemediateExternalSurface`, which names the function that appeared or vanished).
`test_HP0` is the in-run positive control: the comparator is shown to see an addition and a
removal before three green pins are believed.

**The property the guard's safety actually rests on is named in `test_HP2`:**

> `launch` is the ONLY `nonReentrant` function, so it is the only way the flag
> `unlockCallback` reads can ever be set.

It is measured as an arithmetic fact about the ABI rather than as a grep: a `nonReentrant`
function is necessarily non-`view` and non-`pure`, so pinning **state-changing signatures at
exactly two** (`launch`, payable; `unlockCallback`, nonpayable) bounds the `nonReentrant`
count at two as well. **A third state-changing function fails this test whatever it is called
and whatever modifier it carries.** That is the brief's "a second `nonReentrant` function that
could reach `unlock` would go red nowhere", closed.

It also asserts **no `receive()` and no `fallback()`** — the other half of the splitter's
shape. Measured: the Portal has neither.

`test_HP3` pins the forbidden names (`swap(`, `swapFor`, `modifyLiquidit`, `donate`, `rescue`,
`withdraw`, `sweep`, `Owner`) with the same matcher shown finding one on a leaky double.
`test_HP12` pins the probe's two hardcoded v4 selectors against their signatures — a filter is
only as good as its constants, and a mistyped one is invisible: the sweep simply stops matching
and reports a clean absence.

### 3.2 The reach probe — `HookedPortalPoolManagerReach`, 3 tests

> **`test_HP9`: with no launch in flight, no entry point on `ArgusV4HookedPortal` reaches the
> PoolManager as a swapper or an LP — from any caller.**

All 32 selectors × 5 calldata shapes × 3 senders (31 when written), with
`vm.startStateDiffRecording()` so
accesses **inside reverted frames** are counted. Only `unlock`/`swap`/`modifyLiquidity`/
`donate` count; `sync`/`settle`/`take`/`initialize` are settlement, which C-7's own text
classifies as legitimate.

Two controls, and the first is stronger than C-7's own:

- **`test_HP10`** — the same probe, the same *real* Portal, the same selector, with the flag
  set and the PoolManager as caller, **does** record a `swap`. C-7's control uses a synthetic
  `SelfSwappingHook`; this one shows the probe seeing a positive **on the subject itself**,
  which also proves the selector filter against a real call rather than against arithmetic.
- **`test_HP11`** — `LeakyPortal`, the real Portal's shape plus one ordinary-looking
  permissionless function reaching `poolManager.unlock`. The sweep must find it.

### 3.3 The guard, with each half separated — `HookedPortalCallbackGuard`, 5 tests

The four cells of (sender × window) are enumerated. The two that matter are the off-diagonal
ones, and neither had ever been driven:

| | flag CLEAR | flag ENTERED |
|---|---|---|
| **stranger** | `HP8` — refused (the only cell that existed) | **`HP5` — refused** ← had no test anywhere |
| **poolManager** | **`HP6` — refused** ← only a fork test | `HP7` — **NOT** refused (control) |

The flag is set with `vm.store` at OpenZeppelin 5.x's ERC-7201 namespaced slot, **derived in
the test rather than pasted**. `launches` is slot 0 on this contract, which is exactly the
mistake the derivation avoids.

**`test_HP4` is the control that makes the other four mean anything.** If the slot were wrong,
`vm.store` would write a dead word, the flag would stay clear, and `HP5` would pass *because
the second condition refused it* — reporting a working sender check that had never been
exercised. So the slot is falsified before it is used: with the word written, `launch()` must
refuse for the reentrancy reason **and no other**, and without it must refuse for a different
reason. `prove-hooked-portal-surface.mjs` case S7 mistypes the slot and requires this to go red.

---

## 4. ITEM 2 — THE MISSING MUTANTS

Added to `tools/v4-portal/mutate-hooked-devbuy.mjs`, which gained a `PORTAL` target constant.
**Both halves separately, because a mutant that proves one lets the other rot** — which is not
a hypothesis, it is §0's measured history. `mutate.mjs`'s M32 note says exactly this and then
does not do it; the frozen Portal has only the sender half (M30).

```
M31h-hooked-callback-sender-check         KILLED by test_HP5_aStrangerIsRefusedWITHTheGuardENTERED +1 more
M32h-hooked-callback-reentrancy-flag      KILLED by test_HP6_thePoolManagerIsRefusedWITHTheGuardCLEAR +3 more
M33h-hooked-portal-second-unlock-entry-point KILLED by test_HP9_nothingOnThePortalReachesThePoolManagerOutOfWindow +7 more
```

**M33h is not a deleted guard — it is an added door**, and it is the one the guard cannot
defend against. It inserts a second `nonReentrant` entry point that reaches
`poolManager.unlock`; both halves of the guard hold throughout, and the *conjunction* that
makes them safe is what breaks. No deletion mutant can express that.

Anchor check, as required:

```
$ node tools/hooked-line/prove-mutant-anchors.mjs
    77 anchors  tools/hooked-line/mutants.json
    36 anchors  tools/v4-portal/mutate.mjs
     9 anchors  tools/v4-portal/mutate-hooked-devbuy.mjs      (was 6)
    38 anchors  tools/v4-hooked-deploy/mutants.json
   160 anchors  TOTAL, across 4 manifests
all 160 anchors occur exactly once.
```

The full manifest still kills all nine (the six pre-existing LIB/HOOK mutants are unchanged).

### 4.1 A green test is worth nothing here, so the tests are proven red

`tools/v4-portal/prove-hooked-portal-surface.mjs` — 7 cases, **7/7**, tree verified
byte-identical after each. Each requires named tests RED *with a named message* and named
controls GREEN in the same run.

| | mutation | must go red |
|---|---|---|
| S1 | sender half deleted | HP5 |
| S2 | flag half deleted | HP6, HP9 |
| S3 | whole guard deleted | HP5, HP6, HP8, HP9 |
| S4 | **a second `nonReentrant` entry point reaching `unlock`** | HP1, HP2, HP3, HP9 |
| S5 | a `fallback()` added | HP2 |
| S6 | **the probe's selector filter blinded** | HP10, HP11 |
| S7 | **the ERC-7201 guard slot mistyped** | HP4, HP7, HP10 |

S6 and S7 falsify the **instrument**, not the code.

---

## 5. THREE INSTRUMENT DEFECTS THIS RUN FOUND IN ITS OWN NEW WORK

Reported rather than quietly patched, because they are the finding.

**(1) The sweep could not drive `unlockCallback` at all, and stayed GREEN against a Portal
whose guard had been DELETED ENTIRELY.** `unlockCallback` takes a `bytes`, so its calldata is
an offset, a length, then the payload. The first four calldata shapes are raw words: fed to
`unlockCallback` they are read as an offset into hyperspace and the call dies in the decoder
**before the guard**. The sweep could never have reached the PoolManager however the guard was
written. Caught by prover case S3. Fixed by a fifth shape, `abi.encode(payload)`.

**(2) The adversarial suite's first draft compared two numbers that could not differ.** Every
test in it asserts "this number did not move", which is worth nothing if the number *cannot*
move. The obvious offer size was 50,000e18 — large enough to leave change, and change is what
hands the attacker control at the refund. **Measured: at that size the buy is bounded by the
PRICE CEILING rather than by the offer, so `tokensOut` is identical for 25,000e18 and
12,500e18.** Halving the money changed nothing. `test_R3_control` said so and went red. Every
equality in that file would have passed on a Portal that really did spend a donation.
Fixed by moving to the offer-bound regime (10e18, measured by `test_D4_control` as nowhere near
the ceiling) and sourcing the refund from **sub-grid dust** (7 wei, which cannot be spent
through the 6dp view) instead of from an oversized offer.

**(3) `receive()` cannot be planted as a mutant, and that is a real if incidental barrier.**
Adding `receive() external payable {}` to the Portal does not compile — Solidity then refuses
every existing `ArgusV4HookedPortal(addr)` cast in the tree:
`Explicit type conversion not allowed from non-payable "address" to "contract
ArgusV4HookedPortal", which has a payable fallback function` (2 sites). Case S5 therefore
plants a non-payable `fallback()`, which fires the same assertion in one file. **This is a
compile-time nuisance, not a security property — do not treat it as one.**

All three are the same class this engagement keeps finding: a positive control catching a
defect in the *instrument* rather than in the code.

---

## 6. ITEM 3 — THE ADVERSARIAL HUNT FOR THE THIRD-PARTY ROUTE

`test/fork/AuditHookedPortalUnlockRoute.t.sol`, 7 tests, all green, on Arc mainnet.

### 6.1 Where third-party code actually runs inside a launch — enumerated from the source

While `launch()` holds the reentrancy flag, the Portal hands control to:

| callee | attacker-controlled? |
|---|---|
| token / locker / splitter clones, the hook | **no** — Portal-deployed from its own creation code |
| PoolManager, PositionManager, Permit2 | no — protocol |
| `IERC20(token).safeTransfer(msg.sender, tokensOut)` | no callback (the token is Portal-deployed) |
| **`msg.sender.call{value: refund}("")`** | **YES — arbitrary code, in-window** |

**There is exactly one, and it is the creator's refund callback.** So "a stranger, in-window"
is not a cheatcode fiction: the launch produces it.

### 6.2 The attack, driven

`ReenteringCreator` calls `portal.unlockCallback(payload)` from its `receive()`, with a payload
naming a pool of its own choosing. Result:

- **`test_R1`** — refused, and refused **by the guard**, by selector (`UnexpectedCallback`).
  The control comes first and asserts `fired()`: a test of a refusal that never happened is a
  test of nothing.
- **`test_R1_control`** — the launch completes around it, so R1 is not satisfied by a
  transaction that failed for an unrelated reason.
- **`test_R2`** — **the paired arm.** Armed and disarmed, the same launch produces the same
  `tokensOut` and the same spend. *This is the assertion the splitter's bug would have failed:*
  there nothing reverted and no accounting was wrong; the only witness was that the same crank,
  run two ways, bought different amounts.

### 6.3 The splitter's own shape, tried on the Portal

The Portal has no `receive` and no `fallback` (pinned in `HP2`), but on Arc the quote **is** the
gas token seen through `0x3600`, so a balance can still be put there by force-feed. The question
is whether anything *spends* it.

- **`test_R3`** — a Portal force-fed 5,000e18 before a launch produces identical `tokensOut`
  and identical spend to one that was not, and still holds the donation afterwards.
  (`test_D2_aForceFedPortalStillLaunches` already shows the launch *survives* a force-feed. It
  does not show the donation is *unspendable*, which is the splitter's actual defect — there the
  launch survived too, and the donation was quietly converted into token at the exempt price.)
- **`test_R3_control`** — **the control that matters, and the one that fired.** The same
  comparison is shown to see a difference when the money genuinely changes (10e18 vs 5e18).

**Two independent bounds, read from the source and consistent with the measurement:** the swap
is exact-input at `-offered6`, so it cannot spend more than the creator's `msg.value`; and
`launch` re-checks `address(this).balance >= quoteFloorNative18` after the refund, where the
floor was taken as `balance - msg.value` before anything was spent.

### 6.4 Condition (a), measured rather than read

- **`test_R4`** — a `taxBps = 900` launch's own opening buy **does** pay the creator's tax
  (`rate = taxBps` sits above the `sender != portal && sender != splitter` branch). Measured at
  the splitter, not off the hook's event: a test that trusts the subject's report measures the
  report.
- **`test_R4_control`** — a `taxBps = 0` launch pays exactly zero there, so R4 is reading the
  creator's tax and not some other token the splitter happens to hold.

### 6.5 Verdict on condition (c)

**Negative — no third-party route to `poolManager.swap` through the Portal was found — and the
instrument is shown able to see a positive** in four independent ways: `HP10` (a real in-window
swap on the real Portal), `HP11` (a leaky Portal), `R3_control` (the money comparison seeing a
genuine change), `R4_control` (the tax measurement reading zero when it should).

**The bound is a CONJUNCTION, and that is the standing risk.** It holds because
(a) the exemption is partial, (b) the guard needs both conditions, (c) `launch` is the only
`nonReentrant` function. Each is now asserted by name — (a) by `R4`, (b) by `HP5`/`HP6`/`HP7`
and M31h/M32h, (c) by `HP2`/`HP9` and M33h. **Before this branch, none of the three was.**

---

## 7. 🔴 PRE-EXISTING BLOCKER: `make verify` IS ALREADY RED ON `origin/arc-chain`

**Not mine.** Reproduced with all four of my files removed and `mutate-hooked-devbuy.mjs`
stashed, on a clean tip:

```
INSTRUMENT REACHED 152 PATHS AND COULD NOT EXAMINE 42 OF THEM, EXPECTED 41.
make: *** [census] Error 2
```

Attributed by running the census in a worktree at `3ab6929`, the commit that set the pin:
**41 of 142 there, exit 0.** Ten paths were added since; one of them is unexamined.

**The 42nd path is `ArgusV4Portal.launch` via `_devBuy`.** `src/ArgusV4Portal.sol` had zero
occurrences of `_devBuy` at `3ab6929` and has five at HEAD (+409 lines) — the dev buy landing on
the **frozen** v4 Portal — and `--expect-untested` was never raised from 41. `ArgusPortal.sol`
(the v3 line, which also has a `_devBuy`) is unchanged over the same range and was already in
the 41.

**Consequence for this work:** `verify: anchors census test` — make stops at `census`, so the
new unit suite does not run under `make verify` **today**, for a reason unrelated to it. It runs
under `make test`.

**I have deliberately not bumped the pin.** The Makefile's own comment says *"A path that used to
be examined is not any more, or a new unexamined path was added — look at it before updating the
number"*; the number's entire purpose is to force a person to look, and absorbing someone else's
change into it silently is the failure it exists to prevent. I have looked, and the fix is one
line — but it is a ruling on the frozen Portal's dev-buy refund path, which is not mine to make:

```make
node tools/remediate-v4-token/ordering-census.mjs --expect-contracts 14 --expect-untested 42
```

`TOTAL VIOLATIONS: 0` throughout, before and after.

---

## 8. LIMITS, STATED

- **`launch` reaching the PoolManager is not asserted by the unit sweep.** It is swept and
  contributes zero, because it cannot pass its own argument checks on synthetic calldata. The
  claim `HP9` makes is about the *other thirty-one*. That `launch` legitimately reaches the
  PoolManager is exercised by the fork suites.
- **`AnsweringPoolManager` is not a v4 simulator.** It keeps no pool, no price and no curve. It
  exists so the in-window arm of each paired control can *complete*; nothing about pricing is
  claimed from it.
- **The reach probe is bounded by its calldata shapes.** Five shapes × three senders is a sweep,
  not a proof. A function reachable only under a shape not in the list would be missed —
  which is why `HP2`'s arithmetic bound on the state-changing surface is the load-bearing
  assertion and the sweep is corroboration.
- **The 9,900 bps figure is the hook's `MAX_RATE_BPS` clamp**, cited from
  `ArgusV4TaxHook.afterSwap`, not independently re-measured here.
- **`test_R3` bounds donation of the quote asset only.** Arc's quote is the gas token, so
  force-feed and donation are the same act; a *different* asset sent to the Portal is not
  covered, and there is no function on the Portal that would move one.
- **No mainnet transaction was sent.** Everything is `vm.createSelectFork` against
  `rpc.arc-scan.org` at the suite's existing pin.

---

## 9. RE-VERIFICATION AT `daaa586`, 2026-09-08 — AND THE PROVER HAD GONE BLIND

This report was written against `8cf43c3`. `arc-chain` has since taken **104 commits**, and
`src/ArgusV4HookedPortal.sol` — the subject — moved **386 lines** over that range. So the
question was not whether the report still reads well, it was whether the instruments it
shipped still measure anything.

**The branch itself is empty.** `audit/hooked-portal-unlock-surface` was merged into
`arc-chain` at `2836c19` on 2026-09-07; `git log origin/arc-chain..HEAD` is empty and
rebasing fast-forwards to `daaa586` with zero commits of its own. Everything below was
re-run on `arc-chain`'s own tip, not on a branch.

### 9.1 What still holds

| | at `8cf43c3` | at `daaa586` | |
|---|---|---|---|
| anchors, all 4 manifests | 160, each once | **173, each once** | ✅ |
| unit suite | 592 | **603**, 0 failed | ✅ |
| `HookedPortalUnlockSurface.t.sol` | 13 | **13**, 0 failed | ✅ |
| `AuditHookedPortalUnlockRoute.t.sol` | 7 | **7**, 0 failed | ✅ |
| M31h | KILLED by `test_HP5…` +1 | **KILLED by `test_HP5…` +1** | ✅ |
| M32h | KILLED by `test_HP6…` +3 | **KILLED by `test_HP6…` +3** | ✅ |
| M33h | KILLED by `test_HP9…` +7 | **KILLED by `test_HP9…` +7** | ✅ |

All three mutants go red at the new tip, killed by the same named tests, each now behind the
pre-control the harness gained after this branch landed. The four positive controls —
`HP10`, `HP11`, `R3_control`, `R4_control` — all fire.

### 9.2 🔴 What did NOT hold: `prove-hooked-portal-surface.mjs` scored 5/7

**S4 and S5 both reported `did NOT go red: test_HP2_exactlyTwoOfTheThirtyOneCanChangeState`.**

The surface grew from 31 signatures to 32 downstream of this branch. The pin tracked it —
`test_HP2` was renamed `…OfTheThirtyOne…` → `…OfTheThirtyTwo…` at
`test/unit/HookedPortalUnlockSurface.t.sol:350`, and `HP1`'s set-equality was updated with it.
**The prover was not.** It went on naming a test that no longer exists, at lines 157 and 182.

**The test never stopped detecting. The program that proves it detects went blind.** Measured:
correcting the two names and re-running gives **7/7**, with `HP2` red under both S4 and S5 and
every `mustSay` string present. Nothing about the Portal, the guard or the suite had changed.

**Why this matters more than a typo.** §8 of this report names `HP2` as *the load-bearing
assertion* — the arithmetic bound on the state-changing surface, of which the sweep is only
corroboration. S4 is the case that plants the exact defect the brief was written about, a
second `nonReentrant` entry point reaching `unlock`. For an unknown window, the repository
could not demonstrate that its load-bearing assertion fires against the defect it exists for.

**The rot direction was the safe one, and that is luck rather than design.** `red(t)` and
`green(t)` are both regexes over the run output, so a name that matches nothing is neither red
nor green and lands in `missingRed`/`missingGreen` either way — loudly. But the message it
prints, *"did NOT go red"*, is indistinguishable from a genuine regression in the code, which
is the more alarming reading and cost time here. **The prover cannot tell "the test ran and
stayed green" from "no such test".**

### 9.2.1 The gap that let it happen, closed

`prove-mutant-anchors.mjs` exists precisely because mutation anchors rot, and it distinguishes
zero occurrences from more than one. **Nothing guarded the test NAMES in
`prove-hooked-portal-surface.mjs`** — and `make anchors`, which passed 173/173 here, cannot be
extended to cover them, because these are test names in a JS array rather than anchors in a
source file.

Added: before any mutation is applied, every name in every `mustFail`/`mustPass` is required to
exist among the `test_*` functions declared in the suite. A name that does not resolve exits 3
with its own message — *"This is NOT a red test. It is a prover that cannot see the test it
names"* — which is the sentence that was missing this morning.

**Proven rather than asserted, because a guard that cannot fire is worth nothing here:**

| control | result |
|---|---|
| `--self-test` deletes `test_HP9…` from the declared set | fires, exit 3, names all **6** sites |
| the **real** historical rot re-introduced (`…ThirtyTwo…` → `…ThirtyOne…`) | fires, exit 3, names `S4.mustFail` and `S5.mustFail` |
| committed tree | `13 tests declared in the suite; every mustFail/mustPass name resolves.` → **7/7** |

The second row is the one that matters: the guard is shown catching the specific defect that
actually occurred, in under a second, without compiling anything.

### 9.3 Stale figures corrected in this report

- **EIP-170 headroom, §header** — read 450 B, which is the *superseded* Portal `0x056B278e`.
  Tree at `daaa586` is **252 B**, live Portal `0x7A17Ab01` is **374 B**. See the banner there.
- **Surface size, §3.1 / §3.2 / §8** — read 31 signatures; it is **32** at `daaa586`.

### 9.4 Unchanged and still open

§7 reports `make verify` red on the untested-paths pin at *"42 paths, expected 41"*. **That
specific failure is gone and a different one has replaced it.** The Makefile at `daaa586` reads
`--expect-contracts 14 --expect-libraries 7 --expect-untested 43` and `verify` gained a `keeper`
target. Re-run 2026-09-08:

```
INSTRUMENT SAW 8 LIBRARIES, EXPECTED 7. A library under src/ was added or removed, or an
artifact lost its AST. ... refusing to report a clean run.
  saw: ArgusConstants, ArgusErrors, ArgusUnits, ArgusV4Curve, ArgusV4DevBuy,
       ArgusV4Liquidity, ArgusV4HookFlags, TickMath
make: *** [census] Error 2
```

**`src/libraries/ArgusV4Curve.sol` was added by `e5ab247`, after `af9fa26` set
`--expect-libraries 7`, and the pin was never raised.** `make verify` is therefore still red at
the tip, still for a reason unrelated to this work, and now on the *third* pin rather than the
second. Attribution is definitional rather than argued: the only files this pass changed are
this report and `tools/v4-portal/prove-hooked-portal-surface.mjs`, neither of which is under
`src/` and neither of which census reads.

**The pin is again deliberately not bumped, for §7's reason** — the number exists to force a
person to look at what was added, and absorbing someone else's library into it silently is the
failure it was built to prevent. It is a one-word change (`7` → `8`) belonging to whoever
landed `ArgusV4Curve`.
