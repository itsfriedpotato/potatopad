# The refusal probed the token's getter, and the mock it was tested against answered it

**Branch** `remediate/keeper-in-kind-refusal`, cut from `origin/arc-chain` at
**`21da575`**. **Nothing under `src/` was changed** — the whole diff is
`tools/keeper/` and two markdown files. Nothing was broadcast; the keeper's
`--send` path was never exercised.

`KEEPER.md` §9.6 promised a keeper that refuses to crank a locker whose creator
is that launch's own reward tracker. **It could not fire.** The probe sent a
selector the tracker does not have, and the test suite that vouched for it did so
against a hand-written mock that answered that selector — so a dead instrument
carried four green tests, one mutation and one review.

Three things are done here: the selector is fixed and proved red both ways
(§1–§3), a second and *reachable* loss is written into both operator documents as
copy (§4), and §9's scope — which line it is about — is stated (§5).

---

## 1. The defect

`inspectCreatorRoute` probed the creator address for **`rewardMode()`** and
`payoutAsset()`. Read off the compiled artifacts in `out/`, not from memory:

```
ArgusV4RewardTracker : mode() 0x295a5212 · payoutAsset() 0x3eac5251 · NO rewardMode()
ArgusV4LaunchToken   : rewardMode() 0x978c51a5 · NO payoutAsset() · NO mode()
```

The mode is declared twice in this system under two names — `RewardMode public
mode` on the tracker (`ArgusV4RewardTracker.sol:211`) and `RewardMode public
rewardMode` on the token (`ArgusV4LaunchToken.sol:183`) — and the probe used the
token's. The tracker's ABI carries exactly one `constructor` and one `receive`
and **no `fallback`**, so an unknown selector reverts rather than returning
empty. The two-sided test therefore failed on every real tracker and the function
returned `route: "contract", strands: false, "is not a reward tracker"` about the
one address it exists to catch.

`SEL.rewardMode` had a second, **correct** caller — `discover.mjs:328` reads it on
the *token*, which is where it lives. That is why the name survived review: it is
right in one place and wrong in the other.

## 2. The fix

One selector, plus the comment that keeps it from happening again.

- `lib/abi.mjs` — added `trackerMode: sig4("mode()")` beside `rewardMode`, with
  the two declarations, both selectors and the consequence of confusing them
  written above the pair. `rewardMode` is unchanged and still used on the token.
- `lib/plan.mjs:152` — probes `SEL.trackerMode`. The report strings now say
  `mode()` and `mode=2` rather than naming a getter that was never sent.
- `lib/plan.mjs` — the `RewardMode.NONE` branch is **kept**, not deleted, and
  annotated. `ArgusV4RewardTracker.initialize:342` reverts `RewardsDisabled()`,
  so no initialized tracker answers `mode() == 0`; what can is a tracker-shaped
  contract that is *not* an initialized tracker, and refusing there is
  conservative too. No existing refusal was weakened.

The refusal, driven end to end against a fake that answers exactly what the real
tracker answers:

```
route: tracker-in-kind | ok: false | strands: true
why: 🔴 THE CREATOR OF THIS LOCKER IS AN IN_KIND REWARD TRACKER (0x4444…4444, mode=2).
     Its receive() REVERTS on native, the locker's _push never reverts, so every creator
     share of every harvest parks in claimableNative18 and NOTHING CAN EVER CLAIM IT -
     claim() pays msg.sender and the tracker cannot call it. Already parked: 7.000000 USDC.
     The keeper will NOT crank collect() on this locker. Cranking is permissionless, so
     anybody can still do it by hand; each crank delivers the treasury share and destroys
     the creator share.
```

`ok: false` reaches `problems` at `keeper.mjs:327` and so reaches **exit 1**. The
exit contract (0 measured / 1 could-not-measure / 2 bad usage) and the `--send`
arming rules are untouched — no file on that path is in the diff, and `M16`
(armed-by-default) and `M17` (arm-without-a-key) are green in the prover run
below.

## 3. Why the existing test missed it — the mock, not the coverage

**The path was exercised. The mock was lying.** `keeper.test.mjs`'s `routeChain`
fake answered `SEL.rewardMode` on the creator address, so the suite proved the
refusal against a contract that does not exist. That is a finding of its own: a
double that answers a selector its subject does not have is not a weak test, it
is a false witness, and this one vouched for a dead instrument through a review
and a mutation campaign designed to catch exactly this.

