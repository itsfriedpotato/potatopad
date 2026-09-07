# VERDICT: UNREACHABLE ON THE HOOKED LINE

**Scope of that sentence, on the same line as the sentence, because a headline
that outruns its body is the error that reaches the client:** it answers the
question that was asked — *can a launch's creator payout be pointed at a reward
tracker, so that `RewardMode.IN_KIND` destroys it?* — and it answers it for the
hooked Portal. It is **not** a claim that the hooked line cannot destroy a
creator share. Section 5 measures a different creator address that destroys it
permanently, reachable through `launch()` with no cheatcode at all, and that
finding stands on its own.

| question | line | verdict | evidence |
|---|---|---|---|
| creator can be a reward tracker | **hooked** | **NO** | §2, tests `A1`–`A4`, `B1`–`B3` |
| creator can be a reward tracker | **hookless** | **NO** | §4, tests `D1`–`D2` |
| creator share can be destroyed at all | **hooked** | **YES**, by a creator contract that cannot receive native | §5, tests `F1`–`F2` |
| KEEPER.md §9's own detector can see the trap | keeper | **NO** — it probes a selector the tracker does not have | §1.3, test `B3` |

**Nothing under `src/` was changed. No gate was written.** One new file:
`contracts-ark/test/fork/MeasureInKindStranding.t.sol`, 18 tests, fork pin
**19,370,000**, Arc mainnet 5042.

---

## 0. How to read this, and what the close round can take from it

1. **No gate is owed on the hooked line for the trap KEEPER.md §9 names.** The
   Portal derives the creator from `msg.sender` and a reward tracker cannot
   originate a call. That is measured twice — once through `launch()` (§2) and
   once off the tracker's compiled surface with a positive control (§3).
2. **A gate WOULD be owed if the Portal ever took a creator address.** That is
   still finding F-2's consequence and §6 prices it: **436 bytes** on the Portal
   (2,819 → 2,383 of headroom) or **466 bytes** on the splitter (8,629 → 8,163),
   measured by compiling the real source with and without it.
3. **The gate the close round would most plausibly want is not that one.** §5's
   loss is reachable today and a tracker-shaped predicate does not catch it. §6.4
   says what would.
4. **KEEPER.md §9.6's refusal is a dead instrument** and that is independent of
   everything else here. §1.3.

---

## 1. The mechanism, in my own words, and whether the document is right

### 1.1 What KEEPER.md §9 describes

`ArgusV4FeeLocker` — the **hookless** line's locker — splits each LP-fee harvest's
quote leg between two addresses fixed at `initialize`: `treasury` and `creator`.
It pays both by `to.call{value: …, gas: 100_000}("")`
(`src/ArgusV4FeeLocker.sol:577`, `PUSH_GAS_STIPEND` at `:237`), and that push
**never reverts** — a failure writes `claimableNative18[to]` and carries on
(`:574-584`). The only exit from that mapping is `claim()`, which pays
`msg.sender` and nobody else (`:648-657`).

`ArgusV4RewardTracker.receive()` refuses native unless the tracker's mode is
`QUOTE`: `if (mode != RewardMode.QUOTE) revert NativeNotThePayoutAsset();`
(`src/ArgusV4RewardTracker.sol:766-768`). Correctly — under `IN_KIND` the payout
asset is the launched token, so native arriving would raise a balance
`syncDeposit()` does not read and `_pay` cannot move.

Put those together and a locker whose `creator` is an `IN_KIND` tracker pushes,
is refused, parks — and the parked balance is addressed to a contract that has
no way to call `claim()`. `creator` is written once (`:388`) with no setter, no
owner, no upgrade path. **Every creator share of every harvest, forever.**

### 1.2 Is the document accurate? Yes, on the code — I checked each claim

| §9 claim | verified |
|---|---|
| 100,000-gas stipend on the creator push | ✅ `ArgusV4FeeLocker.sol:237`, `:577` |
| tracker `receive()` reverts at `:767` | ✅ exact line |
| `_push` never reverts, parks in `claimableNative18` | ✅ `:574-584` |
| `claim()` pays `msg.sender` and nobody else | ✅ `:648-657` |
| the tracker has **no** call path to `claim()` | ✅ and this is the load-bearing one — see below |
| `creator` written once at `:388`, no setter | ✅ |
| `ArgusV4Portal._deployParts` sets `creator = msg.sender` | ✅ `:621-622` |
| `V4LaunchParams` has no creator field | ✅ `:160-165` — four fields, no address |