Fixed at the root. The fake is now **derived from
`out/ArgusV4RewardTracker.sol/ArgusV4RewardTracker.json`**: it builds the real
contract's selector set from the ABI and **reverts on anything outside it**,
which is what the real contract does. A missing artifact is a hard, named failure
(`run make build`), never a skip — a suite that answers "could not check" while
printing green is the same dead instrument in a new costume.

**Both sides proved, because a one-sided test here is worthless:**

| test | subject | verdict |
|---|---|---|
| `sees an IN_KIND reward tracker…` | tracker, `mode()==2` | **REFUSED**, `ok:false`, reason and parked amount asserted |
| `does NOT refuse a QUOTE tracker…` | tracker, `mode()==1` | not refused |
| `calls an ordinary EOA creator…` | EOA | not refused |
| **`does NOT refuse an ordinary contract creator`** *(new)* | contract, neither getter | not refused |
| **`does NOT refuse a contract that answers only one…`** *(new)* | answers `mode()` only | not refused |
| **`probes a getter the real tracker actually has`** *(new)* | the compiled ABI | `mode` present, `rewardMode` absent, no `fallback` |
| **`separates IN_KIND from QUOTE on a fake that answers only what the real tracker answers`** *(new)* | both, same transport | verdicts differ **only** by the mode |

The old block had the EOA control but **no ordinary-contract control**, so
"refuses an IN_KIND tracker" was equally consistent with "refuses anything with
code" — which would stop the keeper on every contract-held launch on the pad.

**Shown red on the pre-fix source.** Two mutants added to
`tools/keeper/prove-guards.mjs`, each restoring the literal pre-fix line:

| mutant | restores | red | green control |
|---|---|---|---|
| `M26-probe-the-tokens-getter` | `SEL.rewardMode` in `plan.mjs` | `sees an IN_KIND reward tracker…` | `calls an ordinary EOA creator…` |
| `M27-the-selector-is-not-checked-against-the-abi` | `trackerMode: sig4("rewardMode()")` | `probes a getter the real tracker actually has` | `calls an ordinary EOA creator…` |

Under `M26` the three tracker-recognition tests go red and **all three
healthy-creator controls stay green** — which is the two-sidedness, measured:

```
✖ sees an IN_KIND reward tracker sitting in a locker's creator slot
✖ does NOT refuse a QUOTE tracker in the same slot
✖ separates IN_KIND from QUOTE on a fake that answers only what the real tracker answers
✔ calls an ordinary EOA creator an ordinary EOA creator
✔ does NOT refuse an ordinary contract creator
✔ does NOT refuse a contract that answers only one of the two getters
```

Neither mutant is killable by a hand-written mock. That is the point of both.

## 4. The reachable sibling — copy, not code

`MEASURE_IN_KIND_STRANDING.md` §5 measured, **on the hooked line and through
`launch()` with no cheatcode**, a creator contract with no `receive()` losing
**1,172,286 usdc6** — against an `F2` control of identical shape **with** a
`receive()` paid the identical amount in full. The mechanism is the same on the
hookless locker this branch carries: the stipended push parks rather than
reverting (`ArgusV4FeeLocker.sol:574-584`) and `claim()` fails on the *same*
absence at full gas (`:648-657`), so the pull-only exit that rescues every other
parked balance does not rescue this one.

**No guard was added and none is proposed.** A Portal cannot distinguish a
creator contract that will never accept native from one that will without sending
it value, and the loss is self-selected — the creator chose the address. Added as
an operator-facing warning in both documents.

### `KEEPER.md` §9.8, verbatim

> ### 9.8 🔴 A CREATOR CONTRACT WITH NO `receive()` LOSES ITS SHARE PERMANENTLY — and this one IS reachable today
>
> **Different trap, same money, and every mitigation above misses it.** §9.1–§9.7
> are about a tracker in the creator slot, which nobody can reach on either line.
> **This one needs no tracker, no cheatcode and no unusual configuration: it is a
> creator who launches from a contract that cannot accept native.** A multisig
> without a payable fallback, a factory, a vesting wrapper, a bot — anything whose
> Solidity has no `receive()` and no payable `fallback()`.
>
> **The sequence, and each step is a line you can go and read:**
>
> 1. The creator launches from a contract. Both Portals derive the creator from
>    `msg.sender` (§9.0), so **the contract becomes the creator** — that is not a
>    mistake in the pad, it is the pad doing exactly what it was asked.
> 2. A harvest is cranked. The creator's share is pushed with a stipended
>    `to.call{value: …, gas: 100_000}("")` — `ArgusV4FeeLocker.sol:577`,
>    `PUSH_GAS_STIPEND` at `:237`.
> 3. **The call finds no `receive()` and fails.** The push **never reverts, by
>    design** (`:574-584`): the whole creator share is written to
>    `claimableNative18[creator]` and the crank carries on. The treasury is paid
>    normally. Nothing anywhere reports a problem.
> 4. **`claim()` does not rescue it.** `ArgusV4FeeLocker.claim()` (`:648-657`) pays
>    `msg.sender.call{value: …}` at **full gas** and reverts `NativeTransferFailed()`
>    on the *same absence*. The revert undoes the zeroing, so the balance stays
>    parked and the caller has bought nothing but gas.
>
> **The pull-only exit that rescues every other parked balance on this contract
> does not rescue this one.** There is no owner, no sweep and no setter, so once
> this creator is in the field, nothing recovers it. This is the same shape on the
> hooked line — its `claim()` is the same full-gas `msg.sender.call{value:}` and
> reverts `TransferFailed()`.
>
> **MEASURED, on the hooked line, through `launch()` with no cheatcode**
> (`MEASURE_IN_KIND_STRANDING.md` §5, tests `F1`/`F2`):
>
> | | usdc6 |
> |---|---|
> | `F1` — creator contract with **no** `receive()`: parked, unrecoverable | **1,172,286** |
> | `F2` — the control, identical shape **with** a `receive()`: paid in full | **1,172,286** |
>
> Same pot to the wei, the whole of it lost on one side and the whole of it
> delivered on the other, with `claim()`'s revert selector asserted rather than
> assumed. On the hookless locker the parking half is driven too (`C3`), and step 4
> above is read from `ArgusV4FeeLocker.claim():653` rather than driven — stated
> here so the difference is not glossed.
>
> 🔴 **NO CONTRACT CHANGE IS PROPOSED, AND THAT IS A POSITION, NOT AN OMISSION.**
> A Portal cannot tell a creator contract that will never be able to receive from
> one that can without **sending it value**, which a launch transaction has none of
> to send. And unlike §9.1's trap, **this is self-selected: the creator chose the
> address.** It is the creator's own money, going to the creator's own contract, at
> the creator's own instruction. That makes it a thing to *say* to creators, not a
> thing to forbid them.
>
> **So it is copy, in three places, and this is one of them:**
>
> - ✅ **Launch from a wallet, or from a contract with a `receive() external payable`.**
> - ❌ **Never launch from a contract you have not checked can accept native.** Not a
>   multisig you have not read, not a proxy, not a script's helper.
> - ⚠️ **A rising `claimableNative18[creator]` on a contract creator is not a queue —
>   it is the running total of what has already been lost.** Do not tell a creator
>   to "just call `claim()`"; on this address it reverts.
>
> **The keeper does not refuse this and should not be asked to.** Its creator-route
> probe (§9.6) answers a *tracker-shaped* question, and a tracker-shaped predicate
> cannot see this at all — the address is an ordinary contract, correctly reported
> as `route: "contract"`, which the probe explicitly says is not a check on whether
> it can receive native. Refusing every contract creator would stop the keeper on
> legitimate launches, and it would still not recover a wei.

### `DEPLOY_V4.md` §8.8, verbatim