**"No call path" re-derived rather than taken on trust.** `ArgusV4RewardTracker`
makes exactly **three** outbound calls: `token.staticcall(totalSupply())`
(`:444`), `payoutAsset.call(transferFrom(...))` (`:494`), and `_transfer`'s
`call(gas(), asset, 0, …)` (`:733`), whose `asset` is `payoutAsset` at **all
four** of its call sites (`:618`, `:638`, `:675`, `:792`). Both target addresses
are written once in `initialize` and have no setter. So a tracker's reachable
target set is exactly `{token, payoutAsset}`, and `ArgusV4LaunchToken:324` wires
both to the launch token or to the quote asset. Test `B1` asserts the tracker's
whole 35-function external surface against a hardcoded list, so adding a function
fails a test rather than depending on a reviewer noticing; `B1b` is that search's
positive control.

### 1.3 🔴 One thing in §9 is wrong, and it is the mitigation

§9.6 says the keeper reads `creator()` and, when that address has code, "probes
it for **`rewardMode()`** and `payoutAsset()` (two-sided, so an ordinary contract
is not misread as a tracker)". `tools/keeper/lib/plan.mjs:152` does exactly that,
with `SEL.rewardMode = sig4("rewardMode()")` (`lib/abi.mjs:235`).

**`ArgusV4RewardTracker` has no `rewardMode()`.** Read off the compiled
artifacts, not from memory:

```
ArgusV4RewardTracker : mode() = 0x295a5212, payoutAsset() = 0x3eac5251, NO rewardMode()
ArgusV4LaunchToken   : rewardMode() = 0x978c51a5, NO payoutAsset()
```

`rewardMode()` is a getter on the **token** (`ArgusV4LaunchToken.sol:183`); the
tracker's getter is `mode()` (`ArgusV4RewardTracker.sol:211`). The tracker has a
`receive()` and **no `fallback()`** (confirmed from the artifact's ABI: one
`constructor`, one `receive`, no fallback entry), so a call carrying an unknown
selector reverts. The two-sided test therefore fails on a **real** tracker and
the keeper takes the branch that does *not* refuse — `route: "contract",
strands: false`, *"is not a reward tracker"*.

`test_B3_theKeepersDocumentedProbeCannotSeeARealTracker` drives it on a real
`IN_KIND` tracker from a real launch, with both controls fired first
(`payoutAsset()` must answer on the tracker; `rewardMode()` must answer on the
token) so the `false` is a fact about the selector rather than about a dead
staticcall.

Second, smaller: §9.6's table lists "a tracker in `IN_KIND` **or `NONE`**" as the
refusal case, and `plan.mjs`'s `mode === 0` branch implements it. A tracker in
`NONE` cannot exist — `ArgusV4RewardTracker.initialize:342` reverts
`RewardsDisabled`. Vestigial, harmless, worth deleting with the fix.

**Reported, not fixed.** The keeper is on `remediate/arc-distribution-keeper`
(`21122fa`) and this round changes nothing outside its own test file. The fix is
one selector.

---

## 2. Is the state reachable through the hooked Portal's `launch()`?

**No. The Portal derives it; there is no input that reaches it.**

Driven through `launch()` and only through `launch()`. Section A of the test file
uses no cheatcode that places an address anywhere a real caller could not place
itself.

### 2.1 Who chooses the creator

`V4HookedLaunchParams` has nine fields (`ArgusV4HookedPortal.sol:32-49`): two
strings, a supply, an FDV, a tax and the four slider weights. **Not one of them
is an address.** The only write to the splitter's `creator` on this line is
`ArgusV4HookedSplitter.sol:563` (`creator = cfg.creator`), and the only
construction of `SplitterConfig` is `ArgusV4HookedPortal._initSplitter:752-771`:

```solidity
treasury: treasury,
creator: msg.sender,          // :763
poolFee: POOL_FEE,
```

`treasury` beside it is a constructor immutable (`:258`). There is no second
call site, no setter, and no re-initialize (`_initialized` is set in the
implementation's constructor, `:519-521`).

- `test_A1` — a real `IN_KIND` launch: `splitter.creator() == creator` (the
  caller), `splitter.rewardTracker() == token.rewardTracker()`, and the two are
  different addresses.
- `test_A2` — **`msg.sender`, not `tx.origin`.** A `ContractLauncher` calls
  `launch()` under `vm.prank(creator, creator)`; the splitter's creator is the
  *contract*. Without this, A1 is equally consistent with a Portal that used
  `tx.origin`, which would close the question for the wrong reason.

### 2.2 Why the address that is chosen can never be a tracker

A reward tracker would have to be `msg.sender` of `launch()`, i.e. originate a
CALL. It cannot:

- **Its surface has no arbitrary-call entry point.** 35 external functions, none
  taking a target beside calldata (`test_B1`, with `test_B1b` as the control
  showing the same search finds `exec(address,bytes)` when one exists).
- **Its three outbound calls all target stored addresses**, and both stored
  addresses are its own launch's currencies (`test_B2`, asserted on real
  launches in both modes: `IN_KIND` → `token() == payoutAsset() == the launch
  token`; `QUOTE` → `payoutAsset() == 0x3600`). Neither is a Portal.
- **A tracker's address cannot be an EOA.** It is `Clones.clone(trackerImpl)`
  from inside the token's `initialize` — a CREATE address, so nobody holds a key
  for it, and the launch's *own* tracker does not exist until midway through the
  very transaction whose `msg.sender` it would have to have been.

### 2.3 And the design removes the motive as well as the route

KEEPER.md §9.2 is explicit that pointing `creator` at the tracker is *"the
obvious fix somebody will reach for"* **because on the hookless line nothing
else funds a tracker at all.** On the hooked line the dividend bucket funds it by
construction, in the tracker's own payout asset:
`ArgusV4HookedSplitter._weights:737-748` routes the dividend weight to the quote
leg when `trackerPayoutAsset == quoteAsset` and to the **token** leg when
`trackerPayoutAsset == token`, and `_fundTracker:1237` delivers it as an ERC-20
`transfer` + `syncDeposit()` — never as a native push, so `receive()` is never
invoked and there is nothing to refuse.

- `test_A3` — one real crank under `IN_KIND`: the creator is paid in quote and
  parks nothing; the tracker's `totalDeposited` rises; **the tracker's native
  balance does not move.**
- `test_A4` — the control, same launch under `QUOTE`: the tracker's native
  balance *does* move. Without it, A3's "no native reached the tracker" would be
  equally consistent with a splitter that never sends native to a tracker at all.

**The hooked locker is not even a candidate.** `ArgusV4HookedLocker` has no
`creator`, no `claim`, no `claimableNative18` and no split — its own header says
so (`:109-113`) — and `_forward:437` sends the whole balance to the splitter as
an **ERC-20 transfer**, which on Arc runs no recipient code.

---

## 3. The positive control: the state built deliberately, and the loss measured

An instrument that cannot fail proves nothing, and this program has shipped
twelve of them. Section C of the test file **constructs** the state §2 says is
unreachable — with one `vm.prank`, which is exactly why it is not evidence of
reachability — and measures the money.

Nothing else is faked: a real Portal, a real pool, real swaps, a real harvest, a
real splitter, a real tracker. **The Portal itself does not refuse the tracker.**
That is the fact the close round needs: the trap is held shut by the tracker's
inability to originate a call, and by nothing in the Portal.

### 3.1 Hooked line — `IN_KIND` vs `QUOTE`, three harvests, side by side

An `IN_KIND` tracker from launch 1 becomes the caller of launch 2; the same is
done with a `QUOTE` tracker. Same slider `[creator 5000, burn 2500, dividend 0,
liquidity 2500]`, same trade sizes, same three cranks.

| harvest | `C1` `IN_KIND` — parked, unreachable (usdc6) | `C2` `QUOTE` — received, spendable (usdc6-equivalent) |
|---|---|---|
| 1 | 1,172,286 | 1,172,286 |
| 2 | 1,414,188 | 1,414,188 |
| 3 | 1,413,541 | 1,413,541 |
| **total** | **4,000,015** | **4,000,015** |
| **creator actually received** | **0** | **4,000,015** |