> ### 8.8 🔴 WHO SIGNS THE LAUNCH BECOMES THE CREATOR — and a contract that cannot receive native loses every fee it earns
>
> **The Portal does not ask who the creator is. It takes `msg.sender`.**
> `ArgusV4Portal._deployParts:618-622` initializes the locker with
> `(treasury, msg.sender, lockerTreasuryBps)` and `_record:911` stores
> `creator: msg.sender`; `V4LaunchParams` has four fields and **no address**. So
> whatever account or contract signs `launch()` is the creator, permanently —
> `ArgusV4FeeLocker.creator` is written once at `:388` and **there is no setter**.
>
> 🔴 **If that is a contract with no `receive()` and no payable `fallback()`, its
> entire share of every fee harvest is destroyed, silently, forever.** The failure
> sequence:
>
> 1. A harvest is cranked. The creator's share is pushed with
>    `to.call{value: …, gas: 100_000}("")` — `ArgusV4FeeLocker.sol:577`.
> 2. The call finds no `receive()` and fails. **The push never reverts by design**
>    (`:574-584`): the share is parked in `claimableNative18[creator]` and the
>    crank carries on. **The treasury is paid normally and nothing reports a
>    problem** — which is what makes it quiet.
> 3. The creator calls `claim()` to recover it. `claim()` (`:648-657`) pays
>    `msg.sender.call{value: …}` at full gas and reverts `NativeTransferFailed()`
>    **on the same absence**. The revert undoes the zeroing; the balance stays
>    parked; the caller has spent gas and recovered nothing.
>
> **Measured, not reasoned** — driven through `launch()` with no cheatcode
> (`MEASURE_IN_KIND_STRANDING.md` §5): a creator contract without `receive()`
> parked **1,172,286 usdc6** unrecoverably, and the control with `receive()` — same
> shape, same trades, same cranks — was paid **the identical 1,172,286 in full**.
>
> **There is no owner, no pause, no upgrade and no sweep on any contract in this
> system (§9), so this is not recoverable by you, by us, or by the creator.**
>
> **What to do about it, and it is not code:**
>
> - ✅ **Tell creators: launch from a wallet, or from a contract with a
>   `receive() external payable`.** Put it in the launch flow, not only in a doc.
> - ✅ **If your front end lets a contract sign the launch** — a multisig, a
>   factory, a vesting wrapper — **say this on the confirm screen.**
> - ❌ **Do not add a Portal-side guard for it.** A contract cannot be tested for
>   "will accept native later" without sending it value, and a launch has none to
>   send. It would be a check that cannot be written correctly.
> - ⚠️ **Never advise "just call `claim()`" on a parked contract creator.** On this
>   address `claim()` reverts. A rising `claimableNative18` there is the running
>   total of what is already lost, not a queue.
>
> 🔴 **This is self-selected and no contract change is proposed.** The creator chose
> the address; it is their money going to their own contract at their own
> instruction. That makes it something the pad must **say**, clearly and early —
> not something the pad should forbid. The keeper does not refuse it either, and
> should not: the address is an ordinary contract and refusing every contract
> creator would stop legitimate launches without recovering a wei. Full write-up:
> `KEEPER.md` §9.8.

Every line citation in both blocks was re-checked against this branch's own
source rather than copied from the report: `V4LaunchParams:160-165` (four fields,
no address), the locker clone and `initialize(…, msg.sender, …)` at
`ArgusV4Portal.sol:618`/`:622`, `_record:911`, `PUSH_GAS_STIPEND` at
`ArgusV4FeeLocker.sol:237`, the push at `:577`, the parking at `:574-584`, and
`claim()` at `:648-657` reverting `NativeTransferFailed()` (`:320`).

⚠️ **One thing is read, not driven:** step 4 on the **hookless** locker —
`claim()` failing on the same absence — is asserted from `ArgusV4FeeLocker.claim():653`.
`F1` drove it on the hooked splitter; `C3` drove only the parking half on the
hookless one. Both documents say so.

## 5. §9's scope, stated

§9 was written when the hookless line was the only line, and named no line
anywhere. Added as **§9.0**, verbatim:

> ### 9.0 🔴 WHICH LINE THIS SECTION IS ABOUT — the scope, stated, because it was not
>
> **Everything from §9.1 to §9.7 is about the HOOKLESS line: `ArgusV4Portal`,
> `ArgusV4FeeLocker`, `ArgusV4RewardTracker`.** That is the line whose locker holds
> a `creator` field and splits a quote harvest between two addresses. It was
> written when that was the only line there was, and it does not say so anywhere —
> which is how a reader on the hooked line ends up asking whether it applies to
> them.
>
> ⚠️ **The hooked sources are not on this branch.** `arc-chain`'s `src/` holds ten
> contracts and none of them is `ArgusV4Hooked*` — that line lives on
> `feat/v4-hooked-line` and its descendants. Every hooked line number below is
> cited at `e714387` (`measure/in-kind-stranding`), which is the commit the
> measurement was taken at; check them there, not here, and re-check them if that
> file moves.
>
> **On the HOOKED line the state §9.1 describes is not merely absent — it is
> unreachable through `launch()`, and the reason is structural rather than a check
> somebody added.** Three facts, each read off the source:
>
> | | evidence |
> |---|---|
> | the caller cannot name a creator | `V4HookedLaunchParams` has **nine** fields — two strings, a supply, an FDV, a tax and the four slider weights (`ArgusV4HookedPortal.sol:32-49`). **Not one of them is an address.** |
> | there is one write to the field | `creator = cfg.creator`, `ArgusV4HookedSplitter.sol:563`. The only other mention of `cfg.creator` in that file is the zero-address check at `:542`. There is no setter and no re-initialize |
> | and the struct that feeds it is hardcoded | `SplitterConfig` is constructed in exactly one place, `ArgusV4HookedPortal._initSplitter`, with `creator: msg.sender` (`:763`). The `Launch` record at `:927` takes `msg.sender` too |
>
> So the hooked creator is **derived, never supplied**, and a reward tracker cannot
> be `msg.sender` of anything: it is a `Clones.clone` address with no key, its
> whole external surface takes no call target, and the launch's own tracker does
> not exist until midway through the transaction whose caller it would have to have
> been. **Measured as well as read** — `MEASURE_IN_KIND_STRANDING.md` drives it
> through `launch()` in tests `A1`–`A4` and `B1`–`B3`, with `A2` pranking a
> contract caller so the result is a statement about `msg.sender` and not about
> `tx.origin`, and constructs the state deliberately in `C1`/`C2` to show the

⚠️ **`arc-chain` has no hooked sources** — `src/` holds ten contracts and none is
`ArgusV4Hooked*`. Every hooked line number is therefore cited at `e714387`
(`measure/in-kind-stranding`), and §9.0 says so rather than sending a reader to
grep a branch that cannot answer.

## 6. Gate

**Reproduced on this branch — and `arc-chain`'s counts are NOT the feature
branches' 576/522.** Baselines were taken at `21da575` before anything was
written:

| | baseline (`21da575`) | after |
|---|---|---|
| `make test` (unit, forge) | **548** passed, exit 0 | **548** passed, exit 0 |
| `make census` | TOTAL VIOLATIONS: 0, exit 0 | TOTAL VIOLATIONS: 0, exit 0 |
| `make verify` | exit 0 | exit 0 |
| `node --test tools/keeper/keeper.test.mjs` | **51** passed, exit 0 | **55** passed, exit 0 |
| `node tools/keeper/prove-guards.mjs` | 25 mutants defined *(not run before the change)* | **27/27** proven, tree restored, suite after green |
| fork suite, `-j 4` | *(not taken — see below)* | **446** passed, exit 0, zero `gas: 0` |

⚠️ **Two rows are one number, not two, and that is stated rather than implied.**
The fork suite and the prover were run **after** the change only. The diff
contains **no Solidity**, so the fork figure could not have moved and 446 is both
columns by construction; the prover's baseline column is the mutant *count* in
`21da575`, read off the file, not a run I took.

🔴 **The first fork run reported a red suite that was not one.** One suite failed
`setUp()` with `gas: 0` — the shape the brief warns about — carrying
`dns error; failed to lookup address information` rather than a contract revert.
Re-run alone at `--threads 2`: `SpikeLockerErc1271Test` **4/4 green**. The clean
`-j 4` re-run then returned 446/446 with **zero** `gas: 0`. A transport denial
was checked before it was believed, both times.

## 7. Limits

- **The keeper suite is synthetic and reaches no network.** It proves the probe
  sends a selector the real tracker answers and branches correctly on the reply;
  it does not prove any live locker has this creator. The keeper has never been
  pointed at a locker whose creator is a tracker, because none exists.
- **`n = 0` for the refusal itself.** §9.0 and `MEASURE_IN_KIND_STRANDING.md` §2
  say the state is unreachable through either Portal today. This fixes an
  instrument for a branch with no reachable instances — worth doing because the
  runbook promised it fires and it did not, not because the trap is imminent.
- **Nothing was broadcast** on any network. `--send` was never passed and no key
  source was configured.