The two runs realise the *same pot to the wei*. That is not luck and it is not a
shared fixture: they are separate pools with different token addresses, but the
supply, the FDV, the tax, the slider and the trade sizes are identical and both
launches are forced to the same orientation (token as `currency0`), so the tick,
the fee accrual and the netting are the same arithmetic. It makes this an exact
comparison rather than a rough one. **The fraction of the creator bucket lost under
`IN_KIND` is 1.000.** `C2` also proves the delivered money is real: an
idempotent `syncDeposit()` accounts it and holder rewards rise.

`C1` additionally asserts the tracker's native balance never moved, and that
neither of its two reachable targets is the splitter — so no sequence of calls
made *by* the tracker can reach `claim()`.

### 3.2 Hookless line — the KEEPER.md §9 state exactly, built and measured

| | `C3` `IN_KIND` | `C4` `QUOTE` (control) |
|---|---|---|
| quote harvested | 399,999 usdc6 | 399,999 usdc6 |
| treasury received (30%) | 0.119999 | 0.119999 |
| creator (the tracker) received | **0** | **0.280000** |
| parked in `claimableNative18[tracker]` | **0.280000** | **0** |

Exact: `0.119999 + 0.280000 = 0.399999`. The treasury half arrives normally in
both, which is what makes the trap quiet — the locker keeps working, the token
keeps trading, one of the two recipients silently receives nothing.

### 3.3 🔴 The controls, stated, because a green suite is not evidence by itself

- **The `QUOTE` leg shows no loss in both lines** (`C2`, `C4`). If it had parked
  anything, the rig would be measuring something other than `IN_KIND` and the run
  would be void. `C2` asserts `claimableQuote6 == 0` and `C4` asserts
  `claimableNative18 == 0`, each with an explicit *"CONTROL FAILED … rig is
  void"* message.
- **The instrument can see the stranding.** `C1` and `C3` both assert
  `parked > 0` with an *"INSTRUMENT DEAD"* message, so a rig that harvested
  nothing fails rather than passing.
- **§2's negatives are live reads, not vacuous ones.** `A1` asserts
  `splitter.creator() != tracker`; `C1` asserts `splitter.creator() == tracker`
  and passes. The same read returns both answers, so the `!=` in A1 is a
  measurement. Same pairing for `D1` (`!=`) and `C3` (`==`) on the frozen locker.
- **`B1`'s absence has `B1b`'s presence.** **`B3`'s `false` has two controls
  fired before it.** **`E2` shows the cheaper gate shape has a false positive
  the expensive one does not**, so §6's 151-byte difference is a measurement.
- **`F1`'s claim failure is attributed, not assumed** — the revert selector is
  asserted equal to `TransferFailed()`.

---

## 4. The hookless line, asked from scratch

**Same verdict, re-measured rather than inherited.** KEEPER.md §9.7 already says
this, but it was written against a different HEAD and the whole point of the
round is that a document written against one line is not evidence about another.

`ArgusV4Portal._deployParts:618-622` clones the locker and initializes it with
`treasury, msg.sender, lockerTreasuryBps`. `V4LaunchParams` (`:160-165`) is four
fields and no address. `_record:911` stores `creator: msg.sender`.

- `test_D1` — a real hookless launch at this pin under `IN_KIND`:
  `locker.creator() == caller`, `locker.treasury() == the Portal's treasury`, and
  the launch really did clone a tracker, so *"creator != tracker"* is a statement
  about two live addresses rather than about one and a zero.
- `test_D2` — the control in the only currency that matters: a real buy, a real
  `collect()`, and the EOA creator's balance rises with nothing parked. Without
  it, D1 is a storage read that never moved money.

**The two lines differ in where the field lives, not in how it is chosen.**
Hookless: on the locker, `ArgusV4FeeLocker:388`. Hooked: on the splitter,
`ArgusV4HookedSplitter:563`, with the locker having no such field at all. Both
are written once, in the launch transaction, from `msg.sender`.

---

## 5. 🔴 The sibling that IS reachable, with no cheatcode

**A creator contract that cannot receive native loses its share permanently, and
`claim()` does not rescue it.** Reachable today, on the hooked line, through
`launch()` alone.

`test_F1` deploys `RefusingCreator` — no `receive()`, no `fallback()` — has it
call `launch()`, trades the pool and cranks `distribute()`:

```
F1 parked and unrecoverable (usdc6)   1,172,286
F2 control, paid in full (native18)   1,172,286,000,000,000,000
```

Both halves are asserted:

1. `_pushQuote`'s stipended `call{value:}` finds no `receive()`, so the creator
   share parks in `claimableQuote6[rc]`.
2. `claim()` — `ArgusV4HookedSplitter.sol:1273-1274` — pays with
   `msg.sender.call{value:}` at **full gas** and reverts `TransferFailed()` on the
   same absence. The revert selector is asserted, so the failure is attributed
   rather than assumed. **The pull-only exit that makes a parked balance
   recoverable for every other recipient does not recover this one.**

`test_F2` is the control: the identical shape with a `receive()` is paid the
identical amount and parks nothing.

**How this differs from the KEEPER.md §9 trap, stated plainly so the close round
does not conflate them:**

| | §9 trap | §5 sibling |
|---|---|---|
| reachable through `launch()` | no | **yes** |
| whose money | the creator's | the creator's |
| who chose the recipient | (nobody — unreachable) | **the creator** |
| the Portal can tell in advance | yes, by a tracker probe | **not without sending value** |
| a tracker-shaped gate catches it | yes | **no** |

The same mechanism exists on the hookless line — `ArgusV4FeeLocker.claim():653`
is the same full-gas `msg.sender.call{value:}` — and is not separately driven
here; `C3` already demonstrates the parking half on that locker.

I am not recommending a gate for this. A Portal cannot distinguish a creator
contract that will never be able to receive from one that can, without sending
value, and the loss is the creator's own money at the creator's own choosing.
It belongs in the front end and in the creator-facing docs: **launch from a
wallet, or from a contract with a `receive()`.**

---

## 6. What a gate would cost, if one is owed

**Measured, not estimated.** `src/ArgusV4HookedPortal.sol` and
`src/ArgusV4HookedSplitter.sol` were copied verbatim to a scratch directory
outside `src/`, the contract renamed, the gate inserted, and both compiled at the
repo's own settings (`solc 0.8.24`, optimizer on, 200 runs). **The renamed
baselines came back byte-identical to the shipped contracts — 21,757 and 15,947 —
which is the control proving the probe measured the real thing.** The scratch
copies were then deleted; §6.5 has the recipe.

### 6.1 Where it would sit

`ArgusV4HookedPortal._deployParts`, immediately after the F-11 check at `:735-738`
and before `_initSplitter` at `:743`. That is where F-1 and F-11 already sit, for
the reason they state: the token exists (so its tracker exists), nothing
permanent has been created yet, and a revert unwinds the splitter clone, the
hook, the locker and the token.

### 6.2 What it would check

The address about to become the splitter's `creator` is not a reward tracker in a
mode whose `receive()` refuses native — probed on the tracker's **real** getters,
which is where §1.3's finding earns its place:

```solidity
if (msg.sender.code.length != 0) {
    (bool okMode,  bytes memory m) = msg.sender.staticcall(abi.encodeWithSelector(ITrackerView.mode.selector));
    (bool okAsset, bytes memory a) = msg.sender.staticcall(abi.encodeWithSelector(ITrackerView.payoutAsset.selector));
    if (okMode && m.length == 32 && okAsset && a.length == 32) {
        if (abi.decode(m, (uint8)) != uint8(RewardMode.QUOTE)) revert InvalidConfig();
    }
}
```

An EOA creator — the common case — pays one `EXTCODESIZE` and nothing else.

### 6.3 The numbers

| placement / shape | added | contract after | of EIP-170 | headroom after |
|---|---|---|---|---|
| *(shipped today)* Portal | — | 21,757 | 88.53% | **2,819** |
| **Portal, two-sided probe** | **+436** | 22,193 | 90.30% | **2,383** |
| Portal, one-sided (`mode()` only) | +285 | 22,042 | 89.69% | 2,534 |
| *(shipped today)* Splitter | — | 15,947 | 64.89% | **8,629** |
| **Splitter, two-sided probe** | **+466** | 16,413 | 66.79% | **8,163** |

**The 151 bytes the two-sided form costs over the one-sided are not decoration,
and that is measured too.** `test_E1` runs the two-sided predicate against five
real subjects — an `IN_KIND` tracker, a `QUOTE` tracker, an EOA, an ordinary
contract, and a contract that answers only `mode()` — and it refuses exactly one.
`test_E2` runs the one-sided form against the same `HalfTracker` and it
**refuses a healthy contract creator**. A one-sided probe buys 151 bytes with a
false positive that bricks a legitimate launch.

### 6.4 My recommendation to the close round

1. **Do not add this gate now.** §2 and §3 say the state it guards is
   unreachable, and 436 bytes against 2,819 is 15% of the remaining headroom
   spent on a branch with n=0 reachable instances.
2. **If F-2 lands and the Portal takes a creator address, the gate lands in the
   same edit** — KEEPER.md §9.7 is right about that, and a constraint that
   depends on somebody having read a markdown file is not a constraint.
3. **Put it on the splitter, not the Portal, if it is written.** The splitter is
   the contract that *spends* the money and its `initialize` already re-checks
   `treasuryBps` and the allocation for exactly that reason (`:545-552`, *"a check
   at the spender is worth its gas once"*). It is also `initialize`-permissionless
   and this Portal is not the only contract that may ever drive it — so the
   Portal-side check is the one that can be routed around. 466 bytes against
   **8,629** of headroom is a different decision from 436 against 2,819.
4. **Fix the keeper's selector regardless** (§1.3). It is one character class of
   change, it is on a different branch, and today the documented refusal cannot
   fire.
5. **§5 gets copy, not code.**

### 6.5 Reproducing §6.3

The scratch copies were deleted so the repo does not carry two 118 KB clones of
the Portal that every future `forge build` would compile. To re-derive: copy
`src/ArgusV4HookedPortal.sol` under `test/scratch/`, rewrite `from "./` to
`from "../../src/`, rename the contract and the file-level `V4HookedLaunchParams`
/ `IArgusV4LaunchTokenView` so nothing collides, emit both the untouched and the
gated body into one file, `forge build`, and diff
`deployedBytecode.object.length`. The baseline must come back at exactly
**21,757** (splitter: **15,947**) or the probe is measuring something else.

---

## 7. Limits of this measurement, stated

- **`vm.prank` is the whole construction in §3, and it is a cheatcode.** Section C
  proves the *instrument* works and the *loss* is real. It proves nothing about
  reachability, which is §2's job and is driven through `launch()` alone.
- **C-24: every quote-leg figure moves through the `0x3600` shim.** Token-leg
  figures are a real OpenZeppelin ERC-20's own storage. The shim is honest on
  value — eight paths byte-identical against the live node — but these are not
  live-chain numbers.
- **No gas figure is quoted from this run.** Fork gas diverges ~2.67× from live.
  §6's numbers are *bytecode sizes*, which do not.
- **§5's hookless equivalent is reasoned from `ArgusV4FeeLocker.claim():653`,
  not driven.** The parking half of it is driven, by `C3`.
- **The measurement is of the source at `1d4f25e`.** `ArgusV4HookedSplitter.sol`
  is a live merge-conflict surface in other clones; if its `_pushQuote` or
  `claim()` moves, §3 and §5 must be re-run before being quoted.
- **The `RewardMode.NONE` tracker KEEPER.md §9.6 lists cannot exist**
  (`ArgusV4RewardTracker:342`), so that branch of its table was never live.

---

## 8. Gate

Reproduced on the base before anything was written, and again after:

| | baseline (`1d4f25e`) | with this file |
|---|---|---|
| `make test` (unit) | 576 passed, exit 0 | 576 passed, exit 0 |
| `make census` | TOTAL VIOLATIONS: 0, exit 0 | TOTAL VIOLATIONS: 0, exit 0 |
| `make verify` | exit 0 | exit 0 |
| fork suite, `-j 4` | 522 passed, exit 0, zero `gas: 0` | 540 passed, exit 0, zero `gas: 0` |

**Every fork run in this round was checked for `gas: 0` before its result was
believed.** None occurred; `-j 4` held throughout and the drop to `-j 2` was
never needed. New tests: **18**, all in
`contracts-ark/test/fork/MeasureInKindStranding.t.sol`.

Nothing was broadcast. `src/` is untouched, and so are
`src/ArgusV4HookedSplitter.sol` and `test/fork/ArgusV4HookedLine.t.sol` — the
latter is imported for its `HookedLineBase` fixture, which is what six other fork
suites already do, and is not modified.
